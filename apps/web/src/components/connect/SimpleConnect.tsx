"use client";

// OWNED BY: DEV 3 (see DEV3_MISSION_CONTROL.md)
// Connect in three steps: name the agent, paste one command, give it a task. The agent gets a
// connection key (POST /api/connect) and no access: it has to ask for a passport over MCP.
// Signed agents, the SDK and OAuth clients are in ConnectFlow, behind Developer mode.

import { useEffect, useState } from "react";
import { ArrowRight, Check, Copy } from "lucide-react";

type Step = "name" | "paste" | "connected";
type Client = "claude" | "other";

interface Connection {
  agent_id: string;
  command: string;
  config: unknown;
}

const CLIENTS: { id: Client; name: string; hint: string }[] = [
  { id: "claude", name: "Claude Code", hint: "One command in your terminal" },
  { id: "other", name: "Cursor or another MCP client", hint: "A block for its MCP config file" },
];

const TRY_SAYING =
  "Using agent-passport, file a GitHub issue titled \"Login times out after 30 seconds\" and pay $20 to vercel.com for CI minutes.";

function CodeBlock({ code, caption }: { code: string; caption: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="overflow-hidden rounded-[10px] bg-ink">
      <div className="flex items-center justify-between gap-3 border-b border-white/10 py-2 pl-4 pr-2">
        <span className="truncate font-mono text-[12px] text-[#a1a1a6]">{caption}</span>
        <button
          type="button"
          aria-label={`Copy ${caption}`}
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
      <pre className="whitespace-pre-wrap break-all px-4 py-3.5 font-mono text-[12.5px] leading-[1.6] text-[#f1f1f1]">
        <code>{code}</code>
      </pre>
    </div>
  );
}

function StepRail({ step, name }: { step: Step; name: string }) {
  const items: { key: Step; label: string }[] = [
    { key: "name", label: step === "name" ? "Name your agent" : name },
    { key: "paste", label: "Paste one command" },
    { key: "connected", label: "Give it a task" },
  ];
  const index = items.findIndex((i) => i.key === step);
  return (
    <ol className="flex flex-wrap items-center gap-x-5 gap-y-2 text-[13px] font-medium">
      {items.map((item, i) => (
        <li key={item.key} className="flex items-center gap-5">
          <span className={`flex items-center gap-2 ${i === index ? "text-ink" : "text-muted"}`}>
            <span
              className={`flex h-5 w-5 items-center justify-center rounded-full text-[11px] font-semibold ${
                i < index ? "bg-surface-2 text-ink" : i === index ? "bg-ink text-on-ink" : "border border-line-strong text-muted"
              }`}
            >
              {i < index ? <Check className="h-2.5 w-2.5" strokeWidth={3} /> : i + 1}
            </span>
            {item.label}
          </span>
          {i < items.length - 1 && <span className="hidden h-px w-10 bg-line sm:block" />}
        </li>
      ))}
    </ol>
  );
}

export function SimpleConnect({ onCancel, onOpenCheckpoint }: { onCancel: () => void; onOpenCheckpoint: () => void }) {
  const [step, setStep] = useState<Step>("name");
  const [name, setName] = useState("Claude");
  const [client, setClient] = useState<Client>("claude");
  const [connection, setConnection] = useState<Connection | null>(null);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onCancel();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onCancel]);

  // The agent shows up here the first time it talks to /api/mcp with its key.
  const agentId = connection?.agent_id;
  useEffect(() => {
    if (step !== "paste" || !agentId) return;
    const t = setInterval(async () => {
      try {
        const data = (await (await fetch("/api/connect", { cache: "no-store" })).json()) as {
          agents?: { agent_id: string; seen_at: number | null }[];
        };
        if (data.agents?.some((a) => a.agent_id === agentId && a.seen_at)) setStep("connected");
      } catch {
        /* server restarting; next tick retries */
      }
    }, 1200);
    return () => clearInterval(t);
  }, [step, agentId]);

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
      setStep("paste");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not connect");
    } finally {
      setWorking(false);
    }
  };

  return (
    <div className="flex min-h-[calc(100vh-80px)] flex-col">
      <div className="flex items-center justify-between gap-4">
        <StepRail step={step} name={name} />
        <button type="button" onClick={onCancel} className="shrink-0 whitespace-nowrap text-[13px] text-muted hover:text-ink">
          Esc to cancel
        </button>
      </div>

      {step === "name" && (
        <form
          className="mt-14 flex max-w-[660px] flex-col md:mt-[72px]"
          onSubmit={(e) => {
            e.preventDefault();
            void connect();
          }}
        >
          <h1 className="text-[36px] font-semibold leading-[1.08] tracking-[-0.03em] md:text-[48px]">Connect your agent</h1>
          <p className="mt-3.5 text-[16px] leading-6 text-muted">
            It gets one address to talk to and none of your keys. Whatever it wants to do, it has to ask you for a passport first.
          </p>

          <label className="mt-10 flex flex-col gap-2 text-[14px] font-semibold">
            What do you call it?
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              autoFocus
              className="h-[46px] rounded-[10px] border border-line bg-canvas px-3.5 text-[16px] font-normal focus:border-ink focus:outline-none"
            />
          </label>

          <div className="mt-6 grid grid-cols-1 gap-3 sm:grid-cols-2" role="radiogroup" aria-label="Where it runs">
            {CLIENTS.map((c) => (
              <button
                key={c.id}
                type="button"
                role="radio"
                aria-checked={client === c.id}
                onClick={() => setClient(c.id)}
                className={`flex flex-col gap-1 rounded-[14px] p-5 text-left transition-colors ${
                  client === c.id ? "bg-[#f7f7f6] shadow-[0_0_0_1.5px_var(--color-ink)]" : "border border-line bg-canvas hover:bg-surface"
                }`}
              >
                <span className="text-[16px] font-semibold tracking-[-0.01em]">{c.name}</span>
                <span className="text-[14px] text-muted">{c.hint}</span>
              </button>
            ))}
          </div>

          {error && (
            <p role="alert" className="mt-5 text-[14px] text-block">
              {error}
            </p>
          )}

          <div className="mt-9">
            <button
              type="submit"
              disabled={working || !name.trim()}
              className="flex h-[46px] items-center gap-2 rounded-[10px] bg-ink px-5 text-[15px] font-semibold text-on-ink hover:bg-ink-2 disabled:opacity-60"
            >
              {working ? "Creating…" : "Continue"} <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        </form>
      )}

      {step === "paste" && connection && (
        <div className="mt-14 flex max-w-[760px] flex-col md:mt-[72px]">
          <h1 className="text-[36px] font-semibold leading-[1.08] tracking-[-0.03em] md:text-[48px]">Paste this into {name}</h1>
          <p className="mt-3.5 text-[16px] leading-6 text-muted">
            {client === "claude"
              ? "Run it in the folder where you use Claude Code, then start Claude."
              : "Add it to your agent's MCP config (Cursor: .cursor/mcp.json), then restart the agent."}{" "}
            The key in it only lets {name} ask. It is shown once.
          </p>

          <div className="mt-8">
            {client === "claude" ? (
              <CodeBlock code={connection.command} caption="Terminal" />
            ) : (
              <CodeBlock code={JSON.stringify(connection.config, null, 2)} caption="MCP config" />
            )}
          </div>

          <div className="mt-6 flex items-center gap-2.5 text-[14px] font-semibold text-ask-ink">
            <span className="h-2 w-2 animate-pulse rounded-full bg-ask shadow-[0_0_0_4px_rgba(193,125,42,0.16)]" />
            Waiting for {name} to connect…
          </div>
        </div>
      )}

      {step === "connected" && connection && (
        <div className="mt-14 flex max-w-[660px] flex-col md:mt-[72px]">
          <span className="flex items-center gap-2 text-[14px] font-semibold">
            <span className="h-2 w-2 rounded-full bg-ink shadow-[0_0_0_4px_rgba(11,11,12,0.12)]" />
            Connected just now
          </span>
          <h1 className="mt-[18px] text-[40px] font-semibold leading-[1.04] tracking-[-0.035em] md:text-[56px]">{name} is connected.</h1>
          <p className="mt-[18px] text-[17px] leading-[26px] text-muted">
            It holds no passport yet, so it can&apos;t touch anything. Give it a task: it will ask you for a passport, and you grant or deny it at
            the Checkpoint.
          </p>

          <div className="mt-8 flex flex-col gap-2.5">
            <span className="text-[15px] font-semibold tracking-[-0.01em]">Try saying</span>
            <CodeBlock code={TRY_SAYING} caption={`To ${name}`} />
          </div>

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
              onClick={() => {
                setConnection(null);
                setStep("name");
              }}
              className="flex h-[46px] items-center rounded-[10px] border border-line px-[18px] text-[15px] font-semibold hover:bg-surface"
            >
              Connect another agent
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
