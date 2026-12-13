// OWNED BY: DEV 3 (see DEV3_MISSION_CONTROL.md)
// Closed passport booklet, portrait (Paper: "Component · Passport cover (closed)").

import { AgentAvatar } from "@/components/AgentAvatar";
import { getAgentMeta } from "@/lib/agentMeta";
import type { PassportState } from "@/lib/passports";

interface PassportCoverProps {
  agentId: string;
  displayName?: string;
  number: string;
  state: PassportState;
  sub?: boolean;
  width?: number;
}

const BASE: Record<PassportState, string> = {
  valid: "radial-gradient(120% 90% at 22% 18%, #2a2a2c 0%, #121213 45%, #060607 100%)",
  expired: "radial-gradient(120% 90% at 22% 18%, #2a2a2c 0%, #121213 45%, #060607 100%)",
  suspended: "radial-gradient(120% 90% at 22% 18%, #3a1d18 0%, #1d0f0c 50%, #0c0605 100%)",
  revoked: "radial-gradient(120% 90% at 22% 18%, #4a4a4c 0%, #2c2c2e 50%, #1c1c1e 100%)",
};

const BEVEL: Record<PassportState, string> = {
  valid: "linear-gradient(135deg,#ffffff 0%,#9a9a9a 12%,#2a2a2a 30%,#0e0e0e 55%,#bdbdbd 78%,#ffffff 90%,#6a6a6a 100%)",
  expired: "linear-gradient(135deg,#ececea,#9a9a98 40%,#d4d4d1 80%,#8a8a88)",
  suspended: "linear-gradient(135deg,#ffffff 0%,#b47a6e 14%,#2a1210 34%,#0e0505 55%,#d9a79c 78%,#ffffff 90%,#6a3a32 100%)",
  revoked: "linear-gradient(135deg,#e8e8e6,#8a8a88 40%,#c9c9c6 80%,#7a7a78)",
};

export function PassportCover({ agentId, displayName, number, state, sub = false, width = 220 }: PassportCoverProps) {
  const s = width / 220;
  const height = Math.round(width * 1.4);
  const meta = getAgentMeta(agentId, displayName);
  const dim = state === "revoked" || state === "expired";
  const px = (n: number) => Math.round(n * s);

  return (
    <div
      className="relative shrink-0"
      style={{
        width,
        height,
        borderRadius: px(16),
        padding: 2,
        background: BEVEL[state],
        boxShadow: `0 ${px(28)}px ${px(44)}px -${px(22)}px rgba(0,0,0,${dim ? 0.25 : 0.5}), 0 2px 5px rgba(0,0,0,0.15)`,
        opacity: state === "expired" ? 0.7 : 1,
      }}
      aria-label={`${sub ? "Sub-passport" : "Passport"} ${number} for ${meta.name}, ${state}`}
    >
      <div className="relative h-full w-full overflow-hidden" style={{ borderRadius: px(14), background: BASE[state] }}>
        {/* Spine */}
        <div
          className="absolute inset-y-0 left-0"
          style={{
            width: px(12),
            background: "linear-gradient(90deg,rgba(255,255,255,0.10),rgba(0,0,0,0.55) 50%,rgba(255,255,255,0.06))",
          }}
        />
        {!dim && (
          <>
            <div
              className="absolute"
              style={{
                left: "89%",
                top: "34%",
                width: "18%",
                height: "22%",
                borderRadius: "60% 0 0 60% / 50% 0 0 50%",
                background: state === "suspended" ? "#ffd2c8" : "#ffffff",
                filter: `blur(${2.5 * s}px)`,
                boxShadow:
                  state === "suspended" ? "-6px 0 16px 1px rgba(220,80,60,0.8)" : "-6px 0 16px 1px rgba(255,255,255,0.28), -1px 0 4px rgba(255,255,255,0.6)",
              }}
            />
            <div
              className="absolute"
              style={{
                left: "30%",
                top: "93%",
                width: "40%",
                height: "12%",
                borderRadius: "50%",
                background:
                  "radial-gradient(closest-side,rgba(255,255,255,0.55) 0%,rgba(215,215,212,0.22) 50%,rgba(255,255,255,0) 100%)",
                filter: "blur(3px)",
              }}
            />
          </>
        )}

        <div
          className="absolute inset-y-0 right-0 flex flex-col items-center justify-between font-mono"
          style={{
            left: px(12),
            padding: `${px(22)}px ${px(16)}px ${px(18)}px`,
            color: dim ? "#9a9a97" : "#cfcfcc",
          }}
        >
          <div className="flex flex-col items-center" style={{ gap: px(4) }}>
            <span className="font-medium tracking-[0.14em]" style={{ fontSize: px(12) }}>
              {sub ? "SUB-PASSPORT" : "AGENT PASSPORT"}
            </span>
            {width >= 160 && (
              <span className="tracking-[0.14em] text-[#8c8c89]" style={{ fontSize: Math.max(8, 8.5 * s) }}>
                PASSEPORT · PASAPORTE
              </span>
            )}
          </div>

          <svg width={px(70)} height={px(70)} viewBox="0 0 68 68" fill="none" aria-hidden>
            <defs>
              <linearGradient id="ap-cover-chrome" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0" stopColor="#F4F4F2" />
                <stop offset="0.45" stopColor="#A9A9A6" />
                <stop offset="0.7" stopColor="#E2E2DF" />
                <stop offset="1" stopColor="#7C7C79" />
              </linearGradient>
            </defs>
            <circle cx="34" cy="34" r="20" stroke="url(#ap-cover-chrome)" strokeWidth="2.2" />
            <path d="M14 34h40M34 14c7 6 7 34 0 40M34 14c-7 6-7 34 0 40M17 24h34M17 44h34" stroke="url(#ap-cover-chrome)" strokeWidth="1.6" />
            <path d="M10 40c-2-10 2-20 9-26M58 40c2-10-2-20-9-26" stroke="url(#ap-cover-chrome)" strokeWidth="1.6" strokeLinecap="round" />
            <path d="M9 31l-3-2M9 37l-4 0M11 25l-3-3M59 31l3-2M59 37l4 0M57 25l3-3" stroke="url(#ap-cover-chrome)" strokeWidth="1.6" strokeLinecap="round" />
          </svg>

          <div className="flex flex-col items-center" style={{ gap: px(8) }}>
            <div className="flex items-center" style={{ gap: px(7) }}>
              <AgentAvatar
                agentId={agentId}
                displayName={displayName}
                size={px(22)}
                className={`!border-white/25 ${dim ? "grayscale" : ""}`}
              />
              <span
                className="max-w-[130px] truncate font-semibold tracking-[0.08em]"
                style={{ fontSize: px(13), color: dim ? "#b5b5b2" : "#f2f2f0" }}
              >
                {meta.name.toUpperCase()}
              </span>
            </div>
            <span className="tracking-[0.12em] text-[#8c8c89]" style={{ fontSize: Math.max(8, 9.5 * s) }}>
              {number}
            </span>
            <svg width={px(24)} height={px(16)} viewBox="0 0 24 16" fill="none" aria-hidden>
              <rect x="1" y="1" width="22" height="14" rx="2.5" stroke="#8c8c89" strokeWidth="1.2" />
              <circle cx="12" cy="8" r="3.2" stroke="#8c8c89" strokeWidth="1.2" />
              <path d="M1 8h7.8M15.2 8H23" stroke="#8c8c89" strokeWidth="1.2" />
            </svg>
          </div>
        </div>

        {(state === "revoked" || state === "suspended") && (
          <div
            className="absolute font-sans font-extrabold tracking-[0.14em]"
            style={{
              left: px(28),
              top: px(118),
              padding: `${px(5)}px ${px(10)}px`,
              border: `${Math.max(1.5, 2 * s)}px solid ${state === "revoked" ? "#B4412F" : "#E0705C"}`,
              borderRadius: px(6),
              transform: "rotate(-12deg)",
              fontSize: px(17),
              color: state === "revoked" ? "#B4412F" : "#E0705C",
              background: state === "revoked" ? "rgba(255,255,255,0.9)" : "transparent",
            }}
          >
            {state.toUpperCase()}
          </div>
        )}
      </div>
    </div>
  );
}

/** Small chrome cover thumbnail with a status dot, for compact rows. */
export function PassportThumb({ state, size = 60 }: { state: PassportState; size?: number }) {
  const h = Math.round(size * 1.4);
  const dot = { valid: "#0B0B0C", suspended: "#B4412F", revoked: "#9A9A97", expired: "#9A9A97" }[state];
  return (
    <div className="relative shrink-0" style={{ width: size, height: h }}>
      <div
        className="h-full w-full rounded-[8px] p-[1.5px] shadow-[0_10px_18px_-10px_rgba(0,0,0,0.45)]"
        style={{ background: BEVEL[state] }}
      >
        <div className="flex h-full w-full items-center justify-center rounded-[7px]" style={{ background: BASE[state] }}>
          <svg width={size / 2} height={size / 2} viewBox="0 0 68 68" fill="none" aria-hidden>
            <circle cx="34" cy="34" r="20" stroke="#C9C9C6" strokeWidth="3" />
            <path d="M14 34h40M34 14c7 6 7 34 0 40M34 14c-7 6-7 34 0 40" stroke="#C9C9C6" strokeWidth="2.4" />
          </svg>
        </div>
      </div>
      <span
        className="absolute -bottom-1 -right-1 h-[18px] w-[18px] rounded-full border-2 border-white"
        style={{ background: dot }}
      />
    </div>
  );
}
