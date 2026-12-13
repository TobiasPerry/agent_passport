"use client";

import { VaultView } from "@/components/VaultAgentsPanel";
import { useMissionControl } from "@/components/shell/MissionControlProvider";

export default function VaultPage() {
  const { state, setState, updatingVault, handleUpdateVault, refreshState } =
    useMissionControl();

  return (
    <VaultView
      vault={state.vault}
      upstreams={state.upstream_mcp_servers ?? []}
      rootPrincipal={state.root_principal}
      updatingVault={updatingVault}
      onUpdateVault={handleUpdateVault}
      onRefreshState={refreshState}
      onUpstreamsChange={(upstreams) =>
        setState((prev) => ({ ...prev, upstream_mcp_servers: upstreams }))
      }
    />
  );
}
