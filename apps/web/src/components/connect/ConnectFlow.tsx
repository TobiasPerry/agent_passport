"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, Check, Copy, KeyRound, Plus } from "lucide-react";
import type {
  AgentPassport,
  AgentProfile,
  AgentRole,
  CapabilityScope,
  ConnectedCimdClient,
  UpstreamMcpServerSummary,
  VaultSummary,
} from "@agent-passport/contracts";
import { AgentAvatar } from "@/components/AgentAvatar";
import { ChromePassportCard, passportNumberFor } from "@/components/ChromePassportCard";
import { VaultAccessPicker } from "@/components/connect/VaultAccessPicker";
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
type ProtocolTab = "mcp" | "sdk" | "http";

const FREEDOM: { id: Freedom; detail: string }[] = [
  { id: "Cautious", detail: "Asks before any spending" },
  { id: "Balanced", detail: "Uses your balanced spend threshold" },
  { id: "Autonomous", detail: "Spends alone up to its cap" },
];

interface ConnectFlowProps {
  agents: AgentProfile[];
  roles: AgentRole[];
  passports: AgentPassport[];
  /** MCP clients that finished the OAuth consent screen (from /api/state). */
  connectedClients: ConnectedCimdClient[];
  /** Vault keys and connected systems, to choose which of them the agent may use. */
  vault: VaultSummary;
  upstreams: UpstreamMcpServerSummary[];
  developerMode: boolean;
  onSaveCeiling: (agentId: string, scope: CapabilityScope) => Promise<void>;
  onSaveHouseRules: (agentId: string, rules: string[]) => Promise<void>;
  onRegisterAgent: (input: {
    agent_id: string;
    display_name: string;
    role_id: string;
    pubkey?: string;
  }) => Promise<{ agent: AgentProfile; generated_privkey?: string } | null>;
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

function mcpSnippet(origin: string) {
  return `{
  "mcpServers": {
    "agent-passport": {
      "url": "${origin}/api/mcp"
    }
  }
}
// OAuth 2.1 + CIMD & RFC 7591 DCR Discovery:
//   PRM:  ${origin}/.well-known/oauth-protected-resource
//   AS:   ${origin}/.well-known/oauth-authorization-server
//   DCR:  ${origin}/api/oauth/register
//   Grants: authorization_code (PKCE S256) + refresh_token rotation`;
}

async function buildLiveCimdConsentUrl(origin: string, agentId: string): Promise<string> {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  const toBase64Url = (buf: Uint8Array) =>
    btoa(String.fromCharCode(...buf))
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, "");
  const verifier = toBase64Url(bytes);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  const challenge = toBase64Url(new Uint8Array(digest));

  const targetAgent = agentId || "muse";
  const url = new URL(`${origin}/oauth/authorize`);
  url.searchParams.set("client_id", `${origin}/api/agents/${encodeURIComponent(targetAgent)}/client-metadata.json`);
  url.searchParams.set("redirect_uri", `${origin}/oauth/callback`);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("code_challenge", challenge);
  url.searchParams.set("code_challenge_method", "S256");
  url.searchParams.set("resource", `${origin}/api/mcp`);
  url.searchParams.set("scope", "mcp:tools github:read_repo github:create_issue");
  url.searchParams.set("state", `preview_${Date.now()}`);
  return url.toString();
}

function sdkSnippet(origin: string, agentId: string) {
  return `import { createPassportAuthority } from "@agent-passport/sdk";

const authority = createPassportAuthority({
  url: "${origin}",
  agentId: "${agentId}",
  privkey: process.env.AGENT_PRIVKEY, // signs every request
});

const { passport } = await authority.requestPassport({
  task: "Read the repository README",
  ttlSeconds: 600,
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
  -H "Authorization: Bearer $HUMAN_KEY" \\
  -d '{ "agent_id": "${agentId}", "task": "Read the repository README" }'`;
}

export function ConnectFlow({
  agents,
  roles,
  passports,
  connectedClients,
  vault,
  upstreams,
  developerMode,
  onSaveCeiling,
  onSaveHouseRules,
  onRegisterAgent,
  onSendTestCheckIn,
  onOpenAgent,
  onCancel,
}: ConnectFlowProps) {
  const origin = useOrigin();
  const [step, setStep] = useState<Step>("choose");
  const [choice, setChoice] = useState<Choice>("muse");
  const [otherAgentId, setOtherAgentId] = useState<string>("");
  const [newAgentId, setNewAgentId] = useState("");
  const [newAgentName, setNewAgentName] = useState("");
  const [newAgentRole, setNewAgentRole] = useState("bug_triager");
  const [newAgentPubkey, setNewAgentPubkey] = useState("");
  const [registering, setRegistering] = useState(false);
  const [generatedPrivkey, setGeneratedPrivkey] = useState<string | null>(null);

  const [freedom, setFreedom] = useState<Freedom>("Balanced");
  const [protocolTab, setProtocolTab] = useState<ProtocolTab>("mcp");
  const [sending, setSending] = useState(false);
  const startedAt = useRef<number>(Date.now());
  const baselineHitlRef = useRef<Record<string, number | undefined>>({});

  const topAgents = agents.filter((a) => !a.is_sub_agent);
  const grantRoles = roles.filter(
    (r) => (r.mode ?? "grant") === "grant" && !r.principal_types?.every((p) => p === "human")
  );
  const otherCandidates = topAgents.filter(
    (a) => !(CONNECTABLE_AGENT_IDS as readonly string[]).includes(a.agent_id)
  );
  const agentId =
    choice === "other" ? otherAgentId || otherCandidates[0]?.agent_id || "" : choice;
  const agent = topAgents.find((a) => a.agent_id === agentId) ?? null;
  const meta = getAgentMeta(agentId || "agent", agent?.display_name);
  const mcpGuide: McpClientGuide | undefined =
    choice === "other" ? undefined : MCP_CLIENT_GUIDES[choice];
  const mcpUrl = `${origin}/api/mcp`;

  // Capture initial human_approval_above_cents per agent so switching back to Balanced works!
  useEffect(() => {
    if (agent && !(agent.agent_id in baselineHitlRef.current)) {
      baselineHitlRef.current[agent.agent_id] =
        agent.ceiling_scope.human_approval_above_cents;
    }
  }, [agent]);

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

  const connectedAgent = mcpConnected
    ? agents.find((a) => a.agent_id === mcpConnected.agent_id) ?? null
    : null;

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
    if (!agent) return;
    const ceiling = agent.ceiling_scope;
    const baseline =
      baselineHitlRef.current[agent.agent_id] ??
      Math.round(ceiling.max_spend_cents / 2);

    const nextThreshold =
      next === "Cautious"
        ? 0
        : next === "Autonomous"
          ? ceiling.max_spend_cents
          : baseline;

    await onSaveCeiling(agent.agent_id, {
      ...ceiling,
      human_approval_above_cents: nextThreshold,
    });
  };

  const handleCreateCustomAgent = async (e: React.FormEvent) => {
    e.preventDefault();
    const id = newAgentId.trim().toLowerCase().replace(/[^a-z0-9._-]+/g, "-");
    const name = newAgentName.trim();
    if (!id || !name) return;
    setRegistering(true);
    try {
      const created = await onRegisterAgent({
        agent_id: id,
        display_name: name,
        role_id: newAgentRole,
        ...(newAgentPubkey.trim() ? { pubkey: newAgentPubkey.trim() } : {}),
      });
      if (created) {
        setOtherAgentId(created.agent.agent_id);
        setGeneratedPrivkey(created.generated_privkey ?? null);
        setNewAgentId("");
        setNewAgentName("");
        setNewAgentPubkey("");
      }
    } finally {
      setRegistering(false);
    }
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
    { id: "other", name: "Other / MCP Agent", tagline: "Claude, Cursor, custom script or CIMD client" },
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
          <div className="mt-14 flex max-w-[660px] flex-col gap-3.5 md:mt-[72px]">
            <h1 className="text-[36px] font-semibold leading-[1.08] tracking-[-0.03em] md:text-[48px]">
              Which agent are you connecting?
            </h1>
            <p className="text-[16px] leading-6 text-muted">
              Connect via MCP OAuth 2.1 + CIMD or headless Ed25519 SDK. Your keys stay locked in the Vault and every tool call passes border control.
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
              {choice === "other" ? "Other / MCP Agent" : getAgentMeta(choice).name} selected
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
          <div className="flex min-w-0 max-w-[620px] flex-1 flex-col">
            <div className="flex items-center gap-3.5">
              {choice === "other" ? (
                <span className="flex h-[52px] w-[52px] items-center justify-center rounded-[13px] bg-surface">
                  <Plus className="h-5 w-5 text-muted" />
                </span>
              ) : (
                <AgentAvatar agentId={agentId} size={52} />
              )}
              <span className="text-[13px] font-medium uppercase tracking-[0.08em] text-muted">
                Setup guide · MCP &amp; Ed25519
              </span>
            </div>
            <h1 className="mt-5 text-[36px] font-semibold leading-[1.1] tracking-[-0.03em] md:text-[44px]">
              Connect {choice === "other" && !agent ? "a new agent" : meta.name}
            </h1>
            <p className="mt-3 text-[16px] leading-6 text-muted">
              {mcpGuide
                ? `${meta.name} reaches your connected systems through one Agent Passport address. It never sees the keys in your vault.`
                : "Point any MCP client at your Passport gateway, or register an Ed25519 agent for headless SDK/HTTP access."}
            </p>

            {/* Register new custom agent inline when "other" is selected */}
            {choice === "other" && !mcpGuide && (
              <div className="mt-8 rounded-[14px] border border-line bg-surface p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-[15px] font-semibold text-ink">
                    {otherCandidates.length > 0 ? "Select or register a custom agent" : "Register your agent"}
                  </h2>
                  {otherCandidates.length > 0 && (
                    <select
                      value={agentId}
                      onChange={(e) => setOtherAgentId(e.target.value)}
                      className="rounded-[8px] border border-line bg-canvas px-2.5 py-1 font-mono text-[12.5px] text-ink"
                    >
                      {otherCandidates.map((a) => (
                        <option key={a.agent_id} value={a.agent_id}>
                          {a.agent_id} — {a.display_name}
                        </option>
                      ))}
                    </select>
                  )}
                </div>

                <form onSubmit={handleCreateCustomAgent} className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <input
                    type="text"
                    required
                    value={newAgentId}
                    onChange={(e) => setNewAgentId(e.target.value)}
                    placeholder="Agent ID (e.g. cursor-bot)"
                    className="h-9 rounded-[9px] border border-line bg-canvas px-3 font-mono text-[12.5px] text-ink focus:border-ink focus:outline-none"
                  />
                  <input
                    type="text"
                    required
                    value={newAgentName}
                    onChange={(e) => setNewAgentName(e.target.value)}
                    placeholder="Display name (e.g. Cursor Dev Bot)"
                    className="h-9 rounded-[9px] border border-line bg-canvas px-3 text-[13px] text-ink focus:border-ink focus:outline-none"
                  />
                  <select
                    value={newAgentRole}
                    onChange={(e) => setNewAgentRole(e.target.value)}
                    className="h-9 rounded-[9px] border border-line bg-canvas px-3 text-[12.5px] text-ink focus:border-ink focus:outline-none"
                  >
                    {grantRoles.map((r) => (
                      <option key={r.role_id} value={r.role_id}>
                        Role: {r.display_name}
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    value={newAgentPubkey}
                    onChange={(e) => setNewAgentPubkey(e.target.value)}
                    placeholder="Optional Ed25519 pubkey (auto-generated if blank)"
                    className="h-9 rounded-[9px] border border-line bg-canvas px-3 font-mono text-[12px] text-ink focus:border-ink focus:outline-none"
                  />
                  <div className="sm:col-span-2">
                    <button
                      type="submit"
                      disabled={registering}
                      className="inline-flex h-9 items-center gap-1.5 rounded-[9px] bg-ink px-4 text-[13px] font-semibold text-on-ink hover:bg-ink-2 disabled:opacity-50"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>{registering ? "Registering…" : "Register Agent"}</span>
                    </button>
                  </div>
                </form>

                {generatedPrivkey && (
                  <div className="mt-4 space-y-2 rounded-[10px] border border-ask/30 bg-ask-soft p-3.5">
                    <div className="flex items-center gap-1.5 text-[12.5px] font-semibold text-ask-ink">
                      <KeyRound className="h-3.5 w-3.5" />
                      <span>One-time Ed25519 Private Key (save to AGENT_PRIVKEY — never shown again)</span>
                    </div>
                    <CopyField value={generatedPrivkey} label="private key" />
                  </div>
                )}
              </div>
            )}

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
                title="Connect via MCP (Recommended) or SDK / HTTP"
                hint={
                  <>
                    MCP clients automatically discover OAuth 2.1 + CIMD at{" "}
                    <span className="font-mono text-[13px] text-ink">{origin}/api/mcp</span>.
                    Headless scripts use agent ID{" "}
                    <span className="font-mono text-[13px] text-ink">{agentId || "—"}</span>.
                  </>
                }
              >
                <CopyField value={`${origin}/api/mcp`} label="MCP Gateway URL" />
                <div className="overflow-hidden rounded-[10px] border border-line">
                  <div className="flex gap-1 border-b border-line bg-surface p-1">
                    {(
                      [
                        ["mcp", "MCP (OAuth 2.1 + CIMD)"],
                        ["sdk", "TypeScript SDK"],
                        ["http", "HTTP / curl"],
                      ] as const
                    ).map(([t, label]) => (
                      <button
                        key={t}
                        type="button"
                        onClick={() => setProtocolTab(t)}
                        className={`rounded-[7px] px-2.5 py-1 text-[12px] font-semibold ${
                          protocolTab === t
                            ? "bg-canvas text-ink shadow-[0_0_0_1px_var(--color-line)]"
                            : "text-muted hover:text-ink"
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  <pre className="overflow-x-auto bg-canvas p-3.5 font-mono text-[12px] leading-[1.6] text-ink">
                    <code>
                      {protocolTab === "mcp"
                        ? mcpSnippet(origin)
                        : protocolTab === "sdk"
                          ? sdkSnippet(origin, agentId || "muse")
                          : httpSnippet(origin, agentId || "muse")}
                    </code>
                  </pre>
                </div>
                {protocolTab === "mcp" && (
                  <div className="flex flex-wrap items-center gap-2.5 pt-1">
                    <button
                      type="button"
                      onClick={async () => {
                        const url = await buildLiveCimdConsentUrl(origin, agentId || "muse");
                        window.open(url, "_blank", "noopener,noreferrer");
                      }}
                      className="inline-flex h-9 items-center gap-1.5 rounded-[9px] border border-line bg-canvas px-3.5 text-[12.5px] font-semibold text-ink hover:bg-surface"
                    >
                      <span>Open OAuth 2.1 + CIMD Consent Preview</span>
                      <ArrowRight className="h-3.5 w-3.5" />
                    </button>
                    <span className="text-[12px] text-muted">
                      Supports CIMD, RFC 7591 DCR fallback, PKCE S256 &amp; refresh token rotation.
                    </span>
                  </div>
                )}
              </GuideStep>

              <GuideStep
                n={2}
                title="What can it use from your vault?"
                hint={`${agent ? meta.name : "The agent"} only gets passports for what is switched on here. It never sees the keys.`}
              >
                {agent ? (
                  <VaultAccessPicker
                    agent={agent}
                    agentName={meta.name}
                    roles={roles}
                    vault={vault}
                    upstreams={upstreams}
                    onSaveCeiling={onSaveCeiling}
                  />
                ) : (
                  <p className="rounded-[10px] bg-surface px-4 py-3.5 text-[14px] text-muted">
                    Register the agent above first.
                  </p>
                )}
              </GuideStep>

              <GuideStep
                n={3}
                title="How much spending freedom should it get?"
                hint="You can fine-tune every action, guardrail, and spend cap later in Agents."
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
                        onClick={() => void applyFreedom(f.id)}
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
                n={4}
                title={
                  <>
                    Add endorsements <span className="font-normal text-muted">· checked by border control</span>
                  </>
                }
                hint="Plain-language rules signed cryptographically into every passport this agent carries."
              >
                {agent && (
                  <HouseRulesEditor
                    agentId={agent.agent_id}
                    rules={agent.house_rules ?? []}
                    onSaveRules={onSaveHouseRules}
                  />
                )}
              </GuideStep>

              <GuideStep
                n={5}
                last
                pending
                title={`Say hello from ${choice === "other" && !agent ? "your agent" : meta.name}`}
                hint={
                  <>
                    Run the snippet above or ask it to{" "}
                    <span className="font-medium text-ink">&quot;Read the repository README.&quot;</span>{" "}
                    Its passport appears as soon as it checks in.
                  </>
                }
              >
                <div className="flex flex-wrap items-center gap-3 rounded-[10px] bg-surface px-4 py-3.5" aria-live="polite">
                  <span className="h-2.5 w-2.5 shrink-0 animate-pulse rounded-full bg-ask shadow-[0_0_0_4px_rgba(193,125,42,0.18)]" />
                  <span className="text-[14px] font-medium">
                    Waiting for {agent ? meta.name : "your agent"} to check in…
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
            <span className="text-[13px] font-medium uppercase tracking-[0.08em] text-muted">
              {agentId ? "Draft passport" : "MCP OAuth 2.1 + CIMD"}
            </span>
            {agentId ? (
              <div className="max-w-full overflow-hidden">
                <ChromePassportCard
                  agentId={agentId}
                  displayName={agent?.display_name}
                  passportNumber={passportNumberFor(agentId)}
                  freedom={freedom}
                  status="draft"
                  width={360}
                />
              </div>
            ) : (
              <div className="space-y-3 rounded-[14px] border border-line bg-surface p-4 text-[12.5px] text-muted">
                <div className="font-semibold text-ink">Auto-discovered by MCP clients</div>
                <p>
                  Point Cursor, Claude Code, or any OAuth 2.1 MCP client at{" "}
                  <span className="font-mono text-ink">/api/mcp</span>. Clients authenticate via CIMD or RFC 7591 DCR and receive rotating, role-clamped Ed25519 passports.
                </p>
                <div className="space-y-1 border-t border-line pt-2.5 font-mono text-[11.5px] text-ink">
                  <div>PKCE S256 · RFC 8707 · Refresh rotation</div>
                  <div className="text-muted">CIMD + DCR (/api/oauth/register)</div>
                </div>
              </div>
            )}
            {agent && <CeilingSummary agentName={meta.name} ceiling={agent.ceiling_scope} />}
            {mcpGuide && (
              <p className="mt-2.5 text-[13px] leading-[20px] text-muted">
                You pick what {meta.name} may do on the consent screen. Once it connects, you choose which
                vault keys and connected systems it can use.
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
            {connectedAgent && (
              <div className="mt-8 flex w-full flex-col gap-3">
                <span className="text-[15px] font-semibold tracking-[-0.01em]">
                  What {meta.name} can use from your vault
                </span>
                <VaultAccessPicker
                  agent={connectedAgent}
                  agentName={meta.name}
                  roles={roles}
                  vault={vault}
                  upstreams={upstreams}
                  onSaveCeiling={onSaveCeiling}
                />
              </div>
            )}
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
              Every action passes Layer 1 deterministic policy and Layer 2 semantic review before touching your Vault.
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
                  setGeneratedPrivkey(null);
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
}: {
  agentName: string;
  ceiling: CapabilityScope;
}) {
  const has = (prefix: string) => ceiling.actions.some((a) => a.startsWith(prefix));
  const canPay = ceiling.actions.includes("pagos:pay") && ceiling.max_spend_cents > 0;
  const spendCap = `$${(ceiling.max_spend_cents / 100).toLocaleString()}`;
  const hitl = ceiling.human_approval_above_cents;
  const spendStatus: "Allowed" | "Asks you" | "Never" = !canPay
    ? "Never"
    : hitl !== undefined && hitl < ceiling.max_spend_cents
      ? "Asks you"
      : "Allowed";

  const rows: { label: string; value: "Allowed" | "Asks you" | "Never" }[] = [
    { label: "Read repositories & files", value: has("github:read") || has("github:list") ? "Allowed" : "Never" },
    {
      label: "Open issues & pull requests",
      value: ceiling.actions.some((a) => a === "github:create_issue" || a === "github:open_pr") ? "Allowed" : "Never",
    },
    {
      label: "Slack / Linear / Vercel",
      value: has("slack:") || has("linear:") || has("vercel:") ? "Allowed" : "Never",
    },
    {
      label: canPay
        ? hitl === 0
          ? `Spend up to ${spendCap} (asks first)`
          : hitl !== undefined && hitl < ceiling.max_spend_cents
            ? `Spend up to ${spendCap} (asks > $${(hitl / 100).toLocaleString()})`
            : `Spend up to ${spendCap}`
        : "Spend money",
      value: spendStatus,
    },
    { label: "See your keys or tokens", value: "Never" },
  ];
  const tone = { Allowed: "text-ink", "Asks you": "text-ask", Never: "text-block" } as const;
  const dot = { Allowed: "bg-ink", "Asks you": "bg-ask", Never: "bg-block" } as const;
  return (
    <div className="mt-2.5 flex flex-col">
      <span className="pb-1.5 text-[14px] font-semibold">
        What {agentName} can do
      </span>
      {rows.map((r, i) => (
        <div
          key={r.label}
          className={`flex h-10 items-center gap-2.5 ${i < rows.length - 1 ? "border-b border-line" : ""}`}
        >
          <span className="flex-1 text-[13.5px]">{r.label}</span>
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
