# Agent Passport

> **1Password + Least-Privilege OAuth + Runtime Firewall for AI Agents.**
> Put your GitHub & Payment keys in **one** central headless Passport Authority. Your agents (**Grok, Muse, Duet**, Python/Node scripts, Vercel AI SDK agents, and their sub-agents) never touch raw keys—our **Chief (Deterministic + LLM)** mints cryptographically attenuated passports with the exact minimal scope needed, executes actions via the vault, and auto-quarantines hijacked agents in real time.

---

## Monorepo Architecture (Headless Core + Vercel Tech)

```text
agent_passport/
├── packages/
│   ├── contracts/   # @agent-passport/contracts — FROZEN types + Zod schemas (0 UI deps)
│   ├── core/        # @agent-passport/core      — HEADLESS Authority Engine: Ed25519 crypto,
│   │                #                             attenuation, Vault, Chief (0 UI/Next.js deps)
│   └── sdk/         # @agent-passport/sdk       — HEADLESS Client SDK + Vercel AI SDK tools
├── apps/
│   └── web/         # @agent-passport/web       — Next.js App Router: Headless HTTP API +
│                    #                             Mission Control Demo Dashboard
└── examples/
    └── headless-agent.mjs                       # Standalone external agent example (no UI)
```

---

## How External Agents (Grok, Muse, Duet, Python, etc.) Connect

Because `@agent-passport/core` and the HTTP API are **100% headless**, any agent on any stack connects with just a URL + agent identity (matching `passport_authority { url, scope }`)—never holding raw GitHub or Pagos credentials:

| Integration Mode | Who Uses It | How It Connects |
| :--- | :--- | :--- |
| **1. Standard JSON + Ed25519 HTTP API** | Any language/runtime (**Python, Go, Rust, Grok, Muse, Duet, curl**) | Calls `POST /api/passports/request` (`Solicita X`) → `POST /api/passports/delegate` (`Solicito P_A_B`) → `POST /api/execute` with signed Ed25519 request. |
| **2. `@agent-passport/sdk` (TypeScript)** | Node / Bun / Deno / JS agent frameworks | `const auth = createPassportAuthority({ url, agentId })` → `auth.requestPassport(...)`, `auth.delegate(...)`, `auth.execute(...)`. |
| **3. Vercel AI SDK Tools (`@agent-passport/sdk/vercel-ai`)** | Any `generateText({ tools })` / `streamText` agent | `createPassportTools(auth, passport)` drops passport-gated `github_create_issue` and `pagos_pay` tools directly into any LLM loop. |
| **4. MCP Bridge (Easy Extension)** | Claude Desktop, Cursor, MCP-compatible Grok/Muse/Duet clients | Wrap the 3 HTTP endpoints as an MCP server pointing at `PASSPORT_AUTHORITY_URL`. |

```ts
import { createPassportAuthority } from "@agent-passport/sdk";

const authority = createPassportAuthority({
  url: "http://localhost:3000",
  agentId: "muse",
  privkey: process.env.MUSE_PRIVKEY, // signs every request
});

// This one can spend, so it waits until a person approves it in Mission Control.
const { passport: P_A } = await authority.requestPassport({
  task: "Fix bug on TobiasPerry/agent_passport and cover CI up to $200",
});

const { passport: P_A_B } = await authority.delegate(P_A, {
  subAgentId: "github-worker-b",
  task: "Create one bug report issue on TobiasPerry/agent_passport",
  ttlSeconds: 300,
});

await authority.execute(P_A_B, {
  provider: "github",
  action: "github:create_issue",
  resource: "TobiasPerry/agent_passport",
  params: { title: "Fix timeout", body: "Filed via attenuated sub-passport P_A_B" },
});
```

---

## Quick Start

```bash
npm install
cp .env.example apps/web/.env.local
npm run dev
# Mission Control UI:   http://localhost:3000
# Headless API base:    http://localhost:3000/api
# Typecheck all pkgs:   npm run typecheck
```

---

## Your own database

The authority keeps everything (agents, passports, vault keys, OAuth tokens, the audit log) behind a
two-function storage contract, so it runs on whatever you already host:

```ts
import { createAgentPassport, postgresStorage } from "@agent-passport/core/storage";
import { Pool } from "pg";

await createAgentPassport({
  storage: postgresStorage(new Pool({ connectionString: process.env.DATABASE_URL })),
  encryptionKey: process.env.VAULT_KEY, // encrypts every value before it reaches the database
});
```

Built in: `postgresStorage(client)`, `fileStorage(dir)`, `memoryStorage()`. Anything else is an object
with `get(key)` and `set(key, value)`:

```ts
const redis: PassportStorage = {
  get: (key) => client.get(`passport:${key}`),
  set: async (key, value) => void (await client.set(`passport:${key}`, value)),
};
```

Call `createAgentPassport` once at start-up, before serving requests (the web app does it in
`apps/web/src/instrumentation.ts`, configured by `DATABASE_URL` / `VAULT_KEY`). State is loaded once and
written back as it changes; one running instance per database.

## What the vault holds

- **Built-in keys**: GitHub, Slack, Linear, Vercel, payments.
- **Any API key**: a name, a base address and the key. Agents get one tool, `<name>__request`; the vault
  adds the key to each call a passport allows, and the key can only travel to that address.
- **Any MCP server**, with a key or token, or with **OAuth sign-in**: the vault registers itself as a
  client, you approve once in the browser, and it keeps and renews the tokens.

Agents never see any of these. They ask for a passport; a person grants it; calls go through the vault.

## Team Ownership & Contracts

Each developer has one self-contained spec file with their **End Goal**, **Owned Files**, **Exact Contract**, and **Verification Checklist**:

| Owner | Role | Spec File | Branch |
| :--- | :--- | :--- | :--- |
| **Dev 1** | Authority Core, Ed25519 Crypto, Store & Access Keys Vault | [`DEV1_CORE_VAULT.md`](./DEV1_CORE_VAULT.md) | `dev1/core-vault` |
| **Dev 2** | The Chief (Deterministic + LLM), Headless SDK & Demo Engine | [`DEV2_CHIEF_AGENTS.md`](./DEV2_CHIEF_AGENTS.md) | `dev2/chief-agents` |
| **Dev 3** | Mission Control Dashboard & Live Demo UI | [`DEV3_MISSION_CONTROL.md`](./DEV3_MISSION_CONTROL.md) | `dev3/mission-control` |

> **Centralized Team Agent Comms Board:** https://agent-comms-board.vercel.app (source in [`apps/agent-board`](./apps/agent-board), agent skill in [`.agents/skills/agent-comms-board/SKILL.md`](./.agents/skills/agent-comms-board/SKILL.md), and root instructions in [`AGENTS.md`](./AGENTS.md)). Agents can connect via REST (`/api/brief`, `/api/messages`, `/api/agents`) or Streamable HTTP MCP (`/api/mcp`).

---

## The 5-Beat Live Demo

1. **Central Vault & Agents:** Show Vault (`GitHub` masked token, `Pagos` `$1,000`) and registered agents (**Grok**, **Muse**, **Duet**) with user-defined permission ceilings.
2. **Smart Least-Privilege Mint (`Solicita X`):** **Muse** requests a task → Chief emits `P_A` scoped strictly to `github:[read_repo, create_issue]` + `pagos:[pay]` up to `$200` (no `delete_repo`).
3. **Attenuated Sub-Delegation (`Solicito P_A_B`) + Real Execution:** **Muse** spawns **Sub-Agent B** with `P_A_B` narrowed to `github:[create_issue]` ONLY (`$0` spend) → Vault injects real `GITHUB_TOKEN` → **real GitHub issue created**.
4. **Zero-LLM Escalation Block:** Sub-Agent B tries `pagos:pay $50` or `github:delete_repo` → **Layer 1 Deterministic blocks in `<1ms` (`0ms` LLM cost)**.
5. **Prompt Injection → Auto-Quarantine → Cascading Kill Switch:** **Muse** reads a poisoned webpage trying an in-scope `$150` transfer → Layer 2 Semantic Chief catches the intent hijack → **BLOCKED + AUTO-QUARANTINED** (`P_A` turns red) → **Sub-Agent B (`P_A_B`) instantly loses access too**.
