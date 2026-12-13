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

// ============================================================================
// Universal Downstream MCP Vault Proxy
// Registers any remote Streamable HTTP MCP server with SSRF protection,
// server-only auth headers, least-privilege tool filtering, and outbound/inbound
// secret redaction. Zero UI / Next.js dependencies!
// ============================================================================

const UPSTREAM_TIMEOUT_MS = 10_000;
const UPSTREAM_MAX_BYTES = 512 * 1024;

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
    Accept: "application/json",
    "User-Agent": "agent-passport-vault-proxy/1.0",
  };
  const secret = resolveUpstreamAuthHeader(server);
  if (secret) {
    headers[server.auth_header_name || "Authorization"] = secret;
  }

  const fetcher = options.fetchImpl ?? fetch;
  const res = await fetcher(server.url, {
    method: "POST",
    headers,
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: Date.now(),
      method,
      params,
    }),
    redirect: "error",
    signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
  });

  if (!res.ok) {
    throw new Error(
      `Upstream MCP '${server.upstream_id}' returned HTTP ${res.status}`
    );
  }

  const text = await res.text();
  if (Buffer.byteLength(text, "utf8") > UPSTREAM_MAX_BYTES) {
    throw new Error(
      `Upstream MCP '${server.upstream_id}' response exceeded ${UPSTREAM_MAX_BYTES} bytes`
    );
  }

  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(text) as Record<string, unknown>;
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
  };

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
