"use client";

import { use } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AgentDetail } from "@/components/agents/AgentDetail";
import { useMissionControl } from "@/components/shell/MissionControlProvider";

export default function AgentDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = use(params);
  const router = useRouter();
  const {
    state,
    setState,
    revokingId,
    showBanner,
    handleSaveCeiling,
    handleSaveHouseRules,
    handleRevoke,
    inspectPassport,
    openAgentPolicyModal,
  } = useMissionControl();

  const agentId = decodeURIComponent(id);
  const agent = state.agents.find((a) => a.agent_id === agentId);

  if (!agent) {
    return (
      <div className="flex flex-col items-start gap-4 py-12">
        <h1 className="text-[28px] font-semibold tracking-[-0.025em]">
          Agent not found
        </h1>
        <p className="text-[15px] text-muted">
          No registered agent named{" "}
          <code className="rounded bg-surface px-1.5 py-0.5 font-mono text-[13px] text-ink">
            {agentId}
          </code>{" "}
          was found.
        </p>
        <Link
          href="/agents"
          className="inline-flex h-9 items-center rounded-[8px] bg-ink px-3.5 text-[13.5px] font-semibold text-on-ink hover:bg-ink-2"
        >
          Back to Agents
        </Link>
      </div>
    );
  }

  return (
    <AgentDetail
      agent={agent}
      passports={state.passports}
      roles={state.roles ?? []}
      vault={state.vault}
      upstreams={state.upstream_mcp_servers ?? []}
      onSaveCeiling={handleSaveCeiling}
      revokingId={revokingId}
      onBack={() => router.push("/agents")}
      onEditLimits={(a) => openAgentPolicyModal(a.agent_id)}
      onSaveHouseRules={handleSaveHouseRules}
      onFreeze={handleRevoke}
      onInspectPassport={(p) => inspectPassport(p.passport_id)}
      onStateChange={setState}
      onNotify={showBanner}
    />
  );
}
