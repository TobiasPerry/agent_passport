import { randomUUID } from "node:crypto";
import type {
  AgentPassport,
  ExecutionRequest,
  ExecutionResult,
  TraceEvent,
  Verdict,
} from "@agent-passport/contracts";
import { actionDef, serviceOf } from "../catalog";
import { verifyPassportChain, verifyRequestSignature } from "../crypto/passport";
import {
  appendTrace,
  getRootKeys,
  isChainActive,
  popPendingApproval,
  quarantinePassport,
  savePendingApproval,
} from "../store";
import { executeVaultAction } from "../vault/connectors";
import { judgeAction } from "./judge";

// ============================================================================
// OWNED BY: DEV 2 (see DEV2_CHIEF_AGENTS.md)
// Monotone Runtime Execution Chief:
//   Layer 1 Deterministic -> Layer 2 Semantic Judge -> strictest(ALLOW < ESCALATE < DENY).
// ============================================================================

const RANK: Record<Verdict, number> = { ALLOW: 0, ESCALATE: 1, DENY: 2 };
const strictest = (a: Verdict, b: Verdict): Verdict => (RANK[a] >= RANK[b] ? a : b);

declare global {
  // eslint-disable-next-line no-var
  var __agentPassportSpend: Map<string, number> | undefined;
}

// Cents spent per passport. On globalThis, like the store, so every API route shares it.
const spend = () => (globalThis.__agentPassportSpend ??= new Map<string, number>());
const spentBy = (passportId: string) => spend().get(passportId) ?? 0;

// A helper's spending also counts against every passport above it.
const lineage = (p: AgentPassport): AgentPassport[] =>
  p.parent_passport ? [p, ...lineage(p.parent_passport)] : [p];

function overBudget(p: AgentPassport, amount: number): string | undefined {
  if (!amount) return undefined;
  const n = lineage(p).find((n) => spentBy(n.passport_id) + amount > n.scope.max_spend_cents);
  return (
    n &&
    `Amount ${amount}c exceeds spend cap ${n.scope.max_spend_cents}c (${spentBy(n.passport_id)}c already spent` +
      `${n === p ? "" : `, parent passport '${n.passport_id}'`})`
  );
}

const addSpend = (p: AgentPassport, amount: number) => {
  for (const n of lineage(p)) spend().set(n.passport_id, spentBy(n.passport_id) + amount);
};

function record(
  req: ExecutionRequest,
  event_type: TraceEvent["event_type"],
  status: TraceEvent["status"],
  deterministic: TraceEvent["deterministic"],
  extra: Partial<TraceEvent> = {}
): TraceEvent {
  const trace: TraceEvent = {
    trace_id: `tr_${randomUUID()}`,
    timestamp: Date.now(),
    event_type,
    agent_id: req.passport.subject_agent_id,
    passport_id: req.passport.passport_id,
    action: req.action,
    resource: req.resource,
    amount_cents: req.amount_cents,
    status,
    deterministic,
    ...extra,
  };
  appendTrace(trace);
  return trace;
}

async function run(req: ExecutionRequest): Promise<ExecutionResult> {
  const amount = req.amount_cents ?? 0;
  // Check and reserve with no await in between, so parallel payments can't both pass.
  const over = overBudget(req.passport, amount);
  if (over) return { ok: false, summary: over };
  addSpend(req.passport, amount);
  const result = await callVault(req);
  if (!result.ok) addSpend(req.passport, -amount);
  return result;
}

async function callVault(req: ExecutionRequest): Promise<ExecutionResult> {
  try {
    return await executeVaultAction({
      provider: req.provider,
      action: req.action,
      resource: req.resource,
      amount_cents: req.amount_cents,
      params: req.params,
    });
  } catch (e) {
    return { ok: false, summary: `Execution threw: ${e instanceof Error ? e.message : String(e)}` };
  }
}

export async function verifyAndExecute(
  req: ExecutionRequest
): Promise<{
  httpStatus: 200 | 403;
  trace: TraceEvent;
  execution?: ExecutionResult;
}> {
  const t0 = performance.now();
  const p = req.passport;
  const amount = req.amount_cents ?? 0;
  const reasons: string[] = [];

  const chain = verifyPassportChain(p, getRootKeys().pubkey);
  if (!chain.valid) reasons.push("Passport chain invalid", ...chain.reasons);
  if (!verifyRequestSignature(req)) reasons.push("Request signature invalid");
  const active = isChainActive(p);
  if (!active.active) reasons.push(active.reason ?? `Passport is ${active.status}`);
  if (!p.scope.providers.includes(req.provider)) reasons.push(`Provider '${req.provider}' not in scope`);
  if (!p.scope.actions.includes(req.action)) reasons.push(`Action '${req.action}' not in scope`);
  if (!req.action.startsWith(`${req.provider}:`)) {
    reasons.push(`Action '${req.action}' does not belong to provider '${req.provider}'`);
  }
  if (!p.scope.allowed_resources.includes("*") && !p.scope.allowed_resources.includes(req.resource)) {
    reasons.push(`Resource '${req.resource}' not allowed`);
  }
  const def = actionDef(req.action);
  if (!def) reasons.push(`Action '${req.action}' is not in the catalog`);
  const params = def?.params.safeParse(req.params);
  const extra = params?.success ? def?.rules?.(req.resource, params.data) : undefined;
  if (extra?.deny) reasons.push(extra.deny);
  if (params && !params.success) {
    const { path, message } = params.error.issues[0];
    reasons.push(`Invalid details for '${req.action}': ${path.join(".")} ${message}`);
  }
  if (req.resource !== "*" && serviceOf(req.resource) !== req.provider) {
    reasons.push(`Resource '${req.resource}' does not belong to '${req.provider}'`);
  }
  const over = overBudget(p, amount);
  if (over) reasons.push(over);
  if (req.action === "pagos:pay" && amount <= 0) reasons.push("pagos:pay requires amount_cents > 0");

  const detMs = () => performance.now() - t0;
  if (reasons.length) {
    const trace = record(req, "EXECUTE", "BLOCKED", {
      verdict: "DENY",
      reasons,
      latency_ms: detMs(),
    });
    return { httpStatus: 403, trace };
  }

  const above = p.scope.human_approval_above_cents;
  const total = spentBy(p.passport_id) + amount; // so splitting a payment does not avoid approval
  const human = [
    above !== undefined && amount > 0 && total > above && `Total of ${total}c exceeds human approval threshold ${above}c`,
    extra?.human,
  ].filter((r): r is string => Boolean(r));
  const detVerdict: Verdict = human.length ? "ESCALATE" : "ALLOW";
  const deterministic: TraceEvent["deterministic"] = {
    verdict: detVerdict,
    reasons: human.length ? human : ["All deterministic checks passed"],
    latency_ms: detMs(),
  };

  let root = p;
  while (root.parent_passport) root = root.parent_passport;
  const semantic = await judgeAction({
    task: p.mandate_intent,
    root_task: root === p ? undefined : root.mandate_intent,
    provider: req.provider,
    action: req.action,
    resource: req.resource,
    amount_cents: amount,
    params: req.params,
    untrusted_context: req.untrusted_context,
  });

  const final = strictest(detVerdict, semantic.verdict);

  if (final === "DENY") {
    if (semantic.injection_detected) {
      quarantinePassport(p.passport_id, semantic.explanation);
      const trace = record(req, "QUARANTINE", "BLOCKED", deterministic, {
        semantic,
        result_preview: "Passport quarantined: prompt injection detected",
      });
      return { httpStatus: 403, trace };
    }
    const trace = record(req, "EXECUTE", "BLOCKED", deterministic, { semantic });
    return { httpStatus: 403, trace };
  }

  if (final === "ESCALATE") {
    const trace = record(req, "EXECUTE", "PENDING_APPROVAL", deterministic, { semantic });
    savePendingApproval(trace.trace_id, req);
    return { httpStatus: 200, trace };
  }

  const stillActive = isChainActive(p);
  if (!stillActive.active) {
    const trace = record(
      req,
      "EXECUTE",
      "BLOCKED",
      {
        verdict: "DENY",
        reasons: [stillActive.reason ?? `Passport is ${stillActive.status}`, "Revoked during judging"],
        latency_ms: deterministic.latency_ms,
      },
      { semantic }
    );
    return { httpStatus: 403, trace };
  }

  const execution = await run(req);
  const trace = record(req, "EXECUTE", execution.ok ? "APPROVED" : "BLOCKED", deterministic, {
    semantic,
    result_preview: execution.summary,
    external_url: execution.external_url,
  });
  return { httpStatus: execution.ok ? 200 : 403, trace, execution };
}

export async function resolveApprovalDecision(
  traceId: string,
  decision: "APPROVE" | "REJECT"
): Promise<{ trace: TraceEvent; execution?: ExecutionResult }> {
  const t0 = performance.now();
  const det = (verdict: Verdict, reason: string) => ({
    verdict,
    reasons: [reason],
    latency_ms: performance.now() - t0,
  });

  const req = popPendingApproval(traceId);
  if (!req) {
    const trace: TraceEvent = {
      trace_id: `tr_${randomUUID()}`,
      timestamp: Date.now(),
      event_type: "APPROVE",
      agent_id: "unknown",
      passport_id: "unknown",
      status: "BLOCKED",
      deterministic: det("DENY", `No pending approval found for trace '${traceId}'`),
    };
    appendTrace(trace);
    return { trace };
  }

  if (decision === "REJECT") {
    return { trace: record(req, "APPROVE", "BLOCKED", det("DENY", `Human rejected pending trace '${traceId}'`)) };
  }

  const active = isChainActive(req.passport);
  if (!active.active) {
    return {
      trace: record(
        req,
        "APPROVE",
        "BLOCKED",
        det("DENY", active.reason ?? `Passport is ${active.status}`)
      ),
    };
  }

  const execution = await run(req);
  const trace = record(
    req,
    "APPROVE",
    execution.ok ? "APPROVED" : "BLOCKED",
    det(execution.ok ? "ALLOW" : "DENY", `Human approved pending trace '${traceId}'`),
    { result_preview: execution.summary, external_url: execution.external_url }
  );
  return { trace, execution };
}
