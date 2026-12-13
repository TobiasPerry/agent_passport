"use client";

// OWNED BY: DEV 3 (see DEV3_MISSION_CONTROL.md)
// Chrome-black passport cover (Paper: "Component · Chrome passport").
import { useId } from "react";
import { AgentAvatar } from "@/components/AgentAvatar";
import { getAgentMeta } from "@/lib/agentMeta";

interface ChromePassportCardProps {
  agentId: string;
  displayName?: string;
  passportNumber: string;
  freedom?: string;
  status?: "draft" | "active" | "frozen";
  stampDate?: Date | null;
  width?: number; // px; height follows the 11:7 cover ratio
}

function mrz(name: string, freedom: string, num: string) {
  const pad = (s: string, n: number) => (s + "<".repeat(n)).slice(0, n);
  const holder = name.toUpperCase().replace(/[^A-Z]+/g, "<");
  const line1 = pad(`P<AGP<${holder}<<${freedom.toUpperCase()}`, 36);
  const digits = num.replace(/\D/g, "");
  const line2 = pad(`${pad(digits, 10)}<4AGP`, 30) + "<<06";
  return [line1, line2];
}

const STAMP_MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];

export function ChromePassportCard({
  agentId,
  displayName,
  passportNumber,
  freedom = "Balanced",
  status = "active",
  stampDate = null,
  width = 440,
}: ChromePassportCardProps) {
  const gradId = useId();
  const meta = getAgentMeta(agentId, displayName);
  const scale = width / 440;
  const height = Math.round(width * (7 / 11));
  const [l1, l2] = mrz(meta.name, freedom, passportNumber);
  const frozen = status === "frozen";

  return (
    <div
      className="relative shrink-0"
      style={{ width, height }}
      aria-label={`Agent passport for ${meta.name}, number ${passportNumber}, ${status}`}
    >
      {/* Chrome bevel */}
      <div
        className="absolute inset-0 rounded-[22px] p-[2px]"
        style={{
          background:
            "linear-gradient(135deg,#ffffff 0%,#9a9a9a 12%,#2a2a2a 30%,#0e0e0e 55%,#bdbdbd 78%,#ffffff 90%,#6a6a6a 100%)",
          boxShadow: "0 36px 60px -28px rgba(0,0,0,0.55), 0 2px 6px rgba(0,0,0,0.18)",
        }}
      >
        <div
          className="relative h-full w-full overflow-hidden rounded-[20px]"
          style={{
            background: "radial-gradient(120% 90% at 22% 18%, #2a2a2c 0%, #121213 45%, #060607 100%)",
          }}
        >
          {/* Light caustics */}
          <div
            className="absolute"
            style={{
              left: "88%",
              top: "21%",
              width: "20%",
              height: "36%",
              borderRadius: "70% 0 0 40% / 50% 0 0 50%",
              background: frozen ? "#ffd9d2" : "#ffffff",
              filter: "blur(2.5px)",
              boxShadow: frozen
                ? "-6px 0 16px 1px rgba(220,70,50,0.8)"
                : "-6px 0 16px 1px rgba(255,255,255,0.28), -1px 0 4px rgba(255,255,255,0.6)",
            }}
          />
          <div
            className="absolute"
            style={{
              left: "38%",
              top: "91%",
              width: "22%",
              height: "18%",
              borderRadius: "50%",
              background:
                "radial-gradient(closest-side,rgba(255,255,255,0.55) 0%,rgba(215,215,212,0.22) 50%,rgba(255,255,255,0) 100%)",
              filter: "blur(3px)",
            }}
          />
          <div
            className="absolute"
            style={{
              left: "-5%",
              top: "-25%",
              width: "70%",
              height: "70%",
              borderRadius: "50%",
              background: "radial-gradient(closest-side,rgba(255,255,255,0.10),rgba(255,255,255,0))",
              filter: "blur(24px)",
            }}
          />
          <div
            className="absolute inset-0 rounded-[20px]"
            style={{ boxShadow: "inset 0 1px 0 rgba(255,255,255,0.35), inset 0 -1px 0 rgba(255,255,255,0.12)" }}
          />

          {/* Content */}
          <div
            className="absolute inset-0 flex flex-col justify-between font-mono text-[#d8d8d6]"
            style={{ padding: `${22 * scale}px ${24 * scale}px` }}
          >
            <div className="flex items-start justify-between">
              <div className="flex flex-col gap-[3px]">
                <span style={{ fontSize: 13 * scale }} className="font-medium tracking-[0.08em]">
                  AGENT PASSPORT
                </span>
                <span style={{ fontSize: Math.max(9, 10 * scale) }} className="tracking-[0.12em] text-[#8c8c89]">
                  PASSEPORT · PASAPORTE
                </span>
              </div>
              <div className="flex flex-col items-end gap-[3px]">
                <span style={{ fontSize: 13 * scale }} className="font-medium tracking-[0.08em]">
                  {status === "draft" ? "DRAFT" : frozen ? "REVOKED" : "TYPE P"}
                </span>
                <span style={{ fontSize: Math.max(9, 10 * scale) }} className="tracking-[0.12em] text-[#8c8c89]">
                  CODE AGP
                </span>
              </div>
            </div>

            <div className="flex justify-center">
              <svg width={72 * scale} height={72 * scale} viewBox="0 0 68 68" fill="none" aria-hidden>
                <defs>
                  <linearGradient id={gradId} x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0" stopColor="#F4F4F2" />
                    <stop offset="0.45" stopColor="#A9A9A6" />
                    <stop offset="0.7" stopColor="#E2E2DF" />
                    <stop offset="1" stopColor="#7C7C79" />
                  </linearGradient>
                </defs>
                <circle cx="34" cy="34" r="20" stroke={`url(#${gradId})`} strokeWidth="2.2" />
                <path d="M14 34h40M34 14c7 6 7 34 0 40M34 14c-7 6-7 34 0 40M17 24h34M17 44h34" stroke={`url(#${gradId})`} strokeWidth="1.6" />
                <path d="M10 40c-2-10 2-20 9-26M58 40c2-10-2-20-9-26" stroke={`url(#${gradId})`} strokeWidth="1.6" strokeLinecap="round" />
                <path d="M9 31l-3-2M9 37l-4 0M11 25l-3-3M59 31l3-2M59 37l4 0M57 25l3-3" stroke={`url(#${gradId})`} strokeWidth="1.6" strokeLinecap="round" />
              </svg>
            </div>

            <div className="flex flex-col" style={{ gap: 12 * scale }}>
              <div className="flex items-end justify-between">
                <div className="flex items-center gap-2.5">
                  <AgentAvatar agentId={agentId} displayName={displayName} size={Math.round(34 * scale)} className="!border-white/25" />
                  <div className="flex flex-col gap-0.5">
                    <span style={{ fontSize: Math.max(9, 10 * scale) }} className="tracking-[0.12em] text-[#8c8c89]">
                      HOLDER
                    </span>
                    <span style={{ fontSize: 15 * scale }} className="font-semibold tracking-[0.06em] text-[#f2f2f0]">
                      {meta.name.toUpperCase()}
                    </span>
                  </div>
                </div>
                <div className="flex flex-col items-end gap-0.5">
                  <span style={{ fontSize: Math.max(9, 10 * scale) }} className="tracking-[0.12em] text-[#8c8c89]">
                    PASSPORT NO.
                  </span>
                  <span style={{ fontSize: 13 * scale }} className="font-medium tracking-[0.06em] text-[#f2f2f0]">
                    {passportNumber}
                  </span>
                </div>
              </div>
              <div
                style={{ fontSize: Math.max(8, 10 * scale), lineHeight: `${13 * scale}px` }}
                className="overflow-hidden whitespace-nowrap tracking-[0.14em] text-[#6e6e6b]"
              >
                {l1}
                <br />
                {l2}
              </div>
            </div>
          </div>

          {stampDate && (
            <div
              className="absolute flex flex-col items-center justify-center rounded-full border-2 border-[rgba(214,140,60,0.85)] text-[#d68c3c]"
              style={{
                left: `${(262 / 440) * 100}%`,
                top: `${(74 / 280) * 100}%`,
                width: 96 * scale,
                height: 96 * scale,
                transform: "rotate(-14deg)",
                gap: 2 * scale,
              }}
            >
              <span style={{ fontSize: 10 * scale }} className="font-sans font-bold tracking-[0.18em]">
                ISSUED
              </span>
              <span style={{ fontSize: 20 * scale }} className="font-sans font-bold leading-none tracking-[-0.01em]">
                {stampDate.getDate()} {STAMP_MONTHS[stampDate.getMonth()]}
              </span>
              <span style={{ fontSize: 10 * scale }} className="font-sans font-bold tracking-[0.18em]">
                {stampDate.getFullYear()}
              </span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/** Stable human-readable passport number from a passport_id or agent id. */
export function passportNumberFor(seed: string) {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const n = (h >>> 0).toString().padStart(8, "0").slice(0, 8);
  return `AP-${n.slice(0, 4)}-${n.slice(4, 8)}`;
}
