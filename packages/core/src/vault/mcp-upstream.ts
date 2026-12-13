import type {
  AgentPassport,
  ExecutionResult,
  RegisterUpstreamMcpInput,
  UpstreamMcpServerSummary,
  UpstreamMcpTool,
} from "@agent-passport/contracts";
import {
  pinnedFetch,
  validateCimdUrl,
  type CimdResolveOptions,
  type ResolvedIp,
} from "../auth/cimd";
import {
  getServiceToken,
  getStoredUpstreamMcpServer,
  getVaultSecrets,
  listAllUpstreamSecrets,
  listUpstreamMcpServers,
  upsertUpstreamMcpServer,
  type StoredUpstreamMcpServer,
} from "../store";
import { forgetUpstreamTokens, upstreamAccessToken } from "./upstream-oauth";

// ============================================================================
// Universal Downstream MCP Vault Proxy
// Registers any remote Streamable HTTP MCP server with DNS-pinned SSRF protection,
// server-only auth headers, locked-down secret_env allowlist, least-privilege tool
// filtering, full Streamable HTTP (SSE + Mcp-Session-Id), and complete inbound
// secret redaction. Zero UI / Next.js dependencies!
// ============================================================================

const UPSTREAM_TIMEOUT_MS = 10_000;
const UPSTREAM_MAX_BYTES = 512 * 1024;
const MCP_PROTOCOL_VERSION = "2025-06-18";
const MCP_CLIENT_INFO = {
  name: "agent-passport-vault-proxy",
  version: "0.1.0",
};

/** Only explicitly namespaced env vars may be referenced by upstream MCP servers. */
export const UPSTREAM_SECRET_ENV_PATTERN = /^AP_UPSTREAM_SECRET_[A-Z0-9_]+$/;

/** Per-upstream `Mcp-Session-Id` cache for Streamable HTTP sessions. */
const upstreamSessions = new Map<string, string>();
/** Tracks the URL for which we have already attempted an `initialize` handshake. */
const upstreamInitializedUrls = new Map<string, string>();

let rpcIdCounter = 1;
function nextRpcId(): number {
  return rpcIdCounter++;
}

/** Clears cached Streamable HTTP session state (useful on re-registration or tests). */
export function clearUpstreamSessionCache(upstreamId?: string): void {
  if (upstreamId) {
    upstreamSessions.delete(upstreamId);
    upstreamInitializedUrls.delete(upstreamId);
  } else {
    upstreamSessions.clear();
    upstreamInitializedUrls.clear();
  }
}

function validateSecretEnvName(secretEnv: string | undefined): string | undefined {
  if (secretEnv === undefined) return undefined;
  const trimmed = secretEnv.trim();
  if (!trimmed) return undefined;
  if (!UPSTREAM_SECRET_ENV_PATTERN.test(trimmed)) {
    throw new Error(
      `Invalid secret_env '${trimmed}': must match ${UPSTREAM_SECRET_ENV_PATTERN.source} (arbitrary process environment variables are not allowed)`
    );
  }
  return trimmed;
}

function sanitizeUpstreamSummary(
  summary: UpstreamMcpServerSummary,
  server: StoredUpstreamMcpServer
): UpstreamMcpServerSummary {
  if (server.secret_env && !server.auth_header.trim()) {
    return {
      ...summary,
      auth_header_masked: `env:${server.secret_env}`,
    };
  }
  return summary;
}

function isToolAllowedByUpstreamPolicy(
  toolName: string,
  allowedTools: readonly string[],
  blockedTools: readonly string[]
): boolean {
  if (blockedTools.includes(toolName) || blockedTools.includes("*")) {
    return false;
  }
  if (allowedTools.includes("*") || allowedTools.includes(toolName)) {
    return true;
  }
  return false;
}

function resolveUpstreamAuthHeader(server: StoredUpstreamMcpServer): string {
  if (server.auth_header.trim()) return server.auth_header.trim();
  if (server.secret_env) {
    if (!UPSTREAM_SECRET_ENV_PATTERN.test(server.secret_env)) {
      return "";
    }
    const val = process.env[server.secret_env]?.trim();
    if (val) return val;
  }
  return "";
}

/**
 * Redacts all known Vault secrets (GitHub, Slack, Linear, Vercel, and all
 * registered upstream MCP credentials) including exact strings, URL-encoded,
 * base64, and base64url encodings.
 */
export function redactSecretsFromText(text: string): string {
  if (!text) return text;

  const rawCandidates = [
    getVaultSecrets().github_token,
    getServiceToken("slack"),
    getServiceToken("linear"),
    getServiceToken("vercel"),
    ...listAllUpstreamSecrets(),
  ];

  const baseSecrets = new Set<string>();
  for (const raw of rawCandidates) {
    if (!raw) continue;
    const trimmed = raw.trim();
    if (trimmed.length >= 8) {
      baseSecrets.add(trimmed);
      const bearer = /^Bearer\s+(.+)$/i.exec(trimmed);
      if (bearer?.[1] && bearer[1].trim().length >= 8) {
        baseSecrets.add(bearer[1].trim());
      }
    }
  }

  const variants = new Set<string>();
  for (const secret of baseSecrets) {
    variants.add(secret);
    const urlEncoded = encodeURIComponent(secret);
    if (urlEncoded.length >= 8) variants.add(urlEncoded);
    const b64 = Buffer.from(secret, "utf8").toString("base64");
    if (b64.length >= 8) variants.add(b64);
    const b64Url = Buffer.from(secret, "utf8").toString("base64url");
    if (b64Url.length >= 8) variants.add(b64Url);
  }

  // Replace longer encoded/prefixed variants before shorter substrings
  const sortedVariants = Array.from(variants).sort((a, b) => b.length - a.length);

  let clean = text;
  for (const variant of sortedVariants) {
    if (clean.includes(variant)) {
      clean = clean.split(variant).join("[REDACTED_VAULT_SECRET]");
    }
  }
  return clean;
}

async function readBoundedText(
  res: Response,
  maxBytes: number,
  upstreamId: string
): Promise<string> {
  const contentLength = res.headers.get("content-length");
  if (contentLength && Number(contentLength) > maxBytes) {
    throw new Error(
      `Upstream MCP '${upstreamId}' response exceeded ${maxBytes} bytes`
    );
  }

  if (!res.body) {
    const text = await res.text();
    if (Buffer.byteLength(text, "utf8") > maxBytes) {
      throw new Error(
        `Upstream MCP '${upstreamId}' response exceeded ${maxBytes} bytes`
      );
    }
    return text;
  }

  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new Error(
          `Upstream MCP '${upstreamId}' response exceeded ${maxBytes} bytes`
        );
      }
      chunks.push(value);
    }
  }

  return Buffer.concat(chunks.map((c) => Buffer.from(c))).toString("utf8");
}

function isJsonRpcResponseObject(val: unknown): val is Record<string, unknown> {
  if (!val || typeof val !== "object" || Array.isArray(val)) return false;
  const obj = val as Record<string, unknown>;
  return "result" in obj || "error" in obj;
}

function extractMatchingJsonRpcFromPayload(
  payload: string,
  expectedId: number | string | null
): { exact?: Record<string, unknown>; candidate?: Record<string, unknown> } {
  const trimmed = payload.trim();
  if (!trimmed || trimmed === "[DONE]") return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return {};
  }

  const items = Array.isArray(parsed) ? parsed : [parsed];
  let candidate: Record<string, unknown> | undefined;
  for (const item of items) {
    if (!isJsonRpcResponseObject(item)) continue;
    candidate = item;
    if (expectedId !== null && item.id === expectedId) {
      return { exact: item, candidate: item };
    }
  }
  return { candidate };
}

function parseSseEventBlock(block: string): string {
  const dataLines: string[] = [];
  for (const rawLine of block.split(/\r?\n/)) {
    if (!rawLine || rawLine.startsWith(":")) continue;
    if (rawLine.startsWith("data:")) {
      const rest = rawLine.slice(5);
      dataLines.push(rest.startsWith(" ") ? rest.slice(1) : rest);
    }
  }
  return dataLines.join("\n");
}

async function readBoundedSseJsonRpc(
  res: Response,
  expectedId: number | string | null,
  maxBytes: number,
  upstreamId: string
): Promise<Record<string, unknown>> {
  const contentLength = res.headers.get("content-length");
  if (contentLength && Number(contentLength) > maxBytes) {
    throw new Error(
      `Upstream MCP '${upstreamId}' SSE response exceeded ${maxBytes} bytes`
    );
  }

  let lastCandidate: Record<string, unknown> | undefined;

  const inspectBlocks = (blocks: string[]): Record<string, unknown> | undefined => {
    for (const block of blocks) {
      const dataPayload = parseSseEventBlock(block);
      if (!dataPayload) continue;
      const { exact, candidate } = extractMatchingJsonRpcFromPayload(
        dataPayload,
        expectedId
      );
      if (exact) return exact;
      if (candidate) lastCandidate = candidate;
    }
    return undefined;
  };

  if (!res.body) {
    const text = await res.text();
    if (Buffer.byteLength(text, "utf8") > maxBytes) {
      throw new Error(
        `Upstream MCP '${upstreamId}' SSE response exceeded ${maxBytes} bytes`
      );
    }
    const exact = inspectBlocks(text.split(/\r?\n\r?\n/));
    if (exact) return exact;
    if (lastCandidate) return lastCandidate;
    throw new Error(
      `Upstream MCP '${upstreamId}' SSE stream contained no JSON-RPC response`
    );
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder("utf-8");
  let totalBytes = 0;
  let buffer = "";

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        totalBytes += value.byteLength;
        if (totalBytes > maxBytes) {
          await reader.cancel();
          throw new Error(
            `Upstream MCP '${upstreamId}' SSE response exceeded ${maxBytes} bytes`
          );
        }
        buffer += decoder.decode(value, { stream: true });
        const parts = buffer.split(/\r?\n\r?\n/);
        buffer = parts.pop() ?? "";
        const exact = inspectBlocks(parts);
        if (exact) {
          await reader.cancel();
          return exact;
        }
      }
    }

    buffer += decoder.decode();
    if (buffer.trim()) {
      const exact = inspectBlocks(buffer.split(/\r?\n\r?\n/));
      if (exact) return exact;
    }
  } finally {
    reader.releaseLock();
  }

  if (lastCandidate) return lastCandidate;
  throw new Error(
    `Upstream MCP '${upstreamId}' SSE stream contained no JSON-RPC response`
  );
}

async function parseUpstreamRpcResponse(
  res: Response,
  expectedId: number | string | null,
  upstreamId: string
): Promise<Record<string, unknown>> {
  const contentType = (res.headers.get("content-type") ?? "").toLowerCase();
  if (contentType.includes("text/event-stream")) {
    return readBoundedSseJsonRpc(res, expectedId, UPSTREAM_MAX_BYTES, upstreamId);
  }

  const text = await readBoundedText(res, UPSTREAM_MAX_BYTES, upstreamId);
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error(
      `Upstream MCP '${upstreamId}' did not return valid JSON-RPC`
    );
  }

  if (Array.isArray(parsed)) {
    const exact = parsed.find(
      (item) => isJsonRpcResponseObject(item) && item.id === expectedId
    );
    if (exact && isJsonRpcResponseObject(exact)) return exact;
    const fallback = parsed.find(isJsonRpcResponseObject);
    if (fallback) return fallback;
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error(
      `Upstream MCP '${upstreamId}' did not return valid JSON-RPC object`
    );
  }

  return parsed as Record<string, unknown>;
}

async function authHeaders(
  server: StoredUpstreamMcpServer,
  options: CimdResolveOptions
): Promise<Record<string, string>> {
  if (server.oauth) {
    return { Authorization: `Bearer ${await upstreamAccessToken(server, options)}` };
  }
  const secret = resolveUpstreamAuthHeader(server);
  return secret ? { [server.auth_header_name || "Authorization"]: secret } : {};
}

async function postUpstreamHttp(
  server: StoredUpstreamMcpServer,
  body: Record<string, unknown>,
  sessionId: string | undefined,
  resolvedIps: ResolvedIp[] | undefined,
  options: CimdResolveOptions
): Promise<Response> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
    "MCP-Protocol-Version": MCP_PROTOCOL_VERSION,
    "User-Agent": "agent-passport-vault-proxy/1.0",
    ...(await authHeaders(server, options)),
  };
  if (sessionId) {
    headers["Mcp-Session-Id"] = sessionId;
  }

  const reqInit: RequestInit & { signal?: AbortSignal } = {
    method: "POST",
    headers,
    body: JSON.stringify(body),
    redirect: "error",
    signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
  };

  if (options.fetchImpl) {
    return options.fetchImpl(server.url, reqInit);
  }
  if (resolvedIps && resolvedIps.length > 0) {
    return pinnedFetch(server.url, reqInit, resolvedIps);
  }
  return fetch(server.url, reqInit);
}

async function drainResponseQuietly(res: Response): Promise<void> {
  try {
    if (res.body) {
      await res.body.cancel();
    }
  } catch {
    // ignore cleanup errors
  }
}

/**
 * Attempts a Streamable HTTP MCP `initialize` handshake (+ `notifications/initialized`
 * when a session is established). Gracefully falls back to stateless mode if the
 * upstream does not implement `initialize` or returns no `Mcp-Session-Id` header.
 */
async function ensureUpstreamSession(
  server: StoredUpstreamMcpServer,
  resolvedIps: ResolvedIp[] | undefined,
  options: CimdResolveOptions,
  forceReinitialize = false
): Promise<string | undefined> {
  const cachedUrl = upstreamInitializedUrls.get(server.upstream_id);
  if (!forceReinitialize && cachedUrl === server.url) {
    return upstreamSessions.get(server.upstream_id);
  }

  upstreamSessions.delete(server.upstream_id);
  upstreamInitializedUrls.set(server.upstream_id, server.url);

  const initId = nextRpcId();
  let initRes: Response;
  try {
    initRes = await postUpstreamHttp(
      server,
      {
        jsonrpc: "2.0",
        id: initId,
        method: "initialize",
        params: {
          protocolVersion: MCP_PROTOCOL_VERSION,
          capabilities: {},
          clientInfo: MCP_CLIENT_INFO,
        },
      },
      undefined,
      resolvedIps,
      options
    );
  } catch {
    // Proceed statelessly if upstream rejects or doesn't support initialize
    return undefined;
  }

  const sessionId = initRes.headers.get("mcp-session-id")?.trim() || undefined;
  if (!initRes.ok) {
    await drainResponseQuietly(initRes);
    return undefined;
  }

  // Consume initialize body (supports both JSON and SSE) so socket completes cleanly
  try {
    await parseUpstreamRpcResponse(initRes, initId, server.upstream_id);
  } catch {
    await drainResponseQuietly(initRes);
  }

  if (sessionId) {
    upstreamSessions.set(server.upstream_id, sessionId);
    try {
      const notifyRes = await postUpstreamHttp(
        server,
        {
          jsonrpc: "2.0",
          method: "notifications/initialized",
        },
        sessionId,
        resolvedIps,
        options
      );
      await drainResponseQuietly(notifyRes);
    } catch {
      // Non-fatal: some upstreams do not require notifications/initialized
    }
  }

  return sessionId;
}

async function callUpstreamJsonRpc(
  server: StoredUpstreamMcpServer,
  method: string,
  params: Record<string, unknown>,
  options: CimdResolveOptions = {}
): Promise<Record<string, unknown>> {
  const urlCheck = await validateCimdUrl(server.url, options, false);
  if (!urlCheck.ok) {
    throw new Error(`Upstream MCP SSRF/URL check failed: ${urlCheck.error}`);
  }

  const resolvedIps = urlCheck.resolvedIps;
  let sessionId = await ensureUpstreamSession(server, resolvedIps, options, false);

  const invokeOnce = async (
    activeSessionId: string | undefined
  ): Promise<{ res: Response; id: number }> => {
    const id = nextRpcId();
    const res = await postUpstreamHttp(
      server,
      {
        jsonrpc: "2.0",
        id,
        method,
        params,
      },
      activeSessionId,
      resolvedIps,
      options
    );
    return { res, id };
  };

  let { res, id } = await invokeOnce(sessionId);

  // Per MCP Streamable HTTP spec, 400/404 can indicate an expired or required session.
  // Clear cached session, re-initialize once, and retry if a session was established.
  if (res.status === 400 || res.status === 404) {
    await drainResponseQuietly(res);
    clearUpstreamSessionCache(server.upstream_id);
    const refreshedSession = await ensureUpstreamSession(
      server,
      resolvedIps,
      options,
      true
    );
    if (refreshedSession && refreshedSession !== sessionId) {
      sessionId = refreshedSession;
      ({ res, id } = await invokeOnce(sessionId));
    } else {
      throw new Error(
        `Upstream MCP '${server.upstream_id}' returned HTTP ${res.status}`
      );
    }
  }

  if (!res.ok) {
    await drainResponseQuietly(res);
    if (res.status === 401 && server.oauth) {
      forgetUpstreamTokens(server);
      throw new Error(
        `'${server.display_name}' no longer accepts the sign-in. Sign in again from the vault.`
      );
    }
    throw new Error(
      `Upstream MCP '${server.upstream_id}' returned HTTP ${res.status}`
    );
  }

  // Update cached session if server rotated or issued one on this response
  const returnedSessionId = res.headers.get("mcp-session-id")?.trim();
  if (returnedSessionId) {
    upstreamSessions.set(server.upstream_id, returnedSessionId);
  }

  const parsed = await parseUpstreamRpcResponse(res, id, server.upstream_id);

  if (parsed.error && typeof parsed.error === "object") {
    const errObj = parsed.error as { message?: unknown };
    throw new Error(
      typeof errObj.message === "string"
        ? errObj.message
        : `Upstream MCP '${server.upstream_id}' returned JSON-RPC error`
    );
  }

  return (parsed.result as Record<string, unknown>) ?? {};
}

// ----------------------------------------------------------------------------
// Any HTTP API with a key. Stored like an MCP server, but it has exactly one
// tool, `request`, and the vault adds the key to each call it lets through.
// ponytail: one tool means a passport allows every method on that API. Split
// into read and write tools when a passport should be able to grant only GET.
// ----------------------------------------------------------------------------

const HTTP_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"];
const HTTP_MAX_REPLY_CHARS = 20_000;

function httpApiTools(server: StoredUpstreamMcpServer): UpstreamMcpTool[] {
  return [
    {
      name: "request",
      namespaced_name: `${server.upstream_id}__request`,
      action: `mcp:${server.upstream_id}:request`,
      description: `[${server.upstream_id}] Call the ${server.display_name} API at ${server.url}. The key is added for you; never send one.`,
      inputSchema: {
        type: "object",
        properties: {
          method: { type: "string", enum: HTTP_METHODS },
          path: {
            type: "string",
            description: "Path under the base URL, starting with '/'.",
          },
          query: {
            type: "object",
            description: "Query string parameters.",
            additionalProperties: { type: "string" },
          },
          body: { description: "JSON body for POST, PUT and PATCH." },
        },
        required: ["method", "path"],
      },
    },
  ];
}

async function callHttpApi(
  server: StoredUpstreamMcpServer,
  args: Record<string, unknown>,
  options: CimdResolveOptions
): Promise<{ ok: boolean; text: string }> {
  const method = String(args.method ?? "GET").toUpperCase();
  if (!HTTP_METHODS.includes(method)) {
    throw new Error(`Method must be one of ${HTTP_METHODS.join(", ")}`);
  }
  const path = typeof args.path === "string" ? args.path : "";
  if (!path.startsWith("/")) throw new Error("path must start with '/'");

  // The key may only ever travel to the address it was stored for: the URL is
  // built on the stored origin, then checked again after the parser has
  // resolved any '..' or odd slashes in the path.
  const base = new URL(server.url);
  const basePath = base.pathname.replace(/\/$/, "");
  const url = new URL(`${base.origin}${basePath}${path}`);
  url.hash = "";
  if (
    url.origin !== base.origin ||
    !(url.pathname === basePath || url.pathname.startsWith(`${basePath}/`))
  ) {
    throw new Error("path leaves the address this key was stored for");
  }
  if (args.query && typeof args.query === "object") {
    for (const [k, v] of Object.entries(args.query)) {
      if (v !== undefined && v !== null) url.searchParams.set(k, String(v));
    }
  }
  const urlCheck = await validateCimdUrl(url.toString(), options, false);
  if (!urlCheck.ok) throw new Error(urlCheck.error);

  const sendsBody = args.body !== undefined && method !== "GET" && method !== "DELETE";
  const res = await (options.fetchImpl ?? fetch)(url, {
    method,
    headers: {
      Accept: "application/json",
      "User-Agent": "agent-passport-vault-proxy/1.0",
      ...(sendsBody ? { "Content-Type": "application/json" } : {}),
      ...(await authHeaders(server, options)),
    },
    body: sendsBody
      ? typeof args.body === "string"
        ? args.body
        : JSON.stringify(args.body)
      : undefined,
    // A redirect would carry the key to wherever the API points.
    redirect: "error",
    signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
  });
  const body = await readBoundedText(res, UPSTREAM_MAX_BYTES, server.upstream_id);
  const shown =
    body.length > HTTP_MAX_REPLY_CHARS
      ? `${body.slice(0, HTTP_MAX_REPLY_CHARS)}\n[cut: ${body.length - HTTP_MAX_REPLY_CHARS} more characters]`
      : body;
  return { ok: res.ok, text: `HTTP ${res.status}\n${shown}` };
}

function normalizeDiscoveredTools(
  upstreamId: string,
  rawResult: Record<string, unknown>,
  allowedTools: readonly string[],
  blockedTools: readonly string[]
): UpstreamMcpTool[] {
  const rawTools = Array.isArray(rawResult.tools) ? rawResult.tools : [];
  const tools: UpstreamMcpTool[] = [];

  for (const item of rawTools) {
    if (!item || typeof item !== "object") continue;
    const t = item as {
      name?: unknown;
      description?: unknown;
      inputSchema?: unknown;
    };
    if (typeof t.name !== "string" || !t.name.trim()) continue;
    const name = t.name.trim();
    if (!isToolAllowedByUpstreamPolicy(name, allowedTools, blockedTools)) {
      continue;
    }

    tools.push({
      name,
      namespaced_name: `${upstreamId}__${name}`,
      action: `mcp:${upstreamId}:${name}`,
      description:
        typeof t.description === "string"
          ? `[${upstreamId}] ${t.description}`
          : `[${upstreamId}] Upstream MCP tool '${name}'`,
      inputSchema:
        t.inputSchema &&
        typeof t.inputSchema === "object" &&
        !Array.isArray(t.inputSchema)
          ? (t.inputSchema as Record<string, unknown>)
          : { type: "object", properties: {} },
    });
  }

  return tools;
}

/**
 * Registers or updates a downstream MCP server inside the Access Keys Vault.
 * Validates URL against SSRF, enforces `secret_env` allowlist, stores secret
 * server-side, and optionally discovers tools.
 */
export async function registerUpstreamMcpServer(
  input: RegisterUpstreamMcpInput,
  options: CimdResolveOptions = {}
): Promise<{ summary: UpstreamMcpServerSummary; discovery_error?: string }> {
  const urlCheck = await validateCimdUrl(input.url, options, false);
  if (!urlCheck.ok) {
    throw new Error(urlCheck.error);
  }

  const validatedSecretEnv = validateSecretEnvName(input.secret_env);
  const existing = getStoredUpstreamMcpServer(input.upstream_id);
  const effectiveSecretEnv =
    input.secret_env !== undefined
      ? validatedSecretEnv
      : validateSecretEnvName(existing?.secret_env);

  const authHeader =
    input.auth_header !== undefined
      ? input.auth_header.trim()
      : existing?.auth_header ?? "";

  clearUpstreamSessionCache(input.upstream_id);

  const server: StoredUpstreamMcpServer = {
    upstream_id: input.upstream_id,
    display_name: input.display_name,
    url: input.url,
    domain: urlCheck.domain,
    auth_header_name: input.auth_header_name || "Authorization",
    auth_header: authHeader,
    secret_env: effectiveSecretEnv,
    allowed_tools: [...(input.allowed_tools ?? ["*"])],
    blocked_tools: [...(input.blocked_tools ?? [])],
    discovered_tools: existing?.discovered_tools ?? [],
    last_synced_at: existing?.last_synced_at,
    enabled: input.enabled ?? true,
    kind: input.kind ?? existing?.kind ?? "mcp",
  };

  // OAuth when asked for, and still OAuth when a signed-in system is saved
  // again without a key (renamed, switched off, tools re-picked).
  const usesSignIn =
    input.auth === "oauth" ||
    (input.auth === undefined && !authHeader && !server.secret_env && Boolean(existing?.oauth));
  if (usesSignIn) {
    server.auth_header = "";
    server.secret_env = undefined;
    // Tokens belong to one address; a new address means signing in again.
    server.oauth = existing?.url === input.url ? existing.oauth : undefined;
    if (!server.oauth?.access_token) {
      // Nothing to read yet: a person signs in next (beginUpstreamOAuth).
      return { summary: upsertUpstreamMcpServer(server) };
    }
  }
  if (server.kind === "http") {
    server.discovered_tools = httpApiTools(server);
    server.last_synced_at = Date.now();
    return { summary: upsertUpstreamMcpServer(server) };
  }

  let discoveryError: string | undefined;
  if (input.discover_tools !== false && server.enabled) {
    try {
      const result = await callUpstreamJsonRpc(server, "tools/list", {}, options);
      server.discovered_tools = normalizeDiscoveredTools(
        server.upstream_id,
        result,
        server.allowed_tools,
        server.blocked_tools
      );
      server.last_synced_at = Date.now();
    } catch (err) {
      discoveryError = redactSecretsFromText(
        err instanceof Error ? err.message : "Failed to discover upstream tools"
      );
    }
  }

  const summary = sanitizeUpstreamSummary(
    upsertUpstreamMcpServer(server),
    server
  );
  return { summary, ...(discoveryError ? { discovery_error: discoveryError } : {}) };
}

/**
 * Refreshes `tools/list` for an already-registered upstream MCP server.
 */
export async function syncUpstreamMcpTools(
  upstreamId: string,
  options: CimdResolveOptions = {}
): Promise<UpstreamMcpServerSummary> {
  const server = getStoredUpstreamMcpServer(upstreamId);
  if (!server) {
    throw new Error(`Upstream MCP server '${upstreamId}' not found`);
  }
  if (server.kind === "http") {
    server.discovered_tools = httpApiTools(server);
    server.last_synced_at = Date.now();
    return upsertUpstreamMcpServer(server);
  }
  const result = await callUpstreamJsonRpc(server, "tools/list", {}, options);
  server.discovered_tools = normalizeDiscoveredTools(
    server.upstream_id,
    result,
    server.allowed_tools,
    server.blocked_tools
  );
  server.last_synced_at = Date.now();
  return sanitizeUpstreamSummary(upsertUpstreamMcpServer(server), server);
}

/**
 * Checks whether a passport's CapabilityScope permits a specific upstream MCP tool.
 */
export function isUpstreamToolPermittedByScope(
  passport: AgentPassport,
  upstream: Pick<UpstreamMcpServerSummary, "upstream_id" | "domain">,
  tool: Pick<UpstreamMcpTool, "action">
): boolean {
  const scope = passport.scope;
  if (!scope.providers.includes("mcp")) return false;

  const actionAllowed =
    scope.actions.includes(tool.action) ||
    scope.actions.includes(`mcp:${upstream.upstream_id}:*`) ||
    scope.actions.includes("mcp:*");
  if (!actionAllowed) return false;

  const resourceAllowed =
    scope.allowed_resources.includes("*") ||
    scope.allowed_resources.includes(upstream.upstream_id) ||
    scope.allowed_resources.includes(upstream.domain);
  return resourceAllowed;
}

/**
 * Lists all upstream MCP tools visible to a given passport (least-privilege filtered).
 */
export function listPermittedUpstreamToolsForPassport(
  passport: AgentPassport
): Array<{
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}> {
  const out: Array<{
    name: string;
    description: string;
    inputSchema: Record<string, unknown>;
  }> = [];

  for (const upstream of listUpstreamMcpServers()) {
    if (!upstream.enabled) continue;
    for (const tool of upstream.discovered_tools) {
      if (isUpstreamToolPermittedByScope(passport, upstream, tool)) {
        out.push({
          name: tool.namespaced_name,
          description: tool.description,
          inputSchema: tool.inputSchema,
        });
      }
    }
  }

  return out;
}

/**
 * Parses a namespaced upstream tool name like `linear__create_issue`.
 */
export function parseUpstreamToolName(
  namespacedName: string
): { upstreamId: string; toolName: string; action: string } | undefined {
  const idx = namespacedName.indexOf("__");
  if (idx <= 0 || idx >= namespacedName.length - 2) return undefined;
  const upstreamId = namespacedName.slice(0, idx);
  const toolName = namespacedName.slice(idx + 2);
  if (!upstreamId || !toolName) return undefined;
  return {
    upstreamId,
    toolName,
    action: `mcp:${upstreamId}:${toolName}`,
  };
}

/**
 * Proxies an authorized tool call to a downstream MCP server, injecting
 * server-only auth headers and redacting any Vault secrets from the response.
 */
export async function executeUpstreamMcpTool(input: {
  upstreamId: string;
  toolName: string;
  args: Record<string, unknown>;
  dryRun?: boolean;
  options?: CimdResolveOptions;
}): Promise<ExecutionResult> {
  const server = getStoredUpstreamMcpServer(input.upstreamId);
  if (!server) {
    return {
      ok: false,
      summary: `Upstream MCP server '${input.upstreamId}' is not registered in Vault`,
    };
  }
  if (!server.enabled) {
    return {
      ok: false,
      summary: `Upstream MCP server '${input.upstreamId}' is currently disabled`,
    };
  }
  if (
    !isToolAllowedByUpstreamPolicy(
      input.toolName,
      server.allowed_tools,
      server.blocked_tools
    )
  ) {
    return {
      ok: false,
      summary: `Tool '${input.toolName}' is blocked by upstream policy on '${input.upstreamId}'`,
    };
  }

  if (input.dryRun) {
    return {
      ok: true,
      summary: `[DRY-RUN] Would proxy MCP call '${input.upstreamId}__${input.toolName}' to ${server.domain} (no upstream side effects)`,
      data: {
        mode: "dry_run",
        upstream_id: server.upstream_id,
        tool: input.toolName,
      },
    };
  }

  if (server.kind === "http") {
    try {
      const reply = await callHttpApi(server, input.args, input.options ?? {});
      return {
        ok: reply.ok,
        summary: redactSecretsFromText(reply.text),
        data: {
          mode: "live",
          upstream_id: server.upstream_id,
          domain: server.domain,
          tool: input.toolName,
        },
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : "request failed";
      return {
        ok: false,
        summary: redactSecretsFromText(`'${server.upstream_id}' request failed: ${msg}`),
      };
    }
  }

  try {
    const result = await callUpstreamJsonRpc(
      server,
      "tools/call",
      { name: input.toolName, arguments: input.args },
      input.options
    );

    const isError = result.isError === true;
    const content = Array.isArray(result.content) ? result.content : [];
    const textParts = content
      .map((c) =>
        c && typeof c === "object" && typeof (c as { text?: unknown }).text === "string"
          ? (c as { text: string }).text
          : ""
      )
      .filter(Boolean);

    const rawSummary =
      textParts.length > 0
        ? textParts.join("\n")
        : `Upstream MCP '${server.upstream_id}__${input.toolName}' completed`;

    const safeSummary = redactSecretsFromText(rawSummary);

    return {
      ok: !isError,
      summary: safeSummary,
      data: {
        mode: "live",
        upstream_id: server.upstream_id,
        domain: server.domain,
        tool: input.toolName,
      },
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Upstream MCP call failed";
    return {
      ok: false,
      summary: redactSecretsFromText(
        `Upstream MCP '${server.upstream_id}__${input.toolName}' failed: ${msg}`
      ),
    };
  }
}
