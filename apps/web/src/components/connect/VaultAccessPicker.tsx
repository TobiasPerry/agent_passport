"use client";

// OWNED BY: DEV 3 (see DEV3_MISSION_CONTROL.md)
// Lets a person choose which of the keys in their vault one agent may use. The list is the
// vault's contents: every key that was added, the presets that hold a key, and the wallet.
// Saves the agent's limits through onSaveCeiling (POST /api/vault, update_ceiling).

import { useRef, useState } from "react";
import { GitBranch, Hash, KeyRound, ListChecks, Plug, Triangle, Wallet } from "lucide-react";
import type {
  AgentProfile,
  AgentRole,
  CapabilityScope,
  UpstreamMcpServerSummary,
  VaultSummary,
} from "@agent-passport/contracts";
import { money } from "@/lib/passports";
import {
  type VaultEntry,
  type VaultKeyId,
  entryKey,
  grantableScope,
  hasAccess,
  vaultEntries,
  withAccess,
} from "@/lib/vaultAccess";

const KEYS: Record<VaultKeyId, { name: string; icon: typeof GitBranch; uses: string }> = {
  github: { name: "GitHub", icon: GitBranch, uses: "Code, issues and pull requests" },
  slack: { name: "Slack", icon: Hash, uses: "Read channels, post messages" },
  linear: { name: "Linear", icon: ListChecks, uses: "Tickets and comments" },
  vercel: { name: "Vercel", icon: Triangle, uses: "Deploys" },
  pagos: { name: "Payments", icon: Wallet, uses: "Pay merchants from your wallet" },
};

interface VaultAccessPickerProps {
  agent: AgentProfile;
  agentName: string;
  roles: AgentRole[];
  vault: VaultSummary;
  upstreams: UpstreamMcpServerSummary[];
  onSaveCeiling: (agentId: string, scope: CapabilityScope) => Promise<void>;
}

export function VaultAccessPicker({
  agent,
  agentName,
  roles,
  vault,
  upstreams,
  onSaveCeiling,
}: VaultAccessPickerProps) {
  const [saving, setSaving] = useState<string | null>(null);

  // What the agent had when this opened, so a key switched off here can be switched back on.
  const firstSeen = useRef<Record<string, CapabilityScope>>({});
  firstSeen.current[agent.agent_id] ??= agent.ceiling_scope;

  const scope = agent.ceiling_scope;
  const grantable = grantableScope(agent, roles, firstSeen.current[agent.agent_id]);

  const all = vaultEntries(vault, upstreams);
  // Nothing but the wallet: say where keys come from instead of showing a one-row list as if complete.
  const noKeys = all.length === 1;
  // Roles decide which preset services an agent could ever hold. A key you added to the vault
  // yourself is yours to hand out, so each of those can be switched on or off here.
  const offerable = (e: VaultEntry) => e.kind === "system" || hasAccess(grantable, e);
  const offered = all.filter(offerable);
  const outside = all.filter((e) => !offerable(e));
  const onCount = offered.filter((e) => hasAccess(scope, e)).length;

  const nameOf = (e: VaultEntry) => (e.kind === "key" ? KEYS[e.id].name : e.upstream.display_name);
  const toggle = async (entry: VaultEntry, on: boolean) => {
    setSaving(entryKey(entry));
    try {
      await onSaveCeiling(agent.agent_id, withAccess(scope, entry, on, grantable, upstreams));
    } finally {
      setSaving(null);
    }
  };

  if (offered.length === 0) {
    return (
      <p className="rounded-[10px] bg-surface px-4 py-3.5 text-[14px] text-muted">
        {agentName}&apos;s role gives it nothing from your vault. Change its limits under Agents.
        {noKeys && " Your vault holds no keys yet: add one under Vault."}
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-2.5">
      <ul className="divide-y divide-line overflow-hidden rounded-[12px] border border-line bg-canvas">
        {offered.map((entry) => {
          const key = entryKey(entry);
          const on = hasAccess(scope, entry);
          const isApiKey = entry.kind === "system" && entry.upstream.kind === "http";
          const Icon = entry.kind === "key" ? KEYS[entry.id].icon : isApiKey ? KeyRound : Plug;
          const tools = entry.kind === "system" ? entry.upstream.discovered_tools.length : 0;
          const detail =
            entry.kind === "system"
              ? `${isApiKey ? "API key" : `${tools} tool${tools === 1 ? "" : "s"}`} · ${entry.upstream.domain}`
              : entry.id === "pagos"
                ? `${KEYS.pagos.uses} · up to ${money(on ? scope.max_spend_cents : grantable.max_spend_cents)}`
                : `${KEYS[entry.id].uses}${vault.mock_mode ? " · simulated in Safe demo mode" : ""}`;
          return (
            <li key={key} className="flex items-center gap-3.5 px-4 py-3">
              <span
                className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-[9px] border border-line bg-surface ${on ? "" : "opacity-50"}`}
              >
                <Icon className="h-4 w-4 text-ink" aria-hidden />
              </span>
              <span className="flex min-w-0 flex-1 flex-col">
                <span className={`truncate text-[14.5px] font-semibold tracking-[-0.01em] ${on ? "text-ink" : "text-muted"}`}>
                  {nameOf(entry)}
                </span>
                <span className="truncate text-[13px] text-muted">{detail}</span>
              </span>
              <button
                type="button"
                role="switch"
                aria-checked={on}
                aria-label={`${agentName} can use ${nameOf(entry)}`}
                disabled={saving !== null}
                onClick={() => void toggle(entry, !on)}
                className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors disabled:opacity-50 ${
                  on ? "bg-ink" : "bg-line-strong"
                }`}
              >
                <span
                  className={`inline-block h-4.5 w-4.5 rounded-full bg-canvas shadow-[0_1px_2px_rgba(0,0,0,0.15)] transition-transform ${
                    on ? "translate-x-[22px]" : "translate-x-[3px]"
                  }`}
                />
              </button>
            </li>
          );
        })}
      </ul>
      <p className="text-[13px] leading-[19px] text-muted" aria-live="polite">
        {onCount === 0
          ? `With nothing on, ${agentName} can't get a passport.`
          : `${onCount} of ${offered.length} on. ${agentName} can only ask for passports that draw on these. Changes apply right away, also to passports it already holds.`}
        {outside.length > 0 && ` Not in its role: ${outside.map(nameOf).join(", ")}.`}
        {noKeys && " Your vault holds no keys yet. Add one under Vault and it shows up here."}
      </p>
    </div>
  );
}
