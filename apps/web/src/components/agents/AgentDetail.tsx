"use client";

// OWNED BY: DEV 3 (see DEV3_MISSION_CONTROL.md)
// An agent's passport page (Paper artboard "05 · Agent passport — house rules").
// Roles, status and live permissions come from /api/agents/[id]/roles (GET to read, PATCH to change).

import { useEffect, useState } from "react";
import type {
  AgentPassport,
  AgentProfile,
  AgentRole,
  AuthorityCapability,
  CapabilityScope,
  EffectivePermissions,
  McpToolDescriptor,
  SystemStateSnapshot,
  UpstreamMcpServerSummary,
  VaultSummary,
} from "@agent-passport/contracts";
import { ChromePassportCard, passportNumberFor } from "@/components/ChromePassportCard";
import { VaultAccessPicker } from "@/components/connect/VaultAccessPicker";
import { HouseRulesEditor } from "@/components/rules/HouseRulesEditor";
import { getAgentMeta } from "@/lib/agentMeta";

interface AgentDetailProps {
  agent: AgentProfile;
  passports: AgentPassport[];
  roles: AgentRole[];
  vault: VaultSummary;
  upstreams: UpstreamMcpServerSummary[];
  onSaveCeiling: (agentId: string, scope: CapabilityScope) => Promise<void>;
  revokingId: string | null;
  onBack: () => void;
  onEditLimits: (agent: AgentProfile) => void;
  onSaveHouseRules: (agentId: string, rules: string[]) => Promise<void>;
  onFreeze: (passportId: string, rollback?: boolean) => Promise<void>;
  onInspectPassport: (passport: AgentPassport) => void;
  onStateChange: (state: SystemStateSnapshot) => void;
  onNotify: (kind: "error" | "info", text: string) => void;
}

type Tab = "vault" | "rules" | "permissions" | "passports";

interface LivePermissions {
  effective?: EffectivePermissions;
  mcp_tools?: {
    allowed: McpToolDescriptor[];
    denied: { tool: McpToolDescriptor; reason: string }[];
  };
}

const money = (cents: number) => `$${(cents / 100).toLocaleString()}`;

const minutes = (seconds: number) =>
  seconds >= 3600 && seconds % 3600 === 0
    ? `${seconds / 3600} hour${seconds === 3600 ? "" : "s"}`
    : `${Math.round(seconds / 60)} min`;

const ABILITY: Record<AuthorityCapability, string> = {
  "*": "anything",
  "passport:mint": "ask for passports",
  "passport:delegate": "hand out sub-passports",
  "passport:execute": "use its passports",
  "passport:revoke:self": "revoke its own passports",
  "passport:revoke:any": "revoke any passport",
  "approval:decide": "decide at the Checkpoint",
  "role:read": "see roles",
  "role:manage": "change roles",
  "agent:read": "see agents",
  "agent:manage": "change agents",
  "vault:read": "see the vault",
  "vault:manage": "change the vault",
  "trace:read": "read the travel log",
  "demo:run": "run demos",
};

function otherLimits(scope: CapabilityScope): string[] {
  const out: string[] = [];
  if (scope.require_approvals && scope.require_approvals > 1) out.push(`${scope.require_approvals} people must approve`);
  if (scope.max_calls !== undefined) out.push(`${scope.max_calls} calls per passport`);
  if (scope.valid_hours_utc) out.push(`Works ${scope.valid_hours_utc.start}:00 to ${scope.valid_hours_utc.end}:00 UTC`);
  if (scope.idle_ttl_seconds !== undefined) out.push(`Passport lapses after ${minutes(scope.idle_ttl_seconds)} unused`);
  if (scope.dry_run) out.push("Practice mode: nothing is carried out");
  if (scope.param_rules?.length) out.push(`${scope.param_rules.length} rule${scope.param_rules.length === 1 ? "" : "s"} on specific actions`);
  return out;
}

export function AgentDetail({
  agent,
  passports,
  roles,
  vault,
  upstreams,
  onSaveCeiling,
  revokingId,
  onBack,
  onEditLimits,
  onSaveHouseRules,
  onFreeze,
  onInspectPassport,
  onStateChange,
  onNotify,
}: AgentDetailProps) {
  const [tab, setTab] = useState<Tab>("vault");
  const [busy, setBusy] = useState(false);
  const [confirmingRemove, setConfirmingRemove] = useState(false);
  const [live, setLive] = useState<LivePermissions | null>(null);
  const [editingRoles, setEditingRoles] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);

  const meta = getAgentMeta(agent.agent_id, agent.display_name);
  const mine = passports
    .filter((p) => p.subject_agent_id === agent.agent_id)
    .sort((a, b) => b.issued_at - a.issued_at);
  const active = mine.filter((p) => p.status === "ACTIVE");
  const latest = mine[0] ?? null;
  const frozen = !!latest && (latest.status === "QUARANTINED" || latest.status === "REVOKED");
  const stopped = agent.status === "SUSPENDED" || agent.status === "REVOKED";
  const status = stopped
    ? agent.status === "SUSPENDED"
      ? "Suspended"
      : "Revoked"
    : active.length > 0
      ? "Active"
      : frozen
        ? "Revoked"
        : "No passport yet";
  const alarming = stopped || status === "Revoked";

  const roleIds = agent.role_ids ?? (agent.role_id ? [agent.role_id] : []);
  const fitsAgent = (r: AgentRole) =>
    !r.principal_types || r.principal_types.includes(agent.is_sub_agent ? "sub_agent" : "agent");
  const grantRoles = roles.filter((r) => (r.mode ?? "grant") === "grant" && fitsAgent(r));
  const guardrails = roles.filter((r) => r.mode === "restrict" && fitsAgent(r));
  const held = roleIds.map((id) => roles.find((r) => r.role_id === id)).filter((r): r is AgentRole => Boolean(r));

  // Re-read live permissions whenever this agent's policy, status or any role changes.
  const liveKey = [
    agent.agent_id,
    agent.policy_version,
    agent.status,
    roleIds.join(","),
    roles.map((r) => `${r.role_id}:${r.version}:${r.active}`).join(","),
  ].join("|");
  useEffect(() => {
    let current = true;
    fetch(`/api/agents/${encodeURIComponent(agent.agent_id)}/roles`, { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: LivePermissions | null) => {
        if (current) setLive(data);
      })
      .catch(() => {
        if (current) setLive(null);
      });
    return () => {
      current = false;
    };
    // liveKey covers every input that changes the answer.
  }, [liveKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const remove = async () => {
    setBusy(true);
    try {
      const res = await fetch(`/api/agents/${encodeURIComponent(agent.agent_id)}`, { method: "DELETE" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      onNotify("info", `${meta.name} was removed`);
      // Leave first: once the new state arrives this agent no longer exists to show.
      onBack();
      if (data.state) onStateChange(data.state as SystemStateSnapshot);
    } catch (err) {
      onNotify("error", err instanceof Error ? err.message : "Could not remove the agent");
      setBusy(false);
    }
  };

  const patch = async (body: Record<string, unknown>, done: string) => {
    setBusy(true);
    try {
      const res = await fetch(`/api/agents/${encodeURIComponent(agent.agent_id)}/roles`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      if (data.state) onStateChange(data.state as SystemStateSnapshot);
      onNotify("info", done);
      return true;
    } catch (err) {
      onNotify("error", err instanceof Error ? err.message : "Could not update the agent");
      return false;
    } finally {
      setBusy(false);
    }
  };

  const attach = picked.filter((id) => !roleIds.includes(id));
  const detach = roleIds.filter((id) => !picked.includes(id));
  const changesGrant = [...attach, ...detach].some((id) => roles.find((r) => r.role_id === id)?.mode !== "restrict");
  const noGrantLeft = !picked.some((id) => grantRoles.some((r) => r.role_id === id));

  const scope = live?.effective?.ceiling_scope ?? agent.ceiling_scope;
  const effective = live?.effective;
  const abilities = effective?.capabilities.map((c) => ABILITY[c] ?? c) ?? [];
  const extras = otherLimits(scope);
  const tools = live?.mcp_tools;

  return (
    <div className="flex flex-col">
      <nav className="flex items-center gap-2 text-[13px] font-medium text-muted" aria-label="Breadcrumb">
        <button type="button" onClick={onBack} className="hover:text-ink">
          Agents
        </button>
        <span>/</span>
        <span className="text-ink">{meta.name}</span>
      </nav>

      <div className="mt-7 flex flex-col gap-8 lg:flex-row lg:items-center lg:gap-11">
        <ChromePassportCard
          agentId={agent.agent_id}
          displayName={agent.display_name}
          passportNumber={passportNumberFor(latest?.passport_id ?? agent.agent_id)}
          status={stopped || (frozen && active.length === 0) ? "frozen" : latest ? "active" : "draft"}
          width={360}
        />
        <div className="flex flex-1 flex-col gap-3.5">
          <div className="flex items-center gap-2.5">
            <h1 className="text-[40px] font-semibold leading-[44px] tracking-[-0.03em]">{meta.name}</h1>
            <span
              className={`flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[12px] font-semibold ${
                alarming ? "bg-block-soft text-block" : "bg-surface text-ink"
              }`}
            >
              <span className={`h-1.5 w-1.5 rounded-full ${alarming ? "bg-block" : status === "Active" ? "bg-ink" : "bg-faint"}`} />
              {status}
            </span>
          </div>
          <p className="max-w-[560px] text-[15px] leading-[22px] text-muted">
            {stopped
              ? `${meta.name} is ${status.toLowerCase()}. It can't get new passports, and the ones it holds don't work until you resume it.`
              : `${meta.tagline}. Every passport ${meta.name} gets carries the rules below, and so do its helpers' passports.`}
          </p>
          <div className="mt-1 flex flex-wrap gap-2.5">
            <button
              type="button"
              onClick={() => onEditLimits(agent)}
              className="flex h-10 items-center rounded-[9px] border border-line px-4 text-[14px] font-semibold hover:bg-surface"
            >
              Edit limits
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                void patch(
                  { status: stopped ? "ACTIVE" : "SUSPENDED" },
                  stopped ? `${meta.name} can work again` : `${meta.name} is suspended`
                )
              }
              className={`flex h-10 items-center rounded-[9px] px-4 text-[14px] font-semibold disabled:opacity-60 ${
                stopped ? "bg-ink text-on-ink hover:bg-ink-2" : "border border-line hover:bg-surface"
              }`}
            >
              {stopped ? `Resume ${meta.name}` : `Suspend ${meta.name}`}
            </button>
            {confirmingRemove ? (
              <span className="flex h-10 items-center gap-2 rounded-[9px] border border-block-line bg-block-soft pl-3.5 pr-1.5">
                <span className="text-[13.5px] text-block">
                  Remove {meta.name}
                  {active.length > 0 ? ` and revoke its ${active.length === 1 ? "passport" : `${active.length} passports`}` : ""}?
                </span>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void remove()}
                  className="flex h-7 items-center rounded-[7px] bg-block px-2.5 text-[13px] font-semibold text-white hover:opacity-90 disabled:opacity-60"
                >
                  {busy ? "Removing…" : "Remove"}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmingRemove(false)}
                  className="flex h-7 items-center rounded-[7px] px-2 text-[13px] font-semibold text-muted hover:text-ink"
                >
                  Keep
                </button>
              </span>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmingRemove(true)}
                className="flex h-10 items-center rounded-[9px] border border-line px-4 text-[14px] font-semibold text-muted hover:border-block-line hover:bg-block-soft hover:text-block"
              >
                Remove agent
              </button>
            )}
            {active.length > 0 && (
              <>
                <button
                  type="button"
                  disabled={revokingId !== null}
                  onClick={async () => {
                    for (const p of active) await onFreeze(p.passport_id, false);
                  }}
                  className="flex h-10 items-center rounded-[9px] border border-block-line px-4 text-[14px] font-semibold text-block hover:bg-block-soft disabled:opacity-60"
                >
                  {revokingId ? "Revoking…" : `Revoke ${meta.name}'s passports`}
                </button>
                <button
                  type="button"
                  disabled={revokingId !== null}
                  onClick={async () => {
                    for (const p of active) await onFreeze(p.passport_id, true);
                  }}
                  className="flex h-10 items-center rounded-[9px] bg-block px-4 text-[14px] font-semibold text-white hover:opacity-90 disabled:opacity-60"
                >
                  Revoke &amp; undo actions
                </button>
              </>
            )}
          </div>
        </div>
      </div>

      <div className="mt-10 flex gap-7 border-b border-line text-[14px] font-semibold" role="tablist">
        {(
          [
            ["vault", "Vault access"],
            ["rules", "Endorsements"],
            ["permissions", "Permissions"],
            ["passports", `Passports issued · ${mine.length}`],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            onClick={() => setTab(id)}
            className={`-mb-px border-b-2 pb-3 ${tab === id ? "border-ink text-ink" : "border-transparent text-muted hover:text-ink"}`}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === "vault" && (
        <section className="mt-7 flex max-w-[860px] flex-col gap-4">
          <div className="flex flex-col gap-1">
            <h2 className="text-[20px] font-semibold tracking-[-0.02em]">Vault access</h2>
            <p className="text-[14px] text-muted">
              Which of the keys in your vault {meta.name} may ask for. It never sees the keys, and any
              passport that can spend still needs your approval.
            </p>
          </div>
          <VaultAccessPicker
            agent={agent}
            agentName={meta.name}
            roles={roles}
            vault={vault}
            upstreams={upstreams}
            onSaveCeiling={onSaveCeiling}
          />
        </section>
      )}

      {tab === "rules" && (
        <section className="mt-7 flex max-w-[860px] flex-col gap-4">
          <div className="flex flex-col gap-1">
            <h2 className="text-[20px] font-semibold tracking-[-0.02em]">Endorsements</h2>
            <p className="text-[14px] text-muted">
              Plain-language rules on top of permissions, like &quot;only spend on groceries&quot;. Helpers can get
              stricter rules, never looser ones.
            </p>
          </div>
          <HouseRulesEditor
            agentId={agent.agent_id}
            rules={agent.house_rules ?? []}
            onSaveRules={onSaveHouseRules}
            variant="full"
          />
        </section>
      )}

      {tab === "permissions" && (
        <div className="mt-7 flex max-w-[860px] flex-col gap-9">
          <section className="flex flex-col gap-3">
            <div className="flex items-center justify-between gap-3">
              <span className="text-[12px] font-semibold uppercase tracking-[0.08em] text-muted">Roles</span>
              {!editingRoles && (
                <button
                  type="button"
                  onClick={() => {
                    setPicked(roleIds);
                    setEditingRoles(true);
                  }}
                  className="text-[13px] font-semibold text-ink underline-offset-2 hover:underline"
                >
                  Change roles
                </button>
              )}
            </div>

            {!editingRoles ? (
              <div className="flex flex-wrap items-center gap-1.5">
                {held.length === 0 && <span className="text-[14px] text-muted">No role, so it can do nothing.</span>}
                {held.map((r) => (
                  <span
                    key={r.role_id}
                    title={r.description}
                    className={`rounded-full px-2.5 py-1 text-[13px] font-semibold ${
                      r.mode === "restrict" ? "bg-ask-soft text-ask-ink" : "border border-line"
                    } ${r.active === false ? "line-through opacity-60" : ""}`}
                  >
                    {r.display_name}
                    {r.mode === "restrict" && !/guardrail/i.test(r.display_name) && " · guardrail"}
                    {r.active === false && " · off"}
                  </span>
                ))}
                {agent.ceiling_custom && (
                  <span className="text-[13px] text-muted">· with limits you set yourself</span>
                )}
              </div>
            ) : (
              <div className="flex flex-col gap-4 rounded-[14px] border border-line p-5">
                <RoleChoices
                  legend="What it may do"
                  roles={grantRoles}
                  picked={picked}
                  onToggle={(id) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]))}
                />
                {guardrails.length > 0 && (
                  <RoleChoices
                    legend="Guardrails on top"
                    roles={guardrails}
                    picked={picked}
                    onToggle={(id) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]))}
                  />
                )}
                {(noGrantLeft || (changesGrant && agent.ceiling_custom)) && (
                  <p className="text-[13px] leading-[19px] text-ask-ink">
                    {noGrantLeft
                      ? `Without a role that grants something, ${meta.name} can do nothing.`
                      : `${meta.name} has limits you set yourself. Changing its roles replaces them with what the roles give.`}
                  </p>
                )}
                <div className="flex gap-2.5">
                  <button
                    type="button"
                    disabled={busy || (attach.length === 0 && detach.length === 0)}
                    onClick={async () => {
                      if (await patch({ attach, detach }, `Roles updated for ${meta.name}`)) setEditingRoles(false);
                    }}
                    className="h-10 rounded-[9px] bg-ink px-4 text-[14px] font-semibold text-on-ink hover:bg-ink-2 disabled:opacity-50"
                  >
                    {busy ? "Saving…" : "Save roles"}
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditingRoles(false)}
                    className="h-10 rounded-[9px] border border-line px-4 text-[14px] font-semibold hover:bg-surface"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}
          </section>

          <section className="grid grid-cols-1 gap-x-10 gap-y-6 sm:grid-cols-2">
            <Fact label="Can do">
              <div className="flex flex-wrap gap-1.5">
                {scope.actions.length === 0 && <span className="text-[14px] text-muted">Nothing</span>}
                {scope.actions.map((a) => (
                  <span key={a} className="rounded-full border border-line px-2.5 py-0.5 font-mono text-[12px]">
                    {a}
                  </span>
                ))}
              </div>
            </Fact>
            <Fact label="Where">
              <span className="text-[14px]">
                {scope.allowed_resources.includes("*") ? "Anywhere its services reach" : scope.allowed_resources.join(", ") || "Nowhere yet"}
              </span>
            </Fact>
            <Fact label="Spending limit">
              <span className="text-[14px]">
                {scope.max_spend_cents > 0 ? money(scope.max_spend_cents) : "No spending"}
                {scope.max_spend_per_tx_cents !== undefined && ` · ${money(scope.max_spend_per_tx_cents)} per payment`}
              </span>
            </Fact>
            <Fact label="Asks you">
              <span className="text-[14px]">
                {scope.human_approval_above_cents === undefined
                  ? "Never asks"
                  : scope.human_approval_above_cents === 0
                    ? "Before any spending"
                    : `For payments over ${money(scope.human_approval_above_cents)}`}
              </span>
            </Fact>
            {effective && (
              <>
                <Fact label="Longest passport">
                  <span className="text-[14px]">{minutes(effective.max_ttl_seconds)}</span>
                </Fact>
                <Fact label="Sub-passports">
                  <span className="text-[14px]">
                    {effective.max_delegation_depth > 0
                      ? `Up to ${effective.max_delegation_depth} level${effective.max_delegation_depth === 1 ? "" : "s"} of helpers`
                      : "Can't hand any out"}
                  </span>
                </Fact>
              </>
            )}
            {extras.length > 0 && (
              <Fact label="Other limits">
                <ul className="flex flex-col gap-1 text-[14px]">
                  {extras.map((e) => (
                    <li key={e}>{e}</li>
                  ))}
                </ul>
              </Fact>
            )}
            {abilities.length > 0 && (
              <Fact label="With border control">
                <span className="text-[14px]">It may {abilities.join(", ")}.</span>
              </Fact>
            )}
          </section>

          {agent.ceiling_override && Object.keys(agent.ceiling_override).length > 0 && (
            <section className="flex flex-wrap items-center justify-between gap-3 rounded-[14px] bg-surface px-5 py-4">
              <div className="flex min-w-0 flex-col gap-0.5">
                <span className="text-[14px] font-semibold">Extra restriction</span>
                <span className="text-[13px] text-muted">
                  A tighter limit set on top of its roles: {Object.keys(agent.ceiling_override).join(", ").replace(/_/g, " ")}.
                </span>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => void patch({ ceiling_override: null }, `Extra restriction removed from ${meta.name}`)}
                className="h-9 rounded-[8px] border border-line bg-canvas px-3 text-[13px] font-semibold hover:bg-surface-2 disabled:opacity-60"
              >
                Remove
              </button>
            </section>
          )}

          {tools && (
            <details className="group">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-3 text-[12px] font-semibold uppercase tracking-[0.08em] text-muted hover:text-ink">
                <span>Tools it sees · {tools.allowed.length}</span>
                <span className="normal-case tracking-normal text-[13px] text-ink underline-offset-2 group-open:hidden hover:underline">
                  Show
                </span>
                <span className="hidden normal-case tracking-normal text-[13px] text-ink underline-offset-2 group-open:inline hover:underline">
                  Hide
                </span>
              </summary>
              <div className="mt-3 flex flex-col gap-3">
                {tools.allowed.length === 0 ? (
                  <p className="text-[14px] text-muted">None right now.</p>
                ) : (
                  <ul className="overflow-hidden rounded-[14px] border border-line">
                    {tools.allowed.map((t, i) => (
                      <li
                        key={t.name}
                        className={`flex flex-col gap-0.5 px-5 py-3 sm:flex-row sm:items-baseline sm:gap-4 ${i < tools.allowed.length - 1 ? "border-b border-line" : ""}`}
                      >
                        <span className="w-[220px] shrink-0 truncate font-mono text-[12.5px]">{t.name}</span>
                        <span className="min-w-0 flex-1 text-[13.5px] text-muted">{t.description}</span>
                      </li>
                    ))}
                  </ul>
                )}
                {tools.denied.length > 0 && (
                  <div className="flex flex-col gap-1.5 text-[13px] text-muted">
                    <span className="font-medium">
                      {tools.denied.length} tool{tools.denied.length === 1 ? " is" : "s are"} hidden from it
                    </span>
                    <ul className="flex flex-col gap-1.5">
                      {tools.denied.map((d) => (
                        <li key={d.tool.name}>
                          <span className="font-mono text-[12px] text-ink">{d.tool.name}</span> · {d.reason}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            </details>
          )}
        </div>
      )}

      {tab === "passports" && (
        <section className="mt-7 max-w-[860px]">
          {mine.length === 0 ? (
            <p className="text-[14px] text-muted">No passports yet. {meta.name} gets one the first time it asks for a task.</p>
          ) : (
            <ul className="overflow-hidden rounded-[14px] border border-line">
              {mine.map((p, i) => (
                <li key={p.passport_id} className={i < mine.length - 1 ? "border-b border-line" : ""}>
                  <button
                    type="button"
                    onClick={() => onInspectPassport(p)}
                    className="flex w-full items-center gap-4 px-5 py-4 text-left hover:bg-surface"
                  >
                    <span className="w-[120px] shrink-0 font-mono text-[12px] text-muted">{passportNumberFor(p.passport_id)}</span>
                    <span className="min-w-0 flex-1 truncate text-[14px]">{p.mandate_intent}</span>
                    <span
                      className={`shrink-0 text-[12px] font-semibold ${
                        p.status === "ACTIVE" ? "text-ink" : p.status === "EXPIRED" ? "text-muted" : "text-block"
                      }`}
                    >
                      {p.status === "ACTIVE" ? "Active" : p.status === "EXPIRED" ? "Expired" : p.status === "QUARANTINED" ? "Suspended" : "Revoked"}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}

function RoleChoices({
  legend,
  roles,
  picked,
  onToggle,
}: {
  legend: string;
  roles: AgentRole[];
  picked: string[];
  onToggle: (roleId: string) => void;
}) {
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="pb-2 text-[13px] font-semibold">{legend}</legend>
      {roles.map((r) => (
        <label key={r.role_id} className="flex cursor-pointer items-start gap-3 rounded-[9px] px-2 py-1.5 hover:bg-surface">
          <input
            type="checkbox"
            checked={picked.includes(r.role_id)}
            onChange={() => onToggle(r.role_id)}
            className="mt-[3px] h-4 w-4 shrink-0 accent-[#0B0B0C]"
          />
          <span className="flex min-w-0 flex-col">
            <span className="text-[14px] font-medium">
              {r.display_name}
              {r.active === false && <span className="font-normal text-muted"> · switched off</span>}
            </span>
            <span className="text-[13px] leading-[18px] text-muted">{r.description}</span>
          </span>
        </label>
      ))}
    </fieldset>
  );
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-2">
      <span className="text-[12px] font-semibold uppercase tracking-[0.08em] text-muted">{label}</span>
      {children}
    </div>
  );
}
