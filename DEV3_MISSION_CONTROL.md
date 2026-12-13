# Dev 3 — Mission Control Dashboard & Live Demo UI

> **Branch:** `dev3/mission-control`
> **Stack:** Next.js App Router + React 19 + Tailwind CSS v4 + `lucide-react` (`apps/web`)

---

## 1. End Goal

Own the single-screen **Mission Control** demo UI that sits on top of the headless Passport Authority API. Make Access Keys Vault isolation, multi-agent profiles (**Grok, Muse, Duet**), cryptographic delegation trees (`Root → P_A → P_A_B`), `<1ms` zero-LLM blocks, semantic prompt-injection quarantine, and cascading kill switches **instantly legible to judges in 5 seconds**.

When you are done:
1. Everything fits cleanly on **one dark-mode screen** (`1440×900` projector-friendly — zero page navigation during the pitch).
2. You can build 100% unblocked using `apps/web/src/lib/mockState.ts` (`USE_MOCK_STATE = true`), then flip `USE_MOCK_STATE = false` to run live against `/api/state`.
3. Clicking the 5 demo beats, submitting a custom judge attack, or clicking **Revoke** animates live state changes clearly across the Vault, Delegation Tree, and TRACES waterfall.

---

## 2. Owned Files *(Only Dev 3 edits these)*

- `apps/web/src/app/page.tsx`
- `apps/web/src/app/layout.tsx`
- `apps/web/src/app/globals.css`
- `apps/web/src/components/DemoBar.tsx`
- `apps/web/src/components/VaultAgentsPanel.tsx`
- `apps/web/src/components/DelegationTree.tsx`
- `apps/web/src/components/TraceWaterfall.tsx`
- `apps/web/src/components/PassportInspectorModal.tsx`
- `apps/web/src/lib/mockState.ts`

*(Frozen shared types live in `packages/contracts/src/index.ts` — import from `"@agent-passport/contracts"`)*

---

## 3. Exact API Wiring Contract (What You Call)

| UI Control | HTTP Call | Expected Response |
| :--- | :--- | :--- |
| Initial load + `1500ms` live poll | `GET /api/state` | `SystemStateSnapshot` |
| Demo buttons `1`–`5` | `POST /api/demo/run` `{ scenario: "1_mint" \| "2_delegate_exec" \| "3_escalation" \| "4_injection" \| "5_kill_switch" }` | `{ scenario, summary, trace, state }` (apply `state` immediately!) |
| Custom Judge Prompt / Attack box | `POST /api/demo/run` `{ scenario: "custom", custom_payload: { agent_id?, passport_id?, task?, provider?, action?, resource?, amount_cents?, untrusted_context? } }` | `{ scenario, summary, trace, state }` |
| Reset Demo button | `POST /api/demo/reset` | `SystemStateSnapshot` |
| `Mock Mode` switch / GitHub repo or token / Agent ceiling edit | `POST /api/vault` `{ mock_mode?, github_token?, github_default_repo?, update_ceiling? }` | `SystemStateSnapshot` |
| **Revoke** button on any passport node | `POST /api/passports/${passport_id}/revoke` `{ reason: "Manual Kill Switch" }` | `{ revoked_ids, trace, state }` |
| **Approve / Reject** buttons on `PENDING_APPROVAL` trace | `POST /api/approvals/${trace_id}` `{ decision: "APPROVE" \| "REJECT" }` | `{ trace, execution?, state }` |

---

## 4. Required Single-Screen Components

### Top Bar — `DemoBar.tsx`
- App title: **Agent Passport Authority** + principal badge (`tobias`) + subtle `"Headless Core + Live Control Plane"` pill.
- **5 Numbered Demo Beat Buttons** (with loading spinner + active highlight):
  1. `1. Mint P_A (Muse)`
  2. `2. Delegate P_A_B & Execute`
  3. `3. Escalation Attack`
  4. `4. Prompt Injection`
  5. `5. Kill Switch Proof`
- Expandable **"Custom Prompt / Try Attack"** bar (lets judges type their own task or prompt-injection context live).
- **Reset** button.

### Left Column (~25%) — `VaultAgentsPanel.tsx`
- **Access Keys Vault Card:**
  - `GitHub`: status badge (`Connected` / `Mock`), masked key (`ghp_••••`), repo (`TobiasPerry/agent_passport`), explicit lock badge: **"Server-Only · Never Exposed to Agents"**.
  - `Pagos`: `$1,000.00` wallet balance + spent progress bar.
  - `Mock Mode` toggle switch + collapsible Vault key/repo config form.
- **Registered Agents List:**
  - Cards for **Grok**, **Muse**, and **Duet** (hide `is_sub_agent: true` here since sub-agents live in the Delegation Tree).
  - Show truncated Ed25519 `pubkey` and concise ceiling scope pills (`github:create_issue`, `pagos ≤ $500`).

### Center Column (~40%) — `DelegationTree.tsx`
- **Root Authority Node:** `Tobias (Root Ed25519 Authority)` with truncated `root_pubkey`.
- **Recursive Passport Tree:** Build hierarchy from `state.passports` via `parent_passport_id` (`Root → P_A → P_A_B`) with clean connector lines showing narrowing scope.
- **Each Passport Card MUST display:**
  - Agent name + Passport ID badge.
  - Unmistakable status badge & border color:
    - 🟢 `ACTIVE` (emerald)
    - 🔴 `QUARANTINED` (crimson + pulsing `"AUTO-QUARANTINED"` alert badge)
    - 🔴 `REVOKED` (red/muted + strikethrough scope)
    - ⚪ `EXPIRED` (slate)
  - Quoted signed `mandate_intent`.
  - Scope pills: providers, actions, allowed resources, `Max Spend: $X` (emphasize `$0` on attenuated child!).
  - **Inspect Crypto** button (opens `PassportInspectorModal.tsx` showing full signed JSON, Ed25519 signature, and parent chain).
  - Red **Revoke** button (disabled if already `REVOKED`/`QUARANTINED`).

### Right Column (~35%) — `TraceWaterfall.tsx`
- Header: **Live TRACES** + event count + pending approvals badge.
- Scrollable chronological feed (newest first). Each trace card splits the two Chief layers clearly:
  - Header: `event_type` badge (`MINT`, `DELEGATE`, `EXECUTE`, `REVOKE`, `QUARANTINE`) + Agent + Action/Resource + overall `APPROVED` / `PENDING_APPROVAL` / `BLOCKED` pill.
  - **Layer 1 Deterministic Row:** Latency (`0.4ms`), verdict, reasons. When `deterministic.verdict === "DENY"`, highlight a crisp **`0ms LLM Cost`** badge!
  - **Layer 2 Semantic Chief Row** *(whenever `trace.semantic` exists)*: Latency (`380ms`), Risk Score bar (`0–100`), 🚨 **`PROMPT INJECTION DETECTED`** badge when `injection_detected === true`, and explanation.
  - **Execution Output:** Show `result_preview` + clickable **"View on GitHub ↗"** link (`target="_blank"`) when `external_url` is present.
  - **HITL Controls:** Prominent **Approve** / **Reject** buttons when `trace.status === "PENDING_APPROVAL"`.

---

## 5. Hard Invariants

- **Zero security/crypto logic in the browser:** Never compute verdicts, verify crypto, or import `@agent-passport/core` in React client components—import ONLY types from `@agent-passport/contracts`.
- **Never crash on empty state:** Fresh reset (`passports: []`, `traces: []`) renders a clean empty state pointing to `"Click 1. Mint P_A above to start"`.
- **Graceful API error handling:** Display a non-intrusive toast/banner on fetch failure.

---

## 6. Definition of Done (Checklist)

- [ ] Entire 3-column Mission Control UI fits cleanly at `1440×900` with `USE_MOCK_STATE = true`.
- [ ] Flipping `USE_MOCK_STATE = false` seamlessly hydrates from `GET /api/state` with `1500ms` polling.
- [ ] Clicking Demo Beats `1` → `5` updates Vault, Delegation Tree (`ACTIVE` → `QUARANTINED`), and TRACES live.
- [ ] Clicking **Inspect Crypto** shows the real Ed25519 signature, `mandate_intent`, and `parent_passport` chain.
- [ ] Clicking **Revoke** on `P_A` turns both `P_A` and `P_A_B` red immediately.
- [ ] `npm run typecheck` passes with 0 errors.
