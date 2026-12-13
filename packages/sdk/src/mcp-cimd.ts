import crypto from "node:crypto";

// ============================================================================
// Headless MCP OAuth 2.1 + CIMD Client Helpers (@agent-passport/sdk/mcp-cimd)
// Zero UI / Next.js dependencies — works in Node, Bun, Deno, or CLI agents.
// ============================================================================

export interface PkcePair {
  verifier: string;
  challenge: string;
  method: "S256";
}

export interface DiscoveredMcpAuth {
  resource: string;
  resourceMetadataUrl: string;
  authorizationServer: string;
  authorizationEndpoint: string;
  tokenEndpoint: string;
  cimdSupported: boolean;
  scopesSupported: string[];
}

export function createPkcePair(): PkcePair {
  const verifier = crypto.randomBytes(32).toString("base64url");
  const challenge = crypto
    .createHash("sha256")
    .update(verifier, "utf8")
    .digest("base64url");
  return { verifier, challenge, method: "S256" };
}

/**
 * Discovers an MCP server's OAuth 2.1 + CIMD configuration by probing the MCP
 * endpoint (401 -> RFC 9728 PRM -> RFC 8414 Authorization Server Metadata).
 */
export async function discoverMcpAuth(
  mcpUrl: string,
  options?: { fetchImpl?: typeof fetch }
): Promise<DiscoveredMcpAuth> {
  const fetchImpl = options?.fetchImpl ?? globalThis.fetch;
  const probe = await fetchImpl(mcpUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }),
  });

  if (probe.status !== 401) {
    throw new Error(
      `Expected 401 Unauthorized discovery challenge from ${mcpUrl}, got HTTP ${probe.status}`
    );
  }

  const wwwAuth = probe.headers.get("www-authenticate") ?? "";
  const match = /resource_metadata="([^"]+)"/i.exec(wwwAuth);
  if (!match) {
    throw new Error(
      `Missing RFC 9728 resource_metadata in WWW-Authenticate header: '${wwwAuth}'`
    );
  }

  const resourceMetadataUrl = match[1];
  const prmRes = await fetchImpl(resourceMetadataUrl, {
    headers: { Accept: "application/json" },
  });
  if (!prmRes.ok) {
    throw new Error(
      `Failed to fetch Protected Resource Metadata (${prmRes.status})`
    );
  }
  const prm = (await prmRes.json()) as {
    resource: string;
    authorization_servers?: string[];
    scopes_supported?: string[];
  };

  const authServer = prm.authorization_servers?.[0];
  if (!authServer) {
    throw new Error("PRM document does not list any authorization_servers");
  }

  const asUrl = `${authServer.replace(/\/$/, "")}/.well-known/oauth-authorization-server`;
  const asRes = await fetchImpl(asUrl, { headers: { Accept: "application/json" } });
  if (!asRes.ok) {
    throw new Error(
      `Failed to fetch Authorization Server Metadata (${asRes.status})`
    );
  }
  const asMeta = (await asRes.json()) as {
    authorization_endpoint: string;
    token_endpoint: string;
    client_id_metadata_document_supported?: boolean;
  };

  return {
    resource: prm.resource,
    resourceMetadataUrl,
    authorizationServer: authServer,
    authorizationEndpoint: asMeta.authorization_endpoint,
    tokenEndpoint: asMeta.token_endpoint,
    cimdSupported: Boolean(asMeta.client_id_metadata_document_supported),
    scopesSupported: prm.scopes_supported ?? [],
  };
}

/**
 * Builds the OAuth 2.1 + PKCE + RFC 8707 + CIMD authorization URL for user consent.
 */
export function buildCimdAuthorizeUrl(input: {
  authorizationEndpoint: string;
  cimdClientId: string;
  redirectUri: string;
  resource: string;
  pkce: PkcePair;
  scope?: string;
  state?: string;
}): string {
  const url = new URL(input.authorizationEndpoint);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", input.cimdClientId);
  url.searchParams.set("redirect_uri", input.redirectUri);
  url.searchParams.set("resource", input.resource);
  url.searchParams.set("code_challenge", input.pkce.challenge);
  url.searchParams.set("code_challenge_method", input.pkce.method);
  if (input.scope) url.searchParams.set("scope", input.scope);
  if (input.state) url.searchParams.set("state", input.state);
  return url.toString();
}

/**
 * Exchanges an OAuth 2.1 authorization code + PKCE verifier for a Passport-backed
 * MCP Bearer access token.
 */
export async function exchangeCodeForMcpToken(input: {
  tokenEndpoint: string;
  code: string;
  cimdClientId: string;
  redirectUri: string;
  resource: string;
  codeVerifier: string;
  clientAssertion?: string;
  fetchImpl?: typeof fetch;
}): Promise<{
  access_token: string;
  token_type: "Bearer";
  expires_in: number;
  scope: string;
  passport_id: string;
  agent_id: string;
  role_id: string;
}> {
  const fetchImpl = input.fetchImpl ?? globalThis.fetch;
  const form = new URLSearchParams({
    grant_type: "authorization_code",
    code: input.code,
    client_id: input.cimdClientId,
    redirect_uri: input.redirectUri,
    resource: input.resource,
    code_verifier: input.codeVerifier,
  });

  if (input.clientAssertion) {
    form.set(
      "client_assertion_type",
      "urn:ietf:params:oauth:client-assertion-type:jwt-bearer"
    );
    form.set("client_assertion", input.clientAssertion);
  }

  const res = await fetchImpl(input.tokenEndpoint, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: form.toString(),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(
      data.error_description || data.error || `Token exchange failed (${res.status})`
    );
  }
  return data;
}
