# Agent Passport

Least-privilege credentials, a centralized key vault, and a runtime policy firewall for AI agents.

Agents never hold raw API tokens or payment keys. Instead, they request short-lived, Ed25519-signed **passports** scoped to a specific task, can attenuate them for sub-agents, and execute actions through the Authority vault under deterministic and semantic guardrails.

## Key Capabilities

- **Attenuated Ed25519 Passports:** Offline-verifiable credential chains with strict scope narrowing on sub-delegation, replay protection, and instant cascading revocation.
- **Zero-Exposure Vault & MCP Gateway:** Stores provider keys (GitHub, Slack, Linear, Vercel, payments), custom HTTP APIs, and upstream OAuth/MCP servers with outbound DLP redaction.
- **Two-Layer Runtime Chief:** Sub-millisecond deterministic checks (roles, quotas, spend limits, time windows) paired with semantic intent & prompt-injection detection (`ALLOW < ESCALATE < DENY`).
- **Human-in-the-Loop & Audit Log:** Approval checkpoints via Mission Control, Slack, or webhooks, plus a hash-chained, signed audit ledger and policy-as-code (`.passport`) manifests.

## Quick Start

Requires **Node.js >= 22**.

```bash
npm install
cp .env.example apps/web/.env.local
npm run dev
```

- **Landing & Mission Control:** `http://localhost:3000` (`/passports` for Mission Control, `/docs` for documentation)
- **Headless API & MCP:** `http://localhost:3000/api` (`/api/mcp` for Streamable HTTP MCP)

Set `MOCK_MODE=true` in `apps/web/.env.local` to run completely offline without external API keys.

## Repository Layout

```text
apps/
  web/          Next.js Mission Control dashboard, docs, HTTP API, and MCP gateway
packages/
  contracts/    Shared TypeScript types and Zod schemas (zero UI deps)
  core/         Headless Authority engine (Ed25519 crypto, Vault, Chief, persistence)
  sdk/          Standalone TypeScript client SDK, Vercel AI SDK tools, and CIMD helpers
  bridge/       Zero-dependency stdio <-> Streamable HTTP MCP bridge CLI
examples/       Headless agent scripts, MCP/CIMD client, CLI, and sample .passport file
```

## SDK Usage

```ts
import { createPassportAuthority } from "@agent-passport/sdk";

const authority = createPassportAuthority({
  url: "http://localhost:3000",
  agentId: "muse",
  privkey: process.env.MUSE_PRIVKEY,
});

const { passport } = await authority.requestPassport({
  task: "Triage bug on TobiasPerry/agent_passport",
});

// Narrow scope for a sub-agent (generates an ephemeral sub-agent keypair client-side)
const { passport: child, subAuthority } = await authority.delegate(passport, {
  subAgentId: "github-worker",
  task: "File one bug report issue",
  ttlSeconds: 300,
});

await subAuthority.execute(child, {
  provider: "github",
  action: "github:create_issue",
  resource: "TobiasPerry/agent_passport",
  params: { title: "Fix timeout", body: "Filed via attenuated sub-passport" },
});
```

For Vercel AI SDK agents, import `createPassportTools` from `@agent-passport/sdk/vercel-ai`. For local `stdio` MCP hosts (Cursor, Claude Desktop, Claude Code), see [`packages/bridge/README.md`](./packages/bridge/README.md).

## Storage & Encryption

By default, local development persists encrypted state to disk and production uses `DATABASE_URL` (Postgres) with AES-256-GCM encryption (`VAULT_KEY` / `VAULT_MASTER_KEY`). You can also plug any key-value store into `@agent-passport/core/storage`:

```ts
import { createAgentPassport, postgresStorage } from "@agent-passport/core/storage";
import { Pool } from "pg";

await createAgentPassport({
  storage: postgresStorage(new Pool({ connectionString: process.env.DATABASE_URL })),
  encryptionKey: process.env.VAULT_KEY,
});
```

## Verification

```bash
npm run typecheck
npm run check:policy --workspace=@agent-passport/core
npm run check:audit --workspace=@agent-passport/core
npm run check:vault --workspace=@agent-passport/core
npm run build
```
