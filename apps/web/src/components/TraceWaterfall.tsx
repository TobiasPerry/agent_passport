"use client";

import { useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Cpu,
  ExternalLink,
  Loader2,
  Lock,
  ShieldAlert,
  ShieldCheck,
  Snowflake,
  XCircle,
  Zap,
} from "lucide-react";
import type { TraceEvent } from "@agent-passport/contracts";
import { AgentAvatar } from "@/components/AgentAvatar";
import { getAgentMeta } from "@/lib/agentMeta";

interface AuditStatus {
  intact: boolean;
  checked: number;
  broken?: string;
}

interface TraceWaterfallProps {
  traces: TraceEvent[];
  pendingApprovalTraceIds: string[];
  signedIn?: boolean;
  resolvingTraceId: string | null;
  onResolveApproval: (
    traceId: string,
    decision: "APPROVE" | "REJECT"
  ) => Promise<void>;
}

type ActivityFilter = "all" | "blocked" | "pending";

function formatTime(ts: number): string {
  return new Date(ts).toLocaleTimeString("en-US", {
    hour12: false,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function formatUsd(cents: number): string {
  return `$${(cents / 100).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function friendlyAgentName(id: string): string {
  if (id === "github-worker-b") return "GitHub Helper";
  return getAgentMeta(id).name;
}

function humanHeadline(trace: TraceEvent): string {
  const agent = friendlyAgentName(trace.agent_id);
  const amount =
    trace.amount_cents !== undefined ? formatUsd(trace.amount_cents) : null;

  if (trace.semantic?.injection_detected || trace.event_type === "QUARANTINE") {
    return `Hijack stopped · ${agent}'s passport suspended`;
  }
  if (trace.event_type === "REVOKE") {
    return `${agent}'s passport revoked`;
  }
  if (trace.event_type === "AUTH_DENIED") {
    return trace.agent_id === "authority"
      ? `Blocked: ${trace.actor_id ? "not allowed for this person" : "nobody signed in"}`
      : `Blocked: someone claiming to be ${agent}`;
  }
  if (trace.event_type === "CONFIG_CHANGE") {
    return trace.deterministic.reasons[0] ?? "Settings changed";
  }
  if (trace.event_type === "ROLE_CHANGE") {
    return `Policy updated for ${agent}`;
  }
  if (trace.event_type === "MINT" && trace.status === "PENDING_APPROVAL") {
    return `${agent} asked for a passport that can spend ${amount}`;
  }
  if (trace.event_type === "MINT") {
    return trace.status === "BLOCKED"
      ? `Blocked pass request for ${agent}`
      : `Issued passport for ${agent}`;
  }
  if (trace.event_type === "DELEGATE") {
    return trace.status === "BLOCKED"
      ? `Blocked a sub-passport asking for more`
      : `Issued a narrower sub-passport`;
  }
  if (trace.event_type === "APPROVE" && trace.status === "PENDING_APPROVAL") {
    return `One approval for ${agent}, waiting for another`;
  }
  if (trace.event_type === "APPROVE") {
    return trace.status === "APPROVED"
      ? `You approved ${agent}’s request`
      : trace.status === "PENDING_APPROVAL"
        ? `Partial quorum vote for ${agent}`
        : `You declined ${agent}’s request`;
  }

  if (trace.status === "PENDING_APPROVAL") {
    // Neutral wording: this trace keeps PENDING_APPROVAL even after you decide.
    return amount
      ? `${agent} asked to pay ${amount}`
      : `${agent} asked for your OK`;
  }
  if (trace.status === "BLOCKED") {
    if (trace.action === "pagos:pay" && amount) {
      return `Blocked: ${amount} payment`;
    }
    if (trace.action === "github:delete_repo") {
      return `Blocked: deleting a repository`;
    }
    return `Blocked ${trace.action ?? "action"}`;
  }

  if (trace.action === "github:create_issue") {
    return `${agent} opened a GitHub issue`;
  }
  if (trace.action === "pagos:pay" && amount) {
    return `${agent} paid ${amount}`;
  }
  return `${agent} completed ${trace.action ?? "action"}`;
}

function humanSubtitle(trace: TraceEvent): string {
  if (trace.semantic?.injection_detected) {
    return trace.semantic.explanation;
  }
  if (trace.result_preview) {
    return trace.result_preview;
  }
  if (trace.deterministic.reasons.length > 0) {
    return trace.deterministic.reasons[0];
  }
  return trace.resource ?? trace.passport_id;
}

export function TraceWaterfall({
  traces,
  pendingApprovalTraceIds,
  signedIn = false,
  resolvingTraceId,
  onResolveApproval,
}: TraceWaterfallProps) {
  const [filter, setFilter] = useState<ActivityFilter>("all");
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [auditStatus, setAuditStatus] = useState<AuditStatus | null>(null);
  const [requestTexts, setRequestTexts] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!signedIn) {
      setAuditStatus(null);
      return;
    }
    let cancelled = false;
    fetch("/api/audit", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then(
        (
          data: {
            log?: { intact?: boolean; checked?: number; problems?: string[] };
            events?: Array<{ trace_id: string; request_text?: string }>;
          } | null
        ) => {
          if (cancelled || !data?.log) return;
          setAuditStatus({
            intact: Boolean(data.log.intact),
            checked: data.log.checked ?? data.events?.length ?? traces.length,
            broken: data.log.problems?.[0],
          });
          if (Array.isArray(data.events)) {
            const map: Record<string, string> = {};
            for (const ev of data.events) {
              if (ev.request_text) map[ev.trace_id] = ev.request_text;
            }
            setRequestTexts(map);
          }
        }
      )
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [signedIn, traces.length]);

  const pendingSet = new Set(pendingApprovalTraceIds);
  const pendingCount = traces.filter((t) => pendingSet.has(t.trace_id)).length;
  const blockedCount = traces.filter((t) => t.status === "BLOCKED").length;

  const filtered = traces.filter((t) => {
    if (filter === "blocked") return t.status === "BLOCKED";
    if (filter === "pending") {
      return pendingSet.has(t.trace_id);
    }
    return true;
  });

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  return (
    <section className="mx-auto w-full max-w-[760px] space-y-6">
      {/* Page Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-[26px] font-semibold tracking-[-0.03em] text-ink">
              Travel log
            </h1>
            {auditStatus && (
              <span
                className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-medium ${
                  auditStatus.intact
                    ? "border-line bg-surface text-ink"
                    : "border-block-line bg-block-soft text-block"
                }`}
                title="Tamper-evident hash-chained Ed25519 audit log verified via /api/audit"
              >
                <Lock className="h-3 w-3" />
                {auditStatus.intact
                  ? `Sealed log · ${auditStatus.checked} verified`
                  : "Audit log tampered"}
              </span>
            )}
            {pendingCount > 0 && (
              <span className="rounded-full bg-ask-soft px-2.5 py-0.5 text-[12px] font-medium tabular-nums text-ask-ink">
                {pendingCount} to approve
              </span>
            )}
          </div>
          <p className="mt-1 text-[14px] text-muted">
            Everything your agents did, what was stopped, and why.
          </p>
        </div>

        {/* Filter Segmented Control */}
        <div className="flex items-center gap-0.5 rounded-full border border-line bg-surface p-0.5 text-[12.5px]">
          {(
            [
              { id: "all", label: `All (${traces.length})` },
              { id: "blocked", label: `Blocked (${blockedCount})` },
              ...(pendingCount > 0
                ? [{ id: "pending" as const, label: `Approve (${pendingCount})` }]
                : []),
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id)}
              className={`rounded-full px-3 py-1 tabular-nums transition-colors ${
                filter === tab.id
                  ? "bg-canvas font-medium text-ink shadow-[0_0_0_1px_var(--color-line)]"
                  : "text-muted hover:text-ink"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Activity Feed */}
      {filtered.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-[14px] border border-line bg-surface px-6 py-16 text-center">
          <ShieldCheck className="h-6 w-6 text-faint" />
          <h2 className="mt-3.5 text-[15px] font-semibold tracking-[-0.01em] text-ink">
            {traces.length === 0
              ? "All quiet in your Vault"
              : "No activity in this filter"}
          </h2>
          <p className="mt-1 max-w-sm text-[13.5px] leading-[1.5] text-muted">
            {traces.length === 0
              ? "When your agents request a pass, create issues, or get blocked by a rule, it appears here in plain English."
              : "Switch back to All to inspect every recorded event."}
          </p>
        </div>
      ) : (
        <div className="divide-y divide-line overflow-hidden rounded-[14px] border border-line bg-canvas">
          {filtered.map((trace) => {
            const isInjection = trace.semantic?.injection_detected === true;
            const isZeroLlmBlock =
              trace.deterministic.verdict === "DENY" && !trace.semantic;
            // Only the live pending list counts; decided traces keep their old status.
            const isPending = pendingSet.has(trace.trace_id);
            const isResolving = resolvingTraceId === trace.trace_id;
            const isExpanded = Boolean(expandedIds[trace.trace_id]);
            const isRevoke = trace.event_type === "REVOKE";
            const isBlocked = trace.status === "BLOCKED";

            const rowClass = isInjection
              ? "bg-block-soft"
              : isPending
                ? "bg-ask-soft"
                : "bg-canvas";

            const riskScore = trace.semantic?.risk_score ?? 0;
            const riskBarColor =
              riskScore >= 70
                ? "bg-block"
                : riskScore >= 35
                  ? "bg-ask"
                  : "bg-ink";

            const verdictClass = (verdict: string) =>
              verdict === "ALLOW"
                ? "text-ink"
                : verdict === "ESCALATE"
                  ? "text-ask-ink"
                  : "text-block";

            return (
              <article
                key={trace.trace_id}
                className={`px-4 py-4 transition-colors sm:px-5 ${rowClass}`}
              >
                <div className="flex items-start gap-3.5">
                  <div className="relative mt-0.5 shrink-0">
                    <AgentAvatar agentId={trace.agent_id} size={36} />
                    <span className="absolute -bottom-1 -right-1 flex h-[18px] w-[18px] items-center justify-center rounded-full border-2 border-canvas bg-canvas">
                      {isInjection ? (
                        <AlertTriangle className="h-3.5 w-3.5 text-block" />
                      ) : isRevoke ? (
                        <Snowflake className="h-3.5 w-3.5 text-block" />
                      ) : isPending ? (
                        <ShieldAlert className="h-3.5 w-3.5 text-ask" />
                      ) : isBlocked ? (
                        <XCircle className="h-3.5 w-3.5 text-block" />
                      ) : (
                        <CheckCircle2 className="h-3.5 w-3.5 text-ink" />
                      )}
                    </span>
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline justify-between gap-3">
                      <h3
                        className={`text-[14.5px] font-semibold tracking-[-0.01em] ${
                          isInjection || isBlocked ? "text-block" : "text-ink"
                        }`}
                      >
                        {humanHeadline(trace)}
                      </h3>
                      <span className="shrink-0 font-mono text-[11.5px] tabular-nums text-faint">
                        {formatTime(trace.timestamp)}
                      </span>
                    </div>

                    <p className="mt-0.5 break-words text-[13.5px] leading-[1.5] text-muted">
                      {humanSubtitle(trace)}
                    </p>

                    <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                        {isZeroLlmBlock && (
                          <span className="inline-flex items-center gap-1 text-[12px] tabular-nums text-faint">
                            <Zap className="h-3 w-3" />
                            Stopped by a rule in {trace.deterministic.latency_ms.toFixed(1)}ms · no AI needed
                          </span>
                        )}

                        {isInjection && trace.semantic && (
                          <span className="inline-flex items-center gap-1 rounded-full border border-block-line bg-canvas px-2 py-0.5 text-[11.5px] font-medium tabular-nums text-block">
                            AI Guard · Risk {trace.semantic.risk_score}/100
                          </span>
                        )}

                        {trace.external_url && (
                          <a
                            href={trace.external_url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-[12.5px] font-medium text-ink underline decoration-line-strong underline-offset-[3px] transition-colors hover:decoration-ink"
                          >
                            <span>View on GitHub</span>
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={() => toggleExpand(trace.trace_id)}
                        className="inline-flex items-center gap-1 text-[12px] text-faint transition-colors hover:text-ink"
                      >
                        <span>{isExpanded ? "Hide details" : "Details"}</span>
                        {isExpanded ? (
                          <ChevronUp className="h-3.5 w-3.5" />
                        ) : (
                          <ChevronDown className="h-3.5 w-3.5" />
                        )}
                      </button>
                    </div>

                    {/* Human-in-the-Loop Approval Controls */}
                    {isPending && (
                      <div className="mt-3.5 flex items-center gap-2">
                        <button
                          type="button"
                          disabled={isResolving}
                          onClick={() =>
                            onResolveApproval(trace.trace_id, "APPROVE")
                          }
                          className="inline-flex items-center gap-1.5 rounded-[10px] bg-ink px-4 py-2 text-[13px] font-medium text-on-ink transition-colors hover:bg-ink-2 disabled:opacity-50"
                        >
                          {isResolving && (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          )}
                          <span>Approve</span>
                        </button>
                        <button
                          type="button"
                          disabled={isResolving}
                          onClick={() =>
                            onResolveApproval(trace.trace_id, "REJECT")
                          }
                          className="inline-flex items-center gap-1.5 rounded-[10px] border border-line bg-canvas px-4 py-2 text-[13px] font-medium text-ink transition-colors hover:bg-surface disabled:opacity-50"
                        >
                          {isResolving && (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          )}
                          <span>Decline</span>
                        </button>
                      </div>
                    )}

                    {/* Expandable Technical Proof */}
                    {isExpanded && (
                      <div className="mt-3.5 rounded-[10px] border border-line bg-surface">
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-3.5 py-2 font-mono text-[11px] text-faint">
                          <span className="break-all">
                            {trace.event_type} · {trace.passport_id}
                          </span>
                          <span className="flex flex-wrap items-center gap-2">
                            {trace.actor_id && (
                              <span className="text-ink">
                                actor:{trace.actor_id}
                                {trace.auth_method ? ` (${trace.auth_method})` : ""}
                              </span>
                            )}
                            {trace.proof?.verified && (
                              <span className="rounded bg-canvas px-1.5 py-0.5 text-[10px] text-ink">
                                proof verified ✓
                              </span>
                            )}
                            {trace.ref_trace_id && (
                              <span>ref:{trace.ref_trace_id.slice(0, 12)}</span>
                            )}
                            {trace.resource && (
                              <span className="break-all">{trace.resource}</span>
                            )}
                          </span>
                        </div>
                        {requestTexts[trace.trace_id] && (
                          <div className="border-b border-line bg-canvas/60 px-3.5 py-2">
                            <div className="font-mono text-[10px] uppercase tracking-[0.08em] text-faint">
                              Signed request payload (sealed)
                            </div>
                            <pre className="mt-1 max-h-24 overflow-auto font-mono text-[11px] text-muted">
                              {requestTexts[trace.trace_id]}
                            </pre>
                          </div>
                        )}

                        <div className="px-3.5 py-3">
                          <div className="flex items-center justify-between gap-2 text-[12.5px]">
                            <span className="inline-flex items-center gap-1.5 font-medium text-ink">
                              <ShieldCheck className="h-3.5 w-3.5 text-muted" />
                              Rules check
                              <span className="font-normal text-faint">· Layer 1</span>
                            </span>
                            <span className="font-mono text-[11.5px] tabular-nums text-faint">
                              {trace.deterministic.latency_ms.toFixed(1)}ms ·{" "}
                              <strong
                                className={`font-semibold ${verdictClass(
                                  trace.deterministic.verdict
                                )}`}
                              >
                                {trace.deterministic.verdict}
                              </strong>
                            </span>
                          </div>
                          {trace.deterministic.reasons.length > 0 && (
                            <ul className="mt-1.5 space-y-0.5 text-[12.5px] leading-[1.5] text-muted">
                              {trace.deterministic.reasons.map((r, i) => (
                                <li key={i}>· {r}</li>
                              ))}
                            </ul>
                          )}
                        </div>

                        {trace.semantic && (
                          <div className="border-t border-line px-3.5 py-3">
                            <div className="flex items-center justify-between gap-2 text-[12.5px]">
                              <span className="inline-flex items-center gap-1.5 font-medium text-ink">
                                <Cpu className="h-3.5 w-3.5 text-muted" />
                                AI security review
                                <span className="font-normal text-faint">· Layer 2</span>
                              </span>
                              <span className="font-mono text-[11.5px] tabular-nums text-faint">
                                {Math.round(trace.semantic.latency_ms)}ms ·{" "}
                                <strong
                                  className={`font-semibold ${verdictClass(
                                    trace.semantic.verdict
                                  )}`}
                                >
                                  {trace.semantic.verdict}
                                </strong>
                              </span>
                            </div>
                            <div className="mt-2.5 flex items-center gap-2.5">
                              <span className="text-[11.5px] text-muted">
                                Risk
                              </span>
                              <div className="h-1 flex-1 overflow-hidden rounded-full bg-line">
                                <div
                                  className={`h-full rounded-full ${riskBarColor}`}
                                  style={{
                                    width: `${Math.max(2, Math.min(100, riskScore))}%`,
                                  }}
                                />
                              </div>
                              <span className="font-mono text-[11.5px] tabular-nums text-ink">
                                {riskScore}/100
                              </span>
                            </div>
                            <p className="mt-2 text-[12.5px] leading-[1.5] text-muted">
                              {trace.semantic.explanation}
                            </p>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
