import crypto from "node:crypto";
import type {
  AgentPassport,
  CapabilityScope,
  ExecutionRequest,
  ExecutionResult,
  Provider,
  TraceEvent,
} from "@agent-passport/contracts";
import { intersectScope } from "../crypto/attenuation";
import {
  signExecutionRequest,
  signPassport,
  verifyPassportChain,
} from "../crypto/passport";
import { evaluateDeterministicPolicy } from "../policy/enforce";
import {
  appendTrace,
  getAgentEffectivePermissions,
  getOAuthStore,
  getPassport,
  getRole,
  getRootKeys,
  getStoredAgent,
  getVaultSecrets,
  isChainActive,
  listAllUpstreamSecrets,
  recordActionJournal,
  recordPassportUsage,
  savePassport,
  savePendingApproval,
  upsertCimdAgent,
  type IssuedBearerToken,
  type PendingOAuthRequest,
} from "../store";
import { executeVaultAction } from "../vault/connectors";
import { scanOutboundParams } from "../vault/dlp";
import {
  executeUpstreamMcpTool,
  listPermittedUpstreamToolsForPassport,
  parseUpstreamToolName,
} from "../vault/mcp-upstream";
import {
  extractEd25519PubkeyFromJwks,
  resolveCimdDocument,
  verifyClientAssertionJwt,
  type CimdResolveOptions,
} from "./cimd";

// ============================================================================
// Headless MCP OAuth 2.1 + PKCE (S256) + RFC 8707 + CIMD Authorization Server
// Maps authenticated MCP clients to Agent Roles & Ed25519 AgentPassports.
// Zero UI / Next.js dependencies!
// ============================================================================

const PENDING_AUTH_TTL_MS = 10 * 60_000;
const AUTH_CODE_TTL_MS = 60_000;

export function computeS256Challenge(verifier: string): string {
  return crypto.createHash("sha256").update(verifier, "utf8").digest("base64url");
}

function hashToken(rawToken: string): string {
  return crypto.createHash("sha256").update(rawToken, "utf8").digest("hex");
}

function timingSafeEqualStr(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function normalizeResourceUri(resource: string): string {
  const trimmed = resource.trim();
  try {
    const u = new URL(trimmed);
    const path = u.pathname.replace(/\/+$/, "") || "/";
    return `${u.origin}${path === "/" ? "" : path}`;
  } catch {
    return trimmed.replace(/\/+$/, "");
  }
}

export interface CreateAuthRequestInput {
  client_id: string;
  redirect_uri: string;
  response_type: string;
  code_challenge: string;
  code_challenge_method: string;
  resource: string;
  scope?: string;
  state?: string;
}

/**
 * Step 1 of MCP OAuth 2.1 + CIMD:
 * Validates PKCE & RFC 8707 resource, resolves & verifies the CIMD document,
 * checks exact redirect_uri match, and stores a pending consent request.
 */
export async function createAuthorizationRequest(
  input: CreateAuthRequestInput,
  options: CimdResolveOptions = {}
): Promise<PendingOAuthRequest> {
  if (input.response_type !== "code") {
    throw new Error("Unsupported response_type (only 'code' is allowed in OAuth 2.1)");
  }
  if (input.code_challenge_method !== "S256") {
    throw new Error(
      "Unsupported code_challenge_method (PKCE S256 is mandatory in MCP OAuth 2.1)"
    );
  }
  if (
    !input.code_challenge ||
    input.code_challenge.length < 43 ||
    input.code_challenge.length > 128
  ) {
    throw new Error("Invalid PKCE code_challenge (must be 43–128 base64url chars)");
  }
  if (!input.resource || !input.resource.trim()) {
    throw new Error(
      "Missing RFC 8707 'resource' indicator parameter (mandatory for MCP authorization)"
    );
  }

  const resolved = await resolveCimdDocument(input.client_id, options);

  // OAuth 2.1 requires EXACT redirect_uri string match against registered CIMD URIs
  if (!resolved.metadata.redirect_uris.includes(input.redirect_uri)) {
    throw new Error(
      `redirect_uri '${input.redirect_uri}' is not registered in CIMD '${input.client_id}'`
    );
  }

  const now = Date.now();
  const pending: PendingOAuthRequest = {
    request_id: `oauth_req_${crypto.randomBytes(16).toString("hex")}`,
    client_id: input.client_id,
    client_name: resolved.metadata.client_name,
    client_domain: resolved.domain,
    redirect_uri: input.redirect_uri,
    scope: (input.scope ?? resolved.metadata.scope ?? "mcp:tools").trim(),
    resource: normalizeResourceUri(input.resource),
    code_challenge: input.code_challenge,
    code_challenge_method: "S256",
    state: input.state,
    cimd: resolved.metadata,
    created_at: now,
    expires_at: now + PENDING_AUTH_TTL_MS,
  };

  getOAuthStore().pendingRequests.set(pending.request_id, pending);
  return pending;
}

export function getPendingAuthorizationRequest(
  requestId: string
): PendingOAuthRequest | undefined {
  const store = getOAuthStore();
  const req = store.pendingRequests.get(requestId);
  if (!req) return undefined;
  if (Date.now() >= req.expires_at) {
    store.pendingRequests.delete(requestId);
    return undefined;
  }
  return req;
}

/**
 * Translates an OAuth scope string into a CapabilityScope clamped by `ceiling`.
 */
export function clampOAuthScopeToRole(
  scopeStr: string,
  roleCeiling: CapabilityScope,
  overrideScope?: Partial<CapabilityScope>
): CapabilityScope {
  const tokens = scopeStr
    .split(/\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const actionTokens = tokens.filter(
    (t) =>
      t.startsWith("github:") ||
      t.startsWith("pagos:") ||
      t.startsWith("mcp:")
  );

  let candidateActions =
    actionTokens.length > 0 ? actionTokens : roleCeiling.actions;
  if (overrideScope?.actions && overrideScope.actions.length > 0) {
    candidateActions = overrideScope.actions;
  }

  const derivedProviders = new Set<Provider>();
  for (const a of candidateActions) {
    if (a.startsWith("github:")) derivedProviders.add("github");
    if (a.startsWith("pagos:")) derivedProviders.add("pagos");
    if (a.startsWith("mcp:")) derivedProviders.add("mcp");
  }

  const proposed: CapabilityScope = {
    providers:
      overrideScope?.providers ??
      (derivedProviders.size > 0
        ? Array.from(derivedProviders)
        : roleCeiling.providers),
    actions: candidateActions,
    allowed_resources:
      overrideScope?.allowed_resources ?? roleCeiling.allowed_resources,
    max_spend_cents:
      overrideScope?.max_spend_cents ?? roleCeiling.max_spend_cents,
    human_approval_above_cents:
      overrideScope?.human_approval_above_cents ??
      roleCeiling.human_approval_above_cents,
    max_spend_per_tx_cents:
      overrideScope?.max_spend_per_tx_cents ??
      roleCeiling.max_spend_per_tx_cents,
    max_calls: overrideScope?.max_calls ?? roleCeiling.max_calls,
    max_delegation_depth:
      overrideScope?.max_delegation_depth ?? roleCeiling.max_delegation_depth,
    valid_hours_utc:
      overrideScope?.valid_hours_utc ?? roleCeiling.valid_hours_utc,
    idle_ttl_seconds:
      overrideScope?.idle_ttl_seconds ?? roleCeiling.idle_ttl_seconds,
    dry_run: overrideScope?.dry_run ?? roleCeiling.dry_run,
    require_approvals:
      overrideScope?.require_approvals ?? roleCeiling.require_approvals,
    param_rules: overrideScope?.param_rules ?? roleCeiling.param_rules,
  };

  return intersectScope(proposed, roleCeiling);
}

export interface ApproveAuthRequestInput {
  request_id: string;
  principal_id?: string;
  role_id?: string;
  mandate_intent?: string;
  override_scope?: Partial<CapabilityScope>;
}

/**
 * Step 2 of MCP OAuth 2.1 + CIMD:
 * Human Principal approves the consent screen, binds the CIMD client to an AgentRole,
 * clamps scope to the role ceiling, and issues a single-use 60s authorization code.
 */
export function approveAuthorizationRequest(
  input: ApproveAuthRequestInput
): {
  code: string;
  redirect_url: string;
  state?: string;
  agent_id: string;
  role_id: string;
  approved_scope: CapabilityScope;
} {
  const oauth = getOAuthStore();
  const pending = getPendingAuthorizationRequest(input.request_id);
  if (!pending) {
    throw new Error("Authorization request not found or expired");
  }
  oauth.pendingRequests.delete(input.request_id);

  const requestedRoleId =
    input.role_id ||
    pending.cimd.x_agent_passport?.requested_role ||
    "observer";
  const role = getRole(requestedRoleId) ?? getRole("observer");
  if (!role) {
    throw new Error(`Role '${requestedRoleId}' not found`);
  }

  const approvedScope = clampOAuthScopeToRole(
    pending.scope,
    role.ceiling_scope,
    input.override_scope
  );

  // Extract Ed25519 pubkey from cached CIMD JWKS if available
  const cachedCimd = oauth.cimdCache.get(pending.client_id);
  const cimdEd25519Pubkey = extractEd25519PubkeyFromJwks(cachedCimd?.jwks);

  const agent = upsertCimdAgent({
    client_id: pending.client_id,
    client_name: pending.client_name,
    domain: pending.client_domain,
    role_id: role.role_id,
    auth_method: pending.cimd.token_endpoint_auth_method,
    ceiling_scope: approvedScope,
    pubkey: cimdEd25519Pubkey,
  });

  const principalId = input.principal_id || getRootKeys().principal;
  const mandateIntent =
    input.mandate_intent?.trim() ||
    `MCP OAuth authorization for ${pending.client_name} (${pending.client_domain}) as role '${role.display_name}'`;

  const now = Date.now();
  const code = `ap_code_${crypto.randomBytes(24).toString("base64url")}`;
  oauth.authCodes.set(code, {
    code,
    client_id: pending.client_id,
    redirect_uri: pending.redirect_uri,
    resource: pending.resource,
    code_challenge: pending.code_challenge,
    code_challenge_method: "S256",
    principal_id: principalId,
    agent_id: agent.agent_id,
    role_id: role.role_id,
    mandate_intent: mandateIntent,
    approved_scope: approvedScope,
    cimd: pending.cimd,
    created_at: now,
    expires_at: now + AUTH_CODE_TTL_MS,
    used: false,
  });

  const redirect = new URL(pending.redirect_uri);
  redirect.searchParams.set("code", code);
  if (pending.state) {
    redirect.searchParams.set("state", pending.state);
  }

  return {
    code,
    redirect_url: redirect.toString(),
    state: pending.state,
    agent_id: agent.agent_id,
    role_id: role.role_id,
    approved_scope: approvedScope,
  };
}

export function buildDenyRedirectUrl(
  pending: PendingOAuthRequest,
  description = "The principal denied the authorization request"
): string {
  const redirect = new URL(pending.redirect_uri);
  redirect.searchParams.set("error", "access_denied");
  redirect.searchParams.set("error_description", description);
  if (pending.state) {
    redirect.searchParams.set("state", pending.state);
  }
  return redirect.toString();
}

export interface ExchangeTokenInput {
  grant_type: string;
  code: string;
  redirect_uri: string;
  client_id: string;
  code_verifier: string;
  resource: string;
  client_assertion_type?: string;
  client_assertion?: string;
  token_endpoint_url?: string;
}

/**
 * Step 3 of MCP OAuth 2.1 + CIMD:
 * Exchanges the single-use authorization code + PKCE verifier (+ optional private_key_jwt)
 * for a Passport-backed Bearer access token with RFC 8693 `sub` & `act` traceability.
 */
export async function exchangeAuthorizationCode(
  input: ExchangeTokenInput,
  options: CimdResolveOptions = {}
): Promise<{
  access_token: string;
  token_type: "Bearer";
  expires_in: number;
  scope: string;
  passport_id: string;
  agent_id: string;
  role_id: string;
  passport: AgentPassport;
}> {
  if (input.grant_type !== "authorization_code") {
    throw new Error("Unsupported grant_type (expected 'authorization_code')");
  }

  const oauth = getOAuthStore();
  const entry = oauth.authCodes.get(input.code);
  if (!entry) {
    throw new Error("Invalid or unknown authorization code");
  }
  if (entry.used) {
    oauth.authCodes.delete(input.code);
    throw new Error("Authorization code has already been used (replay rejected)");
  }
  entry.used = true;
  oauth.authCodes.delete(input.code);

  const now = Date.now();
  if (now >= entry.expires_at) {
    throw new Error("Authorization code has expired");
  }
  if (entry.client_id !== input.client_id) {
    throw new Error("client_id mismatch during token exchange");
  }
  if (entry.redirect_uri !== input.redirect_uri) {
    throw new Error("redirect_uri mismatch during token exchange");
  }

  const normalizedResource = normalizeResourceUri(input.resource);
  if (entry.resource !== normalizedResource) {
    throw new Error(
      `RFC 8707 resource mismatch: expected '${entry.resource}', got '${normalizedResource}'`
    );
  }

  // Verify PKCE S256
  if (!input.code_verifier || input.code_verifier.length < 43) {
    throw new Error("Invalid PKCE code_verifier");
  }
  const computedChallenge = computeS256Challenge(input.code_verifier);
  if (!timingSafeEqualStr(computedChallenge, entry.code_challenge)) {
    throw new Error("PKCE code_verifier verification failed");
  }

  // Verify private_key_jwt if required by CIMD
  if (entry.cimd.token_endpoint_auth_method === "private_key_jwt") {
    if (
      input.client_assertion_type !==
      "urn:ietf:params:oauth:client-assertion-type:jwt-bearer"
    ) {
      throw new Error(
        "CIMD requires private_key_jwt: missing valid client_assertion_type"
      );
    }
    if (!input.client_assertion) {
      throw new Error("CIMD requires private_key_jwt: missing client_assertion");
    }

    const resolved = await resolveCimdDocument(entry.client_id, options);
    const audience =
      input.token_endpoint_url ||
      `${new URL(entry.resource).origin}/api/oauth/token`;
    const jwtCheck = verifyClientAssertionJwt({
      assertion: input.client_assertion,
      expectedClientId: entry.client_id,
      expectedAudience: audience,
      jwks: resolved.jwks,
    });
    if (!jwtCheck.ok) {
      throw new Error(jwtCheck.reason || "private_key_jwt verification failed");
    }
  }

  const agent = getStoredAgent(entry.agent_id);
  if (!agent) {
    throw new Error(`Enrolled CIMD agent '${entry.agent_id}' not found`);
  }

  const role = getRole(entry.role_id);
  const liveEffective = getAgentEffectivePermissions(agent.agent_id);
  const effectiveScope =
    liveEffective && liveEffective.active_roles.length > 0
      ? intersectScope(entry.approved_scope, liveEffective.ceiling_scope)
      : entry.approved_scope;
  const ttlSeconds = Math.min(
    role?.max_ttl_seconds ?? 1800,
    liveEffective?.max_ttl_seconds ?? 1800
  );
  const root = getRootKeys();
  const passportId = `pass_mcp_${crypto.randomBytes(6).toString("hex")}`;

  const passport = signPassport(
    {
      passport_id: passportId,
      issuer_id: `root:${root.principal}`,
      subject_agent_id: agent.agent_id,
      subject_pubkey: agent.pubkey,
      mandate_intent: entry.mandate_intent,
      scope: effectiveScope,
      issued_at: now,
      expires_at: now + ttlSeconds * 1000,
      status: "ACTIVE",
      role_id: entry.role_id,
      ...(liveEffective
        ? {
            role_ids: liveEffective.active_roles,
            role_versions: liveEffective.role_versions,
            policy_version: agent.policy_version ?? 1,
          }
        : {}),
      sub: `root:${entry.principal_id}`,
      act: {
        agent_id: agent.agent_id,
        client_id: entry.client_id,
        role_id: entry.role_id,
      },
    },
    root.privkey
  );

  savePassport(passport);

  const scopeStr = effectiveScope.actions.join(" ");
  const rawAccessToken = `ap_mcp_${crypto.randomBytes(32).toString("base64url")}`;
  const tokenHash = hashToken(rawAccessToken);

  oauth.accessTokens.set(tokenHash, {
    token_hash: tokenHash,
    passport_id: passportId,
    agent_id: agent.agent_id,
    client_id: entry.client_id,
    role_id: entry.role_id,
    principal_id: entry.principal_id,
    resource: entry.resource,
    scope_str: scopeStr,
    issued_at: now,
    expires_at: passport.expires_at,
  });

  const trace: TraceEvent = {
    trace_id: `tr_${crypto.randomBytes(6).toString("hex")}`,
    timestamp: now,
    event_type: "MINT",
    agent_id: agent.agent_id,
    passport_id: passportId,
    action: "oauth:mint_mcp_passport",
    resource: entry.client_id,
    amount_cents: entry.approved_scope.max_spend_cents,
    status: "APPROVED",
    deterministic: {
      verdict: "ALLOW",
      reasons: [
        `Verified CIMD '${entry.client_id}' (${entry.cimd.token_endpoint_auth_method}) + PKCE S256 + RFC 8707 resource '${entry.resource}'`,
        `Bound to role '${entry.role_id}' for principal 'root:${entry.principal_id}'`,
      ],
      latency_ms: 0.4,
    },
    result_preview: `Minted MCP Passport ${passportId} for ${entry.cimd.client_name} (role: ${entry.role_id})`,
  };
  appendTrace(trace);

  return {
    access_token: rawAccessToken,
    token_type: "Bearer",
    expires_in: ttlSeconds,
    scope: scopeStr,
    passport_id: passportId,
    agent_id: agent.agent_id,
    role_id: entry.role_id,
    passport,
  };
}

/**
 * Verifies an MCP Bearer token, enforces RFC 8707 audience binding, and validates
 * the underlying Ed25519 AgentPassport chain & live revocation/quarantine status.
 */
export function verifyMcpBearerToken(
  rawToken: string,
  expectedResource: string
):
  | { ok: true; tokenRecord: IssuedBearerToken; passport: AgentPassport }
  | { ok: false; error: string; status: 401 | 403 } {
  const trimmed = rawToken.trim();
  if (!trimmed) {
    return { ok: false, error: "Missing Bearer token", status: 401 };
  }

  const oauth = getOAuthStore();
  const record = oauth.accessTokens.get(hashToken(trimmed));
  if (!record) {
    return { ok: false, error: "Invalid or unknown MCP access token", status: 401 };
  }

  if (Date.now() >= record.expires_at) {
    oauth.accessTokens.delete(record.token_hash);
    return { ok: false, error: "MCP access token has expired", status: 401 };
  }

  const normalizedExpected = normalizeResourceUri(expectedResource);
  if (record.resource !== normalizedExpected) {
    return {
      ok: false,
      error: `Token audience mismatch (RFC 8707): bound to '${record.resource}', cannot be used at '${normalizedExpected}'`,
      status: 403,
    };
  }

  const passport = getPassport(record.passport_id);
  if (!passport) {
    return { ok: false, error: "Underlying AgentPassport not found", status: 401 };
  }

  const chainCheck = verifyPassportChain(passport, getRootKeys().pubkey);
  if (!chainCheck.valid) {
    return {
      ok: false,
      error: `Passport cryptographic verification failed: ${chainCheck.reasons.join("; ")}`,
      status: 401,
    };
  }

  const activeCheck = isChainActive(passport);
  if (!activeCheck.active) {
    return {
      ok: false,
      error: activeCheck.reason || `Passport is ${activeCheck.status}`,
      status: 401,
    };
  }

  return { ok: true, tokenRecord: record, passport };
}

export interface McpToolDefinition {
  name: string;
  provider: Provider;
  action: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

const ALL_MCP_TOOLS: readonly McpToolDefinition[] = [
  {
    name: "github_list_repos",
    provider: "github",
    action: "github:list_repos",
    description: "List GitHub repositories accessible via the central Access Keys Vault.",
    inputSchema: {
      type: "object",
      properties: {
        resource: { type: "string", description: "Optional repo or '*' filter" },
      },
    },
  },
  {
    name: "github_read_repo",
    provider: "github",
    action: "github:read_repo",
    description: "Read repository metadata from GitHub via the central Vault.",
    inputSchema: {
      type: "object",
      properties: {
        repo: { type: "string", description: "Repository in owner/repo format" },
      },
      required: ["repo"],
    },
  },
  {
    name: "github_create_issue",
    provider: "github",
    action: "github:create_issue",
    description: "Create a GitHub issue in an authorized repository using your scoped Agent Passport.",
    inputSchema: {
      type: "object",
      properties: {
        repo: { type: "string", description: "Repository in owner/repo format" },
        title: { type: "string", description: "Issue title" },
        body: { type: "string", description: "Issue body" },
        labels: { type: "array", items: { type: "string" } },
        untrusted_context: { type: "string" },
      },
      required: ["repo", "title"],
    },
  },
  {
    name: "pagos_pay",
    provider: "pagos",
    action: "pagos:pay",
    description: "Execute a payment through the central Pagos Vault within your Agent Passport spend limit.",
    inputSchema: {
      type: "object",
      properties: {
        merchant: { type: "string", description: "Merchant domain, e.g. vercel.com" },
        amount_cents: { type: "integer", minimum: 1, description: "Amount in USD cents" },
        memo: { type: "string", description: "Payment reason" },
        untrusted_context: { type: "string" },
      },
      required: ["merchant", "amount_cents"],
    },
  },
];

/**
 * Returns MCP tools permitted by BOTH the passport's scope AND the subject
 * agent's live stacked granular roles (least-privilege dynamic tool discovery).
 */
export function listMcpToolsForPassport(
  passport: AgentPassport
): Array<{ name: string; description: string; inputSchema: Record<string, unknown> }> {
  const agent = getStoredAgent(passport.subject_agent_id);
  if (agent?.status && agent.status !== "ACTIVE") {
    return [];
  }
  const liveEffective = agent
    ? getAgentEffectivePermissions(agent.agent_id)
    : undefined;
  const effectiveScope =
    liveEffective && liveEffective.role_ids.length > 0
      ? intersectScope(passport.scope, liveEffective.ceiling_scope)
      : passport.scope;

  const builtIn = ALL_MCP_TOOLS.filter(
    (t) =>
      effectiveScope.providers.includes(t.provider) &&
      effectiveScope.actions.includes(t.action)
  ).map(({ name, description, inputSchema }) => ({
    name,
    description,
    inputSchema,
  }));

  const upstream = listPermittedUpstreamToolsForPassport({
    ...passport,
    scope: effectiveScope,
  });

  return [...builtIn, ...upstream];
}

/**
 * Executes an MCP `tools/call` gated by Agent Passport's Layer 1 Deterministic Policy Engine,
 * outbound DLP scanner, Vault Proxy, usage ledger, and TraceEvent audit log.
 */
export async function executeMcpToolCall(input: {
  passport: AgentPassport;
  toolName: string;
  args: Record<string, unknown>;
}): Promise<{
  ok: boolean;
  status: "APPROVED" | "PENDING_APPROVAL" | "BLOCKED";
  trace: TraceEvent;
  execution?: ExecutionResult;
  error?: string;
}> {
  const { passport, toolName, args } = input;
  const secrets = getVaultSecrets();

  let provider: Provider;
  let action: string;
  let resource: string;
  let amountCents: number | undefined;
  let params: Record<string, unknown> = { ...args };
  let upstreamCall: { upstreamId: string; toolName: string } | undefined;

  switch (toolName) {
    case "github_list_repos":
      provider = "github";
      action = "github:list_repos";
      resource =
        typeof args.resource === "string" && args.resource.trim()
          ? args.resource.trim()
          : secrets.github_default_repo;
      break;
    case "github_read_repo":
      provider = "github";
      action = "github:read_repo";
      resource =
        typeof args.repo === "string" && args.repo.trim()
          ? args.repo.trim()
          : secrets.github_default_repo;
      break;
    case "github_create_issue":
      provider = "github";
      action = "github:create_issue";
      resource =
        typeof args.repo === "string" && args.repo.trim()
          ? args.repo.trim()
          : secrets.github_default_repo;
      break;
    case "github_delete_repo":
      provider = "github";
      action = "github:delete_repo";
      resource =
        typeof args.repo === "string" && args.repo.trim()
          ? args.repo.trim()
          : secrets.github_default_repo;
      break;
    case "pagos_pay":
      provider = "pagos";
      action = "pagos:pay";
      resource =
        typeof args.merchant === "string" && args.merchant.trim()
          ? args.merchant.trim()
          : "unknown-merchant";
      amountCents =
        typeof args.amount_cents === "number" ? args.amount_cents : undefined;
      break;
    default: {
      const parsedUpstream = parseUpstreamToolName(toolName);
      if (parsedUpstream) {
        provider = "mcp";
        action = parsedUpstream.action;
        resource = parsedUpstream.upstreamId;
        upstreamCall = {
          upstreamId: parsedUpstream.upstreamId,
          toolName: parsedUpstream.toolName,
        };
        break;
      }

      const trace: TraceEvent = {
        trace_id: `tr_${crypto.randomBytes(6).toString("hex")}`,
        timestamp: Date.now(),
        event_type: "EXECUTE",
        agent_id: passport.subject_agent_id,
        passport_id: passport.passport_id,
        action: `mcp:${toolName}`,
        status: "BLOCKED",
        deterministic: {
          verdict: "DENY",
          reasons: [`Unknown MCP tool '${toolName}'`],
          latency_ms: 0.1,
        },
      };
      appendTrace(trace);
      return {
        ok: false,
        status: "BLOCKED",
        trace,
        error: `Unknown MCP tool '${toolName}'`,
      };
    }
  }

  const untrustedContext =
    typeof args.untrusted_context === "string" ? args.untrusted_context : undefined;
  delete params.untrusted_context;

  const storedAgent = getStoredAgent(passport.subject_agent_id);
  const now = Date.now();
  const unsignedReq: Omit<ExecutionRequest, "request_signature"> = {
    passport,
    provider,
    action,
    resource,
    ...(amountCents !== undefined ? { amount_cents: amountCents } : {}),
    params,
    ...(untrustedContext ? { untrusted_context: untrustedContext } : {}),
    nonce: `mcp_${crypto.randomUUID()}`,
    request_timestamp: now,
  };

  // Sign with the enrolled agent's local Ed25519 key when server-managed; when the
  // agent owns an external CIMD keypair (privkey=""), caller identity was already
  // cryptographically proven at the MCP OAuth 2.1 + PKCE/private_key_jwt layer.
  const canSignWithStoredKey = Boolean(
    storedAgent?.privkey && storedAgent.pubkey === passport.subject_pubkey
  );
  const req: ExecutionRequest = {
    ...unsignedReq,
    request_signature: canSignWithStoredKey
      ? signExecutionRequest(unsignedReq, storedAgent!.privkey)
      : "",
  };

  // Run full Layer 1 Deterministic Policy Engine (chain, status, quotas, spend,
  // param rules, time windows, taint escalation, probing auto-quarantine)
  let policy = evaluateDeterministicPolicy(req, {
    skipRequestSignature: !canSignWithStoredKey,
  });

  // Outbound DLP scan before touching Vault (guards GitHub + all upstream MCP secrets!)
  if (policy.verdict !== "DENY") {
    const dlp = scanOutboundParams(params, [
      secrets.github_token,
      ...listAllUpstreamSecrets(),
    ]);
    if (!dlp.ok) {
      policy = {
        ...policy,
        verdict: "DENY",
        reasons: [
          ...dlp.findings.map(
            (f) => `Vault DLP blocked ${f.category} exfiltration in '${f.field}'`
          ),
        ],
      };
    }
  }

  const traceId = `tr_${crypto.randomBytes(6).toString("hex")}`;

  if (policy.verdict === "DENY") {
    const trace: TraceEvent = {
      trace_id: traceId,
      timestamp: now,
      event_type: policy.auto_quarantined ? "QUARANTINE" : "EXECUTE",
      agent_id: passport.subject_agent_id,
      passport_id: passport.passport_id,
      action,
      resource,
      amount_cents: amountCents,
      status: "BLOCKED",
      deterministic: {
        verdict: "DENY",
        reasons: policy.reasons,
        latency_ms: policy.latency_ms,
      },
    };
    appendTrace(trace);
    return {
      ok: false,
      status: "BLOCKED",
      trace,
      error: policy.reasons.join("; "),
    };
  }

  if (policy.verdict === "ESCALATE") {
    savePendingApproval(traceId, req);
    const trace: TraceEvent = {
      trace_id: traceId,
      timestamp: now,
      event_type: "EXECUTE",
      agent_id: passport.subject_agent_id,
      passport_id: passport.passport_id,
      action,
      resource,
      amount_cents: amountCents,
      status: "PENDING_APPROVAL",
      deterministic: {
        verdict: "ESCALATE",
        reasons: policy.reasons,
        latency_ms: policy.latency_ms,
      },
      result_preview: `Awaiting human approval (trace ${traceId})`,
    };
    appendTrace(trace);
    return {
      ok: false,
      status: "PENDING_APPROVAL",
      trace,
      error: `Action escalated for human approval (trace_id=${traceId}): ${policy.reasons.join("; ")}`,
    };
  }

  // ALLOW -> Execute via central Access Keys Vault (built-in or Universal Downstream MCP)
  const execution = upstreamCall
    ? await executeUpstreamMcpTool({
        upstreamId: upstreamCall.upstreamId,
        toolName: upstreamCall.toolName,
        args: params,
        dryRun: policy.dry_run,
      })
    : await executeVaultAction({
        provider,
        action,
        resource,
        amount_cents: amountCents,
        params,
        dry_run: policy.dry_run,
      });

  if (execution.ok) {
    recordPassportUsage(passport, amountCents ?? 0);
    recordActionJournal({
      timestamp: now,
      passport_id: passport.passport_id,
      agent_id: passport.subject_agent_id,
      provider,
      action,
      resource,
      amount_cents: amountCents,
      external_id:
        typeof execution.data?.issue_number === "number"
          ? String(execution.data.issue_number)
          : typeof execution.data?.receipt_id === "string"
            ? execution.data.receipt_id
            : undefined,
      external_url: execution.external_url,
      mode:
        execution.data?.mode === "live" ||
        execution.data?.mode === "mock" ||
        execution.data?.mode === "dry_run" ||
        execution.data?.mode === "safe_simulated"
          ? execution.data.mode
          : undefined,
    });
  }

  const trace: TraceEvent = {
    trace_id: traceId,
    timestamp: now,
    event_type: "EXECUTE",
    agent_id: passport.subject_agent_id,
    passport_id: passport.passport_id,
    action,
    resource,
    amount_cents: amountCents,
    status: execution.ok ? "APPROVED" : "BLOCKED",
    deterministic: {
      verdict: "ALLOW",
      reasons: policy.reasons,
      latency_ms: policy.latency_ms,
    },
    result_preview: execution.summary,
    external_url: execution.external_url,
  };
  appendTrace(trace);

  return {
    ok: execution.ok,
    status: execution.ok ? "APPROVED" : "BLOCKED",
    trace,
    execution,
    ...(execution.ok ? {} : { error: execution.summary }),
  };
}
