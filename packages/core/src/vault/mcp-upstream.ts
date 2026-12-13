import type {
  AgentPassport,
  ExecutionResult,
  RegisterUpstreamMcpInput,
  UpstreamMcpServerSummary,
  UpstreamMcpTool,
} from "@agent-passport/contracts";
import { validateCimdUrl, type CimdResolveOptions } from "../auth/cimd";
import {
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
// Registers any remote Streamable HTTP MCP server with SSRF protection,
// server-only auth headers, least-privilege tool filtering, and outbound/inbound
// secret redaction. Zero UI / Next.js dependencies!
// ============================================================================

const UPSTREAM_TIMEOUT_MS = 10_000;
const UPSTREAM_MAX_BYTES = 512 * 1024;
const MCP_PROTOCOL_VERSION = "2025-06-18";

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
    const val = process.env[server.secret_env]?.trim();
    if (val) return val;
  }
  return "";
}

function redactSecretsFromText(text: string): string {
  const secrets = [
    getVaultSecrets().github_token,
    ...listAllUpstreamSecrets(),
  ].filter((s) => s && s.length >= 8);

  let clean = text;
  for (const secret of secrets) {
    if (clean.includes(secret)) {
      clean = clean.split(secret).join("[REDACTED_VAULT_SECRET]");
    }
  }
  return clean;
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

async function readCapped(res: Response, upstreamId: string): Promise<string> {
  const text = await res.text();
  if (Buffer.byteLength(text, "utf8") > UPSTREAM_MAX_BYTES) {
    throw new Error(
      `Upstream '${upstreamId}' response exceeded ${UPSTREAM_MAX_BYTES} bytes`
    );
  }
  return text;
}

// A Streamable HTTP server answers as plain JSON or as an SSE stream that
// carries the reply in a `data:` line. Take the JSON-RPC reply from either.
function parseRpcReply(text: string, contentType: string): Record<string, unknown> {
  if (!contentType.includes("text/event-stream")) {
    return JSON.parse(text) as Record<string, unknown>;
  }
  const replies = text
    .split(/\r?\n/)
    .filter((line) => line.startsWith("data:"))
    .map((line) => JSON.parse(line.slice(5)) as Record<string, unknown>)
    .filter((m) => "result" in m || "error" in m);
  if (!replies.length) throw new Error("no reply in stream");
  return replies[replies.length - 1];
}

async function postRpc(
  server: StoredUpstreamMcpServer,
  headers: Record<string, string>,
  message: Record<string, unknown>,
  options: CimdResolveOptions
): Promise<Response> {
  return (options.fetchImpl ?? fetch)(server.url, {
    method: "POST",
    headers,
    body: JSON.stringify({ jsonrpc: "2.0", ...message }),
    redirect: "error",
    signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
  });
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

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
    "User-Agent": "agent-passport-vault-proxy/1.0",
    ...(await authHeaders(server, options)),
  };

  // Servers that keep sessions refuse calls without a handshake; the rest
  // answer it and move on. If it fails, the real call below reports why.
  // ponytail: one handshake per call. Keep the session per server if latency matters.
  try {
    const hello = await postRpc(
      server,
      headers,
      {
        id: 0,
        method: "initialize",
        params: {
          protocolVersion: MCP_PROTOCOL_VERSION,
          capabilities: {},
          clientInfo: { name: "agent-passport", version: "1.0" },
        },
      },
      options
    );
    await hello.body?.cancel();
    const session = hello.headers.get("mcp-session-id");
    if (session) {
      headers["Mcp-Session-Id"] = session;
      headers["MCP-Protocol-Version"] = MCP_PROTOCOL_VERSION;
      const ack = await postRpc(server, headers, { method: "notifications/initialized" }, options);
      await ack.body?.cancel();
    }
  } catch {
    // Reported by the call below.
  }

  const res = await postRpc(server, headers, { id: Date.now(), method, params }, options);

  if (!res.ok) {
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

  const text = await readCapped(res, server.upstream_id);
  let parsed: Record<string, unknown>;
  try {
    parsed = parseRpcReply(text, (res.headers.get("content-type") ?? "").toLowerCase());
  } catch {
    throw new Error(
      `Upstream MCP '${server.upstream_id}' did not return valid JSON-RPC`
    );
  }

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
  const body = await readCapped(res, server.upstream_id);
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
 * Validates URL against SSRF, stores secret server-side, and optionally discovers tools.
 */
export async function registerUpstreamMcpServer(
  input: RegisterUpstreamMcpInput,
  options: CimdResolveOptions = {}
): Promise<{ summary: UpstreamMcpServerSummary; discovery_error?: string }> {
  const urlCheck = await validateCimdUrl(input.url, options, false);
  if (!urlCheck.ok) {
    throw new Error(urlCheck.error);
  }

  const existing = getStoredUpstreamMcpServer(input.upstream_id);
  const authHeader =
    input.auth_header !== undefined
      ? input.auth_header.trim()
      : existing?.auth_header ?? "";

  const server: StoredUpstreamMcpServer = {
    upstream_id: input.upstream_id,
    display_name: input.display_name,
    url: input.url,
    domain: urlCheck.domain,
    auth_header_name: input.auth_header_name || "Authorization",
    auth_header: authHeader,
    secret_env: input.secret_env ?? existing?.secret_env,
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
      discoveryError =
        err instanceof Error ? err.message : "Failed to discover upstream tools";
    }
  }

  const summary = upsertUpstreamMcpServer(server);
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
  return upsertUpstreamMcpServer(server);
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
