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
  const { revoked_ids } = revokePassport(id, reason);
  const latency_ms = Number(Math.max(0.01, performance.now() - t0).toFixed(2));

  const trace: TraceEvent = {
    trace_id: `tr_revoke_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
    timestamp: Date.now(),
    event_type: "REVOKE",
    agent_id: existing?.subject_agent_id ?? "unknown",
    passport_id: id,
    status: "BLOCKED",
    deterministic: {
      verdict: "DENY",
      reasons: [
        revoked_ids.length > 0
          ? `${reason} — invalidated ${revoked_ids.length} passport(s): ${revoked_ids.join(", ")}`
          : `${reason} — passport '${id}' not found`,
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
