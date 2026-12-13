"use client";

import { useState } from "react";
import { Check, Copy } from "lucide-react";
import { AgentAvatar } from "@/components/AgentAvatar";

type TabId = "sdk" | "vercel-ai" | "mcp-bridge" | "http";

interface CodeTab {
  id: TabId;
  label: string;
  filename: string;
  badge: string;
  code: string;
  footnote: string;
}

const TABS: CodeTab[] = [
  {
    id: "sdk",
    label: "TypeScript SDK",
    filename: "agent.ts",
    badge: "@agent-passport/sdk",
    footnote: "Zero @agent-passport/core or UI dependencies. Auto-signs every request with Ed25519.",
    code: `import { createPassportAuthority } from "@agent-passport/sdk";

const authority = createPassportAuthority({
  url: "http://localhost:3000",
  agentId: "muse",
  privkey: process.env.MUSE_PRIVKEY, // signs every call with Ed25519
});

// 1. Mint least-privilege passport (pauses on 202 if it can spend)
const { passport: P_A } = await authority.requestPassport({
  task: "Fix timeout bug on TobiasPerry/agent_passport and cover CI up to $200",
});

// 2. Delegate strictly narrowed sub-passport (client generates keypair)
const { passport: P_A_B, subAuthority } = await authority.delegate(P_A, {
  subAgentId: "github-worker-b",
  task: "Create one bug report issue on TobiasPerry/agent_passport",
  ttlSeconds: 300,
});

// 3. Execute via Vault — real GITHUB_TOKEN never leaves the server
const { trace, execution } = await subAuthority.execute(P_A_B, {
  provider: "github",
  action: "github:create_issue",
  resource: "TobiasPerry/agent_passport",
  params: { title: "Fix timeout", body: "Filed under attenuated P_A_B" },
});`,
  },
  {
    id: "vercel-ai",
    label: "Vercel AI SDK",
    filename: "loop.ts",
    badge: "@agent-passport/sdk/vercel-ai",
    footnote: "Supports both direct Ed25519 passports and dynamic MCP tool discovery via createMcpPassportTools.",
    code: `import { generateText } from "ai";
import { createPassportAuthority } from "@agent-passport/sdk";
import { createPassportTools } from "@agent-passport/sdk/vercel-ai";

const authority = createPassportAuthority({
  url: process.env.PASSPORT_AUTHORITY_URL!,
  agentId: "muse",
  privkey: process.env.MUSE_PRIVKEY!,
});

const { passport } = await authority.requestPassport({
  task: "Inspect TobiasPerry/agent_passport and file an issue for the retry bug",
});

// Only tools allowed by this passport's scope are exposed to the model
const tools = createPassportTools(authority, passport, {
  waitForApproval: true,
});

const { text } = await generateText({
  model: "openai/gpt-4.1",
  tools,
  prompt: "Inspect the timeout handler and open a focused bug report.",
});`,
  },
  {
    id: "mcp-bridge",
    label: "MCP & Local Bridge",
    filename: ".cursor/mcp.json",
    badge: "@agent-passport/bridge",
    footnote: "Connect Claude Desktop, Cursor, or Claude Code — or wrap local stdio MCP servers behind Vault policies.",
    code: `// 1. Connect Cursor / Claude Desktop to Agent Passport's /api/mcp gateway
{
  "mcpServers": {
    "agent-passport": {
      "command": "npx",
      "args": ["-y", "@agent-passport/bridge", "connect"],
      "env": {
        "PASSPORT_MCP_URL": "http://localhost:3000/api/mcp",
        "PASSPORT_MCP_TOKEN": "ap_mcp_your_oauth_bearer_token"
      }
    }
  }
}

// 2. Or wrap any local stdio MCP server so the Vault governs every tool call
$ npx @agent-passport/bridge wrap \\
    --id local-fs \\
    -- npx -y @modelcontextprotocol/server-filesystem .
// -> Vault URL:   http://127.0.0.1:54321/mcp
// -> Auth Header: Authorization: Bearer ap_bridge_...`,
  },
  {
    id: "http",
    label: "Signed HTTP",
    filename: "execute.http",
    badge: "Python · Go · Rust · curl",
    footnote: "100% headless JSON + Ed25519 API. Any language can verify chains offline and execute through the Vault.",
    code: `POST /api/execute HTTP/1.1
Host: localhost:3000
Content-Type: application/json

{
  "passport": { "passport_id": "pp_...", "scope": { "..." }, "signature": "..." },
  "provider": "pagos",
  "action": "pagos:pay",
  "resource": "vercel.com",
  "amount_cents": 14000,
  "params": { "memo": "CI runner compute invoice #884" },
  "nonce": "9b4a2f0e-7c31-4a9b-8e2d-14a0c318e92f",
  "request_timestamp": 1765648800000,
  "request_signature": "<base64-ed25519-signature-of-canonical-json>"
}

// Response when escalated: 200 PENDING_APPROVAL + trace_id
// Long-poll until human clicks Approve in Mission Control or Slack:
GET /api/approvals/tr_8f3ca91e?wait=25000`,
  },
];

const AGENT_ROSTER = [
  {
    id: "muse",
    name: "Muse",
    role: "Dev & ops agent",
    mode: "Signed SDK / HTTP",
  },
  {
    id: "grok",
    name: "Grok Bot",
    role: "Research & procurement",
    mode: "Signed SDK / HTTP",
  },
  {
    id: "duet",
    name: "Claude Duet",
    role: "Read-only assistant",
    mode: "Signed SDK / HTTP",
  },
  {
    id: "openclaw",
    name: "OpenClaw",
    role: "Personal MCP agent",
    mode: "OAuth 2.1 + CIMD",
  },
  {
    id: "hermes",
    name: "Hermes",
    role: "Autonomous MCP agent",
    mode: "OAuth 2.1 + PKCE",
  },
];

export function IntegrationWorkbench() {
  const [activeId, setActiveId] = useState<TabId>("sdk");
  const [copied, setCopied] = useState(false);

  const tab = TABS.find((t) => t.id === activeId) ?? TABS[0];

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(tab.code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      /* clipboard unavailable */
    }
  };

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
      {/* Left: Connected Agents & Protocols */}
      <div className="flex flex-col justify-between rounded-[20px] border border-line bg-surface/65 p-5 sm:p-6 lg:col-span-5">
        <div>
          <span className="font-mono text-[10.5px] font-semibold uppercase tracking-[0.14em] text-muted">
            HEADLESS AUTHORITY · ANY STACK
          </span>
          <h3 className="mt-2 text-[22px] font-semibold leading-[1.2] tracking-[-0.025em] text-ink">
            One control plane for every agent you run.
          </h3>
          <p className="mt-2 text-[14px] leading-6 text-muted">
            Works with standalone scripts, Vercel AI SDK loops, or native MCP clients via
            OAuth 2.1 + CIMD and the zero-dependency local stdio bridge.
          </p>

          <div className="mt-5 divide-y divide-line rounded-[14px] border border-line bg-canvas">
            {AGENT_ROSTER.map((agent) => (
              <div
                key={agent.id}
                className="flex items-center gap-3 px-3.5 py-2.5"
              >
                <AgentAvatar agentId={agent.id} displayName={agent.name} size={34} />
                <div className="min-w-0 flex-1">
                  <div className="text-[13.5px] font-semibold text-ink">
                    {agent.name}
                  </div>
                  <div className="text-[12px] text-muted">{agent.role}</div>
                </div>
                <span className="shrink-0 rounded-full border border-line bg-surface px-2.5 py-0.5 font-mono text-[10px] font-medium text-muted">
                  {agent.mode}
                </span>
              </div>
            ))}
          </div>
        </div>

        <div className="mt-5 flex flex-wrap gap-2 border-t border-line pt-4 font-mono text-[10.5px] text-muted">
          <span className="rounded-[6px] border border-line bg-canvas px-2 py-1">
            POST /api/passports/request
          </span>
          <span className="rounded-[6px] border border-line bg-canvas px-2 py-1">
            POST /api/passports/delegate
          </span>
          <span className="rounded-[6px] border border-line bg-canvas px-2 py-1">
            POST /api/execute
          </span>
          <span className="rounded-[6px] border border-line bg-canvas px-2 py-1">
            POST /api/mcp
          </span>
        </div>
      </div>

      {/* Right: Obsidian Code Specimen Frame */}
      <div className="flex flex-col overflow-hidden rounded-[20px] border border-[#232326] bg-[#101012] text-[#f2f2f0] shadow-[0_28px_60px_-36px_rgba(0,0,0,0.6)] lg:col-span-7">
        {/* Tabs Header */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 bg-[#17171a] px-3 py-2.5 sm:px-4">
          <div className="flex flex-wrap items-center gap-1" role="tablist">
            {TABS.map((t) => {
              const active = t.id === tab.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => {
                    setActiveId(t.id);
                    setCopied(false);
                  }}
                  className={`rounded-[7px] px-2.5 py-1.5 text-[12px] font-semibold transition-colors ${
                    active
                      ? "bg-white text-[#0b0b0c]"
                      : "text-[#a1a19e] hover:bg-white/8 hover:text-white"
                  }`}
                >
                  {t.label}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex h-7 items-center gap-1.5 rounded-[7px] border border-white/12 bg-white/5 px-2.5 font-mono text-[11px] text-[#d6d6d3] transition-colors hover:bg-white/10 hover:text-white"
          >
            {copied ? (
              <>
                <Check className="h-3 w-3 text-[#8ae1b1]" />
                Copied
              </>
            ) : (
              <>
                <Copy className="h-3 w-3" />
                Copy
              </>
            )}
          </button>
        </div>

        {/* File & Package Subheader */}
        <div className="flex items-center justify-between border-b border-white/8 px-4 py-2 font-mono text-[11px] text-[#8c8c89]">
          <span>{tab.filename}</span>
          <span className="rounded-full border border-white/12 bg-white/5 px-2 py-0.5 text-[10px] text-[#d6d6d3]">
            {tab.badge}
          </span>
        </div>

        {/* Code Body */}
        <pre className="flex-1 overflow-x-auto p-4 font-mono text-[12px] leading-[20px] text-[#ecece8] sm:p-5">
          <code>{tab.code}</code>
        </pre>

        {/* Footnote */}
        <div className="border-t border-white/10 bg-[#141417] px-4 py-3 text-[12px] text-[#9a9a97] sm:px-5">
          {tab.footnote}
        </div>
      </div>
    </div>
  );
}
