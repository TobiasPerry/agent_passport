import { NextResponse } from "next/server";
import { ApprovalDecisionInputSchema } from "@agent-passport/contracts";
import {
  getApprovalResolution,
  resolveApprovalDecision,
  waitForApprovalResolution,
  type ApprovalResolutionPayload,
} from "@agent-passport/core/chief/runtime";
import {
  getPendingApproval,
  getPendingPassport,
  getStateSnapshot,
} from "@agent-passport/core/store";
import { requireHuman } from "@/lib/session";
import { withAuthority } from "@/lib/authority";

// OWNED BY: DEV 2 (see DEV2_CHIEF_AGENTS.md)
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function findResolvedFromTraces(traceId: string): ApprovalResolutionPayload | undefined {
  const { traces } = getStateSnapshot();
  const approvalTrace = traces.find(
    (t) =>
      t.ref_trace_id === traceId &&
      t.status !== "PENDING_APPROVAL" &&
      (t.event_type === "APPROVE" || t.event_type === "REVOKE")
  );
  if (approvalTrace && approvalTrace.status !== "PENDING_APPROVAL") {
    return {
      trace_id: traceId,
      status: approvalTrace.status,
      decision:
        approvalTrace.event_type === "REVOKE"
          ? "FREEZE"
          : approvalTrace.status === "APPROVED"
            ? "APPROVE"
            : "REJECT",
      approver_id: approvalTrace.actor_id,
      resolved_at: approvalTrace.timestamp,
      trace: approvalTrace,
    };
  }

  const originalTrace = traces.find((t) => t.trace_id === traceId);
  if (originalTrace && originalTrace.status !== "PENDING_APPROVAL") {
    return {
      trace_id: traceId,
      status: originalTrace.status,
      resolved_at: originalTrace.timestamp,
      trace: originalTrace,
    };
  }

  return undefined;
}

export const GET = withAuthority(async function GET(
  request: Request,
  context: { params: Promise<{ traceId: string }> }
) {
  const { traceId } = await context.params;
  const waitParam = new URL(request.url).searchParams.get("wait");
  const parsedWait = waitParam !== null ? Number(waitParam) : 0;
  const waitMs = Number.isFinite(parsedWait)
    ? Math.max(0, Math.min(Math.floor(parsedWait), 55_000))
    : 0;

  const existingResolution =
    getApprovalResolution(traceId) ?? findResolvedFromTraces(traceId);
  if (existingResolution) {
    return NextResponse.json({
      status: "RESOLVED",
      trace_id: traceId,
      resolution: existingResolution,
    });
  }

  const isPending = Boolean(
    getPendingApproval(traceId) || getPendingPassport(traceId)
  );
  if (!isPending) {
    return NextResponse.json(
      { error: `Unknown approval trace '${traceId}'` },
      { status: 404 }
    );
  }

  if (waitMs > 0) {
    const resolution =
      (await waitForApprovalResolution(traceId, waitMs)) ??
      findResolvedFromTraces(traceId);
    if (resolution) {
      return NextResponse.json({
        status: "RESOLVED",
        trace_id: traceId,
        resolution,
      });
    }
  }

  return NextResponse.json({
    status: "PENDING",
    trace_id: traceId,
  });
});

export const POST = withAuthority(async function POST(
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
});
