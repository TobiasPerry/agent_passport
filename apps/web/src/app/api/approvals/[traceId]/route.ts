import { NextResponse } from "next/server";
import { ApprovalDecisionInputSchema } from "@agent-passport/contracts";
import { resolveApprovalDecision } from "@agent-passport/core/chief/runtime";
import { getStateSnapshot } from "@agent-passport/core/store";

// OWNED BY: DEV 2 (see DEV2_CHIEF_AGENTS.md)
export const runtime = "nodejs";

export async function POST(
  request: Request,
  context: { params: Promise<{ traceId: string }> }
) {
  const { traceId } = await context.params;
  const body = await request.json();
  const parsed = ApprovalDecisionInputSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid decision", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const result = await resolveApprovalDecision(traceId, parsed.data.decision, parsed.data.approver_id);
  return NextResponse.json({
    trace: result.trace,
    execution: result.execution,
    state: getStateSnapshot(),
  });
}
