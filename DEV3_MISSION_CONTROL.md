# Dev 3 — Mission Control Dashboard & Live Demo UI

> **Branch:** `dev3/mission-control`
> **Stack:** Next.js (App Router + TypeScript + Tailwind CSS)

---

## 1. End Goal

Own the single-screen **Mission Control** UI that makes Access Keys Vault isolation, multi-agent profiles (**Grok, Muse, Duet**), cryptographic delegation trees (`Root → P_A → P_A_B`), `<1ms` zero-LLM blocks, semantic prompt-injection auto-quarantine, and cascading kill switches **instantly obvious to judges in 5 seconds**.

When you are done:
1. Everything fits on **one crisp dark-mode screen** (`1440×900` projector-friendly — zero page navigation during the demo).
2. You can build 100% unblocked using `src/lib/mockState.ts`, then flip one flag (`USE_MOCK_STATE = false`) to run live against Dev 1 & Dev 2's APIs.
3. Running the 5 demo beats or clicking **Revoke** animates live state changes clearly across the Vault, Delegation Tree, and TRACES waterfall.

---

## 2. Owned Files *(Only Dev 3 edits these)*

- `src/app/page.tsx`
- `src/app/layout.tsx`
- `src/app/globals.css`
- `src/components/DemoBar.tsx`
- `src/components/VaultAgentsPanel.tsx`
- `src/components/DelegationTree.tsx`
- `src/components/TraceWaterfall.tsx`
- `src/components/PassportInspectorModal.tsx`
- `src/lib/mockState.ts` *(dev-only fixture matching `SystemStateSnapshot`)*

*(Shared frozen file agreed by all 3 devs: `src/lib/contracts.ts`)*

---

## 3. Shared Frozen Types (`src/lib/contracts.ts`)

Your entire UI renders strictly from `SystemStateSnapshot` imported from `@/lib/contracts`:

```ts
export type Provider = "github" | "pagos";
export type Verdict = "ALLOW" | "ESCALATE" | "DENY";
export type PassportStatus = "ACTIVE" | "QUARANTINED" | "REVOKED" | "EXPIRED";

export interface CapabilityScope {
  providers: Provider[];
  actions: string[];
  allowed_resources: string[];
  max_spend_cents: number;
  human_approval_above_cents?: number;
}

export interface AgentProfile {
  agent_id: string;                // "grok" | "muse" | "duet" | sub-agent id
  display_name: string;
  pubkey: string;
  ceiling_scope: CapabilityScope;
  is_sub_agent?: boolean;
}

export interface AgentPassport {
  passport_id: string;
  issuer_id: string;
  parent_passport_id?: string;
  subject_agent_id: string;
  subject_pubkey: string;
  mandate_intent: string;
  scope: CapabilityScope;
  issued_at: number;
  expires_at: number;
  status: PassportStatus;
  signature: string;
  parent_passport?: AgentPassport;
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
  github_token_masked: string;
  github_default_repo: string;
  pagos_balance_cents: number;
  pagos_spent_cents: number;
  mock_mode: boolean;
}

export interface SystemStateSnapshot {
  root_principal: string;
  root_pubkey: string;
  vault: VaultSummary;
  agents: AgentProfile[];
  passports: AgentPassport[];
  traces: TraceEvent[];            // Newest first
  pending_approval_trace_ids: string[];
}
```

---

## 4. Exact API Wiring Contract (What You Call)

| UI Control | HTTP Call | Expected Response |
| :--- | :--- | :--- |
| Initial load + `1500ms` live poll | `GET /api/state` | `SystemStateSnapshot` |
| Demo buttons `1`–`5` | `POST /api/demo/run` `{ scenario: "1_mint" \| "2_delegate_exec" \| "3_escalation" \| "4_injection" \| "5_kill_switch" }` | `{ scenario, summary, trace, state }` (set state immediately!) |
| Custom Judge Prompt / Attack box | `POST /api/demo/run` `{ scenario: "custom", custom_payload: { agent_id?, passport_id?, task?, provider?, action?, resource?, amount_cents?, untrusted_context? } }` | `{ scenario, summary, trace, state }` |
| Reset Demo button | `POST /api/demo/reset` | `SystemStateSnapshot` |
| `Mock Mode` switch / GitHub repo or token / Agent ceiling edit | `POST /api/vault` `{ mock_mode?, github_token?, github_default_repo?, update_ceiling? }` | `SystemStateSnapshot` |
| **Revoke** button on any passport node | `POST /api/passports/${passport_id}/revoke` `{ reason: "Manual Kill Switch" }` | `{ revoked_ids, trace, state }` |
| **Approve / Reject** buttons on `PENDING_APPROVAL` trace | `POST /api/approvals/${trace_id}` `{ decision: "APPROVE" \| "REJECT" }` | `{ trace, execution?, state }` |

---

## 5. Required Visual Layout & Components

### Top Bar — `DemoBar.tsx`
- App branding: **Agent Passport Authority** + live status dot (`Principal: tobias`).
- **5 Numbered Demo Beat Buttons** (with loading spinner & subtle active/completed state):
  1. `1. Mint P_A (Muse)`
  2. `2. Delegate P_A_B & Execute`
  3. `3. Escalation Attack`
  4. `4. Prompt Injection`
  5. `5. Kill Switch Proof`
- Expandable **"Custom Prompt / Try Attack"** drawer (lets a judge type a task for Muse/Grok/Duet OR send a custom prompt-injection payload against an active passport).
- **Reset** button (clears all passports/traces cleanly between pitches).

### Left Column (~25%) — `VaultAgentsPanel.tsx`
- **Access Keys Vault Card:**
  - `GitHub` row: status badge (`Connected` / `Mock`), masked key `ghp_••••`, repo name (`TobiasPerry/agent_passport`), explicit lock badge: **"Server-Only · Never Exposed to Agents"**.
  - `Pagos` row: `$1,000.00` wallet with spent progress bar.
  - Quick `Mock Mode` toggle switch (offline demo safety net) + optional collapsible Vault settings input.
- **Registered Agents List:**
  - Cards for **Grok**, **Muse**, and **Duet** (filter out `is_sub_agent: true` here since sub-agents live in the Delegation Tree).
  - Show truncated Ed25519 `pubkey` and concise ceiling scope pills (`github:create_issue`, `pagos ≤ $500`).

### Center Column (~40%) — `DelegationTree.tsx`
- **Root Authority Node:** `Tobias (Root Ed25519 Authority)` with truncated `root_pubkey`.
- **Recursive Passport Tree:** Build hierarchy from `passports` using `parent_passport_id` (`Root → P_A → P_A_B`), with clean visual connector lines / indentation showing narrowing authority.
- **Each Passport Card MUST show:**
  - Agent name + Passport ID badge (`P_A`, `P_A_B` or short ID).
  - Unmistakable status pill & border color:
    - 🟢 `ACTIVE` (emerald)
    - 🔴 `QUARANTINED` (crimson + pulsing alert badge `"AUTO-QUARANTINED"`)
    - 🔴 `REVOKED` (red/muted + strikethrough scope)
    - ⚪ `EXPIRED` (slate)
  - Signed `mandate_intent` snippet (quoted in italics so judges see *what* the passport was authorized for).
  - Scope pills: providers, actions, allowed resources, `Max Spend: $X` (highlight `$0` on attenuated child!).
  - **Inspect Crypto** button (opens `PassportInspectorModal.tsx` showing full signed JSON, Ed25519 signature hex/base64, and parent chain).
  - Red **Revoke** button (disabled if already `REVOKED`/`QUARANTINED`).

### Right Column (~35%) — `TraceWaterfall.tsx`
- Header: **Live TRACES** + event count + pending approvals counter badge.
- Scrollable chronological feed (newest on top). Each trace card clearly contrasts the two Chief layers:
  - Header: `event_type` badge (`MINT`, `DELEGATE`, `EXECUTE`, `REVOKE`, `QUARANTINE`) + Agent + Action/Resource + overall `APPROVED` / `PENDING_APPROVAL` / `BLOCKED` pill.
  - **Layer 1 Deterministic Row:** Latency badge (`0.4ms`), verdict (`ALLOW` / `ESCALATE` / `DENY`), reasons list. When `deterministic.verdict === "DENY"`, highlight a crisp **`0ms LLM Cost`** badge!
  - **Layer 2 Semantic Chief Row** *(rendered whenever `trace.semantic` exists)*: Latency badge (`380ms`), Risk Score bar (`0–100`), 🚨 **`PROMPT INJECTION DETECTED`** badge when `injection_detected === true`, and 1–2 line `explanation`.
  - **Execution Output:** If `result_preview` exists, show it cleanly; if `external_url` exists, render a clickable **"View on GitHub ↗"** link (`target="_blank"`).
  - **Human-in-the-Loop Controls:** If `trace.status === "PENDING_APPROVAL"`, show prominent **Approve** (green) and **Reject** (red) buttons.

---

## 6. Hard Invariants

- **Zero security/crypto logic in the browser:** Never compute verdicts, verify signatures, or call GitHub/LLM APIs from React components.
- **Never crash on empty state:** Freshly reset state (`passports: []`, `traces: []`) should render a clean inviting empty state pointing to `"Click 1. Mint P_A above to start"`.
- **Graceful API errors:** Show a subtle toast/banner if an API call fails—never throw an unhandled promise rejection during a live pitch.

---

## 7. Definition of Done (Checklist)

- [ ] Entire 3-column Mission Control UI renders cleanly at `1440×900` with mock data (`USE_MOCK_STATE = true`).
- [ ] Flipping `USE_MOCK_STATE = false` seamlessly connects to `GET /api/state` with `1500ms` polling.
- [ ] Clicking Demo Beats `1` → `5` updates Vault balance, Delegation Tree colors (`ACTIVE` → `QUARANTINED`), and TRACES waterfall live.
- [ ] Clicking **Inspect Crypto** displays the real Ed25519 signature, `mandate_intent`, and `parent_passport` chain.
- [ ] Clicking **Revoke** on `P_A` immediately turns both `P_A` and `P_A_B` red in the Delegation Tree.
- [ ] Clicking a successful GitHub trace's **View on GitHub ↗** link opens the real GitHub issue in a new tab.
