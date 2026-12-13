"use client";

import { useState } from "react";
import {
  BookOpen,
  FileKey2,
  Loader2,
  Snowflake,
} from "lucide-react";
import type { AgentPassport, UpstreamMcpServerSummary } from "@agent-passport/contracts";
import { AgentAvatar } from "@/components/AgentAvatar";
import { ApLogo, EPassportChipIcon } from "@/components/ApLogo";
import {
  builtInActionsFor,
  cleanToolDescription,
  describeAction,
  grantedSystemsFor,
  toolLabel,
  type GrantedSystem,
} from "@/lib/upstreamGrants";

// OWNED BY: DEV 3 (see DEV3_MISSION_CONTROL.md)

interface PassportBookletProps {
  passport: AgentPassport;
  holderName: string;
  issuerName: string;
  rootPrincipal: string;
  isSubPass: boolean;
  isTainted?: boolean;
  now: number;
  revoking: boolean;
  /** Connected systems in the Vault (upstream MCP servers). */
  upstreams?: UpstreamMcpServerSummary[];
  onInspect: (passport: AgentPassport) => void;
  onRevoke: (passportId: string, rollback?: boolean) => Promise<void>;
}

function formatUsd(cents: number): string {
  const dollars = cents / 100;
  return Number.isInteger(dollars)
    ? `$${dollars.toLocaleString("en-US")}`
    : `$${dollars.toFixed(2)}`;
}

function formatRemainingTtl(expiresAt: number, now: number): string {
  const diffSec = Math.floor((expiresAt - now) / 1000);
  if (diffSec <= 0) return "Expired";
  const mins = Math.floor(diffSec / 60);
  const secs = diffSec % 60;
  if (mins >= 60) {
    return `${Math.floor(mins / 60)}h ${mins % 60}m`;
  }
  return `${mins}m ${secs.toString().padStart(2, "0")}s`;
}

function toMrzToken(raw: string): string {
  return raw
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "<")
    .replace(/<+/g, "<");
}

function padMrz(line: string, len = 38): string {
  if (line.length >= len) return line.slice(0, len);
  return line + "<".repeat(len - line.length);
}

function buildMrzLines(
  passport: AgentPassport,
  rootPrincipal: string,
  isSubPass: boolean
): [string, string] {
  const prefix =
    passport.status === "QUARANTINED" || passport.status === "REVOKED"
      ? "X"
      : isSubPass
        ? "S"
        : "P";
  const issuer = toMrzToken(isSubPass ? passport.issuer_id : rootPrincipal).slice(
    0,
    8
  );
  const subject = toMrzToken(passport.subject_agent_id).slice(0, 18);
  const line1 = padMrz(`${prefix}<${issuer}<<${subject}`);

  const idShort = toMrzToken(passport.passport_id).slice(0, 10);
  const usd = Math.round(passport.scope.max_spend_cents / 100)
    .toString()
    .padStart(3, "0");
  const statusTag =
    passport.status === "QUARANTINED"
      ? "FROZEN"
      : passport.status === "REVOKED"
        ? "REVOKED"
        : isSubPass
          ? "SUBPASS"
          : "ACTIVE";
  const line2 = padMrz(`${idShort}<<USD${usd}<<${statusTag}<<ED25519`);
  return [line1, line2];
}

function describeGithubStamp(actions: string[]): {
  top: string;
  main: string;
  sub: string;
} | null {
  const gh = actions.filter((a) => a.startsWith("github:"));
  if (gh.length === 0) return null;

  const canCreate = gh.includes("github:create_issue");
  const canRead =
    gh.includes("github:read_repo") || gh.includes("github:list_repos");
  const canDelete = gh.includes("github:delete_repo");

  if (canCreate && !canRead && !canDelete) {
    return {
      top: "SINGLE ENTRY",
      main: "CREATE ISSUE",
      sub: "WRITE ISSUE ONLY",
    };
  }
  if (canCreate && canRead && !canDelete) {
    return {
      top: "ENTRY GRANTED",
      main: "GITHUB · ISSUES",
      sub: "READ + CREATE ONLY",
    };
  }
  if (canRead && !canCreate && !canDelete) {
    return {
      top: "VIEWER VISA",
      main: "GITHUB · READ",
      sub: "NO WRITE ACCESS",
    };
  }
  return {
    top: "ENTRY GRANTED",
    main: "GITHUB ACCESS",
    sub: `${gh.length} ACTION${gh.length === 1 ? "" : "S"} ALLOWED`,
  };
}

export function PassportBooklet({
  passport,
  holderName,
  issuerName,
  rootPrincipal,
  isSubPass,
  isTainted = false,
  now,
  revoking,
  upstreams = [],
  onInspect,
  onRevoke,
}: PassportBookletProps) {
  const [folded, setFolded] = useState(false);

  const isActive = passport.status === "ACTIVE";
  const isQuarantined = passport.status === "QUARANTINED";
  const isRevoked = passport.status === "REVOKED";
  const isFrozenOrRevoked = isQuarantined || isRevoked;
  const isExpired = passport.status === "EXPIRED";

  // Cover lighting: warm caustics on the primary passport, cool chrome on
  // helper passes, crimson when frozen. Foil and emblem stay neutral chrome.
  const tone: "chrome" | "silver" | "crimson" = isFrozenOrRevoked
    ? "crimson"
    : isSubPass
      ? "silver"
      : "chrome";

  const sheenClass =
    tone === "crimson"
      ? "passport-sheen-crimson"
      : tone === "silver"
        ? "passport-sheen-silver"
        : "passport-sheen-gold";

  const foilClass = tone === "crimson" ? "foil-crimson" : "foil-silver";

  const logoTone: "mono" | "silver" | "crimson" =
    tone === "crimson" ? "crimson" : tone === "silver" ? "silver" : "mono";

  const chipColor =
    tone === "crimson" ? "#F87171" : tone === "silver" ? "#D2DCE8" : "#E4E4E7";

  const shortSerial = passport.passport_id.toUpperCase().slice(0, 14);
  const [mrz1, mrz2] = buildMrzLines(passport, rootPrincipal, isSubPass);
  const ghStamp = describeGithubStamp(passport.scope.actions);
  const hasPagos =
    passport.scope.providers.includes("pagos") &&
    passport.scope.actions.includes("pagos:pay") &&
    passport.scope.max_spend_cents > 0;

  const grantedSystems = grantedSystemsFor(passport, upstreams);
  const builtInActions = builtInActionsFor(passport);

  const primaryResource = passport.scope.allowed_resources[0] ?? "Scoped repo";
  const cleanHolder = holderName.split("—")[0].split("·")[0].trim();

  // Shared light-page button styles (the area around the passport object).
  const secondaryBtn =
    "inline-flex items-center gap-1.5 rounded-[9px] border border-line bg-canvas px-3 py-1.5 text-[13px] font-medium text-ink transition-colors hover:bg-surface";

  // Chrome bevel + soft lift so the black object sits well on a white page.
  const objectShadow =
    "shadow-[inset_0_1px_0_rgba(255,255,255,0.12),inset_0_-1px_0_rgba(0,0,0,0.6),0_1px_2px_rgba(11,11,12,0.18),0_22px_44px_-16px_rgba(11,11,12,0.5)]";

  // CLOSED COVER VIEW
  if (folded) {
    return (
      <div className="flex flex-col items-center">
        <div
          onClick={() => setFolded(false)}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") setFolded(false);
          }}
          className="group relative h-[364px] w-[258px] cursor-pointer transition-transform duration-200 hover:-translate-y-0.5"
          title="Click to open passport"
        >
          {/* Physical page edges on right */}
          <div className="passport-page-stack absolute bottom-2 right-[-6px] top-2 z-0 w-[7px] rounded-r-[5px] shadow-[0_6px_14px_rgba(11,11,12,0.25)]" />

          <div
            className={`relative z-10 flex h-full w-full flex-col justify-between overflow-hidden rounded-l-[6px] rounded-r-[15px] border border-[#3a3a40] bg-[#08080a] pb-5 pl-7 pr-5 pt-6 ${objectShadow}`}
          >
            <div className="passport-cover-grain pointer-events-none absolute inset-0 opacity-20" />
            <div className={`${sheenClass} pointer-events-none absolute -inset-6`} />
            <div className="passport-spine pointer-events-none absolute inset-y-0 left-0 w-4 border-r border-white/5" />

            {isFrozenOrRevoked && (
              <div className="animate-quarantine absolute left-1/2 top-[47%] z-20 -translate-x-1/2 -translate-y-1/2 -rotate-12 whitespace-nowrap rounded-[4px] border-2 border-red-400/90 bg-red-950/90 px-3 py-1 font-mono text-[11px] font-semibold tracking-[0.15em] text-red-200 shadow-lg">
                {isQuarantined ? "AUTO-FROZEN" : "REVOKED"}
              </div>
            )}

            <div className="relative z-10 text-center">
              <div className="font-mono text-[9px] tracking-[0.22em] text-[#e4e4e7]/70">
                AGENT PASSPORT
              </div>
              <div
                className={`mt-1 text-[16px] font-semibold tracking-[0.2em] ${foilClass}`}
              >
                {isSubPass ? "HELPER PASS" : "PASSPORT"}
              </div>
            </div>

            <div className="relative z-10 flex flex-col items-center gap-2.5 text-center">
              <ApLogo className="h-24 w-24" tone={logoTone} withSeal />
              <div className="text-[14px] font-semibold tracking-[0.04em] text-[#f4f4f5]">
                {cleanHolder.toUpperCase()}
              </div>
              <div className="-mt-1.5 font-mono text-[10px] tracking-[0.08em] text-[#d4d4d8]/80">
                {isFrozenOrRevoked
                  ? "ACCESS SUSPENDED"
                  : passport.scope.max_spend_cents === 0
                    ? "$0 SPEND · RESTRICTED"
                    : `UP TO ${formatUsd(passport.scope.max_spend_cents)}`}
              </div>
            </div>

            <div className="relative z-10 flex flex-col items-center gap-2.5">
              <EPassportChipIcon className="h-4 w-7" color={chipColor} />
              <div className="flex w-full items-center justify-between border-t border-white/10 pt-2 font-mono text-[9.5px] tracking-[0.08em] text-[#c9c9ce]/80">
                <span className="inline-flex items-center gap-1.5">
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      isActive
                        ? "bg-[#f4f4f5]"
                        : isFrozenOrRevoked
                          ? "bg-red-400"
                          : "bg-zinc-500"
                    }`}
                  />
                  {isActive
                    ? formatRemainingTtl(passport.expires_at, now)
                    : passport.status}
                </span>
                <span>{shortSerial}</span>
              </div>
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setFolded(false)}
          className={`mt-4 ${secondaryBtn}`}
        >
          <BookOpen className="h-3.5 w-3.5 text-muted" />
          <span>Open passport</span>
        </button>
      </div>
    );
  }

  // Inside the passport object (dark): neutral chrome type scale.
  const microLabel = "font-mono text-[9px] tracking-[0.12em] text-[#8b8b91]";
  const fieldValue = "mt-0.5 truncate text-[12.5px] font-medium text-[#f4f4f5]";

  // OPEN 2-PAGE PASSPORT BOOKLET (LEFT = IDENTITY, RIGHT = PERMISSION STAMPS)
  return (
    <div className={`space-y-3 transition-opacity ${isRevoked ? "opacity-90" : ""}`}>
      <div
        className={`relative overflow-hidden rounded-[14px] border bg-[#0b0b0d] ${objectShadow} ${
          isQuarantined
            ? "border-red-500/75"
            : isRevoked
              ? "border-red-500/45"
              : "border-[#34343a]"
        }`}
      >
        {/* Soft light caustics across the spread */}
        <div
          aria-hidden="true"
          className={`${sheenClass} pointer-events-none absolute -inset-8 opacity-[0.22]`}
        />

        {/* 2-Page Spread */}
        <div className="relative grid grid-cols-1 md:grid-cols-[1.14fr_1fr]">
          {/* Center Binding Crease */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 left-[53.2%] z-10 hidden w-6 -translate-x-1/2 bg-gradient-to-r from-transparent via-black/75 to-transparent md:block"
          />

          {/* LEFT PAGE: IDENTITY + HOLDER PHOTO + MRZ */}
          <div className="passport-paper-bg flex flex-col justify-between gap-3.5 border-b border-white/[0.07] p-4 md:border-b-0 md:border-r">
            <div className="flex items-center justify-between border-b border-white/[0.08] pb-2 font-mono text-[9.5px] tracking-[0.14em] text-[#9a9aa0]">
              <span>AGENT PASSPORT · IDENTITY</span>
              <span className="text-[#d4d4d8]">{shortSerial}</span>
            </div>

            <div className="grid grid-cols-[78px_1fr] gap-3.5">
              {/* Holder photo */}
              <div
                className={`flex h-[104px] flex-col items-center justify-center gap-2 rounded-[8px] border bg-gradient-to-b from-[#1a1a1e] to-[#09090b] ${
                  isFrozenOrRevoked
                    ? "border-red-500/45"
                    : "border-white/[0.12]"
                }`}
              >
                <AgentAvatar
                  agentId={passport.subject_agent_id}
                  displayName={cleanHolder}
                  size={48}
                  className={isFrozenOrRevoked ? "grayscale" : ""}
                />
                <span
                  className={`font-mono text-[8.5px] tracking-[0.12em] ${
                    isFrozenOrRevoked
                      ? "text-red-400"
                      : isSubPass
                        ? "text-[#d2dce8]"
                        : "text-[#e4e4e7]"
                  }`}
                >
                  {isQuarantined
                    ? "FROZEN"
                    : isRevoked
                      ? "REVOKED"
                      : isSubPass
                        ? "SUB-PASS"
                        : "VERIFIED"}
                </span>
              </div>

              {/* Passport fields */}
              <div className="grid grid-cols-2 gap-x-3 gap-y-2">
                <div className="min-w-0">
                  <div className={microLabel}>HOLDER</div>
                  <div className={fieldValue}>{cleanHolder}</div>
                </div>

                <div className="min-w-0">
                  <div className={microLabel}>TYPE</div>
                  <div className={fieldValue}>
                    {isSubPass ? "Helper Pass" : "Primary Pass"}
                  </div>
                </div>

                <div className="min-w-0">
                  <div className={microLabel}>ISSUED BY</div>
                  <div className="mt-0.5 truncate text-[12.5px] text-[#d4d4d8]">
                    {issuerName}
                  </div>
                </div>

                <div className="min-w-0">
                  <div className={microLabel}>SPEND LIMIT</div>
                  <div
                    className={`mt-0.5 font-mono text-[12px] font-medium tabular-nums ${
                      isFrozenOrRevoked
                        ? "text-red-400 line-through"
                        : passport.scope.max_spend_cents === 0
                          ? "text-[#a1a1aa]"
                          : "text-[#f4f4f5]"
                    }`}
                  >
                    {passport.scope.max_spend_cents === 0
                      ? "$0 (Locked)"
                      : `${formatUsd(passport.scope.max_spend_cents)} max`}
                  </div>
                </div>

                <div className="min-w-0">
                  <div className={microLabel}>STATUS</div>
                  <div
                    className={`mt-0.5 font-mono text-[11.5px] font-medium tabular-nums ${
                      isActive
                        ? "text-[#f4f4f5]"
                        : isFrozenOrRevoked
                          ? "text-red-400"
                          : "text-[#9a9aa0]"
                    }`}
                  >
                    {isActive
                      ? `ACTIVE · ${formatRemainingTtl(passport.expires_at, now)}`
                      : isQuarantined
                        ? "AUTO-FROZEN"
                        : passport.status}
                  </div>
                </div>

                <div className="min-w-0">
                  <div className={microLabel}>DIGITAL SEAL</div>
                  <div className="mt-0.5 font-mono text-[11.5px] text-[#d4d4d8]">
                    {isFrozenOrRevoked ? "Suspended" : "Ed25519 ✓"}
                  </div>
                </div>
              </div>
            </div>

            {/* ICAO Machine-Readable Zone (MRZ) */}
            <div className="overflow-hidden rounded-[6px] border border-white/[0.06] bg-black/60 px-2.5 py-2 font-mono text-[9.5px] leading-[1.5] tracking-[0.08em] text-[#c4c4ca]">
              <div className="truncate">{mrz1}</div>
              <div className="truncate">{mrz2}</div>
            </div>
          </div>

          {/* RIGHT PAGE: PERMISSIONS & VISA STAMPS */}
          <div className="passport-paper-bg flex flex-col justify-between gap-3 p-4">
            <div>
              <div className="flex items-center justify-between border-b border-white/[0.08] pb-2 font-mono text-[9.5px] tracking-[0.14em] text-[#9a9aa0]">
                <span>PERMISSIONS · STAMPS</span>
                <span>PAGE 02</span>
              </div>

              {/* Plain-English Purpose */}
              <div className="mt-2.5">
                <div className={microLabel}>ALLOWED TO</div>
                <p className="mt-1 text-[12.5px] leading-[1.45] text-[#ececee]">
                  &ldquo;{passport.mandate_intent}&rdquo;
                </p>
              </div>

              {/* Border-Control Permission Stamps */}
              <div className="mt-3 flex flex-wrap items-center gap-2.5 pt-1">
                {isQuarantined ? (
                  <>
                    <div className="animate-quarantine -rotate-3 rounded-[6px] border-2 border-red-400/90 bg-red-950/35 px-3 py-2 font-mono text-red-300 outline outline-1 outline-dashed outline-red-400/45 -outline-offset-4">
                      <div className="text-[8px] tracking-[0.14em] opacity-80">
                        SECURITY ALERT
                      </div>
                      <div className="mt-0.5 text-[11px] font-semibold tracking-[0.06em]">
                        AUTO-FROZEN
                      </div>
                      <div className="mt-0.5 text-[8px] tracking-[0.08em] opacity-80">
                        HIJACK STOPPED
                      </div>
                    </div>
                    <div className="-rotate-6 flex h-[72px] w-[72px] flex-col items-center justify-center rounded-full border border-red-400/85 bg-red-950/25 p-1 text-center font-mono text-red-300 outline outline-1 outline-dashed outline-red-400/40 -outline-offset-4">
                      <span className="text-[7px] tracking-[0.1em] opacity-80">
                        SUBTREE
                      </span>
                      <span className="text-[9.5px] font-semibold">REVOKED</span>
                      <span className="text-[7px] tracking-[0.1em] opacity-75">
                        INSTANT
                      </span>
                    </div>
                  </>
                ) : isRevoked ? (
                  <div className="-rotate-2 rounded-[6px] border-2 border-red-400/75 bg-red-950/25 px-3 py-2 font-mono text-red-300 outline outline-1 outline-dashed outline-red-400/35 -outline-offset-4">
                    <div className="text-[8px] tracking-[0.14em] opacity-80">
                      KILL SWITCH
                    </div>
                    <div className="mt-0.5 text-[11px] font-semibold tracking-[0.06em]">
                      PASSPORT FROZEN
                    </div>
                    <div className="mt-0.5 text-[8px] tracking-[0.08em] opacity-80">
                      ACCESS REVOKED
                    </div>
                  </div>
                ) : (
                  <>
                    {ghStamp && (
                      <div className="-rotate-2 rounded-[6px] border border-white/55 bg-white/[0.04] px-2.5 py-1.5 font-mono text-[#f4f4f5] outline outline-1 outline-dashed outline-white/25 -outline-offset-4">
                        <div className="text-[7.5px] tracking-[0.14em] opacity-75">
                          {ghStamp.top}
                        </div>
                        <div className="mt-0.5 text-[10.5px] font-semibold tracking-[0.05em]">
                          {ghStamp.main}
                        </div>
                        <div className="mt-0.5 max-w-[140px] truncate text-[8px] tracking-[0.06em] opacity-75">
                          {primaryResource}
                        </div>
                      </div>
                    )}

                    {hasPagos ? (
                      <div className="rotate-2 rounded-[6px] border border-[#d2dce8]/55 bg-[#d2dce8]/[0.05] px-2.5 py-1.5 font-mono text-[#dfe6ee] outline outline-1 outline-dashed outline-[#d2dce8]/25 -outline-offset-4">
                        <div className="text-[7.5px] tracking-[0.14em] opacity-75">
                          SPEND VISA
                        </div>
                        <div className="mt-0.5 text-[10.5px] font-semibold tabular-nums tracking-[0.05em]">
                          PAGOS · {formatUsd(passport.scope.max_spend_cents)}
                        </div>
                        <div className="mt-0.5 text-[8px] tracking-[0.06em] opacity-75">
                          {passport.scope.human_approval_above_cents !== undefined
                            ? `APPROVAL > ${formatUsd(passport.scope.human_approval_above_cents)}`
                            : "HARD CAP"}
                        </div>
                      </div>
                    ) : (
                      <div className="rotate-2 rounded-[6px] border border-zinc-400/40 bg-zinc-400/[0.05] px-2.5 py-1.5 font-mono text-zinc-300 outline outline-1 outline-dashed outline-zinc-400/25 -outline-offset-4">
                        <div className="text-[7.5px] tracking-[0.14em] opacity-75">
                          RESTRICTED
                        </div>
                        <div className="mt-0.5 text-[10.5px] font-semibold tracking-[0.05em]">
                          $0 NO SPEND
                        </div>
                        <div className="mt-0.5 text-[8px] tracking-[0.06em] opacity-75">
                          PAYMENTS BLOCKED
                        </div>
                      </div>
                    )}

                    {grantedSystems.map((g, i) => (
                      <div
                        key={g.upstream.upstream_id}
                        className={`${i % 2 === 0 ? "-rotate-1" : "rotate-1"} rounded-[6px] border border-white/45 bg-white/[0.03] px-2.5 py-1.5 font-mono text-[#ececee] outline outline-1 outline-dashed outline-white/20 -outline-offset-4`}
                      >
                        <div className="text-[7.5px] tracking-[0.14em] opacity-75">SYSTEM VISA</div>
                        <div className="mt-0.5 max-w-[140px] truncate text-[10.5px] font-semibold tracking-[0.05em]">
                          {g.upstream.display_name.toUpperCase()}
                        </div>
                        <div className="mt-0.5 text-[8px] tracking-[0.06em] opacity-75">
                          {g.tools.length} TOOL{g.tools.length === 1 ? "" : "S"} · VIA VAULT
                        </div>
                      </div>
                    ))}

                    <div className="rotate-6 flex h-[68px] w-[68px] flex-col items-center justify-center rounded-full border border-white/40 bg-white/[0.03] p-1 text-center font-mono text-[#e4e4e7] outline outline-1 outline-dashed outline-white/20 -outline-offset-4">
                      <span className="text-[7px] tracking-[0.1em] opacity-75">
                        VAULT
                      </span>
                      <span className="text-[9px] font-semibold">VERIFIED</span>
                      <span className="text-[7px] tracking-[0.08em] opacity-70">
                        NO KEYS
                      </span>
                    </div>
                  </>
                )}
              </div>
            </div>

            <div className="border-t border-white/[0.08] pt-2 text-[11.5px] leading-[1.45] text-[#9a9aa0]">
              {isQuarantined
                ? "Suspicious action blocked. This passport and every helper pass it issued are frozen."
                : isSubPass
                  ? "Narrowed helper pass. Cannot spend beyond its stamps or outlive its parent passport."
                  : "Your real passwords & payment keys stay locked inside your Vault."}
            </div>
          </div>
        </div>
      </div>

      <VisaList
        builtInActions={builtInActions}
        grantedSystems={grantedSystems}
        suspended={isFrozenOrRevoked || isExpired}
      />

      {/* Action row (light page chrome) */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setFolded(true)}
            className={secondaryBtn}
          >
            <BookOpen className="h-3.5 w-3.5 text-muted" />
            <span>Close cover</span>
          </button>

          <button
            type="button"
            onClick={() => onInspect(passport)}
            className={secondaryBtn}
          >
            <FileKey2 className="h-3.5 w-3.5 text-muted" />
            <span>View signed proof</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isTainted && isActive && (
            <span className="rounded-full bg-ask-soft px-2.5 py-1 text-[11.5px] font-medium text-ask-ink">
              Tainted read tracked
            </span>
          )}
          <button
            type="button"
            disabled={isFrozenOrRevoked || isExpired || revoking}
            onClick={() => onRevoke(passport.passport_id, false)}
            className="inline-flex items-center gap-1.5 rounded-[9px] border border-block-line bg-canvas px-3 py-1.5 text-[13px] font-medium text-block transition-colors hover:bg-block-soft disabled:cursor-not-allowed disabled:border-line disabled:bg-surface disabled:text-faint"
          >
            {revoking ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Snowflake className="h-3.5 w-3.5" />
            )}
            <span>
              {isQuarantined
                ? "Auto-frozen"
                : isRevoked
                  ? "Frozen"
                  : "Freeze"}
            </span>
          </button>
          {isActive && (
            <button
              type="button"
              disabled={revoking}
              onClick={() => onRevoke(passport.passport_id, true)}
              className="inline-flex items-center gap-1.5 rounded-[9px] bg-block px-3 py-1.5 text-[13px] font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-50"
              title="Revoke passport subtree AND refund/close reversible actions"
            >
              <span>Freeze &amp; Undo</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

/** Light panel under the spread: every visa on this passport, built-in services and connected systems side by side. */
function VisaList({
  builtInActions,
  grantedSystems,
  suspended,
}: {
  builtInActions: string[];
  grantedSystems: GrantedSystem[];
  suspended: boolean;
}) {
  const builtInByService = new Map<string, string[]>();
  for (const action of builtInActions) {
    const { service, label } = describeAction(action);
    builtInByService.set(service, [...(builtInByService.get(service) ?? []), label]);
  }
  if (builtInByService.size === 0 && grantedSystems.length === 0) return null;

  const groupClass = "rounded-[10px] border border-line bg-canvas px-3.5 py-3";
  return (
    <div className={`rounded-[12px] bg-surface p-3 ${suspended ? "opacity-60" : ""}`}>
      <div className="flex items-center justify-between px-0.5 pb-2.5">
        <span className="text-[12px] font-medium uppercase tracking-[0.08em] text-muted">Visas</span>
        {suspended && <span className="text-[12px] text-muted">Not usable while this passport is inactive</span>}
      </div>
      <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
        {[...builtInByService.entries()].map(([service, labels]) => (
          <div key={service} className={groupClass}>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[13.5px] font-semibold text-ink">{service}</span>
              <span className="text-[11.5px] text-faint">Built in</span>
            </div>
            <ul className="mt-1.5 flex flex-wrap gap-1.5">
              {labels.map((l) => (
                <li key={l} className="rounded-full bg-surface px-2 py-0.5 text-[12px] text-ink">
                  {l}
                </li>
              ))}
            </ul>
          </div>
        ))}
        {grantedSystems.map((g) => (
          <div key={g.upstream.upstream_id} className={groupClass}>
            <div className="flex items-center justify-between gap-2">
              <span className="truncate text-[13.5px] font-semibold text-ink">{g.upstream.display_name}</span>
              <span className="shrink-0 font-mono text-[11px] text-faint">{g.upstream.domain}</span>
            </div>
            <ul className="mt-1.5 flex flex-wrap gap-1.5">
              {g.tools.map((t) => (
                <li
                  key={t.name}
                  title={cleanToolDescription(t.description)}
                  className="rounded-full bg-surface px-2 py-0.5 text-[12px] text-ink"
                >
                  {toolLabel(t.name)}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </div>
  );
}
