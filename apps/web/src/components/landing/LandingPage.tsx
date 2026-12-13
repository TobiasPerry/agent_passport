"use client";

import { useEffect, useState } from "react";
import {
  ArrowDownRight,
  ArrowRight,
  Check,
  Globe,
  Lock,
  ShieldCheck,
  X,
} from "lucide-react";
import { ApLogo } from "@/components/ApLogo";
import { BorderControlSimulator } from "@/components/landing/BorderControlSimulator";
import { DelegationFlowSection } from "@/components/landing/DelegationFlowSection";
import { HeroPassportShowcase } from "@/components/landing/HeroPassportShowcase";
import { IntegrationWorkbench } from "@/components/landing/IntegrationWorkbench";

interface LandingPageProps {
  initialSignedIn: boolean;
  initialDisplayName?: string;
}

const ARCHITECTURE_PILLARS = [
  {
    index: "01",
    tag: "ED25519 + NONCE",
    title: "Offline-verifiable passport chains & replay protection",
    body: "Every passport and sub-passport carries canonical-JSON Ed25519 signatures chained to the Authority root key. Execution calls require single-use nonces within a ±60s window.",
    spec: "packages/core/src/crypto/passport.ts",
  },
  {
    index: "02",
    tag: "PROXY TAINT",
    title: "Automatic session taint tracking across Vault reads",
    body: "When an agent reads an external file, issue, or MCP response through the Vault, excerpts are retained server-side and automatically injected into Layer 2 on subsequent actions—even if a hijacked agent hides them.",
    spec: "rememberOutsideContent() -> judgeAction()",
  },
  {
    index: "03",
    tag: "MONOTONE CHIEF",
    title: "strictest(Deterministic, Semantic) verdict invariant",
    body: "Layer 1 checks live roles, quotas, UTC hours, and parameter rules in <1ms with zero LLM cost. Layer 2 (Jev classifier + house rules) can only tighten a verdict—never relax a hard block.",
    spec: "ALLOW < ESCALATE < DENY",
  },
  {
    index: "04",
    tag: "HITL CHECKPOINT",
    title: "Out-of-band Slack, webhook & multi-approver quorum",
    body: "Spend thresholds and suspicious intents pause cleanly at Checkpoint. Humans approve, deny, or freeze directly from Mission Control or Slack Block Kit—and Layer 1 re-verifies every rule before execution.",
    spec: "GET /api/approvals/:traceId?wait=25000",
  },
  {
    index: "05",
    tag: "OAUTH 2.1 + MCP",
    title: "Native MCP gateway & zero-dependency local stdio bridge",
    body: "Authenticate Cursor, Claude Desktop, OpenClaw, or Hermes via OAuth 2.1 + PKCE + CIMD/DCR. Dynamically filter tools/list to passport scope, or wrap local stdio MCP servers behind loopback Bearer auth.",
    spec: "/api/mcp · @agent-passport/bridge",
  },
  {
    index: "06",
    tag: "SEALED LEDGER",
    title: "Hash-chained audit log, outbound DLP & action rollback",
    body: "Vault Outbound DLP scans every outgoing payload for tokens, keys, JWTs, and SSNs before anything leaves. Every event is prev_hash-chained and signed; revoking a passport can automatically undo journaled mutations.",
    spec: "sealEvent() · rollbackPassportActions()",
  },
];

const PIPELINE_STEPS = [
  { step: "01", title: "Mint or OAuth", sub: "Minimal scope + Ed25519 sign" },
  { step: "02", title: "Signed Call", sub: "Nonce + request_signature" },
  { step: "03", title: "Layer 1 (<1ms)", sub: "Crypto, live roles, quotas" },
  { step: "04", title: "Layer 2 (Jev)", sub: "Intent, house rules & taint" },
  { step: "05", title: "Vault + DLP", sub: "Inject key & seal audit log" },
];

export function LandingPage({
  initialSignedIn,
  initialDisplayName,
}: LandingPageProps) {
  const [signedIn, setSignedIn] = useState(initialSignedIn);
  const [displayName, setDisplayName] = useState<string | undefined>(
    initialDisplayName
  );

  // Quietly sync session status in case cookies changed across tabs
  useEffect(() => {
    fetch("/api/session", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then(
        (
          data: {
            signed_in?: boolean;
            principal?: { display_name?: string } | null;
          } | null
        ) => {
          if (!data) return;
          setSignedIn(Boolean(data.signed_in));
          setDisplayName(data.principal?.display_name ?? undefined);
        }
      )
      .catch(() => {});
  }, []);

  return (
    <div className="min-h-screen bg-canvas text-ink">
      {/* Sticky Architectural Header */}
      <header className="sticky top-0 z-40 border-b border-line bg-canvas/92 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-[1260px] items-center justify-between gap-4 px-5 sm:px-8">
          <a
            href="#"
            className="flex items-center gap-2.5 transition-opacity hover:opacity-80"
          >
            <span className="flex h-[32px] w-[26px] items-center justify-center rounded-[5px] bg-ink">
              <Globe className="h-3.5 w-3.5 text-on-ink" strokeWidth={1.5} />
            </span>
            <span className="text-[15.5px] font-semibold tracking-[-0.015em]">
              Agent Passport
            </span>
            <span className="hidden rounded-[5px] border border-line bg-surface px-1.5 py-0.5 font-mono text-[9.5px] font-medium tracking-[0.1em] text-muted sm:inline">
              AUTHORITY
            </span>
          </a>

          <nav
            className="hidden items-center gap-6 text-[13.5px] font-medium text-muted md:flex"
            aria-label="Primary"
          >
            <a href="#why-vault" className="transition-colors hover:text-ink">
              The Vault
            </a>
            <a href="#simulator" className="transition-colors hover:text-ink">
              Border Control
            </a>
            <a href="#delegation" className="transition-colors hover:text-ink">
              Delegation
            </a>
            <a href="#architecture" className="transition-colors hover:text-ink">
              Architecture
            </a>
            <a href="#integrate" className="transition-colors hover:text-ink">
              Integrate
            </a>
            <a href="/docs" className="transition-colors hover:text-ink">
              Docs
            </a>
          </nav>

          <div className="flex items-center gap-2.5">
            {signedIn ? (
              <a
                href="/login"
                className="hidden items-center gap-1.5 rounded-[8px] border border-line bg-surface px-2.5 py-1.5 text-[12.5px] font-medium text-ink transition-colors hover:bg-surface-2 sm:inline-flex"
              >
                <span className="h-1.5 w-1.5 rounded-full bg-ok" />
                {displayName ? displayName.split(" ")[0] : "Signed in"}
              </a>
            ) : (
              <a
                href="/login?next=/app"
                className="hidden h-9 items-center rounded-[9px] border border-line px-3.5 text-[13.5px] font-semibold text-ink transition-colors hover:bg-surface sm:inline-flex"
              >
                Sign in
              </a>
            )}
            <a
              href="/app"
              className="inline-flex h-9 items-center gap-1.5 rounded-[9px] bg-ink px-3.5 text-[13.5px] font-semibold text-on-ink transition-colors hover:bg-ink-2"
            >
              <span>Mission Control</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </a>
          </div>
        </div>
      </header>

      <main>
        {/* ================================================================ */}
        {/* HERO SECTION                                                     */}
        {/* ================================================================ */}
        <section className="relative overflow-hidden border-b border-line">
          <div className="mx-auto grid max-w-[1260px] grid-cols-1 items-center gap-12 px-5 pb-16 pt-12 sm:px-8 sm:pb-24 sm:pt-16 lg:grid-cols-12 lg:gap-10 lg:py-20">
            {/* Left: Editorial Copy */}
            <div className="flex flex-col lg:col-span-6">
              <div className="flex items-center gap-2.5">
                <span className="inline-flex items-center gap-2 font-mono text-[11px] font-medium uppercase tracking-[0.14em] text-muted">
                  <span className="h-1.5 w-1.5 rounded-full bg-ink" />
                  00 / Credential &amp; Runtime Firewall for AI Agents
                </span>
              </div>

              <h1 className="mt-5 text-[42px] font-semibold leading-[1.01] tracking-[-0.04em] text-ink sm:text-[56px] lg:text-[64px]">
                Give your agents a passport, not your keys.
              </h1>

              <p className="mt-6 max-w-[520px] text-[17px] leading-[1.6] text-muted sm:text-[18px]">
                Keep GitHub, Slack, Linear, Vercel, MCP, and payment credentials
                sealed inside one headless Vault. Mint task-scoped Ed25519
                passports with{" "}
                <span className="font-medium text-ink">
                  &lt;1ms deterministic rules
                </span>
                ,{" "}
                <span className="font-medium text-ink">
                  semantic prompt-injection quarantine
                </span>
                , and a one-tap cascading kill switch.
              </p>

              {/* CTA Pair */}
              <div className="mt-8 flex flex-wrap items-center gap-3">
                <a
                  href="/app"
                  className="inline-flex h-[48px] items-center gap-2 rounded-[11px] bg-ink px-6 text-[15px] font-semibold text-on-ink shadow-[0_14px_30px_-16px_rgba(11,11,12,0.55)] transition-all hover:-translate-y-0.5 hover:bg-ink-2"
                >
                  <span>Open Mission Control</span>
                  <ArrowRight className="h-4 w-4" />
                </a>
                <a
                  href="#simulator"
                  className="inline-flex h-[48px] items-center gap-2 rounded-[11px] border border-line-strong bg-canvas px-5 text-[15px] font-semibold text-ink transition-colors hover:bg-surface"
                >
                  <span>Test Border Control</span>
                  <ArrowDownRight className="h-4 w-4 text-muted" />
                </a>
              </div>

              {/* Architectural Specimen Metrics */}
              <dl className="mt-10 grid grid-cols-3 gap-4 border-t border-line pt-6 sm:max-w-[500px]">
                <div>
                  <dt className="font-mono text-[10px] uppercase tracking-[0.12em] text-faint">
                    Keys in Agent
                  </dt>
                  <dd className="mt-1 font-mono text-[22px] font-semibold tracking-[-0.02em] text-ink sm:text-[26px]">
                    0
                  </dd>
                  <span className="text-[12px] text-muted">
                    Vault-only injection
                  </span>
                </div>
                <div>
                  <dt className="font-mono text-[10px] uppercase tracking-[0.12em] text-faint">
                    Layer 1 Block
                  </dt>
                  <dd className="mt-1 font-mono text-[22px] font-semibold tracking-[-0.02em] text-ink sm:text-[26px]">
                    &lt;1ms
                  </dd>
                  <span className="text-[12px] text-muted">
                    0ms LLM cost
                  </span>
                </div>
                <div>
                  <dt className="font-mono text-[10px] uppercase tracking-[0.12em] text-faint">
                    Proof Chain
                  </dt>
                  <dd className="mt-1 font-mono text-[22px] font-semibold tracking-[-0.02em] text-ink sm:text-[26px]">
                    Ed25519
                  </dd>
                  <span className="text-[12px] text-muted">
                    Sealed audit log
                  </span>
                </div>
              </dl>
            </div>

            {/* Right: Tactile Interactive Passport Specimen */}
            <div className="lg:col-span-6">
              <HeroPassportShowcase />
            </div>
          </div>
        </section>

        {/* ================================================================ */}
        {/* BEFORE vs AFTER ARCHITECTURAL LEDGER + REQUEST PIPELINE STRIP    */}
        {/* ================================================================ */}
        <section
          id="why-vault"
          className="scroll-mt-20 border-b border-line bg-surface/40 py-16 sm:py-24"
        >
          <div className="mx-auto max-w-[1260px] px-5 sm:px-8">
            <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
              <div className="max-w-[640px]">
                <span className="font-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-muted">
                  WHY PASSPORTS REPLACE .ENV KEYS
                </span>
                <h2 className="mt-2 text-[30px] font-semibold leading-[1.1] tracking-[-0.03em] text-ink sm:text-[40px]">
                  Raw API keys weren&apos;t built for autonomous software that reads the open web.
                </h2>
              </div>
              <p className="max-w-[360px] text-[14.5px] leading-6 text-muted">
                One poisoned webpage or runaway sub-agent turns a static token into
                unbounded blast radius. Agent Passport puts cryptographic border
                control between intent and execution.
              </p>
            </div>

            {/* Split Comparison Ledger */}
            <div className="mt-10 grid grid-cols-1 overflow-hidden rounded-[20px] border border-line lg:grid-cols-2">
              {/* Left: Raw Keys */}
              <div className="flex flex-col justify-between border-b border-line bg-surface p-6 sm:p-8 lg:border-b-0 lg:border-r">
                <div>
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-[11px] font-semibold uppercase tracking-[0.12em] text-block">
                      BEFORE · STATIC SECRETS IN .ENV
                    </span>
                    <span className="rounded-full border border-block-line bg-block-soft px-2.5 py-0.5 font-mono text-[10px] font-semibold text-block">
                      UNBOUNDED BLAST RADIUS
                    </span>
                  </div>

                  <ul className="mt-6 space-y-4">
                    {[
                      {
                        title: "Omnipotent keys inside the agent runtime",
                        desc: "Handing GITHUB_TOKEN or payment keys to an agent means any prompt injection inherits full account power.",
                      },
                      {
                        title: "Sub-agents copy parent credentials verbatim",
                        desc: "Helper workers get the same delete permissions and spend access as the orchestrator.",
                      },
                      {
                        title: "No semantic check before irreversible actions",
                        desc: "Syntactically valid transfers triggered by hidden webpage instructions execute silently.",
                      },
                      {
                        title: "Manual panic rotation when something goes wrong",
                        desc: "Revoking a leaked token breaks unrelated workflows and leaves no rollback trail.",
                      },
                    ].map((row) => (
                      <li key={row.title} className="flex items-start gap-3">
                        <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-block-line bg-block-soft text-block">
                          <X className="h-3 w-3" strokeWidth={2.5} />
                        </span>
                        <div>
                          <div className="text-[14.5px] font-semibold text-ink">
                            {row.title}
                          </div>
                          <p className="mt-0.5 text-[13.5px] leading-5 text-muted">
                            {row.desc}
                          </p>
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="mt-7 rounded-[11px] border border-line bg-canvas/70 px-3.5 py-2.5 font-mono text-[11.5px] text-muted">
                  <span className="text-block">LEAKED:</span>{" "}
                  GITHUB_TOKEN=ghp_•••••••• · STRIPE_KEY=sk_live_••••••••
                </div>
              </div>

              {/* Right: Agent Passport */}
              <div className="flex flex-col justify-between bg-canvas p-6 sm:p-8">
                <div>
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-[11px] font-semibold uppercase tracking-[0.12em] text-ink">
                      WITH AGENT PASSPORT · ZERO-KEY VAULT
                    </span>
                    <span className="rounded-full border border-ok-line bg-ok-soft px-2.5 py-0.5 font-mono text-[10px] font-semibold text-ok">
                      LEAST-PRIVILEGE BY DEFAULT
                    </span>
                  </div>

                  <ul className="mt-6 space-y-4">
                    {[
                      {
                        title: "Vault holds every raw key server-side",
                        desc: "Agents authenticate with their own Ed25519 key or MCP OAuth 2.1 token—never touching upstream secrets.",
                      },
                      {
                        title: "Per-task passports & strict sub-delegation",
                        desc: "Each task mints a short-lived passport with exact action/resource visas and signed house rules; sub-passports only shrink.",
                      },
                      {
                        title: "Two-layer Chief + proxy taint tracking",
                        desc: "Hard rules block escalations in <1ms (0 LLM cost); Jev inspects untrusted context & prior reads to quarantine hijacks.",
                      },
                      {
                        title: "One-tap Kill Switch with automatic rollback",
                        desc: "Revoking a parent passport invalidates every child instantly and compensates journaled GitHub/Pagos actions.",
                      },
                    ].map((row) => (
                      <li key={row.title} className="flex items-start gap-3">
                        <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-ok-line bg-ok-soft text-ok">
                          <Check className="h-3 w-3" strokeWidth={2.5} />
                        </span>
                        <div>
                          <div className="text-[14.5px] font-semibold text-ink">
                            {row.title}
                          </div>
                          <p className="mt-0.5 text-[13.5px] leading-5 text-muted">
                            {row.desc}
                          </p>
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="mt-7 flex items-center justify-between rounded-[11px] border border-line bg-surface px-3.5 py-2.5 font-mono text-[11.5px] text-ink">
                  <span className="flex items-center gap-2">
                    <Lock className="h-3.5 w-3.5" />
                    AP-2026-0419 · github:create_issue · ≤$200 · 47m left
                  </span>
                  <span className="text-ok">VERIFIED</span>
                </div>
              </div>
            </div>

            {/* Compact 5-Stage End-to-End Request Flow Ribbon */}
            <div className="mt-6 grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-5">
              {PIPELINE_STEPS.map((item) => (
                <div
                  key={item.step}
                  className="flex flex-col gap-1 rounded-[12px] border border-line bg-canvas px-4 py-3"
                >
                  <span className="font-mono text-[10px] font-semibold tracking-[0.12em] text-faint">
                    STEP {item.step}
                  </span>
                  <span className="text-[13.5px] font-semibold text-ink">
                    {item.title}
                  </span>
                  <span className="text-[12px] leading-4 text-muted">
                    {item.sub}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* ================================================================ */}
        {/* INTERACTIVE LIVE BORDER CONTROL SIMULATOR                        */}
        {/* ================================================================ */}
        <section
          id="simulator"
          className="scroll-mt-20 border-b border-line py-16 sm:py-24"
        >
          <div className="mx-auto max-w-[1260px] px-5 sm:px-8">
            <div className="mb-10 flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
              <div className="max-w-[640px]">
                <span className="font-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-muted">
                  01 / INTERACTIVE BORDER CONTROL
                </span>
                <h2 className="mt-2 text-[30px] font-semibold leading-[1.1] tracking-[-0.03em] text-ink sm:text-[40px]">
                  Watch an agent request clear—or fail—the two-layer Chief.
                </h2>
              </div>
              <p className="max-w-[380px] text-[14.5px] leading-6 text-muted">
                Select any real scenario below to inspect deterministic checks,
                semantic risk scoring, live Slack approval checkpoints, proxy taint
                quarantine, and Vault DLP.
              </p>
            </div>

            <BorderControlSimulator />
          </div>
        </section>

        {/* ================================================================ */}
        {/* ATTENUATED DELEGATION + LIVE CASCADING KILL SWITCH               */}
        {/* ================================================================ */}
        <section
          id="delegation"
          className="scroll-mt-20 border-b border-line bg-surface/35 py-16 sm:py-24"
        >
          <div className="mx-auto max-w-[1260px] px-5 sm:px-8">
            <div className="mb-10 flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
              <div className="max-w-[640px]">
                <span className="font-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-muted">
                  02 / DELEGATION &amp; KILL SWITCH
                </span>
                <h2 className="mt-2 text-[30px] font-semibold leading-[1.1] tracking-[-0.03em] text-ink sm:text-[40px]">
                  Delegate to sub-agents with mathematically smaller passports.
                </h2>
              </div>
              <p className="max-w-[370px] text-[14.5px] leading-6 text-muted">
                Every sub-passport inherits its parent&apos;s house rules and expiry,
                proves strict scope narrowing at mint time, and dies the instant its
                parent is revoked.
              </p>
            </div>

            <DelegationFlowSection />
          </div>
        </section>

        {/* ================================================================ */}
        {/* SWISS ARCHITECTURAL SPECIFICATION MATRIX                         */}
        {/* ================================================================ */}
        <section
          id="architecture"
          className="scroll-mt-20 border-b border-line py-16 sm:py-24"
        >
          <div className="mx-auto max-w-[1260px] px-5 sm:px-8">
            <div className="mb-10 max-w-[660px]">
              <span className="font-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-muted">
                03 / SECURITY ARCHITECTURE
              </span>
              <h2 className="mt-2 text-[30px] font-semibold leading-[1.1] tracking-[-0.03em] text-ink sm:text-[40px]">
                Engineered like cryptographic border control, not a prompt wrapper.
              </h2>
            </div>

            <div className="grid grid-cols-1 gap-px overflow-hidden rounded-[20px] border border-line bg-line md:grid-cols-2 lg:grid-cols-3">
              {ARCHITECTURE_PILLARS.map((item) => (
                <article
                  key={item.index}
                  className="flex flex-col justify-between bg-canvas p-6 transition-colors hover:bg-surface/40 sm:p-7"
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[11px] font-semibold text-faint">
                        {item.index}
                      </span>
                      <span className="rounded-full border border-line bg-surface px-2.5 py-0.5 font-mono text-[9.5px] font-semibold tracking-[0.08em] text-muted">
                        {item.tag}
                      </span>
                    </div>
                    <h3 className="mt-4 text-[18px] font-semibold leading-[1.25] tracking-[-0.02em] text-ink">
                      {item.title}
                    </h3>
                    <p className="mt-2.5 text-[14px] leading-[1.6] text-muted">
                      {item.body}
                    </p>
                  </div>

                  <div className="mt-6 border-t border-line pt-3 font-mono text-[11px] text-faint">
                    {item.spec}
                  </div>
                </article>
              ))}
            </div>
          </div>
        </section>

        {/* ================================================================ */}
        {/* DEVELOPER INTEGRATION WORKBENCH                                  */}
        {/* ================================================================ */}
        <section
          id="integrate"
          className="scroll-mt-20 border-b border-line bg-surface/35 py-16 sm:py-24"
        >
          <div className="mx-auto max-w-[1260px] px-5 sm:px-8">
            <div className="mb-10 flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
              <div className="max-w-[640px]">
                <span className="font-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-muted">
                  04 / DROP-IN INTEGRATION
                </span>
                <h2 className="mt-2 text-[30px] font-semibold leading-[1.1] tracking-[-0.03em] text-ink sm:text-[40px]">
                  Headless core. Connect any agent or MCP client in minutes.
                </h2>
              </div>
              <p className="max-w-[360px] text-[14.5px] leading-6 text-muted">
                Use the zero-UI TypeScript SDK, drop passport-gated tools into
                Vercel AI SDK, or connect Cursor and Claude Desktop over MCP OAuth
                2.1.
              </p>
            </div>

            <IntegrationWorkbench />
          </div>
        </section>

        {/* ================================================================ */}
        {/* CLOSING OBSIDIAN DIPLOMATIC SEAL CTA                             */}
        {/* ================================================================ */}
        <section className="py-16 sm:py-24">
          <div className="mx-auto max-w-[1260px] px-5 sm:px-8">
            {/* Machined-chrome outer bevel echoing PassportCover */}
            <div
              className="rounded-[24px] p-[2px] shadow-[0_36px_70px_-34px_rgba(0,0,0,0.55)]"
              style={{
                background:
                  "linear-gradient(135deg,#ffffff 0%,#9a9a9a 14%,#2a2a2a 32%,#0e0e0e 55%,#bdbdbd 78%,#ffffff 92%,#6a6a6a 100%)",
              }}
            >
              <div
                className="relative overflow-hidden rounded-[22px] px-6 py-12 text-white sm:px-12 sm:py-16"
                style={{
                  background:
                    "radial-gradient(110% 100% at 18% 15%, #262629 0%, #111113 48%, #070708 100%)",
                }}
              >
                {/* Delicate security guilloché waves on dark obsidian */}
                <svg
                  className="pointer-events-none absolute inset-0 h-full w-full opacity-[0.09]"
                  viewBox="0 0 1200 420"
                  preserveAspectRatio="none"
                  fill="none"
                  aria-hidden
                >
                  <path
                    d="M-40 120 C 200 30, 420 220, 680 120 S 1020 30, 1260 130"
                    stroke="#ffffff"
                    strokeWidth="1.2"
                  />
                  <path
                    d="M-40 144 C 200 54, 420 244, 680 144 S 1020 54, 1260 154"
                    stroke="#ffffff"
                    strokeWidth="1.2"
                  />
                  <path
                    d="M-40 168 C 200 78, 420 268, 680 168 S 1020 78, 1260 178"
                    stroke="#ffffff"
                    strokeWidth="1.2"
                  />
                  <circle cx="980" cy="210" r="180" stroke="#ffffff" strokeWidth="1" />
                  <circle cx="980" cy="210" r="136" stroke="#ffffff" strokeWidth="0.8" strokeDasharray="3 5" />
                </svg>

                <div className="relative flex flex-col items-start justify-between gap-10 lg:flex-row lg:items-center">
                  <div className="max-w-[640px]">
                    <span className="inline-flex items-center gap-2 font-mono text-[11px] tracking-[0.14em] text-[#a9a9a6]">
                      <ShieldCheck className="h-3.5 w-3.5 text-[#e4c893]" />
                      PASSPORT AUTHORITY · MISSION CONTROL
                    </span>
                    <h2 className="mt-4 text-[32px] font-semibold leading-[1.08] tracking-[-0.035em] text-white sm:text-[46px]">
                      Lock your keys in the Vault. Hand your agents a passport.
                    </h2>
                    <p className="mt-4 max-w-[520px] text-[15.5px] leading-6 text-[#b5b5b2]">
                      Step into Mission Control to inspect live passports, connect
                      your Vault systems, approve high-risk checkpoints, or run the
                      5-beat prompt-injection &amp; kill-switch demo.
                    </p>

                    <div className="mt-8 flex flex-wrap items-center gap-3">
                      <a
                        href="/app"
                        className="inline-flex h-[48px] items-center gap-2 rounded-[11px] bg-white px-6 text-[15px] font-semibold text-[#0b0b0c] transition-transform hover:-translate-y-0.5 hover:bg-[#f2f2f0]"
                      >
                        <span>Open Mission Control</span>
                        <ArrowRight className="h-4 w-4" />
                      </a>
                      <a
                        href="/login?next=/app"
                        className="inline-flex h-[48px] items-center rounded-[11px] border border-white/20 bg-white/5 px-5 text-[15px] font-semibold text-white transition-colors hover:bg-white/10"
                      >
                        {signedIn ? "Switch account" : "Sign in with SSO or Key"}
                      </a>
                    </div>
                  </div>

                  {/* Embossed Diplomatic Seal */}
                  <div className="hidden shrink-0 flex-col items-center gap-3 lg:flex">
                    <ApLogo className="h-36 w-36" tone="gold" withSeal />
                    <span className="font-mono text-[10px] tracking-[0.18em] text-[#9a9a97]">
                      ED25519 · ZERO-KEY VAULT
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>
      </main>

      {/* Architectural Footer */}
      <footer className="border-t border-line bg-surface/50 py-10">
        <div className="mx-auto flex max-w-[1260px] flex-col items-start justify-between gap-6 px-5 sm:flex-row sm:items-center sm:px-8">
          <div className="flex items-center gap-2.5">
            <span className="flex h-7 w-6 items-center justify-center rounded-[4px] bg-ink">
              <Globe className="h-3.5 w-3.5 text-on-ink" strokeWidth={1.5} />
            </span>
            <div className="flex flex-col">
              <span className="text-[14px] font-semibold tracking-[-0.01em] text-ink">
                Agent Passport
              </span>
              <span className="font-mono text-[10.5px] text-muted">
                Least-Privilege Passports &amp; Runtime Firewall for AI Agents
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-5 font-mono text-[11.5px] text-muted">
            <a href="/app" className="hover:text-ink">
              /app
            </a>
            <a href="/docs" className="hover:text-ink">
              /docs
            </a>
            <a href="/login?next=/app" className="hover:text-ink">
              /login
            </a>
            <a href="#simulator" className="hover:text-ink">
              Border Control
            </a>
            <a href="#integrate" className="hover:text-ink">
              SDK &amp; MCP
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
}
