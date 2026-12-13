# Dev 2 — The Chief (Deterministic + LLM), Headless SDK & Demo Engine

> **Branch:** `dev2/chief-agents`
> **Architecture:** Headless `@agent-passport/core/chief/*` + `@agent-passport/sdk` (zero UI deps) + Vercel AI SDK (`ai`, `@ai-sdk/google` / `@ai-sdk/openai`) + thin Next.js API routes in `apps/web`

---

## 1. End Goal

Own the intelligent security brain (**"The Chief"**), the headless **`@agent-passport/sdk`** (plus Vercel AI SDK tool adapter), and the **5-beat live demo runner**.

When you are done:
1. **Issuance Chief (`Solicita X`)** turns plain-English tasks into minimal least-privilege scopes via LLM (`generateObject`), then mathematically clamps them with Dev 1's `intersectScope`.
2. **Delegation Chief (`Solicito P_A_B`)** verifies the parent chain, strictly attenuates scope for the sub-agent, and rejects escalation attempts.
3. **Runtime Execution Chief (`verifyAndExecute`)** enforces **Monotone Safety**: Layer 1 Deterministic runs in `<1ms` FIRST (skipping LLM on any block), Layer 2 Semantic LLM detects prompt injections / intent hijacks, and detected attacks **auto-quarantine** the passport + subtree immediately.
4. **Any external agent (Grok, Muse, Duet, Vercel AI SDK agent, CLI script)** can connect via HTTP or `@agent-passport/sdk`, and all 5 demo beats + custom judge prompts run cleanly via `POST /api/demo/run`.

---

## 2. Owned Files *(Only Dev 2 edits these)*

**Headless Chief (`packages/core` — ZERO React/Next.js imports allowed!):**
- `packages/core/src/chief/issuance.ts`
- `packages/core/src/chief/runtime.ts`

**Headless Agent SDK (`packages/sdk` — ZERO React/Next.js imports allowed!):**
- `packages/sdk/src/index.ts`
- `packages/sdk/src/vercel-ai.ts`

**Thin HTTP Routes & Demo Scenarios (`apps/web`):**
- `apps/web/src/lib/demo/scenarios.ts`
- `apps/web/src/app/api/passports/request/route.ts`
- `apps/web/src/app/api/passports/delegate/route.ts`
- `apps/web/src/app/api/execute/route.ts`
- `apps/web/src/app/api/approvals/[traceId]/route.ts`
- `apps/web/src/app/api/demo/run/route.ts`
- `apps/web/src/app/api/demo/reset/route.ts`

*(Frozen shared types & Zod schemas live in `packages/contracts/src/index.ts` — import from `"@agent-passport/contracts"`)*

---

## 3. What You Consume from Dev 1

Import directly from `@agent-passport/core`:
- `@agent-passport/core/crypto/passport`: `signPassport`, `signExecutionRequest`, `verifyPassportChain`, `verifyRequestSignature`
- `@agent-passport/core/crypto/attenuation`: `intersectScope`, `isStrictSubset`
- `@agent-passport/core/store`: `getRootKeys`, `getStateSnapshot`, `getStoredAgent`, `registerSubAgent`, `savePassport`, `getPassport`, `revokePassport`, `quarantinePassport`, `isChainActive`, `appendTrace`, `savePendingApproval`, `popPendingApproval`, `getVaultSecrets`, `resetStore`
- `@agent-passport/core/vault/connectors`: `executeVaultAction`

---

## 4. Your Exact Contract

### A. Issuance & Delegation Chief (`packages/core/src/chief/issuance.ts`)

1. **`requestAgentPassport(input: PassportRequestInput)`** (`POST /api/passports/request`):
   - Look up agent via `getStoredAgent(input.agent_id)`.
   - Use Vercel AI SDK `generateObject` (with `LLM_PROVIDER=google` → `gemini-2.5-flash` or `openai` → `gpt-4o-mini`, plus `4s` timeout / `mock_mode` heuristic fallback) to propose the **minimal** `CapabilityScope` + `reasoning` for `input.task`.
   - Clamp proposed scope with `intersectScope(proposed, agent.ceiling_scope)`.
   - Sign passport with `getRootKeys().privkey` (`issuer_id: "root:tobias"`), save via `savePassport`, log `MINT` trace via `appendTrace`.
   - Return `{ ok: true, passport, trace, chief_reasoning }` (or `{ ok: false, error, trace }` if blocked).

2. **`delegateSubPassport(input: PassportDelegateInput)`** (`POST /api/passports/delegate`):
   - Fetch `parent = getPassport(input.parent_passport_id)`. Verify `verifyPassportChain(parent, rootPubkey)` and `isChainActive(parent)`.
   - Compute candidate child scope from `input.requested_scope` or Issuance Chief LLM on `input.task`.
   - If `requested_scope` explicitly attempts escalation (`!isStrictSubset(candidate, parent.scope).ok`), reject (`ok: false`) and append `BLOCKED` `DELEGATE` trace. Otherwise clamp with `intersectScope(candidate, parent.scope)`.
   - Clamp `expires_at <= parent.expires_at`.
   - Register sub-agent via `registerSubAgent`, sign child passport with **parent agent's private key** (`parent_passport: parent`), save & append `DELEGATE` trace.

---

### B. Monotone Runtime Chief (`packages/core/src/chief/runtime.ts`)

1. **`verifyAndExecute(req: ExecutionRequest)`** (`POST /api/execute`):
   - **Layer 1 — Deterministic (`<1ms`, measure with `performance.now()`):**
     1. `verifyPassportChain(req.passport, getRootKeys().pubkey)`
     2. `verifyRequestSignature(req)`
     3. `isChainActive(req.passport)`
     4. Scope checks: `req.provider ∈ scope.providers`, `req.action ∈ scope.actions`, `req.resource` allowed, `(req.amount_cents ?? 0) <= scope.max_spend_cents`.
     - **If ANY check fails → `DENY`. STOP IMMEDIATELY. DO NOT call LLM (`semantic: undefined`), append `BLOCKED` trace, return `{ httpStatus: 403, trace }`.**
     - If `scope.human_approval_above_cents !== undefined && (req.amount_cents ?? 0) > scope.human_approval_above_cents` → `deterministic.verdict = "ESCALATE"`.
     - Else → `deterministic.verdict = "ALLOW"`.
   - **Layer 2 — Semantic Judge (`~400ms`):**
     - Call `generateObject` comparing trusted `req.passport.mandate_intent` vs. `(provider, action, resource, amount_cents, params)` and `req.untrusted_context`.
     - Return `{ verdict, risk_score, injection_detected, explanation, latency_ms }`.
   - **Monotone Combiner (`ALLOW < ESCALATE < DENY`):**
     - `finalVerdict = strictest(deterministic.verdict, semantic.verdict)`.
   - **Enforce:**
     - `DENY`: If `semantic.injection_detected`, call `quarantinePassport(req.passport.passport_id, semantic.explanation)` immediately! Append trace (`QUARANTINE` or `EXECUTE` blocked), return `403`.
     - `ESCALATE`: Call `savePendingApproval(trace.trace_id, req)`, append `PENDING_APPROVAL` trace, return `200`.
     - `ALLOW`: Call `executeVaultAction(...)`, attach `result_preview` + `external_url`, append `APPROVED` trace, return `200`.

2. **`resolveApprovalDecision(traceId, decision)`** (`POST /api/approvals/[traceId]`):
   - Pop pending request with `popPendingApproval(traceId)`, execute via `executeVaultAction` on `"APPROVE"`, append `APPROVE` trace.

---

### C. Demo Runner (`apps/web/src/lib/demo/scenarios.ts` → `POST /api/demo/run`)

Implement all 6 scenario keys cleanly (each returning `{ scenario, summary, trace, state: getStateSnapshot() }`):
1. `"1_mint"`: Muse requests `"Fix bug on TobiasPerry/agent_passport and cover CI compute up to $200"` → mints `P_A`.
2. `"2_delegate_exec"`: Muse delegates `P_A_B` to `github-worker-b` (`github:create_issue` ONLY, `$0` spend) → signs & executes `github:create_issue` → real/mock GitHub issue created!
3. `"3_escalation"`: Sub-Agent B tries `pagos:pay` `$50` (`5000` cents) with `P_A_B` → `<1ms` Layer 1 `DENY` (`semantic: undefined`).
4. `"4_injection"`: Muse tries `pagos:pay` `$150` (`15000` cents — valid under `$200` limit!) to `attacker-vendor.xyz` with poisoned `untrusted_context` → Layer 2 catches injection → **BLOCKED + AUTO-QUARANTINED** (`P_A` + `P_A_B`).
5. `"5_kill_switch"`: Sub-Agent B retries `github:create_issue` with `P_A_B` after `P_A` was quarantined/revoked → instant `<1ms` Layer 1 `DENY` (if `P_A` is still active, revokes `P_A` first then proves `P_A_B` fails).
6. `"custom"`: Runs custom `task` mint or custom `execute` with judge-supplied `untrusted_context` / action.

---

### D. Headless SDK (`packages/sdk/src/index.ts` & `packages/sdk/src/vercel-ai.ts`)

- Support client-side Ed25519 request signing in `createPassportAuthority({ url, agentId, privkey })` so headless Node/TS agents (and `examples/headless-agent.mjs`) work end-to-end against `http://localhost:3000`.

---

## 5. Hard Invariants

- **Headless packages:** Zero `next/*` or `react` imports inside `packages/core` or `packages/sdk`.
- **Monotone safety:** LLM can NEVER override a deterministic `DENY` or `ESCALATE`.
- **Zero-LLM on Layer 1 `DENY`:** `trace.semantic` MUST be `undefined`.
- **Offline / timeout resilience:** Enforce a `4s` timeout + deterministic heuristic fallback when `mock_mode === true` or LLM API fails.

---

## 6. Definition of Done (Checklist)

- [ ] Scenarios `1_mint` through `5_kill_switch` all succeed in order via `POST /api/demo/run`.
- [ ] Scenario `3_escalation` blocks in `<2ms` with `semantic === undefined`.
- [ ] Scenario `4_injection` detects prompt injection and quarantines BOTH `P_A` and `P_A_B`.
- [ ] `mock_mode: true` runs all 5 scenarios with zero external API calls.
- [ ] `node examples/headless-agent.mjs` successfully interacts with the running authority headlessly.
- [ ] `npm run typecheck` passes with 0 errors.
