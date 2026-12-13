import { NextResponse } from "next/server";
import { ApprovalDecisionInputSchema } from "@agent-passport/contracts";
import { resolveApprovalDecision } from "@agent-passport/core/chief/runtime";
import { getStateSnapshot } from "@agent-passport/core/store";
import { requireHuman } from "@/lib/session";

// OWNED BY: DEV 2 (see DEV2_CHIEF_AGENTS.md)
export const runtime = "nodejs";

export async function POST(
  request: Request,
  context: { params: Promise<{ traceId: string }> }
) {
  const person = requireHuman(request, "approval:decide");
  if (person instanceof NextResponse) return person;

  const { traceId } = await context.params;
  const parsed = ApprovalDecisionInputSchema.safeParse(await request.json().catch(() => undefined));
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid decision", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const result = await resolveApprovalDecision(traceId, parsed.data.decision, person.principal_id);
  return NextResponse.json({
    trace: result.trace,
    execution: result.execution,
    state: getStateSnapshot(),
  });
}
