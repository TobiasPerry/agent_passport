"use client";

import { useRouter } from "next/navigation";
import { PassportsView } from "@/components/passports/PassportsView";
import { useMissionControl } from "@/components/shell/MissionControlProvider";

export default function PassportsPage() {
  const router = useRouter();
  const { state, revokingId, handleRevoke } = useMissionControl();

  return (
    <PassportsView
      passports={state.passports}
      agents={state.agents}
      usage={state.passport_usage}
      taintedPassportIds={state.tainted_passport_ids}
      upstreams={state.upstream_mcp_servers ?? []}
      revokingId={revokingId}
      onOpen={(passport) =>
        router.push(`/passports/${encodeURIComponent(passport.passport_id)}`)
      }
      onRevoke={handleRevoke}
      onConnectAgent={() => router.push("/connect")}
    />
  );
}
