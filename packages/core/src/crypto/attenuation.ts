import type { CapabilityScope } from "@agent-passport/contracts";

// ============================================================================
// OWNED BY: DEV 1 (see DEV1_CORE_VAULT.md)
// Pure deterministic scope intersection and strict subset verification.
// ============================================================================

export function intersectScope(
  proposed: CapabilityScope,
  ceiling: CapabilityScope
): CapabilityScope {
  // TODO(dev1): Implement deterministic intersection so result is ALWAYS a subset of ceiling.
  const providers = proposed.providers.filter((p) => ceiling.providers.includes(p));
  const actions = proposed.actions.filter((a) => ceiling.actions.includes(a));
  const ceilingAllowsAll = ceiling.allowed_resources.includes("*");
  const allowed_resources = ceilingAllowsAll
    ? proposed.allowed_resources
    : proposed.allowed_resources.filter((r) => ceiling.allowed_resources.includes(r));

  return {
    providers,
    actions,
    allowed_resources,
    max_spend_cents: Math.max(
      0,
      Math.min(proposed.max_spend_cents, ceiling.max_spend_cents)
    ),
    human_approval_above_cents:
      proposed.human_approval_above_cents !== undefined &&
      ceiling.human_approval_above_cents !== undefined
        ? Math.min(proposed.human_approval_above_cents, ceiling.human_approval_above_cents)
        : ceiling.human_approval_above_cents ?? proposed.human_approval_above_cents,
  };
}

export function isStrictSubset(
  child: CapabilityScope,
  parent: CapabilityScope
): {
  ok: boolean;
  reasons: string[];
} {
  // TODO(dev1): Verify providers, actions, allowed_resources (handling "*"), and max_spend_cents.
  const reasons: string[] = [];

  for (const p of child.providers) {
    if (!parent.providers.includes(p)) {
      reasons.push(`Provider '${p}' exceeds parent scope`);
    }
  }
  for (const a of child.actions) {
    if (!parent.actions.includes(a)) {
      reasons.push(`Action '${a}' exceeds parent scope`);
    }
  }
  if (!parent.allowed_resources.includes("*")) {
    for (const r of child.allowed_resources) {
      if (!parent.allowed_resources.includes(r)) {
        reasons.push(`Resource '${r}' exceeds parent scope`);
      }
    }
  }
  if (child.max_spend_cents > parent.max_spend_cents) {
    reasons.push(
      `Spend cap ${child.max_spend_cents}c exceeds parent cap ${parent.max_spend_cents}c`
    );
  }

  return { ok: reasons.length === 0, reasons };
}
