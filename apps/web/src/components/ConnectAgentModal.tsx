"use client";

import { useState } from "react";
import { Check, Copy, Link2, Terminal, X } from "lucide-react";
import type { AgentProfile } from "@agent-passport/contracts";

// OWNED BY: DEV 3 (see DEV3_MISSION_CONTROL.md)

interface ConnectAgentModalProps {
  open: boolean;
  onClose: () => void;
  rootPrincipal: string;
  rootPubkey: string;
  agents: AgentProfile[];
}

type IntegrationTab = "sdk" | "http" | "vercel-ai" | "mcp";

export function ConnectAgentModal({
  open,
  onClose,
  rootPrincipal,
  rootPubkey,
  agents,
}: ConnectAgentModalProps) {
  const [tab, setTab] = useState<IntegrationTab>("sdk");
  const [selectedAgentId, setSelectedAgentId] = useState<string>(
    agents[0]?.agent_id ?? "muse"
  );
  const [copiedId, setCopiedId] = useState<string | null>(null);

  if (!open) return null;

  const origin =
    typeof window !== "undefined" ? window.location.origin : "http://localhost:3000";
  const topAgents = agents.filter((a) => !a.is_sub_agent);
  const agentId =
    topAgents.find((a) => a.agent_id === selectedAgentId)?.agent_id ??
    topAgents[0]?.agent_id ??
    "muse";

  const copyText = async (id: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedId(id);
      setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1800);
    } catch {
      // Ignore clipboard failures in restricted contexts
    }
  };

  const snippets: Record<IntegrationTab, { title: string; subtitle: string; code: string }> = {
    sdk: {
      title: "TypeScript / Node Agent SDK",
      subtitle: "For Muse, Grok, Duet, or custom Node/Bun workers.",
      code: `import { createPassportAuthority } from "@agent-passport/sdk";

const authority = createPassportAuthority({
  url: "${origin}",
  agentId: "${agentId}",
  privkey: process.env.AGENT_PRIVKEY, // signs every request
});

// 1. Mint least-privilege passport (clamped by policy.yml ceiling)
const { passport } = await authority.requestPassport({
  task: "Triage timeout bug and open an issue on TobiasPerry/agent_passport",
});

// 2. Delegate narrowed sub-passport to a worker ($0 spend)
const { passport: subPassport } = await authority.delegate(passport, {
  subAgentId: "github-worker-b",
  task: "Create one bug report issue",
  ttlSeconds: 300,
});

// 3. Execute through server-only Vault (agent never sees raw GITHUB_TOKEN)
await authority.execute(subPassport, {
  provider: "github",
  action: "github:create_issue",
  resource: "TobiasPerry/agent_passport",
  params: { title: "Fix timeout", body: "Filed via attenuated passport" },
});`,
    },
    http: {
      title: "Standard JSON + Ed25519 HTTP API",
      subtitle: "Works from Python, Go, Rust, curl, or any external bot runtime.",
      code: `# 1. Request a scoped passport from the headless Authority
curl -X POST ${origin}/api/passports/request \\
  -H "Content-Type: application/json" \\
  -H "Authorization: Bearer $HUMAN_KEY" \\
  -d '{
    "agent_id": "${agentId}",
    "task": "Read repo and create one bug issue on TobiasPerry/agent_passport",
    "ttl_seconds": 900
  }'

# 2. Delegate an attenuated child passport
# POST ${origin}/api/passports/delegate

# 3. Execute via Vault (verified by Layer 1 Deterministic + Layer 2 Semantic Chief)
# POST ${origin}/api/execute`,
    },
    "vercel-ai": {
      title: "Vercel AI SDK Tool Adapter",
      subtitle: "Drop passport-gated GitHub & Pagos tools straight into generateText / streamText.",
      code: `import { generateText } from "ai";
import { createPassportAuthority } from "@agent-passport/sdk";
import { createPassportTools } from "@agent-passport/sdk/vercel-ai";

const authority = createPassportAuthority({
  url: "${origin}",
  agentId: "${agentId}",
  privkey: process.env.AGENT_PRIVKEY, // signs every request
});

const { passport } = await authority.requestPassport({
  task: "Inspect repository and open issue for failing CI job",
});

const result = await generateText({
  model,
  prompt: "File the bug report on TobiasPerry/agent_passport.",
  tools: createPassportTools(authority, passport),
});`,
    },
    mcp: {
      title: "ChatGPT / Claude / Cursor MCP Bridge Config",
      subtitle: "Point any external assistant at this Authority without sharing raw keys.",
      code: `{
  "passport_authority": {
    "url": "${origin}",
    "principal": "${rootPrincipal}",
    "agent_id": "${agentId}",
    "endpoints": {
      "request": "${origin}/api/passports/request",
      "delegate": "${origin}/api/passports/delegate",
      "execute": "${origin}/api/execute"
    },
    "vault_isolation": "server_only"
  }
}`,
    },
  };

  const activeSnippet = snippets[tab];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl rounded-[8px] border border-[#2E2E2E] bg-[#0A0A0A] text-[#EDEDED]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between border-b border-[#2E2E2E] px-5 py-4">
          <div>
            <div className="flex items-center gap-2">
              <Link2 className="h-4 w-4 text-[#A1A1A1]" />
              <h2 className="text-[16px] font-medium tracking-[-0.02em] text-[#EDEDED]">
                Connect External Agent
              </h2>
            </div>
            <p className="mt-1 text-[13px] text-[#A1A1A1]">
              Agents connect only with an Authority URL and identity. Raw Vault credentials never leave the server.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-[6px] border border-transparent p-1.5 text-[#A1A1A1] transition-colors hover:border-[#2E2E2E] hover:bg-[#171717] hover:text-[#EDEDED]"
            aria-label="Close Connect Agent modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Authority Coordinates */}
        <div className="grid grid-cols-1 gap-3 border-b border-[#2E2E2E] bg-[#000000] px-5 py-3.5 sm:grid-cols-2">
          <div>
            <div className="text-[12px] text-[#A1A1A1]">Authority Base URL</div>
            <div className="mt-1 flex items-center justify-between gap-2 rounded-[6px] border border-[#2E2E2E] bg-[#0A0A0A] px-2.5 py-1.5">
              <code className="truncate font-mono text-[12px] text-[#EDEDED]">
                {origin}
              </code>
              <button
                type="button"
                onClick={() => copyText("url", origin)}
                className="shrink-0 text-[#A1A1A1] hover:text-[#EDEDED]"
                title="Copy Authority URL"
              >
                {copiedId === "url" ? (
                  <Check className="h-3.5 w-3.5 text-emerald-400" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
              </button>
            </div>
          </div>

          <div>
            <div className="text-[12px] text-[#A1A1A1]">Root Ed25519 Public Key</div>
            <div className="mt-1 flex items-center justify-between gap-2 rounded-[6px] border border-[#2E2E2E] bg-[#0A0A0A] px-2.5 py-1.5">
              <code className="truncate font-mono text-[12px] text-[#EDEDED]">
                {rootPubkey}
              </code>
              <button
                type="button"
                onClick={() => copyText("pubkey", rootPubkey)}
                className="shrink-0 text-[#A1A1A1] hover:text-[#EDEDED]"
                title="Copy Root Public Key"
              >
                {copiedId === "pubkey" ? (
                  <Check className="h-3.5 w-3.5 text-emerald-400" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
              </button>
            </div>
          </div>
        </div>

        {/* Agent Selector + Tabs */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#2E2E2E] px-5 py-3">
          <div className="flex items-center gap-1">
            {(
              [
                { id: "sdk", label: "TypeScript SDK" },
                { id: "http", label: "HTTP / curl" },
                { id: "vercel-ai", label: "Vercel AI SDK" },
                { id: "mcp", label: "ChatGPT / MCP" },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`rounded-[6px] px-2.5 py-1 text-[12px] font-medium transition-colors ${
                  tab === item.id
                    ? "bg-[#EDEDED] text-[#000000]"
                    : "text-[#A1A1A1] hover:bg-[#171717] hover:text-[#EDEDED]"
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <span className="text-[12px] text-[#A1A1A1]">Agent</span>
            <select
              value={agentId}
              onChange={(e) => setSelectedAgentId(e.target.value)}
              className="rounded-[6px] border border-[#2E2E2E] bg-[#111111] px-2 py-1 font-mono text-[12px] text-[#EDEDED] focus:border-[#666666] focus:outline-none"
            >
              {topAgents.map((a) => (
                <option key={a.agent_id} value={a.agent_id}>
                  {a.agent_id}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Code Body */}
        <div className="p-5">
          <div className="mb-2.5 flex items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-1.5 text-[13px] font-medium text-[#EDEDED]">
                <Terminal className="h-3.5 w-3.5 text-[#A1A1A1]" />
                {activeSnippet.title}
              </div>
              <p className="text-[12px] text-[#A1A1A1]">{activeSnippet.subtitle}</p>
            </div>
            <button
              type="button"
              onClick={() => copyText(tab, activeSnippet.code)}
              className="inline-flex items-center gap-1.5 rounded-[6px] border border-[#2E2E2E] bg-[#171717] px-2.5 py-1.5 text-[12px] font-medium text-[#EDEDED] transition-colors hover:bg-[#222222]"
            >
              {copiedId === tab ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-400" />
                  Copied
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  Copy
                </>
              )}
            </button>
          </div>

          <pre className="max-h-[300px] overflow-auto rounded-[6px] border border-[#2E2E2E] bg-[#000000] p-3.5 font-mono text-[12px] leading-[1.55] text-[#EDEDED]">
            <code>{activeSnippet.code}</code>
          </pre>
        </div>
      </div>
    </div>
  );
}
