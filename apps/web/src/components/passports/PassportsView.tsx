"use client";

// OWNED BY: DEV 3 (see DEV3_MISSION_CONTROL.md)
// Passports list as closed covers (Paper artboard "06 · Passports (closed covers)").

import { useEffect, useMemo, useState } from "react";
import { CornerDownRight, Plus, X } from "lucide-react";
import type { AgentPassport, AgentProfile, PassportUsage, UpstreamMcpServerSummary } from "@agent-passport/contracts";
import { passportNumberFor } from "@/components/ChromePassportCard";
import { PassportCover, PassportThumb } from "@/components/passports/PassportCover";
import { getAgentMeta } from "@/lib/agentMeta";
import {
  type PassportFamily,
  type PassportState,
  STATE_LABEL,
  money,
  passportFamilies,
  passportState,
  stampDate,
  timeLeft,
  visasFor,
} from "@/lib/passports";

type Tab = "all" | PassportState;

interface PassportsViewProps {
  passports: AgentPassport[];
  agents: AgentProfile[];
  usage?: Record<string, PassportUsage>;
  taintedPassportIds?: string[];
  upstreams?: UpstreamMcpServerSummary[];
  revokingId: string | null;
  onOpen: (passport: AgentPassport) => void;
  onRevoke: (passportId: string) => Promise<void>;
  onIssue: (agentId: string, task: string, ttlSeconds: number) => Promise<boolean>;
  onConnectAgent: () => void;
}

export function PassportsView({
  passports,
  agents,
  taintedPassportIds = [],
  upstreams = [],
  revokingId,
  onOpen,
  onRevoke,
  onIssue,
  onConnectAgent,
}: PassportsViewProps) {
  const [tab, setTab] = useState<Tab>("all");
  const [issuing, setIssuing] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);

  const families = useMemo(() => passportFamilies(passports), [passports]);
  const stateOf = (p: AgentPassport) => passportState(p, now);
  const count = (s: PassportState) => families.filter((f) => stateOf(f.root) === s).length;
  const displayName = (id: string) => agents.find((a) => a.agent_id === id)?.display_name;

  const valid = families.filter((f) => stateOf(f.root) === "valid");
  const attention = families
    .filter((f) => ["suspended", "revoked"].includes(stateOf(f.root)))
    .slice(0, 4);
  const shown = tab === "all" ? valid : families.filter((f) => stateOf(f.root) === tab);

  const tabs: { id: Tab; label: string }[] = [
    { id: "all", label: `All · ${families.length}` },
    { id: "valid", label: `Valid · ${count("valid")}` },
    { id: "suspended", label: `Suspended · ${count("suspended")}` },
    { id: "revoked", label: `Revoked · ${count("revoked")}` },
    { id: "expired", label: `Expired · ${count("expired")}` },
  ];

  return (
    <div className="flex flex-col">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-2">
          <h1 className="text-[34px] font-semibold leading-[1.1] tracking-[-0.03em] md:text-[40px]">Passports</h1>
          <p className="text-[16px] leading-6 text-muted">
            Each passport covers one task. It expires on its own, or you revoke it.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setIssuing(true)}
          className="flex h-[42px] items-center gap-1.5 rounded-[10px] bg-ink px-4 text-[14px] font-semibold text-on-ink hover:bg-ink-2"
        >
          <Plus className="h-3.5 w-3.5" strokeWidth={2} /> Issue passport
        </button>
      </div>

      {issuing && (
        <IssuePassportPanel
          agents={agents.filter((a) => !a.is_sub_agent)}
          onCancel={() => setIssuing(false)}
          onIssue={async (agentId, task, ttl) => {
            const ok = await onIssue(agentId, task, ttl);
            if (ok) setIssuing(false);
          }}
        />
      )}

      <div className="mt-8 flex gap-6 overflow-x-auto border-b border-line text-[14px] font-semibold" role="tablist">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className={`-mb-px shrink-0 border-b-2 pb-3 ${
              tab === t.id ? "border-ink text-ink" : "border-transparent text-muted hover:text-ink"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {families.length === 0 ? (
        <EmptyPassports onIssue={() => setIssuing(true)} onConnectAgent={onConnectAgent} />
      ) : shown.length === 0 && (tab !== "all" || attention.length === 0) ? (
        <p className="mt-10 text-[15px] text-muted">
          {tab === "all" ? "No valid passports right now." : `No ${STATE_LABEL[tab as PassportState].toLowerCase()} passports.`}
        </p>
      ) : (
        <>
          {shown.length > 0 && (
            <div className="mt-10 grid grid-cols-[repeat(auto-fill,minmax(300px,1fr))] gap-x-8 gap-y-12">
              {shown.map((f) => (
                <FamilyCard
                  key={f.root.passport_id}
                  family={f}
                  state={stateOf(f.root)}
                  now={now}
                  tainted={taintedPassportIds.includes(f.root.passport_id)}
                  upstreams={upstreams}
                  displayName={displayName}
                  onOpen={onOpen}
                />
              ))}
            </div>
          )}
          {tab === "all" && shown.length === 0 && (
            <p className="mt-10 text-[15px] text-muted">No valid passports right now.</p>
          )}

          {tab === "all" && attention.length > 0 && (
            <section className="mt-12 flex flex-col gap-3.5">
              <h2 className="text-[12px] font-semibold uppercase tracking-[0.08em] text-muted">Needs a look</h2>
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                {attention.map((f) => {
                  const st = stateOf(f.root);
                  const name = getAgentMeta(f.root.subject_agent_id, displayName(f.root.subject_agent_id)).name;
                  return (
                    <div key={f.root.passport_id} className="flex items-center gap-[18px] rounded-[14px] border border-line py-3.5 pl-3.5 pr-[18px]">
                      <PassportThumb state={st} />
                      <div className="flex min-w-0 flex-1 flex-col gap-1">
                        <span className={`text-[13px] font-semibold ${st === "suspended" ? "text-block" : "text-muted"}`}>
                          {st === "suspended" ? "Suspended by border control" : "Revoked"} · {name}
                        </span>
                        <span className="line-clamp-1 text-[15px] font-semibold tracking-[-0.01em]">{f.root.mandate_intent}</span>
                        <span className="text-[13px] leading-[18px] text-muted">
                          {st === "suspended"
                            ? `Held after something looked wrong.${f.subs.length ? ` ${f.subs.length} sub-passport${f.subs.length > 1 ? "s are" : " is"} held too.` : ""}`
                            : "It can't be used again."}
                        </span>
                      </div>
                      <div className="flex shrink-0 gap-2">
                        {st === "suspended" && (
                          <button
                            type="button"
                            disabled={revokingId === f.root.passport_id}
                            onClick={() => onRevoke(f.root.passport_id)}
                            className="flex h-[34px] items-center rounded-[8px] border border-block-line px-3 text-[13px] font-semibold text-block hover:bg-block-soft disabled:opacity-60"
                          >
                            {revokingId === f.root.passport_id ? "Revoking…" : "Revoke"}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => onOpen(f.root)}
                          className={`flex h-[34px] items-center rounded-[8px] px-3 text-[13px] font-semibold ${
                            st === "suspended" ? "bg-ink text-on-ink hover:bg-ink-2" : "border border-line hover:bg-surface"
                          }`}
                        >
                          {st === "suspended" ? "Review" : "View"}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}

function FamilyCard({
  family,
  state,
  now,
  tainted,
  upstreams,
  displayName,
  onOpen,
}: {
  family: PassportFamily;
  state: PassportState;
  now: number;
  tainted: boolean;
  upstreams: UpstreamMcpServerSummary[];
  displayName: (id: string) => string | undefined;
  onOpen: (p: AgentPassport) => void;
}) {
  const { root, subs } = family;
  const visas = visasFor(root, upstreams);
  const firstSub = subs[0];
  const meta =
    state === "valid"
      ? `Valid · expires in ${timeLeft(root.expires_at - now)}`
      : state === "expired"
        ? `Expired ${stampDate(root.expires_at)}`
        : STATE_LABEL[state];

  return (
    <div className="flex flex-col gap-3.5">
      <button
        type="button"
        onClick={() => onOpen(root)}
        className="group relative h-[330px] w-[300px] max-w-full text-left"
        aria-label={`Open passport ${passportNumberFor(root.passport_id)}`}
      >
        {firstSub && (
          <span className="absolute left-[86px] top-[22px] rotate-[7deg] transition-transform group-hover:translate-x-1 group-hover:rotate-[9deg]">
            <PassportCover
              agentId={firstSub.subject_agent_id}
              displayName={displayName(firstSub.subject_agent_id)}
              number={passportNumberFor(firstSub.passport_id)}
              state={passportState(firstSub, now)}
              sub
              width={190}
            />
          </span>
        )}
        <span className="absolute left-0 top-0 transition-transform group-hover:-translate-y-1">
          <PassportCover
            agentId={root.subject_agent_id}
            displayName={displayName(root.subject_agent_id)}
            number={passportNumberFor(root.passport_id)}
            state={state}
          />
        </span>
        {subs.length > 0 && (
          <span className="absolute bottom-0.5 right-0 rounded-full bg-ink px-2.5 py-1 text-[12px] font-semibold text-on-ink shadow-[0_4px_10px_rgba(0,0,0,0.2)]">
            +{subs.length} sub-passport{subs.length > 1 ? "s" : ""}
          </span>
        )}
      </button>

      <div className="flex max-w-[300px] flex-col gap-2">
        <span className="line-clamp-2 text-[15px] font-semibold leading-[21px] tracking-[-0.01em]">{root.mandate_intent}</span>
        <span className={`text-[13px] ${state === "valid" ? "text-muted" : state === "suspended" ? "text-block" : "text-faint"}`}>
          {meta}
        </span>
        {tainted && state === "valid" && (
          <span className="text-[13px] text-ask-ink">Read outside content · actions now need your OK</span>
        )}
        {visas.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {visas.map((v) => (
              <span key={v.key} className="rounded-full border border-line px-2.5 py-0.5 text-[12px] font-semibold">
                {v.kind === "payments" && v.allowanceCents !== undefined
                  ? `Payments · ${money(v.allowanceCents)}`
                  : `${v.service} visa`}
              </span>
            ))}
          </div>
        )}
        {firstSub && (
          <button
            type="button"
            onClick={() => onOpen(firstSub)}
            className="flex w-full max-w-[300px] items-center gap-1.5 text-left text-[13px] text-muted hover:text-ink"
          >
            <CornerDownRight className="h-3 w-3 shrink-0" />
            <span className="truncate">
              {getAgentMeta(firstSub.subject_agent_id, displayName(firstSub.subject_agent_id)).name} · {firstSub.mandate_intent}
            </span>
          </button>
        )}
      </div>
    </div>
  );
}

function EmptyPassports({ onIssue, onConnectAgent }: { onIssue: () => void; onConnectAgent: () => void }) {
  return (
    <div className="mt-12 flex flex-col items-center gap-5 rounded-[18px] border border-line bg-surface px-6 py-14 text-center">
      <PassportCover agentId="agent" number="AP-0000-0000" state="expired" width={150} />
      <div className="flex flex-col gap-1.5">
        <span className="text-[18px] font-semibold tracking-[-0.01em]">No passports yet</span>
        <span className="max-w-[420px] text-[14px] leading-[21px] text-muted">
          Agents get a passport the first time they ask for a task, or you can issue one yourself.
        </span>
      </div>
      <div className="flex flex-wrap justify-center gap-2.5">
        <button type="button" onClick={onIssue} className="h-10 rounded-[9px] bg-ink px-4 text-[14px] font-semibold text-on-ink hover:bg-ink-2">
          Issue passport
        </button>
        <button type="button" onClick={onConnectAgent} className="h-10 rounded-[9px] border border-line bg-canvas px-4 text-[14px] font-semibold hover:bg-surface-2">
          Connect an agent
        </button>
      </div>
    </div>
  );
}

const VALIDITY = [
  { label: "15 min", seconds: 900 },
  { label: "1 hour", seconds: 3600 },
  { label: "1 day", seconds: 86400 },
];

function IssuePassportPanel({
  agents,
  onIssue,
  onCancel,
}: {
  agents: AgentProfile[];
  onIssue: (agentId: string, task: string, ttl: number) => Promise<void>;
  onCancel: () => void;
}) {
  const [agentId, setAgentId] = useState(agents[0]?.agent_id ?? "");
  const [task, setTask] = useState("");
  const [ttl, setTtl] = useState(3600);
  const [busy, setBusy] = useState(false);
  const agent = agents.find((a) => a.agent_id === agentId);
  const endorsements = agent?.house_rules?.length ?? 0;

  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        if (!agentId || !task.trim()) return;
        setBusy(true);
        try {
          await onIssue(agentId, task.trim(), ttl);
        } finally {
          setBusy(false);
        }
      }}
      className="mt-6 flex flex-col gap-4 rounded-[16px] border border-line p-5"
    >
      <div className="flex items-center justify-between">
        <span className="text-[16px] font-semibold">Issue a passport</span>
        <button type="button" onClick={onCancel} aria-label="Cancel" className="rounded-[6px] p-1 text-muted hover:bg-surface hover:text-ink">
          <X className="h-4 w-4" />
        </button>
      </div>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-[220px_1fr_auto]">
        <label className="flex flex-col gap-1.5 text-[13px] font-medium text-muted">
          Holder
          <select
            value={agentId}
            onChange={(e) => setAgentId(e.target.value)}
            className="h-10 rounded-[9px] border border-line bg-canvas px-2.5 text-[14px] text-ink"
          >
            {agents.map((a) => (
              <option key={a.agent_id} value={a.agent_id}>
                {getAgentMeta(a.agent_id, a.display_name).name}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1.5 text-[13px] font-medium text-muted">
          Purpose of travel
          <input
            value={task}
            onChange={(e) => setTask(e.target.value)}
            placeholder="e.g. Fix the login timeout and open a pull request"
            className="h-10 rounded-[9px] border border-line bg-canvas px-3 text-[14px] text-ink placeholder:text-faint focus:border-ink focus:outline-none"
          />
        </label>
        <div className="flex flex-col gap-1.5 text-[13px] font-medium text-muted">
          Valid for
          <div className="flex h-10 items-center gap-1 rounded-[9px] bg-surface p-1">
            {VALIDITY.map((v) => (
              <button
                key={v.seconds}
                type="button"
                onClick={() => setTtl(v.seconds)}
                className={`h-8 rounded-[7px] px-2.5 text-[13px] font-semibold ${
                  ttl === v.seconds ? "bg-canvas text-ink shadow-[0_0_0_1px_var(--color-line)]" : "text-muted"
                }`}
              >
                {v.label}
              </button>
            ))}
          </div>
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="text-[13px] text-muted">
          Border control picks the visas this purpose needs, within the agent&apos;s limits.
          {endorsements > 0 && ` Carries ${endorsements} endorsement${endorsements > 1 ? "s" : ""}.`}
        </span>
        <button
          type="submit"
          disabled={busy || !task.trim() || !agentId}
          className="h-10 rounded-[9px] bg-ink px-4 text-[14px] font-semibold text-on-ink hover:bg-ink-2 disabled:opacity-50"
        >
          {busy ? "Issuing…" : "Issue passport"}
        </button>
      </div>
    </form>
  );
}
