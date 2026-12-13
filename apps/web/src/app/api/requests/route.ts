import { NextResponse } from "next/server";
import { getPendingPassport, getStateSnapshot } from "@agent-passport/core/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Passport requests waiting for a person, with the exact access each one would grant. */
export async function GET() {
  const { traces, pending_approval_trace_ids } = getStateSnapshot();
  const requests = pending_approval_trace_ids.flatMap((trace_id) => {
    const draft = getPendingPassport(trace_id);
    const asked = traces.find((t) => t.trace_id === trace_id);
    return draft && asked ? [{ trace_id, asked_at: asked.timestamp, ...draft }] : [];
  });
  return NextResponse.json({ requests });
}
