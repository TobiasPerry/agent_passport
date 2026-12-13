"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertCircle, CheckCircle2, X } from "lucide-react";
import type {
  AgentPassport,
  AgentProfile,
  CapabilityScope,
  DemoRunInput,
  DemoScenario,
  SystemStateSnapshot,
  VaultUpdateInput,
} from "@agent-passport/contracts";
import { AgentDetail } from "@/components/agents/AgentDetail";
import { ApprovalsView } from "@/components/approvals/ApprovalsView";
import { ConnectFlow } from "@/components/connect/ConnectFlow";
import { PassportBookletView } from "@/components/passports/PassportBookletView";
import { PassportsView } from "@/components/passports/PassportsView";
import { DemoBar } from "@/components/DemoBar";
import {
  MobileNav,
  Sidebar,
  type ShellSection,
  type SignedInPrincipal,
} from "@/components/shell/Sidebar";
import { PassportInspectorModal } from "@/components/PassportInspectorModal";
import { PolicyEditorModal } from "@/components/PolicyEditorModal";
import { TraceWaterfall } from "@/components/TraceWaterfall";
import { AgentsView, VaultView } from "@/components/VaultAgentsPanel";
import { createEmptyMockState } from "@/lib/mockState";

interface BannerMessage {
  kind: "error" | "info";
  text: string;
  actionLabel?: string;
  actionSection?: ShellSection;
  actionHref?: string;
}

export default function MissionControlPage() {
  const [section, setSection] = useState<ShellSection>("passports");
  const [openAgentId, setOpenAgentId] = useState<string | null>(null);
  const [openPassportId, setOpenPassportId] = useState<string | null>(null);
  const [developerMode, setDeveloperMode] = useState(true);
  const [signedInPrincipal, setSignedInPrincipal] =
    useState<SignedInPrincipal | null>(null);

  useEffect(() => {
    fetch("/api/session", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { signed_in?: boolean; principal?: SignedInPrincipal | null } | null) => {
        // The cookie is there (middleware checked) but the key may no longer be valid.
        if (data && !data.signed_in) {
          window.location.replace("/login");
          return;
        }
        setSignedInPrincipal(data?.principal ?? null);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem("agent-passport:developer-mode");
      if (saved !== null) setDeveloperMode(saved === "1");
    } catch {
      /* storage unavailable */
    }
  }, []);

  const toggleDeveloperMode = useCallback(() => {
    setDeveloperMode((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem("agent-passport:developer-mode", next ? "1" : "0");
      } catch {
        /* storage unavailable */
      }
      return next;
    });
  }, []);

  const [state, setState] = useState<SystemStateSnapshot>(() => createEmptyMockState());
  const [activeScenario, setActiveScenario] = useState<DemoScenario | null>(null);
  const [runningScenario, setRunningScenario] = useState<DemoScenario | null>(null);
  const [resetting, setResetting] = useState(false);
  const [updatingVault, setUpdatingVault] = useState(false);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [resolvingTraceId, setResolvingTraceId] = useState<string | null>(null);

  const [inspectedPassportId, setInspectedPassportId] = useState<string | null>(null);
  const [policyModal, setPolicyModal] = useState<{
    mode: "agent" | "full" | null;
    agentId: string | null;
  }>({ mode: null, agentId: null });

  const [banner, setBanner] = useState<BannerMessage | null>(null);

  const showBanner = useCallback(
    (
      kind: "error" | "info",
      text: string,
      action?: { label: string; section?: ShellSection; href?: string }
    ) => {
      const needsLogin =
        kind === "error" && /sign in at \/login/i.test(text);
      setBanner({
        kind,
        text,
        actionLabel: action?.label ?? (needsLogin ? "Sign in" : undefined),
        actionSection: action?.section,
        actionHref: action?.href ?? (needsLogin ? "/login" : undefined),
      });
    },
    []
  );

  useEffect(() => {
    if (!banner) return;
    const timeout = setTimeout(() => setBanner(null), 5500);
    return () => clearTimeout(timeout);
  }, [banner]);

  const refreshState = useCallback(async () => {
    const res = await fetch("/api/state", { cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const snapshot = (await res.json()) as SystemStateSnapshot;
    setState(snapshot);
  }, []);

  // Live 1500ms polling against GET /api/state
  useEffect(() => {
    let mounted = true;
    let consecutiveFailures = 0;

    const loadState = async () => {
      try {
        const res = await fetch("/api/state", { cache: "no-store" });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const snapshot = (await res.json()) as SystemStateSnapshot;
        if (mounted) {
          consecutiveFailures = 0;
          setState(snapshot);
        }
      } catch (err) {
        consecutiveFailures += 1;
        if (mounted && consecutiveFailures === 3) {
          showBanner(
            "error",
            `Unable to reach /api/state (${err instanceof Error ? err.message : "network error"}). Retrying automatically.`
          );
        }
      }
    };

    void loadState();
    const interval = setInterval(() => void loadState(), 1500);
    return () => {
      mounted = false;
      clearInterval(interval);
    };
  }, [showBanner]);

  const handleRunScenario = useCallback(
    async (input: DemoRunInput) => {
      setRunningScenario(input.scenario);
      try {
        const isActivityScenario =
          input.scenario === "3_escalation" ||
          input.scenario === "5_kill_switch" ||
          input.scenario === "custom";

        const res = await fetch("/api/demo/run", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(input),
        });
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error || `Scenario failed (HTTP ${res.status})`);
        }
        if (data.state) {
          setState(data.state as SystemStateSnapshot);
        }
        setActiveScenario(input.scenario);
        const isPendingApproval = data.trace?.status === "PENDING_APPROVAL";
        const nextSection: ShellSection = isPendingApproval
          ? "approvals"
          : section === "vault" || section === "agents"
            ? isActivityScenario
              ? "activity"
              : "passports"
            : section;
        if (nextSection !== section) {
          setSection(nextSection);
        }
        if (data.summary) {
          showBanner("info", data.summary, {
            label: isPendingApproval
              ? "Open Checkpoint"
              : nextSection === "activity"
                ? "View Passports"
                : "Travel log",
            section: isPendingApproval
              ? "approvals"
              : nextSection === "activity"
                ? "passports"
                : "activity",
          });
        }
      } catch (err) {
        showBanner(
          "error",
          err instanceof Error ? err.message : "Failed to run scenario"
        );
      } finally {
        setRunningScenario(null);
      }
    },
    [section, showBanner]
  );

  const handleReset = useCallback(async () => {
    setResetting(true);
    try {
      const res = await fetch("/api/demo/reset", { method: "POST" });
      if (!res.ok) {
        throw new Error((await res.json()).error || `Reset failed (HTTP ${res.status})`);
      }
      const nextState = (await res.json()) as SystemStateSnapshot;
      setState(nextState);
      setActiveScenario(null);
      setInspectedPassportId(null);
      showBanner("info", "All passes cleared");
    } catch (err) {
      showBanner(
        "error",
        err instanceof Error ? err.message : "Failed to reset demo state"
      );
    } finally {
      setResetting(false);
    }
  }, [showBanner]);

  const handleUpdateVault = useCallback(
    async (payload: VaultUpdateInput) => {
      setUpdatingVault(true);
      try {
        const res = await fetch("/api/vault", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error || `Vault update failed (HTTP ${res.status})`);
        }
        setState(data as SystemStateSnapshot);
        showBanner(
          "info",
          payload.update_ceiling
            ? `Saved limits for ${payload.update_ceiling.agent_id}`
            : payload.update_house_rules
              ? `Saved endorsements for ${payload.update_house_rules.agent_id}`
              : "Vault settings saved"
        );
      } catch (err) {
        showBanner(
          "error",
          err instanceof Error ? err.message : "Failed to update vault"
        );
      } finally {
        setUpdatingVault(false);
      }
    },
    [showBanner]
  );

  const handleSaveCeiling = useCallback(
    async (agentId: string, ceilingScope: CapabilityScope) => {
      await handleUpdateVault({
        update_ceiling: {
          agent_id: agentId,
          ceiling_scope: ceilingScope,
        },
      });
    },
    [handleUpdateVault]
  );

  const handleSaveHouseRules = useCallback(
    async (agentId: string, houseRules: string[]) => {
      await handleUpdateVault({
        update_house_rules: {
          agent_id: agentId,
          house_rules: houseRules,
        },
      });
    },
    [handleUpdateVault]
  );

  const handleToggleGuardrail = useCallback(
    async (agentId: string, roleId: string, enabled: boolean) => {
      try {
        const res = await fetch(`/api/agents/${encodeURIComponent(agentId)}/roles`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(enabled ? { attach: [roleId] } : { detach: [roleId] }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
        if (data.state) setState(data.state as SystemStateSnapshot);
        showBanner(
          "info",
          `${enabled ? "Enabled" : "Disabled"} guardrail '${roleId.replace(/^guard_/, "")}' on ${agentId}`
        );
      } catch (err) {
        showBanner(
          "error",
          err instanceof Error ? err.message : "Failed to update guardrail"
        );
      }
    },
    [showBanner]
  );

  const handleRegisterAgent = useCallback(
    async (input: {
      agent_id: string;
      display_name: string;
      role_id: string;
      pubkey?: string;
    }) => {
      try {
        const res = await fetch("/api/agents", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(input),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
        if (data.state) setState(data.state as SystemStateSnapshot);
        showBanner("info", `Registered agent '${data.agent.agent_id}'`);
        return {
          agent: data.agent as AgentProfile,
          generated_privkey: data.generated_privkey as string | undefined,
        };
      } catch (err) {
        showBanner(
          "error",
          err instanceof Error ? err.message : "Failed to register agent"
        );
        return null;
      }
    },
    [showBanner]
  );

  const handleRevoke = useCallback(
    async (passportId: string, rollback = false) => {
      setRevokingId(passportId);
      try {
        const res = await fetch(
          `/api/passports/${encodeURIComponent(passportId)}/revoke`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              reason: rollback ? "Manual Kill Switch + Rollback" : "Manual Kill Switch",
              rollback,
            }),
          }
        );
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error || `Revoke failed (HTTP ${res.status})`);
        }
        if (data.state) {
          setState(data.state as SystemStateSnapshot);
        }
        const count = Array.isArray(data.revoked_ids) ? data.revoked_ids.length : 1;
        const rollbackCount = Array.isArray(data.rollback_results)
          ? data.rollback_results.filter((r: { ok?: boolean }) => r.ok).length
          : 0;
        showBanner(
          "info",
          rollback
            ? `Revoked ${count} passport(s) and undid ${rollbackCount} reversible action(s)`
            : `Revoked ${count} passport(s)`,
          { label: "View Activity", section: "activity" }
        );
      } catch (err) {
        showBanner(
          "error",
          err instanceof Error ? err.message : "Could not revoke passport"
        );
      } finally {
        setRevokingId(null);
      }
    },
    [showBanner]
  );

  const handleResolveApproval = useCallback(
    async (traceId: string, decision: "APPROVE" | "REJECT") => {
      setResolvingTraceId(traceId);
      try {
        const res = await fetch(
          `/api/approvals/${encodeURIComponent(traceId)}`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ decision }),
          }
        );
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error || `Approval failed (HTTP ${res.status})`);
        }
        if (data.state) {
          setState(data.state as SystemStateSnapshot);
        }
        if (data.trace?.status === "PENDING_APPROVAL") {
          showBanner(
            "info",
            data.trace.deterministic?.reasons?.[0] ?? "Vote recorded — awaiting second approver"
          );
        } else {
          showBanner(
            "info",
            decision === "APPROVE"
              ? "Approved and executed safely via your Vault"
              : "Request declined"
          );
        }
      } catch (err) {
        showBanner(
          "error",
          err instanceof Error ? err.message : "Failed to resolve approval"
        );
      } finally {
        setResolvingTraceId(null);
      }
    },
    [showBanner]
  );

  const handleSendTestCheckIn = useCallback(
    async (agentId: string) => {
      try {
        const res = await fetch("/api/passports/request", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            agent_id: agentId,
            task: "Check in with Agent Passport: read the repository README",
            ttl_seconds: 600,
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || `Check-in failed (HTTP ${res.status})`);
        await refreshState();
      } catch (err) {
        showBanner("error", err instanceof Error ? err.message : "Check-in failed");
      }
    },
    [refreshState, showBanner]
  );

  const navigate = useCallback((next: ShellSection) => {
    setSection(next);
    if (next !== "agent") setOpenAgentId(null);
    if (next !== "passport") setOpenPassportId(null);
  }, []);

  const openPassport = useCallback((passport: AgentPassport) => {
    setOpenPassportId(passport.passport_id);
    setSection("passport");
    window.scrollTo({ top: 0 });
  }, []);

  // "Issue passport": the same request an agent makes for a task.
  const handleIssuePassport = useCallback(
    async (agentId: string, task: string, ttlSeconds: number) => {
      try {
        const res = await fetch("/api/passports/request", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ agent_id: agentId, task, ttl_seconds: ttlSeconds }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || `Issue failed (HTTP ${res.status})`);
        await refreshState();
        if (res.status === 202 || data.status === "PENDING_APPROVAL") {
          showBanner(
            "info",
            "Spending passport waiting at Checkpoint",
            { label: "Open Checkpoint", section: "approvals" }
          );
        } else {
          showBanner("info", "Passport issued");
        }
        return true;
      } catch (err) {
        showBanner("error", err instanceof Error ? err.message : "Could not issue passport");
        return false;
      }
    },
    [refreshState, showBanner]
  );

  const openAgent = useCallback((agentId: string) => {
    setOpenAgentId(agentId);
    setSection("agent");
  }, []);

  // The original trace keeps status PENDING_APPROVAL after it is decided,
  // so the live list of pending ids is the source of truth.
  const pendingApprovalsCount = state.pending_approval_trace_ids.length;

  const inspectedPassport: AgentPassport | null = inspectedPassportId
    ? state.passports.find((p) => p.passport_id === inspectedPassportId) ?? null
    : null;

  const editingAgent: AgentProfile | null = policyModal.agentId
    ? state.agents.find((a) => a.agent_id === policyModal.agentId) ?? null
    : null;

  const openPassportRecord: AgentPassport | null = openPassportId
    ? state.passports.find((p) => p.passport_id === openPassportId) ?? null
    : null;

  const openAgentProfile: AgentProfile | null = openAgentId
    ? state.agents.find((a) => a.agent_id === openAgentId) ?? null
    : null;
  const topLevelAgentCount = state.agents.filter((a) => !a.is_sub_agent).length;
  const showDemoBar = developerMode && section !== "connect";

  return (
    <div className="min-h-screen bg-canvas text-ink">
      <Sidebar
        active={section}
        onNavigate={navigate}
        pendingApprovals={pendingApprovalsCount}
        agentCount={topLevelAgentCount}
        developerMode={developerMode}
        onToggleDeveloperMode={toggleDeveloperMode}
        rootPrincipal={state.root_principal}
        signedInPrincipal={signedInPrincipal}
        mockMode={state.vault.mock_mode}
      />
      <MobileNav
        active={section}
        onNavigate={navigate}
        pendingApprovals={pendingApprovalsCount}
        signedInPrincipal={signedInPrincipal}
      />

      {/* Status toast */}
      {banner && (
        <div
          className={`pointer-events-none fixed right-5 z-40 max-w-md ${showDemoBar ? "bottom-20" : "bottom-5"}`}
          role="status"
        >
          <div
            className={`pointer-events-auto flex items-center gap-2.5 rounded-[12px] border px-3.5 py-2.5 text-[13px] shadow-[0_12px_32px_-12px_rgba(0,0,0,0.25)] ${
              banner.kind === "error"
                ? "border-block-line bg-block-soft text-block"
                : "border-line bg-canvas text-ink"
            }`}
          >
            {banner.kind === "error" ? (
              <AlertCircle className="h-4 w-4 shrink-0" />
            ) : (
              <CheckCircle2 className="h-4 w-4 shrink-0" />
            )}
            <span className="line-clamp-3 leading-[1.4]" title={banner.text}>
              {banner.text}
            </span>
            {banner.actionLabel && banner.actionHref && (
              <a
                href={banner.actionHref}
                className="ml-1 shrink-0 rounded-[7px] bg-ink px-2.5 py-1 text-[12px] font-semibold text-on-ink hover:bg-ink-2"
              >
                {banner.actionLabel}
              </a>
            )}
            {banner.actionLabel && banner.actionSection && !banner.actionHref && (
              <button
                type="button"
                onClick={() => {
                  navigate(banner.actionSection!);
                  setBanner(null);
                }}
                className="ml-1 shrink-0 rounded-[7px] border border-line bg-canvas px-2 py-0.5 text-[12px] font-semibold hover:bg-surface"
              >
                {banner.actionLabel}
              </button>
            )}
            <button
              type="button"
              onClick={() => setBanner(null)}
              className="ml-1 shrink-0 text-muted hover:text-ink"
              aria-label="Dismiss notification"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      <main
        className={`px-4 pt-8 md:ml-64 md:px-12 md:pt-10 lg:px-16 xl:px-20 ${showDemoBar ? "pb-28" : "pb-12"}`}
      >
        <div className="mx-auto w-full max-w-[1180px]">
          {(section === "passports" || (section === "passport" && !openPassportRecord)) && (
            <PassportsView
              passports={state.passports}
              agents={state.agents}
              usage={state.passport_usage}
              taintedPassportIds={state.tainted_passport_ids}
              upstreams={state.upstream_mcp_servers ?? []}
              revokingId={revokingId}
              onOpen={openPassport}
              onRevoke={handleRevoke}
              onIssue={handleIssuePassport}
              onConnectAgent={() => navigate("connect")}
            />
          )}

          {section === "passport" && openPassportRecord && (
            <PassportBookletView
              passport={openPassportRecord}
              passports={state.passports}
              agents={state.agents}
              traces={state.traces}
              usage={state.passport_usage}
              upstreams={state.upstream_mcp_servers ?? []}
              rootPrincipal={state.root_principal}
              revokingId={revokingId}
              onClose={() => navigate("passports")}
              onOpen={openPassport}
              onRevoke={handleRevoke}
              onShowProof={(p) => setInspectedPassportId(p.passport_id)}
              onTravelLog={() => navigate("activity")}
            />
          )}

          {section === "approvals" && (
            <ApprovalsView
              traces={state.traces}
              pendingTraceIds={state.pending_approval_trace_ids}
              passports={state.passports}
              passportUsage={state.passport_usage}
              agents={state.agents}
              signedInPrincipal={signedInPrincipal}
              resolvingTraceId={resolvingTraceId}
              revokingId={revokingId}
              onResolve={handleResolveApproval}
              onFreeze={handleRevoke}
            />
          )}

          {(section === "agents" || (section === "agent" && !openAgentProfile)) && (
            <AgentsView
              agents={state.agents}
              passports={state.passports}
              connectedCimdClients={state.connected_cimd_clients}
              onEditAgentPolicy={(agent) =>
                setPolicyModal({ mode: "agent", agentId: agent.agent_id })
              }
              onViewFullPolicyYaml={() => setPolicyModal({ mode: "full", agentId: null })}
              onOpenConnectModal={() => navigate("connect")}
              onGoToPassports={() => navigate("passports")}
              onOpenAgent={openAgent}
            />
          )}

          {section === "agent" && openAgentProfile && (
            <AgentDetail
              agent={openAgentProfile}
              passports={state.passports}
              revokingId={revokingId}
              onBack={() => navigate("agents")}
              onEditLimits={(agent) =>
                setPolicyModal({ mode: "agent", agentId: agent.agent_id })
              }
              onSaveHouseRules={handleSaveHouseRules}
              onFreeze={handleRevoke}
              onInspectPassport={(p) => setInspectedPassportId(p.passport_id)}
            />
          )}

          {section === "vault" && (
            <VaultView
              vault={state.vault}
              upstreams={state.upstream_mcp_servers ?? []}
              rootPrincipal={state.root_principal}
              updatingVault={updatingVault}
              onUpdateVault={handleUpdateVault}
              onRefreshState={refreshState}
              onUpstreamsChange={(upstreams) =>
                setState((prev) => ({ ...prev, upstream_mcp_servers: upstreams }))
              }
            />
          )}

          {section === "activity" && (
            <TraceWaterfall
              traces={state.traces}
              pendingApprovalTraceIds={state.pending_approval_trace_ids}
              signedIn={Boolean(signedInPrincipal)}
              resolvingTraceId={resolvingTraceId}
              onResolveApproval={handleResolveApproval}
            />
          )}

          {section === "connect" && (
            <ConnectFlow
              agents={state.agents}
              roles={state.roles ?? []}
              connectedClients={state.connected_cimd_clients ?? []}
              vault={state.vault}
              upstreams={state.upstream_mcp_servers ?? []}
              passports={state.passports}
              developerMode={developerMode}
              onSaveCeiling={handleSaveCeiling}
              onSaveHouseRules={handleSaveHouseRules}
              onRegisterAgent={handleRegisterAgent}
              onSendTestCheckIn={handleSendTestCheckIn}
              onOpenAgent={openAgent}
              onCancel={() => navigate("passports")}
            />
          )}
        </div>
      </main>

      {showDemoBar && (
        <DemoBar
          agents={state.agents}
          passports={state.passports}
          activeScenario={activeScenario}
          runningScenario={runningScenario}
          resetting={resetting}
          onRunScenario={handleRunScenario}
          onReset={handleReset}
        />
      )}

      <PassportInspectorModal
        passport={inspectedPassport}
        allPassports={state.passports}
        passportUsage={state.passport_usage}
        taintedPassportIds={state.tainted_passport_ids}
        rootPrincipal={state.root_principal}
        rootPubkey={state.root_pubkey}
        onClose={() => setInspectedPassportId(null)}
      />

      <PolicyEditorModal
        mode={policyModal.mode}
        agent={editingAgent}
        state={state}
        saving={updatingVault}
        onClose={() => setPolicyModal({ mode: null, agentId: null })}
        onSaveCeiling={handleSaveCeiling}
        onToggleGuardrail={handleToggleGuardrail}
        onRefreshState={refreshState}
      />
    </div>
  );
}
