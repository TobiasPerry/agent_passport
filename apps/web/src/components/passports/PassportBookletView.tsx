"use client";

// OWNED BY: DEV 3 (see DEV3_MISSION_CONTROL.md)
// One passport opened as a booklet spread (Paper artboard "07 · Passport opened").

import { useEffect, useState } from "react";
import { ChevronLeft, ShieldCheck } from "lucide-react";
import type {
  AgentPassport,
  AgentProfile,
  PassportUsage,
  TraceEvent,
  UpstreamMcpServerSummary,
} from "@agent-passport/contracts";
import { AgentAvatar } from "@/components/AgentAvatar";
import { passportNumberFor } from "@/components/ChromePassportCard";
import { PassportThumb } from "@/components/passports/PassportCover";
import { getAgentMeta } from "@/lib/agentMeta";
import { STATE_LABEL, money, passportState, stampDate, timeLeft, visasFor, type Visa } from "@/lib/passports";

interface PassportBookletViewProps {
  passport: AgentPassport;
  passports: AgentPassport[];
  agents: AgentProfile[];
  traces: TraceEvent[];
  usage?: Record<string, PassportUsage>;
  upstreams?: UpstreamMcpServerSummary[];
  rootPrincipal: string;
  revokingId: string | null;
  onClose: () => void;
  onOpen: (passport: AgentPassport) => void;
  onRevoke: (passportId: string, rollback?: boolean) => Promise<void>;
  onShowProof: (passport: AgentPassport) => void;
  onTravelLog: () => void;
}

const PAPER_LEFT = "linear-gradient(90deg,#F7F6F2 0%,#F4F3EE 88%,#DDDCD6 100%)";
const PAPER_RIGHT = "linear-gradient(90deg,#DDDCD6 0%,#F4F3EE 12%,#F7F6F2 100%)";

function mrz(name: string, num: string, freedom: string) {
  const pad = (s: string, n: number) => (s + "<".repeat(n)).slice(0, n);
  const holder = name.toUpperCase().replace(/[^A-Z]+/g, "<");
  const digits = num.replace(/\D/g, "");
  return [pad(`P<AGP<${holder}<<${freedom}`, 30), pad(`${digits}<4AGP`, 26) + "<<06"];
}

function Label({ children }: { children: React.ReactNode }) {
  return <span className="font-mono text-[9.5px] tracking-[0.12em] text-[#8A8882]">{children}</span>;
}

export function PassportBookletView({
  passport,
  passports,
  agents,
  traces,
  usage,
  upstreams = [],
  rootPrincipal,
  revokingId,
  onClose,
  onOpen,
  onRevoke,
  onShowProof,
  onTravelLog,
}: PassportBookletViewProps) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(t);
  }, []);

  const agentName = (id: string) => getAgentMeta(id, agents.find((a) => a.agent_id === id)?.display_name).name;
  const state = passportState(passport, now);
  const number = passportNumberFor(passport.passport_id);
  const holder = agentName(passport.subject_agent_id);
  const parent = passport.parent_passport_id ? passports.find((p) => p.passport_id === passport.parent_passport_id) : undefined;
  const subs = passports.filter((p) => p.parent_passport_id === passport.passport_id);
  const visas = visasFor(passport, upstreams);
  const used = usage?.[passport.passport_id];
  const spent = used?.spent_cents ?? 0;
  const allowance = passport.scope.max_spend_cents;
  const lifetime = Math.max(1, passport.expires_at - passport.issued_at);
  const left = Math.max(0, passport.expires_at - now);
  const entries = traces.filter((t) => t.passport_id === passport.passport_id).length;
  const issuer = parent ? `${agentName(parent.subject_agent_id)}'s passport` : `${rootPrincipal.replace(/^root:/, "")}'s vault`;
  const endorsements = passport.house_rules ?? [];
  const [l1, l2] = mrz(holder, number, state === "valid" ? "VALID" : state.toUpperCase());
  const canRevoke = state === "valid" || state === "suspended";

  return (
    <div className="flex flex-col items-center">
      <div className="flex w-full items-center justify-between">
        <nav className="flex items-center gap-2 text-[13px] font-medium text-muted" aria-label="Breadcrumb">
          <button type="button" onClick={onClose} className="hover:text-ink">
            Passports
          </button>
          {parent && (
            <>
              <span>/</span>
              <button type="button" onClick={() => onOpen(parent)} className="font-mono hover:text-ink">
                {passportNumberFor(parent.passport_id)}
              </button>
            </>
          )}
          <span>/</span>
          <span className="font-mono text-ink">{number}</span>
        </nav>
        <button type="button" onClick={onClose} className="flex items-center gap-1.5 text-[13px] font-semibold text-muted hover:text-ink">
          <ChevronLeft className="h-3.5 w-3.5" /> Close passport
        </button>
      </div>

      {/* Booklet */}
      <div
        className="mt-9 w-full max-w-[926px] rounded-[18px] p-[3px] shadow-[0_40px_70px_-34px_rgba(0,0,0,0.5)]"
        style={{
          background:
            state === "suspended"
              ? "linear-gradient(135deg,#fff 0%,#b47a6e 14%,#2a1210 34%,#0e0505 55%,#d9a79c 78%,#fff 90%,#6a3a32 100%)"
              : "linear-gradient(135deg,#fff 0%,#9a9a9a 12%,#2a2a2a 30%,#0e0e0e 55%,#bdbdbd 78%,#fff 90%,#6a6a6a 100%)",
        }}
      >
        <div className={`flex flex-col rounded-[15px] p-2.5 md:flex-row ${state === "suspended" ? "bg-[#1d0f0c]" : "bg-[#111112]"}`}>
          {/* Data page */}
          <section
            className="relative flex min-h-[600px] flex-1 flex-col overflow-hidden rounded-[9px] px-[30px] pb-[26px] pt-[30px] text-[#16150F] md:rounded-r-[2px]"
            style={{ background: PAPER_LEFT, opacity: state === "revoked" || state === "expired" ? 0.82 : 1 }}
            aria-label="Data page"
          >
            <svg className="pointer-events-none absolute inset-0 h-full w-full" viewBox="0 0 440 620" preserveAspectRatio="none" fill="none" aria-hidden>
              <path d="M-20 140 C 80 100, 160 180, 240 140 S 400 100, 470 140" stroke="#E7E5DE" />
              <path d="M-20 156 C 80 116, 160 196, 240 156 S 400 116, 470 156" stroke="#E7E5DE" />
              <path d="M-20 172 C 80 132, 160 212, 240 172 S 400 132, 470 172" stroke="#E7E5DE" />
              <circle cx="330" cy="420" r="120" stroke="#ECEAE3" />
              <circle cx="330" cy="420" r="90" stroke="#ECEAE3" />
            </svg>
            <div className="relative flex justify-between">
              <Label>{parent ? "SUB-PASSPORT · DATA PAGE" : "AGENT PASSPORT · DATA PAGE"}</Label>
              <Label>01</Label>
            </div>

            <div className="relative mt-[26px] flex gap-[22px]">
              <div className="flex flex-col items-center gap-2">
                <span className="flex h-[130px] w-[104px] items-center justify-center rounded-[6px] border border-[#DAD8D1] bg-white">
                  <AgentAvatar agentId={passport.subject_agent_id} size={76} className="!border-0" />
                </span>
                <Label>HOLDER</Label>
              </div>
              <dl className="grid flex-1 grid-cols-2 content-start gap-x-4 gap-y-3.5">
                {[
                  ["TYPE", parent ? "S · Sub-passport" : "P · Primary"],
                  ["HOLDER", holder.toUpperCase()],
                  ["PASSPORT NO.", number],
                  ["ISSUED BY", issuer],
                  ["DATE OF ISSUE", stampDate(passport.issued_at)],
                  ["VALID UNTIL", stampDate(passport.expires_at)],
                ].map(([k, v]) => (
                  <div key={k} className="flex min-w-0 flex-col gap-0.5">
                    <dt>
                      <Label>{k}</Label>
                    </dt>
                    <dd
                      className={`truncate font-semibold ${k === "PASSPORT NO." ? "font-mono text-[13.5px] tracking-[0.02em]" : "text-[15px] tracking-[-0.01em]"}`}
                      title={v}
                    >
                      {v}
                    </dd>
                  </div>
                ))}
              </dl>
            </div>

            <div className="relative mt-[26px] flex flex-col gap-1.5 border-t border-[#E2E0D9] pt-[18px]">
              <Label>PURPOSE OF TRAVEL / OBJET DU VOYAGE</Label>
              <p className="text-[17px] font-semibold leading-6 tracking-[-0.01em]">&ldquo;{passport.mandate_intent}&rdquo;</p>
            </div>

            <div className="relative mt-[22px] grid grid-cols-2 gap-4">
              <div className="flex flex-col gap-1.5">
                <Label>{state === "valid" ? "TIME LEFT" : "STATUS"}</Label>
                <div className="flex h-1.5 overflow-hidden rounded-full bg-[#E6E4DD]">
                  <div className="h-full bg-[#16150F]" style={{ width: `${state === "valid" ? (left / lifetime) * 100 : 0}%` }} />
                </div>
                <span className="text-[13px] text-[#5E5C56]">
                  {state === "valid" ? (
                    <>
                      <span className="font-semibold text-[#16150F]">{timeLeft(left)}</span> left
                    </>
                  ) : (
                    <span className={`font-semibold ${state === "suspended" || state === "revoked" ? "text-block" : "text-[#16150F]"}`}>
                      {STATE_LABEL[state]}
                    </span>
                  )}
                </span>
              </div>
              <div className="flex flex-col gap-1.5">
                <Label>ALLOWANCE USED</Label>
                <div className="flex h-1.5 overflow-hidden rounded-full bg-[#E6E4DD]">
                  <div className="h-full bg-[#16150F]" style={{ width: `${allowance > 0 ? Math.min(100, (spent / allowance) * 100) : 0}%` }} />
                </div>
                <span className="text-[13px] text-[#5E5C56]">
                  {allowance > 0 ? (
                    <>
                      <span className="font-semibold text-[#16150F]">{money(spent)}</span> of {money(allowance)}
                    </>
                  ) : (
                    "No allowance"
                  )}
                </span>
              </div>
            </div>

            <div className="relative mt-auto flex flex-col gap-3 pt-6">
              <button
                type="button"
                onClick={() => onShowProof(passport)}
                className="flex w-fit items-center gap-2 text-[12px] text-[#5E5C56] hover:text-[#16150F]"
              >
                <ShieldCheck className="h-3.5 w-3.5 text-[#16150F]" />
                Signed by the vault · Ed25519 · <span className="underline underline-offset-2">view proof</span>
              </button>
              <div className="overflow-hidden whitespace-nowrap border-t border-dashed border-[#D6D4CC] pt-2.5 font-mono text-[11px] leading-4 tracking-[0.16em] text-[#3E3D38]">
                {l1}
                <br />
                {l2}
              </div>
            </div>
          </section>

          {/* Visas page */}
          <section
            className="relative mt-2.5 flex min-h-[600px] flex-1 flex-col overflow-hidden rounded-[9px] pb-[26px] pl-[34px] pr-[30px] pt-[30px] text-[#16150F] md:mt-0 md:rounded-l-[2px]"
            style={{ background: PAPER_RIGHT, opacity: state === "revoked" || state === "expired" ? 0.82 : 1 }}
            aria-label="Visas and endorsements"
          >
            <div className="flex justify-between">
              <Label>VISAS</Label>
              <Label>02</Label>
            </div>

            {visas.length === 0 ? (
              <p className="mt-6 text-[14px] text-[#5E5C56]">No visas on this passport.</p>
            ) : (
              <div className="mt-5 flex flex-wrap items-start gap-x-3 gap-y-5">
                {visas.map((v, i) => (
                  <VisaStamp key={v.key} visa={v} date={passport.issued_at} tilt={i % 2 === 0 ? -4 : 6} />
                ))}
              </div>
            )}

            <div className="mt-7 flex flex-col gap-2.5 border-t border-[#E2E0D9] pt-4">
              <Label>ENDORSEMENTS</Label>
              {endorsements.length === 0 ? (
                <span className="text-[14px] text-[#5E5C56]">None. Add them on {holder}&apos;s agent page.</span>
              ) : (
                endorsements.map((r, i) => (
                  <div key={r} className="flex gap-2.5 text-[14px] leading-5">
                    <span className="pt-0.5 font-mono text-[11px] text-[#8A8882]">{String(i + 1).padStart(2, "0")}</span>
                    {r}
                  </div>
                ))
              )}
            </div>

            <div className="mt-auto flex flex-col gap-2.5 border-t border-[#E2E0D9] pt-4">
              <Label>SUB-PASSPORTS ISSUED FROM THIS ONE</Label>
              {subs.length === 0 ? (
                <span className="text-[13px] text-[#5E5C56]">None yet. Helpers get narrower sub-passports from this one.</span>
              ) : (
                subs.map((s) => {
                  const st = passportState(s, now);
                  return (
                    <button
                      key={s.passport_id}
                      type="button"
                      onClick={() => onOpen(s)}
                      className="flex items-center gap-3.5 rounded-[10px] border border-[#E2E0D9] bg-white p-2.5 text-left hover:border-[#BDBBB3]"
                    >
                      <PassportThumb state={st} size={44} />
                      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                        <span className="text-[14px] font-semibold">{agentName(s.subject_agent_id)}</span>
                        <span className="line-clamp-1 text-[12px] text-[#5E5C56]">
                          {s.mandate_intent} · {st === "valid" ? `${timeLeft(s.expires_at - now)} left` : STATE_LABEL[st]}
                        </span>
                        <span className="font-mono text-[10px] tracking-[0.08em] text-[#8A8882]">{passportNumberFor(s.passport_id)}</span>
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </section>
        </div>
      </div>

      <div className="mt-7 flex w-full max-w-[926px] flex-wrap items-center gap-2.5">
        <button type="button" onClick={onTravelLog} className="h-[42px] rounded-[10px] border border-line px-4 text-[14px] font-semibold hover:bg-surface">
          Travel log · {entries} {entries === 1 ? "entry" : "entries"}
        </button>
        {canRevoke && (
          <>
            {subs.length > 0 && (
              <span className="ml-auto text-[13px] text-muted">
                Revoking also revokes {subs.length} sub-passport{subs.length > 1 ? "s" : ""}
              </span>
            )}
            <button
              type="button"
              disabled={revokingId === passport.passport_id}
              onClick={() => onRevoke(passport.passport_id)}
              className={`h-[42px] rounded-[10px] border border-block-line px-4 text-[14px] font-semibold text-block hover:bg-block-soft disabled:opacity-60 ${
                subs.length > 0 ? "" : "ml-auto"
              }`}
            >
              {revokingId === passport.passport_id ? "Revoking…" : "Revoke passport"}
            </button>
            {[passport, ...subs].some((p) => (usage?.[p.passport_id]?.calls ?? 0) > 0) && (
              <button
                type="button"
                disabled={revokingId === passport.passport_id}
                onClick={() => onRevoke(passport.passport_id, true)}
                title="Revokes it and reverses what it did, where that is possible"
                className="h-[42px] rounded-[10px] bg-block px-4 text-[14px] font-semibold text-white hover:opacity-90 disabled:opacity-60"
              >
                Revoke &amp; undo actions
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
}

function VisaStamp({ visa, date, tilt }: { visa: Visa; date: number; tilt: number }) {
  const d = new Date(date);
  const dd = `${String(d.getDate()).padStart(2, "0")}·${String(d.getMonth() + 1).padStart(2, "0")}·${String(d.getFullYear()).slice(2)}`;
  if (visa.kind === "payments") {
    return (
      <div
        className="flex h-[150px] w-[150px] shrink-0 items-center justify-center rounded-full border-2 border-[rgba(176,106,30,0.85)]"
        style={{ transform: `rotate(${tilt}deg)` }}
      >
        <div className="flex h-[132px] w-[132px] flex-col items-center justify-center gap-0.5 rounded-full border border-dashed border-[rgba(176,106,30,0.7)] px-2 text-center font-mono text-[rgba(176,106,30,0.95)]">
          <span className="text-[10px] tracking-[0.16em]">PAYMENTS</span>
          <span className="font-sans text-[28px] font-extrabold leading-8">{money(visa.allowanceCents ?? 0)}</span>
          <span className="text-[9px] tracking-[0.12em]">ALLOWANCE</span>
          {visa.asksAboveCents !== undefined && (
            <span className="mt-1 text-[9px] tracking-[0.06em]">ASKS ABOVE {money(visa.asksAboveCents)}</span>
          )}
          {visa.where && <span className="max-w-[110px] truncate text-[8.5px]">{visa.where}</span>}
        </div>
      </div>
    );
  }
  return (
    <div
      className="w-[200px] shrink-0 rounded-[6px] border-2 border-[rgba(30,29,25,0.82)] p-1"
      style={{ transform: `rotate(${tilt}deg)` }}
    >
      <div className="flex flex-col gap-1 rounded-[3px] border border-[rgba(30,29,25,0.82)] px-3 py-2.5 font-mono text-[rgba(30,29,25,0.88)]">
        <div className="flex justify-between text-[10px] tracking-[0.14em]">
          <span>{visa.kind === "system" ? "SYSTEM VISA" : "ENTRY VISA"}</span>
          <span>{dd}</span>
        </div>
        <span className="truncate font-sans text-[20px] font-extrabold uppercase tracking-[0.06em]">{visa.service}</span>
        <span className="line-clamp-2 text-[10px] uppercase tracking-[0.06em]">{visa.rights.join(" · ")}</span>
        {visa.where && <span className="truncate text-[9.5px] text-[rgba(30,29,25,0.6)]">{visa.where}</span>}
      </div>
    </div>
  );
}
