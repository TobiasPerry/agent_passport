"use client";

import { ApprovalsView } from "@/components/approvals/ApprovalsView";
import { useMissionControl } from "@/components/shell/MissionControlProvider";

export default function ApprovalsPage() {
  const {
    state,
    signedInPrincipal,
    resolvingTraceId,
    revokingId,
    handleResolveApproval,
    handleRevoke,
  } = useMissionControl();

  return (
    <ApprovalsView
      traces={state.traces}
      pendingTraceIds={state.pending_approval_trace_ids}
      passports={state.passports}
      passportUsage={state.passport_usage}
      agents={state.agents}
      signedInPrincipal={signedInPrincipal}
      resolvingTraceId={resolvingTraceId}
      revokingId={revokingId}
      onResolve={handleResolveApproval}
      onFreeze={handleRevoke}
    />
  );
}
