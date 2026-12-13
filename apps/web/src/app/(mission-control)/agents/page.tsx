"use client";

import { useRouter } from "next/navigation";
import { RolesView } from "@/components/roles/RolesView";
import { AgentsView } from "@/components/VaultAgentsPanel";
import { useMissionControl } from "@/components/shell/MissionControlProvider";

export default function AgentsPage() {
  const router = useRouter();
  const {
    state,
    setState,
    showBanner,
    openAgentPolicyModal,
    openFullPolicyModal,
  } = useMissionControl();

  return (
    <AgentsView
      agents={state.agents}
      passports={state.passports}
      connectedCimdClients={state.connected_cimd_clients}
      onEditAgentPolicy={(agent) => openAgentPolicyModal(agent.agent_id)}
      onViewFullPolicyYaml={openFullPolicyModal}
      onOpenConnectModal={() => router.push("/connect")}
      onGoToPassports={() => router.push("/passports")}
      onOpenAgent={(agentId) =>
        router.push(`/agents/${encodeURIComponent(agentId)}`)
      }
      rolesTab={
        <RolesView
          roles={state.roles ?? []}
          agents={state.agents}
          catalog={state.catalog ?? []}
          upstreams={state.upstream_mcp_servers ?? []}
          onStateChange={setState}
          onNotify={showBanner}
        />
      }
    />
  );
}
