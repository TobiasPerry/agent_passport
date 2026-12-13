"use client";

import { useRouter } from "next/navigation";
import { SimpleConnect } from "@/components/connect/SimpleConnect";
import { useMissionControl } from "@/components/shell/MissionControlProvider";

export default function ConnectPage() {
  const router = useRouter();
  const { state, handleSaveCeiling, refreshState } = useMissionControl();

  return (
    <SimpleConnect
      agents={state.agents}
      roles={state.roles ?? []}
      vault={state.vault}
      upstreams={state.upstream_mcp_servers ?? []}
      onSaveCeiling={handleSaveCeiling}
      onRefreshState={refreshState}
      onOpenAgent={(agentId) =>
        router.push(`/agents/${encodeURIComponent(agentId)}`)
      }
      onOpenCheckpoint={() => router.push("/approvals")}
      onCancel={() => router.push("/passports")}
    />
  );
}
