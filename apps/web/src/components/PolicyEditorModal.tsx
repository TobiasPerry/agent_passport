"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  Check,
  Copy,
  Download,
  FileCode2,
  Loader2,
  Shield,
  SlidersHorizontal,
  X,
} from "lucide-react";
import type {
  AgentProfile,
  CapabilityScope,
  CatalogActionSummary,
  PassportManifestDiff,
  Provider,
  SystemStateSnapshot,
} from "@agent-passport/contracts";

interface PolicyEditorModalProps {
  mode: "agent" | "full" | null;
  agent: AgentProfile | null;
  state: SystemStateSnapshot;
  saving: boolean;
  onClose: () => void;
  onSaveCeiling: (agentId: string, scope: CapabilityScope) => Promise<void>;
  onToggleGuardrail: (
    agentId: string,
    roleId: string,
    enabled: boolean
  ) => Promise<void>;
  onRefreshState: () => Promise<void>;
}

type EditorTab = "simple" | "manifest";

const FALLBACK_CATALOG: CatalogActionSummary[] = [
  { action: "github:read_repo", provider: "github", kind: "read", description: "Read a repository's basic data" },
  { action: "github:list_repos", provider: "github", kind: "read", description: "List accessible repositories" },
  { action: "github:list_files", provider: "github", kind: "read", description: "List repository files" },
  { action: "github:read_file", provider: "github", kind: "read", description: "Read a file from the repo" },
  { action: "github:list_issues", provider: "github", kind: "read", description: "List open GitHub issues" },
  { action: "github:create_issue", provider: "github", kind: "publish", description: "Create a GitHub issue" },
  { action: "github:comment_issue", provider: "github", kind: "publish", description: "Comment on an issue" },
  { action: "github:open_pr", provider: "github", kind: "publish", description: "Open a pull request" },
  { action: "slack:read_channel", provider: "slack", kind: "read", description: "Read Slack channel messages" },
  { action: "slack:post_message", provider: "slack", kind: "publish", description: "Post a message to Slack" },
  { action: "linear:list_tickets", provider: "linear", kind: "read", description: "List Linear team tickets" },
  { action: "linear:create_ticket", provider: "linear", kind: "publish", description: "Create a Linear ticket" },
  { action: "linear:comment_ticket", provider: "linear", kind: "publish", description: "Comment on a Linear ticket" },
  { action: "vercel:list_deploys", provider: "vercel", kind: "read", description: "List Vercel deployments" },
  { action: "vercel:redeploy", provider: "vercel", kind: "change", description: "Redeploy a Vercel project" },
  { action: "pagos:pay", provider: "pagos", kind: "spend", description: "Pay a merchant within spend cap" },
];

const PROVIDER_LABELS: Record<string, string> = {
  github: "GitHub",
  slack: "Slack",
  linear: "Linear",
  vercel: "Vercel",
  pagos: "Pagos Wallet",
  mcp: "Downstream MCP",
};

function friendlyActionTitle(action: string): string {
  const [, tail = action] = action.split(":");
  return tail
    .replace(/_/g, " ")
    .replace(/\bpr\b/i, "PR")
    .replace(/^\w/, (c) => c.toUpperCase());
}

export function PolicyEditorModal({
  mode,
  agent,
  state,
  saving,
  onClose,
  onSaveCeiling,
  onToggleGuardrail,
  onRefreshState,
}: PolicyEditorModalProps) {
  const [tab, setTab] = useState<EditorTab>("simple");
  const [providers, setProviders] = useState<Provider[]>([]);
  const [actions, setActions] = useState<string[]>([]);
  const [resourcesText, setResourcesText] = useState("");
  const [maxSpendUsd, setMaxSpendUsd] = useState("0");
  const [hitlAboveUsd, setHitlAboveUsd] = useState("");
  const [maxCallsText, setMaxCallsText] = useState("");
  const [togglingGuard, setTogglingGuard] = useState<string | null>(null);

  // Unified .passport Policy-as-Code manifest state
  const [manifestYaml, setManifestYaml] = useState("");
  const [loadingManifest, setLoadingManifest] = useState(false);
  const [manifestError, setManifestError] = useState<string | null>(null);
  const [manifestDiff, setManifestDiff] = useState<PassportManifestDiff | null>(null);
  const [syncingManifest, setSyncingManifest] = useState(false);
  const [copied, setCopied] = useState(false);

  // Track modal session key so 1.5s /api/state polling NEVER wipes user edits!
  const sessionKey = mode ? `${mode}:${agent?.agent_id ?? "full"}` : null;
  const initializedForRef = useRef<string | null>(null);

  const catalog = useMemo(
    () => (state.catalog && state.catalog.length > 0 ? state.catalog : FALLBACK_CATALOG),
    [state.catalog]
  );

  const groupedCatalog = useMemo(() => {
    const map = new Map<string, CatalogActionSummary[]>();
    for (const item of catalog) {
      const list = map.get(item.provider) ?? [];
      list.push(item);
      map.set(item.provider, list);
    }
    return Array.from(map.entries());
  }, [catalog]);

  const guardrailRoles = useMemo(
    () => (state.roles ?? []).filter((r) => r.mode === "restrict"),
    [state.roles]
  );

  const loadManifestFromServer = async () => {
    setLoadingManifest(true);
    setManifestError(null);
    setManifestDiff(null);
    try {
      const res = await fetch("/api/policy/passport-file", { cache: "no-store" });
      const text = await res.text();
      if (!res.ok) throw new Error(text || `HTTP ${res.status}`);
      setManifestYaml(text);
    } catch (err) {
      setManifestError(
        err instanceof Error ? err.message : "Failed to export .passport manifest"
      );
    } finally {
      setLoadingManifest(false);
    }
  };

  useEffect(() => {
    if (!sessionKey) {
      initializedForRef.current = null;
      return;
    }
    if (initializedForRef.current === sessionKey) {
      return; // Already initialized for this open modal — ignore live poll refreshes!
    }
    initializedForRef.current = sessionKey;
    setManifestError(null);
    setManifestDiff(null);

    if (mode === "agent" && agent) {
      const s = agent.ceiling_scope;
      setProviders([...s.providers]);
      setActions([...s.actions]);
      setResourcesText(s.allowed_resources.join("\n"));
      setMaxSpendUsd((s.max_spend_cents / 100).toFixed(2));
      setHitlAboveUsd(
        s.human_approval_above_cents !== undefined
          ? (s.human_approval_above_cents / 100).toFixed(2)
          : ""
      );
      setMaxCallsText(s.max_calls !== undefined ? String(s.max_calls) : "");
      setTab("simple");
    } else if (mode === "full") {
      setTab("manifest");
      void loadManifestFromServer();
    }
  }, [sessionKey, mode, agent]);

  if (!mode) return null;

  const cleanAgentTitle = agent
    ? agent.display_name.split(/—|·/)[0].trim()
    : "";

  const activeAgentRoleIds = agent?.role_ids ?? (agent?.role_id ? [agent.role_id] : []);

  const buildScopeFromForm = (): CapabilityScope => {
    const parsedMax = Number(maxSpendUsd);
    const maxSpendCents =
      Number.isFinite(parsedMax) && parsedMax >= 0
        ? Math.round(parsedMax * 100)
        : 0;

    const trimmedHitl = hitlAboveUsd.trim();
    const parsedHitl = trimmedHitl ? Number(trimmedHitl) : NaN;
    const hitlCents =
      trimmedHitl && Number.isFinite(parsedHitl) && parsedHitl >= 0
        ? Math.round(parsedHitl * 100)
        : undefined;

    const trimmedCalls = maxCallsText.trim();
    const parsedCalls = trimmedCalls ? Number(trimmedCalls) : NaN;
    const maxCalls =
      trimmedCalls && Number.isInteger(parsedCalls) && parsedCalls >= 0
        ? parsedCalls
        : undefined;

    const allowedResources = resourcesText
      .split(/[\n,]/)
      .map((s) => s.trim())
      .filter(Boolean);

    const derivedProviders = Array.from(
      new Set([
        ...providers.filter((p) => actions.some((a) => a.startsWith(`${p}:`))),
        ...actions.map((a) => a.split(":")[0]).filter(Boolean),
      ])
    ) as Provider[];

    // Preserve all extended CapabilityScope fields (max_delegation_depth, param_rules, etc.)
    const base = agent?.ceiling_scope ?? {
      providers: [],
      actions: [],
      allowed_resources: [],
      max_spend_cents: 0,
    };
    const next: CapabilityScope = {
      ...base,
      providers: derivedProviders,
      actions,
      allowed_resources: allowedResources,
      max_spend_cents: maxSpendCents,
    };

    if (hitlCents !== undefined) {
      next.human_approval_above_cents = hitlCents;
    } else {
      delete next.human_approval_above_cents;
    }

    if (maxCalls !== undefined) {
      next.max_calls = maxCalls;
    } else {
      delete next.max_calls;
    }

    return next;
  };

  const toggleAction = (actionId: string, provider: Provider) => {
    setActions((prev) => {
      const exists = prev.includes(actionId);
      if (exists) {
        const nextActions = prev.filter((a) => a !== actionId);
        if (!nextActions.some((a) => a.startsWith(`${provider}:`))) {
          setProviders((p) => p.filter((item) => item !== provider));
        }
        return nextActions;
      }
      if (!providers.includes(provider)) {
        setProviders((p) => [...p, provider]);
      }
      return [...prev, actionId];
    });
  };

  const handleSwitchTab = (next: EditorTab) => {
    setTab(next);
    if (next === "manifest" && !manifestYaml) {
      void loadManifestFromServer();
    }
  };

  const handlePreviewDiff = async () => {
    setSyncingManifest(true);
    setManifestError(null);
    try {
      const res = await fetch("/api/policy/passport-file", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content: manifestYaml, dry_run: true }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || `Diff failed (HTTP ${res.status})`);
      }
      setManifestDiff(data.diff as PassportManifestDiff);
    } catch (err) {
      setManifestError(err instanceof Error ? err.message : "Failed to diff .passport");
    } finally {
      setSyncingManifest(false);
    }
  };

  const handleApplyManifest = async (allowHighRisk: boolean) => {
    setSyncingManifest(true);
    setManifestError(null);
    try {
      const res = await fetch("/api/policy/passport-file", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          content: manifestYaml,
          dry_run: false,
          allow_high_risk: allowHighRisk,
        }),
      });
      const data = await res.json();
      if (data.diff) setManifestDiff(data.diff as PassportManifestDiff);
      if (!res.ok) {
        throw new Error(data.error || `Sync failed (HTTP ${res.status})`);
      }
      await onRefreshState();
      onClose();
    } catch (err) {
      setManifestError(err instanceof Error ? err.message : "Failed to sync .passport");
    } finally {
      setSyncingManifest(false);
    }
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(manifestYaml);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard failures
    }
  };

  const handleDownload = () => {
    const blob = new Blob([manifestYaml], { type: "text/yaml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "agent.passport";
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handleSave = async () => {
    if (mode !== "agent" || !agent) return;
    await onSaveCeiling(agent.agent_id, buildScopeFromForm());
    onClose();
  };

  const secondaryBtn =
    "inline-flex items-center gap-1.5 rounded-[9px] border border-line bg-canvas px-2.5 py-1 text-[12px] font-medium text-ink transition-colors hover:bg-surface";
  const inputClass =
    "mt-2 h-9 w-full rounded-[9px] border border-line bg-canvas px-3 font-mono text-[13px] tabular-nums text-ink placeholder:text-faint focus:border-ink focus:outline-none";

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink/30 p-4"
      onClick={onClose}
    >
      <div
        className="flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-[18px] border border-line bg-canvas text-ink"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-4 px-6 pb-4 pt-5">
          <div>
            <h2 className="text-[18px] font-semibold tracking-[-0.02em] text-ink">
              {mode === "full"
                ? "Policy-as-Code (.passport)"
                : `${cleanAgentTitle} · Spending, Access & Guardrails`}
            </h2>
            <p className="mt-1 text-[13.5px] leading-[1.5] text-muted">
              {mode === "full"
                ? "Zero-secret .passport manifest synced with the Authority store. Safe to commit to Git."
                : "Hard deterministic caps enforced in <1ms before any AI check runs."}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="-mr-1.5 rounded-[9px] p-1.5 text-muted transition-colors hover:bg-surface hover:text-ink"
            aria-label="Close limits editor"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Simple Limits vs .passport Manifest Switch */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-y border-line px-6 py-2.5">
          {mode === "agent" ? (
            <div className="flex items-center gap-0.5 rounded-full border border-line bg-surface p-0.5">
              <button
                type="button"
                onClick={() => handleSwitchTab("simple")}
                className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[12.5px] font-medium transition-colors ${
                  tab === "simple"
                    ? "bg-canvas text-ink shadow-[0_0_0_1px_var(--color-line)]"
                    : "text-muted hover:text-ink"
                }`}
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
                <span>Agent Limits</span>
              </button>
              <button
                type="button"
                onClick={() => handleSwitchTab("manifest")}
                className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[12.5px] font-medium transition-colors ${
                  tab === "manifest"
                    ? "bg-canvas text-ink shadow-[0_0_0_1px_var(--color-line)]"
                    : "text-muted hover:text-ink"
                }`}
              >
                <FileCode2 className="h-3.5 w-3.5" />
                <span>
                  Authority <span className="font-mono text-[12px]">.passport</span>
                </span>
              </button>
            </div>
          ) : (
            <span className="font-mono text-[12px] text-muted">
              agent.passport · zero-secret manifest
            </span>
          )}

          {tab === "manifest" && (
            <div className="flex items-center gap-1.5">
              <button type="button" onClick={handleCopy} className={secondaryBtn}>
                {copied ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-ink" />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5 text-muted" />
                    <span>Copy</span>
                  </>
                )}
              </button>
              <button type="button" onClick={handleDownload} className={secondaryBtn}>
                <Download className="h-3.5 w-3.5 text-muted" />
                <span>Download</span>
              </button>
            </div>
          )}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-6 py-5">
          {mode === "agent" && tab === "simple" && agent ? (
            <div className="space-y-6">
              {/* Spend & Quota Caps */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <label className="block">
                  <span className="text-[13px] font-medium text-ink">
                    Max Spend ($)
                  </span>
                  <p className="mt-0.5 text-[11.5px] text-muted">Hard lifetime cap</p>
                  <input
                    type="number"
                    min="0"
                    step="10"
                    value={maxSpendUsd}
                    onChange={(e) => setMaxSpendUsd(e.target.value)}
                    className={inputClass}
                  />
                </label>

                <label className="block">
                  <span className="text-[13px] font-medium text-ink">
                    Ask Above ($)
                  </span>
                  <p className="mt-0.5 text-[11.5px] text-muted">Human tap required</p>
                  <input
                    type="number"
                    min="0"
                    step="10"
                    value={hitlAboveUsd}
                    onChange={(e) => setHitlAboveUsd(e.target.value)}
                    placeholder="Optional"
                    className={inputClass}
                  />
                </label>

                <label className="block">
                  <span className="text-[13px] font-medium text-ink">
                    Max Calls
                  </span>
                  <p className="mt-0.5 text-[11.5px] text-muted">Per passport quota</p>
                  <input
                    type="number"
                    min="0"
                    step="1"
                    value={maxCallsText}
                    onChange={(e) => setMaxCallsText(e.target.value)}
                    placeholder="Unlimited"
                    className={inputClass}
                  />
                </label>
              </div>

              {/* Composable Snap-On Guardrails */}
              {guardrailRoles.length > 0 && (
                <div>
                  <div className="mb-2 flex items-center gap-1.5 text-[13px] font-medium text-ink">
                    <Shield className="h-3.5 w-3.5 text-muted" />
                    <span>Live Snap-On Guardrails</span>
                  </div>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {guardrailRoles.map((guard) => {
                      const active = activeAgentRoleIds.includes(guard.role_id);
                      const busy = togglingGuard === guard.role_id;
                      return (
                        <button
                          key={guard.role_id}
                          type="button"
                          disabled={busy}
                          onClick={async () => {
                            setTogglingGuard(guard.role_id);
                            try {
                              await onToggleGuardrail(agent.agent_id, guard.role_id, !active);
                            } finally {
                              setTogglingGuard(null);
                            }
                          }}
                          className={`flex items-start justify-between gap-2 rounded-[10px] border p-3 text-left transition-colors ${
                            active
                              ? "border-ink bg-surface"
                              : "border-line bg-canvas hover:bg-surface"
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="text-[12.5px] font-semibold text-ink">
                              {guard.display_name.replace(/^Guardrail:\s*/i, "")}
                            </div>
                            <div className="mt-0.5 text-[11.5px] leading-[1.4] text-muted">
                              {guard.description}
                            </div>
                          </div>
                          <span
                            className={`mt-0.5 shrink-0 rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${
                              active
                                ? "bg-ink text-on-ink"
                                : "border border-line text-muted"
                            }`}
                          >
                            {busy ? "…" : active ? "ON" : "OFF"}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Unified Catalog Action Toggles (Grouped by Service) */}
              <div>
                <div className="mb-2 text-[13px] font-medium text-ink">
                  Allowed Actions ({actions.length} enabled)
                </div>
                <div className="space-y-3">
                  {groupedCatalog.map(([provider, items]) => (
                    <div
                      key={provider}
                      className="overflow-hidden rounded-[12px] border border-line"
                    >
                      <div className="border-b border-line bg-surface px-3.5 py-2 text-[11.5px] font-semibold uppercase tracking-[0.08em] text-muted">
                        {PROVIDER_LABELS[provider] ?? provider}
                      </div>
                      <div className="divide-y divide-line">
                        {items.map((item) => {
                          const checked = actions.includes(item.action);
                          return (
                            <label
                              key={item.action}
                              className="flex cursor-pointer items-center justify-between gap-3 bg-canvas px-3.5 py-2.5 transition-colors hover:bg-surface"
                            >
                              <div className="min-w-0">
                                <div className="flex items-center gap-2">
                                  <span className="text-[13px] font-medium text-ink">
                                    {friendlyActionTitle(item.action)}
                                  </span>
                                  <span className="font-mono text-[11px] text-faint">
                                    {item.action}
                                  </span>
                                </div>
                                <div className="text-[11.5px] text-muted">
                                  {item.description}
                                </div>
                              </div>
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleAction(item.action, item.provider)}
                                className="h-4 w-4 shrink-0 accent-ink"
                              />
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Allowed Places */}
              <label className="block">
                <span className="text-[13px] font-medium text-ink">
                  Allowed Repos, Channels, Teams &amp; Merchants
                </span>
                <span className="ml-1.5 text-[12px] text-faint">
                  (one per line, e.g. owner/repo, slack:#ops, linear:ENG, vercel.com)
                </span>
                <textarea
                  rows={4}
                  value={resourcesText}
                  onChange={(e) => setResourcesText(e.target.value)}
                  className="mt-2 w-full rounded-[10px] border border-line bg-canvas p-3 font-mono text-[12.5px] leading-[1.6] text-ink focus:border-ink focus:outline-none"
                />
              </label>
            </div>
          ) : (
            <div className="space-y-3">
              {manifestError && (
                <div className="flex items-start gap-2 rounded-[10px] border border-block-line bg-block-soft px-3 py-2.5 text-[12.5px] text-block">
                  <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>{manifestError}</span>
                </div>
              )}

              {loadingManifest ? (
                <div className="flex items-center justify-center gap-2 py-12 text-[13px] text-muted">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>Loading .passport manifest…</span>
                </div>
              ) : (
                <textarea
                  value={manifestYaml}
                  onChange={(e) => {
                    setManifestYaml(e.target.value);
                    if (manifestError) setManifestError(null);
                  }}
                  spellCheck={false}
                  rows={16}
                  className="w-full rounded-[10px] border border-line bg-surface p-4 font-mono text-[12px] leading-[1.6] text-ink focus:border-ink focus:bg-canvas focus:outline-none"
                />
              )}

              {manifestDiff && (
                <div className="rounded-[12px] border border-line bg-surface p-3.5 text-[12px]">
                  <div className="font-semibold text-ink">
                    Security Diff ({manifestDiff.items.length} items
                    {manifestDiff.has_high_risk_changes ? " · High-risk changes detected" : ""})
                  </div>
                  {manifestDiff.warnings.length > 0 && (
                    <ul className="mt-2 space-y-1 text-block">
                      {manifestDiff.warnings.map((w, i) => (
                        <li key={i}>! {w}</li>
                      ))}
                    </ul>
                  )}
                  <ul className="mt-2 space-y-1 font-mono text-[11.5px] text-muted">
                    {manifestDiff.items.map((item) => (
                      <li key={`${item.kind}:${item.id}`}>
                        [{item.risk.toUpperCase()}] {item.change} {item.kind}:{item.id} — {item.summary}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line px-6 py-4">
          <button
            type="button"
            onClick={onClose}
            className="rounded-[10px] border border-line bg-canvas px-4 py-2 text-[13px] font-medium text-ink transition-colors hover:bg-surface"
          >
            Cancel
          </button>
          {mode === "agent" && tab === "simple" ? (
            <button
              type="button"
              disabled={saving}
              onClick={handleSave}
              className="inline-flex items-center gap-1.5 rounded-[10px] bg-ink px-4 py-2 text-[13px] font-medium text-on-ink transition-colors hover:bg-ink-2 disabled:opacity-50"
            >
              {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              <span>Save Limits</span>
            </button>
          ) : (
            <>
              <button
                type="button"
                disabled={syncingManifest || loadingManifest}
                onClick={handlePreviewDiff}
                className="rounded-[10px] border border-line bg-canvas px-3.5 py-2 text-[13px] font-medium text-ink hover:bg-surface disabled:opacity-50"
              >
                Preview Diff
              </button>
              <button
                type="button"
                disabled={syncingManifest || loadingManifest}
                onClick={() => handleApplyManifest(Boolean(manifestDiff?.has_high_risk_changes))}
                className="inline-flex items-center gap-1.5 rounded-[10px] bg-ink px-4 py-2 text-[13px] font-medium text-on-ink transition-colors hover:bg-ink-2 disabled:opacity-50"
              >
                {syncingManifest && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>
                  {manifestDiff?.has_high_risk_changes
                    ? "Approve & Sync High-Risk Changes"
                    : "Sync .passport"}
                </span>
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
