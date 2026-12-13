"use client";

import { useEffect, useState } from "react";
import {
  AlertCircle,
  Check,
  Copy,
  Download,
  FileCode2,
  Loader2,
  SlidersHorizontal,
  X,
} from "lucide-react";
import type {
  AgentProfile,
  CapabilityScope,
  Provider,
  SystemStateSnapshot,
} from "@agent-passport/contracts";
import {
  KNOWN_ACTIONS,
  KNOWN_PROVIDERS,
  agentPolicyToYaml,
  fullAuthorityPolicyToYaml,
  parseAgentPolicyYaml,
} from "@/lib/policyYaml";

// OWNED BY: DEV 3 (see DEV3_MISSION_CONTROL.md)

interface PolicyEditorModalProps {
  mode: "agent" | "full" | null;
  agent: AgentProfile | null;
  state: SystemStateSnapshot;
  saving: boolean;
  onClose: () => void;
  onSaveCeiling: (agentId: string, scope: CapabilityScope) => Promise<void>;
}

type EditorTab = "simple" | "yaml";

const ACTION_FRIENDLY: Record<string, { title: string; desc: string }> = {
  "github:read_repo": {
    title: "Read GitHub repos",
    desc: "View files and repository details",
  },
  "github:list_repos": {
    title: "List GitHub repos",
    desc: "See which repositories exist",
  },
  "github:create_issue": {
    title: "Create GitHub issues",
    desc: "Open bug reports or tasks",
  },
  "github:delete_repo": {
    title: "Delete GitHub repos",
    desc: "Destructive · recommended off",
  },
  "pagos:pay": {
    title: "Make payments",
    desc: "Spend from your Vault wallet up to cap",
  },
};

export function PolicyEditorModal({
  mode,
  agent,
  state,
  saving,
  onClose,
  onSaveCeiling,
}: PolicyEditorModalProps) {
  const [tab, setTab] = useState<EditorTab>("simple");
  const [providers, setProviders] = useState<Provider[]>([]);
  const [actions, setActions] = useState<string[]>([]);
  const [resourcesText, setResourcesText] = useState("");
  const [maxSpendUsd, setMaxSpendUsd] = useState("0");
  const [hitlAboveUsd, setHitlAboveUsd] = useState("");
  const [yamlText, setYamlText] = useState("");
  const [yamlError, setYamlError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!mode) return;
    setYamlError(null);
    if (mode === "agent" && agent) {
      const s = agent.ceiling_scope;
      setProviders(s.providers);
      setActions(s.actions);
      setResourcesText(s.allowed_resources.join("\n"));
      setMaxSpendUsd((s.max_spend_cents / 100).toFixed(2));
      setHitlAboveUsd(
        s.human_approval_above_cents !== undefined
          ? (s.human_approval_above_cents / 100).toFixed(2)
          : ""
      );
      setYamlText(agentPolicyToYaml(agent, state.root_principal));
      setTab("simple");
    } else if (mode === "full") {
      setYamlText(fullAuthorityPolicyToYaml(state));
      setTab("yaml");
    }
  }, [mode, agent, state]);

  if (!mode) return null;

  const cleanAgentTitle = agent
    ? agent.display_name.split(/—|·/)[0].trim()
    : "";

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

    const allowedResources = resourcesText
      .split(/[\n,]/)
      .map((s) => s.trim())
      .filter(Boolean);

    return {
      providers,
      actions,
      allowed_resources: allowedResources,
      max_spend_cents: maxSpendCents,
      ...(hitlCents !== undefined
        ? { human_approval_above_cents: hitlCents }
        : {}),
    };
  };

  const switchTab = (next: EditorTab) => {
    if (mode !== "agent" || !agent) return;
    if (next === "yaml" && tab === "simple") {
      const updatedAgent: AgentProfile = {
        ...agent,
        ceiling_scope: buildScopeFromForm(),
      };
      setYamlText(agentPolicyToYaml(updatedAgent, state.root_principal));
      setYamlError(null);
      setTab("yaml");
      return;
    }

    if (next === "simple" && tab === "yaml") {
      const parsed = parseAgentPolicyYaml(yamlText);
      if (!parsed.ok) {
        setYamlError(parsed.error);
        return;
      }
      setYamlError(null);
      setProviders(parsed.scope.providers);
      setActions(parsed.scope.actions);
      setResourcesText(parsed.scope.allowed_resources.join("\n"));
      setMaxSpendUsd((parsed.scope.max_spend_cents / 100).toFixed(2));
      setHitlAboveUsd(
        parsed.scope.human_approval_above_cents !== undefined
          ? (parsed.scope.human_approval_above_cents / 100).toFixed(2)
          : ""
      );
      setTab("simple");
    }
  };

  const toggleAction = (actionId: string, provider: Provider) => {
    setActions((prev) => {
      const exists = prev.includes(actionId);
      if (exists) {
        const nextActions = prev.filter((a) => a !== actionId);
        const stillHasProvider = nextActions.some((a) =>
          a.startsWith(`${provider}:`)
        );
        if (!stillHasProvider) {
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

  const currentYamlForExport =
    mode === "full"
      ? yamlText
      : tab === "yaml"
        ? yamlText
        : agent
          ? agentPolicyToYaml(
              { ...agent, ceiling_scope: buildScopeFromForm() },
              state.root_principal
            )
          : "";

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(currentYamlForExport);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard failures
    }
  };

  const handleDownload = () => {
    const filename =
      mode === "full"
        ? "policy.yml"
        : `policy.${agent?.agent_id ?? "agent"}.yml`;
    const blob = new Blob([currentYamlForExport], {
      type: "text/yaml;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handleSave = async () => {
    if (mode !== "agent" || !agent) return;
    if (tab === "yaml") {
      const parsed = parseAgentPolicyYaml(yamlText);
      if (!parsed.ok) {
        setYamlError(parsed.error);
        return;
      }
      setYamlError(null);
      await onSaveCeiling(agent.agent_id, parsed.scope);
      onClose();
      return;
    }

    const scope = buildScopeFromForm();
    // Ensure providers aligns with enabled actions
    const derivedProviders = KNOWN_PROVIDERS.filter((p) =>
      scope.actions.some((a) => a.startsWith(`${p}:`))
    );
    await onSaveCeiling(agent.agent_id, {
      ...scope,
      providers: derivedProviders,
    });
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
        className="flex max-h-[88vh] w-full max-w-xl flex-col overflow-hidden rounded-[18px] border border-line bg-canvas text-ink"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-4 px-6 pb-4 pt-5">
          <div>
            <h2 className="text-[18px] font-semibold tracking-[-0.02em] text-ink">
              {mode === "full"
                ? "Master Rules File (policy.yml)"
                : `${cleanAgentTitle} · Spending & Access Limits`}
            </h2>
            <p className="mt-1 text-[13.5px] leading-[1.5] text-muted">
              {mode === "full"
                ? "All hard spending and access caps enforced before any AI check runs."
                : "Set the maximum this assistant is ever allowed to do—even on future tasks."}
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

        {/* Simple vs policy.yml Switch */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-y border-line px-6 py-2.5">
          {mode === "agent" ? (
            <div className="flex items-center gap-0.5 rounded-full border border-line bg-surface p-0.5">
              <button
                type="button"
                onClick={() => switchTab("simple")}
                className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[12.5px] font-medium transition-colors ${
                  tab === "simple"
                    ? "bg-canvas text-ink shadow-[0_0_0_1px_var(--color-line)]"
                    : "text-muted hover:text-ink"
                }`}
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
                <span>Simple Limits</span>
              </button>
              <button
                type="button"
                onClick={() => switchTab("yaml")}
                className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[12.5px] font-medium transition-colors ${
                  tab === "yaml"
                    ? "bg-canvas text-ink shadow-[0_0_0_1px_var(--color-line)]"
                    : "text-muted hover:text-ink"
                }`}
              >
                <FileCode2 className="h-3.5 w-3.5" />
                <span>
                  Advanced <span className="font-mono text-[12px]">policy.yml</span>
                </span>
              </button>
            </div>
          ) : (
            <span className="font-mono text-[12px] text-muted">
              policy.yml · {state.agents.filter((a) => !a.is_sub_agent).length}{" "}
              agents
            </span>
          )}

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
                  <span>Copy YAML</span>
                </>
              )}
            </button>
            <button type="button" onClick={handleDownload} className={secondaryBtn}>
              <Download className="h-3.5 w-3.5 text-muted" />
              <span>Download</span>
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-6 py-5">
          {mode === "agent" && tab === "simple" ? (
            <div className="space-y-6">
              {/* Spend Caps */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <label className="block">
                  <span className="text-[13px] font-medium text-ink">
                    Max Spending Limit ($)
                  </span>
                  <p className="mt-0.5 text-[12px] text-muted">
                    Instant block if agent ever tries more.
                  </p>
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
                    Ask Me First Above ($)
                  </span>
                  <p className="mt-0.5 text-[12px] text-muted">
                    Requires your tap to approve.
                  </p>
                  <input
                    type="number"
                    min="0"
                    step="10"
                    value={hitlAboveUsd}
                    onChange={(e) => setHitlAboveUsd(e.target.value)}
                    placeholder="Optional (e.g. 250)"
                    className={inputClass}
                  />
                </label>
              </div>

              {/* Plain-English Permission Toggles */}
              <div>
                <div className="mb-2 text-[13px] font-medium text-ink">
                  What {cleanAgentTitle} Can Do
                </div>
                <div className="divide-y divide-line overflow-hidden rounded-[14px] border border-line">
                  {KNOWN_ACTIONS.map((item) => {
                    const checked = actions.includes(item.id);
                    const friendly = ACTION_FRIENDLY[item.id] ?? {
                      title: item.label,
                      desc: item.id,
                    };
                    const isDanger = item.id === "github:delete_repo";
                    return (
                      <label
                        key={item.id}
                        className={`flex cursor-pointer items-center justify-between gap-3 px-4 py-3 transition-colors ${
                          checked && isDanger
                            ? "bg-block-soft"
                            : "bg-canvas hover:bg-surface"
                        }`}
                      >
                        <div className="min-w-0">
                          <div
                            className={`text-[13.5px] font-medium ${
                              checked && isDanger ? "text-block" : "text-ink"
                            }`}
                          >
                            {friendly.title}
                          </div>
                          <div className="text-[12px] text-muted">
                            {friendly.desc}
                          </div>
                        </div>
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleAction(item.id, item.provider)}
                          className={`h-4 w-4 shrink-0 ${
                            isDanger ? "accent-block" : "accent-ink"
                          }`}
                        />
                      </label>
                    );
                  })}
                </div>
              </div>

              {/* Allowed Places */}
              <label className="block">
                <span className="text-[13px] font-medium text-ink">
                  Allowed Repos &amp; Merchants
                </span>
                <span className="ml-1.5 text-[12px] text-faint">
                  (one per line)
                </span>
                <textarea
                  rows={3}
                  value={resourcesText}
                  onChange={(e) => setResourcesText(e.target.value)}
                  className="mt-2 w-full rounded-[10px] border border-line bg-canvas p-3 font-mono text-[12.5px] leading-[1.6] text-ink focus:border-ink focus:outline-none"
                />
              </label>
            </div>
          ) : (
            <div className="space-y-3">
              {yamlError && (
                <div className="flex items-start gap-2 rounded-[10px] border border-block-line bg-block-soft px-3 py-2.5 text-[12.5px] text-block">
                  <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>{yamlError}</span>
                </div>
              )}

              {mode === "agent" ? (
                <textarea
                  value={yamlText}
                  onChange={(e) => {
                    setYamlText(e.target.value);
                    if (yamlError) setYamlError(null);
                  }}
                  spellCheck={false}
                  rows={17}
                  className="w-full rounded-[10px] border border-line bg-surface p-4 font-mono text-[12.5px] leading-[1.65] text-ink focus:border-ink focus:bg-canvas focus:outline-none"
                />
              ) : (
                <pre className="max-h-[400px] overflow-auto rounded-[10px] border border-line bg-surface p-4 font-mono text-[12.5px] leading-[1.65] text-ink">
                  <code>{yamlText}</code>
                </pre>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 border-t border-line px-6 py-4">
          <button
            type="button"
            onClick={onClose}
            className="rounded-[10px] border border-line bg-canvas px-4 py-2 text-[13px] font-medium text-ink transition-colors hover:bg-surface"
          >
            {mode === "agent" ? "Cancel" : "Close"}
          </button>
          {mode === "agent" && (
            <button
              type="button"
              disabled={saving}
              onClick={handleSave}
              className="inline-flex items-center gap-1.5 rounded-[10px] bg-ink px-4 py-2 text-[13px] font-medium text-on-ink transition-colors hover:bg-ink-2 disabled:opacity-50"
            >
              {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              <span>Save Limits</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
