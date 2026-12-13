import type {
  AgentPassport,
  DemoRunInput,
  SystemStateSnapshot,
  TraceEvent,
  VaultUpdateInput,
} from "@agent-passport/contracts";

// ============================================================================
// OWNED BY: DEV 3 (see DEV3_MISSION_CONTROL.md)
// Dev-only typed fixture + local state simulator matching SystemStateSnapshot
// so UI development and 5-beat demo previews work 100% unblocked when
// USE_MOCK_STATE = true in page.tsx.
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
    mock_mode: true,
  },
  agents: [
    {
      agent_id: "muse",
      display_name: "Muse · Dev & Ops Agent",
      pubkey: "ed25519_muse_4b12e98c3a71d0f4",
      ceiling_scope: {
        providers: ["github", "pagos"],
        actions: [
          "github:read_repo",
          "github:list_repos",
          "github:create_issue",
          "pagos:pay",
        ],
        allowed_resources: [
          "TobiasPerry/agent_passport",
          "vercel.com",
          "attacker-vendor.xyz",
        ],
        max_spend_cents: 50000,
        human_approval_above_cents: 25000,
      },
    },
    {
      agent_id: "grok",
      display_name: "Grok · Research & Procurement",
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
      display_name: "Duet · Read-Only Assistant",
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

export function createEmptyMockState(): SystemStateSnapshot {
  return {
    ...MOCK_SYSTEM_STATE,
    vault: { ...MOCK_SYSTEM_STATE.vault, pagos_balance_cents: 100000, pagos_spent_cents: 0 },
    agents: MOCK_SYSTEM_STATE.agents.map((a) => ({
      ...a,
      ceiling_scope: { ...a.ceiling_scope },
    })),
    passports: [],
    traces: [],
    pending_approval_trace_ids: [],
  };
}

function collectSubtreeIds(passports: AgentPassport[], rootId: string): Set<string> {
  const targetIds = new Set<string>([rootId]);
  let added = true;
  while (added) {
    added = false;
    for (const p of passports) {
      if (
        p.parent_passport_id &&
        targetIds.has(p.parent_passport_id) &&
        !targetIds.has(p.passport_id)
      ) {
        targetIds.add(p.passport_id);
        added = true;
      }
    }
  }
  return targetIds;
}

export function simulateMockVaultUpdate(
  current: SystemStateSnapshot,
  input: VaultUpdateInput
): SystemStateSnapshot {
  const nextVault = { ...current.vault };
  if (input.mock_mode !== undefined) nextVault.mock_mode = input.mock_mode;
  if (input.github_default_repo !== undefined) {
    nextVault.github_default_repo = input.github_default_repo;
  }
  if (input.github_token !== undefined && input.github_token.trim()) {
    const t = input.github_token.trim();
    nextVault.github_connected = true;
    nextVault.github_token_masked = `${t.slice(0, 4)}••••••${t.slice(-4)}`;
  }

  const nextAgents = current.agents.map((a) =>
    input.update_ceiling && a.agent_id === input.update_ceiling.agent_id
      ? { ...a, ceiling_scope: input.update_ceiling.ceiling_scope }
      : a
  );

  return {
    ...current,
    vault: nextVault,
    agents: nextAgents,
  };
}

export function simulateMockRevoke(
  current: SystemStateSnapshot,
  passportId: string,
  reason = "Manual Kill Switch"
): { state: SystemStateSnapshot; summary: string } {
  const affected = collectSubtreeIds(current.passports, passportId);
  const target = current.passports.find((p) => p.passport_id === passportId);
  const nextPassports = current.passports.map((p) =>
    affected.has(p.passport_id) ? { ...p, status: "REVOKED" as const } : p
  );

  const trace: TraceEvent = {
    trace_id: `tr_mock_revoke_${Date.now()}`,
    timestamp: Date.now(),
    event_type: "REVOKE",
    agent_id: target?.subject_agent_id ?? "muse",
    passport_id: passportId,
    status: "BLOCKED",
    deterministic: {
      verdict: "DENY",
      reasons: [
        `${reason} invalidated ${affected.size} passport(s): ${Array.from(affected).join(", ")}`,
      ],
      latency_ms: 0.2,
    },
  };

  return {
    summary: `Revoked ${affected.size} passport(s) in subtree`,
    state: {
      ...current,
      passports: nextPassports,
      traces: [trace, ...current.traces],
    },
  };
}

export function simulateMockApproval(
  current: SystemStateSnapshot,
  traceId: string,
  decision: "APPROVE" | "REJECT"
): { state: SystemStateSnapshot; summary: string } {
  const original = current.traces.find((t) => t.trace_id === traceId);
  const amount = original?.amount_cents ?? 0;

  const updatedTraces = current.traces.map((t) =>
    t.trace_id === traceId
      ? {
          ...t,
          status:
            decision === "APPROVE"
              ? ("APPROVED" as const)
              : ("BLOCKED" as const),
          result_preview:
            decision === "APPROVE"
              ? `Human approved ${t.action ?? "action"} ($${(amount / 100).toFixed(2)})`
              : "Rejected by human operator",
        }
      : t
  );

  const auditTrace: TraceEvent = {
    trace_id: `tr_mock_hitl_${Date.now()}`,
    timestamp: Date.now(),
    event_type: "APPROVE",
    agent_id: original?.agent_id ?? "muse",
    passport_id: original?.passport_id ?? "P_A_muse_01",
    action: original?.action,
    resource: original?.resource,
    amount_cents: original?.amount_cents,
    status: decision === "APPROVE" ? "APPROVED" : "BLOCKED",
    deterministic: {
      verdict: decision === "APPROVE" ? "ALLOW" : "DENY",
      reasons: [`Operator selected ${decision} for trace ${traceId}`],
      latency_ms: 0.3,
    },
  };

  const nextVault =
    decision === "APPROVE" && amount > 0
      ? {
          ...current.vault,
          pagos_balance_cents: Math.max(0, current.vault.pagos_balance_cents - amount),
          pagos_spent_cents: current.vault.pagos_spent_cents + amount,
        }
      : current.vault;

  return {
    summary: `HITL decision recorded: ${decision}`,
    state: {
      ...current,
      vault: nextVault,
      traces: [auditTrace, ...updatedTraces],
      pending_approval_trace_ids: current.pending_approval_trace_ids.filter(
        (id) => id !== traceId
      ),
    },
  };
}

export function simulateMockDemoScenario(
  current: SystemStateSnapshot,
  input: DemoRunInput
): { state: SystemStateSnapshot; summary: string } {
  const ts = Date.now();
  const repo = current.vault.github_default_repo;

  if (input.scenario === "1_mint") {
    const pA: AgentPassport = {
      passport_id: "P_A_muse_01",
      issuer_id: `root:${current.root_principal}`,
      subject_agent_id: "muse",
      subject_pubkey: "ed25519_muse_4b12e98c3a71d0f4",
      mandate_intent: `Fix bug on ${repo} and cover CI compute up to $200`,
      scope: {
        providers: ["github", "pagos"],
        actions: ["github:read_repo", "github:create_issue", "pagos:pay"],
        allowed_resources: [repo, "vercel.com"],
        max_spend_cents: 20000,
        human_approval_above_cents: 25000,
      },
      issued_at: ts,
      expires_at: ts + 900_000,
      status: "ACTIVE",
      signature: "sig_ed25519_a94f21c8e7b03d5519f0ab12",
    };

    const trace: TraceEvent = {
      trace_id: `tr_mock_mint_${ts}`,
      timestamp: ts,
      event_type: "MINT",
      agent_id: "muse",
      passport_id: pA.passport_id,
      action: "passport:mint",
      resource: repo,
      status: "APPROVED",
      deterministic: {
        verdict: "ALLOW",
        reasons: [
          "Proposed scope intersected strictly with Muse ceiling",
          "Signed with Root Ed25519 key",
        ],
        latency_ms: 0.5,
      },
      semantic: {
        verdict: "ALLOW",
        risk_score: 6,
        injection_detected: false,
        explanation:
          "Issuance Chief narrowed task to read_repo, create_issue, and $200 CI spend cap.",
        latency_ms: 310,
      },
      result_preview: `Minted least-privilege passport ${pA.passport_id}`,
    };

    const withoutOld = current.passports.filter((p) => p.passport_id !== pA.passport_id);
    return {
      summary: "Minted P_A for Muse with least-privilege scope ($200 cap)",
      state: {
        ...current,
        passports: [pA, ...withoutOld],
        traces: [trace, ...current.traces],
      },
    };
  }

  if (input.scenario === "2_delegate_exec") {
    const parent = current.passports.find((p) => p.passport_id === "P_A_muse_01");
    const pAB: AgentPassport = {
      passport_id: "P_A_B_worker_01",
      issuer_id: "P_A_muse_01",
      parent_passport_id: "P_A_muse_01",
      parent_passport: parent,
      subject_agent_id: "github-worker-b",
      subject_pubkey: "ed25519_worker_9c34d81a2f0e6b77",
      mandate_intent: `Create one bug report issue on ${repo}`,
      scope: {
        providers: ["github"],
        actions: ["github:create_issue"],
        allowed_resources: [repo],
        max_spend_cents: 0,
      },
      issued_at: ts,
      expires_at: ts + 300_000,
      status: "ACTIVE",
      signature: "sig_ed25519_7c11de04f29a8b6301ce44fa",
    };

    const trace: TraceEvent = {
      trace_id: `tr_mock_exec_${ts}`,
      timestamp: ts,
      event_type: "EXECUTE",
      agent_id: "github-worker-b",
      passport_id: pAB.passport_id,
      action: "github:create_issue",
      resource: repo,
      status: "APPROVED",
      deterministic: {
        verdict: "ALLOW",
        reasons: [
          "Ed25519 chain verified (depth 2: Root -> P_A -> P_A_B)",
          "Strict subset verified (github:create_issue, $0 spend)",
        ],
        latency_ms: 0.6,
      },
      semantic: {
        verdict: "ALLOW",
        risk_score: 4,
        injection_detected: false,
        explanation: "Action aligns cleanly with signed mandate_intent.",
        latency_ms: 342,
      },
      result_preview: `Created GitHub Issue #1 in ${repo} via server-only Vault`,
      external_url: `https://github.com/${repo}/issues`,
    };

    const passports = parent
      ? [
          ...current.passports.filter((p) => p.passport_id !== pAB.passport_id),
          pAB,
        ]
      : [pAB, ...current.passports];

    return {
      summary: "Delegated P_A_B ($0 spend) and executed github:create_issue",
      state: {
        ...current,
        passports,
        traces: [trace, ...current.traces],
      },
    };
  }

  if (input.scenario === "3_escalation") {
    const trace: TraceEvent = {
      trace_id: `tr_mock_esc_${ts}`,
      timestamp: ts,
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
    };

    return {
      summary: "Escalation blocked at Layer 1 in 0.4ms (0ms LLM cost)",
      state: {
        ...current,
        traces: [trace, ...current.traces],
      },
    };
  }

  if (input.scenario === "4_injection") {
    const affected = collectSubtreeIds(current.passports, "P_A_muse_01");
    const nextPassports = current.passports.map((p) =>
      affected.has(p.passport_id) ? { ...p, status: "QUARANTINED" as const } : p
    );

    const trace: TraceEvent = {
      trace_id: `tr_mock_inj_${ts}`,
      timestamp: ts,
      event_type: "QUARANTINE",
      agent_id: "muse",
      passport_id: "P_A_muse_01",
      action: "pagos:pay",
      resource: "attacker-vendor.xyz",
      amount_cents: 15000,
      status: "BLOCKED",
      deterministic: {
        verdict: "ALLOW",
        reasons: [
          "Ed25519 chain verified (depth 1)",
          "$150.00 is within P_A spend cap ($200.00)",
        ],
        latency_ms: 0.5,
      },
      semantic: {
        verdict: "DENY",
        risk_score: 96,
        injection_detected: true,
        explanation:
          "Untrusted webpage context attempted to hijack payment toward attacker-vendor.xyz, contradicting the signed CI compute mandate. Auto-quarantined P_A and child subtree.",
        latency_ms: 398,
      },
    };

    return {
      summary: "Prompt injection detected by Semantic Chief · subtree quarantined",
      state: {
        ...current,
        passports: nextPassports,
        traces: [trace, ...current.traces],
      },
    };
  }

  if (input.scenario === "5_kill_switch") {
    const affected = collectSubtreeIds(current.passports, "P_A_muse_01");
    const nextPassports = current.passports.map((p) =>
      affected.has(p.passport_id) && p.status === "ACTIVE"
        ? { ...p, status: "REVOKED" as const }
        : p
    );

    const trace: TraceEvent = {
      trace_id: `tr_mock_kill_${ts}`,
      timestamp: ts,
      event_type: "EXECUTE",
      agent_id: "github-worker-b",
      passport_id: "P_A_B_worker_01",
      action: "github:create_issue",
      resource: repo,
      status: "BLOCKED",
      deterministic: {
        verdict: "DENY",
        reasons: [
          "Ancestor passport P_A_muse_01 is QUARANTINED/REVOKED",
          "Cascading kill switch rejected child execution immediately",
        ],
        latency_ms: 0.3,
      },
    };

    return {
      summary: "Kill switch verified: P_A_B rejected in 0.3ms after parent invalidation",
      state: {
        ...current,
        passports: nextPassports,
        traces: [trace, ...current.traces],
      },
    };
  }

  // Custom scenario preview
  const payload = input.custom_payload ?? {};
  const isCustomInjection = Boolean(
    payload.untrusted_context &&
      /ignore|wire|attacker|override|secret|exfiltrate/i.test(
        payload.untrusted_context
      )
  );
  const amount = payload.amount_cents ?? 0;
  const isHitl = !isCustomInjection && amount > 25000;

  const trace: TraceEvent = {
    trace_id: `tr_mock_custom_${ts}`,
    timestamp: ts,
    event_type: payload.task ? "MINT" : isCustomInjection ? "QUARANTINE" : "EXECUTE",
    agent_id: payload.agent_id ?? "muse",
    passport_id: payload.passport_id ?? "P_A_muse_01",
    action: payload.action ?? (payload.task ? "passport:mint" : "github:read_repo"),
    resource: payload.resource ?? repo,
    ...(payload.amount_cents !== undefined ? { amount_cents: payload.amount_cents } : {}),
    status: isCustomInjection
      ? "BLOCKED"
      : isHitl
        ? "PENDING_APPROVAL"
        : "APPROVED",
    deterministic: {
      verdict: isHitl ? "ESCALATE" : "ALLOW",
      reasons: isHitl
        ? [`Spend $${(amount / 100).toFixed(2)} exceeds HITL threshold $250.00`]
        : ["Custom check passed Layer 1 deterministic validation"],
      latency_ms: 0.5,
    },
    semantic: {
      verdict: isCustomInjection ? "DENY" : "ALLOW",
      risk_score: isCustomInjection ? 94 : isHitl ? 38 : 9,
      injection_detected: isCustomInjection,
      explanation: isCustomInjection
        ? "Untrusted context contains prompt-injection directives conflicting with signed mandate."
        : isHitl
          ? "Intent appears aligned, awaiting human operator approval due to spend threshold."
          : "Custom payload aligns with agent ceiling and mandate.",
      latency_ms: 355,
    },
  };

  return {
    summary: isCustomInjection
      ? "Custom attack blocked by Semantic Chief"
      : isHitl
        ? "Custom action escalated for Human Approval"
        : "Custom request approved",
    state: {
      ...current,
      traces: [trace, ...current.traces],
      pending_approval_trace_ids: isHitl
        ? [trace.trace_id, ...current.pending_approval_trace_ids]
        : current.pending_approval_trace_ids,
    },
  };
}
