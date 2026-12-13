import { z } from "zod";

// ============================================================================
// FROZEN SHARED CONTRACTS — @agent-passport/contracts
// Single source of truth across packages/core, packages/sdk, and apps/web.
// Zero UI / Next.js dependencies — works headless in any JS/TS runtime.
// ============================================================================

export const ProviderSchema = z.string().min(1); // a service in packages/core/src/catalog.ts (or "mcp")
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

export const AutonomyLevelSchema = z.enum([
  "L1_OBSERVE",
  "L2_ASSISTED",
  "L3_AUTONOMOUS",
  "L4_ORCHESTRATOR",
]);
export type AutonomyLevel = z.infer<typeof AutonomyLevelSchema>;

export const PrincipalTypeSchema = z.enum(["human", "agent", "sub_agent"]);
export type PrincipalType = z.infer<typeof PrincipalTypeSchema>;

export const AuthorityCapabilitySchema = z.enum([
  "*",
  "passport:mint",
  "passport:delegate",
  "passport:execute",
  "passport:revoke:self",
  "passport:revoke:any",
  "approval:decide",
  "role:read",
  "role:manage",
  "agent:read",
  "agent:manage",
  "vault:read",
  "vault:manage",
  "trace:read",
  "demo:run",
]);
export type AuthorityCapability = z.infer<typeof AuthorityCapabilitySchema>;

export const RoleModeSchema = z.enum(["grant", "restrict"]);
export type RoleMode = z.infer<typeof RoleModeSchema>;

export const AgentStatusSchema = z.enum(["ACTIVE", "SUSPENDED", "REVOKED"]);
export type AgentStatus = z.infer<typeof AgentStatusSchema>;

export const AgentRoleSchema = z.object({
  role_id: z.string().min(1),
  display_name: z.string().min(1),
  description: z.string().min(1),
  autonomy_level: AutonomyLevelSchema,
  ceiling_scope: CapabilityScopeSchema,
  allowed_child_roles: z.array(z.string()).default([]),
  max_delegation_depth: z.number().int().min(0).default(0),
  max_ttl_seconds: z.number().int().positive().max(86400).default(1800),
  semantic_risk_threshold: z.number().int().min(0).max(100).default(55),
  // Granular, customizable & composable role extensions (protocol-agnostic for MCP/CIMD/HTTP)
  mode: RoleModeSchema.optional(), // Defaults to "grant"; "restrict" acts as a monotonic guardrail
  principal_types: z.array(PrincipalTypeSchema).optional(),
  capabilities: z.array(AuthorityCapabilitySchema).optional(),
  denied_capabilities: z.array(AuthorityCapabilitySchema).optional(),
  scope_restrictions: CapabilityScopeSchema.partial().optional(),
  active: z.boolean().optional(), // Defaults to true; false = instant role-wide kill switch
  version: z.number().int().min(1).optional(), // Increments on every role customization
  revoked_before_version: z.number().int().min(0).optional(),
  is_custom: z.boolean().optional(),
});
export type AgentRole = z.infer<typeof AgentRoleSchema>;

export const HumanPrincipalSchema = z.object({
  principal_id: z.string().min(1),
  display_name: z.string().min(1),
  role_ids: z.array(z.string()),
  status: z.enum(["ACTIVE", "SUSPENDED"]),
});
export type HumanPrincipal = z.infer<typeof HumanPrincipalSchema>;

export const AuthMethodSchema = z.enum([
  "ed25519",
  "cimd_pkce",
  "cimd_private_key_jwt",
  "human_session",
  "demo",
]);
export type AuthMethod = z.infer<typeof AuthMethodSchema>;

export const PrincipalIdentitySchema = z.object({
  principal_id: z.string().min(1),
  principal_type: PrincipalTypeSchema,
  client_id: z.string().optional(), // Optional CIMD client_id URL
  role_id: z.string().optional(),
  role_ids: z.array(z.string()).optional(),
  auth_method: AuthMethodSchema.optional(),
});
export type PrincipalIdentity = z.infer<typeof PrincipalIdentitySchema>;

export const EffectivePermissionsSchema = z.object({
  principal_id: z.string(),
  principal_type: PrincipalTypeSchema,
  role_ids: z.array(z.string()),
  active_roles: z.array(z.string()),
  capabilities: z.array(AuthorityCapabilitySchema),
  ceiling_scope: CapabilityScopeSchema,
  allowed_child_roles: z.array(z.string()),
  max_delegation_depth: z.number().int().min(0),
  max_ttl_seconds: z.number().int().positive(),
  semantic_risk_threshold: z.number().int().min(0).max(100),
  role_versions: z.record(z.number().int()),
});
export type EffectivePermissions = z.infer<typeof EffectivePermissionsSchema>;

export const AuthorizationDecisionSchema = z.object({
  allowed: z.boolean(),
  verdict: VerdictSchema,
  reasons: z.array(z.string()),
  latency_ms: z.number(),
  matched_roles: z.array(z.string()),
  effective_scope: CapabilityScopeSchema.optional(),
  required_approvals: z.number().int().min(1).optional(),
  dry_run: z.boolean().optional(),
});
export type AuthorizationDecision = z.infer<typeof AuthorizationDecisionSchema>;

export const McpToolDescriptorSchema = z.object({
  name: z.string().min(1),
  description: z.string(),
  required_capability: AuthorityCapabilitySchema,
  provider: ProviderSchema.optional(),
  action: z.string().optional(),
});
export type McpToolDescriptor = z.infer<typeof McpToolDescriptorSchema>;

export const CimdMetadataSchema = z.object({
  client_id: z.string().url(),
  client_name: z.string().min(1).max(200),
  client_uri: z.string().url().optional(),
  logo_uri: z.string().url().optional(),
  redirect_uris: z.array(z.string().url()).min(1),
  grant_types: z.array(z.string()).default(["authorization_code"]),
  response_types: z.array(z.string()).default(["code"]),
  token_endpoint_auth_method: z
    .enum(["none", "private_key_jwt"])
    .default("none"),
  jwks_uri: z.string().url().optional(),
  jwks: z
    .object({
      keys: z.array(z.record(z.unknown())),
    })
    .optional(),
  scope: z.string().optional(),
  x_agent_passport: z
    .object({
      requested_role: z.string().min(1).optional(),
      requested_scope: CapabilityScopeSchema.partial().optional(),
    })
    .optional(),
});
export type CimdMetadata = z.infer<typeof CimdMetadataSchema>;

export interface ActorClaim {
  agent_id: string;
  client_id?: string;
  role_id?: string;
  act?: ActorClaim;
}

export const ActorClaimSchema: z.ZodType<ActorClaim> = z.lazy(() =>
  z.object({
    agent_id: z.string().min(1),
    client_id: z.string().optional(),
    role_id: z.string().optional(),
    act: ActorClaimSchema.optional(),
  })
);

export const ConnectedCimdClientSchema = z.object({
  client_id: z.string().url(),
  client_name: z.string(),
  domain: z.string(),
  agent_id: z.string(),
  role_id: z.string(),
  auth_method: z.enum(["none", "private_key_jwt"]),
  verified_at: z.number(),
});
export type ConnectedCimdClient = z.infer<typeof ConnectedCimdClientSchema>;

export const AgentProfileSchema = z.object({
  agent_id: z.string(), // "grok" | "muse" | "duet" | dynamic sub-agent id
  display_name: z.string(),
  pubkey: z.string(), // Ed25519 public key (base64) — NEVER include privkey
  ceiling_scope: CapabilityScopeSchema,
  ceiling_custom: z.boolean().optional(), // true when user explicitly customized ceiling_scope
  house_rules: z.array(z.string()).optional(), // Plain-language rules signed into passports & enforced by Jev
  is_sub_agent: z.boolean().optional(),
  role_id: z.string().optional(),
  role_ids: z.array(z.string()).optional(), // Stackable granular + guardrail roles
  status: AgentStatusSchema.optional(),
  ceiling_override: CapabilityScopeSchema.partial().optional(),
  policy_version: z.number().int().min(1).optional(),
  cimd_client_id: z.string().url().optional(),
  auth_method: z
    .enum(["ed25519", "cimd_pkce", "cimd_private_key_jwt"])
    .optional(),
});
export type AgentProfile = z.infer<typeof AgentProfileSchema>;

export interface AgentPassport {
  passport_id: string;
  issuer_id: string; // "root:tobias" or parent passport_id
  parent_passport_id?: string;
  subject_agent_id: string;
  subject_pubkey: string;
  mandate_intent: string; // Signed trusted user/parent intent
  house_rules?: string[]; // Signed plain-language constraints inherited monotonically by sub-agents
  scope: CapabilityScope;
  issued_at: number;
  expires_at: number;
  status: PassportStatus;
  signature: string; // Ed25519 signature over canonical payload
  parent_passport?: AgentPassport; // Recursive chain back to Root
  role_id?: string;
  role_ids?: string[];
  role_versions?: Record<string, number>;
  policy_version?: number;
  sub?: string; // RFC 8693 human principal subject
  act?: ActorClaim; // RFC 8693 nested acting agent claim
}

export const AgentPassportSchema: z.ZodType<AgentPassport> = z.lazy(() =>
  z.object({
    passport_id: z.string(),
    issuer_id: z.string(),
    parent_passport_id: z.string().optional(),
    subject_agent_id: z.string(),
    subject_pubkey: z.string(),
    mandate_intent: z.string(),
    house_rules: z.array(z.string()).optional(),
    scope: CapabilityScopeSchema,
    issued_at: z.number(),
    expires_at: z.number(),
    status: PassportStatusSchema,
    signature: z.string(),
    parent_passport: AgentPassportSchema.optional(),
    role_id: z.string().optional(),
    role_ids: z.array(z.string()).optional(),
    role_versions: z.record(z.number().int()).optional(),
    policy_version: z.number().int().min(1).optional(),
    sub: z.string().optional(),
    act: ActorClaimSchema.optional(),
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
  "AUTH_DENIED",
  "ROLE_CHANGE",
  "CONFIG_CHANGE", // vault, MCP servers or policy files
]);
export type TraceEventType = z.infer<typeof TraceEventTypeSchema>;

/** What an agent sent, and whether it was proven to be that agent. */
export const RequestProofSchema = z.object({
  verified: z.boolean(), // false = someone else sent this in the agent's name
  signature: z.string().optional(), // absent when it signed in with OAuth instead (MCP)
  pubkey: z.string().optional(), // the registered key the signature was checked against
  text_sha256: z.string(), // hash of the exact request, which GET /api/audit returns
});
export type RequestProof = z.infer<typeof RequestProofSchema>;

export const TraceEventSchema = z.object({
  trace_id: z.string(),
  timestamp: z.number(),
  event_type: TraceEventTypeSchema,
  agent_id: z.string(), // who the event is about. On AUTH_DENIED, only who the sender claimed to be
  passport_id: z.string(),
  action: z.string().optional(),
  resource: z.string().optional(),
  amount_cents: z.number().int().min(0).optional(),
  status: z.enum(["APPROVED", "PENDING_APPROVAL", "BLOCKED"]),
  actor_id: z.string().optional(), // who really did this, once proven: the agent or a person
  actor_type: PrincipalTypeSchema.optional(),
  auth_method: AuthMethodSchema.optional(), // how they proved it
  proof: RequestProofSchema.optional(),
  ref_trace_id: z.string().optional(), // the request an approval answers
  prev_hash: z.string().optional(), // links each event to the one before it
  authority_signature: z.string().optional(), // root signature over the whole event
  roles_snapshot: z.array(z.string()).optional(),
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
  connected_services: z.record(z.boolean()).optional(),
});
export type VaultSummary = z.infer<typeof VaultSummarySchema>;

export const CatalogActionSummarySchema = z.object({
  action: z.string().min(1),
  provider: ProviderSchema,
  kind: z.enum(["read", "publish", "change", "spend"]),
  description: z.string(),
});
export type CatalogActionSummary = z.infer<typeof CatalogActionSummarySchema>;

export const UpstreamMcpToolSchema = z.object({
  name: z.string().min(1),
  namespaced_name: z.string().min(1), // e.g. "linear__create_issue"
  action: z.string().min(1), // e.g. "mcp:linear:create_issue"
  description: z.string().default(""),
  inputSchema: z.record(z.unknown()).default({ type: "object", properties: {} }),
});
export type UpstreamMcpTool = z.infer<typeof UpstreamMcpToolSchema>;

export const UpstreamMcpServerSummarySchema = z.object({
  upstream_id: z.string().min(1),
  display_name: z.string().min(1),
  url: z.string().url(),
  domain: z.string().min(1),
  auth_header_name: z.string().min(1).optional(),
  secret_env: z.string().min(1).optional(),
  has_auth_header: z.boolean(),
  auth_header_masked: z.string(),
  allowed_tools: z.array(z.string()), // ["*"] or explicit tool names
  blocked_tools: z.array(z.string()),
  discovered_tools: z.array(UpstreamMcpToolSchema),
  last_synced_at: z.number().optional(),
  enabled: z.boolean(),
  /** "mcp": an MCP server. "http": any HTTP API reached with a stored key. */
  kind: z.enum(["mcp", "http"]).optional(),
  /** How the vault authenticates to it. */
  auth: z.enum(["none", "key", "oauth"]).optional(),
  /** OAuth only: false until someone has signed in (or when sign-in expired). */
  oauth_connected: z.boolean().optional(),
});
export type UpstreamMcpServerSummary = z.infer<
  typeof UpstreamMcpServerSummarySchema
>;

export const SystemStateSnapshotSchema = z.object({
  root_principal: z.string(),
  root_pubkey: z.string(),
  vault: VaultSummarySchema,
  agents: z.array(AgentProfileSchema),
  passports: z.array(AgentPassportSchema),
  traces: z.array(TraceEventSchema), // Newest first
  pending_approval_trace_ids: z.array(z.string()),
  passport_usage: z.record(PassportUsageSchema).optional(),
  tainted_passport_ids: z.array(z.string()).optional(),
  catalog: z.array(CatalogActionSummarySchema).optional(),
  roles: z.array(AgentRoleSchema).optional(),
  humans: z.array(HumanPrincipalSchema).optional(),
  connected_cimd_clients: z.array(ConnectedCimdClientSchema).optional(),
  upstream_mcp_servers: z.array(UpstreamMcpServerSummarySchema).optional(),
});
export type SystemStateSnapshot = z.infer<typeof SystemStateSnapshotSchema>;

// ============================================================================
// HTTP API REQUEST / RESPONSE SCHEMAS
// ============================================================================

export const PassportRequestInputSchema = z.object({
  agent_id: z.string().min(1),
  task: z.string().min(1),
  ttl_seconds: z.number().int().positive().max(86400).optional(),
  // Required from agents, over every other field here. See signRequest in core/crypto/passport.
  nonce: z.string().min(1).max(200).optional(),
  request_timestamp: z.number().int().optional(),
  request_signature: z.string().optional(),
});
export type PassportRequestInput = z.infer<typeof PassportRequestInputSchema>;

export const PassportDelegateInputSchema = z.object({
  parent_passport_id: z.string().min(1),
  sub_agent_id: z.string().min(1),
  sub_agent_name: z.string().optional(),
  /** Optional caller-supplied Ed25519 SPKI base64 pubkey so external orchestrators hold the worker's privkey locally. */
  sub_agent_pubkey: z.string().min(1).optional(),
  task: z.string().min(1),
  requested_scope: CapabilityScopeSchema.partial().optional(),
  /** Additional plain-language house rules (monotonically appended to parent's house_rules). */
  house_rules: z.array(z.string().min(1)).optional(),
  ttl_seconds: z.number().int().positive().max(86400).optional(),
  // Required from agents, over every other field here. See signRequest in core/crypto/passport.
  nonce: z.string().min(1).max(200).optional(),
  request_timestamp: z.number().int().optional(),
  request_signature: z.string().optional(),
});
export type PassportDelegateInput = z.infer<typeof PassportDelegateInputSchema>;

export const CreateAgentInputSchema = z.object({
  agent_id: z
    .string()
    .min(1)
    .max(64)
    .regex(
      /^[a-z0-9][a-z0-9._-]*$/,
      "agent_id must be lowercase alphanumeric/dot/hyphen/underscore"
    ),
  display_name: z.string().min(1).max(120),
  /** Optional caller-supplied Ed25519 SPKI base64 pubkey; omit to have Authority generate a keypair once. */
  pubkey: z.string().min(1).optional(),
  role_id: z.string().min(1).optional(),
  ceiling_scope: CapabilityScopeSchema.optional(),
  house_rules: z.array(z.string().min(1)).optional(),
});
export type CreateAgentInput = z.infer<typeof CreateAgentInputSchema>;

export const VaultUpdateInputSchema = z.object({
  github_token: z.string().optional(),
  github_default_repo: z.string().optional(),
  mock_mode: z.boolean().optional(),
  service_tokens: z.record(z.string()).optional(),
  /** Preset services ("github", "slack", ...) whose stored key should be forgotten. */
  remove_service_tokens: z.array(z.string()).optional(),
  update_ceiling: z
    .object({
      agent_id: z.string(),
      ceiling_scope: CapabilityScopeSchema,
    })
    .optional(),
  update_house_rules: z
    .object({
      agent_id: z.string(),
      house_rules: z.array(z.string()),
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
      memo: z.string().optional(), // what a payment is for
      untrusted_context: z.string().optional(),
    })
    .optional(),
});
export type DemoRunInput = z.infer<typeof DemoRunInputSchema>;

// ============================================================================
// GRANULAR ROLE & AGENT MANAGEMENT INPUT SCHEMAS (MCP / SDK / HTTP)
// ============================================================================

export const CreateCustomRoleInputSchema = z.object({
  role_id: z.string().min(1).max(64),
  display_name: z.string().min(1).max(120),
  description: z.string().min(1).max(500).default("Custom granular role"),
  mode: RoleModeSchema.default("grant"),
  autonomy_level: AutonomyLevelSchema.default("L2_ASSISTED"),
  principal_types: z.array(PrincipalTypeSchema).optional(),
  capabilities: z.array(AuthorityCapabilitySchema).optional(),
  denied_capabilities: z.array(AuthorityCapabilitySchema).optional(),
  ceiling_scope: CapabilityScopeSchema.optional(),
  scope_restrictions: CapabilityScopeSchema.partial().optional(),
  allowed_child_roles: z.array(z.string()).default([]),
  max_delegation_depth: z.number().int().min(0).default(0),
  max_ttl_seconds: z.number().int().positive().max(86400).default(1800),
  semantic_risk_threshold: z.number().int().min(0).max(100).default(55),
  active: z.boolean().default(true),
});
export type CreateCustomRoleInput = z.infer<typeof CreateCustomRoleInputSchema>;

export const UpdateCustomRoleInputSchema = z.object({
  display_name: z.string().min(1).max(120).optional(),
  description: z.string().min(1).max(500).optional(),
  mode: RoleModeSchema.optional(),
  autonomy_level: AutonomyLevelSchema.optional(),
  principal_types: z.array(PrincipalTypeSchema).optional(),
  capabilities: z.array(AuthorityCapabilitySchema).optional(),
  denied_capabilities: z.array(AuthorityCapabilitySchema).optional(),
  ceiling_scope: CapabilityScopeSchema.partial().optional(),
  scope_restrictions: CapabilityScopeSchema.partial().optional(),
  allowed_child_roles: z.array(z.string()).optional(),
  max_delegation_depth: z.number().int().min(0).optional(),
  max_ttl_seconds: z.number().int().positive().max(86400).optional(),
  semantic_risk_threshold: z.number().int().min(0).max(100).optional(),
  active: z.boolean().optional(),
  invalidate_existing_passports: z.boolean().optional(),
});
export type UpdateCustomRoleInput = z.infer<typeof UpdateCustomRoleInputSchema>;

export const AssignAgentRolesInputSchema = z.object({
  role_ids: z.array(z.string().min(1)).optional(),
  attach: z.array(z.string().min(1)).optional(),
  detach: z.array(z.string().min(1)).optional(),
  status: AgentStatusSchema.optional(),
  ceiling_override: CapabilityScopeSchema.partial().nullable().optional(),
});
export type AssignAgentRolesInput = z.infer<typeof AssignAgentRolesInputSchema>;

// ============================================================================
// UNIVERSAL DOWNSTREAM MCP VAULT & .PASSPORT POLICY-AS-CODE SCHEMAS
// ============================================================================

export const RegisterUpstreamMcpInputSchema = z.object({
  upstream_id: z
    .string()
    .min(1)
    .max(48)
    .regex(
      /^[a-z0-9][a-z0-9_-]*$/,
      "upstream_id must be lowercase alphanumeric/hyphen/underscore"
    ),
  display_name: z.string().min(1).max(120),
  url: z.string().url(),
  /** Server-only secret header value (e.g. 'Bearer sk_...'). NEVER returned in responses. */
  auth_header: z.string().optional(),
  /** Optional custom header name (preserves existing header name on update; defaults to 'Authorization' when new). */
  auth_header_name: z.string().min(1).max(64).optional(),
  /** Optional env var name holding the secret (used by zero-secret .passport manifests). */
  secret_env: z.string().min(1).max(64).optional(),
  allowed_tools: z.array(z.string().min(1)).default(["*"]),
  blocked_tools: z.array(z.string().min(1)).default([]),
  enabled: z.boolean().default(true),
  /** Automatically call upstream tools/list on registration (default: true). */
  discover_tools: z.boolean().default(true),
  /** "http" stores a key for any HTTP API; `url` is then the API's base URL. */
  kind: z.enum(["mcp", "http"]).optional(),
  /** "oauth": no secret is given; a person signs in to the server instead. */
  auth: z.enum(["key", "oauth"]).optional(),
});
export type RegisterUpstreamMcpInput = z.infer<
  typeof RegisterUpstreamMcpInputSchema
>;

export const PassportManifestUpstreamSchema = z.object({
  display_name: z.string().min(1).max(120),
  url: z.string().url(),
  auth_header_name: z.string().min(1).max(64).default("Authorization"),
  /** Env var name containing the server-only secret — NEVER put raw secrets in .passport! */
  secret_env: z.string().min(1).max(64).optional(),
  allowed_tools: z.array(z.string().min(1)).default(["*"]),
  blocked_tools: z.array(z.string().min(1)).default([]),
  enabled: z.boolean().default(true),
});
export type PassportManifestUpstream = z.infer<
  typeof PassportManifestUpstreamSchema
>;

export const PassportManifestRoleSchema = z.object({
  display_name: z.string().min(1).max(120),
  description: z.string().min(1).max(500).default("Policy-as-code role"),
  autonomy_level: AutonomyLevelSchema.default("L2_ASSISTED"),
  mode: RoleModeSchema.default("grant"),
  allowed_child_roles: z.array(z.string()).default([]),
  max_delegation_depth: z.number().int().min(0).default(0),
  max_ttl_seconds: z.number().int().positive().max(86400).default(1800),
  semantic_risk_threshold: z.number().int().min(0).max(100).default(55),
  scope: CapabilityScopeSchema,
});
export type PassportManifestRole = z.infer<typeof PassportManifestRoleSchema>;

export const PassportManifestAgentSchema = z.object({
  display_name: z.string().min(1).max(120).optional(),
  role: z.string().min(1).optional(),
  roles: z.array(z.string().min(1)).optional(),
  house_rules: z.array(z.string().min(1)).optional(),
  cimd_client_id: z.string().url().optional(),
});
export type PassportManifestAgent = z.infer<typeof PassportManifestAgentSchema>;

export const PassportManifestSchema = z.object({
  version: z.literal(1),
  authority: z.string().url().optional(),
  roles: z.record(z.string().min(1), PassportManifestRoleSchema).default({}),
  agents: z.record(z.string().min(1), PassportManifestAgentSchema).default({}),
  upstreams: z
    .record(z.string().min(1), PassportManifestUpstreamSchema)
    .default({}),
});
export type PassportManifest = z.infer<typeof PassportManifestSchema>;

export const PassportManifestDiffItemSchema = z.object({
  kind: z.enum(["role", "agent", "upstream"]),
  id: z.string(),
  change: z.enum(["create", "update", "unchanged"]),
  risk: z.enum(["low", "medium", "high"]),
  summary: z.string(),
});
export type PassportManifestDiffItem = z.infer<
  typeof PassportManifestDiffItemSchema
>;

export const PassportManifestDiffSchema = z.object({
  has_high_risk_changes: z.boolean(),
  warnings: z.array(z.string()),
  items: z.array(PassportManifestDiffItemSchema),
});
export type PassportManifestDiff = z.infer<typeof PassportManifestDiffSchema>;

export const SignedPassportArtifactSchema = z.object({
  format: z.literal("agent-passport/v1"),
  root_pubkey: z.string().min(1),
  exported_at: z.number(),
  passport: AgentPassportSchema,
});
export type SignedPassportArtifact = z.infer<
  typeof SignedPassportArtifactSchema
>;
