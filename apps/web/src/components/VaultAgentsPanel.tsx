"use client";

import { useEffect, useState } from "react";
import {
  ArrowRight,
  FileCode2,
  GitBranch,
  Hash,
  Link2,
  ListChecks,
  Loader2,
  Lock,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  Triangle,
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
import { ConnectedSystems } from "@/components/vault/ConnectedSystems";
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
  /** Body of the Roles tab (role management), supplied by the page. */
  rolesTab?: React.ReactNode;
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
  rolesTab,
  onEditAgentPolicy,
  onViewFullPolicyYaml,
  onOpenConnectModal,
  onGoToPassports,
  onOpenAgent,
}: AgentsViewProps) {
  const topAgents = agents.filter((a) => !a.is_sub_agent);
  const openAgent = (agentId: string) =>
    onOpenAgent ? onOpenAgent(agentId) : onGoToPassports();
  const [tab, setTab] = useState<"agents" | "roles">("agents");

  return (
    <section className="mx-auto w-full max-w-[1040px] space-y-7">
      {/* Page Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-[26px] font-semibold tracking-[-0.03em] text-ink">
            Agents
          </h1>
          <p className="mt-1 text-[14.5px] text-muted">
            Set spending caps, allowed tools, live guardrails, and endorsements for each agent.
            Roles are the starting limits you can reuse across agents.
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

      {rolesTab && (
        <div className="flex gap-6 border-b border-line text-[14px] font-semibold" role="tablist">
          {(
            [
              ["agents", `Agents · ${topAgents.length}`],
              ["roles", "Roles"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              onClick={() => setTab(id)}
              className={`-mb-px border-b-2 pb-3 ${
                tab === id ? "border-ink text-ink" : "border-transparent text-muted hover:text-ink"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      )}

      {tab === "roles" && rolesTab}

      {tab === "agents" && (
      <>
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

                  {agent.status === "SUSPENDED" || agent.status === "REVOKED" ? (
                    <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-block-line bg-block-soft px-2.5 py-0.5 text-[11.5px] font-medium text-block">
                      <span className="h-1.5 w-1.5 rounded-full bg-block" />
                      {agent.status === "SUSPENDED" ? "Suspended" : "Revoked"}
                    </span>
                  ) : activePass ? (
                    <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-line bg-canvas px-2.5 py-0.5 text-[11.5px] font-medium text-ink">
                      <span className="h-1.5 w-1.5 rounded-full bg-ink" />
                      Active
                    </span>
                  ) : frozenPass ? (
                    <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-block-line bg-block-soft px-2.5 py-0.5 text-[11.5px] font-medium text-block">
                      <span className="h-1.5 w-1.5 rounded-full bg-block" />
                      Revoked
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
      </>
      )}
    </section>
  );
}

// ============================================================================
// DEDICATED VIEW: VAULT (Keys + Services + Universal Downstream MCP Proxy)
// ============================================================================

type VaultServiceId = "github" | "slack" | "linear" | "vercel";

interface VaultServiceDef {
  id: VaultServiceId;
  name: string;
  icon: typeof GitBranch;
  /** Plain-language summary of the visas this key can back (see packages/core/src/catalog.ts). */
  visas: string;
  placeholder: string;
}

const VAULT_SERVICES: VaultServiceDef[] = [
  {
    id: "github",
    name: "GitHub",
    icon: GitBranch,
    visas: "Read code and files, list repos and issues, open issues, comment, open pull requests",
    placeholder: "Paste a GitHub token (ghp_…)",
  },
  {
    id: "slack",
    name: "Slack",
    icon: Hash,
    visas: "Read channels, post messages",
    placeholder: "Paste a Slack bot token (xoxb-…)",
  },
  {
    id: "linear",
    name: "Linear",
    icon: ListChecks,
    visas: "List tickets, create tickets, comment on tickets",
    placeholder: "Paste a Linear API key (lin_api_…)",
  },
  {
    id: "vercel",
    name: "Vercel",
    icon: Triangle,
    visas: "List deploys, redeploy",
    placeholder: "Paste a Vercel token",
  },
];

interface VaultViewProps {
  vault: VaultSummary;
  upstreams?: UpstreamMcpServerSummary[];
  rootPrincipal: string;
  updatingVault: boolean;
  onUpdateVault: (payload: VaultUpdateInput) => Promise<void>;
  onRefreshState?: () => Promise<void>;
  onUpstreamsChange?: (upstreams: UpstreamMcpServerSummary[]) => void;
}

export function VaultView({
  vault,
  upstreams = [],
  rootPrincipal,
  updatingVault,
  onUpdateVault,
  onRefreshState,
  onUpstreamsChange,
}: VaultViewProps) {
  // Which key row has its inline form open. Only one at a time.
  const [editing, setEditing] = useState<VaultServiceId | null>(null);
  const [confirmRemove, setConfirmRemove] = useState<VaultServiceId | null>(null);
  const [tokenInput, setTokenInput] = useState("");
  const [githubRepoInput, setGithubRepoInput] = useState(vault.github_default_repo);
  const [repoDirty, setRepoDirty] = useState(false);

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

  const services = vault.connected_services ?? {};
  const isConnected = (id: VaultServiceId): boolean =>
    id === "github"
      ? Boolean(services.github ?? vault.github_connected)
      : Boolean(services[id]);
  // The vault holds any key of any service. These four are presets: services with ready-made
  // tools. One is listed once it holds a key (or while it is being given one); the rest are on offer.
  const shownPresets = VAULT_SERVICES.filter((s) => isConnected(s.id) || editing === s.id);
  const offeredPresets = VAULT_SERVICES.filter((s) => !isConnected(s.id) && editing !== s.id);
  const keyCount = VAULT_SERVICES.filter((s) => isConnected(s.id)).length + upstreams.length;

  const openForm = (id: VaultServiceId) => {
    setEditing(id);
    setTokenInput("");
    setRepoDirty(false);
    setGithubRepoInput(vault.github_default_repo);
  };

  const removePreset = async (id: VaultServiceId) => {
    await onUpdateVault({ remove_service_tokens: [id] });
    setConfirmRemove(null);
    if (editing === id) closeForm();
  };

  const closeForm = () => {
    setEditing(null);
    setTokenInput("");
    setRepoDirty(false);
  };

  const repoChanged =
    githubRepoInput.trim() !== "" &&
    githubRepoInput.trim() !== vault.github_default_repo;
  const canSave =
    !updatingVault &&
    (tokenInput.trim() !== "" || (editing === "github" && repoChanged));

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    const token = tokenInput.trim();

    if (editing === "github") {
      const payload: VaultUpdateInput = {};
      if (token) payload.github_token = token;
      if (repoChanged) payload.github_default_repo = githubRepoInput.trim();
      if (Object.keys(payload).length === 0) return;
      await onUpdateVault(payload);
    } else {
      if (!token) return;
      await onUpdateVault({ service_tokens: { [editing]: token } });
    }
    closeForm();
  };

  const inputClass =
    "h-10 w-full rounded-[10px] border border-line bg-canvas px-3 font-mono text-[12.5px] text-ink placeholder:font-sans placeholder:text-faint transition-colors focus:border-ink focus:outline-none";

  return (
    <section className="mx-auto w-full max-w-[960px] space-y-10">
      {/* Page Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="max-w-[560px]">
          <h1 className="text-[40px] font-semibold leading-[1.05] tracking-[-0.035em] text-ink">
            Vault
          </h1>
          <p className="mt-2.5 text-[15px] leading-[1.5] text-muted">
            Your keys and money stay here. Agents never see them, they only get visas.
          </p>
        </div>

        <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-canvas px-3 py-1 text-[12.5px] font-medium text-ink">
          <Lock className="h-3.5 w-3.5 text-muted" />
          <span>
            Server-only <span className="text-faint">·</span>{" "}
            <span className="capitalize">{rootPrincipal}</span>
          </span>
        </span>
      </div>

      {/* Wallet + keys summary */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
        <div className="flex flex-col justify-between rounded-[14px] bg-ink p-7 text-on-ink">
          <div>
            <div className="text-[12.5px] font-medium text-on-ink/60">
              Payments wallet · Pagos
            </div>
            <div className="mt-3 text-[44px] font-semibold leading-none tracking-[-0.035em] tabular-nums">
              {formatUsd(vault.pagos_balance_cents)}
            </div>
          </div>

          <div className="mt-8">
            <div
              className="h-1 w-full overflow-hidden rounded-full bg-ink-2"
              role="progressbar"
              aria-label="Wallet spent"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={spentPercent}
            >
              <div
                className="h-full rounded-full bg-on-ink transition-all duration-300"
                style={{ width: `${spentPercent}%` }}
              />
            </div>
            <div className="mt-2.5 flex items-center justify-between text-[12.5px] tabular-nums text-on-ink/60">
              <span>{formatUsd(vault.pagos_spent_cents)} spent</span>
              <span>Budget {formatUsd(totalBudget)}</span>
            </div>
          </div>
        </div>

        <div className="flex flex-col justify-between rounded-[14px] border border-line bg-canvas p-7">
          <div className="text-[44px] font-semibold leading-none tracking-[-0.035em] tabular-nums text-ink">
            {keyCount}
          </div>
          <div className="mt-8">
            <div className="text-[14px] font-medium text-ink">{keyCount === 1 ? "Key" : "Keys"} in your vault</div>
            <p className="mt-1 text-[13px] leading-[1.5] text-muted">
              Agents only ever receive visas backed by these keys.
            </p>
          </div>
        </div>
      </div>

      {/* Keys: whatever was added by hand, plus the presets that hold a key (or are being given one) */}
      <ConnectedSystems
        upstreams={upstreams}
        onUpstreamsChange={(next) => {
          onUpstreamsChange?.(next);
          void onRefreshState?.();
        }}
        leading={
          shownPresets.length > 0
            ? shownPresets.map((svc) => {
                const connected = isConnected(svc.id);
                const open = editing === svc.id;
                const Icon = svc.icon;
                const maskedKey = svc.id === "github" ? vault.github_token_masked || "••••••••" : "••••••••";
                return (
                  <li key={svc.id} className="border-b border-line last:border-b-0">
                    <div className="flex flex-wrap items-center gap-3.5 px-6 py-4">
                      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] border border-line bg-surface">
                        <Icon className="h-[18px] w-[18px] text-ink" aria-hidden />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="truncate text-[14.5px] font-semibold text-ink">{svc.name}</span>
                          <span className="rounded-full bg-surface px-2 py-0.5 text-[11px] font-medium text-muted">
                            Preset
                          </span>
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[12.5px] text-muted">
                          {connected ? (
                            <>
                              <span className="font-mono text-[12px]">{maskedKey}</span>
                              <span className="text-faint">·</span>
                              <span>Key in vault</span>
                              {svc.id === "github" && vault.github_default_repo && (
                                <>
                                  <span className="text-faint">·</span>
                                  <span>Default repo {vault.github_default_repo}</span>
                                </>
                              )}
                            </>
                          ) : (
                            <span>No key yet</span>
                          )}
                        </div>
                        <div className="mt-0.5 text-[12.5px] leading-[1.45] text-muted">Visas: {svc.visas}</div>
                      </div>
                      {connected &&
                        (confirmRemove === svc.id ? (
                          <div className="flex items-center gap-2">
                            <span className="text-[12.5px] text-muted">Remove and forget its key?</span>
                            <button
                              type="button"
                              disabled={updatingVault}
                              onClick={() => void removePreset(svc.id)}
                              className="inline-flex h-8 items-center gap-1.5 rounded-[8px] border border-block-line bg-block-soft px-2.5 text-[12.5px] font-medium text-block disabled:opacity-60"
                            >
                              {updatingVault && <Loader2 className="h-3 w-3 animate-spin" />}
                              Remove
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmRemove(null)}
                              className="h-8 rounded-[8px] px-2 text-[12.5px] text-muted hover:text-ink"
                            >
                              Keep
                            </button>
                          </div>
                        ) : (
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => (open ? closeForm() : openForm(svc.id))}
                              aria-expanded={open}
                              aria-controls={`vault-key-form-${svc.id}`}
                              className="inline-flex h-8 items-center rounded-[8px] border border-line px-2.5 text-[12.5px] font-medium text-ink hover:bg-surface"
                            >
                              Rotate
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmRemove(svc.id)}
                              aria-label={`Remove ${svc.name}`}
                              className="flex h-8 w-8 items-center justify-center rounded-[8px] border border-line text-muted hover:border-block-line hover:bg-block-soft hover:text-block"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        ))}
                    </div>

                    {open && (
                      <form
                        id={`vault-key-form-${svc.id}`}
                        onSubmit={handleSave}
                        onKeyDown={(e) => {
                          if (e.key === "Escape") closeForm();
                        }}
                        className="border-t border-line bg-surface px-6 py-4 md:pl-[78px]"
                      >
                        <div className="grid grid-cols-1 gap-3 md:grid-cols-[minmax(0,1fr)_auto] md:items-end">
                          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                            <label className={`block ${svc.id === "github" ? "" : "sm:col-span-2"}`}>
                              <span className="mb-1.5 block text-[12.5px] font-medium text-ink">
                                {connected ? `New ${svc.name} key` : `${svc.name} key`}
                              </span>
                              <input
                                type="password"
                                autoFocus
                                autoComplete="off"
                                spellCheck={false}
                                value={tokenInput}
                                onChange={(e) => setTokenInput(e.target.value)}
                                placeholder={svc.placeholder}
                                className={inputClass}
                              />
                            </label>
                            {svc.id === "github" && (
                              <label className="block">
                                <span className="mb-1.5 block text-[12.5px] font-medium text-ink">Default repository</span>
                                <input
                                  type="text"
                                  autoComplete="off"
                                  spellCheck={false}
                                  value={githubRepoInput}
                                  onChange={(e) => {
                                    setRepoDirty(true);
                                    setGithubRepoInput(e.target.value);
                                  }}
                                  placeholder="owner/repo"
                                  className={inputClass}
                                />
                              </label>
                            )}
                          </div>

                          <div className="flex items-center gap-2">
                            <button
                              type="submit"
                              disabled={!canSave}
                              className="inline-flex h-10 items-center justify-center gap-2 rounded-[10px] bg-ink px-4 text-[13px] font-medium text-on-ink transition-colors hover:bg-ink-2 disabled:opacity-40"
                            >
                              {updatingVault && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                              <span>Save</span>
                            </button>
                            <button
                              type="button"
                              onClick={closeForm}
                              className="inline-flex h-10 items-center justify-center rounded-[10px] px-3.5 text-[13px] font-medium text-muted transition-colors hover:bg-canvas hover:text-ink"
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                        <p className="mt-2.5 text-[12px] text-muted">
                          The key is stored server-side and never shown again.
                          {connected ? " Saving replaces the current key." : ""}
                        </p>
                      </form>
                    )}
                  </li>
                );
              })
            : undefined
        }
        footer={
          offeredPresets.length > 0 ? (
            <div className="flex flex-wrap items-center gap-2 border-t border-line bg-surface px-6 py-3.5">
              <span className="mr-1 text-[12.5px] text-muted">Presets with ready-made tools:</span>
              {offeredPresets.map((svc) => {
                const Icon = svc.icon;
                return (
                  <button
                    key={svc.id}
                    type="button"
                    onClick={() => openForm(svc.id)}
                    className="inline-flex h-8 items-center gap-1.5 rounded-[8px] border border-line bg-canvas px-2.5 text-[12.5px] font-medium text-ink hover:border-line-strong"
                  >
                    <Icon className="h-3.5 w-3.5 text-muted" aria-hidden />
                    {svc.name}
                  </button>
                );
              })}
            </div>
          ) : undefined
        }
      />

      {/* Safe Demo Mode Switch */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-t border-line pt-6">
        <div>
          <div className="text-[14px] font-medium text-ink">Safe demo mode</div>
          <p className="mt-0.5 text-[13px] text-muted">
            Try every passport flow without calling real services or spending real money.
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
