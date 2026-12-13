"use client";

import { useState } from "react";
import { ArrowRight, CheckCircle2, KeyRound, RotateCcw, ShieldOff } from "lucide-react";
import { PassportCover } from "@/components/passports/PassportCover";

const VAULT_SECRETS = [
  { name: "GitHub PAT", detail: "ghp_••••9a4f" },
  { name: "Pagos Wallet", detail: "$1,000.00 balance" },
  { name: "Slack Bot", detail: "xoxb-••••41e2" },
  { name: "Linear & Vercel", detail: "Server-only tokens" },
  { name: "MCP Upstreams", detail: "OAuth 2.1 + Bearer" },
];

export function DelegationFlowSection() {
  const [revoked, setRevoked] = useState(false);

  return (
    <div className="rounded-[22px] border border-line bg-surface/65 p-5 sm:p-8">
      {/* Header bar with live Kill Switch trigger */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-line pb-5">
        <div>
          <span className="font-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-muted">
            MATHEMATICAL ATTENUATION · ROOT ⊇ P_A ⊇ P_A_B
          </span>
          <h3 className="mt-1 text-[22px] font-semibold tracking-[-0.025em] text-ink sm:text-[26px]">
            Every hop can only shrink permissions. One tap kills the whole tree.
          </h3>
        </div>

        <button
          type="button"
          onClick={() => setRevoked((v) => !v)}
          className={`inline-flex h-[42px] shrink-0 items-center gap-2 rounded-[10px] px-4 text-[13.5px] font-semibold transition-all ${
            revoked
              ? "border border-line-strong bg-canvas text-ink hover:bg-surface-2"
              : "bg-block text-white shadow-[0_10px_24px_-12px_rgba(180,65,47,0.75)] hover:opacity-92"
          }`}
        >
          {revoked ? (
            <>
              <RotateCcw className="h-4 w-4" />
              Restore active chain
            </>
          ) : (
            <>
              <ShieldOff className="h-4 w-4" />
              Trigger Kill Switch &amp; Undo
            </>
          )}
        </button>
      </div>

      {/* 3-Node Chain Diagram */}
      <div className="mt-8 grid grid-cols-1 items-stretch gap-5 lg:grid-cols-[1fr_auto_1fr_auto_1fr] lg:gap-3">
        {/* Node 0: Central Access Keys Vault */}
        <div className="flex flex-col justify-between rounded-[16px] border border-line bg-canvas p-5">
          <div>
            <div className="flex items-center justify-between">
              <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-muted">
                00 · ROOT VAULT
              </span>
              <span className="inline-flex items-center gap-1 rounded-full border border-line bg-surface px-2 py-0.5 font-mono text-[10px] font-medium text-ink">
                <KeyRound className="h-2.5 w-2.5" />
                root:tobias
              </span>
            </div>
            <h4 className="mt-2.5 text-[17px] font-semibold tracking-[-0.015em]">
              Access Keys Vault
            </h4>
            <p className="mt-1 text-[13px] leading-5 text-muted">
              Holds real tokens &amp; payment rails server-side. Signs root passports with
              Ed25519; raw keys never leave.
            </p>

            <div className="mt-4 divide-y divide-line rounded-[11px] border border-line bg-surface/60">
              {VAULT_SECRETS.map((s) => (
                <div
                  key={s.name}
                  className="flex items-center justify-between px-3 py-2 text-[12px]"
                >
                  <span className="font-medium text-ink">{s.name}</span>
                  <span className="font-mono text-[11px] text-muted">{s.detail}</span>
                </div>
              ))}
            </div>
          </div>

          <div className="mt-4 flex items-center justify-between border-t border-line pt-3 font-mono text-[10.5px] text-muted">
            <span>EXPOSED TO AGENTS</span>
            <span className="font-semibold text-ink">0 SECRETS</span>
          </div>
        </div>

        {/* Connector 1 */}
        <ChainConnector label="MINT P_A" severed={revoked} />

        {/* Node 1: Primary Passport P_A */}
        <div
          className={`flex flex-col justify-between rounded-[16px] border p-5 transition-colors duration-300 ${
            revoked ? "border-block-line bg-[#fcf7f6]" : "border-line bg-canvas"
          }`}
        >
          <div>
            <div className="flex items-center justify-between">
              <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-muted">
                01 · PRIMARY PASSPORT
              </span>
              <span
                className={`rounded-full px-2 py-0.5 font-mono text-[10px] font-semibold ${
                  revoked
                    ? "bg-block-soft text-block"
                    : "bg-ok-soft text-ok"
                }`}
              >
                {revoked ? "REVOKED" : "ACTIVE · 60M"}
              </span>
            </div>

            <div className="mt-4 flex justify-center">
              <div className="relative">
                <PassportCover
                  agentId="muse"
                  displayName="Muse"
                  number="AP-2026-0419"
                  state={revoked ? "revoked" : "valid"}
                  width={158}
                />
              </div>
            </div>

            <div className="mt-4 space-y-1.5">
              <ScopeRow
                label="GitHub"
                value="read_repo, create_issue"
                struck={revoked}
              />
              <ScopeRow
                label="Pagos"
                value="≤ $200 (ask > $100)"
                struck={revoked}
              />
              <ScopeRow
                label="Denied"
                value="delete_repo, open_pr"
                muted
              />
            </div>
          </div>

          <div className="mt-4 border-t border-line pt-3 font-mono text-[10.5px] text-muted">
            Signed by <span className="text-ink">root:tobias</span>
          </div>
        </div>

        {/* Connector 2 */}
        <ChainConnector label="P_A_B ⊆ P_A" severed={revoked} />

        {/* Node 2: Delegated Sub-Passport P_A_B */}
        <div
          className={`flex flex-col justify-between rounded-[16px] border p-5 transition-colors duration-300 ${
            revoked ? "border-block-line bg-[#fcf7f6]" : "border-line bg-canvas"
          }`}
        >
          <div>
            <div className="flex items-center justify-between">
              <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-muted">
                02 · SUB-PASSPORT
              </span>
              <span
                className={`rounded-full px-2 py-0.5 font-mono text-[10px] font-semibold ${
                  revoked
                    ? "bg-block-soft text-block"
                    : "bg-surface-2 text-ink"
                }`}
              >
                {revoked ? "CASCADE REVOKED" : "ACTIVE · 5M"}
              </span>
            </div>

            <div className="mt-4 flex justify-center">
              <PassportCover
                agentId="github-worker-b"
                displayName="Worker B"
                number="AP-2026-0420"
                state={revoked ? "revoked" : "valid"}
                sub
                width={158}
              />
            </div>

            <div className="mt-4 space-y-1.5">
              <ScopeRow
                label="GitHub"
                value="create_issue ONLY"
                struck={revoked}
              />
              <ScopeRow
                label="Pagos"
                value="$0.00 (stripped)"
                struck={revoked}
              />
              <ScopeRow
                label="Keypair"
                value="Client-side Ed25519"
                muted
              />
            </div>
          </div>

          <div className="mt-4 border-t border-line pt-3 font-mono text-[10.5px] text-muted">
            Inherits <span className="text-ink">P_A house rules + expiry</span>
          </div>
        </div>
      </div>

      {/* Live Rollback Journal Panel when Kill Switch is triggered */}
      {revoked && (
        <div className="ap-fade-up mt-6 rounded-[14px] border border-block-line bg-canvas p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-mono text-[11px] font-semibold uppercase tracking-[0.12em] text-block">
              Kill Switch Executed · Cascading Revocation + Action Rollback
            </span>
            <span className="font-mono text-[11px] text-muted">
              2 passports invalidated in 0.3ms
            </span>
          </div>
          <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
            {[
              "Revoked AP-2026-0419 (Muse) and child AP-2026-0420 (Worker B)",
              "Compensated GitHub: closed issue #419 on TobiasPerry/agent_passport",
              "Compensated Pagos: refunded $40.00 debit · balance restored to $1,000.00",
            ].map((line) => (
              <div
                key={line}
                className="flex items-start gap-2 rounded-[10px] border border-line bg-surface/60 px-3 py-2.5 text-[12.5px] leading-[18px] text-ink"
              >
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-block" />
                <span>{line}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function ChainConnector({ label, severed }: { label: string; severed: boolean }) {
  return (
    <div className="flex items-center justify-center py-1 lg:flex-col lg:px-1">
      <div className="flex items-center gap-2 lg:flex-col">
        <span
          className={`rounded-full border px-2 py-0.5 font-mono text-[9.5px] font-semibold tracking-[0.06em] ${
            severed
              ? "border-block-line bg-block-soft text-block line-through"
              : "border-line bg-canvas text-ink"
          }`}
        >
          {label}
        </span>
        <svg
          className="hidden h-5 w-14 lg:block"
          viewBox="0 0 56 20"
          fill="none"
          aria-hidden
        >
          <line
            x1="2"
            y1="10"
            x2="50"
            y2="10"
            stroke={severed ? "#b4412f" : "#0b0b0c"}
            strokeWidth="1.5"
            className={severed ? "" : "ap-flow-dash"}
            strokeDasharray={severed ? "3 4" : undefined}
          />
          <path
            d="M46 5L52 10L46 15"
            stroke={severed ? "#b4412f" : "#0b0b0c"}
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
        <ArrowRight
          className={`h-4 w-4 rotate-90 lg:hidden ${
            severed ? "text-block" : "text-ink"
          }`}
        />
      </div>
    </div>
  );
}

function ScopeRow({
  label,
  value,
  struck = false,
  muted = false,
}: {
  label: string;
  value: string;
  struck?: boolean;
  muted?: boolean;
}) {
  return (
    <div className="flex items-center justify-between gap-2 rounded-[8px] border border-line bg-surface/50 px-2.5 py-1.5 text-[11.5px]">
      <span className="font-mono text-[10px] uppercase tracking-[0.08em] text-muted">
        {label}
      </span>
      <span
        className={`truncate font-mono text-[11px] font-medium ${
          struck
            ? "text-block line-through opacity-75"
            : muted
              ? "text-faint"
              : "text-ink"
        }`}
      >
        {value}
      </span>
    </div>
  );
}
