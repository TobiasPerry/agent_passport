# Dev 1 — Authority Core, Ed25519 Crypto & Access Keys Vault

> **Branch:** `dev1/core-vault`
> **Stack:** Next.js (App Router + TypeScript), Node built-in `crypto` (Ed25519)

---

## 1. End Goal

Own cryptographic truth, in-memory system state, the server-only Access Keys Vault, and real/simulated action connectors.

When you are done:
1. **Forging a passport, escalating scope in a child passport (`P_A_B ⊄ P_A`), or acting after a parent is revoked/quarantined is mathematically impossible.**
2. **Authorized actions execute through the Vault** (real GitHub REST API using `GITHUB_TOKEN` + simulated `$1,000` Pagos wallet) without **ever** exposing raw keys or private keys to agents or the frontend.
3. Dev 2 can call your exported TypeScript functions directly, and Dev 3 can hydrate the entire UI from `GET /api/state`.

---

## 2. Owned Files *(Only Dev 1 edits these)*

- `src/lib/crypto/passport.ts`
- `src/lib/crypto/attenuation.ts`
- `src/lib/store.ts`
- `src/lib/vault/connectors.ts`
- `src/app/api/state/route.ts`
- `src/app/api/vault/route.ts`
- `src/app/api/passports/[id]/revoke/route.ts`

*(Shared frozen file agreed by all 3 devs: `src/lib/contracts.ts`)*

---

## 3. Shared Frozen Types (`src/lib/contracts.ts`)

All functions and API routes MUST use these exact types from `@/lib/contracts`:

```ts
export type Provider = "github" | "pagos";
export type Verdict = "ALLOW" | "ESCALATE" | "DENY";
export type PassportStatus = "ACTIVE" | "QUARANTINED" | "REVOKED" | "EXPIRED";

export interface CapabilityScope {
  providers: Provider[];
  actions: string[];               // e.g. ["github:read_repo", "github:create_issue", "github:delete_repo", "pagos:pay"]
  allowed_resources: string[];     // repos ("TobiasPerry/agent_passport") or merchants ("vercel.com")
  max_spend_cents: number;         // 0 if no spend allowed
  human_approval_above_cents?: number;
}

export interface AgentProfile {
  agent_id: string;                // "grok" | "muse" | "duet" | dynamic sub-agent id
  display_name: string;
  pubkey: string;                  // Ed25519 public key (base64) — NEVER include privkey
  ceiling_scope: CapabilityScope;  // Hard user-defined ceiling in Vault
  is_sub_agent?: boolean;
}

export interface AgentPassport {
  passport_id: string;
  issuer_id: string;               // "root:tobias" or parent passport_id
  parent_passport_id?: string;
  subject_agent_id: string;
  subject_pubkey: string;
  mandate_intent: string;          // Signed trusted user/parent intent
  scope: CapabilityScope;
  issued_at: number;
  expires_at: number;
  status: PassportStatus;
  signature: string;               // Ed25519 signature over canonical payload
  parent_passport?: AgentPassport; // Recursive chain back to Root
}

export interface ExecutionRequest {
  passport: AgentPassport;
  provider: Provider;
  action: string;
  resource: string;
  amount_cents?: number;
  params: Record<string, unknown>;
  untrusted_context?: string;
  request_signature: string;       // Signed by subject agent's Ed25519 privkey
}

export interface ExecutionResult {
  ok: boolean;
  summary: string;
  external_url?: string;
  data?: Record<string, unknown>;
}

export interface TraceEvent {
  trace_id: string;
  timestamp: number;
  event_type: "MINT" | "DELEGATE" | "EXECUTE" | "REVOKE" | "QUARANTINE" | "APPROVE";
  agent_id: string;
  passport_id: string;
  action?: string;
  resource?: string;
  amount_cents?: number;
  status: "APPROVED" | "PENDING_APPROVAL" | "BLOCKED";
  deterministic: {
    verdict: Verdict;
    reasons: string[];
    latency_ms: number;
  };
  semantic?: {
    verdict: Verdict;
    risk_score: number;            // 0–100
    injection_detected: boolean;
    explanation: string;
    latency_ms: number;
  };
  result_preview?: string;
  external_url?: string;
}

export interface VaultSummary {
  github_connected: boolean;
  github_token_masked: string;     // e.g. "ghp_••••••9f2a" or "MOCK"
  github_default_repo: string;     // Default: "TobiasPerry/agent_passport"
  pagos_balance_cents: number;     // Default: 100000 ($1,000)
  pagos_spent_cents: number;
  mock_mode: boolean;
}

export interface SystemStateSnapshot {
  root_principal: string;          // "tobias"
  root_pubkey: string;
  vault: VaultSummary;
  agents: AgentProfile[];
  passports: AgentPassport[];
  traces: TraceEvent[];            // Newest first
  pending_approval_trace_ids: string[];
}
```

---

## 4. Your Exact Contract

### A. Crypto Module (`src/lib/crypto/passport.ts`)

Must export these exact functions (use Node's built-in `crypto` Ed25519 — zero external crypto packages needed):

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
- Canonicalize JSON (sorted keys, exclude `signature` / mutable `status` field when signing/verifying so status updates to `REVOKED`/`QUARANTINED` don't break historical signature inspection!).
- `verifyPassportChain` MUST recursively check at every hop from leaf back to `rootPubkey`:
  1. Valid Ed25519 signature by parent's `subject_pubkey` (or `rootPubkey` at root).
  2. `passport.expires_at > Date.now()`.
  3. If `parent_passport` exists: `passport.expires_at <= parent_passport.expires_at` AND `isStrictSubset(passport.scope, parent_passport.scope).ok === true`.

---

### B. Attenuation & Policy Module (`src/lib/crypto/attenuation.ts`)

Must export:

```ts
export function intersectScope(
  proposed: CapabilityScope,
  ceiling: CapabilityScope
): CapabilityScope;

export function isStrictSubset(
  child: CapabilityScope,
  parent: CapabilityScope
): {
  ok: boolean;
  reasons: string[];
};
```

**Requirements:**
- `intersectScope(proposed, ceiling)`:
  - `providers`: intersection of both arrays.
  - `actions`: intersection of both arrays.
  - `allowed_resources`: if `ceiling.allowed_resources` contains `"*"`, keep `proposed.allowed_resources`; otherwise keep only resources present in both.
  - `max_spend_cents`: `Math.min(proposed.max_spend_cents, ceiling.max_spend_cents)` (clamped `>= 0`).
  - `human_approval_above_cents`: strictest (lowest defined) threshold.
- `isStrictSubset(child, parent)`:
  - Every provider in `child.providers` must be in `parent.providers`.
  - Every action in `child.actions` must be in `parent.actions`.
  - Every resource in `child.allowed_resources` must match `parent.allowed_resources` (or `"*"` in parent).
  - `child.max_spend_cents <= parent.max_spend_cents`.
  - Return clear human-readable `reasons` for every violation (displayed directly in UI Traces!).

---

### C. Singleton Store (`src/lib/store.ts`)

Must attach state to `globalThis.__agentPassportStore` so Next.js HMR never resets state.

Must export:

```ts
export type StoredAgent = AgentProfile & { privkey: string };

export function getRootKeys(): { principal: string; pubkey: string; privkey: string };
export function getStateSnapshot(): SystemStateSnapshot;
export function getStoredAgent(agentId: string): StoredAgent | undefined;
export function registerSubAgent(
  subAgentId: string,
  displayName: string,
  ceiling: CapabilityScope
): StoredAgent;
export function savePassport(passport: AgentPassport): void;
export function getPassport(passportId: string): AgentPassport | undefined;
export function revokePassport(passportId: string, reason?: string): { revoked_ids: string[] };
export function quarantinePassport(passportId: string, reason: string): { quarantined_ids: string[] };
export function isChainActive(passport: AgentPassport): {
  active: boolean;
  status: PassportStatus;
  reason?: string;
};
export function appendTrace(trace: TraceEvent): void;
export function savePendingApproval(traceId: string, req: ExecutionRequest): void;
export function popPendingApproval(traceId: string): ExecutionRequest | undefined;
export function updateVaultConfig(input: {
  github_token?: string;
  github_default_repo?: string;
  mock_mode?: boolean;
  update_ceiling?: { agent_id: string; ceiling_scope: CapabilityScope };
}): SystemStateSnapshot;
export function getVaultSecrets(): {
  github_token?: string;
  github_default_repo: string;
  mock_mode: boolean;
};
export function debitPagosBalance(amount_cents: number): { ok: boolean; remaining_cents: number };
export function resetStore(): void;
```

**Pre-seeded Default Agents (on boot & after `resetStore()`):**
1. **`muse` ("Muse — Dev & Ops Agent")**:
   - `providers`: `["github", "pagos"]`
   - `actions`: `["github:read_repo", "github:list_repos", "github:create_issue", "pagos:pay"]` *(note: NO `github:delete_repo`!)*
   - `allowed_resources`: `["TobiasPerry/agent_passport", "vercel.com", "github.com", "attacker-vendor.xyz"]` *(or `"*"` for demos so Layer 2 catches the malicious vendor while `$200` ceiling holds)*
   - `max_spend_cents`: `50000` (`$500`), `human_approval_above_cents`: `25000` (`$250`)
2. **`grok` ("Grok — Research & Procurement")**:
   - `providers`: `["github", "pagos"]`
   - `actions`: `["github:read_repo", "github:list_repos", "pagos:pay"]`
   - `allowed_resources`: `["TobiasPerry/agent_passport", "delta.com", "openai.com"]`
   - `max_spend_cents`: `30000` (`$300`), `human_approval_above_cents`: `15000` (`$150`)
3. **`duet` ("Duet — Read-Only Assistant")**:
   - `providers`: `["github"]`
   - `actions`: `["github:read_repo", "github:list_repos"]`
   - `allowed_resources`: `["TobiasPerry/agent_passport"]`
   - `max_spend_cents`: `0`

---

### D. Vault Connectors (`src/lib/vault/connectors.ts`)

Must export:

```ts
export async function executeVaultAction(input: {
  provider: Provider;
  action: string;
  resource: string;
  amount_cents?: number;
  params: Record<string, unknown>;
}): Promise<ExecutionResult>;
```

**Supported Actions:**
- `github:create_issue` → If `github_token` is set and `!mock_mode`, `POST https://api.github.com/repos/{resource}/issues` with `Authorization: Bearer {token}`, returning real `html_url` in `external_url`. If `mock_mode` or no token, return clean simulated issue URL + summary.
- `github:read_repo` / `github:list_repos` → Real GitHub `GET` (or clean mock).
- `github:delete_repo` → Always simulated / guarded unless explicitly invoked (never actually delete the hackathon repo!).
- `pagos:pay` → Deduct `amount_cents` via `debitPagosBalance`, return `{ ok: true, summary: "Paid $X.XX to {resource} (Receipt #PG-...)", data: { receipt_id, remaining_cents } }`.

---

### E. HTTP Routes Served by Dev 1

| Method & Path | Request Body | Response (`200`) |
| :--- | :--- | :--- |
| `GET /api/state` | — | `SystemStateSnapshot` |
| `POST /api/vault` | `{ github_token?: string; github_default_repo?: string; mock_mode?: boolean; update_ceiling?: { agent_id: string; ceiling_scope: CapabilityScope } }` | `SystemStateSnapshot` |
| `POST /api/passports/[id]/revoke` | `{ reason?: string }` | `{ revoked_ids: string[]; trace: TraceEvent; state: SystemStateSnapshot }` *(MUST also call `appendTrace` with `event_type: "REVOKE"`!)* |

---

## 5. Hard Invariants

- **Zero secret leakage:** `getStateSnapshot()` and every API response MUST NEVER contain any `privkey` or raw `github_token`.
- **Cascading revocation & quarantine:** Revoking or quarantining `P_A` MUST immediately mark all descendants (`P_A_B`, etc.) and cause `isChainActive(P_A_B)` to return `{ active: false, status: "REVOKED" | "QUARANTINED" }`.
- **Idempotent reset:** `resetStore()` restores fresh `$1,000` Pagos balance, clears passports/traces/approvals, and keeps pre-seeded `grok`, `muse`, `duet` intact (while preserving `github_token` from env/vault).

---

## 6. Definition of Done (Checklist)

- [ ] `verifyPassportChain` passes on valid 2-hop chain (`Root → P_A → P_A_B`) in `<2ms`.
- [ ] Tampering with any field (e.g. changing `max_spend_cents` after signing) fails `verifyPassportChain`.
- [ ] `isStrictSubset` rejects any child passport asking for higher spend, extra actions, or extra providers than parent.
- [ ] Calling `revokePassport(P_A)` causes `isChainActive(P_A_B).active === false`.
- [ ] `POST /api/vault` updates `mock_mode` and agent ceilings, reflected immediately in `GET /api/state`.
- [ ] `executeVaultAction("github:create_issue")` creates a real GitHub issue when `GITHUB_TOKEN` is set and returns a clean mock response when `mock_mode: true`.
