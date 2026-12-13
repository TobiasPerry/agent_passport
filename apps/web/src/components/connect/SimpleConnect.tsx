"use client";

// OWNED BY: DEV 3 (see DEV3_MISSION_CONTROL.md)
// The everyday way to connect: pick the agent, paste one block into it, choose what it may use
// from the vault. The agent gets a connection key (POST /api/connect) and asks for passports over MCP.

import { useEffect, useRef, useState } from "react";
import { ArrowRight, Check, MousePointer2, Plug, Terminal } from "lucide-react";
import type {
  AgentProfile,
  AgentRole,
  CapabilityScope,
  UpstreamMcpServerSummary,
  VaultSummary,
} from "@agent-passport/contracts";
import { ChromePassportCard, passportNumberFor } from "@/components/ChromePassportCard";
import { CeilingSummary, CodeBlock, GuideStep, StepRail, type Step } from "@/components/connect/ConnectFlow";
import { VaultAccessPicker } from "@/components/connect/VaultAccessPicker";
import { inVault } from "@/lib/vaultAccess";

type ClientId = "claude-code" | "cursor" | "other";

interface Connection {
  agent_id: string;
  key: string;
  mcp_url: string;
  command: string;
}

const CLIENTS: { id: ClientId; name: string; tagline: string; icon: typeof Terminal }[] = [
  { id: "claude-code", name: "Claude Code", tagline: "One command in your terminal", icon: Terminal },
  { id: "cursor", name: "Cursor", tagline: "A block in its MCP settings", icon: MousePointer2 },
  { id: "other", name: "Other agent", tagline: "Anything that speaks MCP over HTTP", icon: Plug },
];

const jsonConfig = (c: Connection) =>
  JSON.stringify(
    { mcpServers: { "agent-passport": { url: c.mcp_url, headers: { Authorization: `Bearer ${c.key}` } } } },
    null,
    2
  );

/** What to paste where, per kind of agent. */
function pasteGuide(client: ClientId, name: string, c: Connection) {
  if (client === "claude-code") {
    return {
      hint: `Run this in the folder where you use ${name}, then start it.`,
      caption: "Terminal",
      code: c.command,
    };
  }
  if (client === "cursor") {
    return {
      hint: "Paste this into .cursor/mcp.json in your project (or ~/.cursor/mcp.json for every project), then reload Cursor.",
      caption: ".cursor/mcp.json",
      code: jsonConfig(c),
    };
  }
  return {
    hint: `Add this server to ${name}'s MCP settings. Any client that can send a header to an HTTP MCP server works.`,
    caption: "MCP settings",
    code: jsonConfig(c),
  };
}

/** A first task that only uses what this agent may ask for. */
function firstTask(scope: CapabilityScope | undefined, upstreams: UpstreamMcpServerSummary[]): string {
  const can = (action: string) => Boolean(scope?.actions.includes(action));
  const parts: string[] = [];
  if (can("github:create_issue")) parts.push('file a GitHub issue titled "Login times out after 30 seconds"');
  if (can("pagos:pay") && (scope?.max_spend_cents ?? 0) > 0) parts.push("pay $20 to vercel.com for CI minutes");
  const system = upstreams.find(
    (u) => u.enabled && scope?.actions.some((a) => a === "mcp:*" || a.startsWith(`mcp:${u.upstream_id}:`))
  );
  if (!parts.length && system) parts.push(`use ${system.display_name} to show me what it can do`);
  if (!parts.length) return "Using agent-passport, ask for a passport for the task I give you next.";
  return `Using agent-passport, ${parts.join(" and ")}.`;
}

interface SimpleConnectProps {
  agents: AgentProfile[];
  roles: AgentRole[];
  vault: VaultSummary;
  upstreams: UpstreamMcpServerSummary[];
  onSaveCeiling: (agentId: string, scope: CapabilityScope) => Promise<void>;
  /** Re-reads the state so a just-created agent shows up without waiting for the next poll. */
  onRefreshState: () => Promise<void>;
  onOpenAgent: (agentId: string) => void;
  onOpenCheckpoint: () => void;
  onCancel: () => void;
}

export function SimpleConnect({
  agents,
  roles,
  vault,
  upstreams,
  onSaveCeiling,
  onRefreshState,
  onOpenAgent,
  onOpenCheckpoint,
  onCancel,
}: SimpleConnectProps) {
  const [step, setStep] = useState<Step>("choose");
  const [client, setClient] = useState<ClientId>("claude-code");
  const [name, setName] = useState("Claude Code");
  const nameEdited = useRef(false);
  const [connection, setConnection] = useState<Connection | null>(null);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [secondsLeft, setSecondsLeft] = useState(300);

  const agentId = connection?.agent_id ?? "";
  const agent = agents.find((a) => a.agent_id === agentId) ?? null;
  const shownName = name.trim() || "your agent";
  const ClientIcon = CLIENTS.find((c) => c.id === client)?.icon ?? Plug;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !(e.target instanceof HTMLInputElement)) onCancel();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onCancel]);

  // The agent shows up here the first time it talks to /api/mcp with its key.
  useEffect(() => {
    if (step !== "guide" || !agentId) return;
    setSecondsLeft(300);
    const clock = setInterval(() => setSecondsLeft((s) => Math.max(0, s - 1)), 1000);
    const poll = setInterval(async () => {
      try {
        const data = (await (await fetch("/api/connect", { cache: "no-store" })).json()) as {
          agents?: { agent_id: string; seen_at: number | null }[];
        };
        if (data.agents?.some((a) => a.agent_id === agentId && a.seen_at)) setStep("done");
      } catch {
        /* server restarting; the next tick retries */
      }
    }, 1200);
    return () => {
      clearInterval(clock);
      clearInterval(poll);
    };
  }, [step, agentId]);

  const pick = (next: ClientId) => {
    setClient(next);
    if (!nameEdited.current) setName(next === "other" ? "" : CLIENTS.find((c) => c.id === next)?.name ?? "");
  };

  const connect = async () => {
    setWorking(true);
    setError(null);
    try {
      const res = await fetch("/api/connect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? `Could not connect (HTTP ${res.status})`);
      setConnection(data as Connection);
      await onRefreshState().catch(() => undefined);
      setStep("guide");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not connect");
    } finally {
      setWorking(false);
    }
  };

  const guide = connection ? pasteGuide(client, shownName, connection) : null;

  return (
    <div className="flex min-h-[calc(100vh-80px)] flex-col">
      <div className="flex items-center justify-between gap-4">
        <StepRail step={step} agentName={name.trim() || null} last={["Connect", "Connected"]} />
        <button type="button" onClick={onCancel} className="shrink-0 whitespace-nowrap text-[13px] text-muted hover:text-ink">
          Esc to cancel
        </button>
      </div>

      {step === "choose" && (
        <form
          className="flex flex-1 flex-col"
          onSubmit={(e) => {
            e.preventDefault();
            void connect();
          }}
        >
          <div className="mt-14 flex max-w-[660px] flex-col gap-3.5 md:mt-[72px]">
            <h1 className="text-[36px] font-semibold leading-[1.08] tracking-[-0.03em] md:text-[48px]">
              Which agent are you connecting?
            </h1>
            <p className="text-[16px] leading-6 text-muted">
              It gets one address to talk to and none of your keys. Whatever it wants to do, it has to ask you for a
              passport first.
            </p>
          </div>

          <div className="mt-12 grid grid-cols-1 gap-4 md:grid-cols-3" role="radiogroup" aria-label="Agent">
            {CLIENTS.map((tile) => {
              const selected = client === tile.id;
              const Icon = tile.icon;
              return (
                <button
                  key={tile.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => pick(tile.id)}
                  className={`relative flex h-[196px] flex-col justify-between rounded-[14px] p-6 text-left transition-colors ${
                    selected
                      ? "bg-[#f7f7f6] shadow-[0_0_0_1.5px_var(--color-ink)]"
                      : tile.id === "other"
                        ? "border border-dashed border-line-strong bg-canvas hover:bg-surface"
                        : "border border-line bg-canvas hover:bg-surface"
                  }`}
                >
                  <span
                    className={`flex h-[60px] w-[60px] items-center justify-center rounded-[15px] ${
                      selected ? "bg-ink" : "bg-surface"
                    }`}
                  >
                    <Icon className={`h-6 w-6 ${selected ? "text-on-ink" : "text-muted"}`} strokeWidth={1.8} />
                  </span>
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

          <label className="mb-10 mt-8 flex max-w-[420px] flex-col gap-2 text-[14px] font-semibold">
            Name on its passport
            <input
              value={name}
              onChange={(e) => {
                nameEdited.current = true;
                setName(e.target.value);
              }}
              placeholder="e.g. My assistant"
              maxLength={64}
              className="h-11 rounded-[10px] border border-line bg-canvas px-3.5 text-[15px] font-normal placeholder:text-faint focus:border-ink focus:outline-none"
            />
          </label>

          {error && (
            <p role="alert" className="mt-4 text-[14px] text-block">
              {error}
            </p>
          )}

          <div className="mt-auto flex items-center justify-end gap-3 border-t border-line pt-6">
            <span className="text-[14px] text-muted">{CLIENTS.find((c) => c.id === client)?.name} selected</span>
            <button
              type="submit"
              disabled={working || !name.trim()}
              className="flex h-11 items-center gap-2 rounded-[10px] bg-ink px-5 text-[15px] font-semibold text-on-ink hover:bg-ink-2 disabled:opacity-60"
            >
              {working ? "Creating…" : "Continue"} <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        </form>
      )}

      {step === "guide" && connection && guide && (
        <div className="mt-12 flex flex-col gap-12 lg:flex-row lg:gap-16">
          <div className="flex min-w-0 max-w-[620px] flex-1 flex-col">
            <div className="flex items-center gap-3.5">
              <span className="flex h-[52px] w-[52px] items-center justify-center rounded-[13px] bg-surface">
                <ClientIcon className="h-5 w-5 text-muted" strokeWidth={1.8} />
              </span>
              <span className="text-[13px] font-medium uppercase tracking-[0.08em] text-muted">Setup guide</span>
            </div>
            <h1 className="mt-5 text-[36px] font-semibold leading-[1.1] tracking-[-0.03em] md:text-[44px]">
              Connect {shownName}
            </h1>
            <p className="mt-3 text-[16px] leading-6 text-muted">
              {shownName} reaches everything through one Agent Passport address. It never sees the keys in your vault.
            </p>

            <div className="mt-10">
              <GuideStep
                n={1}
                title={`Add Agent Passport to ${shownName}`}
                hint={
                  <>
                    {guide.hint} The key in it only lets {shownName} ask, and it is shown once.
                  </>
                }
              >
                <CodeBlock code={guide.code} label={`${shownName} setup`} caption={guide.caption} />
              </GuideStep>

              <GuideStep
                n={2}
                title="What can it use from your vault?"
                hint={`${shownName} can only ask for passports that draw on what is switched on here. Anything that spends money still waits for you.`}
              >
                {agent ? (
                  <VaultAccessPicker
                    agent={agent}
                    agentName={shownName}
                    roles={roles}
                    vault={vault}
                    upstreams={upstreams}
                    onSaveCeiling={onSaveCeiling}
                  />
                ) : (
                  <p className="rounded-[10px] bg-surface px-4 py-3.5 text-[14px] text-muted">Loading your vault…</p>
                )}
              </GuideStep>

              <GuideStep
                n={3}
                last
                pending
                title={`Start ${shownName}`}
                hint="This page moves on by itself once it connects."
              >
                <div className="flex flex-wrap items-center gap-3 rounded-[10px] bg-surface px-4 py-3.5" aria-live="polite">
                  <span className="h-2.5 w-2.5 shrink-0 animate-pulse rounded-full bg-ask shadow-[0_0_0_4px_rgba(193,125,42,0.18)]" />
                  <span className="text-[14px] font-medium">Waiting for {shownName} to connect…</span>
                  <span className="ml-auto text-[13px] text-muted">
                    Listening for {Math.floor(secondsLeft / 60)}:{String(secondsLeft % 60).padStart(2, "0")}
                  </span>
                </div>
              </GuideStep>
            </div>
          </div>

          <aside className="flex w-full max-w-[360px] shrink-0 flex-col gap-3.5">
            <span className="text-[13px] font-medium uppercase tracking-[0.08em] text-muted">Draft passport</span>
            <div className="max-w-full overflow-hidden">
              <ChromePassportCard
                agentId={agentId}
                displayName={shownName}
                passportNumber={passportNumberFor(agentId)}
                status="draft"
                width={360}
              />
            </div>
            {agent && <CeilingSummary agentName={shownName} ceiling={inVault(agent.ceiling_scope, vault)} />}
            <p className="mt-2.5 text-[13px] leading-[20px] text-muted">
              This is the most {shownName} can ever be granted. Each passport you issue covers one task and is
              smaller than this.
            </p>
          </aside>
        </div>
      )}

      {step === "done" && connection && (
        <div className="flex flex-1 flex-col items-start gap-12 py-12 xl:flex-row xl:items-center xl:gap-[72px]">
          <div className="flex max-w-[500px] flex-col">
            <span className="flex items-center gap-2 text-[14px] font-semibold">
              <span className="h-2 w-2 rounded-full bg-ink shadow-[0_0_0_4px_rgba(11,11,12,0.12)]" />
              Connected just now
            </span>
            <h1 className="mt-[18px] text-[40px] font-semibold leading-[1.04] tracking-[-0.035em] md:text-[56px]">
              {shownName} is connected.
            </h1>
            <p className="mt-[18px] text-[17px] leading-[26px] text-muted">
              It holds no passport yet, so it can&apos;t touch anything. Give it a task: it asks for a passport that
              covers only that task. If the task spends money, you grant or deny it at the Checkpoint.
            </p>


            <div className="mt-9 flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={onOpenCheckpoint}
                className="flex h-[46px] items-center gap-2 rounded-[10px] bg-ink px-5 text-[15px] font-semibold text-on-ink hover:bg-ink-2"
              >
                Open Checkpoint <ArrowRight className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => onOpenAgent(agentId)}
                className="flex h-[46px] items-center rounded-[10px] border border-line px-[18px] text-[15px] font-semibold hover:bg-surface"
              >
                Change what it can use
              </button>
            </div>
            <div className="mt-10 flex w-full flex-col gap-1.5 border-t border-line pt-5">
              <span className="text-[13px] font-medium uppercase tracking-[0.08em] text-muted">Try saying</span>
              <span className="text-[15px] leading-[22px]">&ldquo;{firstTask(agent ? inVault(agent.ceiling_scope, vault) : undefined, upstreams)}&rdquo;</span>
            </div>
          </div>
          <ChromePassportCard
            agentId={agentId}
            displayName={shownName}
            passportNumber={passportNumberFor(agentId)}
            status="draft"
            width={440}
          />
        </div>
      )}
    </div>
  );
}
