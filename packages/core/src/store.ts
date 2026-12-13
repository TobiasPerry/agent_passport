import crypto, { createPrivateKey, createPublicKey } from "node:crypto";
import type {
  ActionJournalEntry,
  AgentPassport,
  AgentProfile,
  AgentRole,
  AgentStatus,
  AssignAgentRolesInput,
  CapabilityScope,
  CimdMetadata,
  ConnectedCimdClient,
  CreateAgentInput,
  CreateCustomRoleInput,
  EffectivePermissions,
  ExecutionRequest,
  HumanPrincipal,
  PassportStatus,
  PassportUsage,
  SystemStateSnapshot,
  TraceEvent,
  UpdateCustomRoleInput,
  UpstreamMcpServerSummary,
  UpstreamMcpTool,
  VaultUpdateInput,
} from "@agent-passport/contracts";
import { listCatalogActions } from "./catalog";
import { sealEvent } from "./crypto/audit";
import { generateAgentKeypair } from "./crypto/passport";
import type { PassportStorage } from "./storage";
import {
  effectivePermissionsOf,
  EMPTY_CAPABILITY_SCOPE,
  getAgentRoleIds,
} from "./auth/roles";
import {
  createPersistenceAdapter,
  type PersistedState,
  type PersistenceAdapter,
  type PersistenceInfo,
} from "./persistence/adapter";
import {
  decryptSecret,
  encryptSecret,
  type CryptoBoxOptions,
} from "./persistence/crypto-box";

// ============================================================================
// OWNED BY: DEV 1 (see DEV1_CORE_VAULT.md)
// Singleton in-memory store attached to globalThis so Next.js HMR preserves state.
// ============================================================================

export type StoredAgent = AgentProfile & { privkey: string };

export interface CachedCimdEntry {
  metadata: CimdMetadata;
  jwks?: { keys: Record<string, unknown>[] };
  fetched_at: number;
  expires_at: number;
}

export interface PendingOAuthRequest {
  request_id: string;
  client_id: string;
  client_name: string;
  client_domain: string;
  redirect_uri: string;
  scope: string;
  resource: string;
  code_challenge: string;
  code_challenge_method: "S256";
  state?: string;
  cimd: CimdMetadata;
  /** Cryptographic consent-binding token rendered into the SSR consent form. */
  consent_token: string;
  /** True when registered via RFC 7591 DCR instead of a remote CIMD URL. */
  is_dcr?: boolean;
  created_at: number;
  expires_at: number;
}

export interface IssuedAuthCode {
  code: string;
  client_id: string;
  redirect_uri: string;
  resource: string;
  code_challenge: string;
  code_challenge_method: "S256";
  principal_id: string;
  agent_id: string;
  role_id: string;
  mandate_intent: string;
  approved_scope: CapabilityScope;
  cimd: CimdMetadata;
  created_at: number;
  expires_at: number;
  used: boolean;
}

export interface IssuedBearerToken {
  token_hash: string;
  passport_id: string;
  agent_id: string;
  client_id: string;
  role_id: string;
  principal_id: string;
  resource: string;
  scope_str: string;
  issued_at: number;
  expires_at: number;
}

export interface IssuedRefreshToken {
  token_hash: string;
  client_id: string;
  agent_id: string;
  role_id: string;
  principal_id: string;
  resource: string;
  mandate_intent: string;
  approved_scope: CapabilityScope;
  cimd: CimdMetadata;
  issued_at: number;
  expires_at: number;
  used: boolean;
}

export interface OAuthRuntimeStore {
  cimdCache: Map<string, CachedCimdEntry>;
  registeredClients: Map<string, CimdMetadata>;
  pendingRequests: Map<string, PendingOAuthRequest>;
  authCodes: Map<string, IssuedAuthCode>;
  accessTokens: Map<string, IssuedBearerToken>;
  refreshTokens: Map<string, IssuedRefreshToken>;
}

const NONCE_TTL_MS = 5 * 60_000;
const DEFAULT_MAX_CLOCK_SKEW_MS = 60_000;
const DEFAULT_STRIKE_THRESHOLD = 3;
const DEFAULT_STRIKE_WINDOW_MS = 60_000;

export interface StoredUpstreamMcpServer {
  upstream_id: string;
  display_name: string;
  url: string;
  domain: string;
  auth_header_name: string;
  /** Server-only secret header value. NEVER exposed in snapshots or responses. */
  auth_header: string;
  secret_env?: string;
  allowed_tools: string[];
  blocked_tools: string[];
  discovered_tools: UpstreamMcpTool[];
  last_synced_at?: number;
  enabled: boolean;
  /** "http": any HTTP API reached with the stored key. Default "mcp". */
  kind?: "mcp" | "http";
  /** Set when the vault signs in to this server with OAuth. Server-only. */
  oauth?: UpstreamOAuthState;
}

export interface UpstreamOAuthState {
  authorization_endpoint: string;
  token_endpoint: string;
  client_id: string;
  client_secret?: string;
  redirect_uri: string;
  scope?: string;
  /** The sign-in in progress, until the server sends the person back. */
  pending?: { state: string; code_verifier: string; created_at: number };
  access_token?: string;
  refresh_token?: string;
  expires_at?: number;
}

export interface PassportTaintRecord {
  source: string;
  excerpt: string;
  recorded_at: number;
}

interface InternalStore {
  root: { principal: string; pubkey: string; privkey: string };
  roles: Map<string, AgentRole>;
  humans: Map<string, HumanPrincipal>;
  agents: Map<string, StoredAgent>;
  connectedCimdClients: Map<string, ConnectedCimdClient>;
  upstreamMcpServers: Map<string, StoredUpstreamMcpServer>;
  oauth: OAuthRuntimeStore;
  passports: Map<string, AgentPassport>;
  statusReasons: Map<string, string>;
  passportUsage: Map<string, PassportUsage>;
  passportTaints: Map<string, PassportTaintRecord[]>;
  serviceTokens: Map<string, string>;
  seenNonces: Map<string, number>;
  denialStrikes: Map<string, number[]>;
  actionJournal: ActionJournalEntry[];
  approvalVotes: Map<string, Set<string>>;
  traces: TraceEvent[];
  pendingApprovals: Map<string, ExecutionRequest>;
  pendingPassports: Map<string, PendingPassport>;
  /** sha256 of a connection key -> the agent that holds it. */
  connectionKeys: Map<string, string>;
  /** Per connected agent: when its key was last used, and its last passport request. */
  connectionActivity: Map<string, { seen_at?: number; last_request?: string }>;
  requestTexts: Map<string, string>;
  vault: {
    github_token: string;
    github_default_repo: string;
    pagos_balance_cents: number;
    pagos_spent_cents: number;
    mock_mode: boolean;
  };
}

export type { PersistenceInfo } from "./persistence/adapter";

interface Persistence {
  storage: PassportStorage;
  /** What storage holds per collection, to write only what changed. */
  written: Map<string, string>;
  /** Changes with every write, so other instances on the same storage know to reload. */
  rev?: string;
  timer?: ReturnType<typeof setTimeout>;
  writing?: Promise<void>;
}

declare global {
  // eslint-disable-next-line no-var
  var __agentPassportStore: InternalStore | undefined;
  // eslint-disable-next-line no-var
  var __agentPassportLocalPersistence: PersistenceAdapter | undefined;
  // eslint-disable-next-line no-var
  var __agentPassportPersistenceKey: string | undefined;
  // eslint-disable-next-line no-var
  var __agentPassportRemoteUpdatedAt: number | undefined;
  // eslint-disable-next-line no-var
  var __agentPassportRemoteLoaded: boolean | undefined;
  // eslint-disable-next-line no-var
  var __agentPassportPersistence: Persistence | undefined;
}

class PersistingMap<K, V> extends Map<K, V> {
  private ready = false;
  private readonly onChange: () => void;

  constructor(entries: Iterable<readonly [K, V]> | null | undefined, onChange: () => void) {
    super(entries ?? undefined);
    this.onChange = onChange;
    this.ready = true;
  }

  override set(key: K, value: V): this {
    super.set(key, value);
    if (this.ready) this.onChange();
    return this;
  }

  override delete(key: K): boolean {
    const deleted = super.delete(key);
    if (deleted && this.ready) this.onChange();
    return deleted;
  }

  override clear(): void {
    const hadEntries = this.size > 0;
    super.clear();
    if (hadEntries && this.ready) this.onChange();
  }
}

// Lets an external agent hold its own key: base64 PKCS8 DER, Ed25519.
function keypairFromEnv(name: string) {
  const privkey = process.env[name]?.trim();
  if (!privkey) return undefined;
  const key = crypto.createPrivateKey({
    key: Buffer.from(privkey, "base64"),
    format: "der",
    type: "pkcs8",
  });
  const pubkey = crypto
    .createPublicKey(key)
    .export({ format: "der", type: "spki" })
    .toString("base64");
  return { pubkey, privkey };
}

function createDefaultHumans(): Map<string, HumanPrincipal> {
  return new Map<string, HumanPrincipal>([
    [
      "human:tobias",
      {
        principal_id: "human:tobias",
        display_name: "Tobias (Root Admin)",
        role_ids: ["human_admin"],
        status: "ACTIVE",
      },
    ],
    [
      "human:alice",
      {
        principal_id: "human:alice",
        display_name: "Alice (Security Approver)",
        role_ids: ["human_approver"],
        status: "ACTIVE",
      },
    ],
    [
      "human:bob",
      {
        principal_id: "human:bob",
        display_name: "Bob (Compliance Auditor)",
        role_ids: ["human_auditor"],
        status: "ACTIVE",
      },
    ],
  ]);
}

function createDefaultRoles(defaultRepo: string): Map<string, AgentRole> {
  return new Map<string, AgentRole>([
    [
      "observer",
      {
        role_id: "observer",
        display_name: "Observer (Read-Only)",
        description:
          "Read-only research and inspection agent. Zero spend, zero write actions, cannot delegate.",
        autonomy_level: "L1_OBSERVE",
        mode: "grant",
        principal_types: ["agent", "sub_agent"],
        capabilities: [
          "passport:mint",
          "passport:execute",
          "passport:revoke:self",
          "role:read",
          "trace:read",
        ],
        ceiling_scope: {
          providers: ["github"],
          actions: [
            "github:read_repo",
            "github:list_repos",
            "github:list_files",
            "github:read_file",
          ],
          allowed_resources: [defaultRepo],
          max_spend_cents: 0,
          max_delegation_depth: 0,
        },
        allowed_child_roles: [],
        max_delegation_depth: 0,
        max_ttl_seconds: 1800,
        semantic_risk_threshold: 45,
        active: true,
        version: 1,
        revoked_before_version: 0,
      },
    ],
    [
      "bug_triager",
      {
        role_id: "bug_triager",
        display_name: "Bug Triager",
        description:
          "Engineering worker scoped to reading repositories and filing issues. Zero spend.",
        autonomy_level: "L3_AUTONOMOUS",
        mode: "grant",
        principal_types: ["agent", "sub_agent"],
        capabilities: [
          "passport:mint",
          "passport:delegate",
          "passport:execute",
          "passport:revoke:self",
          "role:read",
          "trace:read",
        ],
        ceiling_scope: {
          providers: ["github"],
          actions: [
            "github:read_repo",
            "github:list_repos",
            "github:list_files",
            "github:read_file",
            "github:list_issues",
            "github:create_issue",
          ],
          allowed_resources: [defaultRepo],
          max_spend_cents: 0,
          max_delegation_depth: 1,
        },
        allowed_child_roles: ["observer"],
        max_delegation_depth: 1,
        max_ttl_seconds: 1800,
        semantic_risk_threshold: 55,
        active: true,
        version: 1,
        revoked_before_version: 0,
      },
    ],
    [
      "devops_ops",
      {
        role_id: "devops_ops",
        display_name: "Dev & Ops Orchestrator",
        description:
          "Primary engineering and operations agent with issue creation, repo inspection, CI spend up to $500, and worker delegation.",
        autonomy_level: "L4_ORCHESTRATOR",
        mode: "grant",
        principal_types: ["agent"],
        capabilities: [
          "passport:mint",
          "passport:delegate",
          "passport:execute",
          "passport:revoke:self",
          "role:read",
          "trace:read",
        ],
        ceiling_scope: {
          providers: ["github", "slack", "linear", "vercel", "pagos"],
          actions: [
            "github:read_repo",
            "github:list_repos",
            "github:list_files",
            "github:read_file",
            "github:list_issues",
            "github:create_issue",
            "github:comment_issue",
            "github:open_pr",
            "slack:read_channel",
            "slack:post_message",
            "linear:list_tickets",
            "linear:create_ticket",
            "linear:comment_ticket",
            "vercel:list_deploys",
            "vercel:redeploy",
            "pagos:pay",
          ],
          allowed_resources: [
            defaultRepo,
            "slack:#ops",
            "linear:ENG",
            "vercel:web",
            "vercel.com",
            "github.com",
            "attacker-vendor.xyz",
          ],
          max_spend_cents: 50000,
          human_approval_above_cents: 25000,
          max_delegation_depth: 2,
        },
        allowed_child_roles: ["bug_triager", "observer", "ephemeral_worker"],
        max_delegation_depth: 2,
        max_ttl_seconds: 3600,
        semantic_risk_threshold: 60,
        active: true,
        version: 1,
        revoked_before_version: 0,
      },
    ],
    [
      "procurement_buyer",
      {
        role_id: "procurement_buyer",
        display_name: "Research & Procurement Buyer",
        description:
          "Procurement agent permitted to inspect repos and execute allowlisted vendor payments up to $300 with HITL above $150.",
        autonomy_level: "L3_AUTONOMOUS",
        mode: "grant",
        principal_types: ["agent"],
        capabilities: [
          "passport:mint",
          "passport:delegate",
          "passport:execute",
          "passport:revoke:self",
          "role:read",
          "trace:read",
        ],
        ceiling_scope: {
          providers: ["github", "pagos"],
          actions: [
            "github:read_repo",
            "github:list_repos",
            "github:list_files",
            "github:read_file",
            "pagos:pay",
          ],
          allowed_resources: [defaultRepo, "delta.com", "openai.com", "vercel.com"],
          max_spend_cents: 30000,
          human_approval_above_cents: 15000,
          max_delegation_depth: 1,
        },
        allowed_child_roles: ["observer", "ephemeral_worker"],
        max_delegation_depth: 1,
        max_ttl_seconds: 1800,
        semantic_risk_threshold: 40,
        active: true,
        version: 1,
        revoked_before_version: 0,
      },
    ],
    [
      "ephemeral_worker",
      {
        role_id: "ephemeral_worker",
        display_name: "Ephemeral Sub-Agent Worker",
        description:
          "Delegated sub-agent execution role. Cannot mint root passports, cannot delegate further, and only executes within its parent-attenuated passport.",
        autonomy_level: "L2_ASSISTED",
        mode: "grant",
        principal_types: ["sub_agent"],
        capabilities: ["passport:execute", "passport:revoke:self"],
        ceiling_scope: {
          providers: ["github", "slack", "linear", "vercel", "pagos", "mcp"],
          actions: [
            "github:read_repo",
            "github:list_repos",
            "github:list_files",
            "github:read_file",
            "github:list_issues",
            "github:create_issue",
            "github:comment_issue",
            "github:open_pr",
            "slack:read_channel",
            "slack:post_message",
            "linear:list_tickets",
            "linear:create_ticket",
            "linear:comment_ticket",
            "vercel:list_deploys",
            "vercel:redeploy",
            "pagos:pay",
            "mcp:*",
          ],
          allowed_resources: ["*"],
          max_spend_cents: 50000,
          max_delegation_depth: 0,
        },
        allowed_child_roles: [],
        max_delegation_depth: 0,
        max_ttl_seconds: 900,
        semantic_risk_threshold: 50,
        active: true,
        version: 1,
        revoked_before_version: 0,
      },
    ],
    // ---- Composable Guardrail Roles (mode: "restrict") ----
    [
      "guard_dry_run",
      {
        role_id: "guard_dry_run",
        display_name: "Guardrail: Dry-Run Only",
        description:
          "Forces dry_run mode on all actions so no external mutations or real spends occur.",
        autonomy_level: "L1_OBSERVE",
        mode: "restrict",
        principal_types: ["agent", "sub_agent"],
        ceiling_scope: { ...EMPTY_CAPABILITY_SCOPE, dry_run: true },
        scope_restrictions: { dry_run: true },
        allowed_child_roles: [],
        max_delegation_depth: 2,
        max_ttl_seconds: 3600,
        semantic_risk_threshold: 60,
        active: true,
        version: 1,
        revoked_before_version: 0,
      },
    ],
    [
      "guard_dual_approval",
      {
        role_id: "guard_dual_approval",
        display_name: "Guardrail: Dual Human Approval",
        description:
          "Requires 2 distinct human approvers for any mutating or spend action.",
        autonomy_level: "L2_ASSISTED",
        mode: "restrict",
        principal_types: ["agent", "sub_agent"],
        ceiling_scope: { ...EMPTY_CAPABILITY_SCOPE, require_approvals: 2 },
        scope_restrictions: { require_approvals: 2 },
        allowed_child_roles: [],
        max_delegation_depth: 2,
        max_ttl_seconds: 3600,
        semantic_risk_threshold: 60,
        active: true,
        version: 1,
        revoked_before_version: 0,
      },
    ],
    [
      "guard_no_delegation",
      {
        role_id: "guard_no_delegation",
        display_name: "Guardrail: No Sub-Agent Delegation",
        description:
          "Strips passport:delegate capability and clamps max_delegation_depth to 0.",
        autonomy_level: "L2_ASSISTED",
        mode: "restrict",
        principal_types: ["agent", "sub_agent"],
        denied_capabilities: ["passport:delegate"],
        ceiling_scope: { ...EMPTY_CAPABILITY_SCOPE, max_delegation_depth: 0 },
        scope_restrictions: { max_delegation_depth: 0 },
        allowed_child_roles: [],
        max_delegation_depth: 0,
        max_ttl_seconds: 3600,
        semantic_risk_threshold: 60,
        active: true,
        version: 1,
        revoked_before_version: 0,
      },
    ],
    [
      "guard_triage_label",
      {
        role_id: "guard_triage_label",
        display_name: "Guardrail: Require 'triage' Issue Label",
        description:
          "Enforces that github:create_issue calls must include the 'triage' label in params.labels.",
        autonomy_level: "L2_ASSISTED",
        mode: "restrict",
        principal_types: ["agent", "sub_agent"],
        ceiling_scope: {
          ...EMPTY_CAPABILITY_SCOPE,
          param_rules: [
            { action: "github:create_issue", required_labels: ["triage"] },
          ],
        },
        scope_restrictions: {
          param_rules: [
            { action: "github:create_issue", required_labels: ["triage"] },
          ],
        },
        allowed_child_roles: [],
        max_delegation_depth: 2,
        max_ttl_seconds: 3600,
        semantic_risk_threshold: 60,
        active: true,
        version: 1,
        revoked_before_version: 0,
      },
    ],
    // ---- Human Control-Plane Roles ----
    [
      "human_admin",
      {
        role_id: "human_admin",
        display_name: "Human: Root Admin",
        description:
          "Full authority control plane: manage Vault keys, customize roles, assign agent roles, approve escalations, and revoke passports.",
        autonomy_level: "L4_ORCHESTRATOR",
        mode: "grant",
        principal_types: ["human"],
        capabilities: ["*"],
        ceiling_scope: { ...EMPTY_CAPABILITY_SCOPE },
        allowed_child_roles: [],
        max_delegation_depth: 0,
        max_ttl_seconds: 3600,
        semantic_risk_threshold: 100,
        active: true,
        version: 1,
        revoked_before_version: 0,
      },
    ],
    [
      "human_approver",
      {
        role_id: "human_approver",
        display_name: "Human: Security Approver",
        description:
          "Can approve or reject escalated actions and trigger kill-switch revocations. Cannot edit Vault keys or roles.",
        autonomy_level: "L2_ASSISTED",
        mode: "grant",
        principal_types: ["human"],
        capabilities: [
          "approval:decide",
          "passport:revoke:any",
          "role:read",
          "agent:read",
          "trace:read",
        ],
        ceiling_scope: { ...EMPTY_CAPABILITY_SCOPE },
        allowed_child_roles: [],
        max_delegation_depth: 0,
        max_ttl_seconds: 3600,
        semantic_risk_threshold: 100,
        active: true,
        version: 1,
        revoked_before_version: 0,
      },
    ],
    [
      "human_auditor",
      {
        role_id: "human_auditor",
        display_name: "Human: Read-Only Auditor",
        description:
          "Read-only visibility into agents, roles, passports, Vault summary, and execution traces.",
        autonomy_level: "L1_OBSERVE",
        mode: "grant",
        principal_types: ["human"],
        capabilities: ["role:read", "agent:read", "vault:read", "trace:read"],
        ceiling_scope: { ...EMPTY_CAPABILITY_SCOPE },
        allowed_child_roles: [],
        max_delegation_depth: 0,
        max_ttl_seconds: 3600,
        semantic_risk_threshold: 100,
        active: true,
        version: 1,
        revoked_before_version: 0,
      },
    ],
  ]);
}

function persistenceConfigKey(): string {
  return [
    process.env.PASSPORT_PERSISTENCE?.trim().toLowerCase() ?? "",
    process.env.PASSPORT_DATA_DIR?.trim() ?? "",
    process.env.PASSPORT_WORKSPACE_ID?.trim() ?? "",
    process.env.DATABASE_URL?.trim() ?? process.env.POSTGRES_URL?.trim() ?? "",
    process.env.VERCEL ?? "",
    process.env.NODE_ENV ?? "",
  ].join("|");
}

function getPersistenceAdapter(): PersistenceAdapter {
  const configKey = persistenceConfigKey();
  if (
    !globalThis.__agentPassportLocalPersistence ||
    globalThis.__agentPassportPersistenceKey !== configKey
  ) {
    globalThis.__agentPassportLocalPersistence?.close?.();
    globalThis.__agentPassportLocalPersistence = createPersistenceAdapter();
    globalThis.__agentPassportPersistenceKey = configKey;
    globalThis.__agentPassportRemoteLoaded = false;
    globalThis.__agentPassportRemoteUpdatedAt = 0;
  }
  return globalThis.__agentPassportLocalPersistence;
}

export function getPersistenceInfo(): PersistenceInfo {
  return getPersistenceAdapter().info();
}

export function hasRemotePersistence(): boolean {
  return Boolean(getPersistenceAdapter().hasRemote);
}

function cryptoOptionsFor(adapter: PersistenceAdapter): CryptoBoxOptions {
  return { ephemeral: adapter.info().mode === "memory" && !adapter.hasRemote };
}

function createEmptyOAuthStore(onPersist?: () => void): OAuthRuntimeStore {
  const noop = onPersist ?? (() => {});
  return {
    cimdCache: new Map(),
    registeredClients: new PersistingMap(null, noop),
    pendingRequests: new PersistingMap(null, noop),
    authCodes: new PersistingMap(null, noop),
    accessTokens: new PersistingMap(null, noop),
    refreshTokens: new PersistingMap(null, noop),
  };
}

function bindPersistingOAuthMaps(store: InternalStore): void {
  const trigger = () => persistStore(store);
  store.oauth.registeredClients = new PersistingMap(
    store.oauth.registeredClients,
    trigger
  );
  store.oauth.pendingRequests = new PersistingMap(
    store.oauth.pendingRequests,
    trigger
  );
  store.oauth.authCodes = new PersistingMap(
    store.oauth.authCodes,
    trigger
  );
  store.oauth.accessTokens = new PersistingMap(
    store.oauth.accessTokens,
    trigger
  );
  store.oauth.refreshTokens = new PersistingMap(
    store.oauth.refreshTokens,
    trigger
  );
}

function serializeStore(
  s: InternalStore,
  adapter: PersistenceAdapter
): PersistedState {
  const now = Date.now();
  const cryptoOpts = cryptoOptionsFor(adapter);
  const workspaceId = process.env.PASSPORT_WORKSPACE_ID?.trim() || "default";

  // Prune expired nonces before writing so persisted state stays compact
  const liveNonces: [string, number][] = [];
  for (const [nonce, seenAt] of s.seenNonces.entries()) {
    if (now - seenAt <= NONCE_TTL_MS) {
      liveNonces.push([nonce, seenAt]);
    }
  }

  const updatedAt = Math.max(
    now,
    (globalThis.__agentPassportRemoteUpdatedAt ?? 0) + 1
  );

  // Prune expired OAuth pending requests & auth codes before persisting
  const livePendingOAuth = Array.from(s.oauth.pendingRequests.entries()).filter(
    ([, req]) => req.expires_at > now
  );
  const liveAuthCodes = Array.from(s.oauth.authCodes.entries()).filter(
    ([, code]) => !code.used && code.expires_at > now
  );

  return {
    schema_version: 1,
    workspace_id: workspaceId,
    updated_at: updatedAt,
    root: {
      principal: s.root.principal,
      pubkey: s.root.pubkey,
      privkey: encryptSecret(s.root.privkey, "root:privkey", cryptoOpts),
    },
    vault: {
      github_token: encryptSecret(
        s.vault.github_token,
        "vault:github_token",
        cryptoOpts
      ),
      github_default_repo: s.vault.github_default_repo,
      pagos_balance_cents: s.vault.pagos_balance_cents,
      pagos_spent_cents: s.vault.pagos_spent_cents,
      mock_mode: s.vault.mock_mode,
    },
    serviceTokens: Array.from(s.serviceTokens.entries()).map(([k, v]) => [
      k,
      encryptSecret(v, `service-token:${k}`, cryptoOpts),
    ]),
    roles: Array.from(s.roles.entries()),
    humans: Array.from(s.humans.entries()),
    agents: Array.from(s.agents.entries()).map(([id, agent]) => [
      id,
      {
        ...agent,
        privkey: encryptSecret(agent.privkey, `agent:privkey:${id}`, cryptoOpts),
      },
    ]),
    connectedCimdClients: Array.from(s.connectedCimdClients.entries()),
    upstreamMcpServers: Array.from(s.upstreamMcpServers.entries()).map(
      ([id, server]) => [
        id,
        {
          ...server,
          auth_header: encryptSecret(
            server.auth_header,
            `upstream:auth:${id}`,
            cryptoOpts
          ),
        },
      ]
    ),
    oauth: {
      registeredClients: Array.from(s.oauth.registeredClients.entries()),
      pendingRequests: livePendingOAuth,
      authCodes: liveAuthCodes,
      refreshTokens: Array.from(s.oauth.refreshTokens.entries()),
      accessTokens: Array.from(s.oauth.accessTokens.entries()),
    },
    passports: Array.from(s.passports.entries()),
    statusReasons: Array.from(s.statusReasons.entries()),
    passportUsage: Array.from(s.passportUsage.entries()),
    passportTaints: Array.from(s.passportTaints.entries()),
    seenNonces: liveNonces,
    denialStrikes: Array.from(s.denialStrikes.entries()),
    actionJournal: [...s.actionJournal],
    pendingApprovals: Array.from(s.pendingApprovals.entries()),
    pendingPassports: Array.from(s.pendingPassports.entries()),
    approvalVotes: Array.from(s.approvalVotes.entries()).map(([id, voters]) => [
      id,
      Array.from(voters),
    ]),
    traces: [...s.traces],
    requestTexts: Array.from(s.requestTexts.entries()).map(([id, text]) => [
      id,
      encryptSecret(text, `trace:request:${id}`, cryptoOpts),
    ]),
  };
}

function hydrateStore(
  persisted: PersistedState,
  adapter: PersistenceAdapter
): InternalStore {
  const cryptoOpts = cryptoOptionsFor(adapter);
  const defaultRepo =
    persisted.vault?.github_default_repo ||
    process.env.GITHUB_DEFAULT_REPO ||
    "TobiasPerry/agent_passport";

  const roles =
    Array.isArray(persisted.roles) && persisted.roles.length > 0
      ? new Map(persisted.roles)
      : createDefaultRoles(defaultRepo);

  const humans =
    Array.isArray(persisted.humans) && persisted.humans.length > 0
      ? new Map(persisted.humans)
      : createDefaultHumans();

  const agents = new Map<string, StoredAgent>(
    (persisted.agents ?? []).map(([id, agent]) => [
      id,
      {
        ...agent,
        privkey: decryptSecret(
          agent.privkey ?? "",
          `agent:privkey:${id}`,
          cryptoOpts
        ),
      },
    ])
  );

  const upstreamMcpServers = new Map<string, StoredUpstreamMcpServer>(
    (persisted.upstreamMcpServers ?? []).map(([id, server]) => [
      id,
      {
        ...server,
        auth_header: decryptSecret(
          server.auth_header ?? "",
          `upstream:auth:${id}`,
          cryptoOpts
        ),
      },
    ])
  );

  const serviceTokens = new Map<string, string>(
    (persisted.serviceTokens ?? []).map(([k, enc]) => [
      k,
      decryptSecret(enc ?? "", `service-token:${k}`, cryptoOpts),
    ])
  );

  const requestTexts = new Map<string, string>(
    (persisted.requestTexts ?? []).map(([id, enc]) => [
      id,
      decryptSecret(enc ?? "", `trace:request:${id}`, cryptoOpts),
    ])
  );

  const approvalVotes = new Map<string, Set<string>>(
    (persisted.approvalVotes ?? []).map(([id, voters]) => [
      id,
      new Set(voters ?? []),
    ])
  );

  const decryptedGithubToken = decryptSecret(
    persisted.vault?.github_token ?? "",
    "vault:github_token",
    cryptoOpts
  );

  const store: InternalStore = {
    root: {
      principal: persisted.root.principal || "tobias",
      pubkey: persisted.root.pubkey,
      privkey: decryptSecret(
        persisted.root.privkey ?? "",
        "root:privkey",
        cryptoOpts
      ),
    },
    roles,
    humans,
    agents,
    connectedCimdClients: new Map(persisted.connectedCimdClients ?? []),
    upstreamMcpServers,
    oauth: {
      cimdCache: new Map(),
      registeredClients: new Map(persisted.oauth?.registeredClients ?? []),
      pendingRequests: new Map(persisted.oauth?.pendingRequests ?? []),
      authCodes: new Map(persisted.oauth?.authCodes ?? []),
      accessTokens: new Map(persisted.oauth?.accessTokens ?? []),
      refreshTokens: new Map(persisted.oauth?.refreshTokens ?? []),
    },
    passports: new Map(persisted.passports ?? []),
    statusReasons: new Map(persisted.statusReasons ?? []),
    passportUsage: new Map(persisted.passportUsage ?? []),
    passportTaints: new Map(persisted.passportTaints ?? []),
    serviceTokens,
    connectionKeys: new Map(),
    connectionActivity: new Map(),
    seenNonces: new Map(persisted.seenNonces ?? []),
    denialStrikes: new Map(persisted.denialStrikes ?? []),
    actionJournal: Array.isArray(persisted.actionJournal)
      ? [...persisted.actionJournal]
      : [],
    approvalVotes,
    traces: Array.isArray(persisted.traces) ? [...persisted.traces] : [],
    pendingApprovals: new Map(persisted.pendingApprovals ?? []),
    pendingPassports: new Map(persisted.pendingPassports ?? []),
    requestTexts,
    vault: {
      github_token: decryptedGithubToken || process.env.GITHUB_TOKEN || "",
      github_default_repo: defaultRepo,
      pagos_balance_cents:
        typeof persisted.vault?.pagos_balance_cents === "number"
          ? persisted.vault.pagos_balance_cents
          : 100000,
      pagos_spent_cents:
        typeof persisted.vault?.pagos_spent_cents === "number"
          ? persisted.vault.pagos_spent_cents
          : 0,
      mock_mode:
        typeof persisted.vault?.mock_mode === "boolean"
          ? persisted.vault.mock_mode
          : process.env.MOCK_MODE === "true",
    },
  };

  bindPersistingOAuthMaps(store);
  return store;
}

function persistStore(s: InternalStore): void {
  const adapter = getPersistenceAdapter();
  const snapshot = serializeStore(s, adapter);
  globalThis.__agentPassportRemoteUpdatedAt = snapshot.updated_at;
  adapter.save(snapshot);
}

/**
 * Synchronizes the in-process store with the shared remote Postgres database
 * (no-op when running locally with SQLite or memory persistence).
 * Call at the start of every serverless route handler / SSR page.
 */
export async function ensureStoreHydrated(options?: {
  force?: boolean;
}): Promise<void> {
  const adapter = getPersistenceAdapter();
  if (!adapter.loadRemote) return;

  const remote = await adapter.loadRemote();
  if (remote && remote.state?.root?.pubkey) {
    const localTs = globalThis.__agentPassportRemoteUpdatedAt ?? 0;
    if (
      !globalThis.__agentPassportStore ||
      !globalThis.__agentPassportRemoteLoaded ||
      options?.force ||
      remote.updatedAt > localTs
    ) {
      globalThis.__agentPassportStore = hydrateStore(remote.state, adapter);
      globalThis.__agentPassportRemoteUpdatedAt = remote.updatedAt;
      globalThis.__agentPassportRemoteLoaded = true;
    }
    return;
  }

  // First cold start against an empty remote DB: seed initial store & persist immediately
  // so all serverless instances converge on the same root/agent keys.
  if (!globalThis.__agentPassportStore) {
    const initial = createInitialStore();
    globalThis.__agentPassportStore = initial;
    persistStore(initial);
  } else if (!globalThis.__agentPassportRemoteLoaded) {
    persistStore(globalThis.__agentPassportStore);
  }
  globalThis.__agentPassportRemoteLoaded = true;
  await adapter.flushRemote?.();
}

/**
 * Awaits flushing any pending writes to the shared remote Postgres database.
 * Call before returning from any mutating serverless route handler.
 */
export async function flushStore(): Promise<void> {
  const adapter = getPersistenceAdapter();
  await adapter.flushRemote?.();
}

function createInitialStore(preserveToken?: string): InternalStore {
  const rootKeys = keypairFromEnv("ROOT_PRIVKEY") ?? generateAgentKeypair();
  const museKeys = keypairFromEnv("MUSE_PRIVKEY") ?? generateAgentKeypair();
  const grokKeys = keypairFromEnv("GROK_PRIVKEY") ?? generateAgentKeypair();
  const duetKeys = keypairFromEnv("DUET_PRIVKEY") ?? generateAgentKeypair();

  const defaultRepo =
    process.env.GITHUB_DEFAULT_REPO || "TobiasPerry/agent_passport";

  const roles = createDefaultRoles(defaultRepo);
  const humans = createDefaultHumans();

  const roleScope = (id: string): CapabilityScope => {
    const r = roles.get(id);
    return r
      ? {
          ...r.ceiling_scope,
          providers: [...r.ceiling_scope.providers],
          actions: [...r.ceiling_scope.actions],
          allowed_resources: [...r.ceiling_scope.allowed_resources],
        }
      : { ...EMPTY_CAPABILITY_SCOPE };
  };

  const agents = new Map<string, StoredAgent>([
    [
      "muse",
      {
        agent_id: "muse",
        display_name: "Muse — Dev & Ops Agent",
        pubkey: museKeys.pubkey,
        privkey: museKeys.privkey,
        role_id: "devops_ops",
        role_ids: ["devops_ops"],
        status: "ACTIVE",
        policy_version: 1,
        auth_method: "ed25519",
        ceiling_scope: roleScope("devops_ops"),
      },
    ],
    [
      "grok",
      {
        agent_id: "grok",
        display_name: "Grok — Research & Procurement",
        pubkey: grokKeys.pubkey,
        privkey: grokKeys.privkey,
        role_id: "procurement_buyer",
        role_ids: ["procurement_buyer"],
        status: "ACTIVE",
        policy_version: 1,
        auth_method: "ed25519",
        ceiling_scope: roleScope("procurement_buyer"),
      },
    ],
    [
      "duet",
      {
        agent_id: "duet",
        display_name: "Duet — Read-Only Assistant",
        pubkey: duetKeys.pubkey,
        privkey: duetKeys.privkey,
        role_id: "observer",
        role_ids: ["observer"],
        status: "ACTIVE",
        policy_version: 1,
        auth_method: "ed25519",
        ceiling_scope: roleScope("observer"),
      },
    ],
  ]);

  const store: InternalStore = {
    root: { principal: "tobias", ...rootKeys },
    roles,
    humans,
    agents,
    connectedCimdClients: new Map(),
    upstreamMcpServers: new Map(),
    oauth: createEmptyOAuthStore(),
    passports: new Map(),
    statusReasons: new Map(),
    passportUsage: new Map(),
    passportTaints: new Map(),
    serviceTokens: new Map(),
    seenNonces: new Map(),
    denialStrikes: new Map(),
    actionJournal: [],
    approvalVotes: new Map(),
    traces: [],
    pendingApprovals: new Map(),
    pendingPassports: new Map(),
    connectionKeys: new Map(),
    connectionActivity: new Map(),
    requestTexts: new Map(),
    vault: {
      github_token: preserveToken ?? process.env.GITHUB_TOKEN ?? "",
      github_default_repo: defaultRepo,
      pagos_balance_cents: 100000,
      pagos_spent_cents: 0,
      mock_mode: process.env.MOCK_MODE === "true",
    },
  };
  bindPersistingOAuthMaps(store);
  return store;
}

function getStore(): InternalStore {
  const adapter = getPersistenceAdapter();
  if (!globalThis.__agentPassportStore) {
    const loaded = adapter.load();
    if (loaded && loaded.root?.pubkey) {
      globalThis.__agentPassportStore = hydrateStore(loaded, adapter);
    } else {
      const initial = createInitialStore();
      globalThis.__agentPassportStore = initial;
      persistStore(initial);
    }
  }
  const s = globalThis.__agentPassportStore;
  if (!s.roles) s.roles = createDefaultRoles(s.vault.github_default_repo);
  if (!s.humans) s.humans = createDefaultHumans();
  if (!s.connectedCimdClients) s.connectedCimdClients = new Map();
  if (!s.upstreamMcpServers) s.upstreamMcpServers = new Map();
  if (!s.oauth) {
    s.oauth = createEmptyOAuthStore();
    bindPersistingOAuthMaps(s);
  }
  if (!(s.oauth.registeredClients instanceof PersistingMap)) {
    bindPersistingOAuthMaps(s);
  }
  if (!s.statusReasons) s.statusReasons = new Map();
  if (!s.passportUsage) s.passportUsage = new Map();
  if (!s.passportTaints) s.passportTaints = new Map();
  if (!s.serviceTokens) s.serviceTokens = new Map();
  if (!s.seenNonces) s.seenNonces = new Map();
  if (!s.denialStrikes) s.denialStrikes = new Map();
  if (!s.actionJournal) s.actionJournal = [];
  if (!s.approvalVotes) s.approvalVotes = new Map();
  if (!s.requestTexts) s.requestTexts = new Map();
  if (!s.pendingPassports) s.pendingPassports = new Map();
  if (!s.connectionKeys) s.connectionKeys = new Map();
  if (!s.connectionActivity) s.connectionActivity = new Map();
  scheduleFlush();
  return s;
}

// ----------------------------------------------------------------------------
// Persistence. The store above stays the synchronous working copy; a storage
// adapter (see storage.ts) is read once at start-up and written behind it.
// Several instances can share one storage (serverless): every write also
// changes a revision marker, and refreshFromStorage() reloads when another
// instance moved it. Call it before a request and flushStorage() after it.
// ponytail: each change rewrites the whole collection it touched, and two
// instances changing the same collection at the same moment is last writer
// wins. Per-record writes are the upgrade if that ever matters.
// ----------------------------------------------------------------------------

const FLUSH_DELAY_MS = 200;

const encodeState = (value: unknown): string =>
  JSON.stringify(value, (_key, v) =>
    v instanceof Map ? { $map: [...v] } : v instanceof Set ? { $set: [...v] } : v
  );

const decodeState = (raw: string): unknown =>
  JSON.parse(raw, (_key, v) => {
    if (v && typeof v === "object" && !Array.isArray(v)) {
      const keys = Object.keys(v);
      if (keys.length === 1 && keys[0] === "$map") return new Map(v.$map);
      if (keys.length === 1 && keys[0] === "$set") return new Set(v.$set);
    }
    return v;
  });

// Every read or write goes through getStore(), so this catches every change.
function scheduleFlush(): void {
  const p = globalThis.__agentPassportPersistence;
  if (!p || p.timer) return;
  p.timer = setTimeout(() => {
    p.timer = undefined;
    void flushStorage();
  }, FLUSH_DELAY_MS);
  p.timer.unref?.();
}

/** Writes every collection that changed since the last write. */
export function flushStorage(): Promise<void> {
  const p = globalThis.__agentPassportPersistence;
  if (!p) return Promise.resolve();
  p.writing = (p.writing ?? Promise.resolve()).then(async () => {
    // Read here, not above: a reset swaps the whole store for a new one.
    let changed = false;
    for (const [key, value] of Object.entries(globalThis.__agentPassportStore ?? {})) {
      const raw = encodeState(value);
      if (p.written.get(key) === raw) continue;
      try {
        await p.storage.set(key, raw);
        p.written.set(key, raw);
        changed = true;
      } catch (err) {
        console.error(
          `[agent-passport] could not save '${key}':`,
          err instanceof Error ? err.message : err
        );
      }
    }
    if (!changed) return;
    // Written after the collections: a reader that sees the new marker finds them all there.
    const rev = crypto.randomUUID();
    try {
      await p.storage.set(REV_KEY, rev);
      p.rev = rev;
    } catch (err) {
      console.error("[agent-passport] could not save the revision marker:", err instanceof Error ? err.message : err);
    }
  });
  return p.writing;
}

const REV_KEY = "__rev";

/** Copies what storage holds over the working store. Collections that did not change are left alone. */
async function loadFromStorage(p: Persistence): Promise<void> {
  const store = getStore() as unknown as Record<string, unknown>;
  const keys = Object.keys(store);
  const raws = await Promise.all(keys.map((key) => p.storage.get(key)));
  keys.forEach((key, i) => {
    const raw = raws[i];
    if (raw === null) return;
    // A signing key given in the environment is the authority's identity; it wins.
    if (key === "root" && process.env.ROOT_PRIVKEY) {
      if (raw === encodeState(store[key])) p.written.set(key, raw);
      return;
    }
    if (raw === p.written.get(key)) return;
    store[key] = decodeState(raw);
    p.written.set(key, raw);
  });
  const vault = getStore().vault;
  if (!vault.github_token) vault.github_token = process.env.GITHUB_TOKEN ?? "";
}

/**
 * Picks up what another instance saved to the same storage. One small read when nothing
 * changed. Returns true when the working store was reloaded.
 */
export async function refreshFromStorage(): Promise<boolean> {
  const p = globalThis.__agentPassportPersistence;
  if (!p) return false;
  await p.writing; // never reload over a write that is still going out
  const rev = await p.storage.get(REV_KEY);
  if (rev === null || rev === p.rev) return false;
  await loadFromStorage(p);
  p.rev = rev;
  return true;
}

/**
 * Loads whatever `storage` holds over the fresh store, then keeps it saved.
 * Call once at start-up, before serving requests (see createAgentPassport).
 */
export async function attachStorage(storage: PassportStorage): Promise<void> {
  const next: Persistence = { storage, written: new Map() };
  next.rev = (await storage.get(REV_KEY)) ?? undefined;
  await loadFromStorage(next);
  if (globalThis.__agentPassportPersistence?.timer) {
    clearTimeout(globalThis.__agentPassportPersistence.timer);
  }
  globalThis.__agentPassportPersistence = next;
  await flushStorage();
}

export function saveConnectionKey(keyHash: string, agentId: string): void {
  getStore().connectionKeys.set(keyHash, agentId);
}

export function agentForConnectionKey(keyHash: string): string | undefined {
  return getStore().connectionKeys.get(keyHash);
}

/** Every agent that holds at least one connection key. */
export function listConnectionKeyAgents(): string[] {
  return [...new Set(getStore().connectionKeys.values())];
}

/** When this agent last used its connection key, if it ever did. */
export function connectionSeenAt(agentId: string): number | undefined {
  return getStore().connectionActivity.get(agentId)?.seen_at;
}

/** Records that the agent just used its key. Kept coarse so a chatty agent does not cause a write per call. */
export function noteConnectionSeen(agentId: string, now = Date.now()): void {
  const s = getStore();
  const known = s.connectionActivity.get(agentId);
  if (known?.seen_at && now - known.seen_at < 60_000) return;
  s.connectionActivity.set(agentId, { ...known, seen_at: now });
}

/** A new key was made for the agent: it has not been used yet. */
export function forgetConnectionSeen(agentId: string): void {
  const s = getStore();
  const known = s.connectionActivity.get(agentId);
  if (known?.seen_at) s.connectionActivity.set(agentId, { ...known, seen_at: undefined });
}

/** The passport request (trace id) this agent made last, so it can ask how it went. */
export function connectionLastRequest(agentId: string): string | undefined {
  return getStore().connectionActivity.get(agentId)?.last_request;
}

export function noteConnectionRequest(agentId: string, traceId: string): void {
  const s = getStore();
  s.connectionActivity.set(agentId, { ...s.connectionActivity.get(agentId), last_request: traceId });
}

function maskToken(token: string): string {
  if (!token) return "NOT SET (MOCK)";
  if (token.length <= 8) return "••••";
  return `${token.slice(0, 4)}••••••${token.slice(-4)}`;
}

function hasAncestor(
  passport: AgentPassport,
  targetId: string,
  allPassports: Map<string, AgentPassport>
): boolean {
  const visited = new Set<string>();
  let current: AgentPassport | undefined = passport;

  while (current) {
    if (current.passport_id === targetId) return true;
    if (visited.has(current.passport_id)) break;
    visited.add(current.passport_id);

    if (current.parent_passport_id === targetId) return true;

    const nextFromStore: AgentPassport | undefined = current.parent_passport_id
      ? allPassports.get(current.parent_passport_id)
      : undefined;
    current = nextFromStore ?? current.parent_passport;
  }

  return false;
}

function syncEmbeddedStatuses(
  passport: AgentPassport,
  affectedIds: Set<string>,
  targetStatus: "REVOKED" | "QUARANTINED"
): void {
  const visited = new Set<string>();
  let current: AgentPassport | undefined = passport;

  while (current && !visited.has(current.passport_id)) {
    visited.add(current.passport_id);
    if (affectedIds.has(current.passport_id)) {
      if (!(targetStatus === "QUARANTINED" && current.status === "REVOKED")) {
        current.status = targetStatus;
      }
    }
    current = current.parent_passport;
  }
}

function cascadeStatusChange(
  passportId: string,
  targetStatus: "REVOKED" | "QUARANTINED",
  reason?: string
): string[] {
  const s = getStore();
  const candidateIds: string[] = [];

  if (s.passports.has(passportId)) {
    candidateIds.push(passportId);
  }

  for (const [id, passport] of s.passports.entries()) {
    if (id !== passportId && hasAncestor(passport, passportId, s.passports)) {
      candidateIds.push(id);
    }
  }

  if (candidateIds.length === 0) {
    return [];
  }

  const affectedIds: string[] = [];

  for (const id of candidateIds) {
    const p = s.passports.get(id);
    if (!p) continue;
    // Quarantine must never downgrade an already-REVOKED passport.
    if (targetStatus === "QUARANTINED" && p.status === "REVOKED") {
      continue;
    }
    p.status = targetStatus;
    affectedIds.push(id);
    if (reason) {
      s.statusReasons.set(
        id,
        id === passportId ? reason : `Cascaded from ${passportId}: ${reason}`
      );
    }
  }

  if (affectedIds.length === 0) {
    return [];
  }

  const affectedSet = new Set(affectedIds);

  // Keep embedded parent_passport copies consistent across the store.
  for (const passport of s.passports.values()) {
    syncEmbeddedStatuses(passport, affectedSet, targetStatus);
  }

  persistStore(s);
  return affectedIds;
}

function projectPassportForSnapshot(
  passport: AgentPassport,
  now: number,
  visited = new Set<string>()
): AgentPassport {
  if (visited.has(passport.passport_id)) {
    return { ...passport };
  }
  const nextVisited = new Set(visited);
  nextVisited.add(passport.passport_id);

  const effectiveStatus: PassportStatus =
    passport.status === "ACTIVE" && now >= passport.expires_at
      ? "EXPIRED"
      : passport.status;

  const projected: AgentPassport = {
    ...passport,
    status: effectiveStatus,
  };

  if (passport.parent_passport) {
    projected.parent_passport = projectPassportForSnapshot(
      passport.parent_passport,
      now,
      nextVisited
    );
  }

  return projected;
}

export function getRootKeys(): {
  principal: string;
  pubkey: string;
  privkey: string;
} {
  return getStore().root;
}

export function getStateSnapshot(): SystemStateSnapshot {
  const s = getStore();
  const now = Date.now();
  // Strip privkeys & raw github_token — NEVER expose secrets!
  const publicAgents: AgentProfile[] = Array.from(s.agents.values()).map(
    ({ privkey: _privkey, ...profile }) => profile
  );

  const usageRecord: Record<string, PassportUsage> = {};
  for (const [id, usage] of s.passportUsage.entries()) {
    usageRecord[id] = { ...usage };
  }

  return {
    root_principal: s.root.principal,
    root_pubkey: s.root.pubkey,
    vault: {
      github_connected: Boolean(s.vault.github_token) && !s.vault.mock_mode,
      github_token_masked: s.vault.mock_mode
        ? "MOCK MODE"
        : maskToken(s.vault.github_token),
      github_default_repo: s.vault.github_default_repo,
      pagos_balance_cents: s.vault.pagos_balance_cents,
      pagos_spent_cents: s.vault.pagos_spent_cents,
      mock_mode: s.vault.mock_mode,
      connected_services: {
        github: Boolean(s.vault.github_token) && !s.vault.mock_mode,
        slack: Boolean(getServiceToken("slack")),
        linear: Boolean(getServiceToken("linear")),
        vercel: Boolean(getServiceToken("vercel")),
        pagos: true,
      },
    },
    agents: publicAgents,
    passports: Array.from(s.passports.values()).map((p) =>
      projectPassportForSnapshot(p, now)
    ),
    traces: [...s.traces],
    pending_approval_trace_ids: [...s.pendingApprovals.keys(), ...s.pendingPassports.keys()],
    passport_usage: usageRecord,
    tainted_passport_ids: Array.from(s.passportTaints.keys()),
    catalog: listCatalogActions(),
    roles: Array.from(s.roles.values()),
    humans: Array.from(s.humans.values()),
    connected_cimd_clients: Array.from(s.connectedCimdClients.values()),
    upstream_mcp_servers: Array.from(s.upstreamMcpServers.values()).map(
      toUpstreamMcpSummary
    ),
  };
}

function readAllowedUpstreamEnvSecret(secretEnv?: string): string {
  if (!secretEnv || !secretEnv.startsWith("AP_UPSTREAM_SECRET_")) {
    return "";
  }
  return process.env[secretEnv]?.trim() ?? "";
}

export function toUpstreamMcpSummary(
  server: StoredUpstreamMcpServer
): UpstreamMcpServerSummary {
  const effectiveSecret =
    server.auth_header || readAllowedUpstreamEnvSecret(server.secret_env);
  return {
    upstream_id: server.upstream_id,
    display_name: server.display_name,
    url: server.url,
    domain: server.domain,
    auth_header_name: server.auth_header_name || "Authorization",
    ...(server.secret_env ? { secret_env: server.secret_env } : {}),
    has_auth_header: Boolean(effectiveSecret),
    auth_header_masked: effectiveSecret
      ? maskToken(effectiveSecret)
      : server.secret_env
        ? `ENV:${server.secret_env} (unset)`
        : "NONE",
    allowed_tools: [...server.allowed_tools],
    blocked_tools: [...server.blocked_tools],
    discovered_tools: server.discovered_tools.map((t) => ({ ...t })),
    last_synced_at: server.last_synced_at,
    enabled: server.enabled,
    kind: server.kind ?? "mcp",
    auth: server.oauth ? "oauth" : effectiveSecret ? "key" : "none",
    ...(server.oauth
      ? { oauth_connected: Boolean(server.oauth.access_token) }
      : {}),
  };
}

export function listUpstreamMcpServers(): UpstreamMcpServerSummary[] {
  return Array.from(getStore().upstreamMcpServers.values()).map(
    toUpstreamMcpSummary
  );
}

export function getStoredUpstreamMcpServer(
  upstreamId: string
): StoredUpstreamMcpServer | undefined {
  return getStore().upstreamMcpServers.get(upstreamId);
}

/** Server-only: includes secrets and tokens. */
export function listStoredUpstreamMcpServers(): StoredUpstreamMcpServer[] {
  return Array.from(getStore().upstreamMcpServers.values());
}

export function upsertUpstreamMcpServer(
  server: StoredUpstreamMcpServer
): UpstreamMcpServerSummary {
  const s = getStore();
  s.upstreamMcpServers.set(server.upstream_id, server);
  persistStore(s);
  return toUpstreamMcpSummary(server);
}

export function deleteUpstreamMcpServer(upstreamId: string): boolean {
  const s = getStore();
  const deleted = s.upstreamMcpServers.delete(upstreamId);
  if (deleted) {
    persistStore(s);
  }
  return deleted;
}

export function listAllUpstreamSecrets(): string[] {
  const secrets: string[] = [];
  for (const s of getStore().upstreamMcpServers.values()) {
    const val = s.auth_header || readAllowedUpstreamEnvSecret(s.secret_env);
    if (val) {
      secrets.push(val);
      // Also guard bare token if stored as "Bearer <token>"
      const bearer = /^Bearer\s+(.+)$/i.exec(val.trim());
      if (bearer?.[1]) secrets.push(bearer[1].trim());
    }
    for (const token of [
      s.oauth?.access_token,
      s.oauth?.refresh_token,
      s.oauth?.client_secret,
    ]) {
      if (token) secrets.push(token);
    }
  }
  return secrets;
}

function syncAgentFromRoles(agent: StoredAgent, roles: ReadonlyMap<string, AgentRole>): void {
  const roleIds = getAgentRoleIds(agent);
  if (roleIds.length === 0) return;

  const effective = effectivePermissionsOf(agent, roles);
  // Limits a person set for this agent stay as they are when its role is edited.
  if (!agent.ceiling_custom) agent.ceiling_scope = effective.ceiling_scope;
  agent.role_ids = roleIds;
  const primaryGrant = roleIds.find((id) => {
    const r = roles.get(id);
    return r && (r.mode ?? "grant") === "grant";
  });
  agent.role_id = primaryGrant ?? roleIds[0];
}

function syncAgentsBoundToRole(roleId: string): void {
  const s = getStore();
  for (const agent of s.agents.values()) {
    const bound = getAgentRoleIds(agent);
    if (bound.includes(roleId)) {
      syncAgentFromRoles(agent, s.roles);
      agent.policy_version = (agent.policy_version ?? 1) + 1;
    }
  }
}

export function listRoles(): AgentRole[] {
  return Array.from(getStore().roles.values());
}

export function getRole(roleId: string): AgentRole | undefined {
  return getStore().roles.get(roleId);
}

export function upsertRole(role: AgentRole): AgentRole {
  const s = getStore();
  const existing = s.roles.get(role.role_id);
  const nextVersion = existing
    ? Math.max((existing.version ?? 1) + 1, role.version ?? 1)
    : role.version ?? 1;
  const normalized: AgentRole = {
    ...role,
    mode: role.mode ?? "grant",
    active: role.active ?? true,
    version: nextVersion,
    revoked_before_version:
      role.revoked_before_version ?? existing?.revoked_before_version ?? 0,
  };
  s.roles.set(normalized.role_id, normalized);
  syncAgentsBoundToRole(normalized.role_id);
  persistStore(s);
  return normalized;
}

export function createCustomRole(input: CreateCustomRoleInput): AgentRole {
  const s = getStore();
  const mode = input.mode ?? "grant";
  const ceilingScope: CapabilityScope = input.ceiling_scope ?? {
    ...EMPTY_CAPABILITY_SCOPE,
    ...(input.scope_restrictions ?? {}),
    providers: input.scope_restrictions?.providers ?? [],
    actions: input.scope_restrictions?.actions ?? [],
    allowed_resources: input.scope_restrictions?.allowed_resources ?? [],
    max_spend_cents: input.scope_restrictions?.max_spend_cents ?? 0,
  };

  const role: AgentRole = {
    role_id: input.role_id.trim(),
    display_name: input.display_name.trim(),
    description: input.description.trim(),
    autonomy_level: input.autonomy_level,
    mode,
    principal_types: input.principal_types ?? ["agent", "sub_agent"],
    capabilities: input.capabilities,
    denied_capabilities: input.denied_capabilities,
    ceiling_scope: ceilingScope,
    scope_restrictions:
      mode === "restrict"
        ? input.scope_restrictions ?? input.ceiling_scope
        : input.scope_restrictions,
    allowed_child_roles: input.allowed_child_roles ?? [],
    max_delegation_depth: input.max_delegation_depth ?? 0,
    max_ttl_seconds: input.max_ttl_seconds ?? 1800,
    semantic_risk_threshold: input.semantic_risk_threshold ?? 55,
    active: input.active ?? true,
    version: (s.roles.get(input.role_id.trim())?.version ?? 0) + 1,
    revoked_before_version:
      s.roles.get(input.role_id.trim())?.revoked_before_version ?? 0,
    is_custom: true,
  };

  return upsertRole(role);
}

export function updateCustomRole(
  roleId: string,
  patch: UpdateCustomRoleInput
): AgentRole | undefined {
  const s = getStore();
  const existing = s.roles.get(roleId);
  if (!existing) return undefined;

  const nextVersion = (existing.version ?? 1) + 1;
  const mergeOptionalScope = <T extends Record<string, unknown>>(
    base: T,
    patchObj: Record<string, unknown>
  ): T => {
    const merged: Record<string, unknown> = { ...base };
    for (const [k, v] of Object.entries(patchObj)) {
      if (v === null || v === undefined) {
        delete merged[k];
      } else {
        merged[k] = v;
      }
    }
    return merged as T;
  };

  const nextScope: CapabilityScope = patch.ceiling_scope
    ? mergeOptionalScope(
        existing.ceiling_scope as unknown as Record<string, unknown>,
        patch.ceiling_scope as unknown as Record<string, unknown>
      ) as unknown as CapabilityScope
    : existing.ceiling_scope;

  const nextRestrictions =
    patch.scope_restrictions !== undefined
      ? (mergeOptionalScope(
          (existing.scope_restrictions ?? {}) as Record<string, unknown>,
          patch.scope_restrictions as Record<string, unknown>
        ) as Partial<CapabilityScope>)
      : existing.scope_restrictions;

  const updated: AgentRole = {
    ...existing,
    display_name: patch.display_name ?? existing.display_name,
    description: patch.description ?? existing.description,
    mode: patch.mode ?? existing.mode ?? "grant",
    autonomy_level: patch.autonomy_level ?? existing.autonomy_level,
    principal_types: patch.principal_types ?? existing.principal_types,
    capabilities: patch.capabilities ?? existing.capabilities,
    denied_capabilities:
      patch.denied_capabilities ?? existing.denied_capabilities,
    ceiling_scope: nextScope,
    scope_restrictions: nextRestrictions,
    allowed_child_roles:
      patch.allowed_child_roles ?? existing.allowed_child_roles,
    max_delegation_depth:
      patch.max_delegation_depth ?? existing.max_delegation_depth,
    max_ttl_seconds: patch.max_ttl_seconds ?? existing.max_ttl_seconds,
    semantic_risk_threshold:
      patch.semantic_risk_threshold ?? existing.semantic_risk_threshold,
    active: patch.active ?? existing.active ?? true,
    version: nextVersion,
    revoked_before_version: patch.invalidate_existing_passports
      ? nextVersion
      : existing.revoked_before_version ?? 0,
  };

  s.roles.set(roleId, updated);
  syncAgentsBoundToRole(roleId);
  persistStore(s);
  return updated;
}

export function setRoleActive(
  roleId: string,
  active: boolean
): AgentRole | undefined {
  return updateCustomRole(roleId, {
    active,
    invalidate_existing_passports: !active,
  });
}

export function deleteRole(roleId: string): boolean {
  const s = getStore();
  const role = s.roles.get(roleId);
  if (!role) return false;
  s.roles.delete(roleId);
  for (const agent of s.agents.values()) {
    const current = getAgentRoleIds(agent);
    if (current.includes(roleId)) {
      const remaining = current.filter((id) => id !== roleId);
      agent.role_ids = remaining;
      agent.role_id = remaining[0];
      // Taking away what a role grants also takes away limits that were set on top of it.
      if ((role.mode ?? "grant") === "grant" || remaining.length === 0) agent.ceiling_custom = false;
      if (remaining.length > 0) {
        syncAgentFromRoles(agent, s.roles);
      } else {
        agent.ceiling_scope = { ...EMPTY_CAPABILITY_SCOPE };
      }
      agent.policy_version = (agent.policy_version ?? 1) + 1;
    }
  }
  persistStore(s);
  return true;
}

export function listHumans(): HumanPrincipal[] {
  return Array.from(getStore().humans.values());
}

export function getHuman(principalId: string): HumanPrincipal | undefined {
  return getStore().humans.get(principalId);
}

export function getRolesMap(): ReadonlyMap<string, AgentRole> {
  return getStore().roles;
}

export function getAgentEffectivePermissions(
  agentId: string
): EffectivePermissions | undefined {
  const s = getStore();
  const agent = s.agents.get(agentId);
  if (!agent) return undefined;
  return effectivePermissionsOf(agent, s.roles);
}

export function assignAgentRoles(
  agentId: string,
  input: AssignAgentRolesInput
): { ok: true; agent: StoredAgent; effective: EffectivePermissions } | { ok: false; error: string } {
  const s = getStore();
  const agent = s.agents.get(agentId);
  if (!agent) {
    return { ok: false, error: `Agent '${agentId}' not found` };
  }

  let nextRoles = input.role_ids !== undefined
    ? [...input.role_ids]
    : getAgentRoleIds(agent);

  if (input.attach && input.attach.length > 0) {
    for (const r of input.attach) {
      if (!nextRoles.includes(r)) nextRoles.push(r);
    }
  }
  if (input.detach && input.detach.length > 0) {
    const removeSet = new Set(input.detach);
    nextRoles = nextRoles.filter((r) => !removeSet.has(r));
  }

  const unknown = nextRoles.filter((id) => !s.roles.has(id));
  if (unknown.length > 0) {
    return {
      ok: false,
      error: `Unknown role(s): ${unknown.join(", ")}`,
    };
  }

  if (input.status !== undefined) {
    agent.status = input.status;
  }
  if (input.ceiling_override !== undefined) {
    agent.ceiling_override =
      input.ceiling_override === null ? undefined : input.ceiling_override;
  }

  const onlyGuardrailToggle =
    input.role_ids === undefined &&
    agent.ceiling_custom === true &&
    [...(input.attach ?? []), ...(input.detach ?? [])].every(
      (id) => s.roles.get(id)?.mode === "restrict"
    );

  agent.role_ids = nextRoles;
  agent.role_id =
    nextRoles.find((id) => (s.roles.get(id)?.mode ?? "grant") === "grant") ??
    nextRoles[0];
  if (!onlyGuardrailToggle) {
    agent.ceiling_custom = false;
    if (nextRoles.length > 0) {
      syncAgentFromRoles(agent, s.roles);
    } else {
      agent.ceiling_scope = { ...EMPTY_CAPABILITY_SCOPE };
    }
  }
  agent.policy_version = (agent.policy_version ?? 1) + 1;

  const effective = effectivePermissionsOf(agent, s.roles);
  persistStore(s);

  return { ok: true, agent, effective };
}

export function attachRoleToAgent(agentId: string, roleId: string) {
  return assignAgentRoles(agentId, { attach: [roleId] });
}

export function detachRoleFromAgent(agentId: string, roleId: string) {
  return assignAgentRoles(agentId, { detach: [roleId] });
}

export function setAgentStatus(
  agentId: string,
  status: AgentStatus
): StoredAgent | undefined {
  const s = getStore();
  const agent = s.agents.get(agentId);
  if (!agent) return undefined;
  agent.status = status;
  agent.policy_version = (agent.policy_version ?? 1) + 1;
  persistStore(s);
  return agent;
}

/**
 * Removes an agent for good: its passports are revoked (helpers' ones with them), what it was
 * waiting on is dropped, and every credential it could sign in with stops working. Passports and
 * the log stay, so the record of what it did is intact.
 */
export function removeAgent(
  agentId: string
): { ok: true; revoked_ids: string[] } | { ok: false; error: string } {
  const s = getStore();
  if (!s.agents.has(agentId)) return { ok: false, error: `Agent '${agentId}' not found` };

  const revoked_ids: string[] = [];
  for (const p of [...s.passports.values()]) {
    if (p.subject_agent_id === agentId && p.status === "ACTIVE") {
      revoked_ids.push(...cascadeStatusChange(p.passport_id, "REVOKED", `Agent '${agentId}' was removed`));
    }
  }
  for (const [traceId, draft] of s.pendingPassports) {
    if (draft.agent_id === agentId) s.pendingPassports.delete(traceId);
  }
  for (const [traceId, request] of s.pendingApprovals) {
    if (request.passport.subject_agent_id === agentId) s.pendingApprovals.delete(traceId);
  }
  for (const [hash, holder] of s.connectionKeys) {
    if (holder === agentId) s.connectionKeys.delete(hash);
  }
  s.connectionActivity.delete(agentId);
  for (const [clientId, client] of s.connectedCimdClients) {
    if (client.agent_id === agentId) s.connectedCimdClients.delete(clientId);
  }
  for (const tokens of [s.oauth.authCodes, s.oauth.accessTokens, s.oauth.refreshTokens]) {
    for (const [key, token] of tokens as Map<string, { agent_id: string }>) {
      if (token.agent_id === agentId) tokens.delete(key);
    }
  }
  s.agents.delete(agentId);
  return { ok: true, revoked_ids };
}

export function listConnectedCimdClients(): ConnectedCimdClient[] {
  return Array.from(getStore().connectedCimdClients.values());
}

export function upsertCimdAgent(input: {
  client_id: string;
  client_name: string;
  domain: string;
  role_id: string;
  auth_method: "none" | "private_key_jwt";
  ceiling_scope: CapabilityScope;
  pubkey?: string;
}): StoredAgent {
  const s = getStore();
  // Deterministic readable agent_id derived from CIMD client_id URL
  const hash = crypto
    .createHash("sha256")
    .update(input.client_id)
    .digest("hex")
    .slice(0, 8);
  const slug = input.domain
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 24);
  const agentId = `cimd:${slug || "client"}-${hash}`;

  const existing = s.agents.get(agentId);
  const generatedKeys = existing
    ? { pubkey: existing.pubkey, privkey: existing.privkey }
    : input.pubkey
      ? { pubkey: input.pubkey, privkey: "" }
      : generateAgentKeypair();

  const existingGuardrails = existing
    ? getAgentRoleIds(existing).filter((id) => s.roles.get(id)?.mode === "restrict")
    : [];
  const mergedRoleIds = Array.from(new Set([input.role_id, ...existingGuardrails]));

  // Connecting again must not drop what a person set for this agent.
  const keepLimits = existing?.ceiling_custom === true && existing.role_id === input.role_id;

  const agent: StoredAgent = {
    agent_id: agentId,
    display_name: `${input.client_name} (${input.domain})`,
    pubkey: input.pubkey ?? generatedKeys.pubkey,
    privkey: input.pubkey ? "" : generatedKeys.privkey,
    ceiling_scope: keepLimits ? existing.ceiling_scope : input.ceiling_scope,
    ceiling_custom: keepLimits || undefined,
    house_rules: existing?.house_rules,
    role_id: input.role_id,
    role_ids: mergedRoleIds,
    status: existing?.status ?? "ACTIVE",
    policy_version: existing?.policy_version ?? 1,
    ceiling_override: existing?.ceiling_override,
    cimd_client_id: input.client_id,
    auth_method:
      input.auth_method === "private_key_jwt"
        ? "cimd_private_key_jwt"
        : "cimd_pkce",
  };
  if (existingGuardrails.length > 0 || existing?.ceiling_override) {
    syncAgentFromRoles(agent, s.roles);
  }
  s.agents.set(agentId, agent);

  s.connectedCimdClients.set(input.client_id, {
    client_id: input.client_id,
    client_name: input.client_name,
    domain: input.domain,
    agent_id: agentId,
    role_id: input.role_id,
    auth_method: input.auth_method,
    verified_at: Date.now(),
  });

  persistStore(s);
  return agent;
}

export function getStoredAgentByClientId(
  clientId: string
): StoredAgent | undefined {
  for (const agent of getStore().agents.values()) {
    if (agent.cimd_client_id === clientId) {
      return agent;
    }
  }
  return undefined;
}

export function getOAuthStore(): OAuthRuntimeStore {
  return getStore().oauth;
}

export function getStoredAgent(agentId: string): StoredAgent | undefined {
  return getStore().agents.get(agentId);
}

export function registerAgent(input: CreateAgentInput): {
  ok: true;
  agent: AgentProfile;
  generated_privkey?: string;
} | {
  ok: false;
  error: string;
} {
  const s = getStore();
  const id = input.agent_id.trim().toLowerCase();
  if (s.agents.has(id)) {
    return { ok: false, error: `Agent '${id}' already exists` };
  }

  const roleId = input.role_id ?? "observer";
  const role = s.roles.get(roleId);
  if (input.role_id && !role) {
    return { ok: false, error: `Unknown role '${input.role_id}'` };
  }

  let pubkey = input.pubkey?.trim() ?? "";
  let privkey = "";
  let generatedPrivkey: string | undefined;
  if (!pubkey) {
    const keys = generateAgentKeypair();
    pubkey = keys.pubkey;
    privkey = keys.privkey;
    generatedPrivkey = keys.privkey;
  }

  const ceilingScope: CapabilityScope =
    input.ceiling_scope ??
    (role
      ? {
          ...role.ceiling_scope,
          providers: [...role.ceiling_scope.providers],
          actions: [...role.ceiling_scope.actions],
          allowed_resources: [...role.ceiling_scope.allowed_resources],
        }
      : { ...EMPTY_CAPABILITY_SCOPE });

  const cleanRules = Array.from(
    new Set(
      (input.house_rules ?? [])
        .map((r) => r.trim().replace(/\s+/g, " "))
        .filter(Boolean)
    )
  );

  const stored: StoredAgent = {
    agent_id: id,
    display_name: input.display_name.trim(),
    pubkey,
    privkey,
    role_id: role?.role_id,
    role_ids: role ? [role.role_id] : [],
    status: "ACTIVE",
    policy_version: 1,
    auth_method: "ed25519",
    ceiling_scope: ceilingScope,
    ceiling_custom: Boolean(input.ceiling_scope),
    ...(cleanRules.length > 0 ? { house_rules: cleanRules } : {}),
  };
  s.agents.set(id, stored);
  persistStore(s);

  const { privkey: _priv, ...publicProfile } = stored;
  return {
    ok: true,
    agent: publicProfile,
    ...(generatedPrivkey ? { generated_privkey: generatedPrivkey } : {}),
  };
}

export function updateAgentHouseRules(
  agentId: string,
  houseRules: readonly string[]
): StoredAgent | undefined {
  const s = getStore();
  const agent = s.agents.get(agentId);
  if (!agent) return undefined;
  const cleaned = Array.from(
    new Set(
      houseRules
        .map((r) => r.trim().replace(/\s+/g, " "))
        .filter(Boolean)
    )
  );
  agent.house_rules = cleaned;
  agent.policy_version = (agent.policy_version ?? 1) + 1;
  persistStore(s);
  return agent;
}

export function registerSubAgent(
  subAgentId: string,
  displayName: string,
  ceiling: CapabilityScope,
  roleIds?: string[],
  pubkey?: string
): StoredAgent {
  const s = getStore();
  const existing = s.agents.get(subAgentId);
  const resolvedRoles =
    roleIds && roleIds.length > 0 ? roleIds : ["ephemeral_worker"];
  if (existing) {
    existing.ceiling_scope = ceiling;
    existing.ceiling_override = ceiling;
    if (pubkey?.trim()) {
      existing.pubkey = pubkey.trim();
      existing.privkey = "";
    }
    if (roleIds && roleIds.length > 0) {
      existing.role_ids = roleIds;
      existing.role_id = roleIds[0];
    }
    persistStore(s);
    return existing;
  }
  const hasExternalKey = Boolean(pubkey?.trim());
  const keys = hasExternalKey
    ? { pubkey: pubkey!.trim(), privkey: "" }
    : generateAgentKeypair();
  const agent: StoredAgent = {
    agent_id: subAgentId,
    display_name: displayName,
    pubkey: keys.pubkey,
    privkey: keys.privkey,
    ceiling_scope: ceiling,
    ceiling_override: ceiling,
    role_id: resolvedRoles[0],
    role_ids: resolvedRoles,
    status: "ACTIVE",
    policy_version: 1,
    is_sub_agent: true,
  };
  s.agents.set(subAgentId, agent);
  persistStore(s);
  return agent;
}

export function savePassport(passport: AgentPassport): void {
  const s = getStore();
  s.passports.set(passport.passport_id, passport);
  persistStore(s);
}

export function getPassport(passportId: string): AgentPassport | undefined {
  return getStore().passports.get(passportId);
}

export function revokePassport(
  passportId: string,
  reason?: string
): { revoked_ids: string[] } {
  const revoked_ids = cascadeStatusChange(passportId, "REVOKED", reason);
  return { revoked_ids };
}

export function quarantinePassport(
  passportId: string,
  reason: string
): { quarantined_ids: string[] } {
  const quarantined_ids = cascadeStatusChange(passportId, "QUARANTINED", reason);
  return { quarantined_ids };
}

export function isChainActive(passport: AgentPassport): {
  active: boolean;
  status: PassportStatus;
  reason?: string;
} {
  const s = getStore();
  const now = Date.now();
  const visited = new Set<string>();

  let current: AgentPassport | undefined = passport;
  let hop = 0;

  while (current) {
    if (visited.has(current.passport_id)) {
      return {
        active: false,
        status: "REVOKED",
        reason: `Cycle detected in passport chain at '${current.passport_id}'`,
      };
    }
    visited.add(current.passport_id);

    const label =
      hop === 0
        ? `Passport '${current.passport_id}'`
        : `Ancestor passport '${current.passport_id}'`;

    const stored = s.passports.get(current.passport_id);

    // 1. Check authoritative store status first, then embedded status
    if (stored && stored.status !== "ACTIVE") {
      const detail = s.statusReasons.get(current.passport_id);
      return {
        active: false,
        status: stored.status,
        reason: detail
          ? `${label} is ${stored.status} (${detail})`
          : `${label} is ${stored.status}`,
      };
    }

    if (current.status !== "ACTIVE") {
      return {
        active: false,
        status: current.status,
        reason: `${label} is ${current.status}`,
      };
    }

    // 2. Check expiration & idle TTL at every hop
    const effectiveExpiresAt = stored
      ? Math.min(stored.expires_at, current.expires_at)
      : current.expires_at;

    if (!Number.isFinite(effectiveExpiresAt) || now >= effectiveExpiresAt) {
      return {
        active: false,
        status: "EXPIRED",
        reason: `${label} has expired`,
      };
    }

    const idleTtlSeconds =
      stored?.scope.idle_ttl_seconds !== undefined &&
      current.scope.idle_ttl_seconds !== undefined
        ? Math.min(stored.scope.idle_ttl_seconds, current.scope.idle_ttl_seconds)
        : stored?.scope.idle_ttl_seconds ?? current.scope.idle_ttl_seconds;

    if (idleTtlSeconds !== undefined && idleTtlSeconds > 0) {
      const usage = s.passportUsage.get(current.passport_id);
      const lastActivity = usage?.last_used_at ?? current.issued_at;
      if (now - lastActivity > idleTtlSeconds * 1000) {
        return {
          active: false,
          status: "EXPIRED",
          reason: `${label} exceeded idle TTL (${idleTtlSeconds}s)`,
        };
      }
    }

    // 3. Advance to parent via both parent_passport_id (store lookup) and embedded parent_passport
    const parentId: string | undefined =
      current.parent_passport_id ?? stored?.parent_passport_id;
    const storedParent: AgentPassport | undefined = parentId
      ? s.passports.get(parentId)
      : undefined;

    if (storedParent && storedParent.status !== "ACTIVE") {
      const detail = s.statusReasons.get(storedParent.passport_id);
      return {
        active: false,
        status: storedParent.status,
        reason: detail
          ? `Ancestor passport '${storedParent.passport_id}' is ${storedParent.status} (${detail})`
          : `Ancestor passport '${storedParent.passport_id}' is ${storedParent.status}`,
      };
    }

    current =
      current.parent_passport ?? storedParent ?? stored?.parent_passport;
    hop += 1;
  }

  return { active: true, status: "ACTIVE" };
}

/**
 * Signs the event and links it to the one before. `requestText` is exactly what was asked: it is
 * kept out of the public snapshot, since it can hold whatever the agent tried to send.
 * ponytail: the log lives in memory and grows until a restart. Move it to a database to keep it.
 */
export function appendTrace(trace: TraceEvent, requestText?: string): void {
  const s = getStore();
  Object.assign(trace, sealEvent(trace, s.traces[0], s.root.privkey));
  s.traces.unshift(trace);
  if (requestText) s.requestTexts.set(trace.trace_id, requestText);
  persistStore(s);
}

export function getRequestText(traceId: string): string | undefined {
  return getStore().requestTexts.get(traceId);
}

/** A passport the Chief would issue, waiting for a person because it can spend. */
export interface PendingPassport {
  agent_id: string;
  task: string;
  scope: CapabilityScope;
  ttl_seconds: number;
  reasoning: string;
}

export function savePendingPassport(traceId: string, draft: PendingPassport): void {
  const s = getStore();
  s.pendingPassports.set(traceId, draft);
  persistStore(s);
}

export function getPendingPassport(traceId: string): PendingPassport | undefined {
  return getStore().pendingPassports.get(traceId);
}

export function dropPendingPassport(traceId: string): void {
  const s = getStore();
  s.pendingPassports.delete(traceId);
  s.approvalVotes.delete(traceId);
  persistStore(s);
}

export function savePendingApproval(
  traceId: string,
  req: ExecutionRequest
): void {
  const s = getStore();
  s.pendingApprovals.set(traceId, req);
  persistStore(s);
}

export function getPendingApproval(traceId: string): ExecutionRequest | undefined {
  return getStore().pendingApprovals.get(traceId);
}

export function popPendingApproval(
  traceId: string
): ExecutionRequest | undefined {
  const s = getStore();
  const req = s.pendingApprovals.get(traceId);
  if (req) {
    s.pendingApprovals.delete(traceId);
    s.approvalVotes.delete(traceId);
    persistStore(s);
  }
  return req;
}

export function recordApprovalVote(
  traceId: string,
  approverId: string,
  requiredApprovals = 1
): {
  approved_count: number;
  required: number;
  quorum_met: boolean;
  approvers: string[];
} {
  const s = getStore();
  const required = Math.max(1, Math.floor(requiredApprovals));
  let votes = s.approvalVotes.get(traceId);
  if (!votes) {
    votes = new Set<string>();
    s.approvalVotes.set(traceId, votes);
  }
  votes.add(approverId);
  persistStore(s);
  const approvers = Array.from(votes);
  return {
    approved_count: approvers.length,
    required,
    quorum_met: approvers.length >= required,
    approvers,
  };
}

export function getPassportUsage(passportId: string): PassportUsage {
  const existing = getStore().passportUsage.get(passportId);
  if (!existing) {
    return { calls: 0, spent_cents: 0 };
  }
  return { ...existing };
}

/**
 * Records a completed execution against `passport` AND every ancestor in its
 * delegation chain so sub-agents cannot split spend or calls across siblings
 * to exceed an ancestor's cumulative limits.
 */
export function recordPassportUsage(
  passport: AgentPassport,
  amountCents = 0
): void {
  const s = getStore();
  const now = Date.now();
  const spend = Number.isFinite(amountCents) && amountCents > 0
    ? Math.floor(amountCents)
    : 0;
  const visited = new Set<string>();

  let current: AgentPassport | undefined = passport;
  while (current && !visited.has(current.passport_id)) {
    visited.add(current.passport_id);
    const prev = s.passportUsage.get(current.passport_id) ?? {
      calls: 0,
      spent_cents: 0,
    };
    s.passportUsage.set(current.passport_id, {
      calls: prev.calls + 1,
      spent_cents: prev.spent_cents + spend,
      last_used_at: now,
    });

    const parentId: string | undefined = current.parent_passport_id;
    const storedParent: AgentPassport | undefined = parentId
      ? s.passports.get(parentId)
      : undefined;
    current = current.parent_passport ?? storedParent;
  }
  persistStore(s);
}

/** Undoes recordPassportUsage when the action it reserved for failed. */
export function releasePassportUsage(passport: AgentPassport, amountCents = 0): void {
  const s = getStore();
  for (let p: AgentPassport | undefined = passport; p; p = p.parent_passport) {
    const u = s.passportUsage.get(p.passport_id);
    if (u) {
      u.calls = Math.max(0, u.calls - 1);
      u.spent_cents = Math.max(0, u.spent_cents - amountCents);
    }
  }
  persistStore(s);
}

/**
 * Replay protection: validates optional `requestTimestampMs` skew and ensures
 * `nonce` has never been seen within the replay window.
 */
export function consumeNonce(
  nonce: string,
  requestTimestampMs?: number,
  maxSkewMs = DEFAULT_MAX_CLOCK_SKEW_MS
): { ok: boolean; reason?: string } {
  const s = getStore();
  const now = Date.now();

  if (requestTimestampMs !== undefined) {
    if (!Number.isFinite(requestTimestampMs)) {
      return { ok: false, reason: "Invalid request_timestamp" };
    }
    const skew = Math.abs(now - requestTimestampMs);
    if (skew > maxSkewMs) {
      return {
        ok: false,
        reason: `Request timestamp outside allowed ±${Math.round(maxSkewMs / 1000)}s replay window`,
      };
    }
  }

  // Prune expired nonces opportunistically
  for (const [key, seenAt] of s.seenNonces.entries()) {
    if (now - seenAt > NONCE_TTL_MS) {
      s.seenNonces.delete(key);
    }
  }

  const trimmed = nonce.trim();
  if (!trimmed) {
    return { ok: false, reason: "Empty request nonce" };
  }
  if (s.seenNonces.has(trimmed)) {
    return {
      ok: false,
      reason: `Replay detected: nonce '${trimmed}' was already used`,
    };
  }

  s.seenNonces.set(trimmed, now);
  persistStore(s);
  return { ok: true };
}

/**
 * Tracks repeated Layer 1 policy denials for a passport within a sliding window.
 * Automatically quarantines the passport subtree once strikes reach `threshold`.
 */
export function recordDenialStrike(
  passportId: string,
  reason: string,
  options?: { threshold?: number; windowMs?: number }
): {
  strikes: number;
  auto_quarantined: boolean;
  quarantined_ids: string[];
} {
  const s = getStore();
  const now = Date.now();
  const threshold = Math.max(1, options?.threshold ?? DEFAULT_STRIKE_THRESHOLD);
  const windowMs = Math.max(1000, options?.windowMs ?? DEFAULT_STRIKE_WINDOW_MS);

  const prev = s.denialStrikes.get(passportId) ?? [];
  const recent = prev.filter((ts) => now - ts <= windowMs);
  recent.push(now);
  s.denialStrikes.set(passportId, recent);

  const stored = s.passports.get(passportId);
  if (recent.length >= threshold && stored && stored.status === "ACTIVE") {
    const { quarantined_ids } = quarantinePassport(
      passportId,
      `Auto-quarantined after ${recent.length} policy denials (${reason})`
    );
    return {
      strikes: recent.length,
      auto_quarantined: quarantined_ids.length > 0,
      quarantined_ids,
    };
  }

  persistStore(s);
  return {
    strikes: recent.length,
    auto_quarantined: false,
    quarantined_ids: [],
  };
}

export function recordActionJournal(
  entry: Omit<ActionJournalEntry, "entry_id" | "rolled_back">
): ActionJournalEntry {
  const s = getStore();
  const full: ActionJournalEntry = {
    ...entry,
    entry_id: `act_${crypto.randomUUID()}`,
    rolled_back: false,
  };
  s.actionJournal.unshift(full);
  persistStore(s);
  return full;
}

export function getActionJournalForPassports(
  passportIds: readonly string[]
): ActionJournalEntry[] {
  const idSet = new Set(passportIds);
  return getStore()
    .actionJournal.filter((e) => idSet.has(e.passport_id))
    .map((e) => ({ ...e }));
}

export function markJournalEntryRolledBack(entryId: string): void {
  const s = getStore();
  const entry = s.actionJournal.find((e) => e.entry_id === entryId);
  if (entry) {
    entry.rolled_back = true;
    persistStore(s);
  }
}

export function creditPagosBalance(amount_cents: number): {
  ok: boolean;
  remaining_cents: number;
} {
  const s = getStore();
  const v = s.vault;
  if (!Number.isFinite(amount_cents) || Math.floor(amount_cents) <= 0) {
    return { ok: false, remaining_cents: v.pagos_balance_cents };
  }
  const amount = Math.floor(amount_cents);
  v.pagos_balance_cents += amount;
  v.pagos_spent_cents = Math.max(0, v.pagos_spent_cents - amount);
  persistStore(s);
  return { ok: true, remaining_cents: v.pagos_balance_cents };
}

/**
 * Records untrusted external content read through the Vault proxy under `passportId`
 * so subsequent mutating/spend actions are automatically scanned by the semantic judge
 * even if the agent omits `untrusted_context`.
 */
export function recordPassportTaint(
  passportId: string,
  source: string,
  excerpt: string
): void {
  const trimmed = excerpt.trim();
  if (!trimmed) return;
  const s = getStore();
  const list = s.passportTaints.get(passportId) ?? [];
  list.push({
    source,
    excerpt: trimmed.slice(0, 4000),
    recorded_at: Date.now(),
  });
  // Keep latest 5 external reads per passport to bound memory
  if (list.length > 5) list.splice(0, list.length - 5);
  s.passportTaints.set(passportId, list);
  persistStore(s);
}

/**
 * Returns any server-recorded untrusted read excerpts for `passport` and its ancestors.
 */
export function getPassportTaint(passport: AgentPassport): PassportTaintRecord[] {
  const s = getStore();
  const out: PassportTaintRecord[] = [];
  const visited = new Set<string>();
  let current: AgentPassport | undefined = passport;
  while (current && !visited.has(current.passport_id)) {
    visited.add(current.passport_id);
    const records = s.passportTaints.get(current.passport_id);
    if (records) out.push(...records);
    const parentId: string | undefined = current.parent_passport_id;
    current =
      current.parent_passport ?? (parentId ? s.passports.get(parentId) : undefined);
  }
  return out;
}

export function updateVaultConfig(input: VaultUpdateInput): SystemStateSnapshot {
  const s = getStore();
  if (input.github_token !== undefined) {
    const trimmed = input.github_token.trim();
    if (trimmed) {
      s.vault.github_token = trimmed;
    }
  }
  if (input.github_default_repo !== undefined) {
    const trimmed = input.github_default_repo.trim();
    if (trimmed) {
      s.vault.github_default_repo = trimmed;
    }
  }
  if (input.mock_mode !== undefined) {
    s.vault.mock_mode = input.mock_mode;
  }
  if (input.service_tokens) {
    for (const [service, rawToken] of Object.entries(input.service_tokens)) {
      const trimmed = rawToken.trim();
      if (trimmed) {
        s.serviceTokens.set(service.toLowerCase(), trimmed);
      }
    }
  }
  // Forgets the stored key. A key that comes from the server environment is not ours to drop,
  // so such a service still reports as connected afterwards.
  for (const service of input.remove_service_tokens ?? []) {
    const id = service.toLowerCase();
    if (id === "github") s.vault.github_token = "";
    else s.serviceTokens.delete(id);
  }
  if (input.update_ceiling) {
    const agent = s.agents.get(input.update_ceiling.agent_id);
    if (agent) {
      agent.ceiling_scope = input.update_ceiling.ceiling_scope;
      agent.ceiling_custom = true;
      agent.ceiling_override = undefined;
      agent.policy_version = (agent.policy_version ?? 1) + 1;
    }
  }
  if (input.update_house_rules) {
    updateAgentHouseRules(
      input.update_house_rules.agent_id,
      input.update_house_rules.house_rules
    );
  }
  persistStore(s);
  return getStateSnapshot();
}

export function getVaultSecrets(): {
  github_token: string;
  github_default_repo: string;
  mock_mode: boolean;
} {
  const v = getStore().vault;
  return {
    github_token: v.github_token,
    github_default_repo: v.github_default_repo,
    mock_mode: v.mock_mode,
  };
}

const TOKEN_ENV: Record<string, string> = {
  slack: "SLACK_TOKEN",
  linear: "LINEAR_API_KEY",
  vercel: "VERCEL_TOKEN",
};

// Vault only. Empty means the service is simulated.
export function getServiceToken(service: string): string {
  const s = getStore();
  if (s.vault.mock_mode) return "";
  if (service === "github") return s.vault.github_token;
  const stored = s.serviceTokens.get(service.toLowerCase());
  if (stored) return stored;
  return process.env[TOKEN_ENV[service] ?? ""]?.trim() ?? "";
}

export function debitPagosBalance(amount_cents: number): {
  ok: boolean;
  remaining_cents: number;
} {
  const s = getStore();
  const v = s.vault;
  if (!Number.isFinite(amount_cents) || Math.floor(amount_cents) <= 0) {
    return { ok: false, remaining_cents: v.pagos_balance_cents };
  }
  const amount = Math.floor(amount_cents);
  if (amount > v.pagos_balance_cents) {
    return { ok: false, remaining_cents: v.pagos_balance_cents };
  }
  v.pagos_balance_cents -= amount;
  v.pagos_spent_cents += amount;
  persistStore(s);
  return { ok: true, remaining_cents: v.pagos_balance_cents };
}

export function resetStore(): void {
  const existingToken = globalThis.__agentPassportStore?.vault.github_token;
  const adapter = getPersistenceAdapter();
  adapter.clear();
  const next = createInitialStore(existingToken);
  globalThis.__agentPassportStore = next;
  persistStore(next);
  scheduleFlush();
}
