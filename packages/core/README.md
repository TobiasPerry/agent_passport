# `@agent-passport/core`

The Authority engine: it issues passports, checks every call, holds the vault, runs the actions and writes the audit log. It has no UI and no HTTP server; `apps/web` wraps it in Next.js routes and the MCP endpoint.

The full explanation, with diagrams, is also on the docs site: [How it works internally](https://agent-passport-nu.vercel.app/docs/internals).

## Module map

| Folder / file | What it does |
| --- | --- |
| `src/store.ts` | The in-memory state (agents, roles, passports, vault, traces, nonces, usage…) and every accessor. Loads from and flushes to storage. |
| `src/storage.ts` | Storage backends (memory, file, Postgres) behind a two-function key/value interface, plus AES-256-GCM encryption and `createAgentPassport()`. |
| `src/catalog.ts` | The 15 built-in actions (`github:create_issue`, `pagos:pay`…), each with a kind (`read` / `publish` / `change` / `spend`) and a Zod schema for its params. Maps MCP tool names to actions. |
| `src/crypto/passport.ts` | Canonical JSON, Ed25519 signing, passport chain verification, request signatures. |
| `src/crypto/attenuation.ts` | `intersectScope()` and `isStrictSubset()`: a child scope can only be narrower than its parent. |
| `src/crypto/audit.ts` | Hash-chained, root-signed audit log (`sealEvent`, `verifyLog`). |
| `src/chief/issuance.ts` | Turns a task sentence into a passport scope. Permission sets, delegation. |
| `src/chief/jev.ts` | The LLM client (Jev, through Vercel AI Gateway). |
| `src/chief/judge.ts` | The semantic judge: questions, thresholds, keyword fallback. |
| `src/chief/runtime.ts` | `verifyAndExecute()`: the whole path of one call. `resolveApprovalDecision()`. |
| `src/policy/enforce.ts` | The deterministic checks. |
| `src/policy/passport-file.ts` | `.passport` policy-as-code manifests: parse, diff, import, export, signed artifacts. |
| `src/auth/` | Who is calling: agent keys, people (`HUMAN_KEYS`), roles, MCP OAuth 2.1 server, CIMD. |
| `src/vault/` | Running actions with the real keys: built-in connectors, upstream MCP servers and HTTP APIs, upstream OAuth, DLP. |
| `src/approvals/` | Waiting for a person, Slack and webhook notifications. |
| `src/persistence/` | Per-field secret encryption (`crypto-box.ts`) and the snapshot adapters (sqlite, file, Postgres). |
| `evals/` | The checks run in CI (see below). |

## 1. Passports

A passport is JSON signed with Ed25519 (see `AgentPassport` in `@agent-passport/contracts`):

- **Who:** `subject_agent_id` and `subject_pubkey`. Only the holder of that key can use it.
- **Why:** `mandate_intent`, the task sentence, and `house_rules`, plain-language rules.
- **What:** `scope`, which covers actions, resources, spend cap, per-transaction cap, approval threshold, call quota, delegation depth, UTC hours, param rules and dry run.
- **When:** `issued_at` and `expires_at` (default 1 hour, capped by the agent's role).

**Signing.** Keys are sorted recursively and `undefined` is dropped (`canonicalJson`). The signature covers everything except `status` and the passport's own `signature`. `status` changes over time (`ACTIVE` → `QUARANTINED` / `REVOKED`), so it is kept out of the signed bytes. A root passport is signed by the Authority's root key (`ROOT_PRIVKEY`).

**Sub-passports.** An agent can delegate a narrower passport to a sub-agent. The child embeds its whole chain in `parent_passport` and is signed by the parent's key. `verifyPassportChain()` walks every hop and checks:

- a depth of at most 16 hops, and no cycles;
- that no hop has expired;
- each signature against the parent's key, or the root key at the top;
- that a child does not outlive its parent;
- that the child keeps every house rule of its parent;
- `isStrictSubset(child, parent)`.

**Attenuation** (`isStrictSubset`). A child scope can only shrink:

- Actions, providers and resources must be subsets. `mcp:*` and `mcp:<server>:*` work as wildcards.
- Spend caps and approval thresholds can only go down.
- `max_calls` and the idle TTL are required if the parent has them.
- Delegation depth goes down by at least one.
- Hours must fit inside the parent's window.
- `dry_run` cannot be turned off.
- Param rules can only be added to.

## 2. How the scope is decided (issuance)

The agent sends one sentence, for example *"pay up to $20 at vercel.com for CI minutes"*. `proposeScope()` in `chief/issuance.ts` turns it into a scope.

1. **Ceiling.** The agent's roles set the most it can ever get. `composeRolePermissions()` takes the union of `grant` roles, intersected with `restrict` roles and narrowed by any per-agent override. Services with no key in the vault are dropped unless mock mode is on. An agent connected with a connection key starts on the `devops_ops` role, plus `mcp:<id>:*` for each enabled upstream MCP server.
2. **Permission sets.** There are 14 fixed sets (`repo-reader`, `issue-reader`, `issue-reporter`, `issue-commenter`…, `buyer`). Each set has a description and a keyword regex. Only sets that overlap the ceiling are considered.
   - **With the LLM:** Jev (`typesafe-ai/jev-1.14.0`, through Vercel AI Gateway with `AI_GATEWAY_API_KEY`) gets one yes/no question per set ("does this task need X?"). A probability of 0.5 or more grants the set. The call has a 4 s timeout and 1 retry.
   - **Fallback:** the keyword regexes. This happens in mock mode, without the key, or when the call fails.
3. **Upstream MCP tools.** These are picked **tool by tool**, so a ceiling wildcard like `mcp:*` never ends up on a passport. Jev is asked about them in batches of 20. Offline, a tool is picked only if the task names its server and a word that tells it apart from that server's other tools.
4. **Resources and money.** Resources are the ones the task names; otherwise every resource in the ceiling for that service. Spend is parsed from `$N` or `N usd`. A merchant must be named in the task (`namesPayee`). With a spend of 0, `pagos:pay` is removed.
5. **Clamp.** `intersectScope(proposal, ceiling)`.
6. **Grant or wait.** A scope that cannot spend money (`max_spend_cents === 0`) is signed and returned at once. A scope that can spend is saved as pending and waits for a person (`decidePassport`), who can approve, deny, or require a quorum (`require_approvals`).

Agents that connect with OAuth/CIMD skip the sentence. Their OAuth scope is clamped to their role after a person consents.

## 3. The checks on every call

An MCP `tools/call` arrives at `apps/web/src/app/api/mcp/route.ts`:

1. **Identify.** The Bearer token is either a connection key (`apk_…`; its SHA-256 maps to an agent) or an OAuth access token (`verifyMcpBearerToken`: hash, expiry, RFC 8707 audience, live chain). For `apk_` keys, the agent's newest active passport is used.
2. **Map.** `github_list_issues` maps to `github:list_issues`. An upstream tool `<server>__<tool>` maps to `mcp:<server>:<tool>`. The result is an `ExecutionRequest`.
3. **Layer 1, deterministic** (`evaluateDeterministicPolicy`, `policy/enforce.ts`, no LLM). In order:
   1. Chain signatures, expiry and attenuation.
   2. Request signature (SDK / `/api/execute` path; the MCP path is authenticated by its Bearer token instead).
   3. Every passport in the chain is still active, including the idle TTL.
   4. **Live** roles on every hop, so a role edited after issuance still applies:
      - the agent is `ACTIVE`;
      - its roles are still assigned and not version-revoked;
      - provider, action, resource, spend, per-transaction cap, hours and param rules are still allowed.
   5. Nonce and timestamp: ±60 s skew, nonces remembered for 5 min.
   6. The action, resource and amount are inside the passport.
   7. Catalog check: the action exists, the provider and resource match, and the params pass the Zod schema.
   8. Quotas across the whole chain: calls, total spend, per-transaction cap, valid hours, param rules. Going over the approval threshold → `ESCALATE`.
   9. **Three strikes:** 3 denials within 60 s **quarantine the passport and everything under it**.
   10. Taint and quorum escalations.
4. **Layer 2, semantic** (`chief/judge.ts`, `chief/runtime.ts`).
   - **Taint.** Content the agent read earlier (the last 5 reads, 4000 characters each) is added as `untrusted_context` to any call that writes or spends.
   - **Questions.** Jev answers up to 7 groups of yes/no questions:
     - does the call serve the task;
     - does it fit the purpose;
     - does it leak secrets;
     - does it plant instructions;
     - does it follow the house rules;
     - is it a backdoor;
     - is it obeying orders found in the outside content.
   - **Verdict.** `THRESHOLDS` turn the probabilities into `ALLOW`, `ESCALATE` or `DENY`.
   - **Without the LLM.** A keyword verdict is used; paying a merchant the task did not name escalates; and outside mock mode, any non-read call escalates.
5. **Combine.** The final verdict is the strictest of the two layers (`ALLOW < ESCALATE < DENY`). A `DENY` with injection detected quarantines the passport. An `ESCALATE` becomes a pending approval.
6. **Execute** (`vault/connectors.ts`).
   - **Quota.** The quota is reserved before the call and refunded if it fails.
   - **DLP.** A scan blocks outbound params that contain secrets.
   - **The call.** It goes to the built-in connector, the simulated `pagos` wallet, or the upstream MCP server / HTTP API, with the real key added server-side.
   - **Redaction.** Replies from upstream MCP servers and HTTP APIs have every vault secret removed (raw, URL-encoded, base64).
   - **Journal.** Non-read actions are journaled so the kill switch can roll them back.
7. **Log.** Every step appends a trace (see 5).

**Mock mode** (`MOCK_MODE=true`) changes three things:
- built-in connectors return `[MOCK] …` instead of calling the API;
- the LLM is skipped;
- missing vault keys do not shrink the ceiling.

## 4. Approvals

An `ESCALATE` or a spending passport request creates a pending entry and fires notifications:
- **Slack:** `chat.postMessage` with `SLACK_TOKEN` + `SLACK_APPROVAL_CHANNEL`, or `SLACK_APPROVAL_WEBHOOK_URL`.
- **Webhook:** `APPROVAL_WEBHOOK_URL`, signed with HMAC-SHA256 in `X-Agent-Passport-Signature`.

A person decides in Mission Control (`POST /api/approvals/:traceId`) or from Slack (signed callback). `resolveApprovalDecision()` then re-runs the deterministic checks, counts the vote toward the quorum, and runs the action.

Waiting works two ways. MCP calls made with a connection key poll the shared state every 400 ms for up to 90 s. SDK clients long-poll `GET /api/approvals/:traceId?wait=…`.

## 5. Audit log (Travel log)

Every event is sealed by `sealEvent()`:
- `prev_hash` is the SHA-256 of the canonical previous event, signature included. The first event uses `"first"`.
- `authority_signature` is an Ed25519 signature by the root key over the event, including `prev_hash`.

`verifyLog()` detects edits, reordering and forged entries. Raw request text is stored separately, and the event keeps only its hash.

## 6. Vault

- **Built-in services:** GitHub, Slack, Linear, Vercel and payments, with keys from env or the Vault screen.
- **Any other service:**
  - an **upstream MCP server**, using a token or OAuth;
  - an **HTTP API**, which becomes one `request` tool locked to its origin and path.

  Their tools are discovered and exposed as `<server>__<tool>`.
- **Upstream calls:** SSRF-checked and DNS-pinned, with redirects refused and limits of 512 KB and 10 s.
- **Upstream OAuth** (`vault/upstream-oauth.ts`):
  - discovery through RFC 9728 / 8414;
  - dynamic client registration;
  - PKCE S256;
  - refresh 60 s before expiry.
- **Secrets never leave the server.** Agents only see tool names. Secrets are encrypted at rest (below).

## 7. Persistence

`store.ts` keeps everything in memory. The web app wraps each request in `withAuthority()` (`apps/web/src/lib/authority.ts`):
- **Before the handler:** it reloads changed collections from storage.
- **After the handler:** it flushes the collections that changed, then a revision marker.

This keeps several serverless instances in step.

- **Storage:** Postgres when `DATABASE_URL` is set (one table, one row per collection), otherwise a local folder, otherwise memory.
- **Encryption:** `encryptedStorage` wraps it with AES-256-GCM. The key comes from scrypt of `VAULT_KEY` (or `ROOT_PRIVKEY`), with the collection name as AAD.
- **Vault secrets:** these are also encrypted per field by `crypto-box.ts` (HKDF of `VAULT_MASTER_KEY`, or `ROOT_PRIVKEY` in production, or a generated local `.master.key`).

## 8. Policy as code (`.passport`)

`policy/passport-file.ts` covers roles, agents and upstream servers in YAML or JSON:
- **Contents:** a manifest never holds secrets. One that contains anything secret-looking is rejected.
- **Diff:** `diff` flags high-risk changes: new spend, destructive actions, wider limits, a new or changed upstream URL.
- **Import:** importing a high-risk diff needs explicit confirmation.
- **Signed artifact:** wraps a passport and the root public key so anyone can verify it offline.

## Checks (`evals/`)

```bash
npm run check:policy --workspace=@agent-passport/core  # limits, memo, split/parallel spend, replay, 3-strike quarantine, quorum, dry run, rollback
npm run check:audit  --workspace=@agent-passport/core  # signed requests and forgery, delegation, human keys/roles, live role changes, MCP parity, log tampering
npm run check:vault  --workspace=@agent-passport/core  # connectors against a fake API, rollback, DLP / key-file escalation
npm run eval:scopes                                    # task sentence → expected actions, merchants, spend
npm run eval:judge                                     # judge accuracy: keywords vs Jev (needs AI_GATEWAY_API_KEY for Jev)
```

## Use it outside the web app

```ts
import { createAgentPassport, postgresStorage } from "@agent-passport/core/storage";
import { Pool } from "pg";

await createAgentPassport({
  storage: postgresStorage(new Pool({ connectionString: process.env.DATABASE_URL })),
  encryptionKey: process.env.VAULT_KEY,
});
```
