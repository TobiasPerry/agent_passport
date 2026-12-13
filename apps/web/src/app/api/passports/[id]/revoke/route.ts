import crypto from "node:crypto";
import { NextResponse } from "next/server";
import {
  RevokeInputSchema,
  type RollbackResult,
  type TraceEvent,
} from "@agent-passport/contracts";
import {
  appendTrace,
  getPassport,
  getStateSnapshot,
  revokePassport,
} from "@agent-passport/core/store";
import { rollbackPassportActions } from "@agent-passport/core/vault/connectors";
import { asPerson } from "@agent-passport/core/auth/identify";
import { requireHuman } from "@/lib/session";
import { withAuthority } from "@/lib/authority";

// OWNED BY: DEV 1 (see DEV1_CORE_VAULT.md)
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = withAuthority(async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const t0 = performance.now();
  const person = requireHuman(request, "passport:revoke:any");
  if (person instanceof NextResponse) return person;

  const { id } = await context.params;
  const body = await request.json().catch(() => ({}));
  const parsed = RevokeInputSchema.safeParse(body);
  const reason =
    parsed.success && parsed.data.reason
      ? parsed.data.reason
      : "Manual Kill Switch";
  const shouldRollback = parsed.success && parsed.data.rollback === true;

  const existing = getPassport(id);
  if (!existing) {
    return NextResponse.json(
      { error: `Passport '${id}' not found` },
      { status: 404 }
    );
  }

  const { revoked_ids } = revokePassport(id, reason);

  let rollback_results: RollbackResult[] | undefined;
  if (shouldRollback && revoked_ids.length > 0) {
    rollback_results = await rollbackPassportActions(revoked_ids);
  }

  const latency_ms = Number(Math.max(0.01, performance.now() - t0).toFixed(2));

  const reasons = [
    `${reason} — invalidated ${revoked_ids.length} passport(s): ${revoked_ids.join(", ")}`,
  ];
  if (rollback_results && rollback_results.length > 0) {
    const succeeded = rollback_results.filter((r) => r.ok).length;
    reasons.push(
      `Rollback compensated ${succeeded}/${rollback_results.length} journaled action(s)`
    );
  }

  const trace: TraceEvent = {
    trace_id: `tr_revoke_${crypto.randomUUID()}`,
    timestamp: Date.now(),
    event_type: "REVOKE",
    ...asPerson(person.principal_id),
    agent_id: existing.subject_agent_id,
    passport_id: id,
    status: "BLOCKED",
    deterministic: {
      verdict: "DENY",
      reasons,
      latency_ms,
    },
    ...(rollback_results && rollback_results.length > 0
      ? {
          result_preview: rollback_results.map((r) => r.summary).join(" | "),
        }
      : {}),
  };
  appendTrace(trace);

  return NextResponse.json({
    revoked_ids,
    ...(rollback_results ? { rollback_results } : {}),
    trace,
    state: getStateSnapshot(),
  });
});
