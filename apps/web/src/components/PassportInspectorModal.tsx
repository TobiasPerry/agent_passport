"use client";

import { useEffect, useMemo, useState } from "react";
import {
  Check,
  ChevronRight,
  Copy,
  Download,
  FileKey2,
  ShieldAlert,
  ShieldCheck,
  X,
} from "lucide-react";
import type { AgentPassport, PassportUsage } from "@agent-passport/contracts";

interface PassportInspectorModalProps {
  passport: AgentPassport | null;
  allPassports: AgentPassport[];
  passportUsage?: Record<string, PassportUsage>;
  taintedPassportIds?: string[];
  rootPrincipal: string;
  rootPubkey: string;
  onClose: () => void;
}

function buildAncestorChain(
  leaf: AgentPassport,
  allPassports: AgentPassport[]
): AgentPassport[] {
  const byId = new Map(allPassports.map((p) => [p.passport_id, p]));
  const chain: AgentPassport[] = [];
  const seen = new Set<string>();
  let current: AgentPassport | undefined = leaf;

  while (current && !seen.has(current.passport_id)) {
    seen.add(current.passport_id);
    chain.unshift(current);
    if (current.parent_passport) {
      current = current.parent_passport;
    } else if (current.parent_passport_id) {
      current = byId.get(current.parent_passport_id);
    } else {
      current = undefined;
    }
  }
  return chain;
}

function formatTimestamp(ms: number): string {
  return new Date(ms).toLocaleTimeString("en-US", {
    hour12: false,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function formatUsd(cents: number): string {
  return `$${(cents / 100).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function PassportInspectorModal({
  passport,
  allPassports,
  passportUsage = {},
  taintedPassportIds = [],
  rootPrincipal,
  rootPubkey,
  onClose,
}: PassportInspectorModalProps) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Reset hop selection whenever a different passport is inspected
  useEffect(() => {
    setSelectedId(passport?.passport_id ?? null);
  }, [passport?.passport_id]);

  const chain = useMemo(() => {
    if (!passport) return [];
    return buildAncestorChain(passport, allPassports);
  }, [passport, allPassports]);

  if (!passport) return null;

  const activeHop =
    chain.find((p) => p.passport_id === selectedId) ?? passport;
  const activeUsage = passportUsage[activeHop.passport_id];
  const isTainted = taintedPassportIds.includes(activeHop.passport_id);

  const handleDownloadArtifact = async () => {
    try {
      const res = await fetch(
        `/api/policy/verify-artifact?passport_id=${encodeURIComponent(activeHop.passport_id)}`
      );
      if (!res.ok) return;
      const json = await res.text();
      const blob = new Blob([json], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${activeHop.passport_id}.passport.signed.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch {
      // ignore download failures
    }
  };
  const activeDepth = Math.max(
    1,
    chain.findIndex((p) => p.passport_id === activeHop.passport_id) + 1
  );

  const jsonPayload = JSON.stringify(activeHop, null, 2);

  const copyText = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(id);
      setTimeout(() => setCopiedKey((prev) => (prev === id ? null : prev)), 1800);
    } catch {
      // Ignore clipboard failures
    }
  };

  const statusTone =
    activeHop.status === "ACTIVE"
      ? "text-ink border-line bg-surface"
      : activeHop.status === "QUARANTINED" || activeHop.status === "REVOKED"
        ? "text-block border-block-line bg-block-soft"
        : "text-muted border-line bg-surface";

  const panel = "rounded-[12px] border border-line bg-surface p-3.5";
  const label = "text-[12px] text-muted";

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink/30 p-4"
      onClick={onClose}
    >
      <div
        className="flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-[18px] border border-line bg-canvas text-ink shadow-[0_24px_60px_-20px_rgba(11,11,12,0.35)]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-line px-6 py-5">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <FileKey2 className="h-4 w-4 text-muted" />
              <h2 className="text-[17px] font-semibold tracking-[-0.02em] text-ink">
                Signed passport proof
              </h2>
              <span
                className={`rounded-full border px-2 py-0.5 font-mono text-[11px] font-medium uppercase tracking-[0.04em] ${statusTone}`}
              >
                {activeHop.status}
              </span>
            </div>
            <p className="mt-1 text-[13px] text-muted">
              The cryptographic record behind this pass, signed by your Vault.
            </p>
            <p className="mt-1 truncate font-mono text-[12px] text-faint">
              {activeHop.passport_id} · Depth {activeDepth} · Subject {activeHop.subject_agent_id}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-[9px] border border-transparent p-1.5 text-muted transition-colors hover:border-line hover:bg-surface hover:text-ink"
            aria-label="Close cryptographic inspector"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Chain of Trust Breadcrumb */}
        <div className="flex flex-wrap items-center gap-1.5 border-b border-line bg-surface px-6 py-3 text-[12px]">
          <span className="mr-1 text-[12px] text-muted">Chain of trust</span>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-canvas px-2.5 py-0.5 font-mono text-[11.5px] text-muted">
            <ShieldCheck className="h-3 w-3 text-ink" />
            root:{rootPrincipal}
          </span>
          {chain.map((hop) => {
            const isSelected = hop.passport_id === activeHop.passport_id;
            return (
              <div key={hop.passport_id} className="flex items-center gap-1.5">
                <ChevronRight className="h-3.5 w-3.5 text-faint" />
                <button
                  type="button"
                  onClick={() => setSelectedId(hop.passport_id)}
                  className={`rounded-full border px-2.5 py-0.5 font-mono text-[11.5px] transition-colors ${
                    isSelected
                      ? "border-ink bg-ink font-medium text-on-ink"
                      : "border-line bg-canvas text-ink hover:border-line-strong hover:bg-surface"
                  }`}
                >
                  {hop.passport_id}
                </button>
              </div>
            );
          })}
        </div>

        {/* Body */}
        <div className="flex-1 space-y-4 overflow-y-auto px-6 py-5">
          {/* Signed Mandate Intent */}
          <div className={panel}>
            <div className={`flex flex-wrap items-center justify-between gap-2 ${label}`}>
              <span>What this pass allows (signed)</span>
              <span className="font-mono text-faint">
                {formatTimestamp(activeHop.issued_at)} to{" "}
                {formatTimestamp(activeHop.expires_at)}
              </span>
            </div>
            <p className="mt-1.5 text-[14px] leading-[1.5] text-ink">
              &ldquo;{activeHop.mandate_intent}&rdquo;
            </p>
            {activeHop.house_rules && activeHop.house_rules.length > 0 && (
              <div className="mt-3 border-t border-line pt-2.5">
                <div className={label}>Signed house rules</div>
                <ul className="mt-1 space-y-1 text-[13px] text-ink">
                  {activeHop.house_rules.map((r, i) => (
                    <li key={i}>• {r}</li>
                  ))}
                </ul>
              </div>
            )}
            {(activeUsage || isTainted) && (
              <div className="mt-3 flex flex-wrap gap-2 border-t border-line pt-2.5 font-mono text-[11.5px] text-muted">
                {activeUsage && (
                  <span>
                    Usage: {activeUsage.calls} call(s) · {formatUsd(activeUsage.spent_cents)} spent
                  </span>
                )}
                {isTainted && (
                  <span className="rounded-full bg-ask-soft px-2 py-0.5 text-ask-ink">
                    Proxy taint active
                  </span>
                )}
              </div>
            )}
          </div>

          {/* Cryptographic Coordinates */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className={panel}>
              <div className={label}>Issuer</div>
              <div className="mt-1 truncate font-mono text-[12.5px] text-ink">
                {activeHop.issuer_id}
              </div>
              <div className={`mt-2.5 ${label}`}>Root authority public key</div>
              <div className="mt-0.5 truncate font-mono text-[12px] text-muted">
                {rootPubkey}
              </div>
            </div>

            <div className={panel}>
              <div className={label}>Agent</div>
              <div className="mt-1 truncate font-mono text-[12.5px] text-ink">
                {activeHop.subject_agent_id}
              </div>
              <div className={`mt-2.5 ${label}`}>Spending limit</div>
              <div className="mt-0.5 font-mono text-[12.5px] tabular-nums text-ink">
                {formatUsd(activeHop.scope.max_spend_cents)}
                {activeHop.scope.human_approval_above_cents !== undefined && (
                  <span className="ml-2 text-ask-ink">
                    (asks you above {formatUsd(activeHop.scope.human_approval_above_cents)})
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Ed25519 Signature */}
          <div className={panel}>
            <div className="flex items-center justify-between gap-2">
              <div className={`flex items-center gap-1.5 ${label}`}>
                {activeHop.status === "ACTIVE" ? (
                  <ShieldCheck className="h-3.5 w-3.5 text-ink" />
                ) : (
                  <ShieldAlert className="h-3.5 w-3.5 text-block" />
                )}
                <span>Ed25519 signature (canonical payload)</span>
              </div>
              <button
                type="button"
                onClick={() => copyText("sig", activeHop.signature)}
                className="inline-flex items-center gap-1 text-[12px] text-muted transition-colors hover:text-ink"
              >
                {copiedKey === "sig" ? (
                  <>
                    <Check className="h-3 w-3 text-ink" />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3 w-3" />
                    <span>Copy</span>
                  </>
                )}
              </button>
            </div>
            <div className="mt-1.5 break-all font-mono text-[11.5px] leading-[1.55] text-ink">
              {activeHop.signature}
            </div>
          </div>

          {/* Signed Canonical JSON */}
          <div>
            <div className="mb-2 flex items-center justify-between">
              <span className="text-[13px] font-medium text-ink">
                Full signed passport (JSON)
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void handleDownloadArtifact()}
                  className="inline-flex items-center gap-1.5 rounded-[9px] border border-line bg-canvas px-2.5 py-1 text-[12px] font-medium text-ink transition-colors hover:bg-surface"
                >
                  <Download className="h-3 w-3 text-muted" />
                  <span>Signed artifact</span>
                </button>
                <button
                  type="button"
                  onClick={() => copyText("json", jsonPayload)}
                  className="inline-flex items-center gap-1.5 rounded-[9px] border border-line bg-canvas px-2.5 py-1 text-[12px] font-medium text-ink transition-colors hover:bg-surface"
                >
                  {copiedKey === "json" ? (
                    <>
                      <Check className="h-3 w-3 text-ink" />
                      <span>Copied JSON</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3 w-3" />
                      <span>Copy JSON</span>
                    </>
                  )}
                </button>
              </div>
            </div>
            <pre className="max-h-[240px] overflow-auto rounded-[12px] border border-line bg-surface p-3.5 font-mono text-[11.5px] leading-[1.6] text-ink">
              <code>{jsonPayload}</code>
            </pre>
          </div>
        </div>
      </div>
    </div>
  );
}
