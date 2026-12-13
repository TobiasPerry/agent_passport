"use client";

import { useEffect, useState } from "react";
import {
  ArrowRight,
  FileCode2,
  GitBranch,
  Globe,
  Link2,
  Loader2,
  Lock,
  Plus,
  RefreshCw,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  Wallet,
} from "lucide-react";
import type {
  AgentPassport,
  AgentProfile,
  ConnectedCimdClient,
  UpstreamMcpServerSummary,
  VaultSummary,
  VaultUpdateInput,
} from "@agent-passport/contracts";
import { AgentAvatar } from "@/components/AgentAvatar";
import { getAgentMeta } from "@/lib/agentMeta";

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
  if (actions.some((a) => a === "github:read_repo" || a === "github:read_file" || a === "github:list_repos")) {
    labels.push("GitHub Read");
  }
  if (actions.some((a) => a === "github:create_issue" || a === "github:open_pr" || a === "github:comment_issue")) {
    labels.push("Issues & PRs");
  }
  if (actions.some((a) => a.startsWith("slack:"))) labels.push("Slack");
  if (actions.some((a) => a.startsWith("linear:"))) labels.push("Linear");
  if (actions.some((a) => a.startsWith("vercel:"))) labels.push("Vercel");
  if (actions.some((a) => a.startsWith("mcp:"))) labels.push("MCP Upstreams");
  if (actions.includes("pagos:pay")) labels.push("Payments");
  return labels.length > 0 ? labels.join(" · ") : "No permissions";
}

// ============================================================================
// DEDICATED VIEW: AGENTS
// ============================================================================

interface AgentsViewProps {
  agents: AgentProfile[];
  passports: AgentPassport[];
  connectedCimdClients?: ConnectedCimdClient[];
  onEditAgentPolicy: (agent: AgentProfile) => void;
  onViewFullPolicyYaml: () => void;
  onOpenConnectModal: () => void;
  onGoToPassports: () => void;
  onOpenAgent?: (agentId: string) => void;
}

export function AgentsView({
  agents,
  passports,
  connectedCimdClients = [],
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
            Set spending caps, allowed tools, live guardrails, and signed house rules for each agent.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onViewFullPolicyYaml}
            className="inline-flex items-center gap-1.5 rounded-[10px] border border-line bg-canvas px-3 py-2 font-mono text-[12px] text-muted transition-colors hover:bg-surface hover:text-ink"
          >
            <FileCode2 className="h-3.5 w-3.5" />
            <span>.passport</span>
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
          const guardrails = (agent.role_ids ?? []).filter((r) => r.startsWith("guard_"));
          const rulesCount = agent.house_rules?.length ?? 0;

          return (
            <div
              key={agent.agent_id}
              className="flex flex-col justify-between rounded-[14px] border border-line bg-canvas transition-colors hover:border-line-strong"
            >
              <div>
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

                {/* Guardrail Summary */}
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

                  {(guardrails.length > 0 || rulesCount > 0 || agent.cimd_client_id) && (
                    <div className="flex flex-wrap gap-1.5 pt-0.5">
                      {agent.cimd_client_id && (
                        <span className="rounded-full border border-line bg-surface px-2 py-0.5 font-mono text-[11px] text-ink">
                          MCP CIMD
                        </span>
                      )}
                      {rulesCount > 0 && (
                        <span className="rounded-full border border-line bg-surface px-2 py-0.5 text-[11px] font-medium text-ink">
                          {rulesCount} house {rulesCount === 1 ? "rule" : "rules"}
                        </span>
                      )}
                      {guardrails.map((g) => (
                        <span
                          key={g}
                          className="rounded-full bg-ask-soft px-2 py-0.5 font-mono text-[10.5px] text-ask-ink"
                        >
                          {g.replace(/^guard_/, "")}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </div>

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

      {/* Connected MCP OAuth 2.1 + CIMD Clients */}
      {connectedCimdClients.length > 0 && (
        <div className="rounded-[14px] border border-line bg-canvas p-5">
          <div className="text-[14px] font-semibold text-ink">
            Connected MCP OAuth 2.1 + CIMD Clients ({connectedCimdClients.length})
          </div>
          <div className="mt-3 divide-y divide-line">
            {connectedCimdClients.map((c) => (
              <div key={c.client_id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-[13px]">
                <div className="min-w-0">
                  <div className="font-medium text-ink">{c.client_name}</div>
                  <div className="truncate font-mono text-[11.5px] text-muted">{c.client_id}</div>
                </div>
                <div className="flex items-center gap-2 font-mono text-[11.5px]">
                  <span className="rounded-full bg-surface px-2.5 py-0.5 text-ink">{c.role_id}</span>
                  <span className="rounded-full border border-line px-2.5 py-0.5 text-muted">{c.auth_method}</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Reassurance Footer */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-[14px] bg-surface px-5 py-3.5 text-[13px] text-muted">
        <div className="flex items-center gap-2.5">
          <ShieldCheck className="h-4 w-4 shrink-0 text-ink" />
          <span>
            Agents connect via MCP OAuth 2.1 + CIMD or Ed25519 SDK. Raw tokens never leave your Vault.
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
// DEDICATED VIEW: VAULT (Keys + Services + Universal Downstream MCP Proxy)
// ============================================================================

interface VaultViewProps {
  vault: VaultSummary;
  upstreams?: UpstreamMcpServerSummary[];
  rootPrincipal: string;
  updatingVault: boolean;
  onUpdateVault: (payload: VaultUpdateInput) => Promise<void>;
  onRefreshState: () => Promise<void>;
}

export function VaultView({
  vault,
  upstreams = [],
  rootPrincipal,
  updatingVault,
  onUpdateVault,
  onRefreshState,
}: VaultViewProps) {
  const [githubTokenInput, setGithubTokenInput] = useState("");
  const [githubRepoInput, setGithubRepoInput] = useState(vault.github_default_repo);
  const [repoDirty, setRepoDirty] = useState(false);

  // Additional first-party service tokens (Slack / Linear / Vercel)
  const [slackToken, setSlackToken] = useState("");
  const [linearToken, setLinearToken] = useState("");
  const [vercelToken, setVercelToken] = useState("");

  // Downstream MCP Proxy registration form
  const [upstreamId, setUpstreamId] = useState("");
  const [upstreamName, setUpstreamName] = useState("");
  const [upstreamUrl, setUpstreamUrl] = useState("");
  const [upstreamAuth, setUpstreamAuth] = useState("");
  const [upstreamBusy, setUpstreamBusy] = useState(false);
  const [upstreamMsg, setUpstreamMsg] = useState<string | null>(null);

  // Keep githubRepoInput synced with live state unless user is typing
  useEffect(() => {
    if (!repoDirty) {
      setGithubRepoInput(vault.github_default_repo);
    }
  }, [vault.github_default_repo, repoDirty]);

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
    setRepoDirty(false);
  };

  const handleSaveServiceTokens = async (e: React.FormEvent) => {
    e.preventDefault();
    const tokens: Record<string, string> = {};
    if (slackToken.trim()) tokens.slack = slackToken.trim();
    if (linearToken.trim()) tokens.linear = linearToken.trim();
    if (vercelToken.trim()) tokens.vercel = vercelToken.trim();
    if (Object.keys(tokens).length === 0) return;
    await onUpdateVault({ service_tokens: tokens });
    setSlackToken("");
    setLinearToken("");
    setVercelToken("");
  };

  const handleRegisterUpstream = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!upstreamId.trim() || !upstreamName.trim() || !upstreamUrl.trim()) return;
    setUpstreamBusy(true);
    setUpstreamMsg(null);
    try {
      const res = await fetch("/api/vault/upstreams", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          upstream_id: upstreamId.trim().toLowerCase(),
          display_name: upstreamName.trim(),
          url: upstreamUrl.trim(),
          ...(upstreamAuth.trim() ? { auth_header: upstreamAuth.trim() } : {}),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      setUpstreamId("");
      setUpstreamName("");
      setUpstreamUrl("");
      setUpstreamAuth("");
      setUpstreamMsg(
        data.discovery_error
          ? `Registered (tool discovery warning: ${data.discovery_error})`
          : `Registered '${data.upstream?.display_name}' (${data.upstream?.discovered_tools?.length ?? 0} tools discovered)`
      );
      await onRefreshState();
    } catch (err) {
      setUpstreamMsg(err instanceof Error ? err.message : "Failed to register upstream");
    } finally {
      setUpstreamBusy(false);
    }
  };

  const handleSyncUpstream = async (id: string) => {
    setUpstreamBusy(true);
    try {
      await fetch(`/api/vault/upstreams/${encodeURIComponent(id)}`, { method: "POST" });
      await onRefreshState();
    } finally {
      setUpstreamBusy(false);
    }
  };

  const handleDeleteUpstream = async (id: string) => {
    setUpstreamBusy(true);
    try {
      await fetch(`/api/vault/upstreams/${encodeURIComponent(id)}`, { method: "DELETE" });
      await onRefreshState();
    } finally {
      setUpstreamBusy(false);
    }
  };

  const inputClass =
    "mt-1.5 h-10 w-full rounded-[10px] border border-line bg-canvas px-3 font-mono text-[12.5px] text-ink placeholder:text-faint transition-colors focus:border-ink focus:outline-none";

  const services = vault.connected_services ?? {};

  return (
    <section className="mx-auto w-full max-w-[960px] space-y-7">
      {/* Page Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-[26px] font-semibold tracking-[-0.03em] text-ink">
            Vault
          </h1>
          <p className="mt-1 text-[14.5px] text-muted">
            Your real API tokens, spend wallet, and downstream MCP servers stay locked server-side. Agents never see them.
          </p>
        </div>

        <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-canvas px-3 py-1 text-[12.5px] font-medium text-ink">
          <Lock className="h-3.5 w-3.5 text-muted" />
          <span>
            Server-Only <span className="text-faint">·</span>{" "}
            <span className="capitalize">{rootPrincipal}</span>
          </span>
        </span>
      </div>

      {/* Primary Cards: Pagos Wallet + GitHub */}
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
            Cumulative subtree spend caps and kill-switch refunds are enforced deterministically.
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
                    Repos, issues &amp; pull requests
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
                  onChange={(e) => {
                    setRepoDirty(true);
                    setGithubRepoInput(e.target.value);
                  }}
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

      {/* Connected First-Party Services (Slack, Linear, Vercel) */}
      <div className="rounded-[14px] border border-line bg-canvas p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-[15.5px] font-semibold text-ink">
              Additional First-Party Services
            </h2>
            <p className="mt-0.5 text-[12.5px] text-muted">
              Optional tokens for Slack, Linear, and Vercel actions (simulated when empty or in demo mode).
            </p>
          </div>
          <div className="flex items-center gap-1.5 text-[11.5px]">
            {(["slack", "linear", "vercel"] as const).map((svc) => (
              <span
                key={svc}
                className={`rounded-full px-2.5 py-0.5 font-medium capitalize ${
                  services[svc]
                    ? "border border-line bg-canvas text-ink"
                    : "bg-surface text-muted"
                }`}
              >
                {svc}: {services[svc] ? "Live" : "Mock"}
              </span>
            ))}
          </div>
        </div>

        <form onSubmit={handleSaveServiceTokens} className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-4">
          <input
            type="password"
            value={slackToken}
            onChange={(e) => setSlackToken(e.target.value)}
            placeholder="Slack Bot Token (xoxb-...)"
            className="h-9 rounded-[9px] border border-line bg-canvas px-3 font-mono text-[12px] text-ink focus:border-ink focus:outline-none"
          />
          <input
            type="password"
            value={linearToken}
            onChange={(e) => setLinearToken(e.target.value)}
            placeholder="Linear API Key (lin_api_...)"
            className="h-9 rounded-[9px] border border-line bg-canvas px-3 font-mono text-[12px] text-ink focus:border-ink focus:outline-none"
          />
          <input
            type="password"
            value={vercelToken}
            onChange={(e) => setVercelToken(e.target.value)}
            placeholder="Vercel Token"
            className="h-9 rounded-[9px] border border-line bg-canvas px-3 font-mono text-[12px] text-ink focus:border-ink focus:outline-none"
          />
          <button
            type="submit"
            disabled={updatingVault}
            className="h-9 rounded-[9px] border border-line bg-canvas px-3 text-[12.5px] font-medium text-ink hover:bg-surface disabled:opacity-50"
          >
            Save Service Keys
          </button>
        </form>
      </div>

      {/* Universal Downstream MCP Vault Proxy */}
      <div className="rounded-[14px] border border-line bg-canvas p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-[10px] border border-line bg-surface">
              <Globe className="h-4 w-4 text-ink" />
            </div>
            <div>
              <h2 className="text-[15.5px] font-semibold text-ink">
                Downstream MCP Vault Proxy
              </h2>
              <p className="text-[12.5px] text-muted">
                Wrap any remote Streamable HTTP MCP server with SSRF checks, server-only auth headers, DLP redaction, and Jev review.
              </p>
            </div>
          </div>
          <span className="rounded-full bg-surface px-2.5 py-0.5 font-mono text-[11.5px] text-muted">
            {upstreams.length} connected
          </span>
        </div>

        {upstreams.length > 0 && (
          <div className="mt-4 divide-y divide-line rounded-[12px] border border-line">
            {upstreams.map((u) => (
              <div key={u.upstream_id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-[13px]">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-ink">{u.display_name}</span>
                    <span className="font-mono text-[11.5px] text-muted">mcp:{u.upstream_id}:*</span>
                  </div>
                  <div className="mt-0.5 truncate font-mono text-[11.5px] text-faint">
                    {u.url} · {u.discovered_tools.length} tools · auth {u.auth_header_masked}
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={upstreamBusy}
                    onClick={() => void handleSyncUpstream(u.upstream_id)}
                    className="inline-flex items-center gap-1 rounded-[8px] border border-line px-2.5 py-1 text-[12px] text-ink hover:bg-surface"
                  >
                    <RefreshCw className="h-3 w-3" />
                    <span>Sync</span>
                  </button>
                  <button
                    type="button"
                    disabled={upstreamBusy}
                    onClick={() => void handleDeleteUpstream(u.upstream_id)}
                    className="inline-flex items-center gap-1 rounded-[8px] border border-block-line px-2.5 py-1 text-[12px] text-block hover:bg-block-soft"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        <form onSubmit={handleRegisterUpstream} className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
          <input
            type="text"
            required
            value={upstreamId}
            onChange={(e) => setUpstreamId(e.target.value)}
            placeholder="ID (e.g. notion)"
            className="h-9 rounded-[9px] border border-line bg-canvas px-3 font-mono text-[12px] text-ink focus:border-ink focus:outline-none"
          />
          <input
            type="text"
            required
            value={upstreamName}
            onChange={(e) => setUpstreamName(e.target.value)}
            placeholder="Display Name (e.g. Notion MCP)"
            className="h-9 rounded-[9px] border border-line bg-canvas px-3 text-[12.5px] text-ink focus:border-ink focus:outline-none"
          />
          <input
            type="url"
            required
            value={upstreamUrl}
            onChange={(e) => setUpstreamUrl(e.target.value)}
            placeholder="https://mcp.example.com/mcp"
            className="h-9 rounded-[9px] border border-line bg-canvas px-3 font-mono text-[12px] text-ink focus:border-ink focus:outline-none"
          />
          <input
            type="password"
            value={upstreamAuth}
            onChange={(e) => setUpstreamAuth(e.target.value)}
            placeholder="Auth header (Bearer ...)"
            className="h-9 rounded-[9px] border border-line bg-canvas px-3 font-mono text-[12px] text-ink focus:border-ink focus:outline-none"
          />
          <div className="flex items-center gap-3 sm:col-span-2 lg:col-span-4">
            <button
              type="submit"
              disabled={upstreamBusy}
              className="inline-flex h-9 items-center gap-1.5 rounded-[9px] bg-ink px-3.5 text-[12.5px] font-medium text-on-ink hover:bg-ink-2 disabled:opacity-50"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>{upstreamBusy ? "Connecting…" : "Add Downstream MCP"}</span>
            </button>
            {upstreamMsg && <span className="text-[12.5px] text-muted">{upstreamMsg}</span>}
          </div>
        </form>
      </div>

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
