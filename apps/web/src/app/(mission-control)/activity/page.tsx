"use client";

import { TraceWaterfall } from "@/components/TraceWaterfall";
import { useMissionControl } from "@/components/shell/MissionControlProvider";

export default function ActivityPage() {
  const { state, signedInPrincipal, resolvingTraceId, handleResolveApproval } =
    useMissionControl();

  return (
    <TraceWaterfall
      traces={state.traces}
      pendingApprovalTraceIds={state.pending_approval_trace_ids}
      signedIn={Boolean(signedInPrincipal)}
      resolvingTraceId={resolvingTraceId}
      onResolveApproval={handleResolveApproval}
    />
  );
}
