"use client";

import { useState } from "react";
import type { AgentRole } from "@agent-passport/contracts";

interface ConsentFormProps {
  requestId: string;
  consentToken: string;
  isDcr?: boolean;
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
  consentToken,
  isDcr = false,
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
  const [needsSignIn, setNeedsSignIn] = useState(false);

  const selectedRole = roles.find((r) => r.role_id === roleId);

  async function handleDecision(action: "approve" | "deny") {
    setSubmitting(true);
    setError(null);
    setNeedsSignIn(false);
    try {
      const res = await fetch("/api/oauth/authorize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          action === "approve"
            ? {
                action: "approve",
                request_id: requestId,
                consent_token: consentToken,
                role_id: roleId,
                mandate_intent: mandateIntent,
              }
            : { action: "deny", request_id: requestId }
        ),
      });
      const data = (await res.json()) as {
        redirect_url?: string;
        error?: string;
        error_description?: string;
      };
      if (!res.ok || !data.redirect_url) {
        if (res.status === 401) setNeedsSignIn(true);
        setError(data.error_description || data.error || "Authorization failed");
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
      <div className="rounded-[14px] border border-line bg-surface p-4">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted">
            {isDcr ? "Registered OAuth Client (DCR)" : "Verified CIMD Client Identity"}
          </span>
          <span className="rounded-full border border-line bg-canvas px-2.5 py-0.5 font-mono text-[11px] text-ink">
            {authMethod}
          </span>
        </div>
        <div className="mt-2 text-[16px] font-semibold text-ink">
          {clientName}
        </div>
        <div className="mt-1 break-all font-mono text-[12px] text-muted">
          {clientId}
        </div>
        <div className="mt-2.5 flex flex-wrap gap-1.5 text-[11.5px] text-muted">
          <span className="rounded-[7px] border border-line bg-canvas px-2 py-0.5">
            Domain: <strong className="font-medium text-ink">{clientDomain}</strong>
          </span>
          <span className="rounded-[7px] border border-line bg-canvas px-2 py-0.5">
            Resource: <strong className="font-medium text-ink">{resource}</strong>
          </span>
          <span className="rounded-[7px] border border-line bg-canvas px-2 py-0.5">
            Scope: <strong className="font-medium text-ink">{requestedScope}</strong>
          </span>
        </div>
      </div>

      <div className="space-y-2">
        <label className="block text-[12px] font-semibold uppercase tracking-[0.08em] text-muted">
          Assign Agent Role (Ceiling Policy)
        </label>
        <select
          value={roleId}
          onChange={(e) => setRoleId(e.target.value)}
          disabled={submitting}
          className="h-10 w-full rounded-[10px] border border-line bg-canvas px-3 text-[13.5px] text-ink focus:border-ink focus:outline-none"
        >
          {roles.map((r) => (
            <option key={r.role_id} value={r.role_id}>
              {r.display_name} [{r.autonomy_level}] — Max $
              {(r.ceiling_scope.max_spend_cents / 100).toFixed(2)}
            </option>
          ))}
        </select>

        {selectedRole && (
          <div className="space-y-2 rounded-[12px] border border-line bg-surface p-3.5 text-[12.5px] text-muted">
            <p>{selectedRole.description}</p>
            <div className="flex flex-wrap gap-1.5 pt-0.5">
              {selectedRole.ceiling_scope.actions.map((a) => (
                <span
                  key={a}
                  className="rounded-full border border-line bg-canvas px-2 py-0.5 font-mono text-[11px] text-ink"
                >
                  {a}
                </span>
              ))}
              <span className="rounded-full border border-ask/30 bg-ask-soft px-2 py-0.5 font-mono text-[11px] text-ask-ink">
                Max Spend: $
                {(selectedRole.ceiling_scope.max_spend_cents / 100).toFixed(2)}
              </span>
              <span className="rounded-full border border-line bg-canvas px-2 py-0.5 font-mono text-[11px] text-muted">
                TTL: {Math.round(selectedRole.max_ttl_seconds / 60)}m
              </span>
            </div>
          </div>
        )}
      </div>

      <div className="space-y-2">
        <label className="block text-[12px] font-semibold uppercase tracking-[0.08em] text-muted">
          What is this agent for?
        </label>
        <input
          type="text"
          placeholder={selectedRole?.description}
          value={mandateIntent}
          onChange={(e) => setMandateIntent(e.target.value)}
          disabled={submitting}
          className="h-10 w-full rounded-[10px] border border-line bg-canvas px-3 text-[13.5px] text-ink focus:border-ink focus:outline-none"
        />
        <p className="text-[12px] text-muted">
          Anything it does outside this is blocked or sent to you. Leave it empty to use the role&apos;s description.
        </p>
      </div>

      {error && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-block-line bg-block-soft px-3.5 py-2.5 text-[12.5px] text-block">
          <span>{error}</span>
          {needsSignIn && (
            <a
              href="/login"
              className="rounded-[7px] bg-ink px-2.5 py-1 text-[12px] font-semibold text-on-ink hover:bg-ink-2"
            >
              Sign in
            </a>
          )}
        </div>
      )}

      <div className="flex items-center justify-end gap-2.5 border-t border-line pt-4">
        <button
          type="button"
          disabled={submitting}
          onClick={() => handleDecision("deny")}
          className="h-10 rounded-[10px] border border-line bg-canvas px-4 text-[13.5px] font-medium text-ink hover:bg-surface disabled:opacity-50"
        >
          Deny
        </button>
        <button
          type="button"
          disabled={submitting}
          onClick={() => handleDecision("approve")}
          className="h-10 rounded-[10px] bg-ink px-4 text-[13.5px] font-semibold text-on-ink hover:bg-ink-2 disabled:opacity-50"
        >
          {submitting ? "Authorizing..." : "Approve & Mint Passport"}
        </button>
      </div>
    </div>
  );
}
