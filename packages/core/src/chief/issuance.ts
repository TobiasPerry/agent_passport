import { randomUUID } from "node:crypto";
import type {
  AgentPassport,
  CapabilityScope,
  PassportDelegateInput,
  PassportRequestInput,
  PrincipalIdentity,
  Provider,
  TraceEvent,
} from "@agent-passport/contracts";
import { authorizeCapability } from "../auth/authorize";
import { asPerson, distrust, identifyAgent, identifyOAuthAgent, type Who } from "../auth/identify";
import { serviceOf } from "../catalog";
import { intersectScope, isStrictSubset } from "../crypto/attenuation";
import { signedText, signPassport, verifyPassportChain } from "../crypto/passport";
import {
  appendTrace,
  dropPendingPassport,
  getAgentEffectivePermissions,
  getPassport,
  getPendingPassport,
  getRootKeys,
  getServiceToken,
  getStoredAgent,
  getVaultSecrets,
  isChainActive,
  listStoredUpstreamMcpServers,
  recordApprovalVote,
  registerSubAgent,
  savePassport,
  savePendingPassport,
} from "../store";
import { JEV_TIMEOUT_MS, ask, bool, namesPayee, tryJev } from "./jev";

// ============================================================================
// OWNED BY: DEV 2 (see DEV2_CHIEF_AGENTS.md)
// Issuance Chief (Solicita X) & Delegation Chief (Solicito P_A_B).
// ============================================================================

type Result =
  | { ok: true; passport: AgentPassport; trace: TraceEvent; chief_reasoning: string }
  | { ok: false; error: string; trace: TraceEvent; pending?: boolean }; // pending: a person has to approve it

// The only permissions a passport can be issued with. Jev (or the keywords, offline) picks sets;
// it never writes a scope. An action missing here, e.g. github:delete_repo, can't be granted.
const READ_CODE = ["github:read_repo", "github:list_files", "github:read_file"];

export const PERMISSION_SETS: Record<string, { actions: string[]; need: string; keywords: RegExp }> = {
  "repo-reader": {
    actions: READ_CODE,
    need: "reading, reviewing or summarising the code or files of a repository",
    keywords: /\b(read|review|inspect|look)\b/i,
  },
  "repo-lister": {
    actions: ["github:list_repos"],
    need: "listing which repositories exist",
    keywords: /\blist\b.*\brepos|\brepositories\b/i,
  },
  "issue-reader": {
    actions: ["github:list_issues"],
    need: "listing or reading existing GitHub issues",
    keywords: /\b(list|read|open|existing)\b.*\bissues\b/i,
  },
  "issue-reporter": {
    actions: ["github:create_issue"],
    need: "opening or filing a GitHub issue, ticket or bug report",
    keywords: /\b(issue|bug|ticket)\b/i,
  },
  "issue-commenter": {
    actions: ["github:list_issues", "github:comment_issue"],
    need: "commenting on or replying to an existing GitHub issue",
    keywords: /\b(comment|reply)\b.*\bissue\b/i,
  },
  "bug-fixer": {
    actions: [...READ_CODE, "github:list_issues", "github:create_issue"],
    need: "fixing, debugging or investigating a bug in code",
    keywords: /\b(fix|debug|investigate)\b/i,
  },
  "pr-opener": {
    actions: [...READ_CODE, "github:open_pr"],
    need: "opening a pull request (PR), which the task mentions",
    keywords: /\b(pull request|PR)\b/i,
  },
  "slack-reader": {
    actions: ["slack:read_channel"],
    need: "reading messages in Slack",
    keywords: /\b(read|summari[sz]e|check)\b.*\bslack\b/i,
  },
  "slack-poster": {
    actions: ["slack:post_message"],
    need: "sending a message in Slack",
    keywords: /\b(post|send|tell|announce|message)\b.*\bslack\b/i,
  },
  "ticket-reader": {
    actions: ["linear:list_tickets"],
    need: "listing or reading tickets in Linear, which the task mentions by name",
    keywords: /\b(list|read|check|summari[sz]e)\b.*\blinear\b/i,
  },
  "ticket-writer": {
    actions: ["linear:list_tickets", "linear:create_ticket", "linear:comment_ticket"],
    need: "creating or commenting on a ticket in Linear, which the task mentions by name",
    keywords: /\b(create|file|open|comment)\b.*\blinear\b/i,
  },
  "deploy-viewer": {
    actions: ["vercel:list_deploys"],
    need: "checking the status of a deployment",
    keywords: /\b(check|list|status)\b.*\bdeploy/i,
  },
  deployer: {
    actions: ["vercel:list_deploys", "vercel:redeploy"],
    need: "redeploying a project or site",
    keywords: /\bredeploy\b/i,
  },
  buyer: {
    actions: ["pagos:pay"],
    need: "spending money: paying, buying, subscribing, renewing, or covering a cost",
    keywords: /\$\s?\d|\b(pay|purchase|buy|cover|spend|compute|budget|subscribe|renew)\b/i,
  },
};

const providersOf = (actions: string[]) =>
  [...new Set(actions.map((a) => a.split(":")[0]))] as Provider[];

// Any domain in the task, e.g. "delta.com", but not a dotted repo name like "owner/site.com".
const DOMAIN = /(?<![\w./-])[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}\b(?!\/)/i;

function spendLimitCents(task: string): number {
  const m = task.match(/\$\s?(\d[\d,]*(?:\.\d+)?)|(\d[\d,]*(?:\.\d+)?)\s?(?:usd|dollars)\b/i);
  return m ? Math.round(parseFloat((m[1] ?? m[2]).replace(/,/g, "")) * 100) : 0;
}

async function pickSets(task: string, ceiling: CapabilityScope): Promise<{ sets: string[]; how: string }> {
  // Only sets this agent could hold, so the list can grow without every task paying for it.
  const names = Object.keys(PERMISSION_SETS).filter((n) =>
    PERMISSION_SETS[n].actions.some((a) => ceiling.actions.includes(a))
  );
  if (!names.length) return { sets: [], how: "this agent can hold none" };
  const jev = await tryJev(() =>
    ask(
      { task },
      Object.fromEntries(
        names.map((n) => [
          n,
          bool(
            {
              true: `The task explicitly asks for ${PERMISSION_SETS[n].need}.`,
              false: "The task can be completed without this.",
            },
            `Does completing 'task' require ${PERMISSION_SETS[n].need}?`
          ),
        ])
      ),
      AbortSignal.timeout(JEV_TIMEOUT_MS)
    )
  );
  // "A ticket in Linear" also reads as a GitHub issue. Grant GitHub's too only if the task says so.
  const linearOnly = /\blinear\b/i.test(task) && !/\b(github|issues?)\b/i.test(task);
  const pick = (chosen: (n: string) => boolean) =>
    names.filter((n) => chosen(n) && !(linearOnly && n.startsWith("issue-")));
  if ("value" in jev) return { sets: pick((n) => jev.value[n] >= 0.5), how: "chosen by Jev" };
  return {
    sets: pick((n) => PERMISSION_SETS[n].keywords.test(task)),
    how: `chosen by keywords, ${jev.reason}`,
  };
}

type McpTool = { action: string; resource: string; server: string; name: string; description: string };

const JEV_QUESTIONS_PER_CALL = 20;
const TOOL_DESCRIPTION_CHARS = 300;

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const mentions = (text: string, word: string) =>
  word.trim() !== "" && new RegExp(`(?<![\\w-])${escapeRe(word.trim())}`, "i").test(text);

// Every tool of a connected service that this agent's ceiling reaches, listed one by one, so a
// wildcard like mcp:* in the ceiling never reaches a passport: only the tools the task needs do.
// A server whose tools were never listed offers nothing to grant.
function mcpCandidates(ceiling: CapabilityScope): McpTool[] {
  if (!ceiling.providers.includes("mcp")) return [];
  const has = (a: string) => ceiling.actions.includes(a);
  const out: McpTool[] = [];
  for (const s of listStoredUpstreamMcpServers()) {
    if (!s.enabled) continue;
    const res = ceiling.allowed_resources;
    const resource = res.includes("*") || res.includes(s.upstream_id) ? s.upstream_id : res.includes(s.domain) ? s.domain : undefined;
    if (!resource) continue;
    for (const t of s.discovered_tools) {
      if (has(t.action) || has(`mcp:${s.upstream_id}:*`) || has("mcp:*")) {
        out.push({ action: t.action, resource, server: s.display_name || s.upstream_id, name: t.name, description: t.description });
      }
    }
  }
  return out;
}

// One Jev question per tool: does the task need it? Offline, a tool needs its server named in the
// task, and (unless it is the server's only tool) a word of its name that its siblings lack.
async function pickMcpTools(task: string, tools: McpTool[]): Promise<{ tools: McpTool[]; how: string }> {
  if (!tools.length) return { tools: [], how: "none in reach" };
  const signal = AbortSignal.timeout(JEV_TIMEOUT_MS);
  const question = (t: McpTool) =>
    bool(
      {
        true: `The task explicitly asks for something only the tool '${t.name}' of ${t.server} does.`,
        false: "The task can be completed without this tool.",
      },
      `Does completing 'task' require using the tool '${t.name}' of the connected service '${t.server}'?` +
        (t.description ? ` The service describes the tool as: "${t.description.slice(0, TOOL_DESCRIPTION_CHARS)}"` : "")
    );
  const batches: McpTool[][] = [];
  for (let i = 0; i < tools.length; i += JEV_QUESTIONS_PER_CALL) batches.push(tools.slice(i, i + JEV_QUESTIONS_PER_CALL));
  const jev = await tryJev(() =>
    Promise.all(
      batches.map((b) => ask({ task }, Object.fromEntries(b.map((t, i) => [`tool_${i}`, question(t)])), signal))
    )
  );
  if ("value" in jev) {
    const answers = jev.value;
    return {
      tools: batches.flatMap((b, bi) => b.filter((_, i) => (answers[bi][`tool_${i}`] ?? 0) >= 0.5)),
      how: "chosen by Jev",
    };
  }
  // A word counts only if it tells the server's tools apart: "page" in create_page and delete_page does not.
  const words = (t: McpTool) => t.name.toLowerCase().split(/[_\-\s.]+/).filter((w) => w.length >= 3);
  const picked = tools.filter((t) => {
    if (!mentions(task, t.server) && !mentions(task, t.resource)) return false;
    const siblings = tools.filter((o) => o.resource === t.resource && o !== t);
    if (!siblings.length) return true;
    return words(t).some((w) => !siblings.some((o) => words(o).includes(w)) && mentions(task, w));
  });
  return { tools: picked, how: `chosen by keywords, ${jev.reason}` };
}

export async function proposeScope(task: string, ceiling: CapabilityScope) {
  const [{ sets, how }, mcp] = await Promise.all([pickSets(task, ceiling), pickMcpTools(task, mcpCandidates(ceiling))]);
  const actions = [...new Set(sets.flatMap((n) => PERMISSION_SETS[n].actions))];
  const notes = [`Permission sets: ${sets.join(", ") || "none"} (${how}).`];
  const allowed_resources: string[] = [];
  let max_spend_cents = 0;

  for (const service of providersOf(actions).filter((s) => s !== "pagos" && s !== "mcp")) {
    const own = ceiling.allowed_resources.filter((r) => serviceOf(r) === service);
    const named = own.filter((r) => task.toLowerCase().includes(r.replace(`${service}:`, "").toLowerCase()));
    allowed_resources.push(...(named.length ? named : own));
  }
  for (const t of mcp.tools) {
    if (!actions.includes(t.action)) actions.push(t.action);
    if (!allowed_resources.includes(t.resource)) allowed_resources.push(t.resource);
  }
  if (mcp.how !== "none in reach") {
    notes.push(`Connected-service tools: ${mcp.tools.map((t) => t.action).join(", ") || "none"} (${mcp.how}).`);
  }
  if (actions.includes("pagos:pay")) {
    const merchants = ceiling.allowed_resources.filter((r) => r !== "*" && serviceOf(r) === "pagos");
    const named = merchants.filter((m) => namesPayee(task, m));
    max_spend_cents = spendLimitCents(task);
    if (!max_spend_cents) notes.push("No payments allowed: the task states no limit, e.g. 'up to $50'.");
    if (named.length) {
      allowed_resources.push(...named);
    } else if (DOMAIN.test(task)) {
      notes.push("The task names a merchant this agent may not pay.");
    } else {
      allowed_resources.push(...merchants);
      notes.push("The task names no merchant, so all of the agent's merchants were included.");
    }
  }

  const scope = intersectScope(
    { providers: providersOf(actions), actions, allowed_resources, max_spend_cents },
    ceiling
  );
  return { scope, reasoning: notes.join(" ") };
}

function normalise(scope: CapabilityScope): CapabilityScope {
  let actions = scope.actions;
  let max_spend_cents = scope.max_spend_cents;
  if (!actions.includes("pagos:pay")) max_spend_cents = 0;
  else if (max_spend_cents === 0) actions = actions.filter((a) => a !== "pagos:pay");
  return {
    ...scope,
    actions,
    max_spend_cents,
    providers: scope.providers.filter((p) => actions.some((a) => a.startsWith(`${p}:`))),
  };
}

const isEmpty = (s: CapabilityScope) =>
  !s.actions.length || !s.providers.length || !s.allowed_resources.length;

/** Who sent a request, as far as they proved it, and exactly what they sent. */
type From = { who: Who; text: string };

function logEvent(event: Omit<TraceEvent, "trace_id" | "timestamp">, from: From): TraceEvent {
  const trace: TraceEvent = { trace_id: `tr_${randomUUID()}`, timestamp: Date.now(), ...event, ...from.who };
  appendTrace(trace, from.text);
  return trace;
}

const took = (t0: number, llmMs = 0) => performance.now() - t0 - llmMs;

function blocked(
  event_type: "MINT" | "DELEGATE" | "AUTH_DENIED",
  agent_id: string,
  passport_id: string,
  reasons: string[],
  from: From,
  latency_ms: number
): Result {
  const trace = logEvent(
    { event_type, agent_id, passport_id, status: "BLOCKED", deterministic: { verdict: "DENY", reasons, latency_ms } },
    from
  );
  return { ok: false, error: reasons.join("; "), trace };
}

function approved(
  event_type: "MINT" | "DELEGATE",
  passport: AgentPassport,
  reasoning: string,
  from: From,
  latency_ms: number
): Result {
  savePassport(passport);
  const trace = logEvent(
    {
      event_type,
      agent_id: passport.subject_agent_id,
      passport_id: passport.passport_id,
      status: "APPROVED",
      deterministic: { verdict: "ALLOW", reasons: [reasoning], latency_ms },
    },
    from
  );
  return { ok: true, passport, trace, chief_reasoning: reasoning };
}

/**
 * Is this request really from the agent, or from a signed-in person acting for it? And may they ask?
 * `forged` means we can't tell who sent it, so the log must not say it was the agent.
 */
function checkCaller(
  agentId: string,
  input: PassportRequestInput | PassportDelegateInput,
  person: PrincipalIdentity | undefined,
  capability: "passport:mint" | "passport:delegate"
): { from: From; forged?: string; refusal?: string[] } {
  const text = signedText(input);
  if (!person) {
    const { verified, who } = identifyAgent(agentId, input);
    const forged = distrust(agentId, input, verified);
    if (forged) return { from: { who: { proof: who.proof }, text }, forged };
    const may = authorizeCapability({ caller: { principal_id: agentId, principal_type: "agent" }, capability });
    return { from: { who, text }, refusal: may.allowed ? undefined : may.reasons };
  }
  const denied = [person, { principal_id: agentId, principal_type: "agent" as const }]
    .map((caller) => authorizeCapability({ caller, capability }))
    .find((d) => !d.allowed);
  return { from: { who: asPerson(person.principal_id), text }, refusal: denied?.reasons };
}

/** Signs and returns a passport from the root. `approver` is the person who accepted its budget. */
function signRoot(
  draft: { agent_id: string; task: string; scope: CapabilityScope; ttl_seconds: number },
  approver?: string
): AgentPassport {
  const root = getRootKeys();
  const agent = getStoredAgent(draft.agent_id)!;
  const role = getAgentEffectivePermissions(draft.agent_id)!;
  const now = Date.now();
  return signPassport(
    {
      passport_id: `pp_${randomUUID()}`,
      issuer_id: `root:${root.principal}`,
      subject_agent_id: agent.agent_id,
      subject_pubkey: agent.pubkey,
      mandate_intent: draft.task,
      ...(agent.house_rules?.length && { house_rules: [...agent.house_rules] }),
      scope: draft.scope,
      issued_at: now,
      expires_at: now + Math.min(draft.ttl_seconds, role.max_ttl_seconds) * 1000,
      status: "ACTIVE",
      // Lets a role change reach passports that were already issued.
      role_ids: role.active_roles,
      role_versions: role.role_versions,
      policy_version: agent.policy_version ?? 1,
      ...(approver && { sub: `root:${approver}` }),
    },
    root.privkey
  );
}

const dollars = (cents: number) => `$${(cents / 100).toFixed(2)}`;

/** An agent asks for a passport and signs the request. `person` is set when someone signed in asks for it. */
export async function requestAgentPassport(input: PassportRequestInput, person?: PrincipalIdentity): Promise<Result> {
  const t0 = performance.now();
  const agent = getStoredAgent(input.agent_id);
  const { from, forged, refusal } = checkCaller(input.agent_id, input, person, "passport:mint");
  const deny = (reasons: string[], llmMs = 0) =>
    blocked("MINT", input.agent_id, "unassigned", reasons, from, took(t0, llmMs));

  if (forged) return blocked("AUTH_DENIED", input.agent_id, "unassigned", [forged], from, took(t0));
  if (agent?.is_sub_agent) {
    return deny([`'${agent.agent_id}' is a sub-agent and must receive its passport by delegation`]);
  }
  if (!agent || refusal) return deny(refusal ?? [`Unknown agent '${input.agent_id}'`]);

  const llmStart = performance.now();
  const proposal = await proposeScope(input.task, getAgentEffectivePermissions(agent.agent_id)!.ceiling_scope);
  const llmMs = performance.now() - llmStart;

  const scope = normalise(proposal.scope);
  if (isEmpty(scope)) {
    return deny([`No passport issued: nothing in this task can be granted to this agent. ${proposal.reasoning}`], llmMs);
  }

  const draft = {
    agent_id: agent.agent_id,
    task: input.task,
    scope,
    ttl_seconds: input.ttl_seconds ?? 3600,
    reasoning: proposal.reasoning,
  };
  if (scope.max_spend_cents === 0) {
    return approved("MINT", signRoot(draft), proposal.reasoning, from, took(t0, llmMs));
  }

  const payees = scope.allowed_resources.filter((r) => serviceOf(r) === "pagos").join(", ");
  const why = `It can spend up to ${dollars(scope.max_spend_cents)} at ${payees}, so a person has to approve it. Task: "${input.task}"`;
  const trace = logEvent(
    {
      event_type: "MINT",
      agent_id: agent.agent_id,
      passport_id: "unassigned",
      action: "authority:issue_passport",
      resource: payees,
      amount_cents: scope.max_spend_cents,
      status: "PENDING_APPROVAL",
      deterministic: { verdict: "ESCALATE", reasons: [why, proposal.reasoning], latency_ms: took(t0, llmMs) },
    },
    from
  );
  savePendingPassport(trace.trace_id, draft);
  return { ok: false, pending: true, error: why, trace };
}

/**
 * An agent that is already connected (MCP) asks for a passport in plain words. Same rule as
 * requestAgentPassport: a passport that cannot spend is issued at once, inside the agent's ceiling;
 * one that can spend waits for a person, and decidePassport signs it when they grant.
 */
export async function askForPassport(agentId: string, task: string, ttlSeconds = 3600): Promise<Result> {
  const t0 = performance.now();
  const agent = getStoredAgent(agentId);
  const input = { agent_id: agentId, task, ttl_seconds: ttlSeconds };
  const from: From = { who: agent ? identifyOAuthAgent(agentId, input) : {}, text: signedText(input) };
  const deny = (reasons: string[], llmMs = 0) => blocked("MINT", agentId, "unassigned", reasons, from, took(t0, llmMs));

  const may = authorizeCapability({ caller: { principal_id: agentId, principal_type: "agent" }, capability: "passport:mint" });
  if (!agent || agent.is_sub_agent || !may.allowed) return deny(agent ? may.reasons : [`Unknown agent '${agentId}'`]);

  const llmStart = performance.now();
  const proposal = await proposeScope(task, backedByVault(getAgentEffectivePermissions(agent.agent_id)!.ceiling_scope));
  const llmMs = performance.now() - llmStart;
  const scope = normalise(proposal.scope);
  if (isEmpty(scope)) {
    return deny([`No passport to offer: nothing in this task can be granted to this agent. ${proposal.reasoning}`], llmMs);
  }

  const draft = { agent_id: agent.agent_id, task, scope, ttl_seconds: ttlSeconds, reasoning: proposal.reasoning };
  if (scope.max_spend_cents === 0) {
    return approved("MINT", signRoot(draft), proposal.reasoning, from, took(t0, llmMs));
  }

  const why = `${agent.display_name} asks for a passport that can spend up to ${dollars(scope.max_spend_cents)}. Task: "${task}"`;
  const trace = logEvent(
    {
      event_type: "MINT",
      agent_id: agent.agent_id,
      passport_id: "unassigned",
      action: "authority:issue_passport",
      resource: scope.allowed_resources.join(", "),
      amount_cents: scope.max_spend_cents,
      status: "PENDING_APPROVAL",
      deterministic: { verdict: "ESCALATE", reasons: [why, proposal.reasoning], latency_ms: took(t0, llmMs) },
    },
    from
  );
  savePendingPassport(trace.trace_id, draft);
  return { ok: false, pending: true, error: why, trace };
}

const KEYED_SERVICES = ["github", "slack", "linear", "vercel"];

/**
 * `ceiling` without the built-in services the vault holds no key for. Such a service would only
 * be simulated, and that is what Safe demo mode is for: with it on, the ceiling is kept whole.
 * Keys a person added themselves ("mcp") and the wallet are always in the vault.
 */
export function backedByVault(ceiling: CapabilityScope): CapabilityScope {
  if (getVaultSecrets().mock_mode) return ceiling;
  const missing = KEYED_SERVICES.filter((service) => !getServiceToken(service));
  if (!missing.length) return ceiling;
  return {
    ...ceiling,
    providers: ceiling.providers.filter((p) => !missing.includes(p)),
    actions: ceiling.actions.filter((a) => !missing.includes(a.split(":")[0])),
  };
}

/** A person answers a waiting passport request. Undefined when `traceId` is not one. */
export function decidePassport(
  traceId: string,
  decision: "APPROVE" | "REJECT",
  approver: string
): TraceEvent | undefined {
  const t0 = performance.now();
  const draft = getPendingPassport(traceId);
  if (!draft) return undefined;
  const close = (
    status: TraceEvent["status"],
    reason: string,
    passport?: AgentPassport,
    amount_cents = draft.scope.max_spend_cents
  ) => {
    if (status !== "PENDING_APPROVAL") dropPendingPassport(traceId);
    if (passport) savePassport(passport);
    const verdict = { APPROVED: "ALLOW", PENDING_APPROVAL: "ESCALATE", BLOCKED: "DENY" } as const;
    return logEvent(
      {
        event_type: "APPROVE",
        ref_trace_id: traceId,
        agent_id: draft.agent_id,
        passport_id: passport?.passport_id ?? "unassigned",
        action: "authority:issue_passport",
        resource: draft.scope.allowed_resources.filter((r) => serviceOf(r) === "pagos").join(", "),
        amount_cents,
        status,
        deterministic: { verdict: verdict[status], reasons: [reason], latency_ms: took(t0) },
      },
      { who: asPerson(approver), text: signedText({ decision, trace_id: traceId, approver }) }
    );
  };

  if (decision === "REJECT") return close("BLOCKED", `${approver} refused this passport`);

  // Its limits or status may have changed while it waited.
  const agent = getStoredAgent(draft.agent_id);
  const may = authorizeCapability({
    caller: { principal_id: draft.agent_id, principal_type: "agent" },
    capability: "passport:mint",
  });
  if (!agent || !may.allowed) return close("BLOCKED", may.reasons.join("; "));
  const scope = normalise(intersectScope(draft.scope, getAgentEffectivePermissions(agent.agent_id)!.ceiling_scope));
  if (isEmpty(scope)) return close("BLOCKED", "The agent's limits changed and no longer allow any of this");

  const vote = recordApprovalVote(traceId, approver, scope.require_approvals);
  if (!vote.quorum_met) {
    return close("PENDING_APPROVAL", `Approved by ${vote.approved_count} of ${vote.required} (${vote.approvers.join(", ")})`);
  }
  return close(
    "APPROVED",
    `${vote.approvers.join(" and ")} granted this passport${scope.max_spend_cents ? `, spending up to ${dollars(scope.max_spend_cents)}` : ""}. ${draft.reasoning}`,
    signRoot({ ...draft, scope }, approver),
    scope.max_spend_cents
  );
}

/** An agent asks for a narrower passport for its helper. The holder of the parent passport signs. */
export async function delegateSubPassport(input: PassportDelegateInput, person?: PrincipalIdentity): Promise<Result> {
  const t0 = performance.now();
  const id = input.parent_passport_id;
  const parent = getPassport(id);
  const holder = parent?.subject_agent_id ?? "unknown";
  const { from, forged, refusal } = checkCaller(holder, input, person, "passport:delegate");
  const fail = (reasons: string[], llmMs = 0) =>
    blocked("DELEGATE", input.sub_agent_id, id, reasons, from, took(t0, llmMs));

  if (!parent) return fail([`Unknown parent passport '${id}'`]);
  if (forged) return blocked("AUTH_DENIED", holder, id, [forged], from, took(t0));
  if (refusal) return fail(refusal);
  const chain = verifyPassportChain(parent, getRootKeys().pubkey);
  if (!chain.valid) return fail(["Parent chain invalid", ...chain.reasons]);
  const active = isChainActive(parent);
  if (!active.active) return fail([active.reason ?? `Parent passport is ${active.status}`]);

  const existing = getStoredAgent(input.sub_agent_id);
  if (existing && !existing.is_sub_agent) {
    return fail([`'${input.sub_agent_id}' is an existing non-sub-agent and cannot be delegated to`]);
  }
  // Otherwise anyone who can delegate could take over another agent's helper, and its name in the log.
  if (existing && input.sub_agent_pubkey && input.sub_agent_pubkey.trim() !== existing.pubkey) {
    return fail([`'${input.sub_agent_id}' already exists with another key`]);
  }
  const parentAgent = getStoredAgent(parent.subject_agent_id);
  if (!parentAgent) return fail([`Parent agent '${parent.subject_agent_id}' not found`]);

  const r = input.requested_scope ?? {};
  const hop = { isDelegationHop: true };
  const depth = parent.scope.max_delegation_depth;
  // What was not asked for is inherited, so only what was asked for can exceed the parent.
  const subset = isStrictSubset(
    { ...parent.scope, ...(depth !== undefined && { max_delegation_depth: depth - 1 }), ...r },
    parent.scope,
    hop
  );
  if (!subset.ok) return fail(["Escalation attempt", ...subset.reasons]);

  let llmMs = 0;
  let reasoning = "Requested scope was complete; used as given and clamped to the parent's scope.";
  let filled: CapabilityScope = {
    providers: [],
    actions: [],
    allowed_resources: [],
    max_spend_cents: 0,
  };
  const complete =
    r.providers && r.actions && r.allowed_resources && r.max_spend_cents !== undefined;
  if (!complete) {
    const llmStart = performance.now();
    const proposal = await proposeScope(input.task, parent.scope);
    llmMs = performance.now() - llmStart;
    filled = proposal.scope;
    reasoning = proposal.reasoning;
  }

  const actions = r.actions ?? filled.actions;
  const scope = normalise(
    intersectScope(
      {
        ...r,
        providers: r.providers ?? providersOf(actions),
        actions,
        allowed_resources: r.allowed_resources ?? filled.allowed_resources,
        max_spend_cents: r.max_spend_cents ?? filled.max_spend_cents,
        human_approval_above_cents:
          r.human_approval_above_cents ?? filled.human_approval_above_cents,
      },
      parent.scope,
      hop
    )
  );
  if (isEmpty(scope)) {
    return fail([`No passport issued: nothing in this task can be granted from the parent's scope. ${reasoning}`], llmMs);
  }

  const now = Date.now();
  const mergedHouseRules = Array.from(
    new Set(
      [...(parent.house_rules ?? []), ...(input.house_rules ?? [])]
        .map((rule) => rule.trim())
        .filter(Boolean)
    )
  );
  const sub = registerSubAgent(
    input.sub_agent_id,
    input.sub_agent_name ?? input.sub_agent_id,
    scope,
    undefined,
    input.sub_agent_pubkey
  );
  const root = getRootKeys();
  const useAuthorityKey = !parentAgent.privkey;
  const passport = signPassport(
    {
      passport_id: `pp_${randomUUID()}`,
      issuer_id: useAuthorityKey ? `root:${root.principal}` : parent.passport_id,
      parent_passport_id: parent.passport_id,
      subject_agent_id: sub.agent_id,
      subject_pubkey: sub.pubkey,
      mandate_intent: input.task,
      ...(mergedHouseRules.length > 0 ? { house_rules: mergedHouseRules } : {}),
      scope,
      issued_at: now,
      expires_at: Math.min(now + (input.ttl_seconds ?? 3600) * 1000, parent.expires_at),
      status: "ACTIVE",
      parent_passport: parent,
    },
    useAuthorityKey ? root.privkey : parentAgent.privkey
  );
  return approved("DELEGATE", passport, reasoning, from, took(t0, llmMs));
}
