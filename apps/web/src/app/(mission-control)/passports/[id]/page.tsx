"use client";

import { use } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { PassportBookletView } from "@/components/passports/PassportBookletView";
import { useMissionControl } from "@/components/shell/MissionControlProvider";

export default function PassportDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = use(params);
  const router = useRouter();
  const { state, revokingId, handleRevoke, inspectPassport } = useMissionControl();

  const passportId = decodeURIComponent(id);
  const passport = state.passports.find((p) => p.passport_id === passportId);

  if (!passport) {
    return (
      <div className="flex flex-col items-start gap-4 py-12">
        <h1 className="text-[28px] font-semibold tracking-[-0.025em]">
          Passport not found
        </h1>
        <p className="text-[15px] text-muted">
          No passport with ID{" "}
          <code className="rounded bg-surface px-1.5 py-0.5 font-mono text-[13px] text-ink">
            {passportId}
          </code>{" "}
          is currently active in this authority.
        </p>
        <Link
          href="/passports"
          className="inline-flex h-9 items-center rounded-[8px] bg-ink px-3.5 text-[13.5px] font-semibold text-on-ink hover:bg-ink-2"
        >
          Back to Passports
        </Link>
      </div>
    );
  }

  return (
    <PassportBookletView
      passport={passport}
      passports={state.passports}
      agents={state.agents}
      traces={state.traces}
      usage={state.passport_usage}
      upstreams={state.upstream_mcp_servers ?? []}
      rootPrincipal={state.root_principal}
      revokingId={revokingId}
      onClose={() => router.push("/passports")}
      onOpen={(p) => router.push(`/passports/${encodeURIComponent(p.passport_id)}`)}
      onRevoke={handleRevoke}
      onShowProof={(p) => inspectPassport(p.passport_id)}
      onTravelLog={() => router.push("/activity")}
    />
  );
}
