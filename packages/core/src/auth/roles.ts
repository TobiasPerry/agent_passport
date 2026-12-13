import type {
  AgentProfile,
  AgentRole,
  AuthorityCapability,
  CapabilityScope,
  EffectivePermissions,
  ParamRule,
  PrincipalType,
  Provider,
  ValidHoursUtc,
} from "@agent-passport/contracts";
import { intersectScope } from "../crypto/attenuation";

// ============================================================================
// Headless Granular & Composable Role Algebra (0 UI / Next.js dependencies)
// Works identically across MCP, CIMD/OAuth 2.1, SDK, and HTTP transports.
// ============================================================================

export const EMPTY_CAPABILITY_SCOPE: CapabilityScope = {
  providers: [],
  actions: [],
  allowed_resources: [],
  max_spend_cents: 0,
  max_delegation_depth: 0,
};

function unique<T>(items: readonly T[]): T[] {
  return Array.from(new Set(items));
}

/**
 * Returns the deduplicated list of role IDs bound to an agent, seamlessly
 * supporting both single-role (`role_id`) and stacked multi-role (`role_ids`).
 */
export function getAgentRoleIds(
  agent: Pick<AgentProfile, "role_id" | "role_ids">
): string[] {
  const ids: string[] = [];
  if (agent.role_ids && agent.role_ids.length > 0) {
    for (const id of agent.role_ids) {
      if (id.trim()) ids.push(id.trim());
    }
  }
  if (agent.role_id && agent.role_id.trim()) {
    if (!ids.includes(agent.role_id.trim())) {
      ids.unshift(agent.role_id.trim());
    }
  }
  return unique(ids);
}

/**
 * Resolves the effective authority capabilities for a single role, inferring
 * sensible least-privilege defaults for preset AgentRoles that omit `capabilities`.
 */
export function getRoleCapabilities(role: AgentRole): AuthorityCapability[] {
  if (role.capabilities) {
    return unique(role.capabilities);
  }
  if (role.mode === "restrict") {
    return [];
  }
  const defaults: AuthorityCapability[] = [
    "passport:mint",
    "passport:execute",
    "passport:revoke:self",
    "role:read",
    "trace:read",
  ];
  if (role.max_delegation_depth > 0) {
    defaults.push("passport:delegate");
  }
  return defaults;
}

function isRoleCompatibleWithPrincipal(
  role: AgentRole,
  principalType: PrincipalType
): boolean {
  if (!role.principal_types || role.principal_types.length === 0) {
    // By default, non-human roles apply to agents/sub-agents unless explicitly marked
    return true;
  }
  return role.principal_types.includes(principalType);
}

function unionParamRules(scopes: readonly CapabilityScope[]): ParamRule[] | undefined {
  const byAction = new Map<string, ParamRule[]>();
  for (const s of scopes) {
    for (const rule of s.param_rules ?? []) {
      const list = byAction.get(rule.action) ?? [];
      list.push(rule);
      byAction.set(rule.action, list);
    }
  }
  if (byAction.size === 0) return undefined;

  const merged: ParamRule[] = [];
  for (const [action, rules] of byAction.entries()) {
    const required_labels = unique(rules.flatMap((r) => r.required_labels ?? []));
    const blocked_patterns = unique(rules.flatMap((r) => r.blocked_patterns ?? []));

    const branchLists = rules
      .map((r) => r.allowed_branch_prefixes)
      .filter((b): b is string[] => b !== undefined);
    const allowed_branch_prefixes =
      branchLists.length === rules.length && branchLists.length > 0
        ? unique(branchLists.flat())
        : undefined;

    const domainLists = rules
      .map((r) => r.allowed_recipient_domains)
      .filter((d): d is string[] => d !== undefined);
    const allowed_recipient_domains =
      domainLists.length === rules.length && domainLists.length > 0
        ? unique(domainLists.flat().map((d) => d.toLowerCase()))
        : undefined;

    const out: ParamRule = { action };
    if (required_labels.length > 0) out.required_labels = required_labels;
    if (blocked_patterns.length > 0) out.blocked_patterns = blocked_patterns;
    if (allowed_branch_prefixes !== undefined) {
      out.allowed_branch_prefixes = allowed_branch_prefixes;
    }
    if (allowed_recipient_domains !== undefined) {
      out.allowed_recipient_domains = allowed_recipient_domains;
    }
    merged.push(out);
  }
  return merged;
}

function unionGrantScopes(scopes: readonly CapabilityScope[]): CapabilityScope {
  if (scopes.length === 0) {
    return { ...EMPTY_CAPABILITY_SCOPE };
  }

  const providers = unique<Provider>(scopes.flatMap((s) => s.providers));
  const actions = unique<string>(scopes.flatMap((s) => s.actions));

  const allResources = scopes.flatMap((s) => s.allowed_resources);
  const allowed_resources = allResources.includes("*")
    ? ["*"]
    : unique(allResources);

  const max_spend_cents = scopes.reduce(
    (max, s) => Math.max(max, Math.max(0, Math.floor(s.max_spend_cents))),
    0
  );

  // Conservative across grant roles: preserve the tightest human approval threshold set
  const approvalThresholds = scopes
    .map((s) => s.human_approval_above_cents)
    .filter((v): v is number => v !== undefined);
  const human_approval_above_cents =
    approvalThresholds.length > 0 ? Math.min(...approvalThresholds) : undefined;

  const perTxCaps = scopes
    .map((s) => s.max_spend_per_tx_cents)
    .filter((v): v is number => v !== undefined);
  const max_spend_per_tx_cents =
    perTxCaps.length === scopes.length && perTxCaps.length > 0
      ? Math.max(...perTxCaps)
      : perTxCaps.length > 0 && scopes.every((s) => s.max_spend_cents === 0 || s.max_spend_per_tx_cents !== undefined)
      ? Math.max(...perTxCaps)
      : undefined;

  const callCaps = scopes
    .map((s) => s.max_calls)
    .filter((v): v is number => v !== undefined);
  const max_calls =
    callCaps.length === scopes.length && callCaps.length > 0
      ? Math.max(...callCaps)
      : undefined;

  const depthCaps = scopes
    .map((s) => s.max_delegation_depth)
    .filter((v): v is number => v !== undefined);
  const max_delegation_depth =
    depthCaps.length > 0 ? Math.max(...depthCaps) : undefined;

  const idleTtls = scopes
    .map((s) => s.idle_ttl_seconds)
    .filter((v): v is number => v !== undefined);
  const idle_ttl_seconds =
    idleTtls.length === scopes.length && idleTtls.length > 0
      ? Math.max(...idleTtls)
      : undefined;

  const validHourWindows = scopes
    .map((s) => s.valid_hours_utc)
    .filter((v): v is ValidHoursUtc => v !== undefined);
  const valid_hours_utc =
    validHourWindows.length === scopes.length && validHourWindows.length > 0
      ? validHourWindows[0]
      : undefined;

  // dry_run stays true only if every grant role mandates dry_run
  const dry_run = scopes.every((s) => s.dry_run === true) ? true : undefined;

  const quorumReqs = scopes
    .map((s) => s.require_approvals)
    .filter((v): v is number => v !== undefined);
  const require_approvals =
    quorumReqs.length > 0 ? Math.max(...quorumReqs) : undefined;

  const param_rules = unionParamRules(scopes);

  const result: CapabilityScope = {
    providers,
    actions,
    allowed_resources,
    max_spend_cents,
  };

  if (human_approval_above_cents !== undefined) {
    result.human_approval_above_cents = human_approval_above_cents;
  }
  if (max_spend_per_tx_cents !== undefined) {
    result.max_spend_per_tx_cents = Math.min(max_spend_per_tx_cents, max_spend_cents);
  }
  if (max_calls !== undefined) {
    result.max_calls = max_calls;
  }
  if (max_delegation_depth !== undefined) {
    result.max_delegation_depth = max_delegation_depth;
  }
  if (valid_hours_utc !== undefined) {
    result.valid_hours_utc = valid_hours_utc;
  }
  if (idle_ttl_seconds !== undefined) {
    result.idle_ttl_seconds = idle_ttl_seconds;
  }
  if (dry_run) {
    result.dry_run = true;
  }
  if (require_approvals !== undefined) {
    result.require_approvals = require_approvals;
  }
  if (param_rules && param_rules.length > 0) {
    result.param_rules = param_rules;
  }

  return result;
}

/**
 * Applies a partial scope restriction monotonically to `baseScope` via `intersectScope`.
 * Omitted fields pass through unchanged; specified fields can ONLY narrow `baseScope`.
 */
export function applyPartialScopeRestriction(
  baseScope: CapabilityScope,
  restriction: Partial<CapabilityScope>
): CapabilityScope {
  const ceiling: CapabilityScope = {
    providers: restriction.providers ?? baseScope.providers,
    actions: restriction.actions ?? baseScope.actions,
    allowed_resources:
      restriction.allowed_resources ?? baseScope.allowed_resources,
    max_spend_cents: restriction.max_spend_cents ?? baseScope.max_spend_cents,
  };

  if (restriction.human_approval_above_cents !== undefined) {
    ceiling.human_approval_above_cents = restriction.human_approval_above_cents;
  }
  if (restriction.max_spend_per_tx_cents !== undefined) {
    ceiling.max_spend_per_tx_cents = restriction.max_spend_per_tx_cents;
  }
  if (restriction.max_calls !== undefined) {
    ceiling.max_calls = restriction.max_calls;
  }
  if (restriction.max_delegation_depth !== undefined) {
    ceiling.max_delegation_depth = restriction.max_delegation_depth;
  }
  if (restriction.valid_hours_utc !== undefined) {
    ceiling.valid_hours_utc = restriction.valid_hours_utc;
  }
  if (restriction.idle_ttl_seconds !== undefined) {
    ceiling.idle_ttl_seconds = restriction.idle_ttl_seconds;
  }
  if (restriction.dry_run !== undefined) {
    ceiling.dry_run = restriction.dry_run;
  }
  if (restriction.require_approvals !== undefined) {
    ceiling.require_approvals = restriction.require_approvals;
  }
  if (restriction.param_rules !== undefined) {
    ceiling.param_rules = restriction.param_rules;
  }

  return intersectScope(baseScope, ceiling);
}

/**
 * Deterministically composes any combination of stacked `grant` roles,
 * monotonic `restrict` guardrail roles, and an optional per-agent `ceilingOverride`
 * into a single `EffectivePermissions` object.
 *
 * Fail-closed: zero active grant roles yields an empty scope and zero capabilities.
 */
export function composeRolePermissions(input: {
  principalId: string;
  principalType: PrincipalType;
  roleIds: readonly string[];
  rolesRegistry: ReadonlyMap<string, AgentRole>;
  ceilingOverride?: Partial<CapabilityScope>;
  /** Limits a person set for this agent. They replace the ones its grant roles give, not the guardrails. */
  customCeiling?: CapabilityScope;
}): EffectivePermissions {
  const requestedIds = unique(input.roleIds.map((r) => r.trim()).filter(Boolean));
  const activeRoles: AgentRole[] = [];
  const roleVersions: Record<string, number> = {};

  for (const id of requestedIds) {
    const role = input.rolesRegistry.get(id);
    if (!role) continue;
    if (role.active === false) continue;
    if (!isRoleCompatibleWithPrincipal(role, input.principalType)) continue;
    activeRoles.push(role);
    roleVersions[role.role_id] = role.version ?? 1;
  }

  const grantRoles = activeRoles.filter((r) => (r.mode ?? "grant") === "grant");
  const restrictRoles = activeRoles.filter((r) => r.mode === "restrict");

  // 1. Union additive `grant` roles
  let capabilities = unique<AuthorityCapability>(
    grantRoles.flatMap((r) => getRoleCapabilities(r))
  );
  let ceilingScope = unionGrantScopes(grantRoles.map((r) => r.ceiling_scope));
  // With every grant role switched off, the agent can do nothing, whatever its own limits say.
  if (input.customCeiling && (grantRoles.length > 0 || requestedIds.length === 0)) {
    ceilingScope = { ...input.customCeiling };
  }
  let allowedChildRoles = unique(
    grantRoles.flatMap((r) => r.allowed_child_roles ?? [])
  );
  let maxDelegationDepth = grantRoles.reduce(
    (max, r) => Math.max(max, r.max_delegation_depth ?? 0),
    0
  );
  let maxTtlSeconds = grantRoles.reduce(
    (max, r) => Math.max(max, r.max_ttl_seconds ?? 1800),
    grantRoles.length > 0 ? 0 : 1800
  );
  let semanticRiskThreshold =
    grantRoles.length > 0
      ? Math.min(...grantRoles.map((r) => r.semantic_risk_threshold ?? 55))
      : 55;

  // Sub-agents can NEVER directly mint root passports even if assigned a grant role
  if (input.principalType === "sub_agent") {
    capabilities = capabilities.filter(
      (c) =>
        c !== "*" &&
        c !== "passport:mint" &&
        c !== "approval:decide" &&
        c !== "role:manage" &&
        c !== "agent:manage" &&
        c !== "vault:manage"
    );
  }

  // Agents (non-human) can NEVER exercise human-only control-plane capabilities
  if (input.principalType !== "human") {
    capabilities = capabilities.filter(
      (c) =>
        c !== "*" &&
        c !== "approval:decide" &&
        c !== "role:manage" &&
        c !== "agent:manage" &&
        c !== "vault:manage"
    );
  }

  // 2. Monotonically intersect every `restrict` guardrail role
  for (const guard of restrictRoles) {
    const restriction = guard.scope_restrictions ?? guard.ceiling_scope;
    if (restriction) {
      ceilingScope = applyPartialScopeRestriction(ceilingScope, restriction);
    }

    if (guard.denied_capabilities && guard.denied_capabilities.length > 0) {
      const denied = new Set(guard.denied_capabilities);
      capabilities = capabilities.filter((c) => !denied.has(c));
    }

    if (
      guard.scope_restrictions?.max_delegation_depth !== undefined ||
      guard.max_delegation_depth === 0
    ) {
      const guardDepth =
        guard.scope_restrictions?.max_delegation_depth ??
        guard.max_delegation_depth;
      maxDelegationDepth = Math.min(maxDelegationDepth, guardDepth);
    }

    if (guard.max_ttl_seconds !== undefined) {
      maxTtlSeconds = Math.min(maxTtlSeconds, guard.max_ttl_seconds);
    }
    if (guard.semantic_risk_threshold !== undefined) {
      semanticRiskThreshold = Math.min(
        semanticRiskThreshold,
        guard.semantic_risk_threshold
      );
    }
    if (guard.allowed_child_roles && guard.allowed_child_roles.length > 0) {
      const allowedSet = new Set(guard.allowed_child_roles);
      allowedChildRoles = allowedChildRoles.filter((c) => allowedSet.has(c));
    }
  }

  // 3. Apply optional per-agent ceiling override (strictly narrowing)
  if (input.ceilingOverride) {
    ceilingScope = applyPartialScopeRestriction(
      ceilingScope,
      input.ceilingOverride
    );
  }

  // Keep delegation depth consistent between ceiling_scope and metadata
  if (ceilingScope.max_delegation_depth !== undefined) {
    maxDelegationDepth = Math.min(
      maxDelegationDepth,
      ceilingScope.max_delegation_depth
    );
  } else if (grantRoles.length > 0) {
    ceilingScope.max_delegation_depth = maxDelegationDepth;
  }

  if (maxDelegationDepth <= 0) {
    capabilities = capabilities.filter((c) => c !== "passport:delegate");
    allowedChildRoles = [];
  }

  return {
    principal_id: input.principalId,
    principal_type: input.principalType,
    role_ids: requestedIds,
    active_roles: activeRoles.map((r) => r.role_id),
    capabilities,
    ceiling_scope: ceilingScope,
    allowed_child_roles: allowedChildRoles,
    max_delegation_depth: maxDelegationDepth,
    max_ttl_seconds: Math.max(60, maxTtlSeconds),
    semantic_risk_threshold: semanticRiskThreshold,
    role_versions: roleVersions,
  };
}

export function hasAuthorityCapability(
  effective: Pick<EffectivePermissions, "capabilities">,
  required: AuthorityCapability
): boolean {
  return (
    effective.capabilities.includes("*") ||
    effective.capabilities.includes(required)
  );
}

/** What an agent may do right now. Every check and every screen gets it from here. */
export function effectivePermissionsOf(
  agent: AgentProfile,
  rolesRegistry: ReadonlyMap<string, AgentRole>
): EffectivePermissions {
  return composeRolePermissions({
    principalId: agent.agent_id,
    principalType: agent.is_sub_agent ? "sub_agent" : "agent",
    roleIds: getAgentRoleIds(agent),
    rolesRegistry,
    ceilingOverride: agent.ceiling_override,
    customCeiling: agent.ceiling_custom ? agent.ceiling_scope : undefined,
  });
}
