"use client";

import { useEffect, useMemo, useState } from "react";
import { AlertCircle, Check, UserCheck } from "lucide-react";
import type {
  AgentPassport,
  AgentProfile,
  HumanPrincipal,
  PassportUsage,
  TraceEvent,
} from "@agent-passport/contracts";
import { AgentAvatar } from "@/components/AgentAvatar";
import { getAgentMeta } from "@/lib/agentMeta";

interface ApprovalsViewProps {
  traces: TraceEvent[];
  pendingTraceIds: string[];
  passports: AgentPassport[];
  passportUsage?: Record<string, PassportUsage>;
  agents: AgentProfile[];
  humans?: HumanPrincipal[];
  resolvingTraceId: string | null;
  revokingId: string | null;
  onResolve: (
    traceId: string,
    decision: "APPROVE" | "REJECT",
    approverId?: string
  ) => Promise<void>;
  onFreeze: (passportId: string, rollback?: boolean) => Promise<void>;
}

const money = (cents?: number) =>
  cents === undefined
    ? null
    : `$${(cents / 100).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

function verb(action?: string) {
  const a = action ?? "";
  const tail = a.split(":")[1] ?? a;
  if (tail === "pay") return "Pay";
  return tail
    .replace(/_/g, " ")
    .replace(/^\w/, (c) => c.toUpperCase());
}

function headline(t: TraceEvent) {
  const amount = money(t.amount_cents);
  if (t.action?.endsWith(":pay") && amount) return `Pay ${amount} to ${t.resource ?? "a vendor"}`;
  return `${verb(t.action)}${t.resource ? ` · ${t.resource}` : ""}`;
}

/** Turn Layer 1 reasons into plain language: cents → dollars, drop internal ids. */
function humanizeReason(reason: string) {
  const over = reason.match(/Total of (\d+)c exceeds human_approval_above_cents \((\d+)c\)/);
  if (over) return `Over the ${money(Number(over[2]))} ask-first limit`;
  return reason
    .replace(/\s*(on|for|in) (passport )?'pp_[^']+'/g, "")
    .replace(/(\d+)c\b/g, (_, c: string) => money(Number(c)) ?? c)
    .replace(/human_approval_above_cents/g, "ask-first limit")
    .replace(/_/g, " ");
}

function timeLeft(ms: number) {
  const min = Math.floor(ms / 60000);
  if (min >= 60) return `${Math.round(min / 60)} h`;
  if (min >= 1) return `${min} min`;
  return "under a minute";
}

function ago(ts: number, now: number) {
  const s = Math.max(0, Math.round((now - ts) / 1000));
  if (s < 60) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  return `${h} h ago`;
}

export function ApprovalsView({
  traces,
  pendingTraceIds,
  passports,
  passportUsage = {},
  agents,
  humans = [],
  resolvingTraceId,
  revokingId,
  onResolve,
  onFreeze,
}: ApprovalsViewProps) {
  const [tab, setTab] = useState<"waiting" | "decided">("waiting");
  const approvers = useMemo(() => {
    const eligible = humans.filter((h) => !h.role_ids.every((r) => r === "human_auditor"));
    return eligible.length > 0
      ? eligible
      : [
          { principal_id: "human:tobias", display_name: "Tobias (Root Admin)", role_ids: ["human_admin"], status: "ACTIVE" as const },
          { principal_id: "human:alice", display_name: "Alice (Security Approver)", role_ids: ["human_approver"], status: "ACTIVE" as const },
        ];
  }, [humans]);
  const [activeApproverId, setActiveApproverId] = useState(
    approvers[0]?.principal_id ?? "human:tobias"
  );

  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(t);
  }, []);

  const pending = useMemo(
    () => traces.filter((t) => pendingTraceIds.includes(t.trace_id)),
    [traces, pendingTraceIds]
  );
  const decided = useMemo(
    () => traces.filter((t) => t.event_type === "APPROVE").slice(0, 20),
    [traces]
  );

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const list = tab === "waiting" ? pending : decided;
  const selected = list.find((t) => t.trace_id === selectedId) ?? list[0] ?? null;

  return (
    <div className="flex flex-col">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-2">
          <h1 className="text-[34px] font-semibold leading-[1.1] tracking-[-0.03em] md:text-[40px]">Checkpoint</h1>
          <p className="text-[16px] leading-6 text-muted">
            {pending.length === 0
              ? "Nothing is waiting on you. When an agent needs a yes, it shows up here."
              : `Your agents are paused on ${pending.length} ${pending.length === 1 ? "request" : "requests"}. Nothing happens until you decide.`}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          {/* Approver switcher for multi-human dual-approval quorum */}
          <label className="inline-flex items-center gap-1.5 rounded-[10px] border border-line bg-canvas px-2.5 py-1.5 text-[12px] text-muted">
            <UserCheck className="h-3.5 w-3.5 text-ink" />
            <span>Acting as</span>
            <select
              value={activeApproverId}
              onChange={(e) => setActiveApproverId(e.target.value)}
              className="bg-transparent font-semibold text-ink focus:outline-none"
            >
              {approvers.map((h) => (
                <option key={h.principal_id} value={h.principal_id}>
                  {h.display_name}
                </option>
              ))}
            </select>
          </label>

          <div className="flex items-center gap-1 rounded-[10px] bg-surface p-1 text-[13px] font-semibold" role="tablist">
            {(["waiting", "decided"] as const).map((id) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={tab === id}
                onClick={() => {
                  setTab(id);
                  setSelectedId(null);
                }}
                className={`rounded-[7px] px-3 py-1.5 ${
                  tab === id ? "bg-canvas text-ink shadow-[0_0_0_1px_var(--color-line)]" : "text-muted"
                }`}
              >
                {id === "waiting" ? `Waiting · ${pending.length}` : "Decided"}
              </button>
            ))}
          </div>
        </div>
      </div>

      {list.length === 0 ? (
        <div className="mt-9 flex flex-col items-center gap-2 rounded-[18px] border border-line px-6 py-16 text-center">
          <span className="flex h-10 w-10 items-center justify-center rounded-full bg-surface">
            <Check className="h-5 w-5" />
          </span>
          <span className="text-[16px] font-semibold">{tab === "waiting" ? "All clear" : "No decisions yet"}</span>
          <span className="max-w-[360px] text-[14px] text-muted">
            {tab === "waiting"
              ? "When an agent wants something above its limits, like a large payment or a dual-approval action, it pauses here."
              : "Requests you approve or deny will be listed here."}
          </span>
        </div>
      ) : (
        <div className="mt-9 flex flex-col gap-8 lg:flex-row">
          <ul className="flex w-full flex-col gap-2 lg:w-[380px] lg:shrink-0">
            {list.map((t) => {
              const meta = getAgentMeta(t.agent_id, agents.find((a) => a.agent_id === t.agent_id)?.display_name);
              const isSel = selected?.trace_id === t.trace_id;
              const outcome =
                t.event_type === "APPROVE"
                  ? t.status === "BLOCKED"
                    ? "Denied"
                    : t.status === "PENDING_APPROVAL"
                      ? "Partial quorum"
                      : "Approved"
                  : null;
              return (
                <li key={t.trace_id}>
                  <button
                    type="button"
                    onClick={() => setSelectedId(t.trace_id)}
                    className={`flex w-full gap-3.5 rounded-[14px] bg-canvas p-4 text-left ${
                      isSel ? "shadow-[0_0_0_1.5px_var(--color-ink)]" : "shadow-[0_0_0_1px_var(--color-line)] hover:bg-surface"
                    }`}
                  >
                    <AgentAvatar agentId={t.agent_id} size={40} />
                    <span className="flex min-w-0 flex-1 flex-col gap-1">
                      <span className="flex items-center justify-between gap-2">
                        <span className="text-[13px] font-semibold text-muted">{meta.name}</span>
                        {outcome ? (
                          <span
                            className={`text-[12px] font-semibold ${
                              outcome === "Denied"
                                ? "text-block"
                                : outcome === "Partial quorum"
                                  ? "text-ask-ink"
                                  : "text-ink"
                            }`}
                          >
                            {outcome}
                          </span>
                        ) : (
                          <span className="text-[12px] text-muted">{ago(t.timestamp, now)}</span>
                        )}
                      </span>
                      <span className="truncate text-[15px] font-semibold leading-5">{headline(t)}</span>
                      {t.semantic?.explanation && (
                        <span className="line-clamp-1 text-[13px] leading-[18px] text-muted">{t.semantic.explanation}</span>
                      )}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>

          {selected && (
            <ApprovalDetail
              key={selected.trace_id}
              trace={selected}
              passport={passports.find((p) => p.passport_id === selected.passport_id) ?? null}
              usage={passportUsage[selected.passport_id]}
              agent={agents.find((a) => a.agent_id === selected.agent_id) ?? null}
              approverId={activeApproverId}
              waiting={tab === "waiting"}
              now={now}
              resolving={resolvingTraceId === selected.trace_id}
              freezing={revokingId === selected.passport_id}
              onResolve={onResolve}
              onFreeze={onFreeze}
            />
          )}
        </div>
      )}
    </div>
  );
}

function ApprovalDetail({
  trace,
  passport,
  usage,
  agent,
  approverId,
  waiting,
  now,
  resolving,
  freezing,
  onResolve,
  onFreeze,
}: {
  trace: TraceEvent;
  passport: AgentPassport | null;
  usage?: PassportUsage;
  agent: AgentProfile | null;
  approverId: string;
  waiting: boolean;
  now: number;
  resolving: boolean;
  freezing: boolean;
  onResolve: (
    traceId: string,
    decision: "APPROVE" | "REJECT",
    approverId?: string
  ) => Promise<void>;
  onFreeze: (passportId: string, rollback?: boolean) => Promise<void>;
}) {
  const agentName = getAgentMeta(trace.agent_id, agent?.display_name).name;
  const rules = passport?.house_rules ?? agent?.house_rules ?? [];
  const isPay = trace.action?.endsWith(":pay") ?? false;
  const amount = money(trace.amount_cents);
  const cap = passport?.scope.max_spend_cents;
  const alreadySpent = usage?.spent_cents ?? 0;
  const left =
    cap !== undefined && trace.amount_cents !== undefined
      ? cap - alreadySpent - trace.amount_cents
      : cap !== undefined
        ? cap - alreadySpent
        : null;
  const reasons = trace.deterministic.reasons.filter(Boolean);
  const msLeft = passport ? passport.expires_at - now : null;

  return (
    <section className="flex min-w-0 flex-1 flex-col rounded-[18px] border border-line px-6 py-7 md:px-9 md:py-8" aria-label="Request detail">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="flex items-center gap-2.5">
          <AgentAvatar agentId={trace.agent_id} size={28} />
          <span className="text-[15px] font-semibold">
            {agentName} {isPay ? "wants to make a payment" : "wants your OK"}
          </span>
        </span>
        {waiting && (
          <span className="flex items-center gap-2 rounded-full bg-ask-soft px-3 py-1.5 text-[13px] font-semibold text-ask-ink">
            <span className="h-[7px] w-[7px] rounded-full bg-ask" />
            {agentName} is paused
            {msLeft !== null && msLeft > 0 ? ` · passport ends in ${timeLeft(msLeft)}` : ""}
          </span>
        )}
      </div>

      <div className="mt-7 flex flex-col gap-1.5">
        <span className="text-[48px] font-semibold leading-none tracking-[-0.04em] md:text-[72px]">
          {isPay && amount ? amount : verb(trace.action)}
        </span>
        <span className="text-[16px] text-muted">
          {isPay ? "to " : "on "}
          <span className="font-semibold text-ink">{trace.resource ?? "—"}</span>
          {trace.action ? <span className="font-mono text-[13px]"> · {trace.action}</span> : null}
        </span>
      </div>

      {trace.semantic?.explanation && (
        <div className="mt-7 flex flex-col gap-2 rounded-[12px] bg-surface px-5 py-[18px]">
          <span className="text-[12px] font-semibold uppercase tracking-[0.08em] text-muted">Border control&apos;s read</span>
          <span className="text-[16px] leading-6">{trace.semantic.explanation}</span>
        </div>
      )}

      <div className="mt-7 grid grid-cols-1 gap-8 sm:grid-cols-2">
        {cap !== undefined && (
          <div className="flex flex-col gap-2.5">
            <span className="text-[12px] font-semibold uppercase tracking-[0.08em] text-muted">Budget on this passport</span>
            <div className="flex h-2 overflow-hidden rounded-full bg-surface-2">
              <div
                className="h-full bg-ink"
                style={{ width: `${cap > 0 && left !== null ? Math.max(0, Math.min(100, (left / cap) * 100)) : 0}%` }}
              />
            </div>
            <span className="text-[14px] text-muted">
              {left !== null ? (
                <>
                  <span className="font-semibold text-ink">{money(Math.max(0, left))} left</span> of {money(cap)}
                  {waiting
                    ? alreadySpent > 0
                      ? ` (${money(alreadySpent)} already spent)`
                      : " if you approve"
                    : ""}
                </>
              ) : (
                <>Limit {money(cap)}</>
              )}
            </span>
          </div>
        )}
        {!waiting ? (
          <div className="flex flex-col gap-2.5">
            <span className="text-[12px] font-semibold uppercase tracking-[0.08em] text-muted">Decision</span>
            <span className={`text-[16px] font-semibold ${trace.status === "BLOCKED" ? "text-block" : "text-ink"}`}>
              {trace.status === "BLOCKED" ? "Denied" : trace.status === "PENDING_APPROVAL" ? "Waiting for more approvers" : "Approved and run"}
            </span>
            <span className="text-[13px] text-muted">{new Date(trace.timestamp).toLocaleString()}</span>
          </div>
        ) : (
        <div className="flex flex-col gap-2.5">
          <span className="text-[12px] font-semibold uppercase tracking-[0.08em] text-muted">Why you&apos;re being asked</span>
          {(reasons.length ? reasons : ["This action needs a person to approve it"]).map((r) => (
            <span key={r} className="flex items-start gap-2 text-[14px] leading-5">
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ask" />
              {humanizeReason(r)}
            </span>
          ))}
          {rules.length > 0 && (
            <span className="text-[13px] text-muted">
              Endorsements: {rules.map((r) => `“${r}”`).join(", ")}
            </span>
          )}
        </div>
        )}
      </div>

      {passport && (
        <div className="mt-7 flex flex-wrap items-center gap-2.5 text-[14px] text-muted">
          <span>On task</span>
          <span className="font-medium text-ink">{passport.mandate_intent}</span>
        </div>
      )}

      {waiting && (
        <div className="mt-8 flex flex-wrap items-center gap-3 border-t border-line pt-6 lg:mt-auto">
          <button
            type="button"
            disabled={resolving}
            onClick={() => onResolve(trace.trace_id, "APPROVE", approverId)}
            className="flex h-[46px] items-center rounded-[10px] bg-ink px-[22px] text-[15px] font-semibold text-on-ink hover:bg-ink-2 disabled:opacity-60"
          >
            {resolving ? "Working…" : isPay && amount ? `Approve ${amount}` : "Approve"}
          </button>
          <button
            type="button"
            disabled={resolving}
            onClick={() => onResolve(trace.trace_id, "REJECT", approverId)}
            className="flex h-[46px] items-center rounded-[10px] border border-line px-5 text-[15px] font-semibold hover:bg-surface disabled:opacity-60"
          >
            Deny
          </button>
          {passport && (
            <button
              type="button"
              disabled={freezing}
              onClick={() => onFreeze(passport.passport_id, true)}
              className="ml-auto text-[14px] font-semibold text-block hover:underline disabled:opacity-60"
            >
              {freezing ? "Revoking…" : `Revoke & undo · ${agentName}`}
            </button>
          )}
        </div>
      )}
    </section>
  );
}
