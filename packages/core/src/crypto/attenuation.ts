import type {
  AgentRole,
  CapabilityScope,
  ParamRule,
  Provider,
  ValidHoursUtc,
} from "@agent-passport/contracts";

// ============================================================================
// OWNED BY: DEV 1 (see DEV1_CORE_VAULT.md)
// Pure deterministic scope intersection and strict subset verification.
// ============================================================================

export interface AttenuationOptions {
  /**
   * When true, checks/computes a delegation hop (parent -> child) where
   * `max_delegation_depth` must strictly decrement by at least 1.
   */
  isDelegationHop?: boolean;
}

function unique<T>(items: readonly T[]): T[] {
  return Array.from(new Set(items));
}

function clampNonNegativeInt(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.floor(value));
}

function normalizeResources(resources: readonly string[]): string[] {
  return unique(
    resources.map((r) => r.trim()).filter((r) => r.length > 0)
  );
}

function normalizeStrings(values: readonly string[] | undefined): string[] {
  if (!values) return [];
  return unique(values.map((v) => v.trim()).filter((v) => v.length > 0));
}

function minDefinedInt(a?: number, b?: number): number | undefined {
  if (a !== undefined && b !== undefined) {
    return Math.min(clampNonNegativeInt(a), clampNonNegativeInt(b));
  }
  if (b !== undefined) return clampNonNegativeInt(b);
  if (a !== undefined) return clampNonNegativeInt(a);
  return undefined;
}

function expandUtcHours(window: ValidHoursUtc): Set<number> {
  const hours = new Set<number>();
  const start = clampNonNegativeInt(window.start) % 24;
  const end = clampNonNegativeInt(window.end);

  if (window.start === 0 && end >= 24) {
    for (let h = 0; h < 24; h++) hours.add(h);
    return hours;
  }

  const normalizedEnd = end === 24 ? 24 : end % 24;
  if (start < normalizedEnd) {
    for (let h = start; h < normalizedEnd; h++) hours.add(h);
  } else if (start > normalizedEnd) {
    for (let h = start; h < 24; h++) hours.add(h);
    for (let h = 0; h < normalizedEnd; h++) hours.add(h);
  }
  return hours;
}

function isHoursSubset(child: ValidHoursUtc, parent: ValidHoursUtc): boolean {
  const childHours = expandUtcHours(child);
  const parentHours = expandUtcHours(parent);
  for (const h of childHours) {
    if (!parentHours.has(h)) return false;
  }
  return true;
}

function intersectValidHours(
  proposed?: ValidHoursUtc,
  ceiling?: ValidHoursUtc
): ValidHoursUtc | undefined {
  if (!proposed && !ceiling) return undefined;
  if (!proposed) return ceiling;
  if (!ceiling) return proposed;

  if (isHoursSubset(proposed, ceiling)) return proposed;
  if (isHoursSubset(ceiling, proposed)) return ceiling;

  // Attempt simple contiguous intersection for non-wrapping windows; otherwise clamp to ceiling
  if (
    proposed.start < proposed.end &&
    ceiling.start < ceiling.end
  ) {
    const start = Math.max(proposed.start, ceiling.start);
    const end = Math.min(proposed.end, ceiling.end);
    if (start < end) {
      return { start, end };
    }
  }
  return ceiling;
}

function prefixCoveredBy(prefix: string, allowedPrefixes: readonly string[]): boolean {
  return allowedPrefixes.some((p) => prefix.startsWith(p));
}

function mergeParamRule(
  proposed: ParamRule | undefined,
  ceiling: ParamRule | undefined,
  action: string
): ParamRule {
  const required_labels = unique([
    ...normalizeStrings(ceiling?.required_labels),
    ...normalizeStrings(proposed?.required_labels),
  ]);

  const blocked_patterns = unique([
    ...normalizeStrings(ceiling?.blocked_patterns),
    ...normalizeStrings(proposed?.blocked_patterns),
  ]);

  let allowed_branch_prefixes: string[] | undefined;
  const ceilingBranches = normalizeStrings(ceiling?.allowed_branch_prefixes);
  const proposedBranches = normalizeStrings(proposed?.allowed_branch_prefixes);
  if (ceiling?.allowed_branch_prefixes !== undefined) {
    if (proposed?.allowed_branch_prefixes !== undefined) {
      allowed_branch_prefixes = proposedBranches.filter((b) =>
        prefixCoveredBy(b, ceilingBranches)
      );
    } else {
      allowed_branch_prefixes = ceilingBranches;
    }
  } else if (proposed?.allowed_branch_prefixes !== undefined) {
    allowed_branch_prefixes = proposedBranches;
  }

  let allowed_recipient_domains: string[] | undefined;
  const ceilingDomains = normalizeStrings(ceiling?.allowed_recipient_domains).map((d) =>
    d.toLowerCase()
  );
  const proposedDomains = normalizeStrings(proposed?.allowed_recipient_domains).map((d) =>
    d.toLowerCase()
  );
  if (ceiling?.allowed_recipient_domains !== undefined) {
    if (proposed?.allowed_recipient_domains !== undefined) {
      const ceilingSet = new Set(ceilingDomains);
      allowed_recipient_domains = proposedDomains.filter((d) => ceilingSet.has(d));
    } else {
      allowed_recipient_domains = ceilingDomains;
    }
  } else if (proposed?.allowed_recipient_domains !== undefined) {
    allowed_recipient_domains = proposedDomains;
  }

  const merged: ParamRule = { action };
  if (required_labels.length > 0) merged.required_labels = required_labels;
  if (blocked_patterns.length > 0) merged.blocked_patterns = blocked_patterns;
  if (allowed_branch_prefixes !== undefined) {
    merged.allowed_branch_prefixes = allowed_branch_prefixes;
  }
  if (allowed_recipient_domains !== undefined) {
    merged.allowed_recipient_domains = allowed_recipient_domains;
  }
  return merged;
}

function intersectParamRules(
  proposed?: ParamRule[],
  ceiling?: ParamRule[]
): ParamRule[] | undefined {
  if (!proposed?.length && !ceiling?.length) return undefined;

  const proposedMap = new Map<string, ParamRule>();
  for (const r of proposed ?? []) {
    proposedMap.set(r.action, r);
  }
  const ceilingMap = new Map<string, ParamRule>();
  for (const r of ceiling ?? []) {
    ceilingMap.set(r.action, r);
  }

  const allActions = unique([
    ...Array.from(ceilingMap.keys()),
    ...Array.from(proposedMap.keys()),
  ]);

  return allActions.map((action) =>
    mergeParamRule(proposedMap.get(action), ceilingMap.get(action), action)
  );
}

function isActionCoveredBySet(action: string, parentActions: ReadonlySet<string>): boolean {
  if (parentActions.has(action)) return true;
  if (action.startsWith("mcp:")) {
    if (parentActions.has("mcp:*")) return true;
    const parts = action.split(":");
    if (parts.length >= 3 && parentActions.has(`mcp:${parts[1]}:*`)) {
      return true;
    }
  }
  return false;
}

/**
 * Deterministic set intersection over CapabilityScope.
 * The returned scope is mathematically guaranteed to satisfy:
 *   isStrictSubset(intersectScope(proposed, ceiling, opts), ceiling, opts).ok === true
 * (provided `ceiling.max_delegation_depth > 0` when `opts.isDelegationHop === true`).
 */
export function intersectScope(
  proposed: CapabilityScope,
  ceiling: CapabilityScope,
  options: AttenuationOptions = {}
): CapabilityScope {
  const ceilingProviders = new Set<Provider>(ceiling.providers);
  const ceilingActions = new Set<string>(ceiling.actions);
  const normalizedCeilingResources = normalizeResources(ceiling.allowed_resources);
  const normalizedProposedResources = normalizeResources(proposed.allowed_resources);
  const ceilingResources = new Set<string>(normalizedCeilingResources);

  const providers = unique(proposed.providers.filter((p) => ceilingProviders.has(p)));
  const allowedProviders = new Set<string>(providers);
  const actions = unique(
    proposed.actions.filter((a) => {
      if (!isActionCoveredBySet(a, ceilingActions)) return false;
      const sepIdx = a.indexOf(":");
      if (sepIdx > 0) {
        return allowedProviders.has(a.slice(0, sepIdx));
      }
      return true;
    })
  );

  const ceilingAllowsAll = ceilingResources.has("*");
  const proposedAllowsAll = normalizedProposedResources.includes("*");

  let allowed_resources: string[];
  if (ceilingAllowsAll) {
    allowed_resources = normalizedProposedResources;
  } else if (proposedAllowsAll) {
    // Intersecting wildcard "*" with a concrete ceiling yields the ceiling's concrete set.
    allowed_resources = normalizedCeilingResources;
  } else {
    allowed_resources = normalizedProposedResources.filter((r) =>
      ceilingResources.has(r)
    );
  }

  const max_spend_cents = Math.min(
    clampNonNegativeInt(proposed.max_spend_cents),
    clampNonNegativeInt(ceiling.max_spend_cents)
  );

  const human_approval_above_cents = minDefinedInt(
    proposed.human_approval_above_cents,
    ceiling.human_approval_above_cents
  );

  const rawPerTx = minDefinedInt(
    proposed.max_spend_per_tx_cents,
    ceiling.max_spend_per_tx_cents
  );
  const max_spend_per_tx_cents =
    rawPerTx !== undefined ? Math.min(rawPerTx, max_spend_cents) : undefined;

  const max_calls = minDefinedInt(proposed.max_calls, ceiling.max_calls);

  let max_delegation_depth: number | undefined;
  if (ceiling.max_delegation_depth !== undefined) {
    const ceilingCap = options.isDelegationHop
      ? Math.max(0, clampNonNegativeInt(ceiling.max_delegation_depth) - 1)
      : clampNonNegativeInt(ceiling.max_delegation_depth);
    max_delegation_depth =
      proposed.max_delegation_depth !== undefined
        ? Math.min(clampNonNegativeInt(proposed.max_delegation_depth), ceilingCap)
        : ceilingCap;
  } else if (proposed.max_delegation_depth !== undefined) {
    max_delegation_depth = clampNonNegativeInt(proposed.max_delegation_depth);
  }

  const valid_hours_utc = intersectValidHours(
    proposed.valid_hours_utc,
    ceiling.valid_hours_utc
  );

  const idle_ttl_seconds = minDefinedInt(
    proposed.idle_ttl_seconds,
    ceiling.idle_ttl_seconds
  );

  const dry_run = proposed.dry_run || ceiling.dry_run ? true : undefined;

  let require_approvals: number | undefined;
  if (
    proposed.require_approvals !== undefined ||
    ceiling.require_approvals !== undefined
  ) {
    require_approvals = Math.max(
      1,
      proposed.require_approvals !== undefined
        ? clampNonNegativeInt(proposed.require_approvals)
        : 1,
      ceiling.require_approvals !== undefined
        ? clampNonNegativeInt(ceiling.require_approvals)
        : 1
    );
  }

  const param_rules = intersectParamRules(proposed.param_rules, ceiling.param_rules);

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
    result.max_spend_per_tx_cents = max_spend_per_tx_cents;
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
  if (idle_ttl_seconds !== undefined && idle_ttl_seconds > 0) {
    result.idle_ttl_seconds = idle_ttl_seconds;
  }
  if (dry_run) {
    result.dry_run = true;
  }
  if (require_approvals !== undefined) {
    result.require_approvals = require_approvals;
  }
  if (param_rules !== undefined && param_rules.length > 0) {
    result.param_rules = param_rules;
  }

  return result;
}

/**
 * Verifies that `child` is contained within `parent` across all capability dimensions:
 * providers, actions, allowed_resources (supporting "*"), max_spend_cents,
 * human_approval_above_cents, per-tx spend, call quotas, delegation depth,
 * execution hours, idle TTL, dry_run, quorum approvals, and param_rules.
 */
export function isStrictSubset(
  child: CapabilityScope,
  parent: CapabilityScope,
  options: AttenuationOptions = {}
): {
  ok: boolean;
  reasons: string[];
} {
  const reasons: string[] = [];

  const parentProviders = new Set<Provider>(parent.providers);
  for (const p of unique(child.providers)) {
    if (!parentProviders.has(p)) {
      reasons.push(`Provider '${p}' exceeds parent scope`);
    }
  }

  const parentActions = new Set<string>(parent.actions);
  for (const a of unique(child.actions)) {
    if (!isActionCoveredBySet(a, parentActions)) {
      reasons.push(`Action '${a}' exceeds parent scope`);
    }
  }

  const parentResources = new Set<string>(normalizeResources(parent.allowed_resources));
  if (!parentResources.has("*")) {
    for (const r of normalizeResources(child.allowed_resources)) {
      if (!parentResources.has(r)) {
        reasons.push(`Resource '${r}' exceeds parent scope`);
      }
    }
  }

  if (!Number.isFinite(child.max_spend_cents) || child.max_spend_cents < 0) {
    reasons.push(`Invalid child spend cap '${child.max_spend_cents}'`);
  } else if (child.max_spend_cents > parent.max_spend_cents) {
    reasons.push(
      `Spend cap ${child.max_spend_cents}c exceeds parent cap ${parent.max_spend_cents}c`
    );
  }

  // Human approval threshold (lower is stricter)
  if (child.human_approval_above_cents !== undefined) {
    if (
      !Number.isFinite(child.human_approval_above_cents) ||
      child.human_approval_above_cents < 0
    ) {
      reasons.push(
        `Invalid child human approval threshold '${child.human_approval_above_cents}'`
      );
    }
  }
  if (parent.human_approval_above_cents !== undefined) {
    if (
      child.human_approval_above_cents !== undefined &&
      child.human_approval_above_cents > parent.human_approval_above_cents
    ) {
      reasons.push(
        `Human approval threshold ${child.human_approval_above_cents}c exceeds parent threshold ${parent.human_approval_above_cents}c`
      );
    } else if (
      child.human_approval_above_cents === undefined &&
      Number.isFinite(child.max_spend_cents) &&
      child.max_spend_cents > parent.human_approval_above_cents
    ) {
      reasons.push(
        `Child omits human approval threshold while spend cap ${child.max_spend_cents}c exceeds parent threshold ${parent.human_approval_above_cents}c`
      );
    }
  }

  // Per-transaction spend cap (lower is stricter)
  if (child.max_spend_per_tx_cents !== undefined) {
    if (
      !Number.isFinite(child.max_spend_per_tx_cents) ||
      child.max_spend_per_tx_cents < 0
    ) {
      reasons.push(
        `Invalid child per-tx spend cap '${child.max_spend_per_tx_cents}'`
      );
    }
  }
  if (parent.max_spend_per_tx_cents !== undefined) {
    if (
      child.max_spend_per_tx_cents !== undefined &&
      child.max_spend_per_tx_cents > parent.max_spend_per_tx_cents
    ) {
      reasons.push(
        `Per-tx spend cap ${child.max_spend_per_tx_cents}c exceeds parent cap ${parent.max_spend_per_tx_cents}c`
      );
    } else if (
      child.max_spend_per_tx_cents === undefined &&
      Number.isFinite(child.max_spend_cents) &&
      child.max_spend_cents > parent.max_spend_per_tx_cents
    ) {
      reasons.push(
        `Child omits per-tx spend cap while total spend cap ${child.max_spend_cents}c exceeds parent per-tx cap ${parent.max_spend_per_tx_cents}c`
      );
    }
  }

  // Call quota (lower is stricter)
  if (child.max_calls !== undefined) {
    if (!Number.isFinite(child.max_calls) || child.max_calls < 0) {
      reasons.push(`Invalid child max_calls '${child.max_calls}'`);
    }
  }
  if (parent.max_calls !== undefined) {
    if (child.max_calls === undefined) {
      reasons.push(
        `Child omits max_calls while parent restricts calls to ${parent.max_calls}`
      );
    } else if (child.max_calls > parent.max_calls) {
      reasons.push(
        `Call quota ${child.max_calls} exceeds parent quota ${parent.max_calls}`
      );
    }
  }

  // Delegation depth (strictly decrements on delegation hops)
  if (child.max_delegation_depth !== undefined) {
    if (
      !Number.isFinite(child.max_delegation_depth) ||
      child.max_delegation_depth < 0
    ) {
      reasons.push(
        `Invalid child max_delegation_depth '${child.max_delegation_depth}'`
      );
    }
  }
  if (parent.max_delegation_depth !== undefined) {
    if (options.isDelegationHop) {
      if (parent.max_delegation_depth <= 0) {
        reasons.push(
          `Parent passport has max_delegation_depth 0 and cannot delegate further`
        );
      } else if (child.max_delegation_depth === undefined) {
        reasons.push(
          `Delegated child must set max_delegation_depth <= ${parent.max_delegation_depth - 1}`
        );
      } else if (child.max_delegation_depth > parent.max_delegation_depth - 1) {
        reasons.push(
          `Delegated child max_delegation_depth (${child.max_delegation_depth}) must be <= parent depth - 1 (${parent.max_delegation_depth - 1})`
        );
      }
    } else {
      if (child.max_delegation_depth === undefined) {
        reasons.push(
          `Child omits max_delegation_depth while parent limits depth to ${parent.max_delegation_depth}`
        );
      } else if (child.max_delegation_depth > parent.max_delegation_depth) {
        reasons.push(
          `Delegation depth ${child.max_delegation_depth} exceeds parent limit ${parent.max_delegation_depth}`
        );
      }
    }
  }

  // Valid UTC execution hours
  if (parent.valid_hours_utc !== undefined) {
    if (child.valid_hours_utc === undefined) {
      reasons.push(
        `Child omits valid_hours_utc while parent restricts execution to ${parent.valid_hours_utc.start}:00–${parent.valid_hours_utc.end}:00 UTC`
      );
    } else if (!isHoursSubset(child.valid_hours_utc, parent.valid_hours_utc)) {
      reasons.push(
        `Child valid_hours_utc (${child.valid_hours_utc.start}–${child.valid_hours_utc.end}) exceeds parent window (${parent.valid_hours_utc.start}–${parent.valid_hours_utc.end})`
      );
    }
  }

  // Idle TTL (lower is stricter)
  if (parent.idle_ttl_seconds !== undefined) {
    if (child.idle_ttl_seconds === undefined) {
      reasons.push(
        `Child omits idle_ttl_seconds while parent restricts idle TTL to ${parent.idle_ttl_seconds}s`
      );
    } else if (child.idle_ttl_seconds > parent.idle_ttl_seconds) {
      reasons.push(
        `Idle TTL ${child.idle_ttl_seconds}s exceeds parent idle TTL ${parent.idle_ttl_seconds}s`
      );
    }
  }

  // Dry-run mode (true is stricter and sticky across delegations)
  if (parent.dry_run === true && child.dry_run !== true) {
    reasons.push(`Child cannot disable parent's dry_run restriction`);
  }

  // Quorum approvals (higher is stricter)
  if (parent.require_approvals !== undefined && parent.require_approvals > 1) {
    const childApprovals = child.require_approvals ?? 1;
    if (childApprovals < parent.require_approvals) {
      reasons.push(
        `Child require_approvals (${childApprovals}) is below parent minimum (${parent.require_approvals})`
      );
    }
  }

  // Parameter rules (every parent constraint must be preserved or tightened)
  if (parent.param_rules && parent.param_rules.length > 0) {
    const childRuleMap = new Map<string, ParamRule>();
    for (const r of child.param_rules ?? []) {
      childRuleMap.set(r.action, r);
    }

    for (const pRule of parent.param_rules) {
      // Only require the rule if child can invoke that action (or wildcard "*")
      if (
        pRule.action !== "*" &&
        !child.actions.includes(pRule.action)
      ) {
        continue;
      }
      const cRule = childRuleMap.get(pRule.action);
      if (!cRule) {
        reasons.push(
          `Child omits parent param_rule for action '${pRule.action}'`
        );
        continue;
      }

      const childLabels = new Set(normalizeStrings(cRule.required_labels));
      for (const lbl of normalizeStrings(pRule.required_labels)) {
        if (!childLabels.has(lbl)) {
          reasons.push(
            `Child param_rule for '${pRule.action}' drops required label '${lbl}'`
          );
        }
      }

      const childBlocked = new Set(normalizeStrings(cRule.blocked_patterns));
      for (const pat of normalizeStrings(pRule.blocked_patterns)) {
        if (!childBlocked.has(pat)) {
          reasons.push(
            `Child param_rule for '${pRule.action}' drops blocked pattern '${pat}'`
          );
        }
      }

      if (pRule.allowed_branch_prefixes !== undefined) {
        const parentBranches = normalizeStrings(pRule.allowed_branch_prefixes);
        if (cRule.allowed_branch_prefixes === undefined) {
          reasons.push(
            `Child param_rule for '${pRule.action}' drops allowed_branch_prefixes restriction`
          );
        } else {
          for (const b of normalizeStrings(cRule.allowed_branch_prefixes)) {
            if (!prefixCoveredBy(b, parentBranches)) {
              reasons.push(
                `Child branch prefix '${b}' for '${pRule.action}' exceeds parent prefixes`
              );
            }
          }
        }
      }

      if (pRule.allowed_recipient_domains !== undefined) {
        const parentDomains = new Set(
          normalizeStrings(pRule.allowed_recipient_domains).map((d) =>
            d.toLowerCase()
          )
        );
        if (cRule.allowed_recipient_domains === undefined) {
          reasons.push(
            `Child param_rule for '${pRule.action}' drops allowed_recipient_domains restriction`
          );
        } else {
          for (const d of normalizeStrings(cRule.allowed_recipient_domains)) {
            if (!parentDomains.has(d.toLowerCase())) {
              reasons.push(
                `Child recipient domain '${d}' for '${pRule.action}' exceeds parent domains`
              );
            }
          }
        }
      }
    }
  }

  return { ok: reasons.length === 0, reasons };
}

/**
 * Deterministic Role-to-Role delegation check ("Org Chart for Agents").
 * Ensures a parent role is permitted to spawn a sub-agent carrying `childRoleId`.
 */
export function canRoleDelegateTo(
  parentRole: AgentRole,
  childRoleId: string
): { ok: boolean; reason?: string } {
  if (parentRole.max_delegation_depth <= 0) {
    return {
      ok: false,
      reason: `Role '${parentRole.role_id}' has max_delegation_depth=0 and cannot delegate`,
    };
  }
  if (!parentRole.allowed_child_roles.includes(childRoleId)) {
    return {
      ok: false,
      reason: `Role '${parentRole.role_id}' is not authorized to delegate to child role '${childRoleId}' (allowed: ${parentRole.allowed_child_roles.join(", ") || "none"})`,
    };
  }
  return { ok: true };
}
