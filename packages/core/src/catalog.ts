import { z } from "zod";

// ============================================================================
// Every action an agent can ever perform. To add one: an entry here, a permission set in
// chief/issuance.ts that grants it, and its API call in the vault. An action that is not
// listed here is blocked.
// ============================================================================

export type ActionDef = {
  describe: string; // what the agent reads when this is offered as a tool
  does: (resource: string) => string; // what the judge reads
  kind: "read" | "publish" | "spend"; // decides which checks the judge runs
  humanIfNoJudge?: boolean; // a person must approve while the LLM judge is unavailable
  params: z.AnyZodObject;
};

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
  "pagos:pay": {
    describe: "Pay a merchant, within the passport's spend limit.",
    does: (r) => `Pay ${r}`,
    kind: "spend",
    humanIfNoJudge: true,
    params: z.object({ memo: z.string().optional().describe("What is being bought") }).passthrough(),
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
