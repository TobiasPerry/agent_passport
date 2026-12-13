import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { RevokeInputSchema, type TraceEvent } from "@agent-passport/contracts";
import {
  appendTrace,
  getPassport,
  getStateSnapshot,
  revokePassport,
} from "@agent-passport/core/store";

// OWNED BY: DEV 1 (see DEV1_CORE_VAULT.md)
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const t0 = performance.now();
  const { id } = await context.params;
  const body = await request.json().catch(() => ({}));
  const parsed = RevokeInputSchema.safeParse(body);
  const reason =
    parsed.success && parsed.data.reason
      ? parsed.data.reason
      : "Manual Kill Switch";

  const existing = getPassport(id);
  if (!existing) {
    return NextResponse.json(
      { error: `Passport '${id}' not found` },
      { status: 404 }
    );
  }

  const { revoked_ids } = revokePassport(id, reason);
  const latency_ms = Number(Math.max(0.01, performance.now() - t0).toFixed(2));

  const trace: TraceEvent = {
    trace_id: `tr_revoke_${crypto.randomUUID()}`,
    timestamp: Date.now(),
    event_type: "REVOKE",
    agent_id: existing.subject_agent_id,
    passport_id: id,
    status: "BLOCKED",
    deterministic: {
      verdict: "DENY",
      reasons: [
        `${reason} — invalidated ${revoked_ids.length} passport(s): ${revoked_ids.join(", ")}`,
      ],
      latency_ms,
    },
  };
  appendTrace(trace);

  return NextResponse.json({
    revoked_ids,
    trace,
    state: getStateSnapshot(),
  });
}
