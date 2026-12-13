// OWNED BY: DEV 3 (see DEV3_MISSION_CONTROL.md)
// Which vault keys and connected systems one agent may draw on.
// These helpers only edit the agent's ceiling_scope. It is saved through POST /api/vault
// (update_ceiling) and enforced server-side, at issuance and again on every call.

import type {
  AgentProfile,
  AgentRole,
  CapabilityScope,
  UpstreamMcpServerSummary,
  VaultSummary,
} from "@agent-passport/contracts";

/** Services whose key lives in the vault (packages/core/src/catalog.ts). */
export const VAULT_KEY_IDS = ["github", "slack", "linear", "vercel", "pagos"] as const;
export type VaultKeyId = (typeof VAULT_KEY_IDS)[number];

export type VaultEntry =
  | { kind: "key"; id: VaultKeyId }
  | { kind: "system"; upstream: UpstreamMcpServerSummary };

export const entryKey = (e: VaultEntry) => (e.kind === "key" ? e.id : `mcp:${e.upstream.upstream_id}`);

const uniq = <T,>(items: T[]) => [...new Set(items)];

/**
 * True when the vault can back this built-in service: it holds a key for it, or Safe demo mode
 * simulates it. The wallet is always there.
 */
export function presetInVault(vault: VaultSummary, id: VaultKeyId): boolean {
  if (id === "pagos" || vault.mock_mode) return true;
  return id === "github"
    ? Boolean(vault.connected_services?.github ?? vault.github_connected)
    : Boolean(vault.connected_services?.[id]);
}

/** What the vault holds right now, in the order the Vault screen lists it, the wallet last. */
export function vaultEntries(vault: VaultSummary, upstreams: readonly UpstreamMcpServerSummary[]): VaultEntry[] {
  return [
    ...VAULT_KEY_IDS.filter((id) => id !== "pagos" && presetInVault(vault, id)).map((id) => ({ kind: "key" as const, id })),
    ...upstreams.filter((u) => u.enabled).map((upstream) => ({ kind: "system" as const, upstream })),
    { kind: "key", id: "pagos" },
  ];
}

/**
 * `scope` without the built-in services the vault has no key for: what an agent can really ask
 * for. The server applies the same rule when a passport is requested (backedByVault in core).
 */
export function inVault(scope: CapabilityScope, vault: VaultSummary): CapabilityScope {
  const missing: string[] = VAULT_KEY_IDS.filter((id) => !presetInVault(vault, id));
  if (!missing.length) return scope;
  return {
    ...scope,
    providers: scope.providers.filter((p) => !missing.includes(p)),
    actions: scope.actions.filter((a) => !missing.includes(a.split(":")[0])),
  };
}

/** Mirrors serviceOf in the catalog: repos are "owner/name", merchants are bare domains. */
function keyOfResource(resource: string): VaultKeyId {
  const prefix = resource.split(":")[0] as VaultKeyId;
  if (resource.includes(":") && VAULT_KEY_IDS.includes(prefix)) return prefix;
  return resource.includes("/") ? "github" : "pagos";
}

/** Everything this agent could be given: its current limits plus what its roles allow. */
export function grantableScope(
  agent: AgentProfile,
  roles: readonly AgentRole[],
  earlier?: CapabilityScope
): CapabilityScope {
  const roleIds = agent.role_ids ?? (agent.role_id ? [agent.role_id] : []);
  const scopes = [
    agent.ceiling_scope,
    ...(earlier ? [earlier] : []),
    ...roles
      .filter((r) => roleIds.includes(r.role_id) && (r.mode ?? "grant") === "grant" && r.active !== false)
      .map((r) => r.ceiling_scope),
  ];
  return {
    providers: uniq(scopes.flatMap((s) => s.providers)),
    actions: uniq(scopes.flatMap((s) => s.actions)),
    allowed_resources: uniq(scopes.flatMap((s) => s.allowed_resources)),
    max_spend_cents: Math.max(...scopes.map((s) => s.max_spend_cents)),
  };
}

export function hasAccess(scope: CapabilityScope, entry: VaultEntry): boolean {
  if (entry.kind === "key") {
    const { id } = entry;
    if (!scope.providers.includes(id) || !scope.actions.some((a) => a.startsWith(`${id}:`))) return false;
    return id !== "pagos" || scope.max_spend_cents > 0;
  }
  const { upstream_id, domain } = entry.upstream;
  return (
    scope.providers.includes("mcp") &&
    scope.actions.some((a) => a === "mcp:*" || a.startsWith(`mcp:${upstream_id}:`)) &&
    scope.allowed_resources.some((r) => r === "*" || r === upstream_id || r === domain)
  );
}

/**
 * The agent's limits with one key or system switched on or off. Everything else is kept.
 * Switching on restores what `grantable` holds for it, never more.
 */
export function withAccess(
  scope: CapabilityScope,
  entry: VaultEntry,
  on: boolean,
  grantable: CapabilityScope,
  upstreams: readonly UpstreamMcpServerSummary[]
): CapabilityScope {
  const systemResources = new Set(upstreams.flatMap((u) => [u.upstream_id, u.domain]));
  const belongsTo = (r: string, id: VaultKeyId) =>
    r !== "*" && !systemResources.has(r) && keyOfResource(r) === id;
  // "*" reaches every resource. It is safe to keep or restore: without the actions it grants nothing.
  const wildcard = grantable.allowed_resources.includes("*") ? ["*"] : [];

  if (entry.kind === "key") {
    const { id } = entry;
    if (!on) {
      return {
        ...scope,
        providers: scope.providers.filter((p) => p !== id),
        actions: scope.actions.filter((a) => !a.startsWith(`${id}:`)),
        allowed_resources: scope.allowed_resources.filter((r) => !belongsTo(r, id)),
        ...(id === "pagos" ? { max_spend_cents: 0 } : {}),
      };
    }
    return {
      ...scope,
      providers: uniq([...scope.providers, id]),
      actions: uniq([...scope.actions, ...grantable.actions.filter((a) => a.startsWith(`${id}:`))]),
      allowed_resources: uniq([
        ...scope.allowed_resources,
        ...wildcard,
        ...grantable.allowed_resources.filter((r) => belongsTo(r, id)),
      ]),
      ...(id === "pagos" ? { max_spend_cents: scope.max_spend_cents || grantable.max_spend_cents } : {}),
    };
  }

  const { upstream_id, domain } = entry.upstream;
  const own = (a: string) => a.startsWith(`mcp:${upstream_id}:`);
  if (!on) {
    // "mcp:*" covers every system, so name the ones that stay before dropping this one.
    const staying = scope.actions.includes("mcp:*")
      ? upstreams
          .filter((u) => u.upstream_id !== upstream_id && hasAccess(scope, { kind: "system", upstream: u }))
          .map((u) => `mcp:${u.upstream_id}:*`)
      : [];
    const actions = uniq([...scope.actions.filter((a) => a !== "mcp:*" && !own(a)), ...staying]);
    return {
      ...scope,
      actions,
      providers: actions.some((a) => a.startsWith("mcp:"))
        ? scope.providers
        : scope.providers.filter((p) => p !== "mcp"),
      allowed_resources: scope.allowed_resources.filter((r) => r !== upstream_id && r !== domain),
    };
  }
  const named = grantable.actions.filter(own);
  const resources = grantable.allowed_resources.filter((r) => r === upstream_id || r === domain);
  return {
    ...scope,
    providers: uniq([...scope.providers, "mcp"]),
    actions: uniq([...scope.actions, ...(named.length ? named : [`mcp:${upstream_id}:*`])]),
    allowed_resources: scope.allowed_resources.includes("*")
      ? scope.allowed_resources
      : uniq([...scope.allowed_resources, ...(resources.length ? resources : [upstream_id, domain])]),
  };
}
