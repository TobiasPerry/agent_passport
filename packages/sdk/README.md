# `@agent-passport/sdk`

Client library for agents that talk to an Agent Passport Authority over HTTP. It holds the agent's **private key** and nothing else: no service API keys, no server code. Its only dependencies are `@agent-passport/contracts` and `zod` (`ai` is an optional peer for the Vercel AI SDK helpers).

If your agent speaks MCP (Claude Code, Cursor…), you do not need this package: point the agent at `/api/mcp` instead. The SDK is for agents you write yourself.

## Modules

| Import | File | What it does |
| --- | --- | --- |
| `@agent-passport/sdk` | [`src/index.ts`](./src/index.ts) | `createPassportAuthority()`: the client. |
| `@agent-passport/sdk/crypto` | [`src/crypto.ts`](./src/crypto.ts) | Ed25519 + canonical JSON, using only `node:crypto`. |
| `@agent-passport/sdk/vercel-ai` | [`src/vercel-ai.ts`](./src/vercel-ai.ts) | Turns a passport into Vercel AI SDK tools. |
| `@agent-passport/sdk/mcp-cimd` | [`src/mcp-cimd.ts`](./src/mcp-cimd.ts) | OAuth 2.1 + PKCE + CIMD helpers to get an MCP access token. |

## How it works

### Signing (`crypto.ts`)

- `generateAgentKeypair()` returns `{ pubkey, privkey }`: Ed25519, base64 SPKI / PKCS8 DER. The private key never leaves the client.
- `canonicalJson()` serializes with sorted keys and `undefined` dropped, so client and server sign the exact same bytes. It is byte-for-byte compatible with `@agent-passport/core/crypto/passport`.
- `signExecutionRequest()` signs an execution request without its `request_signature` field and without any passport `status` (status changes over time; the signature must not).

### The client (`index.ts`)

```ts
const authority = createPassportAuthority({ url, agentId, privkey });
```

| Method | HTTP call | Notes |
| --- | --- | --- |
| `requestPassport({ task })` | `POST /api/passports/request` | Signed with the agent key. If a person must approve, it polls `GET /api/passports/request?trace_id=…` until granted or denied. |
| `delegate(parent, { subAgentId, task, ttlSeconds, requestedScope?, houseRules? })` | `POST /api/passports/delegate` | Generates a fresh keypair for the sub-agent **on the client** and returns `{ passport, subAuthority }`. The server only accepts a scope that is a subset of the parent's. |
| `execute(passport, { provider, action, resource, params, amount_cents?, untrusted_context? })` | `POST /api/execute` | Adds a nonce and timestamp, signs, sends. A blocked (403) or pending (202) result comes back as a normal `{ trace }`, not an exception. |
| `waitForApproval(traceId, { timeoutMs, pollIntervalMs, signal })` | `GET /api/approvals/:traceId?wait=…` | Long-polls until a person approves or denies. |

### Vercel AI SDK (`vercel-ai.ts`)

- `createPassportTools(authority, passport, options)` makes **one tool per action on the passport** (`github:create_issue` → `github_create_issue`). The model never sees tools it is not allowed to call. With `waitForApprovalMs`, a pending call waits for the person and returns the final result to the model.
- `createMcpPassportTools({ mcpUrl, accessToken })` does the same from an MCP endpoint's `tools/list`.

### MCP + OAuth (`mcp-cimd.ts`)

`discoverMcpAuth()` probes the MCP URL, follows the RFC 9728 `resource_metadata` link in the 401 `WWW-Authenticate` header, then reads `/.well-known/oauth-authorization-server`; `createPkcePair()`, `buildCimdAuthorizeUrl()` and `exchangeCodeForMcpToken()` run the OAuth 2.1 authorization-code flow where the client ID is the URL of the agent's CIMD document. A full example is in [`examples/mcp-cimd-agent.mjs`](../../examples/mcp-cimd-agent.mjs).

## Example

```ts
import { createPassportAuthority } from "@agent-passport/sdk";

const authority = createPassportAuthority({
  url: "http://localhost:3000",
  agentId: "muse",
  privkey: process.env.MUSE_PRIVKEY,
});

const { passport } = await authority.requestPassport({ task: "File one bug report on TobiasPerry/agent_passport" });

const { trace, execution } = await authority.execute(passport, {
  provider: "github",
  action: "github:create_issue",
  resource: "TobiasPerry/agent_passport",
  params: { title: "Fix timeout", body: "Filed through Agent Passport" },
});
console.log(trace.status, execution?.summary); // APPROVED | PENDING_APPROVAL | BLOCKED
```

## Build

`npm run build --workspace=@agent-passport/sdk` emits `dist/` with type declarations. Inside the monorepo the source is used directly.
