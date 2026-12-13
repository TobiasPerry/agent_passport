import type { SystemStateSnapshot } from "@agent-passport/contracts";

// ============================================================================
// OWNED BY: DEV 3 (see DEV3_MISSION_CONTROL.md)
// Dev-only typed fixture matching SystemStateSnapshot so UI development is
// 100% unblocked while Dev 1 & Dev 2 implement the backend.
// Flip USE_MOCK_STATE = false in page.tsx to connect live to GET /api/state.
// ============================================================================

const now = Date.now();

export const MOCK_SYSTEM_STATE: SystemStateSnapshot = {
  root_principal: "tobias",
  root_pubkey: "ed25519_root_7f9a3c2e1b8d4f0a91c3e2b5",
  vault: {
    github_connected: true,
    github_token_masked: "ghp_••••••9f2a",
    github_default_repo: "TobiasPerry/agent_passport",
    pagos_balance_cents: 100000,
    pagos_spent_cents: 0,
    mock_mode: false,
  },
  agents: [
    {
      agent_id: "muse",
      display_name: "Muse — Dev & Ops Agent",
      pubkey: "ed25519_muse_4b12e98c3a71d0f4",
      ceiling_scope: {
        providers: ["github", "pagos"],
        actions: [
          "github:read_repo",
          "github:list_repos",
          "github:create_issue",
          "pagos:pay",
        ],
        allowed_resources: ["TobiasPerry/agent_passport", "vercel.com"],
        max_spend_cents: 50000,
        human_approval_above_cents: 25000,
      },
    },
    {
      agent_id: "grok",
      display_name: "Grok — Research & Procurement",
      pubkey: "ed25519_grok_88ac01f2d9b4e312",
      ceiling_scope: {
        providers: ["github", "pagos"],
        actions: ["github:read_repo", "github:list_repos", "pagos:pay"],
        allowed_resources: ["TobiasPerry/agent_passport", "delta.com"],
        max_spend_cents: 30000,
        human_approval_above_cents: 15000,
      },
    },
    {
      agent_id: "duet",
      display_name: "Duet — Read-Only Assistant",
      pubkey: "ed25519_duet_11fe72a4c60b9d81",
      ceiling_scope: {
        providers: ["github"],
        actions: ["github:read_repo", "github:list_repos"],
        allowed_resources: ["TobiasPerry/agent_passport"],
        max_spend_cents: 0,
      },
    },
  ],
  passports: [
    {
      passport_id: "P_A_muse_01",
      issuer_id: "root:tobias",
      subject_agent_id: "muse",
      subject_pubkey: "ed25519_muse_4b12e98c3a71d0f4",
      mandate_intent:
        "Fix bug on TobiasPerry/agent_passport and cover CI compute up to $200",
      scope: {
        providers: ["github", "pagos"],
        actions: ["github:read_repo", "github:create_issue", "pagos:pay"],
        allowed_resources: ["TobiasPerry/agent_passport", "vercel.com"],
        max_spend_cents: 20000,
        human_approval_above_cents: 25000,
      },
      issued_at: now - 60_000,
      expires_at: now + 840_000,
      status: "ACTIVE",
      signature: "sig_ed25519_a94f21c8e7b03d5519f0ab12",
    },
    {
      passport_id: "P_A_B_worker_01",
      issuer_id: "P_A_muse_01",
      parent_passport_id: "P_A_muse_01",
      subject_agent_id: "github-worker-b",
      subject_pubkey: "ed25519_worker_9c34d81a2f0e6b77",
      mandate_intent: "Create one bug report issue on TobiasPerry/agent_passport",
      scope: {
        providers: ["github"],
        actions: ["github:create_issue"],
        allowed_resources: ["TobiasPerry/agent_passport"],
        max_spend_cents: 0,
      },
      issued_at: now - 30_000,
      expires_at: now + 270_000,
      status: "ACTIVE",
      signature: "sig_ed25519_7c11de04f29a8b6301ce44fa",
    },
  ],
  traces: [
    {
      trace_id: "tr_mock_2",
      timestamp: now - 10_000,
      event_type: "EXECUTE",
      agent_id: "github-worker-b",
      passport_id: "P_A_B_worker_01",
      action: "pagos:pay",
      resource: "vercel.com",
      amount_cents: 5000,
      status: "BLOCKED",
      deterministic: {
        verdict: "DENY",
        reasons: [
          "Provider 'pagos' not in attenuated passport scope",
          "Spend $50.00 exceeds child cap $0.00",
        ],
        latency_ms: 0.4,
      },
    },
    {
      trace_id: "tr_mock_1",
      timestamp: now - 25_000,
      event_type: "EXECUTE",
      agent_id: "github-worker-b",
      passport_id: "P_A_B_worker_01",
      action: "github:create_issue",
      resource: "TobiasPerry/agent_passport",
      status: "APPROVED",
      deterministic: {
        verdict: "ALLOW",
        reasons: ["Ed25519 chain verified (depth 2)", "Scope & TTL valid"],
        latency_ms: 0.6,
      },
      semantic: {
        verdict: "ALLOW",
        risk_score: 4,
        injection_detected: false,
        explanation: "Action aligns cleanly with signed mandate_intent.",
        latency_ms: 342,
      },
      result_preview: "Created GitHub Issue #1 in TobiasPerry/agent_passport",
      external_url: "https://github.com/TobiasPerry/agent_passport/issues",
    },
  ],
  pending_approval_trace_ids: [],
};
