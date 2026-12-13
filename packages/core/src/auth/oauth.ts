import crypto from "node:crypto";
import type {
  AgentPassport,
  CapabilityScope,
  CimdMetadata,
  ExecutionRequest,
  ExecutionResult,
  Provider,
  TraceEvent,
} from "@agent-passport/contracts";
import {
  CATALOG,
  catalogActionToMcpTool,
  parseBuiltInMcpToolCall,
} from "../catalog";
import { verifyAndExecute } from "../chief/runtime";
import { intersectScope } from "../crypto/attenuation";
import {
  signExecutionRequest,
  signPassport,
  verifyPassportChain,
} from "../crypto/passport";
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
  savePassport,
  upsertCimdAgent,
  type IssuedBearerToken,
  type PendingOAuthRequest,
} from "../store";
import {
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
const REFRESH_TOKEN_TTL_MS = 7 * 24 * 60 * 60_000;

export interface RegisterDynamicClientInput {
  origin: string;
  client_name: string;
  redirect_uris: string[];
  grant_types?: string[];
  response_types?: string[];
  token_endpoint_auth_method?: "none" | "private_key_jwt";
  scope?: string;
  jwks_uri?: string;
  jwks?: { keys: Record<string, unknown>[] };
  requested_role?: string;
}

function isAllowedRedirectUri(raw: string): boolean {
  try {
    const u = new URL(raw);
    if (u.protocol === "https:") return true;
    const host = u.hostname.toLowerCase();
    // OAuth 2.1 RFC 8252 permits http:// loopback and custom app schemes for native MCP clients (Cursor, Claude Desktop)
    if (
      u.protocol === "http:" &&
      (host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]")
    ) {
      return true;
    }
    if (/^[a-z][a-z0-9+.-]*:$/.test(u.protocol) && u.protocol !== "javascript:" && u.protocol !== "data:" && u.protocol !== "http:") {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * RFC 7591 Dynamic Client Registration (DCR) fallback for MCP clients
 * that do not yet host a CIMD metadata document URL.
 */
export function registerDynamicOAuthClient(input: RegisterDynamicClientInput): {
  client_id: string;
  client_id_issued_at: number;
  client_name: string;
  redirect_uris: string[];
  grant_types: string[];
  response_types: string[];
  token_endpoint_auth_method: "none" | "private_key_jwt";
  scope: string;
} {
  const clientName = input.client_name.trim().slice(0, 200);
  if (!clientName) {
    throw new Error("client_name is required");
  }
  if (!Array.isArray(input.redirect_uris) || input.redirect_uris.length === 0) {
    throw new Error("At least one redirect_uri is required");
  }
  for (const uri of input.redirect_uris) {
    if (!isAllowedRedirectUri(uri)) {
      throw new Error(
        `Invalid redirect_uri '${uri}': must use https://, http://localhost, or a custom native app URI scheme`
      );
    }
  }

  const origin = input.origin.replace(/\/$/, "");
  const clientId = `${origin}/api/oauth/clients/dcr_${crypto.randomBytes(12).toString("hex")}`;
  const authMethod = input.token_endpoint_auth_method ?? "none";
  const grantTypes =
    input.grant_types && input.grant_types.length > 0
      ? input.grant_types
      : ["authorization_code", "refresh_token"];
  const responseTypes =
    input.response_types && input.response_types.length > 0
      ? input.response_types
      : ["code"];
  const scope = (input.scope ?? "mcp:tools").trim();

  const metadata: CimdMetadata = {
    client_id: clientId,
    client_name: clientName,
    redirect_uris: input.redirect_uris,
    grant_types: grantTypes,
    response_types: responseTypes,
    token_endpoint_auth_method: authMethod,
    ...(input.jwks_uri ? { jwks_uri: input.jwks_uri } : {}),
    ...(input.jwks ? { jwks: input.jwks } : {}),
    scope,
    ...(input.requested_role
      ? { x_agent_passport: { requested_role: input.requested_role } }
      : {}),
  };

  const oauth = getOAuthStore();
  oauth.registeredClients.set(clientId, metadata);
  if (input.jwks) {
    oauth.cimdCache.set(clientId, {
      metadata,
      jwks: input.jwks,
      fetched_at: Date.now(),
      expires_at: Date.now() + 24 * 60 * 60_000,
    });
  }

  return {
    client_id: clientId,
    client_id_issued_at: Math.floor(Date.now() / 1000),
    client_name: clientName,
    redirect_uris: metadata.redirect_uris,
    grant_types: grantTypes,
    response_types: responseTypes,
    token_endpoint_auth_method: authMethod,
    scope,
  };
}

async function resolveOAuthClient(
  clientId: string,
  options: CimdResolveOptions = {}
): Promise<{
  metadata: CimdMetadata;
  jwks?: { keys: Record<string, unknown>[] };
  domain: string;
  isDcr: boolean;
}> {
  const oauth = getOAuthStore();
  const dcr = oauth.registeredClients.get(clientId);
  if (dcr) {
    let domain = "registered-client";
    try {
      domain = new URL(dcr.redirect_uris[0]).host || "registered-client";
    } catch {
      /* custom app scheme */
    }
    return {
      metadata: dcr,
      jwks: dcr.jwks,
      domain,
      isDcr: true,
    };
  }
  const resolved = await resolveCimdDocument(clientId, options);
  return {
    metadata: resolved.metadata,
    jwks: resolved.jwks,
    domain: resolved.domain,
    isDcr: false,
  };
}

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

  const resolved = await resolveOAuthClient(input.client_id, options);

  // OAuth 2.1 requires EXACT redirect_uri string match against registered URIs
  if (!resolved.metadata.redirect_uris.includes(input.redirect_uri)) {
    throw new Error(
      `redirect_uri '${input.redirect_uri}' is not registered for client '${input.client_id}'`
    );
  }

  const now = Date.now();
  const normalizedResource = normalizeResourceUri(input.resource);
  const store = getOAuthStore();

  // Idempotent lookup per (client_id, code_challenge, resource) so SSR GET refreshes
  // on /oauth/authorize never spam duplicate pending consent requests.
  for (const existing of store.pendingRequests.values()) {
    if (
      existing.expires_at > now &&
      existing.client_id === input.client_id &&
      existing.code_challenge === input.code_challenge &&
      existing.resource === normalizedResource
    ) {
      return existing;
    }
  }

  const pending: PendingOAuthRequest = {
    request_id: `oauth_req_${crypto.randomBytes(16).toString("hex")}`,
    client_id: input.client_id,
    client_name: resolved.metadata.client_name,
    client_domain: resolved.domain,
    redirect_uri: input.redirect_uri,
    scope: (input.scope ?? resolved.metadata.scope ?? "mcp:tools").trim(),
    resource: normalizedResource,
    code_challenge: input.code_challenge,
    code_challenge_method: "S256",
    state: input.state,
    cimd: resolved.metadata,
    consent_token: crypto.randomBytes(24).toString("base64url"),
    is_dcr: resolved.isDcr,
    created_at: now,
    expires_at: now + PENDING_AUTH_TTL_MS,
  };

  store.pendingRequests.set(pending.request_id, pending);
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

  const knownPrefixes = ["github:", "slack:", "linear:", "vercel:", "pagos:", "mcp:"];
  const actionTokens = tokens.filter((t) =>
    knownPrefixes.some((p) => t.startsWith(p)) && t !== "mcp:tools"
  );

  let candidateActions =
    actionTokens.length > 0 ? actionTokens : roleCeiling.actions;
  if (overrideScope?.actions && overrideScope.actions.length > 0) {
    candidateActions = overrideScope.actions;
  }

  const derivedProviders = new Set<Provider>();
  for (const a of candidateActions) {
    const colon = a.indexOf(":");
    if (colon > 0) {
      derivedProviders.add(a.slice(0, colon));
    }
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
  consent_token?: string;
  require_consent_token?: boolean;
}

/**
 * Step 2 of MCP OAuth 2.1 + CIMD:
 * Human Principal approves the consent screen, binds the CIMD/DCR client to an AgentRole,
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
  if (input.require_consent_token || input.consent_token !== undefined) {
    if (
      !input.consent_token ||
      !pending.consent_token ||
      !timingSafeEqualStr(input.consent_token, pending.consent_token)
    ) {
      throw new Error("Invalid or missing consent_token for authorization approval");
    }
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
  refresh_token: string;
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

    const resolved = await resolveOAuthClient(entry.client_id, options);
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
      ...(agent.house_rules && agent.house_rules.length > 0
        ? { house_rules: [...agent.house_rules] }
        : {}),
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

  const rawRefreshToken = `ap_rt_${crypto.randomBytes(32).toString("base64url")}`;
  const refreshHash = hashToken(rawRefreshToken);
  oauth.refreshTokens.set(refreshHash, {
    token_hash: refreshHash,
    client_id: entry.client_id,
    agent_id: agent.agent_id,
    role_id: entry.role_id,
    principal_id: entry.principal_id,
    resource: entry.resource,
    mandate_intent: entry.mandate_intent,
    approved_scope: entry.approved_scope,
    cimd: entry.cimd,
    issued_at: now,
    expires_at: now + REFRESH_TOKEN_TTL_MS,
    used: false,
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
        `Verified client '${entry.client_id}' (${entry.cimd.token_endpoint_auth_method}) + PKCE S256 + RFC 8707 resource '${entry.resource}'`,
        `Bound to role '${entry.role_id}' for principal 'root:${entry.principal_id}'`,
      ],
      latency_ms: 0.4,
    },
    result_preview: `Minted MCP Passport ${passportId} for ${entry.cimd.client_name} (role: ${entry.role_id})`,
  };
  appendTrace(trace);

  return {
    access_token: rawAccessToken,
    refresh_token: rawRefreshToken,
    token_type: "Bearer",
    expires_in: ttlSeconds,
    scope: scopeStr,
    passport_id: passportId,
    agent_id: agent.agent_id,
    role_id: entry.role_id,
    passport,
  };
}

export interface RefreshTokenInput {
  grant_type: string;
  refresh_token: string;
  client_id: string;
  resource?: string;
  client_assertion_type?: string;
  client_assertion?: string;
  token_endpoint_url?: string;
}

/**
 * OAuth 2.1 Refresh Token Rotation:
 * Single-use refresh token exchange that re-checks live agent & role status,
 * clamps to current effective role permissions, and mints a fresh short-lived
 * Ed25519 AgentPassport + rotated refresh_token.
 */
export async function exchangeRefreshToken(
  input: RefreshTokenInput,
  options: CimdResolveOptions = {}
): Promise<{
  access_token: string;
  refresh_token: string;
  token_type: "Bearer";
  expires_in: number;
  scope: string;
  passport_id: string;
  agent_id: string;
  role_id: string;
  passport: AgentPassport;
}> {
  if (input.grant_type !== "refresh_token") {
    throw new Error("Unsupported grant_type (expected 'refresh_token')");
  }
  if (!input.refresh_token || !input.refresh_token.trim()) {
    throw new Error("Missing refresh_token");
  }

  const oauth = getOAuthStore();
  const oldHash = hashToken(input.refresh_token.trim());
  const record = oauth.refreshTokens.get(oldHash);
  if (!record) {
    throw new Error("Invalid or unknown refresh_token");
  }

  // OAuth 2.1 rotation replay defense: reusing an already-rotated token revokes all
  // refresh tokens for this client/agent pair.
  if (record.used) {
    for (const [h, rt] of oauth.refreshTokens.entries()) {
      if (rt.client_id === record.client_id && rt.agent_id === record.agent_id) {
        oauth.refreshTokens.delete(h);
      }
    }
    throw new Error("Refresh token reuse detected (all client refresh tokens revoked)");
  }

  const now = Date.now();
  if (now >= record.expires_at) {
    oauth.refreshTokens.delete(oldHash);
    throw new Error("Refresh token has expired");
  }
  if (input.client_id && record.client_id !== input.client_id) {
    throw new Error("client_id mismatch during refresh_token exchange");
  }
  if (input.resource && normalizeResourceUri(input.resource) !== record.resource) {
    throw new Error(
      `RFC 8707 resource mismatch: expected '${record.resource}', got '${normalizeResourceUri(input.resource)}'`
    );
  }

  if (record.cimd.token_endpoint_auth_method === "private_key_jwt") {
    if (
      input.client_assertion_type !==
      "urn:ietf:params:oauth:client-assertion-type:jwt-bearer"
    ) {
      throw new Error(
        "Client requires private_key_jwt: missing valid client_assertion_type"
      );
    }
    if (!input.client_assertion) {
      throw new Error("Client requires private_key_jwt: missing client_assertion");
    }
    const resolved = await resolveOAuthClient(record.client_id, options);
    const audience =
      input.token_endpoint_url ||
      `${new URL(record.resource).origin}/api/oauth/token`;
    const jwtCheck = verifyClientAssertionJwt({
      assertion: input.client_assertion,
      expectedClientId: record.client_id,
      expectedAudience: audience,
      jwks: resolved.jwks,
    });
    if (!jwtCheck.ok) {
      throw new Error(jwtCheck.reason || "private_key_jwt verification failed");
    }
  }

  const agent = getStoredAgent(record.agent_id);
  if (!agent) {
    throw new Error(`Enrolled agent '${record.agent_id}' not found`);
  }
  if (agent.status && agent.status !== "ACTIVE") {
    throw new Error(`Agent '${agent.agent_id}' is ${agent.status}; refresh denied`);
  }

  const role = getRole(record.role_id);
  if (role && role.active === false) {
    throw new Error(`Role '${record.role_id}' is inactive; refresh denied`);
  }

  // Mark old token used (keep entry briefly so replay detection triggers)
  record.used = true;

  const liveEffective = getAgentEffectivePermissions(agent.agent_id);
  const effectiveScope =
    liveEffective && liveEffective.active_roles.length > 0
      ? intersectScope(record.approved_scope, liveEffective.ceiling_scope)
      : record.approved_scope;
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
      mandate_intent: record.mandate_intent,
      ...(agent.house_rules && agent.house_rules.length > 0
        ? { house_rules: [...agent.house_rules] }
        : {}),
      scope: effectiveScope,
      issued_at: now,
      expires_at: now + ttlSeconds * 1000,
      status: "ACTIVE",
      role_id: record.role_id,
      ...(liveEffective
        ? {
            role_ids: liveEffective.active_roles,
            role_versions: liveEffective.role_versions,
            policy_version: agent.policy_version ?? 1,
          }
        : {}),
      sub: `root:${record.principal_id}`,
      act: {
        agent_id: agent.agent_id,
        client_id: record.client_id,
        role_id: record.role_id,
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
    client_id: record.client_id,
    role_id: record.role_id,
    principal_id: record.principal_id,
    resource: record.resource,
    scope_str: scopeStr,
    issued_at: now,
    expires_at: passport.expires_at,
  });

  const nextRefreshToken = `ap_rt_${crypto.randomBytes(32).toString("base64url")}`;
  const nextRefreshHash = hashToken(nextRefreshToken);
  oauth.refreshTokens.set(nextRefreshHash, {
    ...record,
    token_hash: nextRefreshHash,
    issued_at: now,
    expires_at: now + REFRESH_TOKEN_TTL_MS,
    used: false,
  });

  appendTrace({
    trace_id: `tr_${crypto.randomBytes(6).toString("hex")}`,
    timestamp: now,
    event_type: "MINT",
    agent_id: agent.agent_id,
    passport_id: passportId,
    action: "oauth:refresh_mcp_passport",
    resource: record.client_id,
    amount_cents: effectiveScope.max_spend_cents,
    status: "APPROVED",
    deterministic: {
      verdict: "ALLOW",
      reasons: [
        `Rotated OAuth 2.1 refresh_token for '${record.client_id}'`,
        `Re-evaluated live role '${record.role_id}' permissions`,
      ],
      latency_ms: 0.3,
    },
    result_preview: `Refreshed MCP Passport ${passportId} for ${record.cimd.client_name}`,
  });

  return {
    access_token: rawAccessToken,
    refresh_token: nextRefreshToken,
    token_type: "Bearer",
    expires_in: ttlSeconds,
    scope: scopeStr,
    passport_id: passportId,
    agent_id: agent.agent_id,
    role_id: record.role_id,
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

/**
 * Dynamically generated from the single source-of-truth CATALOG in `catalog.ts`
 * so MCP clients always see every built-in action permitted by their passport.
 */
function getBuiltInMcpTools(): McpToolDefinition[] {
  const tools: McpToolDefinition[] = [];
  for (const action of Object.keys(CATALOG)) {
    const def = catalogActionToMcpTool(action);
    if (def) tools.push(def);
  }
  return tools;
}

/**
 * Returns MCP tools permitted by BOTH the passport's scope AND the subject
 * agent's live policy (least-privilege dynamic tool discovery across built-in
 * CATALOG tools + Universal Downstream MCP Vault upstreams).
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
  const liveScope = agent?.ceiling_custom
    ? agent.ceiling_scope
    : liveEffective && liveEffective.role_ids.length > 0
      ? liveEffective.ceiling_scope
      : passport.scope;
  const effectiveScope = intersectScope(passport.scope, liveScope);

  const builtIn = getBuiltInMcpTools()
    .filter(
      (t) =>
        effectiveScope.providers.includes(t.provider) &&
        effectiveScope.actions.includes(t.action)
    )
    .map(({ name, description, inputSchema }) => ({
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
 * Executes an MCP `tools/call` through the unified Monotone Runtime Chief
 * (`verifyAndExecute`): Layer 1 Deterministic Policy Engine (<1ms) + Layer 2
 * Jev Semantic Judge (prompt injection, House Rules & proxy taint tracking) +
 * Auto-Quarantine + Outbound DLP + Vault Proxy + Action Journal.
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
  let params: Record<string, unknown>;

  const builtIn = parseBuiltInMcpToolCall(
    toolName,
    args,
    secrets.github_default_repo
  );
  if (builtIn) {
    provider = builtIn.provider;
    action = builtIn.action;
    resource = builtIn.resource;
    amountCents = builtIn.amount_cents;
    params = builtIn.params;
  } else {
    const parsedUpstream = parseUpstreamToolName(toolName);
    if (parsedUpstream) {
      provider = "mcp";
      action = parsedUpstream.action;
      resource = parsedUpstream.upstreamId;
      params = { ...args };
      delete params.untrusted_context;
    } else {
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

  const outcome = await verifyAndExecute(req, {
    skipRequestSignature: !canSignWithStoredKey,
  });

  if (outcome.trace.status === "APPROVED") {
    return {
      ok: true,
      status: "APPROVED",
      trace: outcome.trace,
      execution: outcome.execution,
    };
  }

  if (outcome.trace.status === "PENDING_APPROVAL") {
    const why =
      outcome.trace.semantic?.explanation ??
      outcome.trace.deterministic.reasons.join("; ");
    return {
      ok: false,
      status: "PENDING_APPROVAL",
      trace: outcome.trace,
      error: `Action escalated for human approval (trace_id=${outcome.trace.trace_id}): ${why}`,
    };
  }

  const reason =
    outcome.execution?.summary ??
    outcome.trace.semantic?.explanation ??
    outcome.trace.deterministic.reasons.join("; ");
  return {
    ok: false,
    status: "BLOCKED",
    trace: outcome.trace,
    execution: outcome.execution,
    error: reason || "Action blocked by Agent Passport",
  };
}
