import { z } from "zod";

// ============================================================================
// FROZEN SHARED CONTRACTS — @agent-passport/contracts
// Single source of truth across packages/core, packages/sdk, and apps/web.
// Zero UI / Next.js dependencies — works headless in any JS/TS runtime.
// ============================================================================

export const ProviderSchema = z.string().min(1); // a service in packages/core/src/catalog.ts
export type Provider = z.infer<typeof ProviderSchema>;

export const VerdictSchema = z.enum(["ALLOW", "ESCALATE", "DENY"]);
export type Verdict = z.infer<typeof VerdictSchema>;

export const PassportStatusSchema = z.enum([
  "ACTIVE",
  "QUARANTINED",
  "REVOKED",
  "EXPIRED",
]);
export type PassportStatus = z.infer<typeof PassportStatusSchema>;

export const ParamRuleSchema = z.object({
  action: z.string().min(1), // e.g. "github:create_issue" or "*"
  required_labels: z.array(z.string()).optional(),
  allowed_branch_prefixes: z.array(z.string()).optional(),
  allowed_recipient_domains: z.array(z.string()).optional(),
  blocked_patterns: z.array(z.string()).optional(),
});
export type ParamRule = z.infer<typeof ParamRuleSchema>;

export const ValidHoursUtcSchema = z.object({
  start: z.number().int().min(0).max(23),
  end: z.number().int().min(0).max(24),
});
export type ValidHoursUtc = z.infer<typeof ValidHoursUtcSchema>;

export const CapabilityScopeSchema = z.object({
  providers: z.array(ProviderSchema),
  actions: z.array(z.string()), // e.g. ["github:read_repo", "github:create_issue", "github:delete_repo", "pagos:pay"]
  allowed_resources: z.array(z.string()), // repos ("TobiasPerry/agent_passport") or merchants ("vercel.com") or "*"
  max_spend_cents: z.number().int().min(0),
  human_approval_above_cents: z.number().int().min(0).optional(),
  max_spend_per_tx_cents: z.number().int().min(0).optional(),
  max_calls: z.number().int().min(0).optional(),
  max_delegation_depth: z.number().int().min(0).optional(),
  valid_hours_utc: ValidHoursUtcSchema.optional(),
  idle_ttl_seconds: z.number().int().positive().optional(),
  dry_run: z.boolean().optional(),
  require_approvals: z.number().int().min(1).max(10).optional(),
  param_rules: z.array(ParamRuleSchema).optional(),
});
export type CapabilityScope = z.infer<typeof CapabilityScopeSchema>;

export const AgentProfileSchema = z.object({
  agent_id: z.string(), // "grok" | "muse" | "duet" | dynamic sub-agent id
  display_name: z.string(),
  pubkey: z.string(), // Ed25519 public key (base64) — NEVER include privkey
  ceiling_scope: CapabilityScopeSchema,
  is_sub_agent: z.boolean().optional(),
});
export type AgentProfile = z.infer<typeof AgentProfileSchema>;

export interface AgentPassport {
  passport_id: string;
  issuer_id: string; // "root:tobias" or parent passport_id
  parent_passport_id?: string;
  subject_agent_id: string;
  subject_pubkey: string;
  mandate_intent: string; // Signed trusted user/parent intent
  scope: CapabilityScope;
  issued_at: number;
  expires_at: number;
  status: PassportStatus;
  signature: string; // Ed25519 signature over canonical payload
  parent_passport?: AgentPassport; // Recursive chain back to Root
}

export const AgentPassportSchema: z.ZodType<AgentPassport> = z.lazy(() =>
  z.object({
    passport_id: z.string(),
    issuer_id: z.string(),
    parent_passport_id: z.string().optional(),
    subject_agent_id: z.string(),
    subject_pubkey: z.string(),
    mandate_intent: z.string(),
    scope: CapabilityScopeSchema,
    issued_at: z.number(),
    expires_at: z.number(),
    status: PassportStatusSchema,
    signature: z.string(),
    parent_passport: AgentPassportSchema.optional(),
  })
);

export const ExecutionRequestSchema = z.object({
  passport: AgentPassportSchema,
  provider: ProviderSchema,
  action: z.string(),
  resource: z.string(),
  amount_cents: z.number().int().min(0).optional(),
  params: z.record(z.unknown()).default({}),
  untrusted_context: z.string().optional(),
  nonce: z.string().min(1).optional(),
  request_timestamp: z.number().int().optional(),
  input_tainted: z.boolean().optional(),
  request_signature: z.string(), // Signed by subject agent's Ed25519 privkey
});
export type ExecutionRequest = z.infer<typeof ExecutionRequestSchema>;

export const PassportUsageSchema = z.object({
  calls: z.number().int().min(0),
  spent_cents: z.number().int().min(0),
  last_used_at: z.number().int().optional(),
});
export type PassportUsage = z.infer<typeof PassportUsageSchema>;

export const ActionJournalEntrySchema = z.object({
  entry_id: z.string(),
  timestamp: z.number(),
  passport_id: z.string(),
  agent_id: z.string(),
  provider: ProviderSchema,
  action: z.string(),
  resource: z.string(),
  amount_cents: z.number().int().min(0).optional(),
  external_id: z.string().optional(),
  external_url: z.string().optional(),
  mode: z.enum(["live", "mock", "dry_run", "safe_simulated"]).optional(),
  rolled_back: z.boolean(),
});
export type ActionJournalEntry = z.infer<typeof ActionJournalEntrySchema>;

export const RollbackResultSchema = z.object({
  entry_id: z.string(),
  action: z.string(),
  ok: z.boolean(),
  summary: z.string(),
});
export type RollbackResult = z.infer<typeof RollbackResultSchema>;

export const ExecutionResultSchema = z.object({
  ok: z.boolean(),
  summary: z.string(),
  external_url: z.string().optional(),
  data: z.record(z.unknown()).optional(),
});
export type ExecutionResult = z.infer<typeof ExecutionResultSchema>;

export const TraceEventTypeSchema = z.enum([
  "MINT",
  "DELEGATE",
  "EXECUTE",
  "REVOKE",
  "QUARANTINE",
  "APPROVE",
]);
export type TraceEventType = z.infer<typeof TraceEventTypeSchema>;

export const TraceEventSchema = z.object({
  trace_id: z.string(),
  timestamp: z.number(),
  event_type: TraceEventTypeSchema,
  agent_id: z.string(),
  passport_id: z.string(),
  action: z.string().optional(),
  resource: z.string().optional(),
  amount_cents: z.number().int().min(0).optional(),
  status: z.enum(["APPROVED", "PENDING_APPROVAL", "BLOCKED"]),
  deterministic: z.object({
    verdict: VerdictSchema,
    reasons: z.array(z.string()),
    latency_ms: z.number(),
  }),
  semantic: z
    .object({
      verdict: VerdictSchema,
      risk_score: z.number().min(0).max(100),
      injection_detected: z.boolean(),
      explanation: z.string(),
      latency_ms: z.number(),
    })
    .optional(),
  result_preview: z.string().optional(),
  external_url: z.string().optional(),
});
export type TraceEvent = z.infer<typeof TraceEventSchema>;

export const VaultSummarySchema = z.object({
  github_connected: z.boolean(),
  github_token_masked: z.string(),
  github_default_repo: z.string(),
  pagos_balance_cents: z.number().int(),
  pagos_spent_cents: z.number().int(),
  mock_mode: z.boolean(),
});
export type VaultSummary = z.infer<typeof VaultSummarySchema>;

export const SystemStateSnapshotSchema = z.object({
  root_principal: z.string(),
  root_pubkey: z.string(),
  vault: VaultSummarySchema,
  agents: z.array(AgentProfileSchema),
  passports: z.array(AgentPassportSchema),
  traces: z.array(TraceEventSchema), // Newest first
  pending_approval_trace_ids: z.array(z.string()),
});
export type SystemStateSnapshot = z.infer<typeof SystemStateSnapshotSchema>;

// ============================================================================
// HTTP API REQUEST / RESPONSE SCHEMAS
// ============================================================================

export const PassportRequestInputSchema = z.object({
  agent_id: z.string().min(1),
  task: z.string().min(1),
  ttl_seconds: z.number().int().positive().max(86400).optional(),
});
export type PassportRequestInput = z.infer<typeof PassportRequestInputSchema>;

export const PassportDelegateInputSchema = z.object({
  parent_passport_id: z.string().min(1),
  sub_agent_id: z.string().min(1),
  sub_agent_name: z.string().optional(),
  task: z.string().min(1),
  requested_scope: CapabilityScopeSchema.partial().optional(),
  ttl_seconds: z.number().int().positive().max(86400).optional(),
});
export type PassportDelegateInput = z.infer<typeof PassportDelegateInputSchema>;

export const VaultUpdateInputSchema = z.object({
  github_token: z.string().optional(),
  github_default_repo: z.string().optional(),
  mock_mode: z.boolean().optional(),
  update_ceiling: z
    .object({
      agent_id: z.string(),
      ceiling_scope: CapabilityScopeSchema,
    })
    .optional(),
});
export type VaultUpdateInput = z.infer<typeof VaultUpdateInputSchema>;

export const RevokeInputSchema = z.object({
  reason: z.string().optional(),
  rollback: z.boolean().optional(),
});
export type RevokeInput = z.infer<typeof RevokeInputSchema>;

export const ApprovalDecisionInputSchema = z.object({
  decision: z.enum(["APPROVE", "REJECT"]),
  approver_id: z.string().min(1).max(100).optional(), // who is voting, for passports with require_approvals
});
export type ApprovalDecisionInput = z.infer<typeof ApprovalDecisionInputSchema>;

export const DemoScenarioSchema = z.enum([
  "1_mint",
  "2_delegate_exec",
  "3_escalation",
  "4_injection",
  "5_kill_switch",
  "custom",
]);
export type DemoScenario = z.infer<typeof DemoScenarioSchema>;

export const DemoRunInputSchema = z.object({
  scenario: DemoScenarioSchema,
  custom_payload: z
    .object({
      agent_id: z.string().optional(),
      passport_id: z.string().optional(),
      task: z.string().optional(),
      provider: ProviderSchema.optional(),
      action: z.string().optional(),
      resource: z.string().optional(),
      amount_cents: z.number().int().min(0).optional(),
      untrusted_context: z.string().optional(),
    })
    .optional(),
});
export type DemoRunInput = z.infer<typeof DemoRunInputSchema>;
