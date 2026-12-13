import { randomUUID } from "node:crypto";
import type { ExecutionRequest, ExecutionResult, TraceEvent, Verdict } from "@agent-passport/contracts";
import { actionDef } from "../catalog";
import { checkQuotas, evaluateDeterministicPolicy, type DeterministicPolicyResult } from "../policy/enforce";
import {
  appendTrace,
  getPassportTaint,
  getPendingApproval,
  getRootKeys,
  isChainActive,
  popPendingApproval,
  quarantinePassport,
  recordApprovalVote,
  recordPassportTaint,
  recordPassportUsage,
  releasePassportUsage,
  savePendingApproval,
} from "../store";
import { executeVaultAction } from "../vault/connectors";
import { asPerson, identifyAgent, type Who } from "../auth/identify";
import { signedText } from "../crypto/passport";
import { dispatchApprovalNotification } from "../approvals/notify";
import { recordApprovalResolution } from "../approvals/waiter";
import { decidePassport } from "./issuance";
import { judgeAction } from "./judge";

export {
  dispatchApprovalNotification,
  verifySlackSignature,
  type ApprovalNotificationParams,
  type VerifySlackSignatureInput,
} from "../approvals/notify";
export {
  getApprovalResolution,
  recordApprovalResolution,
  waitForApprovalResolution,
  type ApprovalResolutionPayload,
} from "../approvals/waiter";

// ============================================================================
// OWNED BY: DEV 2 (see DEV2_CHIEF_AGENTS.md)
// Monotone Runtime Execution Chief:
//   Layer 1 Deterministic -> Layer 2 Semantic Judge -> strictest(ALLOW < ESCALATE < DENY).
// ============================================================================

const RANK: Record<Verdict, number> = { ALLOW: 0, ESCALATE: 1, DENY: 2 };
const strictest = (a: Verdict, b: Verdict): Verdict => (RANK[a] >= RANK[b] ? a : b);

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
  appendTrace(trace, signedText(req));
  return trace;
}

async function run(req: ExecutionRequest, policy: DeterministicPolicyResult): Promise<ExecutionResult> {
  const amount = req.amount_cents ?? 0;
  if (policy.dry_run) return callVault(req, policy);
  // Check and reserve with no await in between, so parallel payments can't both pass.
  const over = checkQuotas(req.passport, amount);
  if (over.length) return { ok: false, summary: over.join("; ") };
  recordPassportUsage(req.passport, amount);
  const result = await callVault(req, policy);
  if (!result.ok) releasePassportUsage(req.passport, amount);
  return result;
}

async function callVault(req: ExecutionRequest, policy: DeterministicPolicyResult): Promise<ExecutionResult> {
  try {
    const result = await executeVaultAction({
      provider: req.provider,
      action: req.action,
      resource: req.resource,
      amount_cents: req.amount_cents,
      params: req.params,
      dry_run: policy.dry_run,
      provenance: {
        passport_id: req.passport.passport_id,
        agent_id: req.passport.subject_agent_id,
        chain: policy.chain_ids,
        root_principal: getRootKeys().principal,
      },
    });
    rememberOutsideContent(req, policy, result);
    return result;
  } catch (e) {
    return { ok: false, summary: `Execution threw: ${e instanceof Error ? e.message : String(e)}` };
  }
}

/** What came back from outside, kept so the judge sees it when this passport acts later. */
function rememberOutsideContent(req: ExecutionRequest, policy: DeterministicPolicyResult, execution: ExecutionResult) {
  if (!execution.ok || policy.dry_run) return;
  if (actionDef(req.action)?.kind !== "read" && req.provider !== "mcp") return;
  const data = execution.data && Object.keys(execution.data).length ? JSON.stringify(execution.data) : "";
  const text = [execution.summary, data].filter(Boolean).join("\n").slice(0, 4000);
  recordPassportTaint(req.passport.passport_id, `${req.action}@${req.resource}`, text);
}

/**
 * The only way to run an action. `oauthAgent` is set for agents that came through MCP: they proved
 * who they are when they signed in, so there is no signature to check. Nothing else changes for them.
 */
export async function verifyAndExecute(
  req: ExecutionRequest,
  oauthAgent?: Who
): Promise<{
  httpStatus: 200 | 403;
  trace: TraceEvent;
  execution?: ExecutionResult;
}> {
  const p = req.passport;
  const { verified, who } = oauthAgent
    ? { verified: true, who: oauthAgent }
    : identifyAgent(p.subject_agent_id, req);
  const policy = evaluateDeterministicPolicy(req, { contextIsJudged: true, skipRequestSignature: !!oauthAgent });
  const deterministic = { verdict: policy.verdict, reasons: policy.reasons, latency_ms: policy.latency_ms };
  if (policy.verdict === "DENY") {
    const event = !verified ? "AUTH_DENIED" : policy.auto_quarantined ? "QUARANTINE" : "EXECUTE";
    const trace = record(req, event, "BLOCKED", deterministic, who);
    return { httpStatus: 403, trace };
  }

  let root = p;
  while (root.parent_passport) root = root.parent_passport;

  // Proxy-side session taint tracking: even if a hijacked agent omits `untrusted_context`,
  // any untrusted external data previously read through the Vault is automatically fed to Jev!
  const isRead = actionDef(req.action)?.kind === "read";
  const sessionTaints = !isRead || (req.amount_cents ?? 0) > 0 ? getPassportTaint(p) : [];
  const taintContext = sessionTaints
    .map((t) => `[Vault Proxy Taint from ${t.source}]: ${t.excerpt}`)
    .join("\n\n");
  const combinedUntrustedContext = [req.untrusted_context?.trim(), taintContext]
    .filter(Boolean)
    .join("\n\n") || undefined;

  const semantic = await judgeAction({
    task: p.mandate_intent,
    root_task: root === p ? undefined : root.mandate_intent,
    house_rules: p.house_rules,
    provider: req.provider,
    action: req.action,
    resource: req.resource,
    amount_cents: req.amount_cents ?? 0,
    params: req.params,
    untrusted_context: combinedUntrustedContext,
  });

  const final = strictest(policy.verdict, semantic.verdict);

  if (final === "DENY") {
    if (semantic.injection_detected) {
      quarantinePassport(p.passport_id, semantic.explanation);
      const trace = record(req, "QUARANTINE", "BLOCKED", deterministic, {
        ...who,
        semantic,
        result_preview: "Passport quarantined: prompt injection detected",
      });
      return { httpStatus: 403, trace };
    }
    const trace = record(req, "EXECUTE", "BLOCKED", deterministic, { ...who, semantic });
    return { httpStatus: 403, trace };
  }

  if (final === "ESCALATE") {
    const trace = record(req, "EXECUTE", "PENDING_APPROVAL", deterministic, { ...who, semantic });
    savePendingApproval(trace.trace_id, req);
    const reasons = [
      ...deterministic.reasons,
      ...(semantic.explanation ? [semantic.explanation] : []),
    ];
    void dispatchApprovalNotification({
      trace_id: trace.trace_id,
      agent_id: p.subject_agent_id,
      passport_id: p.passport_id,
      provider: req.provider,
      action: req.action,
      resource: req.resource,
      amount_cents: req.amount_cents,
      reasons,
      semantic_explanation: semantic.explanation,
      mandate_intent: p.mandate_intent,
    });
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
      { ...who, semantic }
    );
    return { httpStatus: 403, trace };
  }

  const execution = await run(req, policy);
  const trace = record(req, "EXECUTE", execution.ok ? "APPROVED" : "BLOCKED", deterministic, {
    ...who,
    semantic,
    result_preview: execution.summary,
    external_url: execution.external_url,
  });
  return { httpStatus: execution.ok ? 200 : 403, trace, execution };
}

export async function resolveApprovalDecision(
  traceId: string,
  decision: "APPROVE" | "REJECT",
  approverId = "anonymous"
): Promise<{ trace: TraceEvent; execution?: ExecutionResult }> {
  const t0 = performance.now();
  const det = (verdict: Verdict, reason: string) => ({
    verdict,
    reasons: [reason],
    latency_ms: performance.now() - t0,
  });

  const passport = decidePassport(traceId, decision, approverId);
  if (passport) {
    if (passport.status !== "PENDING_APPROVAL") {
      recordApprovalResolution(traceId, {
        trace_id: traceId,
        status: passport.status,
        decision,
        approver_id: approverId,
        resolved_at: Date.now(),
        trace: passport,
      });
    }
    return { trace: passport };
  }

  const answer = { ref_trace_id: traceId, ...asPerson(approverId) };
  const req = getPendingApproval(traceId);
  if (!req) {
    const trace: TraceEvent = {
      trace_id: `tr_${randomUUID()}`,
      timestamp: Date.now(),
      event_type: "APPROVE",
      agent_id: "unknown",
      passport_id: "unknown",
      status: "BLOCKED",
      deterministic: det("DENY", `No pending approval found for trace '${traceId}'`),
      ...answer,
    };
    appendTrace(trace);
    return { trace };
  }

  if (decision === "REJECT") {
    popPendingApproval(traceId);
    const trace = record(req, "APPROVE", "BLOCKED", det("DENY", `Refused by ${approverId}`), answer);
    recordApprovalResolution(traceId, {
      trace_id: traceId,
      status: "BLOCKED",
      decision: "REJECT",
      approver_id: approverId,
      resolved_at: Date.now(),
      trace,
    });
    return { trace };
  }

  // Time has passed since the request arrived, so every fixed rule must still hold. The sender was
  // already checked then, and an MCP request has no signature to check again.
  const policy = evaluateDeterministicPolicy(req, { recheck: true, skipRequestSignature: true });
  if (policy.verdict === "DENY") {
    popPendingApproval(traceId);
    const trace = record(req, "APPROVE", "BLOCKED", det("DENY", policy.reasons.join("; ")), answer);
    recordApprovalResolution(traceId, {
      trace_id: traceId,
      status: "BLOCKED",
      decision,
      approver_id: approverId,
      resolved_at: Date.now(),
      trace,
    });
    return { trace };
  }
  const vote = recordApprovalVote(traceId, approverId, policy.required_approvals);
  if (!vote.quorum_met) {
    const why = `Approved by ${vote.approved_count} of ${vote.required} (${vote.approvers.join(", ")}) for trace '${traceId}'`;
    return { trace: record(req, "APPROVE", "PENDING_APPROVAL", det("ESCALATE", why), answer) };
  }
  popPendingApproval(traceId); // before executing, so a second click can't run it twice

  const execution = await run(req, policy);
  const status = execution.ok ? "APPROVED" : "BLOCKED";
  const trace = record(
    req,
    "APPROVE",
    status,
    det(execution.ok ? "ALLOW" : "DENY", `Approved by ${vote.approvers.join(" and ")}`),
    { ...answer, result_preview: execution.summary, external_url: execution.external_url }
  );
  recordApprovalResolution(traceId, {
    trace_id: traceId,
    status,
    decision: "APPROVE",
    approver_id: approverId,
    resolved_at: Date.now(),
    trace,
    execution,
  });
  return { trace, execution };
}
