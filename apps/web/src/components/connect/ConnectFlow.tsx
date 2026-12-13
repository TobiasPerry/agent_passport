"use client";

// OWNED BY: DEV 3 (see DEV3_MISSION_CONTROL.md)
// Connect → choose agent → agent-specific guide → passport issued.
// Paper artboards 01–03 in "Agent Passport · Connect flow".

import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, Check, Copy, Plus } from "lucide-react";
import type {
  AgentPassport,
  AgentProfile,
  CapabilityScope,
  ConnectedCimdClient,
} from "@agent-passport/contracts";
import { AgentAvatar } from "@/components/AgentAvatar";
import { ChromePassportCard, passportNumberFor } from "@/components/ChromePassportCard";
import { HouseRulesEditor } from "@/components/rules/HouseRulesEditor";
import {
  CONNECTABLE_AGENT_IDS,
  MCP_CLIENT_GUIDES,
  getAgentMeta,
  type McpClientGuide,
} from "@/lib/agentMeta";

type Step = "choose" | "guide" | "done";
type Choice = (typeof CONNECTABLE_AGENT_IDS)[number] | "other";
export type Freedom = "Cautious" | "Balanced" | "Autonomous";

const FREEDOM: { id: Freedom; detail: string }[] = [
  { id: "Cautious", detail: "Asks before any spending" },
  { id: "Balanced", detail: "Uses the limits you already set" },
  { id: "Autonomous", detail: "Spends alone up to its limit" },
];

interface ConnectFlowProps {
  agents: AgentProfile[];
  passports: AgentPassport[];
  /** MCP clients that finished the OAuth consent screen (from /api/state). */
  connectedClients: ConnectedCimdClient[];
  developerMode: boolean;
  onSaveCeiling: (agentId: string, scope: CapabilityScope) => Promise<void>;
  onSendTestCheckIn: (agentId: string) => Promise<void>;
  onOpenAgent: (agentId: string) => void;
  onCancel: () => void;
}

function useOrigin() {
  const [origin, setOrigin] = useState("http://localhost:3000");
  useEffect(() => setOrigin(window.location.origin), []);
  return origin;
}

function CopyField({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex items-center gap-3 rounded-[10px] bg-ink py-3 pl-4 pr-3">
      <code className="min-w-0 flex-1 truncate font-mono text-[13px] text-[#f1f1f1]">{value}</code>
      <button
        type="button"
        aria-label={`Copy ${label}`}
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(value);
            setCopied(true);
            setTimeout(() => setCopied(false), 1600);
          } catch {
            /* clipboard blocked */
          }
        }}
        className="flex h-[30px] shrink-0 items-center gap-1.5 rounded-[7px] bg-[#2a2a2c] px-2.5 text-[12px] font-semibold text-[#f1f1f1] hover:bg-[#3a3a3c]"
      >
        {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
        {copied ? "Copied" : "Copy"}
      </button>
    </div>
  );
}

function CodeBlock({ code, label, caption }: { code: string; label: string; caption?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="overflow-hidden rounded-[10px] bg-ink">
      <div className="flex items-center justify-between gap-3 border-b border-white/10 py-2 pl-4 pr-2">
        <span className="truncate font-mono text-[12px] text-[#a1a1a6]">{caption ?? label}</span>
        <button
          type="button"
          aria-label={`Copy ${label}`}
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(code);
              setCopied(true);
              setTimeout(() => setCopied(false), 1600);
            } catch {
              /* clipboard blocked */
            }
          }}
          className="flex h-[28px] shrink-0 items-center gap-1.5 rounded-[7px] bg-[#2a2a2c] px-2.5 text-[12px] font-semibold text-[#f1f1f1] hover:bg-[#3a3a3c]"
        >
          {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <pre className="overflow-x-auto px-4 py-3.5 font-mono text-[12.5px] leading-[1.6] text-[#f1f1f1]">
        <code>{code}</code>
      </pre>
    </div>
  );
}

function StepRail({ step, agentName }: { step: Step; agentName: string | null }) {
  const items: { key: Step; label: string }[] = [
    { key: "choose", label: agentName && step !== "choose" ? agentName : "Choose agent" },
    { key: "guide", label: step === "done" ? "Set up" : "Set it up" },
    { key: "done", label: step === "done" ? "Passport issued" : "Issue passport" },
  ];
  const index = items.findIndex((i) => i.key === step);
  return (
    <ol className="flex flex-wrap items-center gap-x-5 gap-y-2 text-[13px] font-medium">
      {items.map((item, i) => {
        const done = i < index || step === "done";
        const current = i === index && step !== "done";
        return (
          <li key={item.key} className="flex items-center gap-5">
            <span className={`flex items-center gap-2 ${current || (step === "done" && i === 2) ? "text-ink" : "text-muted"}`}>
              <span
                className={`flex h-5 w-5 items-center justify-center rounded-full text-[11px] font-semibold ${
                  done
                    ? "bg-surface-2 text-ink"
                    : current
                      ? "bg-ink text-on-ink"
                      : "border border-line-strong text-muted"
                }`}
              >
                {done ? <Check className="h-2.5 w-2.5" strokeWidth={3} /> : i + 1}
              </span>
              {item.label}
            </span>
            {i < items.length - 1 && <span className="hidden h-px w-10 bg-line sm:block" />}
          </li>
        );
      })}
    </ol>
  );
}

function GuideStep({
  n,
  title,
  hint,
  last,
  pending,
  children,
}: {
  n: number;
  title: React.ReactNode;
  hint: React.ReactNode;
  last?: boolean;
  pending?: boolean;
  children?: React.ReactNode;
}) {
  return (
    <div className="flex gap-[18px]">
      <div className="flex w-7 shrink-0 flex-col items-center">
        <span
          className={`flex h-7 w-7 items-center justify-center rounded-full text-[13px] font-semibold ${
            pending ? "border-[1.5px] border-ink text-ink" : "bg-ink text-on-ink"
          }`}
        >
          {n}
        </span>
        {!last && <span className="mt-2 w-px flex-1 bg-line" />}
      </div>
      <div className={`flex min-w-0 flex-1 flex-col gap-3 ${last ? "" : "pb-8"}`}>
        <div className="flex flex-col gap-1 pt-[3px]">
          <h3 className="text-[17px] font-semibold tracking-[-0.01em]">{title}</h3>
          <p className="text-[14px] leading-[21px] text-muted">{hint}</p>
        </div>
        {children}
      </div>
    </div>
  );
}

function sdkSnippet(origin: string, agentId: string) {
  return `import { createPassportAuthority } from "@agent-passport/sdk";

const authority = createPassportAuthority({
  url: "${origin}",
  agentId: "${agentId}",
});

const { passport } = await authority.requestPassport({
  task: "Check my Agent Passport",
});`;
}

/** Generic MCP client config (Claude Desktop / Cursor style). Not specific to any one agent. */
function genericMcpSnippet(mcpUrl: string) {
  return `{
  "mcpServers": {
    "agent-passport": {
      "url": "${mcpUrl}"
    }
  }
}`;
}

function httpSnippet(origin: string, agentId: string) {
  return `curl -X POST ${origin}/api/passports/request \\
  -H "Content-Type: application/json" \\
  -d '{ "agent_id": "${agentId}", "task": "Check my Agent Passport" }'`;
}

export function ConnectFlow({
  agents,
  passports,
  connectedClients,
  developerMode,
  onSaveCeiling,
  onSendTestCheckIn,
  onOpenAgent,
  onCancel,
}: ConnectFlowProps) {
  const origin = useOrigin();
  const [step, setStep] = useState<Step>("choose");
  const [choice, setChoice] = useState<Choice>("muse");
  const [otherAgentId, setOtherAgentId] = useState<string>("");
  const [freedom, setFreedom] = useState<Freedom>("Balanced");
  const [showCode, setShowCode] = useState(false);
  const [codeTab, setCodeTab] = useState<"sdk" | "http" | "mcp">("sdk");
  const [sending, setSending] = useState(false);
  const startedAt = useRef<number>(Date.now());

  const topAgents = agents.filter((a) => !a.is_sub_agent);
  const otherCandidates = topAgents.filter(
    (a) => !(CONNECTABLE_AGENT_IDS as readonly string[]).includes(a.agent_id)
  );
  const agentId = choice === "other" ? otherAgentId || otherCandidates[0]?.agent_id || "" : choice;
  const agent = topAgents.find((a) => a.agent_id === agentId) ?? null;
  const meta = getAgentMeta(agentId || "agent", agent?.display_name);
  const mcpGuide: McpClientGuide | undefined =
    choice === "other" ? undefined : MCP_CLIENT_GUIDES[choice];
  const mcpUrl = `${origin}/api/mcp`;

  // Esc cancels the flow.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !(e.target instanceof HTMLInputElement)) onCancel();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onCancel]);

  // Check-in = the agent requests its first passport after the guide opened.
  const checkedIn = useMemo(
    () =>
      passports
        .filter((p) => p.subject_agent_id === agentId && p.issued_at >= startedAt.current)
        .sort((a, b) => b.issued_at - a.issued_at)[0] ?? null,
    [passports, agentId]
  );

  // MCP agents (OpenClaw, Hermes) check in by approving the OAuth consent screen.
  const mcpConnected = useMemo(() => {
    if (!mcpGuide) return null;
    const fresh = connectedClients
      .filter((c) => c.verified_at >= startedAt.current)
      .sort((a, b) => b.verified_at - a.verified_at);
    const known = mcpGuide.knownClientId
      ? fresh.find((c) => c.client_id === mcpGuide.knownClientId)
      : undefined;
    return known ?? fresh[0] ?? null;
    // startedAt is a ref reset when the guide opens; step re-runs this memo.
  }, [mcpGuide, connectedClients, step]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (step === "guide" && (mcpGuide ? mcpConnected : checkedIn)) setStep("done");
  }, [step, checkedIn, mcpGuide, mcpConnected]);

  const [secondsLeft, setSecondsLeft] = useState(300);
  useEffect(() => {
    if (step !== "guide") return;
    setSecondsLeft(300);
    const t = setInterval(() => setSecondsLeft((s) => Math.max(0, s - 1)), 1000);
    return () => clearInterval(t);
  }, [step]);

  const applyFreedom = async (next: Freedom) => {
    setFreedom(next);
    if (!agent || next === "Balanced") return;
    const ceiling = agent.ceiling_scope;
    await onSaveCeiling(agent.agent_id, {
      ...ceiling,
      human_approval_above_cents: next === "Cautious" ? 0 : ceiling.max_spend_cents,
    });
  };

  const goToGuide = () => {
    startedAt.current = Date.now();
    setStep("guide");
  };

  const tiles: { id: Choice; name: string; tagline: string }[] = [
    ...CONNECTABLE_AGENT_IDS.map((id) => {
      const m = getAgentMeta(id);
      return { id, name: m.name, tagline: m.tagline };
    }),
    { id: "other", name: "Other agent", tagline: "Any MCP client, script or API" },
  ];

  return (
    <div className="flex min-h-[calc(100vh-80px)] flex-col">
      <div className="flex items-center justify-between gap-4">
        <StepRail step={step} agentName={agentId ? meta.name : null} />
        <button type="button" onClick={onCancel} className="shrink-0 whitespace-nowrap text-[13px] text-muted hover:text-ink">
          Esc to cancel
        </button>
      </div>

      {step === "choose" && (
        <>
          <div className="mt-14 flex max-w-[640px] flex-col gap-3.5 md:mt-[72px]">
            <h1 className="text-[36px] font-semibold leading-[1.08] tracking-[-0.03em] md:text-[48px]">
              Which agent are you connecting?
            </h1>
            <p className="text-[16px] leading-6 text-muted">
              Pick the assistant you already use. We&apos;ll walk you through the setup for that agent.
              It takes about two minutes, and your keys stay in the vault.
            </p>
          </div>

          <div className="mt-12 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3" role="radiogroup" aria-label="Agent">
            {tiles.map((tile) => {
              const selected = choice === tile.id;
              const isOther = tile.id === "other";
              return (
                <button
                  key={tile.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => setChoice(tile.id)}
                  className={`relative flex h-[196px] flex-col justify-between rounded-[14px] p-6 text-left transition-colors ${
                    selected
                      ? "bg-[#f7f7f6] shadow-[0_0_0_1.5px_var(--color-ink)]"
                      : isOther
                        ? "border border-dashed border-line-strong bg-canvas hover:bg-surface"
                        : "border border-line bg-canvas hover:bg-surface"
                  }`}
                >
                  {isOther ? (
                    <span className="flex h-[60px] w-[60px] items-center justify-center rounded-[15px] bg-surface">
                      <Plus className="h-5 w-5 text-muted" strokeWidth={1.8} />
                    </span>
                  ) : (
                    <AgentAvatar agentId={tile.id} size={60} />
                  )}
                  <span className="flex flex-col gap-[3px]">
                    <span className="text-[16px] font-semibold tracking-[-0.01em]">{tile.name}</span>
                    <span className="text-[13px] text-muted">{tile.tagline}</span>
                  </span>
                  {selected && (
                    <span className="absolute right-4 top-4 flex h-[22px] w-[22px] items-center justify-center rounded-full bg-ink">
                      <Check className="h-3 w-3 text-on-ink" strokeWidth={2.5} />
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          <div className="mt-auto flex items-center justify-end gap-3 border-t border-line pt-6">
            <span className="text-[14px] text-muted">
              {choice === "other" ? "Other agent" : getAgentMeta(choice).name} selected
            </span>
            <button
              type="button"
              onClick={goToGuide}
              className="flex h-11 items-center gap-2 rounded-[10px] bg-ink px-5 text-[15px] font-semibold text-on-ink hover:bg-ink-2"
            >
              Continue <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        </>
      )}

      {step === "guide" && (
        <div className="mt-12 flex flex-col gap-12 lg:flex-row lg:gap-16">
          <div className="flex min-w-0 max-w-[600px] flex-1 flex-col">
            <div className="flex items-center gap-3.5">
              {choice === "other" ? (
                <span className="flex h-[52px] w-[52px] items-center justify-center rounded-[13px] bg-surface">
                  <Plus className="h-5 w-5 text-muted" />
                </span>
              ) : (
                <AgentAvatar agentId={agentId} size={52} />
              )}
              <span className="text-[13px] font-medium uppercase tracking-[0.08em] text-muted">
                Setup guide · about 2 min
              </span>
            </div>
            <h1 className="mt-5 text-[36px] font-semibold leading-[1.1] tracking-[-0.03em] md:text-[44px]">
              Connect {choice === "other" ? "your agent" : meta.name}
            </h1>
            <p className="mt-3 text-[16px] leading-6 text-muted">
              {mcpGuide
                ? `${meta.name} reaches your connected systems through one Agent Passport address. It never sees the keys in your vault.`
                : `${choice === "other" ? "Your agent" : meta.name} asks Agent Passport for a passport before each task. It never sees your GitHub or payment keys.`}
            </p>

            {mcpGuide ? (
              <McpGuideSteps
                name={meta.name}
                guide={mcpGuide}
                mcpUrl={mcpUrl}
                secondsLeft={secondsLeft}
              />
            ) : (
            <div className="mt-10">
              <GuideStep
                n={1}
                title={`Give ${choice === "other" ? "your agent" : meta.name} your Passport address`}
                hint={
                  <>
                    Paste this where {choice === "other" ? "your agent" : meta.name} lists its tools, along with the
                    agent ID <span className="font-mono text-[13px] text-ink">{agentId || "—"}</span>.
                  </>
                }
              >
                {choice === "other" && otherCandidates.length > 1 && (
                  <label className="flex items-center gap-2 text-[13px] text-muted">
                    Agent
                    <select
                      value={agentId}
                      onChange={(e) => setOtherAgentId(e.target.value)}
                      className="rounded-[8px] border border-line bg-canvas px-2 py-1 font-mono text-[13px] text-ink"
                    >
                      {otherCandidates.map((a) => (
                        <option key={a.agent_id} value={a.agent_id}>
                          {a.agent_id}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {choice === "other" && otherCandidates.length === 0 && (
                  <p className="rounded-[10px] bg-ask-soft px-3.5 py-2.5 text-[13px] text-ask-ink">
                    No other agents are registered with this Authority yet. Ask your admin to add one, then come back.
                  </p>
                )}
                <CopyField value={origin} label="Passport address" />
                <button
                  type="button"
                  onClick={() => setShowCode((v) => !v)}
                  className="w-fit text-[13px] text-muted"
                >
                  {choice === "other" ? "Wiring it up in code?" : `Building on ${meta.name} yourself?`}{" "}
                  <span className="font-medium text-ink underline underline-offset-2">
                    {showCode ? "Hide code" : "Show MCP, SDK and HTTP setup"}
                  </span>
                </button>
                {showCode && agentId && (
                  <div className="overflow-hidden rounded-[10px] border border-line">
                    <div className="flex gap-1 border-b border-line bg-surface p-1">
                      {(["mcp", "sdk", "http"] as const).map((t) => (
                        <button
                          key={t}
                          type="button"
                          onClick={() => setCodeTab(t)}
                          className={`rounded-[7px] px-2.5 py-1 text-[12px] font-semibold ${
                            codeTab === t ? "bg-canvas text-ink shadow-[0_0_0_1px_var(--color-line)]" : "text-muted"
                          }`}
                        >
                          {t === "sdk" ? "TypeScript SDK" : t === "http" ? "HTTP / curl" : "MCP client"}
                        </button>
                      ))}
                    </div>
                    <pre className="overflow-x-auto bg-canvas p-3.5 font-mono text-[12px] leading-[1.6] text-ink">
                      <code>
                        {codeTab === "sdk"
                          ? sdkSnippet(origin, agentId)
                          : codeTab === "http"
                            ? httpSnippet(origin, agentId)
                            : genericMcpSnippet(mcpUrl)}
                      </code>
                    </pre>
                  </div>
                )}
              </GuideStep>

              <GuideStep
                n={2}
                title="How much freedom should it get?"
                hint="You can change this later. Balanced keeps the limits already set for this agent."
              >
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3" role="radiogroup" aria-label="Freedom">
                  {FREEDOM.map((f) => {
                    const on = freedom === f.id;
                    return (
                      <button
                        key={f.id}
                        type="button"
                        role="radio"
                        aria-checked={on}
                        disabled={!agent}
                        onClick={() => applyFreedom(f.id)}
                        className={`flex flex-col gap-1 rounded-[10px] p-3.5 text-left ${
                          on ? "bg-[#f7f7f6] shadow-[0_0_0_1.5px_var(--color-ink)]" : "border border-line hover:bg-surface"
                        }`}
                      >
                        <span className="text-[14px] font-semibold">{f.id}</span>
                        <span className="text-[13px] leading-[18px] text-muted">{f.detail}</span>
                      </button>
                    );
                  })}
                </div>
              </GuideStep>

              <GuideStep
                n={3}
                title={
                  <>
                    Give it house rules <span className="font-normal text-muted">· optional</span>
                  </>
                }
                hint="Write them the way you'd brief a person. Every passport this agent gets will carry them."
              >
                {agentId && <HouseRulesEditor agentId={agentId} />}
              </GuideStep>

              <GuideStep
                n={4}
                last
                pending
                title={`Say hello from ${choice === "other" ? "your agent" : meta.name}`}
                hint={
                  <>
                    Ask it: <span className="font-medium text-ink">&quot;Check my Agent Passport.&quot;</span> We&apos;ll
                    issue its passport as soon as it checks in.
                  </>
                }
              >
                <div className="flex flex-wrap items-center gap-3 rounded-[10px] bg-surface px-4 py-3.5" aria-live="polite">
                  <span className="h-2.5 w-2.5 shrink-0 animate-pulse rounded-full bg-ask shadow-[0_0_0_4px_rgba(193,125,42,0.18)]" />
                  <span className="text-[14px] font-medium">
                    Waiting for {choice === "other" ? "your agent" : meta.name} to check in…
                  </span>
                  <span className="ml-auto text-[13px] text-muted">
                    Listening for {Math.floor(secondsLeft / 60)}:{String(secondsLeft % 60).padStart(2, "0")}
                  </span>
                </div>
                {developerMode && agentId && (
                  <button
                    type="button"
                    disabled={sending}
                    onClick={async () => {
                      setSending(true);
                      try {
                        await onSendTestCheckIn(agentId);
                      } finally {
                        setSending(false);
                      }
                    }}
                    className="w-fit rounded-[8px] border border-line px-3 py-1.5 font-mono text-[12px] text-muted hover:bg-surface hover:text-ink disabled:opacity-60"
                  >
                    {sending ? "Sending…" : `Developer: send a test check-in as ${agentId}`}
                  </button>
                )}
              </GuideStep>
            </div>
            )}
          </div>

          <aside className="flex w-full max-w-[360px] shrink-0 flex-col gap-3.5">
            <span className="text-[13px] font-medium uppercase tracking-[0.08em] text-muted">Draft passport</span>
            {agentId && (
              <ChromePassportCard
                agentId={agentId}
                displayName={agent?.display_name}
                passportNumber={passportNumberFor(agentId)}
                freedom={freedom}
                status="draft"
                width={360}
              />
            )}
            {agent && <CeilingSummary agentName={meta.name} ceiling={agent.ceiling_scope} freedom={freedom} />}
            {mcpGuide && (
              <p className="mt-2.5 text-[13px] leading-[20px] text-muted">
                You pick what {meta.name} may do on the consent screen. Its passport then lists the built-in
                services and the tools of your connected systems that it can reach.
              </p>
            )}
          </aside>
        </div>
      )}

      {step === "done" && mcpGuide && mcpConnected && (
        <div className="flex flex-1 flex-col items-start gap-12 py-12 lg:flex-row lg:items-center lg:gap-[72px]">
          <div className="flex max-w-[500px] flex-col">
            <span className="flex items-center gap-2 text-[14px] font-semibold">
              <span className="h-2 w-2 rounded-full bg-ink shadow-[0_0_0_4px_rgba(11,11,12,0.12)]" />
              Approved just now
            </span>
            <h1 className="mt-[18px] text-[40px] font-semibold leading-[1.04] tracking-[-0.035em] md:text-[56px]">
              {meta.name} is connected.
            </h1>
            <p className="mt-[18px] text-[17px] leading-[26px] text-muted">
              It signed in as <span className="font-medium text-ink">{mcpConnected.client_name}</span> from{" "}
              <span className="font-mono text-[15px] text-ink">{mcpConnected.domain}</span>. Every tool call goes
              through its passport, and anything outside its limits comes to you first.
            </p>
            <div className="mt-9 flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => onOpenAgent(mcpConnected.agent_id)}
                className="flex h-[46px] items-center gap-2 rounded-[10px] bg-ink px-5 text-[15px] font-semibold text-on-ink hover:bg-ink-2"
              >
                Open {meta.name}&apos;s passport <ArrowRight className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => setStep("choose")}
                className="flex h-[46px] items-center rounded-[10px] border border-line px-[18px] text-[15px] font-semibold hover:bg-surface"
              >
                Connect another agent
              </button>
            </div>
          </div>
          <ChromePassportCard
            agentId={choice}
            displayName={meta.name}
            passportNumber={passportNumberFor(mcpConnected.agent_id)}
            freedom={freedom}
            status="active"
            stampDate={new Date(mcpConnected.verified_at)}
            width={440}
          />
        </div>
      )}

      {step === "done" && !mcpGuide && checkedIn && (
        <div className="flex flex-1 flex-col items-start gap-12 py-12 lg:flex-row lg:items-center lg:gap-[72px]">
          <div className="flex max-w-[500px] flex-col">
            <span className="flex items-center gap-2 text-[14px] font-semibold">
              <span className="h-2 w-2 rounded-full bg-ink shadow-[0_0_0_4px_rgba(11,11,12,0.12)]" />
              Checked in just now
            </span>
            <h1 className="mt-[18px] text-[40px] font-semibold leading-[1.04] tracking-[-0.035em] md:text-[56px]">
              {meta.name} has its passport.
            </h1>
            <p className="mt-[18px] text-[17px] leading-[26px] text-muted">
              When it needs GitHub or a payment, it asks for a passport scoped to that one task. Anything outside its
              limits comes to you first.
            </p>
            <div className="mt-9 flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => onOpenAgent(agentId)}
                className="flex h-[46px] items-center gap-2 rounded-[10px] bg-ink px-5 text-[15px] font-semibold text-on-ink hover:bg-ink-2"
              >
                Open {meta.name}&apos;s passport <ArrowRight className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setStep("choose");
                  setShowCode(false);
                }}
                className="flex h-[46px] items-center rounded-[10px] border border-line px-[18px] text-[15px] font-semibold hover:bg-surface"
              >
                Connect another agent
              </button>
            </div>
            <div className="mt-10 flex w-full flex-col gap-1.5 border-t border-line pt-5">
              <span className="text-[13px] font-medium uppercase tracking-[0.08em] text-muted">First task</span>
              <span className="text-[15px] leading-[22px]">{checkedIn.mandate_intent}</span>
            </div>
          </div>
          <ChromePassportCard
            agentId={agentId}
            displayName={agent?.display_name}
            passportNumber={passportNumberFor(checkedIn.passport_id)}
            freedom={freedom}
            status="active"
            stampDate={new Date(checkedIn.issued_at)}
            width={440}
          />
        </div>
      )}
    </div>
  );
}

function CeilingSummary({
  agentName,
  ceiling,
  freedom,
}: {
  agentName: string;
  ceiling: CapabilityScope;
  freedom: Freedom;
}) {
  const has = (prefix: string) => ceiling.actions.some((a) => a.startsWith(prefix));
  const canPay = ceiling.actions.some((a) => a.endsWith(":pay"));
  const spendCap = `$${(ceiling.max_spend_cents / 100).toLocaleString()}`;
  const rows: { label: string; value: "Allowed" | "Asks you" | "Never" }[] = [
    { label: "Read your repositories", value: has("github:read") ? "Allowed" : "Never" },
    {
      label: "Open issues and pull requests",
      value: ceiling.actions.some((a) => a === "github:create_issue" || a.includes("pull_request")) ? "Allowed" : "Never",
    },
    {
      label: canPay ? `Spend money (up to ${spendCap})` : "Spend money",
      value: !canPay ? "Never" : freedom === "Autonomous" ? "Allowed" : "Asks you",
    },
    { label: "See your keys or tokens", value: "Never" },
  ];
  const tone = { Allowed: "text-ink", "Asks you": "text-ask", Never: "text-block" } as const;
  const dot = { Allowed: "bg-ink", "Asks you": "bg-ask", Never: "bg-block" } as const;
  return (
    <div className="mt-2.5 flex flex-col">
      <span className="pb-1.5 text-[14px] font-semibold">
        With {freedom}, {agentName} can
      </span>
      {rows.map((r, i) => (
        <div
          key={r.label}
          className={`flex h-10 items-center gap-2.5 ${i < rows.length - 1 ? "border-b border-line" : ""}`}
        >
          <span className="flex-1 text-[14px]">{r.label}</span>
          <span className={`flex w-[84px] shrink-0 items-center gap-1.5 text-[12px] font-semibold ${tone[r.value]}`}>
            <span className={`h-[7px] w-[7px] rounded-full ${dot[r.value]}`} />
            {r.value}
          </span>
        </div>
      ))}
    </div>
  );
}

function McpGuideSteps({
  name,
  guide,
  mcpUrl,
  secondsLeft,
}: {
  name: string;
  guide: McpClientGuide;
  mcpUrl: string;
  secondsLeft: number;
}) {
  return (
    <div className="mt-10">
      <GuideStep
        n={1}
        title={`Add Agent Passport to ${name}`}
        hint={
          <>
            Paste this into <span className="font-mono text-[13px] text-ink">{guide.configPath}</span>. If the file
            already has MCP servers, add just the <span className="font-mono text-[13px] text-ink">{guide.serverName}</span>{" "}
            entry.{" "}
            <a href={guide.docsUrl} target="_blank" rel="noreferrer" className="font-medium text-ink underline underline-offset-2">
              {name} MCP docs ↗
            </a>
          </>
        }
      >
        <CodeBlock code={guide.config(mcpUrl)} label={`${name} config`} caption={guide.configPath} />
      </GuideStep>

      <GuideStep
        n={2}
        title="Approve it on the consent screen"
        hint={
          <>
            {guide.signInHint} Choose what {name} may do, then approve. You can revoke it any time.
          </>
        }
      >
        {guide.loginCommand && <CodeBlock code={guide.loginCommand} label="login command" caption="Terminal" />}
      </GuideStep>

      <GuideStep
        n={3}
        last
        pending
        title={`Wait for ${name} to connect`}
        hint="This page moves on by itself once you approve."
      >
        <div className="flex flex-wrap items-center gap-3 rounded-[10px] bg-surface px-4 py-3.5" aria-live="polite">
          <span className="h-2.5 w-2.5 shrink-0 animate-pulse rounded-full bg-ask shadow-[0_0_0_4px_rgba(193,125,42,0.18)]" />
          <span className="text-[14px] font-medium">Waiting for {name} to sign in…</span>
          <span className="ml-auto text-[13px] text-muted">
            Listening for {Math.floor(secondsLeft / 60)}:{String(secondsLeft % 60).padStart(2, "0")}
          </span>
        </div>
      </GuideStep>
    </div>
  );
}
