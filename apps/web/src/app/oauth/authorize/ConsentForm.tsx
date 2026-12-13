"use client";

import { useState } from "react";
import type { AgentRole } from "@agent-passport/contracts";

interface ConsentFormProps {
  requestId: string;
  clientName: string;
  clientDomain: string;
  clientId: string;
  authMethod: string;
  resource: string;
  requestedScope: string;
  defaultRoleId: string;
  roles: AgentRole[];
}

export function ConsentForm({
  requestId,
  clientName,
  clientDomain,
  clientId,
  authMethod,
  resource,
  requestedScope,
  defaultRoleId,
  roles,
}: ConsentFormProps) {
  const [roleId, setRoleId] = useState(
    roles.some((r) => r.role_id === defaultRoleId)
      ? defaultRoleId
      : roles[0]?.role_id ?? "observer"
  );
  const [mandateIntent, setMandateIntent] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const selectedRole = roles.find((r) => r.role_id === roleId);

  async function handleDecision(action: "approve" | "deny") {
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch("/api/oauth/authorize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          action === "approve"
            ? {
                action: "approve",
                request_id: requestId,
                role_id: roleId,
                mandate_intent: mandateIntent,
              }
            : { action: "deny", request_id: requestId }
        ),
      });
      const data = (await res.json()) as {
        redirect_url?: string;
        error_description?: string;
      };
      if (!res.ok || !data.redirect_url) {
        setError(data.error_description || "Authorization failed");
        setSubmitting(false);
        return;
      }
      window.location.href = data.redirect_url;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Network error");
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-5">
      <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-4">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold uppercase tracking-wider text-emerald-400">
            Verified CIMD Client Identity
          </span>
          <span className="rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-0.5 font-mono text-[11px] text-emerald-300">
            {authMethod}
          </span>
        </div>
        <div className="mt-2 text-base font-semibold text-white">
          {clientName}
        </div>
        <div className="mt-1 font-mono text-xs text-zinc-400 break-all">
          {clientId}
        </div>
        <div className="mt-2 flex flex-wrap gap-2 text-[11px] text-zinc-400">
          <span className="rounded bg-zinc-800 px-2 py-0.5">
            Domain: <strong className="text-zinc-200">{clientDomain}</strong>
          </span>
          <span className="rounded bg-zinc-800 px-2 py-0.5">
            Resource (RFC 8707):{" "}
            <strong className="text-zinc-200">{resource}</strong>
          </span>
          <span className="rounded bg-zinc-800 px-2 py-0.5">
            Requested Scope:{" "}
            <strong className="text-zinc-200">{requestedScope}</strong>
          </span>
        </div>
      </div>

      <div className="space-y-2">
        <label className="block text-xs font-semibold uppercase tracking-wider text-zinc-400">
          Assign Agent Role (Ceiling Policy)
        </label>
        <select
          value={roleId}
          onChange={(e) => setRoleId(e.target.value)}
          disabled={submitting}
          className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2.5 text-sm text-zinc-100 focus:border-emerald-500 focus:outline-none"
        >
          {roles.map((r) => (
            <option key={r.role_id} value={r.role_id}>
              {r.display_name} [{r.autonomy_level}] — Max $
              {(r.ceiling_scope.max_spend_cents / 100).toFixed(2)}
            </option>
          ))}
        </select>

        {selectedRole && (
          <div className="rounded-lg border border-zinc-800 bg-zinc-950/70 p-3 text-xs text-zinc-300 space-y-1.5">
            <p className="text-zinc-400">{selectedRole.description}</p>
            <div className="flex flex-wrap gap-1.5 pt-1">
              {selectedRole.ceiling_scope.actions.map((a) => (
                <span
                  key={a}
                  className="rounded border border-zinc-700 bg-zinc-900 px-2 py-0.5 font-mono text-[11px] text-emerald-300"
                >
                  {a}
                </span>
              ))}
              <span className="rounded border border-zinc-700 bg-zinc-900 px-2 py-0.5 font-mono text-[11px] text-amber-300">
                Max Spend: $
                {(selectedRole.ceiling_scope.max_spend_cents / 100).toFixed(2)}
              </span>
              <span className="rounded border border-zinc-700 bg-zinc-900 px-2 py-0.5 font-mono text-[11px] text-sky-300">
                TTL: {Math.round(selectedRole.max_ttl_seconds / 60)}m
              </span>
            </div>
          </div>
        )}
      </div>

      <div className="space-y-2">
        <label className="block text-xs font-semibold uppercase tracking-wider text-zinc-400">
          What is this agent for?
        </label>
        <input
          type="text"
          placeholder={selectedRole?.description}
          value={mandateIntent}
          onChange={(e) => setMandateIntent(e.target.value)}
          disabled={submitting}
          className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 focus:border-emerald-500 focus:outline-none"
        />
        <p className="text-xs text-zinc-400">
          Anything it does outside this is blocked or sent to you. Leave it empty to use the role&apos;s description.
        </p>
      </div>

      {error && (
        <div className="rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-300">
          {error}
        </div>
      )}

      <div className="flex items-center justify-end gap-3 pt-2">
        <button
          type="button"
          disabled={submitting}
          onClick={() => handleDecision("deny")}
          className="rounded-lg border border-zinc-700 bg-zinc-900 px-4 py-2 text-sm font-medium text-zinc-300 hover:bg-zinc-800 disabled:opacity-50"
        >
          Deny
        </button>
        <button
          type="button"
          disabled={submitting}
          onClick={() => handleDecision("approve")}
          className="rounded-lg bg-emerald-500 px-4 py-2 text-sm font-semibold text-zinc-950 hover:bg-emerald-400 disabled:opacity-50"
        >
          {submitting ? "Authorizing..." : "Approve & Mint Passport"}
        </button>
      </div>
    </div>
  );
}
