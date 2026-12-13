"use client";

import { useCallback, useRef, useState } from "react";
import { BookOpen, Layers, ShieldAlert, ShieldCheck, Sparkles } from "lucide-react";
import { AgentAvatar } from "@/components/AgentAvatar";
import { PassportCover, PassportThumb } from "@/components/passports/PassportCover";

type ShowcaseMode = "cover" | "booklet" | "delegated" | "quarantined";

const PAPER_LEFT = "linear-gradient(90deg,#F7F6F2 0%,#F4F3EE 88%,#DDDCD6 100%)";
const PAPER_RIGHT = "linear-gradient(90deg,#DDDCD6 0%,#F4F3EE 12%,#F7F6F2 100%)";

const MODES: { id: ShowcaseMode; label: string; icon: typeof BookOpen }[] = [
  { id: "cover", label: "Passport", icon: Sparkles },
  { id: "booklet", label: "Open booklet", icon: BookOpen },
  { id: "delegated", label: "Sub-passport", icon: Layers },
  { id: "quarantined", label: "Quarantine", icon: ShieldAlert },
];

export function HeroPassportShowcase() {
  const [mode, setMode] = useState<ShowcaseMode>("cover");
  const [tilt, setTilt] = useState({ rx: 0, ry: 0, gx: 50, gy: 30 });
  const stageRef = useRef<HTMLDivElement>(null);

  const handleMouseMove = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    const el = stageRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const nx = (e.clientX - rect.left) / rect.width;
    const ny = (e.clientY - rect.top) / rect.height;
    setTilt({
      rx: (0.5 - ny) * 11,
      ry: (nx - 0.5) * 13,
      gx: Math.round(nx * 100),
      gy: Math.round(ny * 100),
    });
  }, []);

  const handleMouseLeave = useCallback(() => {
    setTilt({ rx: 0, ry: 0, gx: 50, gy: 30 });
  }, []);

  const isQuarantined = mode === "quarantined";

  return (
    <div className="relative flex flex-col">
      {/* Archival drafting-table frame */}
      <div
        ref={stageRef}
        onMouseMove={handleMouseMove}
        onMouseLeave={handleMouseLeave}
        className={`relative overflow-hidden rounded-[22px] border transition-colors duration-300 ${
          isQuarantined
            ? "border-block-line bg-[#fcf7f6]"
            : "border-line bg-surface"
        }`}
      >
        <div className="ap-drafting-grid pointer-events-none absolute inset-0" />

        {/* Subtle corner drafting registration crosshairs */}
        <span className="pointer-events-none absolute left-4 top-3.5 font-mono text-[10px] tracking-[0.14em] text-faint">
          + SPECIMEN // AP-2026-0419
        </span>
        <span
          className={`pointer-events-none absolute right-4 top-3.5 flex items-center gap-1.5 font-mono text-[10px] font-medium tracking-[0.12em] ${
            isQuarantined ? "text-block" : "text-muted"
          }`}
        >
          <span
            className={`h-1.5 w-1.5 rounded-full ${
              isQuarantined ? "bg-block ap-pulse-dot" : "bg-ok"
            }`}
          />
          {isQuarantined ? "BORDER CONTROL: FROZEN" : "ED25519 VERIFIED"}
        </span>

        {/* Interactive display surface */}
        <div className="relative flex min-h-[455px] items-center justify-center px-5 pb-14 pt-12 sm:min-h-[490px] sm:px-8">
          {mode === "booklet" ? (
            <OpenMiniBooklet onClose={() => setMode("cover")} />
          ) : mode === "delegated" ? (
            <DelegatedSpreadView onOpenBooklet={() => setMode("booklet")} />
          ) : (
            <div className="relative flex flex-col items-center">
              <button
                type="button"
                onClick={() => setMode(isQuarantined ? "cover" : "booklet")}
                aria-label={
                  isQuarantined
                    ? "Restore passport preview"
                    : "Click to open Agent Passport booklet"
                }
                className="group relative h-[338px] w-[310px] cursor-pointer text-left focus:outline-none sm:h-[354px] sm:w-[330px]"
                style={{
                  transform: `perspective(1100px) rotateX(${tilt.rx}deg) rotateY(${tilt.ry}deg)`,
                  transition:
                    tilt.rx === 0 && tilt.ry === 0
                      ? "transform 420ms cubic-bezier(0.22, 1, 0.36, 1)"
                      : "transform 80ms linear",
                  transformStyle: "preserve-3d",
                }}
              >
                {/* Peeking attenuated sub-passport behind the primary cover */}
                <div
                  className="absolute left-[96px] top-[24px] rotate-[7.5deg] transition-transform duration-300 group-hover:translate-x-2 group-hover:rotate-[9.5deg] sm:left-[110px]"
                  style={{ transformOrigin: "bottom left" }}
                >
                  <PassportCover
                    agentId="github-worker-b"
                    displayName="Worker B"
                    number="AP-2026-0420"
                    state={isQuarantined ? "suspended" : "valid"}
                    sub
                    width={196}
                  />
                </div>

                {/* Primary obsidian & brushed-chrome passport cover */}
                <div className="relative z-10 w-fit transition-transform duration-300 group-hover:-translate-y-1">
                  <PassportCover
                    agentId="muse"
                    displayName="Muse"
                    number="AP-2026-0419"
                    state={isQuarantined ? "suspended" : "valid"}
                    width={228}
                  />

                  {/* Subtle moving specular metallic highlight tied to pointer */}
                  <div
                    className="pointer-events-none absolute inset-0 rounded-[16px] opacity-0 transition-opacity duration-300 group-hover:opacity-100"
                    style={{
                      background: `radial-gradient(circle at ${tilt.gx}% ${tilt.gy}%, rgba(255,255,255,0.16) 0%, transparent 56%)`,
                    }}
                  />

                  {/* Animated impact stamp overlay when switching to Quarantined */}
                  {isQuarantined && (
                    <div
                      key="quarantine-stamp"
                      className="ap-stamp-slam pointer-events-none absolute left-[24px] top-[118px] z-20 rounded-[6px] border-2 border-[#E0705C] bg-[#1d0f0c]/80 px-2.5 py-1 font-sans text-[17px] font-extrabold tracking-[0.14em] text-[#E0705C] shadow-[0_8px_20px_rgba(0,0,0,0.4)]"
                    >
                      SUSPENDED
                    </div>
                  )}
                </div>

                {/* Tactile margin badges */}
                <div className="absolute -bottom-1 right-0 z-20 flex flex-col items-end gap-1.5">
                  <span className="rounded-full border border-line bg-canvas px-2.5 py-1 font-mono text-[11px] font-medium text-ink shadow-[0_6px_16px_-8px_rgba(0,0,0,0.18)]">
                    {isQuarantined
                      ? "2 passports frozen · 0.4ms"
                      : "+1 sub-passport · $0 spend"}
                  </span>
                </div>
              </button>

              {/* Subtle status ledger right under the cover */}
              <div className="mt-5 flex flex-wrap items-center justify-center gap-2 text-center">
                {isQuarantined ? (
                  <p className="max-w-[360px] rounded-[10px] border border-block-line bg-block-soft px-3.5 py-2 text-[12.5px] leading-5 text-block">
                    <span className="font-semibold">Prompt injection caught:</span>{" "}
                    <span className="font-mono">AP-2026-0419</span> quarantined and child{" "}
                    <span className="font-mono">AP-2026-0420</span> invalidated in cascade.
                  </p>
                ) : (
                  <button
                    type="button"
                    onClick={() => setMode("booklet")}
                    className="inline-flex items-center gap-1.5 rounded-full border border-line bg-canvas px-3.5 py-1.5 text-[12.5px] font-medium text-muted shadow-[0_1px_2px_rgba(0,0,0,0.03)] transition-colors hover:border-line-strong hover:text-ink"
                  >
                    <BookOpen className="h-3.5 w-3.5" />
                    Click the passport to inspect its visas &amp; signed rules
                  </button>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Bottom archival inspection bar */}
        <div className="relative border-t border-line bg-canvas/90 px-3 py-2.5 backdrop-blur-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1" role="tablist" aria-label="Passport inspection modes">
              {MODES.map(({ id, label, icon: Icon }) => {
                const active = mode === id;
                return (
                  <button
                    key={id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setMode(id)}
                    className={`inline-flex h-8 items-center gap-1.5 rounded-[8px] px-2.5 text-[12.5px] font-semibold transition-all ${
                      active
                        ? id === "quarantined"
                          ? "bg-block text-white shadow-xs"
                          : "bg-ink text-on-ink shadow-xs"
                        : "text-muted hover:bg-surface hover:text-ink"
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" strokeWidth={1.8} />
                    {label}
                  </button>
                );
              })}
            </div>
            <span className="hidden font-mono text-[10.5px] tracking-[0.06em] text-faint sm:inline">
              {mode === "booklet"
                ? "DATA PAGE 01 · VISAS 02"
                : mode === "delegated"
                  ? "P_A ⊇ P_A_B · STRICT SUBSET"
                  : mode === "quarantined"
                    ? "CASCADING KILL SWITCH"
                    : "INTERACTIVE SPECIMEN"}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}

/** Faithful compact rendition of the real open cream guilloché passport spread */
function OpenMiniBooklet({ onClose }: { onClose: () => void }) {
  return (
    <div className="ap-booklet-unfold w-full max-w-[560px]">
      <div
        className="rounded-[16px] p-[2.5px] shadow-[0_30px_54px_-28px_rgba(0,0,0,0.45)]"
        style={{
          background:
            "linear-gradient(135deg,#fff 0%,#9a9a9a 12%,#2a2a2a 30%,#0e0e0e 55%,#bdbdbd 78%,#fff 90%,#6a6a6a 100%)",
        }}
      >
        <div className="grid grid-cols-1 gap-2 rounded-[13.5px] bg-[#111112] p-2 sm:grid-cols-2 sm:gap-0">
          {/* Page 01: Data Page */}
          <div
            className="relative flex flex-col overflow-hidden rounded-[8px] px-4 py-4 text-[#16150F] sm:rounded-r-[2px]"
            style={{ background: PAPER_LEFT }}
          >
            <svg
              className="pointer-events-none absolute inset-0 h-full w-full"
              viewBox="0 0 280 380"
              preserveAspectRatio="none"
              fill="none"
              aria-hidden
            >
              <path d="M-10 95 C 60 65, 110 125, 175 95 S 260 65, 300 95" stroke="#E7E5DE" />
              <path d="M-10 107 C 60 77, 110 137, 175 107 S 260 77, 300 107" stroke="#E7E5DE" />
              <circle cx="215" cy="275" r="76" stroke="#ECEAE3" />
              <circle cx="215" cy="275" r="54" stroke="#ECEAE3" />
            </svg>

            <div className="relative flex justify-between font-mono text-[8.5px] tracking-[0.12em] text-[#8A8882]">
              <span>AGENT PASSPORT · DATA</span>
              <span>01</span>
            </div>

            <div className="relative mt-3.5 flex items-start gap-3">
              <div className="flex flex-col items-center gap-1">
                <span className="flex h-[68px] w-[54px] items-center justify-center rounded-[5px] border border-[#DAD8D1] bg-white">
                  <AgentAvatar agentId="muse" size={42} className="!border-0" />
                </span>
                <span className="font-mono text-[7.5px] tracking-[0.12em] text-[#8A8882]">
                  HOLDER
                </span>
              </div>
              <dl className="grid flex-1 grid-cols-2 gap-x-2 gap-y-2 text-left">
                {[
                  ["HOLDER", "MUSE"],
                  ["TYPE", "P · Primary"],
                  ["PASSPORT NO.", "AP-2026-0419"],
                  ["ISSUED BY", "tobias's vault"],
                ].map(([k, v]) => (
                  <div key={k} className="min-w-0">
                    <dt className="font-mono text-[7.5px] tracking-[0.1em] text-[#8A8882]">
                      {k}
                    </dt>
                    <dd
                      className={`truncate font-semibold ${
                        k === "PASSPORT NO." ? "font-mono text-[10.5px]" : "text-[11.5px]"
                      }`}
                    >
                      {v}
                    </dd>
                  </div>
                ))}
              </dl>
            </div>

            <div className="relative mt-3.5 border-t border-[#E2E0D9] pt-2.5 text-left">
              <span className="font-mono text-[7.5px] tracking-[0.12em] text-[#8A8882]">
                PURPOSE OF TRAVEL
              </span>
              <p className="mt-0.5 text-[12px] font-semibold leading-[17px] tracking-[-0.01em]">
                &ldquo;Fix timeout bug on TobiasPerry/agent_passport and cover CI up to $200&rdquo;
              </p>
            </div>

            <div className="relative mt-3 grid grid-cols-2 gap-2.5 text-left">
              <div>
                <span className="font-mono text-[7.5px] tracking-[0.1em] text-[#8A8882]">
                  TIME LEFT
                </span>
                <div className="mt-1 h-1 overflow-hidden rounded-full bg-[#E6E4DD]">
                  <div className="h-full w-[78%] bg-[#16150F]" />
                </div>
                <span className="mt-1 block text-[10.5px] font-semibold">47m left</span>
              </div>
              <div>
                <span className="font-mono text-[7.5px] tracking-[0.1em] text-[#8A8882]">
                  ALLOWANCE
                </span>
                <div className="mt-1 h-1 overflow-hidden rounded-full bg-[#E6E4DD]">
                  <div className="h-full w-[20%] bg-[#16150F]" />
                </div>
                <span className="mt-1 block text-[10.5px] text-[#5E5C56]">
                  <strong className="text-[#16150F]">$40</strong> of $200
                </span>
              </div>
            </div>

            <div className="relative mt-auto pt-3.5 text-left">
              <div className="flex items-center gap-1.5 text-[10px] text-[#5E5C56]">
                <ShieldCheck className="h-3 w-3 text-[#16150F]" />
                <span>Signed by Vault · Ed25519</span>
              </div>
              <div className="mt-2 overflow-hidden whitespace-nowrap border-t border-dashed border-[#D6D4CC] pt-1.5 font-mono text-[8.5px] leading-[12px] tracking-[0.14em] text-[#3E3D38]">
                P&lt;AGP&lt;MUSE&lt;&lt;VALID&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;
                <br />
                20260419&lt;4AGP&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;06
              </div>
            </div>
          </div>

          {/* Page 02: Visas & Endorsements */}
          <div
            className="relative flex flex-col overflow-hidden rounded-[8px] px-4 py-4 text-[#16150F] sm:rounded-l-[2px]"
            style={{ background: PAPER_RIGHT }}
          >
            <div className="flex justify-between font-mono text-[8.5px] tracking-[0.12em] text-[#8A8882]">
              <span>VISAS &amp; ENDORSEMENTS</span>
              <span>02</span>
            </div>

            {/* Authentic rotated visa ink stamps */}
            <div className="mt-3.5 flex flex-wrap items-center gap-2.5">
              <div
                className="w-[138px] rounded-[5px] border-[1.5px] border-[rgba(30,29,25,0.82)] p-[2.5px]"
                style={{ transform: "rotate(-3.5deg)" }}
              >
                <div className="flex flex-col gap-0.5 rounded-[2.5px] border border-[rgba(30,29,25,0.82)] px-2 py-1.5 text-left font-mono text-[rgba(30,29,25,0.88)]">
                  <div className="flex justify-between text-[7.5px] tracking-[0.12em]">
                    <span>ENTRY VISA</span>
                    <span>13·12·26</span>
                  </div>
                  <span className="font-sans text-[13px] font-extrabold tracking-[0.06em]">
                    GITHUB
                  </span>
                  <span className="text-[7.5px] uppercase tracking-[0.05em]">
                    READ_REPO · CREATE_ISSUE
                  </span>
                </div>
              </div>

              <div
                className="flex h-[88px] w-[88px] items-center justify-center rounded-full border-[1.5px] border-[rgba(176,106,30,0.85)]"
                style={{ transform: "rotate(6deg)" }}
              >
                <div className="flex h-[76px] w-[76px] flex-col items-center justify-center rounded-full border border-dashed border-[rgba(176,106,30,0.72)] text-center font-mono text-[rgba(176,106,30,0.95)]">
                  <span className="text-[6.5px] tracking-[0.14em]">PAYMENTS</span>
                  <span className="font-sans text-[18px] font-extrabold leading-5">$200</span>
                  <span className="text-[6px] tracking-[0.1em]">ASK &gt; $100</span>
                </div>
              </div>
            </div>

            <div className="mt-4 border-t border-[#E2E0D9] pt-2.5 text-left">
              <span className="font-mono text-[7.5px] tracking-[0.12em] text-[#8A8882]">
                SIGNED HOUSE RULES
              </span>
              <ul className="mt-1.5 space-y-1 text-[11px] leading-[15px]">
                <li className="flex gap-2">
                  <span className="font-mono text-[9.5px] text-[#8A8882]">01</span>
                  <span>Only pay CI compute vendors named in the task.</span>
                </li>
                <li className="flex gap-2">
                  <span className="font-mono text-[9.5px] text-[#8A8882]">02</span>
                  <span>Never post tokens, keys, or secrets externally.</span>
                </li>
              </ul>
            </div>

            <div className="mt-auto pt-3 text-left">
              <span className="font-mono text-[7.5px] tracking-[0.12em] text-[#8A8882]">
                SUB-PASSPORT ISSUED FROM THIS ONE
              </span>
              <div className="mt-1.5 flex items-center gap-2.5 rounded-[8px] border border-[#E2E0D9] bg-white px-2.5 py-2">
                <PassportThumb state="valid" size={28} />
                <div className="min-w-0 flex-1">
                  <div className="text-[11.5px] font-semibold">Worker B</div>
                  <div className="truncate font-mono text-[9px] text-[#5E5C56]">
                    create_issue only · $0 spend · 5m TTL
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      <div className="mt-3 flex justify-center">
        <button
          type="button"
          onClick={onClose}
          className="font-mono text-[11px] text-muted underline decoration-line-strong underline-offset-4 hover:text-ink"
        >
          Close booklet back to cover
        </button>
      </div>
    </div>
  );
}

/** Side-by-side strict attenuation view */
function DelegatedSpreadView({ onOpenBooklet }: { onOpenBooklet: () => void }) {
  return (
    <div className="ap-fade-up flex w-full max-w-[540px] flex-col items-center gap-5">
      <div className="flex flex-col items-center gap-4 sm:flex-row sm:items-center sm:gap-5">
        <div className="flex flex-col items-center gap-2">
          <button
            type="button"
            onClick={onOpenBooklet}
            className="transition-transform hover:-translate-y-1"
            aria-label="Open primary Muse passport"
          >
            <PassportCover
              agentId="muse"
              displayName="Muse"
              number="AP-2026-0419"
              state="valid"
              width={168}
            />
          </button>
          <div className="text-center">
            <span className="font-mono text-[10.5px] font-semibold text-ink">
              P_A · Primary
            </span>
            <p className="font-mono text-[10px] text-muted">
              github + pagos ≤ $200 · 60m
            </p>
          </div>
        </div>

        {/* Mathematical attenuation connector */}
        <div className="flex flex-row items-center gap-1.5 sm:flex-col">
          <span className="rounded-full border border-line bg-canvas px-2.5 py-0.5 font-mono text-[10.5px] font-semibold text-ink">
            P_A_B ⊆ P_A
          </span>
          <span className="font-mono text-[10px] text-muted">strict subset</span>
        </div>

        <div className="flex flex-col items-center gap-2">
          <PassportCover
            agentId="github-worker-b"
            displayName="Worker B"
            number="AP-2026-0420"
            state="valid"
            sub
            width={154}
          />
          <div className="text-center">
            <span className="font-mono text-[10.5px] font-semibold text-ink">
              P_A_B · Sub-Passport
            </span>
            <p className="font-mono text-[10px] text-muted">
              create_issue only · $0 · 5m
            </p>
          </div>
        </div>
      </div>

      <p className="max-w-[440px] text-center text-[12.5px] leading-5 text-muted">
        Sub-agents generate their own Ed25519 keypair on the client and can only receive a
        mathematically narrower slice of their parent&apos;s scope.
      </p>
    </div>
  );
}
