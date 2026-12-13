import { createHash, randomBytes, randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import type { AgentPassport, CapabilityScope, TraceEvent } from "@agent-passport/contracts";
import { executeMcpToolCall } from "@agent-passport/core/auth/oauth";
import { CATALOG, catalogActionToMcpTool } from "@agent-passport/core/catalog";
import { askForPassport } from "@agent-passport/core/chief/issuance";
import { VAULT_KEY_IDS, grantableScope, hasAccess } from "@/lib/vaultAccess";
import {
  agentForConnectionKey,
  appendTrace,
  getAgentEffectivePermissions,
  getPassport,
  getPendingPassport,
  getStateSnapshot,
  getStoredAgent,
  isChainActive,
  listConnectionKeyAgents,
  listUpstreamMcpServers,
  registerAgent,
  saveConnectionKey,
  updateVaultConfig,
} from "@agent-passport/core/store";

// The simple way in: a person creates a connection in Mission Control, pastes the command into their
// agent, and the agent talks MCP with that key. The agent starts with nothing. It asks for a passport
// in plain words (request_passport), a person grants or denies it, and every other tool call is
// checked against the passport it was granted.
//
// Connection keys are kept (hashed) in the core store, so they persist with everything else.
// ponytail: contracts has no auth method for a connection key, so the log shows these agents with the
// method on their profile ("ed25519"). Add one to AuthMethodSchema when contracts are next opened.

const KEY_PREFIX = "apk_";
const WAIT_MS = 90_000; // how long one tool call waits for a person before telling the agent to ask again
const DEFAULT_ROLE = "devops_ops"; // the most a connected agent can ever be granted

declare global {
  // eslint-disable-next-line no-var
  var __agentPassportConnections:
    | { lastRequest: Map<string, string>; seen: Map<string, number> }
    | undefined;
}

function connections() {
  const c = (globalThis.__agentPassportConnections ??= { lastRequest: new Map(), seen: new Map() });
  c.seen ??= new Map(); // added later: keeps a hot-reloaded server working
  return c;
}
const digest = (key: string) => createHash("sha256").update(key).digest("hex");

export const isConnectionKey = (token: string) => token.startsWith(KEY_PREFIX);

/** Registers the agent if it is new and returns a fresh key for it. The key is shown once. */
export function createConnection(name: string): { ok: true; agent_id: string; key: string } | { ok: false; error: string } {
  const agentId = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^[^a-z0-9]+|-+$/g, "")
    .slice(0, 64);
  if (!agentId) return { ok: false, error: "Give your agent a name, e.g. 'claude'" };

  const existing = getStoredAgent(agentId);
  if (existing?.is_sub_agent) return { ok: false, error: `'${agentId}' is a sub-agent and can't connect on its own` };
  if (!existing) {
    const made = registerAgent({ agent_id: agentId, display_name: name.trim(), role_id: DEFAULT_ROLE });
    if (!made.ok) return made;
    letAgentAskFor(agentId, listUpstreamMcpServers().filter((u) => u.enabled).map((u) => u.upstream_id));
  }

  const key = KEY_PREFIX + randomBytes(24).toString("base64url");
  // Earlier keys for this agent keep working: connecting twice must not cut off the first setup.
  saveConnectionKey(digest(key), agentId);
  connections().seen.delete(agentId); // the new key has not been used yet
  return { ok: true, agent_id: agentId, key };
}

// Looked up by hash, so the comparison leaks nothing about the key itself.
const agentForKey = (key: string) => agentForConnectionKey(digest(key));

// A connected agent may ask for anything in the vault. Asking is not having: a person still
// grants or denies each passport, and each agent's limits can be narrowed later on its page.
function letAgentAskFor(agentId: string, systemIds: string[]) {
  const scope = getAgentEffectivePermissions(agentId)?.ceiling_scope;
  if (!scope || !systemIds.length) return;
  const uniq = (items: string[]) => [...new Set(items)];
  updateVaultConfig({
    update_ceiling: {
      agent_id: agentId,
      ceiling_scope: {
        ...scope,
        providers: uniq([...scope.providers, "mcp"]),
        actions: uniq([...scope.actions, ...systemIds.map((id) => `mcp:${id}:*`)]),
        allowed_resources: uniq([...scope.allowed_resources, ...systemIds]),
      },
    },
  });
}

/**
 * Call when a key or system is added to the vault, so connected agents can ask for it.
 * An agent someone narrowed stays narrowed: it gets the new system only if it could already
 * use every other one, and it is switched on by hand otherwise (its page, Vault access).
 */
export function openSystemToConnectedAgents(systemId: string) {
  const others = listUpstreamMcpServers().filter((u) => u.enabled && u.upstream_id !== systemId);
  const { agents, roles = [] } = getStateSnapshot();
  for (const agentId of listConnectionKeyAgents()) {
    const agent = agents.find((a) => a.agent_id === agentId);
    const scope = getAgentEffectivePermissions(agentId)?.ceiling_scope;
    if (!agent || !scope) continue;
    const could = grantableScope(agent, roles);
    const narrowed =
      others.some((upstream) => !hasAccess(scope, { kind: "system", upstream })) ||
      VAULT_KEY_IDS.some((id) => hasAccess(could, { kind: "key", id }) && !hasAccess(scope, { kind: "key", id }));
    if (!narrowed) letAgentAskFor(agentId, [systemId]);
  }
}

/** Call when an agent is removed: its keys are gone from the store, this drops what we remembered of it. */
export function forgetConnection(agentId: string) {
  connections().seen.delete(agentId);
  connections().lastRequest.delete(agentId);
}

/** Agents holding a key, and when each last talked to us with it (null: never yet). */
export const connectedAgents = () =>
  listConnectionKeyAgents().map((agent_id) => ({ agent_id, seen_at: connections().seen.get(agent_id) ?? null }));

// ---------------------------------------------------------------------------

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const dollars = (cents: number) => `$${(cents / 100).toFixed(2)}`;

/** The person's answer to a request that was waiting, once there is one. */
function answerTo(traceId: string): TraceEvent | undefined {
  return getStateSnapshot().traces.find((t) => t.ref_trace_id === traceId && t.status !== "PENDING_APPROVAL");
}

async function waitForAnswer(traceId: string): Promise<TraceEvent | undefined> {
  const until = Date.now() + WAIT_MS;
  for (;;) {
    const answer = answerTo(traceId);
    if (answer || Date.now() > until) return answer;
    await sleep(400);
  }
}

/** The newest passport this agent can still use. */
function activePassport(agentId: string): AgentPassport | undefined {
  return getStateSnapshot()
    .passports.filter((p) => p.subject_agent_id === agentId && !p.parent_passport_id)
    .sort((a, b) => b.issued_at - a.issued_at)
    .map((p) => getPassport(p.passport_id))
    .find((p): p is AgentPassport => !!p && isChainActive(p).active);
}

function describeScope(scope: CapabilityScope): string {
  return [
    `- You may: ${scope.actions.join(", ")}`,
    `- On: ${scope.allowed_resources.join(", ")}`,
    `- Spending: ${scope.max_spend_cents ? `up to ${dollars(scope.max_spend_cents)} in total` : "none"}`,
  ].join("\n");
}

function describePassport(p: AgentPassport): string {
  const minutes = Math.max(0, Math.round((p.expires_at - Date.now()) / 60_000));
  return [
    `Passport ${p.passport_id} for the task: "${p.mandate_intent}"`,
    describeScope(p.scope),
    `- Expires in ${minutes} min`,
    "Anything outside this is blocked. For a different task, call request_passport again.",
  ].join("\n");
}

type ToolResult = { text: string; isError?: boolean; meta?: Record<string, unknown> };

async function passportDecision(traceId: string): Promise<ToolResult> {
  const answer = await waitForAnswer(traceId);
  if (!answer) {
    return {
      text: "A person has not answered yet. Your request is still waiting in Mission Control. Call passport_status to keep waiting; do not ask again.",
      meta: { status: "PENDING_APPROVAL", trace_id: traceId },
    };
  }
  const passport = answer.status === "APPROVED" ? getPassport(answer.passport_id) : undefined;
  if (!passport) {
    return {
      text: `Passport denied: ${answer.deterministic.reasons.join("; ")}. Do not retry the same request; tell the user it was refused.`,
      isError: true,
      meta: { status: "BLOCKED", trace_id: traceId },
    };
  }
  return { text: `Passport granted.\n${describePassport(passport)}`, meta: { status: "APPROVED", passport_id: passport.passport_id } };
}

async function requestPassport(agentId: string, args: Record<string, unknown>): Promise<ToolResult> {
  const task = typeof args.task === "string" ? args.task.trim() : "";
  if (task.length < 8) {
    return { text: "Describe the task in a sentence: what you will do, where, and any spending limit (e.g. 'up to $20 at vercel.com').", isError: true };
  }
  const result = await askForPassport(agentId, task.slice(0, 500));
  if (result.ok) return { text: `Passport granted.\n${describePassport(result.passport)}` };
  if (!result.pending) return { text: `No passport: ${result.error}`, isError: true, meta: { status: "BLOCKED", trace_id: result.trace.trace_id } };
  connections().lastRequest.set(agentId, result.trace.trace_id);
  return passportDecision(result.trace.trace_id);
}

async function passportStatus(agentId: string): Promise<ToolResult> {
  const waiting = connections().lastRequest.get(agentId);
  if (waiting && getPendingPassport(waiting)) return passportDecision(waiting);
  const passport = activePassport(agentId);
  if (passport) return { text: describePassport(passport), meta: { status: "APPROVED", passport_id: passport.passport_id } };
  const refused = waiting && answerTo(waiting);
  return {
    text: refused && refused.status === "BLOCKED"
      ? `Your last request was denied: ${refused.deterministic.reasons.join("; ")}`
      : "You hold no passport. Call request_passport with the task you want to do.",
    isError: true,
  };
}

async function useTool(agentId: string, toolName: string, args: Record<string, unknown>): Promise<ToolResult> {
  const passport = activePassport(agentId);
  if (!passport) {
    const reason = "No valid passport. Call request_passport first and wait for a person to grant it.";
    const trace: TraceEvent = {
      trace_id: `tr_${randomUUID()}`,
      timestamp: Date.now(),
      event_type: "EXECUTE",
      agent_id: agentId,
      passport_id: "none",
      action: toolName.replace("_", ":"),
      status: "BLOCKED",
      actor_id: agentId,
      actor_type: "agent",
      auth_method: "demo",
      deterministic: { verdict: "DENY", reasons: [reason], latency_ms: 0 },
    };
    appendTrace(trace);
    return { text: reason, isError: true, meta: { status: "BLOCKED", trace_id: trace.trace_id } };
  }

  const outcome = await executeMcpToolCall({ passport, toolName, args });
  const meta = { status: outcome.status, trace_id: outcome.trace.trace_id, passport_id: passport.passport_id, external_url: outcome.execution?.external_url };
  if (outcome.status !== "PENDING_APPROVAL") {
    return {
      text: outcome.ok ? (outcome.execution?.summary ?? "Done") : `Blocked: ${outcome.error ?? "not allowed by your passport"}`,
      isError: !outcome.ok,
      meta,
    };
  }

  // A person has to say yes to this one. Wait for them, so the agent gets a real answer.
  const answer = await waitForAnswer(outcome.trace.trace_id);
  if (!answer) return { text: `Still waiting for a person to approve this in Mission Control. ${outcome.error ?? ""} Try the same call again in a moment.`, isError: true, meta };
  return answer.status === "APPROVED"
    ? { text: answer.result_preview ?? "Approved and done", meta: { ...meta, status: "APPROVED", external_url: answer.external_url } }
    : { text: `Blocked: ${answer.deterministic.reasons.join("; ")}`, isError: true, meta: { ...meta, status: "BLOCKED" } };
}

const INSTRUCTIONS = [
  "Agent Passport holds the user's real keys (GitHub, payments, Slack, Linear, Vercel, and any other API or MCP server they added) so you never see them.",
  "You start with no access. Before using any other tool, call request_passport with one sentence describing the task:",
  "what you will do, where, and a spending limit if money is involved. A person then grants or denies it; the call waits for them.",
  "The passport you get covers only that task. Calls outside it are blocked, and some need a person's approval.",
  "If something is blocked, do not work around it: tell the user what was blocked and why.",
].join(" ");

const OWN_TOOLS = [
  {
    name: "request_passport",
    description:
      "Ask the person who owns the vault for a passport: temporary, minimal access for one task. Call this first. Waits until they grant or deny it.",
    inputSchema: {
      type: "object",
      properties: {
        task: {
          type: "string",
          description: "One sentence: what you will do, where, and any spending limit. E.g. 'File a bug report issue on the default repo and pay up to $20 at vercel.com for CI.'",
        },
      },
      required: ["task"],
    },
  },
  {
    name: "passport_status",
    description: "Show the passport you hold, or keep waiting for an answer to your last request.",
    inputSchema: { type: "object", properties: {} },
  },
];

function listTools() {
  const builtIn = Object.keys(CATALOG)
    .map((action) => catalogActionToMcpTool(action))
    .filter((t) => !!t)
    .map(({ name, description, inputSchema }) => ({
      name,
      description: `${description} Needs a passport that allows it.`,
      inputSchema,
    }));
  // Whatever the person added to the vault: MCP servers and plain API keys.
  const added = listUpstreamMcpServers()
    .filter((u) => u.enabled)
    .flatMap((u) => u.discovered_tools)
    .map((t) => ({
      name: t.namespaced_name,
      description: `${t.description} Needs a passport that allows it; name '${t.namespaced_name.split("__")[0]}' in your request.`,
      inputSchema: t.inputSchema,
    }));
  return [...OWN_TOOLS, ...builtIn, ...added];
}

const cors = { "Access-Control-Allow-Origin": "*" };

/** Answers one MCP JSON-RPC request from an agent that sent a connection key. */
export async function handleConnectionKeyMcp(request: Request, key: string): Promise<Response> {
  const agentId = agentForKey(key);
  if (!agentId) {
    return NextResponse.json(
      { jsonrpc: "2.0", id: null, error: { code: -32001, message: "Unknown connection key. Create a new connection in Mission Control." } },
      { status: 401, headers: cors }
    );
  }

  connections().seen.set(agentId, Date.now());

  let rpc: { id?: string | number | null; method?: string; params?: Record<string, unknown> };
  try {
    rpc = (await request.json()) as typeof rpc;
  } catch {
    return NextResponse.json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error: invalid JSON" } }, { status: 400, headers: cors });
  }
  const id = rpc.id ?? null;
  const reply = (result: unknown) => NextResponse.json({ jsonrpc: "2.0", id, result }, { headers: cors });

  switch (rpc.method) {
    case "initialize":
      return reply({
        protocolVersion: typeof rpc.params?.protocolVersion === "string" ? rpc.params.protocolVersion : "2025-06-18",
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "agent-passport", version: "1.0.0" },
        instructions: INSTRUCTIONS,
      });
    case "ping":
      return reply({});
    case "tools/list":
      return reply({ tools: listTools() });
    case "tools/call": {
      const name = typeof rpc.params?.name === "string" ? rpc.params.name : "";
      const raw = rpc.params?.arguments;
      const args = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
      const out =
        name === "request_passport"
          ? await requestPassport(agentId, args)
          : name === "passport_status"
            ? await passportStatus(agentId)
            : await useTool(agentId, name, args);
      return reply({ content: [{ type: "text", text: out.text }], isError: !!out.isError, _meta: { agent_id: agentId, ...out.meta } });
    }
    default:
      if (rpc.method?.startsWith("notifications/")) return new NextResponse(null, { status: 202, headers: cors });
      return NextResponse.json({ jsonrpc: "2.0", id, error: { code: -32601, message: `Method not found: '${rpc.method}'` } }, { headers: cors });
  }
}
