"use client";

import { useEffect, useMemo, useState } from "react";
import {
  ArrowRight,
  CornerDownRight,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import type { AgentPassport, AgentProfile, UpstreamMcpServerSummary } from "@agent-passport/contracts";
import { AgentAvatar } from "@/components/AgentAvatar";
import { ApLogo, EPassportChipIcon } from "@/components/ApLogo";
import { PassportBooklet } from "@/components/PassportBooklet";

// OWNED BY: DEV 3 (see DEV3_MISSION_CONTROL.md)

interface DelegationTreeProps {
  rootPrincipal: string;
  rootPubkey: string;
  agents: AgentProfile[];
  passports: AgentPassport[];
  taintedPassportIds?: string[];
  upstreams?: UpstreamMcpServerSummary[];
  pendingApprovalsCount: number;
  revokingId: string | null;
  onInspect: (passport: AgentPassport) => void;
  onRevoke: (passportId: string, rollback?: boolean) => Promise<void>;
  onQuickIssueMuse: () => Promise<void>;
  onGoToApprovals: () => void;
}

interface TreeNode {
  passport: AgentPassport;
  children: TreeNode[];
}

function buildTree(passports: AgentPassport[]): TreeNode[] {
  const byId = new Map<string, TreeNode>();
  for (const p of passports) {
    byId.set(p.passport_id, { passport: p, children: [] });
  }

  const roots: TreeNode[] = [];
  for (const p of passports) {
    const node = byId.get(p.passport_id)!;
    if (p.parent_passport_id && byId.has(p.parent_passport_id)) {
      byId.get(p.parent_passport_id)!.children.push(node);
    } else {
      roots.push(node);
    }
  }
  return roots;
}

function formatUsd(cents: number): string {
  const dollars = cents / 100;
  return Number.isInteger(dollars)
    ? `$${dollars.toLocaleString("en-US")}`
    : `$${dollars.toFixed(2)}`;
}

export function DelegationTree({
  rootPrincipal,
  rootPubkey,
  agents,
  passports,
  taintedPassportIds = [],
  upstreams = [],
  pendingApprovalsCount,
  revokingId,
  onInspect,
  onRevoke,
  onQuickIssueMuse,
  onGoToApprovals,
}: DelegationTreeProps) {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const interval = setInterval(() => setNow(Date.now()), 5000);
    return () => clearInterval(interval);
  }, []);

  const agentNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const a of agents) {
      map.set(a.agent_id, a.display_name);
    }
    return map;
  }, [agents]);

  const roots = useMemo(() => buildTree(passports), [passports]);
  const activeCount = passports.filter((p) => p.status === "ACTIVE").length;
  const frozenCount = passports.filter(
    (p) => p.status === "QUARANTINED" || p.status === "REVOKED"
  ).length;

  const renderBranch = (
    node: TreeNode,
    depth: number,
    parent?: AgentPassport
  ) => {
    const p = node.passport;
    const holderName =
      agentNameMap.get(p.subject_agent_id) ?? p.subject_agent_id;
    const parentHolder = parent
      ? (agentNameMap.get(parent.subject_agent_id) ?? parent.subject_agent_id)
          .split("—")[0]
          .split("·")[0]
          .trim()
      : `${rootPrincipal} (Vault)`;

    return (
      <div
        key={p.passport_id}
        className={depth > 0 ? "mt-5 pl-4 md:pl-8" : "mt-0"}
      >
        {parent && (
          <div className="mb-3 flex flex-wrap items-center gap-2 text-[13px] text-muted">
            <CornerDownRight className="h-4 w-4 text-faint" />
            <AgentAvatar
              agentId={parent.subject_agent_id}
              displayName={parentHolder}
              size={20}
            />
            <span>
              Helper pass issued by{" "}
              <strong className="font-medium text-ink">{parentHolder}</strong>
            </span>
            <span className="text-faint">·</span>
            <span className="font-mono text-[12px] tabular-nums text-muted">
              Limit narrowed {formatUsd(parent.scope.max_spend_cents)} →{" "}
              <span className="text-ink">{formatUsd(p.scope.max_spend_cents)}</span>
            </span>
          </div>
        )}

        <PassportBooklet
          passport={p}
          holderName={holderName}
          issuerName={parent ? parentHolder : `${rootPrincipal} (Vault)`}
          rootPrincipal={rootPrincipal}
          isSubPass={depth > 0}
          isTainted={taintedPassportIds.includes(p.passport_id)}
          now={now}
          revoking={revokingId === p.passport_id}
          upstreams={upstreams}
          onInspect={onInspect}
          onRevoke={onRevoke}
        />

        {node.children.length > 0 && (
          <div className="ml-2 border-l border-line-strong">
            {node.children.map((child) => renderBranch(child, depth + 1, p))}
          </div>
        )}
      </div>
    );
  };

  return (
    <section className="mx-auto w-full max-w-[820px] space-y-6">
      {/* Page Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-[26px] font-semibold tracking-[-0.03em] text-ink">
              Passports
            </h1>
            {activeCount > 0 && (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-2.5 py-0.5 text-[12px] font-medium tabular-nums text-ink">
                <span className="h-1.5 w-1.5 rounded-full bg-ink" />
                {activeCount} active
              </span>
            )}
            {frozenCount > 0 && (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-block-line bg-block-soft px-2.5 py-0.5 text-[12px] font-medium tabular-nums text-block">
                <span className="h-1.5 w-1.5 rounded-full bg-block" />
                {frozenCount} frozen
              </span>
            )}
          </div>
          <p className="mt-1.5 max-w-[560px] text-[14.5px] leading-[1.5] text-muted">
            Temporary passes your AI assistants carry. Freeze any pass to cut
            off it and its helpers right away.
          </p>
        </div>

        <div
          className="hidden items-center gap-1.5 rounded-full border border-line bg-canvas px-3 py-1 text-[12px] text-muted sm:inline-flex"
          title={`Root Authority Key: ${rootPubkey}`}
        >
          <ShieldCheck className="h-3.5 w-3.5 text-ink" />
          <span>Signed by {rootPrincipal}&rsquo;s Vault</span>
        </div>
      </div>

      {/* Pending Approval Alert Banner */}
      {pendingApprovalsCount > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-[14px] border border-ask/30 bg-ask-soft px-4 py-3">
          <div className="flex items-center gap-2.5 text-[14px] text-ask-ink">
            <ShieldAlert className="h-4 w-4 shrink-0 text-ask" />
            <span>
              {pendingApprovalsCount}{" "}
              {pendingApprovalsCount === 1 ? "request is" : "requests are"}{" "}
              waiting for your approval.
            </span>
          </div>
          <button
            type="button"
            onClick={onGoToApprovals}
            className="inline-flex items-center gap-1.5 rounded-[9px] bg-ink px-3.5 py-1.5 text-[13px] font-medium text-on-ink transition-colors hover:bg-ink-2"
          >
            <span>Review in Approvals</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Main Passport Gallery */}
      {roots.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-[14px] border border-line bg-surface px-6 py-14 text-center">
          <div className="relative h-[276px] w-[198px]">
            <div className="passport-page-stack absolute bottom-2 right-[-6px] top-2 z-0 w-[7px] rounded-r-[4px] shadow-[0_6px_14px_rgba(11,11,12,0.2)]" />
            <div className="relative z-10 flex h-full w-full flex-col justify-between overflow-hidden rounded-l-[5px] rounded-r-[13px] border border-[#3a3a40] bg-[#08080a] pb-4 pl-6 pr-4 pt-5 shadow-[inset_0_1px_0_rgba(255,255,255,0.12),inset_0_-1px_0_rgba(0,0,0,0.6),0_1px_2px_rgba(11,11,12,0.18),0_22px_44px_-16px_rgba(11,11,12,0.5)]">
              <div className="passport-cover-grain pointer-events-none absolute inset-0 opacity-20" />
              <div className="passport-sheen-gold pointer-events-none absolute -inset-5 opacity-80" />
              <div className="passport-spine pointer-events-none absolute inset-y-0 left-0 w-3.5 border-r border-white/5" />

              <div className="relative z-10 text-center">
                <div className="font-mono text-[7.5px] tracking-[0.22em] text-[#e4e4e7]/75">
                  AGENT PASSPORT
                </div>
                <div className="foil-silver mt-0.5 text-[12px] font-semibold tracking-[0.2em]">
                  PASSPORT
                </div>
              </div>

              <div className="relative z-10 flex flex-col items-center">
                <ApLogo className="h-20 w-20" tone="mono" withSeal />
              </div>

              <div className="relative z-10 flex flex-col items-center gap-1.5">
                <EPassportChipIcon className="h-3.5 w-6" color="#E4E4E7" />
                <div className="font-mono text-[8.5px] tracking-[0.14em] text-[#c9c9ce]/65">
                  {rootPrincipal.toUpperCase()} VAULT
                </div>
              </div>
            </div>
          </div>

          <h2 className="mt-8 text-[18px] font-semibold tracking-[-0.02em] text-ink">
            No active passports right now
          </h2>
          <p className="mt-1.5 max-w-md text-[14px] leading-[1.55] text-muted">
            Your passwords and payment keys are locked safely in your Vault.
            Give Muse a limited pass to see how your agents work safely.
          </p>

          <button
            type="button"
            onClick={onQuickIssueMuse}
            className="mt-6 inline-flex items-center gap-2 rounded-[10px] bg-ink px-4 py-2 text-[14px] font-medium text-on-ink transition-colors hover:bg-ink-2"
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span>Issue Muse&rsquo;s Pass</span>
          </button>
        </div>
      ) : (
        <div className="space-y-8">
          {roots.map((rootNode) => renderBranch(rootNode, 0))}
        </div>
      )}
    </section>
  );
}
