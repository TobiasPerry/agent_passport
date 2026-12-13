// OWNED BY: DEV 3 (see DEV3_MISSION_CONTROL.md)
// Display-only helpers for connected systems (upstream MCP servers) in the Vault.
// Enforcement lives server-side in packages/core/src/vault/mcp-upstream.ts
// (isUpstreamToolPermittedByScope); this mirrors it only to label the booklet.

import type {
  AgentPassport,
  UpstreamMcpServerSummary,
  UpstreamMcpTool,
} from "@agent-passport/contracts";

export interface GrantedSystem {
  upstream: UpstreamMcpServerSummary;
  tools: UpstreamMcpTool[];
}

function scopeGrantsTool(
  passport: AgentPassport,
  upstream: UpstreamMcpServerSummary,
  tool: UpstreamMcpTool
): boolean {
  const scope = passport.scope;
  if (!scope.providers.includes("mcp")) return false;
  const actionAllowed =
    scope.actions.includes(tool.action) ||
    scope.actions.includes(`mcp:${upstream.upstream_id}:*`) ||
    scope.actions.includes("mcp:*");
  if (!actionAllowed) return false;
  return (
    scope.allowed_resources.includes("*") ||
    scope.allowed_resources.includes(upstream.upstream_id) ||
    scope.allowed_resources.includes(upstream.domain)
  );
}

/** Connected systems and the tools of each that this passport's scope reaches. */
export function grantedSystemsFor(
  passport: AgentPassport,
  upstreams: readonly UpstreamMcpServerSummary[]
): GrantedSystem[] {
  const out: GrantedSystem[] = [];
  for (const upstream of upstreams) {
    if (!upstream.enabled) continue;
    const tools = upstream.discovered_tools.filter((t) =>
      scopeGrantsTool(passport, upstream, t)
    );
    if (tools.length > 0) out.push({ upstream, tools });
  }
  return out;
}

/** Built-in catalog actions on the passport (everything that is not an upstream MCP tool). */
export function builtInActionsFor(passport: AgentPassport): string[] {
  return passport.scope.actions.filter((a) => !a.startsWith("mcp:"));
}

const SERVICE_NAMES: Record<string, string> = {
  github: "GitHub",
  pagos: "Pagos",
};

/** "github:create_issue" -> { service: "GitHub", label: "Create issue" } */
export function describeAction(action: string): { service: string; label: string } {
  const [service, ...rest] = action.split(":");
  const raw = rest.join(":") || action;
  const label = raw.replace(/[_-]+/g, " ").replace(/^\w/, (c) => c.toUpperCase());
  return {
    service: SERVICE_NAMES[service] ?? service.replace(/^\w/, (c) => c.toUpperCase()),
    label,
  };
}

/** Tool name -> readable label: "create_issue" -> "Create issue". */
export function toolLabel(name: string): string {
  return name.replace(/[_-]+/g, " ").replace(/^\w/, (c) => c.toUpperCase());
}

/** Strip the "[upstream_id] " prefix the proxy adds to discovered tool descriptions. */
export function cleanToolDescription(description: string): string {
  return description.replace(/^\[[^\]]+\]\s*/, "");
}

/** Lowercase id the backend accepts: ^[a-z0-9][a-z0-9_-]*$, max 48. */
export function slugifyUpstreamId(name: string): string {
  const slug = name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return slug || "system";
}
