"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import Link from "next/link";
import { AlertCircle, CheckCircle2, X } from "lucide-react";
import type {
  AgentPassport,
  AgentProfile,
  CapabilityScope,
  SystemStateSnapshot,
  VaultUpdateInput,
} from "@agent-passport/contracts";
import { PassportInspectorModal } from "@/components/PassportInspectorModal";
import { PolicyEditorModal } from "@/components/PolicyEditorModal";
import {
  MobileNav,
  Sidebar,
  type SignedInPrincipal,
} from "@/components/shell/Sidebar";
import { createEmptyMockState } from "@/lib/mockState";

interface BannerMessage {
  kind: "error" | "info";
  text: string;
  actionLabel?: string;
  actionHref?: string;
}

interface MissionControlContextValue {
  state: SystemStateSnapshot;
  setState: React.Dispatch<React.SetStateAction<SystemStateSnapshot>>;
  signedInPrincipal: SignedInPrincipal | null;
  updatingVault: boolean;
  revokingId: string | null;
  resolvingTraceId: string | null;
  showBanner: (
    kind: "error" | "info",
    text: string,
    action?: { label: string; href?: string }
  ) => void;
  refreshState: () => Promise<void>;
  handleUpdateVault: (payload: VaultUpdateInput) => Promise<void>;
  handleSaveCeiling: (agentId: string, ceilingScope: CapabilityScope) => Promise<void>;
  handleSaveHouseRules: (agentId: string, houseRules: string[]) => Promise<void>;
  handleToggleGuardrail: (
    agentId: string,
    roleId: string,
    enabled: boolean
  ) => Promise<void>;
  handleRevoke: (passportId: string, rollback?: boolean) => Promise<void>;
  handleResolveApproval: (
    traceId: string,
    decision: "APPROVE" | "REJECT"
  ) => Promise<void>;
  inspectPassport: (passportId: string) => void;
  openAgentPolicyModal: (agentId: string) => void;
  openFullPolicyModal: () => void;
}

const MissionControlContext = createContext<MissionControlContextValue | null>(null);

export function useMissionControl(): MissionControlContextValue {
  const ctx = useContext(MissionControlContext);
  if (!ctx) {
    throw new Error("useMissionControl must be used within MissionControlProvider");
  }
  return ctx;
}

export function MissionControlProvider({ children }: { children: ReactNode }) {
  const [signedInPrincipal, setSignedInPrincipal] =
    useState<SignedInPrincipal | null>(null);
  const [state, setState] = useState<SystemStateSnapshot>(() => createEmptyMockState());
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
      action?: { label: string; href?: string }
    ) => {
      const needsLogin = kind === "error" && /sign in at \/login/i.test(text);
      setBanner({
        kind,
        text,
        actionLabel: action?.label ?? (needsLogin ? "Sign in" : undefined),
        actionHref: action?.href ?? (needsLogin ? "/login" : undefined),
      });
    },
    []
  );

  useEffect(() => {
    fetch("/api/session", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then(
        (
          data: { signed_in?: boolean; principal?: SignedInPrincipal | null } | null
        ) => {
          if (data && !data.signed_in) {
            window.location.replace("/login");
            return;
          }
          setSignedInPrincipal(data?.principal ?? null);
        }
      )
      .catch(() => {});
  }, []);

  // Back from signing in to a vault system (OAuth): show banner and clean query params.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const outcome = params.get("vault");
    if (!outcome) return;
    showBanner(outcome === "connected" ? "info" : "error", params.get("detail") ?? "");
    window.history.replaceState(null, "", window.location.pathname);
  }, [showBanner]);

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
              reason: rollback
                ? "Manual Kill Switch + Rollback"
                : "Manual Kill Switch",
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
          { label: "Travel log", href: "/activity" }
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
            data.trace.deterministic?.reasons?.[0] ??
              "Vote recorded — awaiting second approver"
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

  const pendingApprovalsCount = state.pending_approval_trace_ids.length;
  const topLevelAgentCount = state.agents.filter((a) => !a.is_sub_agent).length;

  const inspectedPassport: AgentPassport | null = inspectedPassportId
    ? state.passports.find((p) => p.passport_id === inspectedPassportId) ?? null
    : null;

  const editingAgent: AgentProfile | null = policyModal.agentId
    ? state.agents.find((a) => a.agent_id === policyModal.agentId) ?? null
    : null;

  const value: MissionControlContextValue = {
    state,
    setState,
    signedInPrincipal,
    updatingVault,
    revokingId,
    resolvingTraceId,
    showBanner,
    refreshState,
    handleUpdateVault,
    handleSaveCeiling,
    handleSaveHouseRules,
    handleToggleGuardrail,
    handleRevoke,
    handleResolveApproval,
    inspectPassport: (id) => setInspectedPassportId(id),
    openAgentPolicyModal: (agentId) => setPolicyModal({ mode: "agent", agentId }),
    openFullPolicyModal: () => setPolicyModal({ mode: "full", agentId: null }),
  };

  return (
    <MissionControlContext.Provider value={value}>
      <div className="min-h-screen bg-canvas text-ink">
        <Sidebar
          pendingApprovals={pendingApprovalsCount}
          agentCount={topLevelAgentCount}
          rootPrincipal={state.root_principal}
          signedInPrincipal={signedInPrincipal}
          mockMode={state.vault.mock_mode}
        />
        <MobileNav
          pendingApprovals={pendingApprovalsCount}
          signedInPrincipal={signedInPrincipal}
        />

        {banner && (
          <div
            className="pointer-events-none fixed bottom-5 right-5 z-40 max-w-md"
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
                <Link
                  href={banner.actionHref}
                  onClick={() => setBanner(null)}
                  className="ml-1 shrink-0 rounded-[7px] bg-ink px-2.5 py-1 text-[12px] font-semibold text-on-ink hover:bg-ink-2"
                >
                  {banner.actionLabel}
                </Link>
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

        <main className="px-4 pb-12 pt-8 md:ml-64 md:px-12 md:pt-10 lg:px-16 xl:px-20">
          <div className="mx-auto w-full max-w-[1180px]">{children}</div>
        </main>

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
    </MissionControlContext.Provider>
  );
}
