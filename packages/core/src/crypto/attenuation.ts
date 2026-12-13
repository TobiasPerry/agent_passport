import type { CapabilityScope, Provider } from "@agent-passport/contracts";

// ============================================================================
// OWNED BY: DEV 1 (see DEV1_CORE_VAULT.md)
// Pure deterministic scope intersection and strict subset verification.
// ============================================================================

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

/**
 * Deterministic set intersection over CapabilityScope.
 * The returned scope is mathematically guaranteed to satisfy:
 *   isStrictSubset(intersectScope(proposed, ceiling), ceiling).ok === true
 */
export function intersectScope(
  proposed: CapabilityScope,
  ceiling: CapabilityScope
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
      if (!ceilingActions.has(a)) return false;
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

  let human_approval_above_cents: number | undefined;
  if (
    proposed.human_approval_above_cents !== undefined &&
    ceiling.human_approval_above_cents !== undefined
  ) {
    human_approval_above_cents = Math.min(
      clampNonNegativeInt(proposed.human_approval_above_cents),
      clampNonNegativeInt(ceiling.human_approval_above_cents)
    );
  } else if (ceiling.human_approval_above_cents !== undefined) {
    human_approval_above_cents = clampNonNegativeInt(ceiling.human_approval_above_cents);
  } else if (proposed.human_approval_above_cents !== undefined) {
    human_approval_above_cents = clampNonNegativeInt(proposed.human_approval_above_cents);
  }

  const result: CapabilityScope = {
    providers,
    actions,
    allowed_resources,
    max_spend_cents,
  };

  if (human_approval_above_cents !== undefined) {
    result.human_approval_above_cents = human_approval_above_cents;
  }

  return result;
}

/**
 * Verifies that `child` is contained within `parent` across all capability dimensions:
 * providers, actions, allowed_resources (supporting "*"), max_spend_cents,
 * and human_approval_above_cents.
 */
export function isStrictSubset(
  child: CapabilityScope,
  parent: CapabilityScope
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
    if (!parentActions.has(a)) {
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

  return { ok: reasons.length === 0, reasons };
}
