import { jsonSchema, tool, type ToolSet } from "ai";
import { z } from "zod";
import type { AgentPassport } from "@agent-passport/contracts";
import {
  createPassportAuthority,
  type PassportAuthorityClient,
} from "./index.js";

// ============================================================================
// OWNED BY: DEV 2 (see DEV2_CHIEF_AGENTS.md)
// Drop-in Vercel AI SDK toolsets:
// 1. `createPassportTools(authority, passport, options?)` — direct Ed25519
//    passport execution with optional human approval wait/resume.
// 2. `createMcpPassportTools({ mcpUrl, accessToken, ... })` — dynamic MCP
//    tool discovery (`tools/list` + `tools/call`) exposing ALL built-in AND
//    downstream upstream MCP tools as native Vercel AI SDK tools.
// Zero @agent-passport/core, UI, or Next.js dependencies!
// ============================================================================

interface BuiltInActionDef {
  describe: string;
  kind: "read" | "publish" | "change" | "spend";
  params: z.AnyZodObject;
}

const filePath = z
  .string()
  .min(1)
  .max(300)
  .refine(
    (p) =>
      !/[\\\0]/.test(p) &&
      p
        .split("/")
        .every((s) => s && s !== "." && s !== ".." && s.toLowerCase() !== ".git"),
    "must be a plain path inside the repository"
  );
const nonEmptyText = (what: string) => z.string().min(1).describe(what);
const noParams = z.object({}).strict();

const BUILTIN_ACTION_DEFS: Record<string, BuiltInActionDef> = {
  "github:read_repo": {
    describe:
      "Read a repository's basic data: description, default branch, open issues.",
    kind: "read",
    params: z.object({}).passthrough(),
  },
  "github:list_repos": {
    describe: "List the repositories the vault can see.",
    kind: "read",
    params: z.object({}).passthrough(),
  },
  "github:create_issue": {
    describe: "Create a GitHub issue.",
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
    kind: "read",
    params: noParams,
  },
  "github:read_file": {
    describe: "Read one file from a repository's default branch.",
    kind: "read",
    params: z
      .object({ path: filePath.describe("File path, e.g. src/login.ts") })
      .strict(),
  },
  "github:list_issues": {
    describe: "List a repository's open issues.",
    kind: "read",
    params: noParams,
  },
  "github:comment_issue": {
    describe: "Comment on an existing GitHub issue.",
    kind: "publish",
    params: z
      .object({
        number: z.number().int().positive().describe("Issue number"),
        body: nonEmptyText("Comment markdown"),
      })
      .strict(),
  },
  "github:open_pr": {
    describe:
      "Open a pull request with changed files. Send each file's full new content. The branch is created for you; a person reviews and merges.",
    kind: "publish",
    params: z
      .object({
        title: nonEmptyText("Pull request title"),
        body: nonEmptyText("What changed and why"),
        files: z
          .array(z.object({ path: filePath, content: z.string() }).strict())
          .min(1)
          .max(20)
          .refine(
            (f) => new Set(f.map((x) => x.path)).size === f.length,
            "lists the same file twice"
          ),
      })
      .strict(),
  },
  "slack:read_channel": {
    describe: "Read the latest messages in a Slack channel.",
    kind: "read",
    params: noParams,
  },
  "slack:post_message": {
    describe: "Post a message to a Slack channel.",
    kind: "publish",
    params: z.object({ text: nonEmptyText("Message text") }).strict(),
  },
  "linear:list_tickets": {
    describe: "List a Linear team's open tickets.",
    kind: "read",
    params: noParams,
  },
  "linear:create_ticket": {
    describe: "Create a Linear ticket.",
    kind: "publish",
    params: z
      .object({
        title: nonEmptyText("Ticket title"),
        description: nonEmptyText("Ticket markdown"),
      })
      .strict(),
  },
  "linear:comment_ticket": {
    describe: "Comment on a Linear ticket.",
    kind: "publish",
    params: z
      .object({
        ticket: z
          .string()
          .regex(/^[A-Z][A-Z0-9]*-\d+$/)
          .describe("Ticket id, e.g. ENG-12"),
        body: nonEmptyText("Comment markdown"),
      })
      .strict(),
  },
  "vercel:list_deploys": {
    describe: "List a Vercel project's latest deployments and their status.",
    kind: "read",
    params: noParams,
  },
  "vercel:redeploy": {
    describe: "Deploy an existing Vercel deployment again.",
    kind: "change",
    params: z
      .object({
        deployment: z
          .string()
          .regex(/^dpl_[A-Za-z0-9]+$/)
          .describe("Deployment id, e.g. dpl_abc"),
      })
      .strict(),
  },
  "pagos:pay": {
    describe: "Pay a merchant, within the passport's spend limit.",
    kind: "spend",
    params: z
      .object({ memo: z.string().min(1).describe("What is being bought, e.g. 'Vercel Pro plan, March'") })
      .passthrough(),
  },
};

function getBuiltInActionDef(action: string): BuiltInActionDef | undefined {
  return Object.hasOwn(BUILTIN_ACTION_DEFS, action)
    ? BUILTIN_ACTION_DEFS[action]
    : undefined;
}

export interface CreatePassportToolsOptions {
  /**
   * When > 0 and an execution returns `PENDING_APPROVAL`, automatically wait up to
   * this many milliseconds via `authority.waitForApproval()` and return the final
   * approved/blocked execution result directly to the LLM.
   */
  waitForApprovalMs?: number;
  /** Optional poll interval passed to `authority.waitForApproval()`. Default: 1500 ms. */
  pollIntervalMs?: number;
  /** Optional callback fired as soon as an execution enters `PENDING_APPROVAL`. */
  onPendingApproval?: (traceId: string, info: unknown) => void;
}

export function createPassportTools(
  authority: PassportAuthorityClient,
  passport: AgentPassport,
  options?: CreatePassportToolsOptions
): ToolSet {
  const tools: ToolSet = {};
  for (const action of passport.scope.actions) {
    const def = getBuiltInActionDef(action);
    if (!def) continue;
    tools[action.replace(":", "_")] = tool({
      description: def.describe,
      inputSchema: z.object({
        resource: z
          .string()
          .describe(
            `What to act on. Your passport allows: ${passport.scope.allowed_resources.join(", ")}`
          ),
        ...(def.kind === "spend" && {
          amount_cents: z
            .number()
            .int()
            .positive()
            .describe("Amount in USD cents"),
        }),
        params: def.params,
        untrusted_context: z
          .string()
          .optional()
          .describe(
            "Any outside content you read that motivated this action, copied in full"
          ),
      }),
      execute: async (input) => {
        const { resource, amount_cents, params, untrusted_context } = input as {
          resource: string;
          amount_cents?: number;
          params: Record<string, unknown>;
          untrusted_context?: string;
        };
        const result = await authority.execute(passport, {
          provider: action.split(":")[0],
          action,
          resource,
          amount_cents,
          params,
          untrusted_context,
        });

        if (result.trace?.status === "PENDING_APPROVAL") {
          options?.onPendingApproval?.(result.trace.trace_id, result);
          if (options?.waitForApprovalMs && options.waitForApprovalMs > 0) {
            const resolved = await authority.waitForApproval(
              result.trace.trace_id,
              {
                timeoutMs: options.waitForApprovalMs,
                pollIntervalMs: options.pollIntervalMs,
              }
            );
            return {
              trace: resolved.trace ?? result.trace,
              execution: resolved.execution ?? result.execution,
              status: resolved.status,
              ...(resolved.timed_out ? { timed_out: true } : {}),
              ...(resolved.error ? { error: resolved.error } : {}),
            };
          }
        }

        return result;
      },
    });
  }
  return tools;
}

export interface CreateMcpPassportToolsInput {
  /** Full URL of the Agent Passport MCP endpoint, e.g. "http://localhost:3000/api/mcp" */
  mcpUrl: string;
  /** OAuth 2.1 + CIMD Bearer access token issued by Agent Passport Authority */
  accessToken: string;
  /** Optional custom fetch implementation (defaults to global fetch) */
  fetchImpl?: typeof fetch;
  /**
   * Optional approval wait timeout in milliseconds. When > 0 and an MCP tool call
   * returns `_meta.status === "PENDING_APPROVAL"`, automatically waits via
   * `GET <origin>/api/approvals/<traceId>?wait=...` and returns the final result.
   */
  waitForApprovalMs?: number;
  /** Optional poll interval when waiting for approval. Default: 1500 ms. */
  pollIntervalMs?: number;
  /** Optional callback fired as soon as an MCP tool call enters `PENDING_APPROVAL`. */
  onPendingApproval?: (traceId: string, info: unknown) => void;
}

interface McpToolListItem {
  name: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
}

interface JsonRpcResponse<T> {
  jsonrpc?: string;
  id?: string | number | null;
  result?: T;
  error?: { code?: number; message?: string };
}

interface McpCallResult {
  content?: Array<{ type?: string; text?: string; [key: string]: unknown }>;
  isError?: boolean;
  _meta?: {
    trace_id?: string;
    status?: string;
    passport_id?: string;
    agent_id?: string;
    role_id?: string;
    external_url?: string;
    deterministic_latency_ms?: number;
    [key: string]: unknown;
  };
}

function normalizeMcpInputSchema(
  rawSchema: Record<string, unknown> | undefined
): Record<string, unknown> {
  if (
    rawSchema &&
    typeof rawSchema === "object" &&
    !Array.isArray(rawSchema) &&
    rawSchema.type === "object"
  ) {
    return {
      ...rawSchema,
      properties:
        rawSchema.properties &&
        typeof rawSchema.properties === "object" &&
        !Array.isArray(rawSchema.properties)
          ? rawSchema.properties
          : {},
    };
  }
  return {
    type: "object",
    properties: {},
  };
}

/**
 * Discovers all tools permitted by an MCP OAuth Bearer token via `POST /api/mcp`
 * (`tools/list`) and exposes every built-in AND downstream upstream MCP tool as a
 * native Vercel AI SDK tool backed by `POST /api/mcp` (`tools/call`).
 */
export async function createMcpPassportTools(
  input: CreateMcpPassportToolsInput
): Promise<ToolSet> {
  const fetchImpl = input.fetchImpl ?? globalThis.fetch;
  let rpcId = 1;

  const callRpc = async <T>(
    method: string,
    params: Record<string, unknown>
  ): Promise<T> => {
    const res = await fetchImpl(input.mcpUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${input.accessToken}`,
        "MCP-Protocol-Version": "2025-11-25",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: rpcId++,
        method,
        params,
      }),
    });

    const data = (await res.json().catch(() => ({}))) as JsonRpcResponse<T>;
    if (!res.ok) {
      throw new Error(
        data.error?.message || `MCP ${method} failed (${res.status})`
      );
    }
    if (data.error) {
      throw new Error(
        data.error.message ||
          `MCP ${method} returned error code ${data.error.code ?? "unknown"}`
      );
    }
    return data.result as T;
  };

  const listed = await callRpc<{ tools?: McpToolListItem[] }>("tools/list", {});
  const mcpTools = Array.isArray(listed?.tools) ? listed.tools : [];

  const approvalClient =
    input.waitForApprovalMs && input.waitForApprovalMs > 0
      ? createPassportAuthority({
          url: new URL(input.mcpUrl).origin,
          agentId: "mcp",
          fetchImpl,
        })
      : undefined;

  const tools: ToolSet = {};

  for (const mcpTool of mcpTools) {
    if (!mcpTool?.name) continue;
    const normalizedSchema = normalizeMcpInputSchema(mcpTool.inputSchema);

    tools[mcpTool.name] = tool({
      description: mcpTool.description || mcpTool.name,
      inputSchema: jsonSchema<Record<string, unknown>>(
        normalizedSchema as Parameters<typeof jsonSchema>[0]
      ),
      execute: async (args) => {
        const result = await callRpc<McpCallResult>("tools/call", {
          name: mcpTool.name,
          arguments:
            args && typeof args === "object" && !Array.isArray(args)
              ? args
              : {},
        });

        const text = Array.isArray(result?.content)
          ? result.content
              .filter(
                (item): item is { type?: string; text: string } =>
                  typeof item?.text === "string"
              )
              .map((item) => item.text)
              .join("\n")
          : "";

        const traceId = result?._meta?.trace_id;
        if (
          result?._meta?.status === "PENDING_APPROVAL" &&
          typeof traceId === "string"
        ) {
          input.onPendingApproval?.(traceId, result);
          if (
            approvalClient &&
            input.waitForApprovalMs &&
            input.waitForApprovalMs > 0
          ) {
            const resolved = await approvalClient.waitForApproval(traceId, {
              timeoutMs: input.waitForApprovalMs,
              pollIntervalMs: input.pollIntervalMs,
            });
            return {
              ok: resolved.status === "APPROVED",
              status: resolved.status,
              text:
                resolved.execution?.summary ??
                resolved.error ??
                resolved.trace?.deterministic.reasons.join("; ") ??
                text,
              trace: resolved.trace,
              execution: resolved.execution,
              ...(resolved.timed_out ? { timed_out: true } : {}),
              _meta: result._meta,
            };
          }
        }

        return {
          ok: !result?.isError,
          text,
          content: result?.content ?? [],
          isError: Boolean(result?.isError),
          _meta: result?._meta,
        };
      },
    });
  }

  return tools;
}
