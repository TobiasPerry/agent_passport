"use client";

import { useEffect, useMemo, useState } from "react";
import { AlertCircle, Check, LogIn, UserCheck } from "lucide-react";
import type {
  AgentPassport,
  AgentProfile,
  CapabilityScope,
  PassportUsage,
  TraceEvent,
} from "@agent-passport/contracts";
import { AgentAvatar } from "@/components/AgentAvatar";
import type { SignedInPrincipal } from "@/components/shell/Sidebar";
import { getAgentMeta } from "@/lib/agentMeta";

interface ApprovalsViewProps {
  traces: TraceEvent[];
  pendingTraceIds: string[];
  passports: AgentPassport[];
  passportUsage?: Record<string, PassportUsage>;
  agents: AgentProfile[];
  signedInPrincipal?: SignedInPrincipal | null;
  resolvingTraceId: string | null;
  revokingId: string | null;
  onResolve: (traceId: string, decision: "APPROVE" | "REJECT") => Promise<void>;
  onFreeze: (passportId: string, rollback?: boolean) => Promise<void>;
}

const money = (cents?: number) =>
  cents === undefined
    ? null
    : `$${(cents / 100).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** A passport an agent asked for and nobody has answered yet (GET /api/requests). */
interface PassportRequest {
  trace_id: string;
  agent_id: string;
  task: string;
  scope: CapabilityScope;
  ttl_seconds: number;
  reasoning: string;
}

function usePassportRequests(): Record<string, PassportRequest> {
  const [byId, setById] = useState<Record<string, PassportRequest>>({});
  useEffect(() => {
    let live = true;
    const load = () =>
      fetch("/api/requests", { cache: "no-store" })
        .then((res) => res.json())
        .then((data: { requests?: PassportRequest[] }) => {
          if (live) setById(Object.fromEntries((data.requests ?? []).map((r) => [r.trace_id, r])));
        })
        .catch(() => {});
    void load();
    const t = setInterval(load, 1500);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, []);
  return byId;
}

const SERVICE: Record<string, string> = { github: "GitHub", pagos: "Payments", slack: "Slack", linear: "Linear", vercel: "Vercel", mcp: "MCP" };

/** One visa per service: "GitHub · create issue, read repo". */
function visasOf(scope: CapabilityScope): { service: string; rights: string }[] {
  const by = new Map<string, string[]>();
  for (const action of scope.actions) {
    const [provider, ...rest] = action.split(":");
    // Something added to the vault is named by its own id: "mcp:stripe:*" is a visa for "stripe".
    const added = provider === "mcp" && rest.length > 1;
    const service = added ? rest[0] : provider;
    const tail = (added ? rest.slice(1) : rest).join(" ");
    const right =
      service === "pagos"
        ? `pay up to ${money(scope.max_spend_cents)} in total`
        : tail === "*"
          ? "anything it offers"
          : tail.replace(/_/g, " ");
    by.set(service, [...(by.get(service) ?? []), right]);
  }
  return [...by].map(([service, rights]) => ({ service: SERVICE[service] ?? service, rights: rights.join(", ") }));
}

function verb(action?: string) {
  const a = action ?? "";
  const tail = a.split(":")[1] ?? a;
  if (tail === "pay") return "Pay";
  if (tail === "issue_passport") return "Issue spending passport";
  return tail
    .replace(/_/g, " ")
    .replace(/^\w/, (c) => c.toUpperCase());
}

function headline(t: TraceEvent) {
  const amount = money(t.amount_cents);
  if (t.event_type === "MINT" || t.action === "authority:issue_passport") {
    return t.amount_cents ? `Passport request · up to ${amount}` : "Passport request";
  }
  if (t.action?.endsWith(":pay") && amount) return `Pay ${amount} to ${t.resource ?? "a vendor"}`;
  return `${verb(t.action)}${t.resource ? ` · ${t.resource}` : ""}`;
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
  signedInPrincipal = null,
  resolvingTraceId,
  revokingId,
  onResolve,
  onFreeze,
}: ApprovalsViewProps) {
  const [tab, setTab] = useState<"waiting" | "decided">("waiting");
  const requests = usePassportRequests();
  const canSwitch = signedInPrincipal?.can_switch !== false;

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
    () =>
      traces
        .filter(
          (t) =>
            t.event_type === "APPROVE" ||
            (t.event_type === "MINT" && Boolean(t.ref_trace_id) && t.status !== "PENDING_APPROVAL")
        )
        .slice(0, 20),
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
              ? "Nothing is waiting on you. When an agent asks for a passport or a high-risk action, it pauses here."
              : `Your agents are paused on ${pending.length} ${pending.length === 1 ? "request" : "requests"}. Nothing happens until you decide.`}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          {!canSwitch ? null : signedInPrincipal ? (
            <a
              href="/login"
              className="inline-flex items-center gap-1.5 rounded-[10px] border border-line bg-canvas px-3 py-1.5 text-[12px] text-muted transition-colors hover:bg-surface hover:text-ink"
              title="Switch human approver (e.g. for 2-person quorum)"
            >
              <UserCheck className="h-3.5 w-3.5 text-ink" />
              <span className="font-semibold text-ink">{signedInPrincipal.display_name}</span>
              <span className="text-faint">· Switch</span>
            </a>
          ) : (
            <a
              href="/login"
              className="inline-flex items-center gap-1.5 rounded-[10px] bg-ink px-3 py-1.5 text-[12.5px] font-semibold text-on-ink hover:bg-ink-2"
            >
              <LogIn className="h-3.5 w-3.5" />
              <span>Sign in to approve</span>
            </a>
          )}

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
          <span className="max-w-[380px] text-[14px] text-muted">
            {tab === "waiting"
              ? "When an agent asks for a passport or wants something above its limits, it pauses and waits here."
              : "Requests you approve or deny will be recorded here with the approver's identity."}
          </span>
        </div>
      ) : (
        <div className="mt-9 flex flex-col gap-8 lg:flex-row">
          <ul className="flex w-full flex-col gap-2 lg:w-[380px] lg:shrink-0">
            {list.map((t) => {
              const meta = getAgentMeta(t.agent_id, agents.find((a) => a.agent_id === t.agent_id)?.display_name);
              const isSel = selected?.trace_id === t.trace_id;
              const isDecided = tab === "decided";
              const outcome = isDecided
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
                      {requests[t.trace_id] ? (
                        <span className="line-clamp-1 text-[13px] leading-[18px] text-muted">“{requests[t.trace_id].task}”</span>
                      ) : t.semantic?.explanation ? (
                        <span className="line-clamp-1 text-[13px] leading-[18px] text-muted">{t.semantic.explanation}</span>
                      ) : t.deterministic.reasons[0] ? (
                        <span className="line-clamp-1 text-[13px] leading-[18px] text-muted">{t.deterministic.reasons[0]}</span>
                      ) : null}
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
              request={requests[selected.trace_id] ?? null}
              passport={passports.find((p) => p.passport_id === selected.passport_id) ?? null}
              usage={passportUsage[selected.passport_id]}
              agent={agents.find((a) => a.agent_id === selected.agent_id) ?? null}
              signedIn={Boolean(signedInPrincipal)}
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
  request,
  passport,
  usage,
  agent,
  signedIn,
  waiting,
  now,
  resolving,
  freezing,
  onResolve,
  onFreeze,
}: {
  trace: TraceEvent;
  request: PassportRequest | null;
  passport: AgentPassport | null;
  usage?: PassportUsage;
  agent: AgentProfile | null;
  signedIn: boolean;
  waiting: boolean;
  now: number;
  resolving: boolean;
  freezing: boolean;
  onResolve: (traceId: string, decision: "APPROVE" | "REJECT") => Promise<void>;
  onFreeze: (passportId: string, rollback?: boolean) => Promise<void>;
}) {
  const agentName = getAgentMeta(trace.agent_id, agent?.display_name).name;
  const rules = passport?.house_rules ?? agent?.house_rules ?? [];
  const isMint = trace.event_type === "MINT" || trace.action === "authority:issue_passport";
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
            {isMint
              ? `${agentName} asks for a passport`
              : isPay
                ? `${agentName} wants to make a payment`
                : `${agentName} wants your OK`}
          </span>
        </span>
        {waiting && (
          <span className="flex items-center gap-2 rounded-full bg-ask-soft px-3 py-1.5 text-[13px] font-semibold text-ask-ink">
            <span className="h-[7px] w-[7px] rounded-full bg-ask" />
            {agentName} is paused
            {msLeft !== null && msLeft > 0 ? ` · ${Math.floor(msLeft / 60000)}:${String(Math.floor((msLeft % 60000) / 1000)).padStart(2, "0")} left` : ""}
          </span>
        )}
      </div>

      {request ? (
        <>
          <p className="mt-7 text-[20px] font-semibold leading-[1.3] tracking-[-0.015em] md:text-[24px]">“{request.task}”</p>
          <p className="mt-2 text-[15px] text-muted">
            A passport for this task only, valid for {Math.round(request.ttl_seconds / 60)} min. It gets nothing else.
          </p>

          <div className="mt-7 flex flex-col gap-3">
            <span className="text-[12px] font-semibold uppercase tracking-[0.08em] text-muted">Visas on this passport</span>
            <ul className="flex flex-col divide-y divide-line rounded-[12px] border border-line">
              {visasOf(request.scope).map((v) => (
                <li key={v.service} className="flex items-baseline gap-4 px-4 py-3">
                  <span className="w-24 shrink-0 text-[14px] font-semibold">{v.service}</span>
                  <span className="text-[14px] leading-5">{v.rights}</span>
                </li>
              ))}
              <li className="flex items-baseline gap-4 px-4 py-3">
                <span className="w-24 shrink-0 text-[14px] font-semibold text-muted">Only on</span>
                <span className="break-words font-mono text-[13px] leading-5">{request.scope.allowed_resources.join(", ")}</span>
              </li>
            </ul>
          </div>

          <div className="mt-7 flex flex-col gap-2 rounded-[12px] bg-surface px-5 py-[18px]">
            <span className="text-[12px] font-semibold uppercase tracking-[0.08em] text-muted">Border control&apos;s read</span>
            <span className="text-[14px] leading-5">
              Smallest set of permissions that covers the task. {request.reasoning}
            </span>
          </div>
        </>
      ) : (
        <>
      <div className="mt-7 flex flex-col gap-1.5">
        <span className="text-[48px] font-semibold leading-none tracking-[-0.04em] md:text-[72px]">
          {(isPay || isMint) && amount ? amount : verb(trace.action)}
        </span>
        <span className="text-[16px] text-muted">
          {isMint ? (
            <>
              spending cap on new passport for <span className="font-semibold text-ink">{agentName}</span>
            </>
          ) : (
            <>
              {isPay ? "to " : "on "}
              <span className="font-semibold text-ink">{trace.resource ?? "—"}</span>
              {trace.action ? <span className="font-mono text-[13px]"> · {trace.action}</span> : null}
            </>
          )}
        </span>
      </div>

      {trace.semantic?.explanation && (
        <div className="mt-7 flex flex-col gap-2 rounded-[12px] bg-surface px-5 py-[18px]">
          <span className="text-[12px] font-semibold uppercase tracking-[0.08em] text-muted">Border control&apos;s read</span>
          <span className="text-[16px] leading-6">{trace.semantic.explanation}</span>
        </div>
      )}

      <div className="mt-7 grid grid-cols-1 gap-8 sm:grid-cols-2">
        {cap !== undefined && !isMint && (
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
                  {alreadySpent > 0 ? ` (${money(alreadySpent)} already spent)` : " if you approve"}
                </>
              ) : (
                <>Limit {money(cap)}</>
              )}
            </span>
          </div>
        )}
        <div className="flex flex-col gap-2.5">
          <span className="text-[12px] font-semibold uppercase tracking-[0.08em] text-muted">Why you&apos;re being asked</span>
          {(reasons.length ? reasons : ["This request needs a person to approve it"]).map((r) => (
            <span key={r} className="flex items-start gap-2 text-[14px] leading-5">
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ask" />
              {r}
            </span>
          ))}
          {rules.length > 0 && (
            <span className="text-[13px] text-muted">
              Endorsements: {rules.map((r) => `“${r}”`).join(", ")}
            </span>
          )}
        </div>
      </div>

        </>
      )}

      {passport && (
        <div className="mt-7 flex flex-wrap items-center gap-2.5 text-[14px] text-muted">
          <span>On task</span>
          <span className="font-medium text-ink">{passport.mandate_intent}</span>
        </div>
      )}

      {trace.actor_id && !waiting && (
        <div className="mt-5 text-[13px] text-muted">
          Recorded under <span className="font-mono font-medium text-ink">{trace.actor_id}</span>
          {trace.auth_method ? ` (${trace.auth_method})` : ""}
        </div>
      )}

      {waiting && (
        <div className="mt-8 flex flex-wrap items-center gap-3 border-t border-line pt-6 lg:mt-auto">
          {!signedIn ? (
            <a
              href="/login"
              className="flex h-[46px] items-center gap-2 rounded-[10px] bg-ink px-[22px] text-[15px] font-semibold text-on-ink hover:bg-ink-2"
            >
              <LogIn className="h-4 w-4" />
              <span>Sign in to approve or deny</span>
            </a>
          ) : (
            <>
              <button
                type="button"
                disabled={resolving}
                onClick={() => onResolve(trace.trace_id, "APPROVE")}
                className="flex h-[46px] items-center rounded-[10px] bg-ink px-[22px] text-[15px] font-semibold text-on-ink hover:bg-ink-2 disabled:opacity-60"
              >
                {resolving
                  ? "Working…"
                  : isMint
                    ? "Grant passport"
                    : isPay && amount
                      ? `Approve ${amount}`
                      : "Approve"}
              </button>
              <button
                type="button"
                disabled={resolving}
                onClick={() => onResolve(trace.trace_id, "REJECT")}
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
            </>
          )}
        </div>
      )}
    </section>
  );
}
