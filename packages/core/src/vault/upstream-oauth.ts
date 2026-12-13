import crypto from "node:crypto";
import { validateCimdUrl, type CimdResolveOptions } from "../auth/cimd";
import {
  getStoredUpstreamMcpServer,
  listStoredUpstreamMcpServers,
  upsertUpstreamMcpServer,
  type StoredUpstreamMcpServer,
  type UpstreamOAuthState,
} from "../store";

// ============================================================================
// The vault signing in to an MCP server with OAuth 2.1, the way an MCP client
// does: find the server's authorization server, register as a client, send a
// person to approve, keep the tokens. Agents never see them.
//
// ponytail: only servers that let clients register themselves (RFC 7591).
// A server that needs a hand-made client id wants a field for it here.
// ============================================================================

const TIMEOUT_MS = 10_000;
const SIGN_IN_WINDOW_MS = 10 * 60_000;
const CLIENT_NAME = "Agent Passport";

type Json = Record<string, unknown>;
const text = (v: unknown) => (typeof v === "string" && v ? v : undefined);
const random = (bytes: number) => crypto.randomBytes(bytes).toString("base64url");

async function send(
  url: string,
  init: RequestInit,
  options: CimdResolveOptions
): Promise<Response> {
  // Every address here comes from the other server, so each one is checked.
  const check = await validateCimdUrl(url, options, false);
  if (!check.ok) throw new Error(check.error);
  return (options.fetchImpl ?? fetch)(url, {
    ...init,
    redirect: "error",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
}

async function getJson(url: string, options: CimdResolveOptions): Promise<Json | undefined> {
  try {
    const res = await send(url, { headers: { Accept: "application/json" } }, options);
    if (!res.ok) return undefined;
    const data: unknown = await res.json();
    return data && typeof data === "object" ? (data as Json) : undefined;
  } catch {
    return undefined;
  }
}

async function discover(server: StoredUpstreamMcpServer, options: CimdResolveOptions) {
  const mcp = new URL(server.url);
  const path = mcp.pathname.replace(/\/$/, "");

  // An MCP server that wants OAuth answers 401 and says where its metadata is.
  let named: string | undefined;
  try {
    const res = await send(
      server.url,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
      },
      options
    );
    named = /resource_metadata="([^"]+)"/.exec(res.headers.get("www-authenticate") ?? "")?.[1];
    await res.body?.cancel();
  } catch {
    // Fall through to the well-known addresses.
  }

  let resource: Json | undefined;
  for (const url of [
    named,
    `${mcp.origin}/.well-known/oauth-protected-resource${path}`,
    `${mcp.origin}/.well-known/oauth-protected-resource`,
  ]) {
    if (url && (resource = await getJson(url, options))) break;
  }

  const servers = resource?.authorization_servers;
  // Older servers are their own authorization server.
  const issuer = new URL((Array.isArray(servers) && text(servers[0])) || mcp.origin);
  const issuerPath = issuer.pathname.replace(/\/$/, "");
  let meta: Json | undefined;
  for (const url of [
    `${issuer.origin}/.well-known/oauth-authorization-server${issuerPath}`,
    `${issuer.origin}/.well-known/openid-configuration${issuerPath}`,
    `${issuer.origin}${issuerPath}/.well-known/openid-configuration`,
  ]) {
    if ((meta = await getJson(url, options))) break;
  }

  const authorization_endpoint = text(meta?.authorization_endpoint);
  const token_endpoint = text(meta?.token_endpoint);
  if (!authorization_endpoint || !token_endpoint) {
    throw new Error(
      `${server.domain} does not offer OAuth sign-in. Connect it with a token instead.`
    );
  }
  const scopes = resource?.scopes_supported;
  return {
    authorization_endpoint,
    token_endpoint,
    registration_endpoint: text(meta?.registration_endpoint),
    scope: Array.isArray(scopes) ? scopes.filter((s) => typeof s === "string").join(" ") : undefined,
  };
}

async function registerClient(
  endpoint: string,
  redirectUri: string,
  options: CimdResolveOptions
): Promise<Pick<UpstreamOAuthState, "client_id" | "client_secret">> {
  const res = await send(
    endpoint,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({
        client_name: CLIENT_NAME,
        redirect_uris: [redirectUri],
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
        token_endpoint_auth_method: "none",
      }),
    },
    options
  );
  const data = (await res.json().catch(() => ({}))) as Json;
  const client_id = text(data.client_id);
  if (!res.ok || !client_id) {
    throw new Error(
      `The server refused to register a client (HTTP ${res.status}${text(data.error_description) ? `: ${text(data.error_description)}` : ""})`
    );
  }
  return { client_id, client_secret: text(data.client_secret) };
}

/**
 * Starts a sign-in and returns the address to send the person to. The server
 * sends them back to `redirectUri` with a code for finishUpstreamOAuth.
 */
export async function beginUpstreamOAuth(
  upstreamId: string,
  redirectUri: string,
  options: CimdResolveOptions = {}
): Promise<string> {
  const server = getStoredUpstreamMcpServer(upstreamId);
  if (!server) throw new Error(`'${upstreamId}' is not in the vault`);

  let oauth = server.oauth;
  // A client is registered for one return address; a new address needs a new client.
  if (!oauth?.client_id || oauth.redirect_uri !== redirectUri) {
    const found = await discover(server, options);
    if (!found.registration_endpoint) {
      throw new Error(
        `${server.domain} does not let new apps register themselves. Connect it with a token instead.`
      );
    }
    const client = await registerClient(found.registration_endpoint, redirectUri, options);
    oauth = {
      authorization_endpoint: found.authorization_endpoint,
      token_endpoint: found.token_endpoint,
      redirect_uri: redirectUri,
      scope: found.scope,
      ...client,
    };
  }

  const check = await validateCimdUrl(oauth.authorization_endpoint, options, false);
  if (!check.ok) throw new Error(check.error);

  const pending = { state: random(24), code_verifier: random(32), created_at: Date.now() };
  server.oauth = { ...oauth, pending };
  upsertUpstreamMcpServer(server);

  const url = new URL(oauth.authorization_endpoint);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", oauth.client_id);
  url.searchParams.set("redirect_uri", redirectUri);
  url.searchParams.set("state", pending.state);
  url.searchParams.set(
    "code_challenge",
    crypto.createHash("sha256").update(pending.code_verifier).digest("base64url")
  );
  url.searchParams.set("code_challenge_method", "S256");
  url.searchParams.set("resource", server.url);
  if (oauth.scope) url.searchParams.set("scope", oauth.scope);
  return url.toString();
}

async function askForTokens(
  server: StoredUpstreamMcpServer,
  oauth: UpstreamOAuthState,
  grant: Record<string, string>,
  options: CimdResolveOptions
): Promise<void> {
  const body = new URLSearchParams({ ...grant, client_id: oauth.client_id, resource: server.url });
  if (oauth.client_secret) body.set("client_secret", oauth.client_secret);
  const res = await send(
    oauth.token_endpoint,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json",
      },
      body,
    },
    options
  );
  const data = (await res.json().catch(() => ({}))) as Json;
  const access_token = text(data.access_token);
  if (!res.ok || !access_token) {
    throw new Error(
      text(data.error_description) ?? text(data.error) ?? `Token request failed (HTTP ${res.status})`
    );
  }
  server.oauth = {
    ...oauth,
    pending: undefined,
    access_token,
    // Servers that rotate refresh tokens send a new one; the rest keep the old.
    refresh_token: text(data.refresh_token) ?? oauth.refresh_token,
    expires_at:
      typeof data.expires_in === "number" ? Date.now() + data.expires_in * 1000 : undefined,
  };
  upsertUpstreamMcpServer(server);
}

/** Second half of the sign-in: trades the code for tokens. Returns the system's id. */
export async function finishUpstreamOAuth(
  state: string,
  code: string,
  options: CimdResolveOptions = {}
): Promise<string> {
  const server = listStoredUpstreamMcpServers().find(
    (s) => s.oauth?.pending && s.oauth.pending.state === state
  );
  const pending = server?.oauth?.pending;
  if (!server?.oauth || !pending || Date.now() - pending.created_at > SIGN_IN_WINDOW_MS) {
    throw new Error("This sign-in was not started here, or it took too long. Start it again.");
  }
  await askForTokens(
    server,
    server.oauth,
    {
      grant_type: "authorization_code",
      code,
      redirect_uri: server.oauth.redirect_uri,
      code_verifier: pending.code_verifier,
    },
    options
  );
  return server.upstream_id;
}

// One refresh at a time per system: a rotated refresh token works only once.
const refreshing = new Map<string, Promise<void>>();

/** The access token to call this server with, refreshed first when it is about to expire. */
export async function upstreamAccessToken(
  server: StoredUpstreamMcpServer,
  options: CimdResolveOptions = {}
): Promise<string> {
  const oauth = server.oauth;
  if (!oauth?.access_token) {
    throw new Error(`Nobody has signed in to '${server.display_name}' yet. Sign in from the vault.`);
  }
  const expiring = oauth.expires_at !== undefined && oauth.expires_at - 60_000 < Date.now();
  if (expiring && oauth.refresh_token) {
    let run = refreshing.get(server.upstream_id);
    if (!run) {
      run = askForTokens(
        server,
        oauth,
        { grant_type: "refresh_token", refresh_token: oauth.refresh_token },
        options
      ).finally(() => refreshing.delete(server.upstream_id));
      refreshing.set(server.upstream_id, run);
    }
    try {
      await run;
    } catch {
      forgetUpstreamTokens(server);
      throw new Error(`The sign-in to '${server.display_name}' expired. Sign in again from the vault.`);
    }
  }
  return server.oauth?.access_token ?? oauth.access_token;
}

/** Drops the tokens (kept: the registered client), so the vault shows "sign in". */
export function forgetUpstreamTokens(server: StoredUpstreamMcpServer): void {
  if (!server.oauth) return;
  server.oauth = {
    ...server.oauth,
    access_token: undefined,
    refresh_token: undefined,
    expires_at: undefined,
  };
  upsertUpstreamMcpServer(server);
}
