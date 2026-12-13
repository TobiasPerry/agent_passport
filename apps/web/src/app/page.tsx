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
import { ConnectAgentModal } from "@/components/ConnectAgentModal";
import { DelegationTree } from "@/components/DelegationTree";
import { AppHeader, DemoBar, type AppSection } from "@/components/DemoBar";
import { PassportInspectorModal } from "@/components/PassportInspectorModal";
import { PolicyEditorModal } from "@/components/PolicyEditorModal";
import { TraceWaterfall } from "@/components/TraceWaterfall";
import { AgentsView, VaultView } from "@/components/VaultAgentsPanel";
import {
  MOCK_SYSTEM_STATE,
  createEmptyMockState,
  simulateMockApproval,
  simulateMockDemoScenario,
  simulateMockRevoke,
  simulateMockVaultUpdate,
} from "@/lib/mockState";

// OWNED BY: DEV 3 (see DEV3_MISSION_CONTROL.md)
// Flip to `true` for 100% offline/local mock preview without backend routes.
// Keep `false` to hydrate live from GET /api/state (1500ms polling).
const USE_MOCK_STATE = false;

interface BannerMessage {
  kind: "error" | "info";
  text: string;
  actionLabel?: string;
  actionSection?: AppSection;
}

export default function MissionControlPage() {
  const [section, setSection] = useState<AppSection>("passports");
  const [state, setState] = useState<SystemStateSnapshot>(() =>
    USE_MOCK_STATE ? MOCK_SYSTEM_STATE : createEmptyMockState()
  );
  const [activeScenario, setActiveScenario] = useState<DemoScenario | null>(null);
  const [runningScenario, setRunningScenario] = useState<DemoScenario | null>(null);
  const [resetting, setResetting] = useState(false);
  const [updatingVault, setUpdatingVault] = useState(false);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [resolvingTraceId, setResolvingTraceId] = useState<string | null>(null);

  const [inspectedPassportId, setInspectedPassportId] = useState<string | null>(
    null
  );
  const [connectModalOpen, setConnectModalOpen] = useState(false);
  const [policyModal, setPolicyModal] = useState<{
    mode: "agent" | "full" | null;
    agentId: string | null;
  }>({ mode: null, agentId: null });

  const [banner, setBanner] = useState<BannerMessage | null>(null);

  const showBanner = useCallback(
    (
      kind: "error" | "info",
      text: string,
      action?: { label: string; section: AppSection }
    ) => {
      setBanner({
        kind,
        text,
        actionLabel: action?.label,
        actionSection: action?.section,
      });
    },
    []
  );

  useEffect(() => {
    if (!banner) return;
    const timeout = setTimeout(() => setBanner(null), 5500);
    return () => clearTimeout(timeout);
  }, [banner]);

  // Live 1500ms polling against GET /api/state
  useEffect(() => {
    if (USE_MOCK_STATE) return;
    let mounted = true;
    let consecutiveFailures = 0;

    const loadState = async () => {
      try {
        const res = await fetch("/api/state", { cache: "no-store" });
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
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

    loadState();
    const interval = setInterval(loadState, 1500);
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

        if (USE_MOCK_STATE) {
          const result = simulateMockDemoScenario(state, input);
          setState(result.state);
          setActiveScenario(input.scenario);
          if (section === "vault" || section === "agents") {
            setSection(isActivityScenario ? "activity" : "passports");
          }
          showBanner("info", result.summary, {
            label:
              section === "activity" ? "View Passports" : "View Activity",
            section: section === "activity" ? "passports" : "activity",
          });
          return;
        }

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
        if (section === "vault" || section === "agents") {
          setSection(isActivityScenario ? "activity" : "passports");
        }
        if (data.summary) {
          showBanner("info", data.summary, {
            label:
              section === "activity" ? "View Passports" : "View Activity",
            section: section === "activity" ? "passports" : "activity",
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
    [state, section, showBanner]
  );

  const handleReset = useCallback(async () => {
    setResetting(true);
    try {
      if (USE_MOCK_STATE) {
        setState(createEmptyMockState());
        setActiveScenario(null);
        setInspectedPassportId(null);
        showBanner("info", "All passes cleared");
        return;
      }

      const res = await fetch("/api/demo/reset", { method: "POST" });
      if (!res.ok) {
        throw new Error(`Reset failed (HTTP ${res.status})`);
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
        if (USE_MOCK_STATE) {
          setState((prev) => simulateMockVaultUpdate(prev, payload));
          showBanner(
            "info",
            payload.update_ceiling
              ? `Updated limits for ${payload.update_ceiling.agent_id}`
              : "Vault settings saved"
          );
          return;
        }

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

  const handleRevoke = useCallback(
    async (passportId: string) => {
      setRevokingId(passportId);
      try {
        if (USE_MOCK_STATE) {
          const result = simulateMockRevoke(state, passportId);
          setState(result.state);
          showBanner("info", result.summary, {
            label: "View Activity",
            section: "activity",
          });
          return;
        }

        const res = await fetch(
          `/api/passports/${encodeURIComponent(passportId)}/revoke`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ reason: "Manual Kill Switch" }),
          }
        );
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error || `Freeze failed (HTTP ${res.status})`);
        }
        if (data.state) {
          setState(data.state as SystemStateSnapshot);
        }
        const count = Array.isArray(data.revoked_ids) ? data.revoked_ids.length : 1;
        showBanner("info", `Frozen: deactivated ${count} passport(s)`, {
          label: "View Activity",
          section: "activity",
        });
      } catch (err) {
        showBanner(
          "error",
          err instanceof Error ? err.message : "Failed to freeze passport"
        );
      } finally {
        setRevokingId(null);
      }
    },
    [state, showBanner]
  );

  const handleResolveApproval = useCallback(
    async (traceId: string, decision: "APPROVE" | "REJECT") => {
      setResolvingTraceId(traceId);
      try {
        if (USE_MOCK_STATE) {
          const result = simulateMockApproval(state, traceId, decision);
          setState(result.state);
          showBanner("info", result.summary);
          return;
        }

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
        showBanner(
          "info",
          decision === "APPROVE"
            ? "Approved and executed safely via your Vault"
            : "Request declined"
        );
      } catch (err) {
        showBanner(
          "error",
          err instanceof Error ? err.message : "Failed to resolve approval"
        );
      } finally {
        setResolvingTraceId(null);
      }
    },
    [state, showBanner]
  );

  const activePassportsCount = state.passports.filter(
    (p) => p.status === "ACTIVE"
  ).length;
  const frozenPassportsCount = state.passports.filter(
    (p) => p.status === "QUARANTINED" || p.status === "REVOKED"
  ).length;
  const pendingApprovalsCount = state.traces.filter(
    (t) =>
      t.status === "PENDING_APPROVAL" ||
      state.pending_approval_trace_ids.includes(t.trace_id)
  ).length;
  const blockedTracesCount = state.traces.filter(
    (t) => t.status === "BLOCKED"
  ).length;

  const inspectedPassport: AgentPassport | null = inspectedPassportId
    ? state.passports.find((p) => p.passport_id === inspectedPassportId) ?? null
    : null;

  const editingAgent: AgentProfile | null = policyModal.agentId
    ? state.agents.find((a) => a.agent_id === policyModal.agentId) ?? null
    : null;

  return (
    <div className="flex min-h-screen flex-col bg-[#050507] text-[#f2f2f6]">
      {/* 4-Section Navigation Header */}
      <AppHeader
        activeSection={section}
        onSelectSection={setSection}
        rootPrincipal={state.root_principal}
        mockMode={state.vault.mock_mode}
        useLocalMockState={USE_MOCK_STATE}
        activePassportsCount={activePassportsCount}
        frozenPassportsCount={frozenPassportsCount}
        pendingApprovalsCount={pendingApprovalsCount}
        blockedTracesCount={blockedTracesCount}
        onOpenConnectModal={() => setConnectModalOpen(true)}
      />

      {/* Non-intrusive Status Toast */}
      {banner && (
        <div className="pointer-events-none fixed bottom-16 right-5 z-40 max-w-md">
          <div
            className={`pointer-events-auto flex items-center gap-2.5 rounded-[10px] border px-3.5 py-2.5 text-[12.5px] shadow-2xl ${
              banner.kind === "error"
                ? "border-red-500/50 bg-[#1a080a] text-red-200"
                : "border-[#2a2c38] bg-[#12131a] text-[#f2f2f6]"
            }`}
          >
            {banner.kind === "error" ? (
              <AlertCircle className="h-4 w-4 shrink-0 text-red-400" />
            ) : (
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
            )}
            <span className="leading-[1.4]">{banner.text}</span>
            {banner.actionLabel && banner.actionSection && (
              <button
                type="button"
                onClick={() => {
                  setSection(banner.actionSection!);
                  setBanner(null);
                }}
                className="ml-1 shrink-0 rounded-[5px] border border-[#343747] bg-[#1c1e2a] px-2 py-0.5 text-[11px] font-medium text-[#f2f2f6] hover:bg-[#252838]"
              >
                {banner.actionLabel}
              </button>
            )}
            <button
              type="button"
              onClick={() => setBanner(null)}
              className="ml-1 shrink-0 text-[#8a8c9b] hover:text-white"
              aria-label="Dismiss notification"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Single Focused View at a Time (Passports | Agents | Vault | Activity) */}
      <main className="mx-auto w-full max-w-[1160px] flex-1 px-4 py-8 md:px-6 md:py-10">
        {section === "passports" && (
          <DelegationTree
            rootPrincipal={state.root_principal}
            rootPubkey={state.root_pubkey}
            agents={state.agents}
            passports={state.passports}
            pendingApprovalsCount={pendingApprovalsCount}
            revokingId={revokingId}
            onInspect={(passport) =>
              setInspectedPassportId(passport.passport_id)
            }
            onRevoke={handleRevoke}
            onQuickIssueMuse={() => handleRunScenario({ scenario: "1_mint" })}
            onGoToActivity={() => setSection("activity")}
          />
        )}

        {section === "agents" && (
          <AgentsView
            agents={state.agents}
            passports={state.passports}
            onEditAgentPolicy={(agent) =>
              setPolicyModal({ mode: "agent", agentId: agent.agent_id })
            }
            onViewFullPolicyYaml={() =>
              setPolicyModal({ mode: "full", agentId: null })
            }
            onOpenConnectModal={() => setConnectModalOpen(true)}
            onGoToPassports={() => setSection("passports")}
          />
        )}

        {section === "vault" && (
          <VaultView
            vault={state.vault}
            rootPrincipal={state.root_principal}
            updatingVault={updatingVault}
            onUpdateVault={handleUpdateVault}
          />
        )}

        {section === "activity" && (
          <TraceWaterfall
            traces={state.traces}
            pendingApprovalTraceIds={state.pending_approval_trace_ids}
            resolvingTraceId={resolvingTraceId}
            onResolveApproval={handleResolveApproval}
          />
        )}
      </main>

      {/* Bottom Interactive Demo Strip */}
      <DemoBar
        agents={state.agents}
        passports={state.passports}
        activeScenario={activeScenario}
        runningScenario={runningScenario}
        resetting={resetting}
        onRunScenario={handleRunScenario}
        onReset={handleReset}
      />

      {/* Modals */}
      <PassportInspectorModal
        passport={inspectedPassport}
        allPassports={state.passports}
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
      />

      <ConnectAgentModal
        open={connectModalOpen}
        onClose={() => setConnectModalOpen(false)}
        rootPrincipal={state.root_principal}
        rootPubkey={state.root_pubkey}
        agents={state.agents}
      />
    </div>
  );
}
