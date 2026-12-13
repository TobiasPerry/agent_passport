# Agent Passport

One MCP server between your AI agents and everything they use.

You put your API keys and MCP servers in a **vault** once. Every agent (Claude Code, Cursor, your own bot) connects to a single endpoint, `/api/mcp`, and starts with **zero access**. To do anything, the agent asks for a **passport**: short-lived, Ed25519-signed access scoped to one task ("read open issues on repo X", "pay up to $20 at vercel.com"). Calls outside the passport are blocked, spending waits for a person to approve it, and every attempt lands in a signed audit log. The agent never sees a raw key.

**Docs:** <https://agent-passport-nu.vercel.app/docs> · internals: [How it works internally](https://agent-passport-nu.vercel.app/docs/internals)

## Quick start

Requires **Node.js 22+** and npm.

```bash
git clone https://github.com/TobiasPerry/agent_passport.git
cd agent_passport
npm install
echo "MOCK_MODE=true" > apps/web/.env.local   # offline: no real GitHub/Slack/LLM calls
npm run dev
```

Open <http://localhost:3000>. No sign-in is needed locally (sign-in turns on only when `HUMAN_KEYS` is set).

| URL | What |
| --- | --- |
| `http://localhost:3000` | Landing page |
| `http://localhost:3000/passports` | Mission Control (Passports, Checkpoint, Travel log, Vault, Agents) |
| `http://localhost:3000/connect` | Connect an agent, get its MCP config |
| `http://localhost:3000/api/mcp` | MCP endpoint (Streamable HTTP) |
| `http://localhost:3000/docs` | Documentation |

Production build: `npm run build && npm run start`.

## Environment variables

Put them in `apps/web/.env.local`.

| Variable | Example | What it does |
| --- | --- | --- |
| `MOCK_MODE` | `true` | Simulates GitHub, Slack, Linear, Vercel and payments, so no service keys are needed. It also turns off the AI judge below. |
| `DATABASE_URL` | `postgres://user:pass@host/db` | Postgres for state (we use Neon on Vercel). Without it, state goes to local files in `apps/web/.passport-data`. |
| `AI_GATEWAY_API_KEY` | `vck_...` | Vercel AI Gateway key for the AI judge (the Chief): it scopes passports from the task text and flags prompt injection. Without it, or with `MOCK_MODE=true`, keyword rules and the deterministic checks are used. |
| `VAULT_KEY` | `openssl rand -base64 32` | Encrypts the stored state at rest (AES-256-GCM). Falls back to `ROOT_PRIVKEY`; with neither, state is saved unencrypted. Changing it makes saved state unreadable. |
| `VAULT_MASTER_KEY` | `openssl rand -base64 32` | Encrypts the service keys inside the vault. Locally a key is generated into the data folder if unset; in production it is required (or `ROOT_PRIVKEY` is used). |
| `ROOT_PRIVKEY` | base64 PKCS8 DER Ed25519 | Signs passports and the audit log. Generated on start if unset, but then old passports and log entries stop verifying after a restart. Set it in production. |
| `HUMAN_KEYS`, `SESSION_SECRET` | `human:alice=<16+ chars>` / random string | Sign-in for Mission Control. Empty `HUMAN_KEYS` = local owner mode, no login. |

Everything else is optional (real service keys, SSO, Slack approvals); see `.env.example`.

Generate an Ed25519 key for `ROOT_PRIVKEY`:

```bash
node -e "const {generateKeyPairSync}=require('crypto');console.log(generateKeyPairSync('ed25519').privateKey.export({type:'pkcs8',format:'der'}).toString('base64'))"
```

To start over with a clean state, stop the server and delete `apps/web/.passport-data` and `apps/web/.agent-passport`.

## How to test it

Start the server as in **Quick start** (with `MOCK_MODE=true`). Each path below takes a few minutes.

### 1. With a real agent (Claude Code)

1. Open <http://localhost:3000/connect>, pick an agent, and finish the steps. You get a command like:
   ```bash
   claude mcp add --transport http agent-passport http://localhost:3000/api/mcp \
     --header "Authorization: Bearer apk_..."
   ```
2. Run it, then start `claude` in any folder. Run `/mcp`: `agent-passport` is connected.
3. Ask: *"Use agent-passport to list the open issues on the default GitHub repo."*
   The agent calls `request_passport`, gets a passport for read-only GitHub tools, and lists issues (simulated in mock mode).
4. Ask: *"Now create an issue titled 'test'."* → **Blocked**: `github:create_issue` is not on that passport.
5. Ask: *"Pay $15 at vercel.com for CI minutes, budget $20."* The request waits. Open **Checkpoint** (<http://localhost:3000/approvals>) and click **Grant passport**. The payment goes through.
6. Ask: *"Pay $60 more"* or *"Pay $10 at booking.com"* → **Blocked** (over the $20 cap / merchant not on the passport).
7. Open **Passports** and **Travel log** in Mission Control: the passport, every allowed and blocked call, and the reason for each.

### 2. Without an agent (curl only)

Paste into a terminal while `npm run dev` is running:

```bash
B=http://localhost:3000
K=$(curl -s -X POST $B/api/connect -H 'content-type: application/json' -d '{"name":"Curl agent"}' \
    | python3 -c 'import sys,json;print(json.load(sys.stdin)["key"])')
mcp(){ curl -s $B/api/mcp -H 'content-type: application/json' -H 'accept: application/json, text/event-stream' \
    -H "Authorization: Bearer $K" -d "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"tools/call\",\"params\":$1}"; echo; echo; }

mcp '{"name":"github_list_issues","arguments":{}}'                      # Blocked: no passport yet
mcp '{"name":"request_passport","arguments":{"task":"Read open issues on the default GitHub repo"}}'   # granted
mcp '{"name":"github_list_issues","arguments":{}}'                      # APPROVED
mcp '{"name":"github_create_issue","arguments":{"title":"x","body":"y"}}'  # Blocked: not on passport
mcp '{"name":"request_passport","arguments":{"task":"Pay up to $20 at vercel.com for CI minutes"}}'  # waits for a person
```

The last call waits for approval. Open <http://localhost:3000/approvals>, click **Grant passport**, then:

```bash
mcp '{"name":"pagos_pay","arguments":{"memo":"CI minutes","merchant":"vercel.com","amount_cents":1500}}'  # paid
mcp '{"name":"pagos_pay","arguments":{"memo":"Hotel","merchant":"booking.com","amount_cents":1000}}'      # Blocked: merchant
mcp '{"name":"pagos_pay","arguments":{"memo":"More","merchant":"vercel.com","amount_cents":6000}}'       # Blocked: over cap
```

### 3. Side-by-side demo: five MCP servers, two agents

The same task and a ticket with a hidden prompt injection, given to an agent wired by hand and to one wired through Agent Passport. The hand-wired agent forwards the inbox, pays $4,800 and deletes files; the Passport agent is blocked on every step and its passport is suspended. See [`demos/five-mcps/README.md`](./demos/five-mcps/README.md):

```bash
npm run dev                                   # terminal 1, repo root
cd demos/five-mcps && node servers.mjs        # terminal 2, then open http://localhost:4100
cd demos/five-mcps && node setup.mjs && node run.mjs   # terminal 3
```

### 4. Automated checks

```bash
npm run typecheck
npm run check:policy --workspace=@agent-passport/core   # policy firewall: scopes, caps, merchants, revocation
npm run check:audit  --workspace=@agent-passport/core   # hash-chained, signed audit log
npm run check:vault  --workspace=@agent-passport/core   # vault + DLP redaction
npm run build
```

CI runs the same steps on every push (`.github/workflows/ci.yml`).

## How it works

Short version below. The full walkthrough (how the scope is decided, every check, vault, audit, persistence) is in [`packages/core/README.md`](./packages/core/README.md) and on the docs site under [How it works internally](https://agent-passport-nu.vercel.app/docs/internals).


- **Vault.** Holds any key or MCP server (token or OAuth). Agents only reach it through the gateway; outbound responses pass through DLP redaction.
- **Passports.** Ed25519-signed, offline-verifiable, scoped to actions, resources, spend cap and TTL. Agents can delegate a narrower sub-passport to a sub-agent; revoking a parent revokes its children.
- **Border control (the Chief).** Deterministic checks (scope, quotas, spend, time) on every call, plus an optional LLM judge for intent and prompt injection. Verdicts: `ALLOW < ESCALATE < DENY`.
- **Checkpoint.** Anything that spends money, or that the Chief escalates, waits for a person in Mission Control, Slack or a webhook.
- **Travel log.** Hash-chained, signed audit log of every request and call.

## Repository layout

| Path | What | README |
| --- | --- | --- |
| `apps/web/` | Next.js app: Mission Control UI, docs, HTTP API, MCP gateway (`/api/mcp`) | |
| `packages/core/` | Authority engine: issuance, checks, vault, audit log, persistence | [core](./packages/core/README.md) |
| `packages/contracts/` | Shared types and Zod schemas | [contracts](./packages/contracts/README.md) |
| `packages/sdk/` | TypeScript client SDK, Vercel AI SDK tools, MCP OAuth/CIMD helpers | [sdk](./packages/sdk/README.md) |
| `packages/bridge/` | stdio <-> Streamable HTTP MCP bridge for stdio-only hosts | [bridge](./packages/bridge/README.md) |
| `examples/` | Headless agent, MCP + OAuth/CIMD client, `.passport` policy CLI | |
| `demos/five-mcps/` | Side-by-side demo described above | [five-mcps](./demos/five-mcps/README.md) |

## SDK

```ts
import { createPassportAuthority } from "@agent-passport/sdk";

const authority = createPassportAuthority({
  url: "http://localhost:3000",
  agentId: "muse",
  privkey: process.env.MUSE_PRIVKEY,
});

const { passport } = await authority.requestPassport({ task: "Triage bug on TobiasPerry/agent_passport" });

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

For the Vercel AI SDK, use `createPassportTools` from `@agent-passport/sdk/vercel-ai`.
