"use client";

import { useEffect, useState } from "react";
import type { SystemStateSnapshot } from "@agent-passport/contracts";
import { MOCK_SYSTEM_STATE } from "@/lib/mockState";

// OWNED BY: DEV 3 (see DEV3_MISSION_CONTROL.md)
// Flip to `false` once Dev 1 & Dev 2 APIs are merged to run live against /api/state.
const USE_MOCK_STATE = false;

export default function MissionControlPage() {
  const [state, setState] = useState<SystemStateSnapshot>(MOCK_SYSTEM_STATE);

  useEffect(() => {
    if (USE_MOCK_STATE) return;
    let active = true;

    const load = async () => {
      try {
        const res = await fetch("/api/state", { cache: "no-store" });
        if (res.ok && active) {
          setState(await res.json());
        }
      } catch {
        // Silent retry on next poll
      }
    };

    load();
    const timer = setInterval(load, 1500);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, []);

  return (
    <main className="mx-auto flex min-h-screen max-w-[1440px] flex-col gap-4 p-6">
      <header className="flex items-center justify-between rounded-xl border border-zinc-800 bg-zinc-900/70 px-5 py-4">
        <div>
          <h1 className="text-lg font-semibold tracking-tight text-white">
            Agent Passport Authority
          </h1>
          <p className="text-xs text-zinc-400">
            Principal: <span className="font-mono text-emerald-400">{state.root_principal}</span>{" "}
            · Headless Authority + Mission Control
          </p>
        </div>
        <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-1 text-xs font-medium text-emerald-400">
          Scaffold Ready — Dev 3 Mission Control
        </span>
      </header>

      <section className="grid flex-1 grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-4 lg:col-span-3">
          <h2 className="mb-2 text-xs font-semibold uppercase tracking-wider text-zinc-400">
            Access Keys Vault &amp; Agents ({state.agents.length})
          </h2>
          <p className="text-xs text-zinc-500">
            TODO(dev3): Replace with VaultAgentsPanel.tsx
          </p>
          <ul className="mt-3 space-y-2">
            {state.agents.map((a) => (
              <li
                key={a.agent_id}
                className="rounded-lg border border-zinc-800 bg-zinc-950/60 p-2.5 text-xs"
              >
                <div className="font-medium text-zinc-100">{a.display_name}</div>
                <div className="font-mono text-[11px] text-zinc-500">{a.agent_id}</div>
              </li>
            ))}
          </ul>
        </div>

        <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-4 lg:col-span-5">
          <h2 className="mb-2 text-xs font-semibold uppercase tracking-wider text-zinc-400">
            Delegation Tree ({state.passports.length} Passports)
          </h2>
          <p className="text-xs text-zinc-500">
            TODO(dev3): Replace with DelegationTree.tsx + PassportInspectorModal.tsx
          </p>
        </div>

        <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-4 lg:col-span-4">
          <h2 className="mb-2 text-xs font-semibold uppercase tracking-wider text-zinc-400">
            Live TRACES ({state.traces.length})
          </h2>
          <p className="text-xs text-zinc-500">
            TODO(dev3): Replace with TraceWaterfall.tsx
          </p>
        </div>
      </section>
    </main>
  );
}
