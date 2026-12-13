import { randomUUID } from "node:crypto";
import type {
  AgentPassport,
  CapabilityScope,
  PassportDelegateInput,
  PassportRequestInput,
  Provider,
  TraceEvent,
} from "@agent-passport/contracts";
import { serviceOf } from "../catalog";
import { intersectScope, isStrictSubset } from "../crypto/attenuation";
import { signPassport, verifyPassportChain } from "../crypto/passport";
import {
  appendTrace,
  getPassport,
  getRootKeys,
  getStoredAgent,
  isChainActive,
  registerSubAgent,
  savePassport,
} from "../store";
import { JEV_TIMEOUT_MS, ask, bool, namesPayee, tryJev } from "./jev";

// ============================================================================
// OWNED BY: DEV 2 (see DEV2_CHIEF_AGENTS.md)
// Issuance Chief (Solicita X) & Delegation Chief (Solicito P_A_B).
// ============================================================================

type Result =
  | { ok: true; passport: AgentPassport; trace: TraceEvent; chief_reasoning: string }
  | { ok: false; error: string; trace: TraceEvent };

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

async function proposeScope(task: string, ceiling: CapabilityScope) {
  const { sets, how } = await pickSets(task, ceiling);
  const actions = [...new Set(sets.flatMap((n) => PERMISSION_SETS[n].actions))];
  const notes = [`Permission sets: ${sets.join(", ") || "none"} (${how}).`];
  const allowed_resources: string[] = [];
  let max_spend_cents = 0;

  for (const service of providersOf(actions).filter((s) => s !== "pagos" && s !== "mcp")) {
    const own = ceiling.allowed_resources.filter((r) => serviceOf(r) === service);
    const named = own.filter((r) => task.toLowerCase().includes(r.replace(`${service}:`, "").toLowerCase()));
    allowed_resources.push(...(named.length ? named : own));
  }
  // Support downstream MCP upstreams declared in the agent's ceiling (e.g. mcp:linear:*, mcp:*)
  if (ceiling.providers.includes("mcp")) {
    const mcpActions = ceiling.actions.filter((a) => a.startsWith("mcp:"));
    const lowerTask = task.toLowerCase();
    const matchedMcp = mcpActions.filter((a) => {
      if (/\bmcp\b/i.test(task)) return true;
      const parts = a.split(":");
      const upstream = parts[1];
      return Boolean(upstream && upstream !== "*" && lowerTask.includes(upstream.toLowerCase()));
    });
    if (matchedMcp.length > 0) {
      for (const a of matchedMcp) {
        if (!actions.includes(a)) actions.push(a);
      }
      const mcpResources = ceiling.allowed_resources.filter((r) => {
        if (r === "*") return true;
        return matchedMcp.some((a) => {
          const upstream = a.split(":")[1];
          return upstream === "*" || r.toLowerCase() === upstream?.toLowerCase();
        });
      });
      allowed_resources.push(...(mcpResources.length ? mcpResources : ceiling.allowed_resources));
      notes.push(`Matched MCP upstream scope: ${matchedMcp.join(", ")}.`);
    }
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

function blocked(
  event_type: "MINT" | "DELEGATE",
  agent_id: string,
  passport_id: string,
  reasons: string[],
  t0: number,
  llmMs = 0
): Result {
  const trace: TraceEvent = {
    trace_id: `tr_${randomUUID()}`,
    timestamp: Date.now(),
    event_type,
    agent_id,
    passport_id,
    status: "BLOCKED",
    deterministic: {
      verdict: "DENY",
      reasons,
      latency_ms: performance.now() - t0 - llmMs,
    },
  };
  appendTrace(trace);
  return { ok: false, error: reasons.join("; "), trace };
}

function approved(
  event_type: "MINT" | "DELEGATE",
  passport: AgentPassport,
  reasoning: string,
  t0: number,
  llmMs: number
): Result {
  savePassport(passport);
  const trace: TraceEvent = {
    trace_id: `tr_${randomUUID()}`,
    timestamp: Date.now(),
    event_type,
    agent_id: passport.subject_agent_id,
    passport_id: passport.passport_id,
    status: "APPROVED",
    deterministic: {
      verdict: "ALLOW",
      reasons: [reasoning],
      latency_ms: performance.now() - t0 - llmMs,
    },
  };
  appendTrace(trace);
  return { ok: true, passport, trace, chief_reasoning: reasoning };
}

export async function requestAgentPassport(input: PassportRequestInput): Promise<Result> {
  const t0 = performance.now();
  const agent = getStoredAgent(input.agent_id);
  if (!agent) {
    return blocked("MINT", input.agent_id, "unassigned", [`Unknown agent '${input.agent_id}'`], t0);
  }
  if (agent.is_sub_agent) {
    return blocked(
      "MINT",
      agent.agent_id,
      "unassigned",
      [`'${agent.agent_id}' is a sub-agent and must receive its passport by delegation`],
      t0
    );
  }

  const llmStart = performance.now();
  const proposal = await proposeScope(input.task, agent.ceiling_scope);
  const llmMs = performance.now() - llmStart;

  const scope = normalise(proposal.scope);
  if (isEmpty(scope)) {
    return blocked(
      "MINT",
      agent.agent_id,
      "unassigned",
      [`No passport issued: nothing in this task can be granted to this agent. ${proposal.reasoning}`],
      t0,
      llmMs
    );
  }

  const root = getRootKeys();
  const now = Date.now();
  const houseRules = agent.house_rules?.filter((r) => r.trim().length > 0);
  const passport = signPassport(
    {
      passport_id: `pp_${randomUUID()}`,
      issuer_id: `root:${root.principal}`,
      subject_agent_id: agent.agent_id,
      subject_pubkey: agent.pubkey,
      mandate_intent: input.task,
      ...(houseRules && houseRules.length > 0 ? { house_rules: [...houseRules] } : {}),
      scope,
      issued_at: now,
      expires_at: now + (input.ttl_seconds ?? 3600) * 1000,
      status: "ACTIVE",
    },
    root.privkey
  );
  return approved("MINT", passport, proposal.reasoning, t0, llmMs);
}

export async function delegateSubPassport(input: PassportDelegateInput): Promise<Result> {
  const t0 = performance.now();
  const id = input.parent_passport_id;
  const fail = (reasons: string[], llmMs = 0) =>
    blocked("DELEGATE", input.sub_agent_id, id, reasons, t0, llmMs);

  const parent = getPassport(id);
  if (!parent) return fail([`Unknown parent passport '${id}'`]);
  const chain = verifyPassportChain(parent, getRootKeys().pubkey);
  if (!chain.valid) return fail(["Parent chain invalid", ...chain.reasons]);
  const active = isChainActive(parent);
  if (!active.active) return fail([active.reason ?? `Parent passport is ${active.status}`]);

  const existing = getStoredAgent(input.sub_agent_id);
  if (existing && !existing.is_sub_agent) {
    return fail([`'${input.sub_agent_id}' is an existing non-sub-agent and cannot be delegated to`]);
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
  const passport = signPassport(
    {
      passport_id: `pp_${randomUUID()}`,
      issuer_id: parent.passport_id,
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
    parentAgent.privkey
  );
  return approved("DELEGATE", passport, reasoning, t0, llmMs);
}
