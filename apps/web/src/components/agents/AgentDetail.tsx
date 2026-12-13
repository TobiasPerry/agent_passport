"use client";

// OWNED BY: DEV 3 (see DEV3_MISSION_CONTROL.md)
// An agent's passport page (Paper artboard "05 · Agent passport — house rules").

import { useState } from "react";
import type { AgentPassport, AgentProfile } from "@agent-passport/contracts";
import { ChromePassportCard, passportNumberFor } from "@/components/ChromePassportCard";
import { HouseRulesEditor } from "@/components/rules/HouseRulesEditor";
import { getAgentMeta } from "@/lib/agentMeta";

interface AgentDetailProps {
  agent: AgentProfile;
  passports: AgentPassport[];
  revokingId: string | null;
  onBack: () => void;
  onEditLimits: (agent: AgentProfile) => void;
  onSaveHouseRules: (agentId: string, rules: string[]) => Promise<void>;
  onFreeze: (passportId: string, rollback?: boolean) => Promise<void>;
  onInspectPassport: (passport: AgentPassport) => void;
}

type Tab = "rules" | "permissions" | "passports";

const money = (cents: number) => `$${(cents / 100).toLocaleString()}`;

export function AgentDetail({
  agent,
  passports,
  revokingId,
  onBack,
  onEditLimits,
  onSaveHouseRules,
  onFreeze,
  onInspectPassport,
}: AgentDetailProps) {
  const [tab, setTab] = useState<Tab>("rules");
  const meta = getAgentMeta(agent.agent_id, agent.display_name);
  const mine = passports
    .filter((p) => p.subject_agent_id === agent.agent_id)
    .sort((a, b) => b.issued_at - a.issued_at);
  const active = mine.filter((p) => p.status === "ACTIVE");
  const latest = mine[0] ?? null;
  const frozen = !!latest && (latest.status === "QUARANTINED" || latest.status === "REVOKED");
  const status = active.length > 0 ? "Active" : frozen ? "Revoked" : "No passport yet";
  const ceiling = agent.ceiling_scope;

  return (
    <div className="flex flex-col">
      <nav className="flex items-center gap-2 text-[13px] font-medium text-muted" aria-label="Breadcrumb">
        <button type="button" onClick={onBack} className="hover:text-ink">
          Agents
        </button>
        <span>/</span>
        <span className="text-ink">{meta.name}</span>
      </nav>

      <div className="mt-7 flex flex-col gap-8 lg:flex-row lg:items-center lg:gap-11">
        <ChromePassportCard
          agentId={agent.agent_id}
          displayName={agent.display_name}
          passportNumber={passportNumberFor(latest?.passport_id ?? agent.agent_id)}
          status={frozen && active.length === 0 ? "frozen" : latest ? "active" : "draft"}
          width={360}
        />
        <div className="flex flex-1 flex-col gap-3.5">
          <div className="flex items-center gap-2.5">
            <h1 className="text-[40px] font-semibold leading-[44px] tracking-[-0.03em]">{meta.name}</h1>
            <span
              className={`flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[12px] font-semibold ${
                status === "Revoked" ? "bg-block-soft text-block" : "bg-surface text-ink"
              }`}
            >
              <span className={`h-1.5 w-1.5 rounded-full ${status === "Revoked" ? "bg-block" : status === "Active" ? "bg-ink" : "bg-faint"}`} />
              {status}
            </span>
          </div>
          <p className="max-w-[560px] text-[15px] leading-[22px] text-muted">
            {meta.tagline}. Every passport {meta.name} gets carries the rules below, and so do its helpers&apos;
            passports.
          </p>
          <div className="mt-1 flex flex-wrap gap-2.5">
            <button
              type="button"
              onClick={() => onEditLimits(agent)}
              className="flex h-10 items-center rounded-[9px] border border-line px-4 text-[14px] font-semibold hover:bg-surface"
            >
              Edit limits
            </button>
            {active.length > 0 && (
              <>
                <button
                  type="button"
                  disabled={revokingId !== null}
                  onClick={async () => {
                    for (const p of active) await onFreeze(p.passport_id, false);
                  }}
                  className="flex h-10 items-center rounded-[9px] border border-block-line px-4 text-[14px] font-semibold text-block hover:bg-block-soft disabled:opacity-60"
                >
                  {revokingId ? "Revoking…" : `Revoke ${meta.name}'s passports`}
                </button>
                <button
                  type="button"
                  disabled={revokingId !== null}
                  onClick={async () => {
                    for (const p of active) await onFreeze(p.passport_id, true);
                  }}
                  className="flex h-10 items-center rounded-[9px] bg-block px-4 text-[14px] font-semibold text-white hover:opacity-90 disabled:opacity-60"
                >
                  Revoke &amp; undo actions
                </button>
              </>
            )}
          </div>
        </div>
      </div>

      <div className="mt-10 flex gap-7 border-b border-line text-[14px] font-semibold" role="tablist">
        {(
          [
            ["rules", "Endorsements"],
            ["permissions", "Permissions"],
            ["passports", `Passports issued · ${mine.length}`],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            onClick={() => setTab(id)}
            className={`-mb-px border-b-2 pb-3 ${tab === id ? "border-ink text-ink" : "border-transparent text-muted hover:text-ink"}`}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === "rules" && (
        <section className="mt-7 flex max-w-[860px] flex-col gap-4">
          <div className="flex flex-col gap-1">
            <h2 className="text-[20px] font-semibold tracking-[-0.02em]">Endorsements</h2>
            <p className="text-[14px] text-muted">
              Plain-language rules on top of permissions, like &quot;only spend on groceries&quot;. Helpers can get
              stricter rules, never looser ones.
            </p>
          </div>
          <HouseRulesEditor
            agentId={agent.agent_id}
            rules={agent.house_rules ?? []}
            onSaveRules={onSaveHouseRules}
            variant="full"
          />
        </section>
      )}

      {tab === "permissions" && (
        <section className="mt-7 grid max-w-[860px] grid-cols-1 gap-x-10 gap-y-6 sm:grid-cols-2">
          <Fact label="Can do">
            <div className="flex flex-wrap gap-1.5">
              {ceiling.actions.map((a) => (
                <span key={a} className="rounded-full border border-line px-2.5 py-0.5 font-mono text-[12px]">
                  {a}
                </span>
              ))}
            </div>
          </Fact>
          <Fact label="Where">
            <span className="text-[14px]">{ceiling.allowed_resources.join(", ") || "Nowhere yet"}</span>
          </Fact>
          <Fact label="Spending limit">
            <span className="text-[14px]">
              {money(ceiling.max_spend_cents)}
              {ceiling.max_spend_per_tx_cents !== undefined && ` · ${money(ceiling.max_spend_per_tx_cents)} per payment`}
            </span>
          </Fact>
          <Fact label="Asks you">
            <span className="text-[14px]">
              {ceiling.human_approval_above_cents === undefined
                ? "Never asks"
                : ceiling.human_approval_above_cents === 0
                  ? "Before any spending"
                  : `For payments over ${money(ceiling.human_approval_above_cents)}`}
            </span>
          </Fact>
        </section>
      )}

      {tab === "passports" && (
        <section className="mt-7 max-w-[860px]">
          {mine.length === 0 ? (
            <p className="text-[14px] text-muted">No passports yet. {meta.name} gets one the first time it asks for a task.</p>
          ) : (
            <ul className="overflow-hidden rounded-[14px] border border-line">
              {mine.map((p, i) => (
                <li key={p.passport_id} className={i < mine.length - 1 ? "border-b border-line" : ""}>
                  <button
                    type="button"
                    onClick={() => onInspectPassport(p)}
                    className="flex w-full items-center gap-4 px-5 py-4 text-left hover:bg-surface"
                  >
                    <span className="w-[120px] shrink-0 font-mono text-[12px] text-muted">{passportNumberFor(p.passport_id)}</span>
                    <span className="min-w-0 flex-1 truncate text-[14px]">{p.mandate_intent}</span>
                    <span
                      className={`shrink-0 text-[12px] font-semibold ${
                        p.status === "ACTIVE" ? "text-ink" : p.status === "EXPIRED" ? "text-muted" : "text-block"
                      }`}
                    >
                      {p.status === "ACTIVE" ? "Active" : p.status === "EXPIRED" ? "Expired" : p.status === "QUARANTINED" ? "Suspended" : "Revoked"}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-2">
      <span className="text-[12px] font-semibold uppercase tracking-[0.08em] text-muted">{label}</span>
      {children}
    </div>
  );
}
