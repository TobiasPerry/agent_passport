"use client";

import { useState } from "react";
import {
  ArrowRight,
  FileCode2,
  GitBranch,
  Link2,
  Loader2,
  Lock,
  ShieldCheck,
  SlidersHorizontal,
  Wallet,
} from "lucide-react";
import type {
  AgentPassport,
  AgentProfile,
  UpstreamMcpServerSummary,
  VaultSummary,
  VaultUpdateInput,
} from "@agent-passport/contracts";
import { AgentAvatar } from "@/components/AgentAvatar";
import { ConnectedSystems } from "@/components/vault/ConnectedSystems";
import { getAgentMeta } from "@/lib/agentMeta";

// OWNED BY: DEV 3 (see DEV3_MISSION_CONTROL.md)

function formatUsd(cents: number): string {
  return `$${(cents / 100).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatCompactUsd(cents: number): string {
  const dollars = cents / 100;
  return Number.isInteger(dollars)
    ? `$${dollars.toLocaleString("en-US")}`
    : `$${dollars.toFixed(2)}`;
}

function humanActionsList(actions: string[]): string {
  const labels: string[] = [];
  if (actions.includes("github:read_repo") || actions.includes("github:list_repos")) {
    labels.push("Read GitHub");
  }
  if (actions.includes("github:create_issue")) {
    labels.push("Create Issues");
  }
  if (actions.includes("github:delete_repo")) {
    labels.push("Delete Repos");
  }
  if (actions.includes("pagos:pay")) {
    labels.push("Payments");
  }
  return labels.length > 0 ? labels.join(" · ") : "No permissions";
}

// ============================================================================
// DEDICATED VIEW: AGENTS
// ============================================================================

interface AgentsViewProps {
  agents: AgentProfile[];
  passports: AgentPassport[];
  onEditAgentPolicy: (agent: AgentProfile) => void;
  onViewFullPolicyYaml: () => void;
  onOpenConnectModal: () => void;
  onGoToPassports: () => void;
  /** Open the detail / passport view for a single agent. Falls back to onGoToPassports. */
  onOpenAgent?: (agentId: string) => void;
}

export function AgentsView({
  agents,
  passports,
  onEditAgentPolicy,
  onViewFullPolicyYaml,
  onOpenConnectModal,
  onGoToPassports,
  onOpenAgent,
}: AgentsViewProps) {
  const topAgents = agents.filter((a) => !a.is_sub_agent);
  const openAgent = (agentId: string) =>
    onOpenAgent ? onOpenAgent(agentId) : onGoToPassports();

  return (
    <section className="mx-auto w-full max-w-[1040px] space-y-7">
      {/* Page Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-[26px] font-semibold tracking-[-0.03em] text-ink">
            Agents
          </h1>
          <p className="mt-1 text-[14.5px] text-muted">
            Set the most each AI assistant can ever spend, and what it&apos;s allowed to do.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onViewFullPolicyYaml}
            className="inline-flex items-center gap-1.5 rounded-[10px] border border-line bg-canvas px-3 py-2 font-mono text-[12px] text-muted transition-colors hover:bg-surface hover:text-ink"
          >
            <FileCode2 className="h-3.5 w-3.5" />
            <span>policy.yml</span>
          </button>
          <button
            type="button"
            onClick={onOpenConnectModal}
            className="inline-flex items-center gap-1.5 rounded-[10px] bg-ink px-3.5 py-2 text-[13px] font-medium text-on-ink transition-colors hover:bg-ink-2"
          >
            <Link2 className="h-3.5 w-3.5" />
            <span>Connect agent</span>
          </button>
        </div>
      </div>

      {/* Agent Cards */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        {topAgents.map((agent) => {
          const meta = getAgentMeta(agent.agent_id, agent.display_name);
          const scope = agent.ceiling_scope;
          const agentPassports = passports.filter(
            (p) => p.subject_agent_id === agent.agent_id
          );
          const activePass = agentPassports.find((p) => p.status === "ACTIVE");
          const frozenPass = agentPassports.find(
            (p) => p.status === "QUARANTINED" || p.status === "REVOKED"
          );

          return (
            <div
              key={agent.agent_id}
              className="flex flex-col justify-between rounded-[14px] border border-line bg-canvas transition-colors hover:border-line-strong"
            >
              <div>
                {/* Agent Identity (clickable) */}
                <button
                  type="button"
                  onClick={() => openAgent(agent.agent_id)}
                  className="flex w-full items-start justify-between gap-3 rounded-t-[14px] p-5 pb-0 text-left"
                  aria-label={`Open ${meta.name}`}
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <AgentAvatar
                      agentId={agent.agent_id}
                      displayName={agent.display_name}
                      size={44}
                    />
                    <div className="min-w-0">
                      <h2 className="truncate text-[15.5px] font-semibold tracking-[-0.01em] text-ink">
                        {meta.name}
                      </h2>
                      <p className="truncate text-[12.5px] text-muted">{meta.tagline}</p>
                    </div>
                  </div>

                  {activePass ? (
                    <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-line bg-canvas px-2.5 py-0.5 text-[11.5px] font-medium text-ink">
                      <span className="h-1.5 w-1.5 rounded-full bg-ink" />
                      Active
                    </span>
                  ) : frozenPass ? (
                    <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-block-line bg-block-soft px-2.5 py-0.5 text-[11.5px] font-medium text-block">
                      <span className="h-1.5 w-1.5 rounded-full bg-block" />
                      Frozen
                    </span>
                  ) : (
                    <span className="shrink-0 rounded-full bg-surface px-2.5 py-0.5 text-[11.5px] text-muted">
                      Idle
                    </span>
                  )}
                </button>

                {/* Human-Readable Guardrail Summary */}
                <div className="mx-5 mt-5 space-y-3 border-t border-line pt-4 text-[13px]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-muted">Spending limit</span>
                    <span className="font-mono font-medium tabular-nums text-ink">
                      {scope.max_spend_cents === 0
                        ? "No spending"
                        : formatCompactUsd(scope.max_spend_cents)}
                    </span>
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <span className="text-muted">Ask me first</span>
                    <span
                      className={`font-mono tabular-nums ${
                        scope.human_approval_above_cents !== undefined
                          ? "text-ask-ink"
                          : "text-faint"
                      }`}
                    >
                      {scope.human_approval_above_cents !== undefined
                        ? `Over ${formatCompactUsd(scope.human_approval_above_cents)}`
                        : "Not set"}
                    </span>
                  </div>

                  <div>
                    <div className="text-muted">Can do</div>
                    <div className="mt-1 text-ink">
                      {humanActionsList(scope.actions)}
                    </div>
                  </div>

                  <div>
                    <div className="text-muted">Where</div>
                    <div className="mt-1 truncate font-mono text-[12px] text-muted">
                      {scope.allowed_resources.join(", ") || "None"}
                    </div>
                  </div>
                </div>
              </div>

              {/* Actions */}
              <div className="mx-5 mt-5 mb-5 flex items-center gap-2 border-t border-line pt-4">
                <button
                  type="button"
                  onClick={() => onEditAgentPolicy(agent)}
                  className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-[10px] border border-line bg-canvas px-3 py-2 text-[13px] font-medium text-ink transition-colors hover:bg-surface"
                >
                  <SlidersHorizontal className="h-3.5 w-3.5 text-muted" />
                  <span>Edit limits</span>
                </button>
                <button
                  type="button"
                  onClick={() => openAgent(agent.agent_id)}
                  className="inline-flex flex-1 items-center justify-center gap-1 rounded-[10px] px-3 py-2 text-[13px] font-medium text-ink transition-colors hover:bg-surface"
                >
                  <span>View passport</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {/* Reassurance Footer */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-[14px] bg-surface px-5 py-3.5 text-[13px] text-muted">
        <div className="flex items-center gap-2.5">
          <ShieldCheck className="h-4 w-4 shrink-0 text-ink" />
          <span>
            Agents connect with your Vault link only. They never see your GitHub token or card details.
          </span>
        </div>
        <button
          type="button"
          onClick={onOpenConnectModal}
          className="inline-flex items-center gap-1 font-medium text-ink hover:underline"
        >
          <span>Setup guide</span>
          <ArrowRight className="h-3.5 w-3.5" />
        </button>
      </div>
    </section>
  );
}

// ============================================================================
// DEDICATED VIEW: VAULT
// ============================================================================

interface VaultViewProps {
  vault: VaultSummary;
  rootPrincipal: string;
  updatingVault: boolean;
  onUpdateVault: (payload: VaultUpdateInput) => Promise<void>;
  upstreams: UpstreamMcpServerSummary[];
  onUpstreamsChange: (upstreams: UpstreamMcpServerSummary[]) => void;
}

export function VaultView({
  vault,
  rootPrincipal,
  updatingVault,
  onUpdateVault,
  upstreams,
  onUpstreamsChange,
}: VaultViewProps) {
  const [githubTokenInput, setGithubTokenInput] = useState("");
  const [githubRepoInput, setGithubRepoInput] = useState(
    vault.github_default_repo
  );

  const totalBudget = vault.pagos_balance_cents + vault.pagos_spent_cents;
  const spentPercent =
    totalBudget > 0
      ? Math.min(100, Math.round((vault.pagos_spent_cents / totalBudget) * 100))
      : 0;

  const handleSaveGithub = async (e: React.FormEvent) => {
    e.preventDefault();
    const payload: VaultUpdateInput = {};
    if (githubTokenInput.trim()) payload.github_token = githubTokenInput.trim();
    if (
      githubRepoInput.trim() &&
      githubRepoInput.trim() !== vault.github_default_repo
    ) {
      payload.github_default_repo = githubRepoInput.trim();
    }
    if (Object.keys(payload).length === 0) return;
    await onUpdateVault(payload);
    setGithubTokenInput("");
  };

  const inputClass =
    "mt-1.5 h-10 w-full rounded-[10px] border border-line bg-canvas px-3 font-mono text-[12.5px] text-ink placeholder:text-faint transition-colors focus:border-ink focus:outline-none";

  return (
    <section className="mx-auto w-full max-w-[920px] space-y-7">
      {/* Page Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-[26px] font-semibold tracking-[-0.03em] text-ink">
            Vault
          </h1>
          <p className="mt-1 text-[14.5px] text-muted">
            Your real accounts and balance stay locked here. AI agents never see them.
          </p>
        </div>

        <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-canvas px-3 py-1 text-[12.5px] font-medium text-ink">
          <Lock className="h-3.5 w-3.5 text-muted" />
          <span>
            Locked <span className="text-faint">·</span>{" "}
            <span className="capitalize">{rootPrincipal}</span>
          </span>
        </span>
      </div>

      {/* Account Cards */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {/* Wallet / Pagos Card */}
        <div className="flex flex-col justify-between rounded-[14px] border border-line bg-canvas p-6">
          <div>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-[10px] border border-line bg-surface">
                  <Wallet className="h-4 w-4 text-ink" />
                </div>
                <div>
                  <h2 className="text-[15.5px] font-semibold tracking-[-0.01em] text-ink">
                    Pagos Wallet
                  </h2>
                  <p className="text-[12.5px] text-muted">
                    What your agents can spend from
                  </p>
                </div>
              </div>
              <span className="rounded-full bg-surface px-2.5 py-0.5 text-[11.5px] font-medium text-ink">
                Protected
              </span>
            </div>

            <div className="mt-7">
              <div className="text-[12.5px] text-muted">Available balance</div>
              <div className="mt-1 font-mono text-[34px] font-semibold tracking-[-0.03em] tabular-nums text-ink">
                {formatUsd(vault.pagos_balance_cents)}
              </div>
            </div>

            <div className="mt-5">
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-2">
                <div
                  className="h-full rounded-full bg-ink transition-all duration-300"
                  style={{ width: `${spentPercent}%` }}
                />
              </div>
              <div className="mt-2 flex items-center justify-between text-[12.5px] tabular-nums text-muted">
                <span>Spent {formatUsd(vault.pagos_spent_cents)}</span>
                <span>Budget {formatUsd(totalBudget)}</span>
              </div>
            </div>
          </div>

          <p className="mt-6 border-t border-line pt-4 text-[12.5px] leading-[1.5] text-muted">
            Agents can only spend up to the limit stamped on their active passport.
          </p>
        </div>

        {/* GitHub Account Card */}
        <div className="flex flex-col justify-between rounded-[14px] border border-line bg-canvas p-6">
          <div>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-[10px] border border-line bg-surface">
                  <GitBranch className="h-4 w-4 text-ink" />
                </div>
                <div>
                  <h2 className="text-[15.5px] font-semibold tracking-[-0.01em] text-ink">
                    GitHub
                  </h2>
                  <p className="text-[12.5px] text-muted">
                    Repositories &amp; issues
                  </p>
                </div>
              </div>
              <span
                className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11.5px] font-medium ${
                  vault.mock_mode
                    ? "bg-ask-soft text-ask-ink"
                    : vault.github_connected
                      ? "border border-line bg-canvas text-ink"
                      : "bg-surface text-muted"
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    vault.mock_mode
                      ? "bg-ask"
                      : vault.github_connected
                        ? "bg-ink"
                        : "bg-faint"
                  }`}
                />
                {vault.mock_mode
                  ? "Demo mode"
                  : vault.github_connected
                    ? "Connected"
                    : "Not set"}
              </span>
            </div>

            <form onSubmit={handleSaveGithub} className="mt-6 space-y-4">
              <div>
                <label className="block text-[12.5px] font-medium text-ink">
                  Access token{" "}
                  <span className="font-mono font-normal text-faint">
                    ({vault.github_token_masked || "not configured"})
                  </span>
                </label>
                <input
                  type="password"
                  value={githubTokenInput}
                  onChange={(e) => setGithubTokenInput(e.target.value)}
                  placeholder="Paste new GitHub token (ghp_...)"
                  className={inputClass}
                />
              </div>

              <div>
                <label className="block text-[12.5px] font-medium text-ink">
                  Default repository
                </label>
                <input
                  type="text"
                  value={githubRepoInput}
                  onChange={(e) => setGithubRepoInput(e.target.value)}
                  placeholder="owner/repo"
                  className={inputClass}
                />
              </div>

              <button
                type="submit"
                disabled={updatingVault}
                className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-[10px] bg-ink px-4 text-[13px] font-medium text-on-ink transition-colors hover:bg-ink-2 disabled:opacity-50"
              >
                {updatingVault && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>Save GitHub settings</span>
              </button>
            </form>
          </div>
        </div>
      </div>

      <ConnectedSystems upstreams={upstreams} onUpstreamsChange={onUpstreamsChange} />

      {/* Safe Demo Mode Switch */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-[14px] border border-line bg-canvas px-6 py-4">
        <div>
          <div className="text-[14.5px] font-medium text-ink">
            Safe demo mode
          </div>
          <p className="mt-0.5 text-[13px] text-muted">
            Try every passport flow without calling GitHub or spending real money.
          </p>
        </div>

        <button
          type="button"
          role="switch"
          aria-checked={vault.mock_mode}
          aria-label="Safe demo mode"
          disabled={updatingVault}
          onClick={() => onUpdateVault({ mock_mode: !vault.mock_mode })}
          className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors disabled:opacity-50 ${
            vault.mock_mode ? "bg-ask" : "bg-line-strong"
          }`}
        >
          <span
            className={`inline-block h-4.5 w-4.5 rounded-full bg-canvas shadow-[0_1px_2px_rgba(0,0,0,0.15)] transition-transform ${
              vault.mock_mode ? "translate-x-[22px]" : "translate-x-[3px]"
            }`}
          />
        </button>
      </div>
    </section>
  );
}
