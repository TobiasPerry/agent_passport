"use client";

import { useMemo, useState } from "react";
import {
  Check,
  ChevronRight,
  Copy,
  FileKey2,
  ShieldAlert,
  ShieldCheck,
  X,
} from "lucide-react";
import type { AgentPassport } from "@agent-passport/contracts";

// OWNED BY: DEV 3 (see DEV3_MISSION_CONTROL.md)

interface PassportInspectorModalProps {
  passport: AgentPassport | null;
  allPassports: AgentPassport[];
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
  rootPrincipal,
  rootPubkey,
  onClose,
}: PassportInspectorModalProps) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const chain = useMemo(() => {
    if (!passport) return [];
    return buildAncestorChain(passport, allPassports);
  }, [passport, allPassports]);

  if (!passport) return null;

  const activeHop =
    chain.find((p) => p.passport_id === selectedId) ?? passport;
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
      ? "text-emerald-400 border-emerald-500/40 bg-emerald-500/10"
      : activeHop.status === "QUARANTINED"
        ? "text-red-400 border-red-500/50 bg-red-500/10"
        : activeHop.status === "REVOKED"
          ? "text-red-300 border-red-500/30 bg-red-950/30"
          : "text-[#A1A1A1] border-[#2E2E2E] bg-[#171717]";

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
      onClick={onClose}
    >
      <div
        className="flex max-h-[88vh] w-full max-w-2xl flex-col rounded-[8px] border border-[#2E2E2E] bg-[#0A0A0A] text-[#EDEDED]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between border-b border-[#2E2E2E] px-5 py-4">
          <div>
            <div className="flex items-center gap-2">
              <FileKey2 className="h-4 w-4 text-[#A1A1A1]" />
              <h2 className="text-[16px] font-medium tracking-[-0.02em] text-[#EDEDED]">
                Cryptographic Passport Inspector
              </h2>
              <span
                className={`rounded-[4px] border px-1.5 py-0.5 font-mono text-[11px] font-medium ${statusTone}`}
              >
                {activeHop.status}
              </span>
            </div>
            <p className="mt-1 font-mono text-[12px] text-[#A1A1A1]">
              {activeHop.passport_id} · Depth {activeDepth} · Subject {activeHop.subject_agent_id}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-[6px] border border-transparent p-1.5 text-[#A1A1A1] transition-colors hover:border-[#2E2E2E] hover:bg-[#171717] hover:text-[#EDEDED]"
            aria-label="Close cryptographic inspector"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Chain of Trust Breadcrumb */}
        <div className="flex flex-wrap items-center gap-1.5 border-b border-[#2E2E2E] bg-[#000000] px-5 py-2.5 text-[12px]">
          <span className="inline-flex items-center gap-1.5 rounded-[4px] border border-[#2E2E2E] bg-[#0A0A0A] px-2 py-0.5 font-mono text-[11px] text-[#A1A1A1]">
            <ShieldCheck className="h-3 w-3 text-emerald-400" />
            root:{rootPrincipal}
          </span>
          {chain.map((hop) => {
            const isSelected = hop.passport_id === activeHop.passport_id;
            return (
              <div key={hop.passport_id} className="flex items-center gap-1.5">
                <ChevronRight className="h-3.5 w-3.5 text-[#666666]" />
                <button
                  type="button"
                  onClick={() => setSelectedId(hop.passport_id)}
                  className={`rounded-[4px] border px-2 py-0.5 font-mono text-[11px] transition-colors ${
                    isSelected
                      ? "border-[#EDEDED] bg-[#EDEDED] font-medium text-[#000000]"
                      : "border-[#2E2E2E] bg-[#111111] text-[#EDEDED] hover:border-[#444444]"
                  }`}
                >
                  {hop.passport_id}
                </button>
              </div>
            );
          })}
        </div>

        {/* Body */}
        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          {/* Signed Mandate Intent */}
          <div className="rounded-[6px] border border-[#2E2E2E] bg-[#000000] p-3.5">
            <div className="flex items-center justify-between text-[11px] text-[#A1A1A1]">
              <span>Signed Trusted Mandate Intent</span>
              <span className="font-mono">
                {formatTimestamp(activeHop.issued_at)} to{" "}
                {formatTimestamp(activeHop.expires_at)}
              </span>
            </div>
            <p className="mt-1.5 text-[13px] leading-[1.5] text-[#EDEDED]">
              &ldquo;{activeHop.mandate_intent}&rdquo;
            </p>
          </div>

          {/* Cryptographic Coordinates */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="rounded-[6px] border border-[#2E2E2E] bg-[#000000] p-3">
              <div className="text-[11px] text-[#A1A1A1]">Issuer</div>
              <div className="mt-1 truncate font-mono text-[12px] text-[#EDEDED]">
                {activeHop.issuer_id}
              </div>
              <div className="mt-2 text-[11px] text-[#A1A1A1]">
                Root Authority Pubkey
              </div>
              <div className="mt-0.5 truncate font-mono text-[11px] text-[#A1A1A1]">
                {rootPubkey}
              </div>
            </div>

            <div className="rounded-[6px] border border-[#2E2E2E] bg-[#000000] p-3">
              <div className="text-[11px] text-[#A1A1A1]">
                Subject Agent &amp; Pubkey
              </div>
              <div className="mt-1 truncate font-mono text-[12px] text-[#EDEDED]">
                {activeHop.subject_agent_id}
              </div>
              <div className="mt-2 text-[11px] text-[#A1A1A1]">
                Max Spend Cap
              </div>
              <div className="mt-0.5 font-mono text-[12px] tabular-nums text-[#EDEDED]">
                {formatUsd(activeHop.scope.max_spend_cents)}
                {activeHop.scope.human_approval_above_cents !== undefined && (
                  <span className="ml-2 text-amber-400">
                    (HITL &gt; {formatUsd(activeHop.scope.human_approval_above_cents)})
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Ed25519 Signature */}
          <div className="rounded-[6px] border border-[#2E2E2E] bg-[#000000] p-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-[11px] text-[#A1A1A1]">
                {activeHop.status === "ACTIVE" ? (
                  <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
                ) : (
                  <ShieldAlert className="h-3.5 w-3.5 text-red-400" />
                )}
                <span>Ed25519 Signature (Canonical Payload)</span>
              </div>
              <button
                type="button"
                onClick={() => copyText("sig", activeHop.signature)}
                className="inline-flex items-center gap-1 text-[11px] text-[#A1A1A1] hover:text-[#EDEDED]"
              >
                {copiedKey === "sig" ? (
                  <>
                    <Check className="h-3 w-3 text-emerald-400" />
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
            <div className="mt-1.5 break-all font-mono text-[11px] leading-[1.5] text-[#EDEDED]">
              {activeHop.signature}
            </div>
          </div>

          {/* Signed Canonical JSON */}
          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <span className="text-[12px] font-medium text-[#EDEDED]">
                Full Signed Passport JSON
              </span>
              <button
                type="button"
                onClick={() => copyText("json", jsonPayload)}
                className="inline-flex items-center gap-1.5 rounded-[6px] border border-[#2E2E2E] bg-[#111111] px-2.5 py-1 text-[11px] font-medium text-[#EDEDED] hover:bg-[#171717]"
              >
                {copiedKey === "json" ? (
                  <>
                    <Check className="h-3 w-3 text-emerald-400" />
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
            <pre className="max-h-[240px] overflow-auto rounded-[6px] border border-[#2E2E2E] bg-[#000000] p-3.5 font-mono text-[11px] leading-[1.55] text-[#EDEDED]">
              <code>{jsonPayload}</code>
            </pre>
          </div>
        </div>
      </div>
    </div>
  );
}
