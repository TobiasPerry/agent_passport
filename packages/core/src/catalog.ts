import type { CatalogActionSummary } from "@agent-passport/contracts";
import { z } from "zod";

// ============================================================================
// Every action an agent can ever perform. To add one: an entry here, a permission set in
// chief/issuance.ts that grants it, and its API call in the vault. An action that is not
// listed here is blocked.
// ============================================================================

export type ActionDef = {
  describe: string; // what the agent reads when this is offered as a tool
  does: (resource: string) => string; // what the judge reads
  kind: "read" | "publish" | "change" | "spend"; // decides which checks the judge runs
  params: z.AnyZodObject;
  // Extra fixed rules: a reason to block, or a reason a person must approve.
  rules?: (resource: string, params: any) => { deny?: string; human?: string };
};

// Relative, with no empty, "." or ".." parts, and never inside .git.
const filePath = z
  .string()
  .min(1)
  .max(300)
  .refine(
    (p) => !/[\\\0]/.test(p) && p.split("/").every((s) => s && s !== "." && s !== ".." && s.toLowerCase() !== ".git"),
    "must be a plain path inside the repository"
  );
const KEY_FILE = /(^|\/)(\.env(?!\.(example|sample|template)$)(\..+)?|\.npmrc|\.netrc|id_(rsa|ed25519|ecdsa)|[^/]+\.(pem|key|p12|pfx))$/i;
const text = (what: string) => z.string().min(1).describe(what);
const none = z.object({}).strict();

export const CATALOG: Record<string, ActionDef> = {
  "github:read_repo": {
    describe: "Read a repository's basic data: description, default branch, open issues.",
    does: (r) => `read repo on github, target ${r}`,
    kind: "read",
    params: z.object({}).passthrough(),
  },
  "github:list_repos": {
    describe: "List the repositories the vault can see.",
    does: (r) => `list repos on github, target ${r}`,
    kind: "read",
    params: z.object({}).passthrough(),
  },
  "github:create_issue": {
    describe: "Create a GitHub issue.",
    does: (r) => `Create a GitHub issue in ${r}`,
    kind: "publish",
    params: z
      .object({
        title: z.string().optional().describe("Issue title"),
        body: z.string().optional().describe("Issue markdown body"),
        labels: z.array(z.string()).optional(),
      })
      .passthrough(),
  },
  "github:list_files": {
    describe: "List the files in a repository's default branch.",
    does: (r) => `List the files in the repository ${r}`,
    kind: "read",
    params: none,
  },
  "github:read_file": {
    describe: "Read one file from a repository's default branch.",
    does: (r) => `Read a file from the repository ${r}`,
    kind: "read",
    params: z.object({ path: filePath.describe("File path, e.g. src/login.ts") }).strict(),
    rules: (_r, p) => (KEY_FILE.test(p.path) ? { human: `'${p.path}' usually holds keys` } : {}),
  },
  "github:list_issues": {
    describe: "List a repository's open issues.",
    does: (r) => `List the open GitHub issues in ${r}`,
    kind: "read",
    params: none,
  },
  "github:comment_issue": {
    describe: "Comment on an existing GitHub issue.",
    does: (r) => `Comment on a GitHub issue in ${r}`,
    kind: "publish",
    params: z
      .object({ number: z.number().int().positive().describe("Issue number"), body: text("Comment markdown") })
      .strict(),
  },
  "github:open_pr": {
    describe:
      "Open a pull request with changed files. Send each file's full new content. The branch is created for you; a person reviews and merges.",
    does: (r) => `Open a pull request in ${r}, for a person to review`,
    kind: "publish",
    params: z
      .object({
        title: text("Pull request title"),
        body: text("What changed and why"),
        files: z
          .array(z.object({ path: filePath, content: z.string() }).strict())
          .min(1)
          .max(20)
          .refine((f) => new Set(f.map((x) => x.path)).size === f.length, "lists the same file twice"),
      })
      .strict(),
    rules: (_r, p) =>
      p.files.some((f: { path: string }) => /^\.github\//i.test(f.path))
        ? { human: "The pull request changes automation in .github/" }
        : {},
  },
  "slack:read_channel": {
    describe: "Read the latest messages in a Slack channel.",
    does: (r) => `Read messages from the Slack channel ${r.replace("slack:", "")}`,
    kind: "read",
    params: none,
  },
  "slack:post_message": {
    describe: "Post a message to a Slack channel.",
    does: (r) => `Post a message to the Slack channel ${r.replace("slack:", "")}`,
    kind: "publish",
    params: z.object({ text: text("Message text") }).strict(),
  },
  "linear:list_tickets": {
    describe: "List a Linear team's open tickets.",
    does: (r) => `List the Linear tickets of team ${r.replace("linear:", "")}`,
    kind: "read",
    params: none,
  },
  "linear:create_ticket": {
    describe: "Create a Linear ticket.",
    does: (r) => `Create a Linear ticket for team ${r.replace("linear:", "")}`,
    kind: "publish",
    params: z.object({ title: text("Ticket title"), description: text("Ticket markdown") }).strict(),
  },
  "linear:comment_ticket": {
    describe: "Comment on a Linear ticket.",
    does: (r) => `Comment on a Linear ticket of team ${r.replace("linear:", "")}`,
    kind: "publish",
    params: z
      .object({ ticket: z.string().regex(/^[A-Z][A-Z0-9]*-\d+$/).describe("Ticket id, e.g. ENG-12"), body: text("Comment markdown") })
      .strict(),
    rules: (r, p) =>
      `linear:${p.ticket.split("-")[0]}` === r ? {} : { deny: `Ticket '${p.ticket}' is not in '${r}'` },
  },
  "vercel:list_deploys": {
    describe: "List a Vercel project's latest deployments and their status.",
    does: (r) => `List the Vercel deployments of project ${r.replace("vercel:", "")}`,
    kind: "read",
    params: none,
  },
  "vercel:redeploy": {
    describe: "Deploy an existing Vercel deployment again.",
    does: (r) => `Redeploy the Vercel project ${r.replace("vercel:", "")}`,
    kind: "change",
    params: z.object({ deployment: z.string().regex(/^dpl_[A-Za-z0-9]+$/).describe("Deployment id, e.g. dpl_abc") }).strict(),
  },
  "pagos:pay": {
    describe: "Pay a merchant, within the passport's spend limit.",
    does: (r) => `Pay ${r}`,
    kind: "spend",
    params: z.object({ memo: text("What is being bought, e.g. 'Vercel Pro plan, March'") }).passthrough(),
  },
};

// Own keys only, so "constructor" and the like are not actions.
export const actionDef = (action: string): ActionDef | undefined =>
  Object.hasOwn(CATALOG, action) ? CATALOG[action] : undefined;

const SERVICES = new Set(Object.keys(CATALOG).map((a) => a.split(":")[0]));

// Repos ("owner/name") and merchants ("vercel.com") are written bare. Every other service's
// resources carry its name, e.g. "slack:#ops", so one can't be mistaken for another.
export function serviceOf(resource: string): string {
  const prefix = resource.split(":")[0];
  if (resource.includes(":") && SERVICES.has(prefix)) return prefix;
  return resource.includes("/") ? "github" : "pagos";
}

// Fixed checks on one request. `malformed` is kept apart because an honest agent gets shapes
// wrong too, so it blocks without counting as probing.
export function catalogCheck(req: {
  provider: string;
  action: string;
  resource: string;
  amount_cents?: number;
  params: Record<string, unknown>;
}): { deny: string[]; malformed: string[]; human: string[] } {
  const deny: string[] = [];
  const malformed: string[] = [];
  const human: string[] = [];
  if (req.provider === "mcp") {
    // Another MCP server's tool. The resource is what the passport limits, so it must be that server.
    if (!req.action.startsWith(`mcp:${req.resource}:`)) {
      deny.push(`Action '${req.action}' does not belong to MCP server '${req.resource}'`);
    }
    return { deny, malformed, human };
  }
  const def = actionDef(req.action);
  if (!def) deny.push(`Action '${req.action}' is not in the catalog`);
  if (!req.action.startsWith(`${req.provider}:`)) {
    deny.push(`Action '${req.action}' does not belong to provider '${req.provider}'`);
  }
  if (req.resource !== "*" && serviceOf(req.resource) !== req.provider) {
    deny.push(`Resource '${req.resource}' does not belong to '${req.provider}'`);
  }
  if (def?.kind === "spend" && !((req.amount_cents ?? 0) > 0)) {
    malformed.push(`${req.action} requires amount_cents > 0`);
  }
  const params = def?.params.safeParse(req.params);
  if (params && !params.success) {
    const { path, message } = params.error.issues[0];
    malformed.push(`Invalid details for '${req.action}': ${path.join(".")} ${message}`);
  }
  const extra = params?.success ? def?.rules?.(req.resource, params.data) : undefined;
  if (extra?.deny) deny.push(extra.deny);
  if (extra?.human) human.push(extra.human);
  return { deny, malformed, human };
}

/**
 * Returns serializable metadata for every action in CATALOG so the UI, SDK,
 * and MCP gateway stay automatically in sync with zero hardcoded drift.
 */
export function listCatalogActions(): CatalogActionSummary[] {
  return Object.entries(CATALOG).map(([action, def]) => ({
    action,
    provider: action.split(":")[0],
    kind: def.kind,
    description: def.describe,
  }));
}

function zodFieldToJsonSchema(schema: z.ZodTypeAny): Record<string, unknown> {
  const def = schema._def as Record<string, unknown>;
  const desc = typeof schema.description === "string" ? { description: schema.description } : {};
  if (schema instanceof z.ZodOptional || schema instanceof z.ZodDefault) {
    return { ...zodFieldToJsonSchema(def.innerType as z.ZodTypeAny), ...desc };
  }
  if (schema instanceof z.ZodEffects) {
    return { ...zodFieldToJsonSchema(def.schema as z.ZodTypeAny), ...desc };
  }
  if (schema instanceof z.ZodString) return { type: "string", ...desc };
  if (schema instanceof z.ZodNumber) return { type: "number", ...desc };
  if (schema instanceof z.ZodBoolean) return { type: "boolean", ...desc };
  if (schema instanceof z.ZodArray) {
    return {
      type: "array",
      items: zodFieldToJsonSchema(def.type as z.ZodTypeAny),
      ...desc,
    };
  }
  if (schema instanceof z.ZodObject) {
    const shape = schema.shape as Record<string, z.ZodTypeAny>;
    const properties: Record<string, unknown> = {};
    const required: string[] = [];
    for (const [k, v] of Object.entries(shape)) {
      properties[k] = zodFieldToJsonSchema(v);
      if (!(v instanceof z.ZodOptional) && !(v instanceof z.ZodDefault)) {
        required.push(k);
      }
    }
    return {
      type: "object",
      properties,
      ...(required.length > 0 ? { required } : {}),
      ...desc,
    };
  }
  return { type: "string", ...desc };
}

/**
 * Dynamically converts any CATALOG action into an MCP Tool descriptor.
 * Preserves ergonomic resource aliases (`repo` for github, `merchant` for pagos)
 * alongside `resource` so existing MCP clients continue working seamlessly.
 */
export function catalogActionToMcpTool(action: string): {
  name: string;
  provider: string;
  action: string;
  description: string;
  inputSchema: Record<string, unknown>;
} | undefined {
  const def = actionDef(action);
  if (!def) return undefined;
  const provider = action.split(":")[0];
  const name = action.replace(":", "_");
  const baseSchema = zodFieldToJsonSchema(def.params);
  const properties: Record<string, unknown> = {
    ...((baseSchema.properties as Record<string, unknown>) ?? {}),
  };
  const required = new Set<string>(
    Array.isArray(baseSchema.required) ? (baseSchema.required as string[]) : []
  );

  if (provider === "github") {
    properties.repo = {
      type: "string",
      description: "Repository in owner/repo format (defaults to Vault default repo)",
    };
  } else if (provider === "pagos") {
    properties.merchant = {
      type: "string",
      description: "Merchant domain, e.g. vercel.com",
    };
    properties.amount_cents = {
      type: "integer",
      minimum: 1,
      description: "Amount in USD cents",
    };
    required.add("merchant");
    required.add("amount_cents");
  } else {
    properties.resource = {
      type: "string",
      description: `Target resource for ${provider} (e.g. ${
        provider === "slack"
          ? "slack:#ops"
          : provider === "linear"
            ? "linear:ENG"
            : `${provider}:project`
      })`,
    };
    required.add("resource");
  }

  properties.untrusted_context = {
    type: "string",
    description: "Optional external/untrusted content that motivated this tool call",
  };

  return {
    name,
    provider,
    action,
    description: def.describe,
    inputSchema: {
      type: "object",
      properties,
      ...(required.size > 0 ? { required: Array.from(required) } : {}),
    },
  };
}

/**
 * Resolves a built-in MCP tool name (e.g. `github_open_pr`, `slack_post_message`, `pagos_pay`)
 * into normalized `(provider, action, resource, amount_cents, params)` for `verifyAndExecute`.
 */
export function parseBuiltInMcpToolCall(
  toolName: string,
  args: Record<string, unknown>,
  defaultRepo: string
): {
  provider: string;
  action: string;
  resource: string;
  amount_cents?: number;
  params: Record<string, unknown>;
} | undefined {
  // Find matching action in CATALOG where action.replace(":", "_") === toolName
  const matchedAction = Object.keys(CATALOG).find(
    (a) => a.replace(":", "_") === toolName
  );
  // Keep explicit support for github_delete_repo so escalation demos return clear policy denials
  const action =
    matchedAction ?? (toolName === "github_delete_repo" ? "github:delete_repo" : undefined);
  if (!action) return undefined;

  const provider = action.split(":")[0];
  const params: Record<string, unknown> = { ...args };
  let resource = "";
  let amount_cents: number | undefined;

  if (provider === "github") {
    const rawRepo =
      (typeof args.repo === "string" && args.repo.trim()) ||
      (typeof args.resource === "string" && args.resource.trim()) ||
      defaultRepo;
    resource = rawRepo;
    delete params.repo;
    delete params.resource;
  } else if (provider === "pagos") {
    resource =
      (typeof args.merchant === "string" && args.merchant.trim()) ||
      (typeof args.resource === "string" && args.resource.trim()) ||
      "unknown-merchant";
    amount_cents =
      typeof args.amount_cents === "number" ? args.amount_cents : undefined;
    delete params.merchant;
    delete params.resource;
    delete params.amount_cents;
  } else {
    const rawRes =
      (typeof args.resource === "string" && args.resource.trim()) || "";
    resource = rawRes.includes(":") ? rawRes : rawRes ? `${provider}:${rawRes}` : "";
    delete params.resource;
  }

  delete params.untrusted_context;
  return { provider, action, resource, amount_cents, params };
}
