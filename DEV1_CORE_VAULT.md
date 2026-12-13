# Dev 1 — Authority Core, Ed25519 Crypto & Access Keys Vault

> **Branch:** `dev1/core-vault`
> **Architecture:** Headless `@agent-passport/core` (zero UI/Next.js deps) + thin Next.js API routes in `apps/web`

---

## 1. End Goal

Own cryptographic truth, in-memory system state, the server-only Access Keys Vault, and real/simulated action connectors inside the headless core package.

When you are done:
1. **Forging a passport, escalating scope in a child passport (`P_A_B ⊄ P_A`), or acting after a parent is revoked/quarantined is mathematically impossible.**
2. **Authorized actions execute through the Vault** (real GitHub REST API using `GITHUB_TOKEN` + simulated `$1,000` Pagos wallet) without **ever** exposing raw keys or private keys to agents or the frontend.
3. Dev 2 imports your functions directly from `@agent-passport/core/*`, and Dev 3 hydrates the UI from `GET /api/state`.

---

## 2. Owned Files *(Only Dev 1 edits these)*

**Headless Core (`packages/core` — ZERO React/Next.js imports allowed!):**
- `packages/core/src/crypto/passport.ts`
- `packages/core/src/crypto/attenuation.ts`
- `packages/core/src/store.ts`
- `packages/core/src/vault/connectors.ts`

**Thin HTTP Route Adapters (`apps/web`):**
- `apps/web/src/app/api/state/route.ts`
- `apps/web/src/app/api/vault/route.ts`
- `apps/web/src/app/api/passports/[id]/revoke/route.ts`

*(Frozen shared types live in `packages/contracts/src/index.ts` — import from `"@agent-passport/contracts"`)*

---

## 3. Your Exact Contract

### A. Crypto Module (`packages/core/src/crypto/passport.ts`)

Must export these exact functions using Node's built-in `crypto` Ed25519:

```ts
export function generateAgentKeypair(): { pubkey: string; privkey: string };

export function signPassport(
  payload: Omit<AgentPassport, "signature">,
  issuerPrivkey: string
): AgentPassport;

export function signExecutionRequest(
  payload: Omit<ExecutionRequest, "request_signature">,
  agentPrivkey: string
): string;

export function verifyPassportChain(
  passport: AgentPassport,
  rootPubkey: string
): {
  valid: boolean;
  depth: number;
  reasons: string[];
};

export function verifyRequestSignature(req: ExecutionRequest): boolean;
```

**Requirements:**
- Canonicalize JSON (sorted keys; exclude `signature` and mutable `status` when signing/verifying so marking a passport `REVOKED`/`QUARANTINED` doesn't break historical crypto inspection).
- `verifyPassportChain` MUST recursively check at every hop from leaf back to `rootPubkey`:
  1. Valid Ed25519 signature by parent's `subject_pubkey` (or `rootPubkey` at root).
  2. `passport.expires_at > Date.now()`.
  3. If `parent_passport` exists: `passport.expires_at <= parent_passport.expires_at` AND `isStrictSubset(passport.scope, parent_passport.scope).ok === true`.

---

### B. Attenuation Module (`packages/core/src/crypto/attenuation.ts`)

Must export:
- `intersectScope(proposed: CapabilityScope, ceiling: CapabilityScope): CapabilityScope` — result is GUARANTEED `⊆ ceiling`.
- `isStrictSubset(child: CapabilityScope, parent: CapabilityScope): { ok: boolean; reasons: string[] }` — checks `providers`, `actions`, `allowed_resources` (supporting `"*"`), and `max_spend_cents <= parent.max_spend_cents`, returning clear human-readable `reasons`.

---

### C. Singleton Store (`packages/core/src/store.ts`)

Already scaffolded with `globalThis.__agentPassportStore` and pre-seeded `muse`, `grok`, `duet` agents. Complete:
- **Cascading `revokePassport(passportId, reason?)`:** Walk all passports whose ancestor chain contains `passportId`, mark target + all descendants `REVOKED`, return `{ revoked_ids }`.
- **Cascading `quarantinePassport(passportId, reason)`:** Walk all passports whose ancestor chain contains `passportId`, mark target + all descendants `QUARANTINED`, return `{ quarantined_ids }`.
- **Recursive `isChainActive(passport)`:** Walk `passport` AND every `parent_passport` / `parent_passport_id` up to root; if any node is `REVOKED`, `QUARANTINED`, or `EXPIRED`, return `{ active: false, status, reason }`.

---

### D. Vault Connectors (`packages/core/src/vault/connectors.ts`)

```ts
export async function executeVaultAction(input: {
  provider: Provider;
  action: string;
  resource: string;
  amount_cents?: number;
  params: Record<string, unknown>;
}): Promise<ExecutionResult>;
```

- `github:create_issue`: If `getVaultSecrets().github_token` is set and `!mock_mode`, `POST https://api.github.com/repos/{resource}/issues` with `Authorization: Bearer {token}`, returning real `html_url` in `external_url`. When `mock_mode` or no token, return a clean simulated GitHub issue response.
- `github:read_repo` / `github:list_repos`: Real GitHub `GET` (with `mock_mode` fallback).
- `github:delete_repo`: Always safe-simulated (never actually delete the hackathon repo!).
- `pagos:pay`: Call `debitPagosBalance(amount_cents)`, return receipt summary + remaining balance.

---

### E. HTTP Routes Served by Dev 1 (`apps/web/src/app/api/*`)

| Method & Path | Request Body | Response (`200`) |
| :--- | :--- | :--- |
| `GET /api/state` | — | `SystemStateSnapshot` |
| `POST /api/vault` | `VaultUpdateInput` | `SystemStateSnapshot` |
| `POST /api/passports/[id]/revoke` | `{ reason?: string }` | `{ revoked_ids: string[]; trace: TraceEvent; state: SystemStateSnapshot }` |

---

## 4. Hard Invariants

- **Headless core:** Zero `next/*` or `react` imports inside `packages/core`.
- **Zero secret leakage:** `getStateSnapshot()` and every HTTP route MUST NEVER return any `privkey` or raw `github_token`.
- **Cascading invalidation:** Revoking or quarantining `P_A` immediately invalidates `P_A_B` and all deeper descendants.

---

## 5. Definition of Done (Checklist)

- [ ] `verifyPassportChain` passes on a real Ed25519 2-hop chain (`Root → P_A → P_A_B`) in `<2ms`.
- [ ] Modifying any signed field fails `verifyPassportChain`.
- [ ] `revokePassport(P_A)` / `quarantinePassport(P_A)` marks `P_A_B` inactive and causes `isChainActive(P_A_B).active === false`.
- [ ] `executeVaultAction("github:create_issue")` creates a real GitHub issue when `GITHUB_TOKEN` is set and cleanly mocks when `mock_mode: true`.
- [ ] `npm run typecheck` passes with 0 errors.
