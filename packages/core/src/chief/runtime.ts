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
import { judgeAction } from "./judge";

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
  appendTrace(trace);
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
    return await executeVaultAction({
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
  } catch (e) {
    return { ok: false, summary: `Execution threw: ${e instanceof Error ? e.message : String(e)}` };
  }
}

export interface VerifyAndExecuteOptions {
  /** Skip Ed25519 request_signature when authenticated by an MCP OAuth 2.1 Bearer session. */
  skipRequestSignature?: boolean;
}

function extractReadableResponseText(execution: ExecutionResult): string {
  const parts: string[] = [];
  if (execution.summary) parts.push(execution.summary);
  if (execution.data) {
    try {
      const serialized = JSON.stringify(execution.data);
      if (serialized && serialized !== "{}") parts.push(serialized);
    } catch {
      // Ignore unserializable data
    }
  }
  return parts.join("\n").slice(0, 4000);
}

export async function verifyAndExecute(
  req: ExecutionRequest,
  options: VerifyAndExecuteOptions = {}
): Promise<{
  httpStatus: 200 | 403;
  trace: TraceEvent;
  execution?: ExecutionResult;
}> {
  const p = req.passport;
  const policy = evaluateDeterministicPolicy(req, {
    contextIsJudged: true,
    skipRequestSignature: options.skipRequestSignature,
  });
  const deterministic = { verdict: policy.verdict, reasons: policy.reasons, latency_ms: policy.latency_ms };
  if (policy.verdict === "DENY") {
    const trace = record(req, policy.auto_quarantined ? "QUARANTINE" : "EXECUTE", "BLOCKED", deterministic);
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

  const execution = await run(req, policy);

  // Record server-side taint whenever external data is read through the Vault proxy
  if (execution.ok && (isRead || req.provider === "mcp") && !policy.dry_run) {
    const responseText = extractReadableResponseText(execution);
    if (responseText.length > 0) {
      recordPassportTaint(p.passport_id, `${req.action}@${req.resource}`, responseText);
    }
  }

  const trace = record(req, "EXECUTE", execution.ok ? "APPROVED" : "BLOCKED", deterministic, {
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
    };
    appendTrace(trace);
    return { trace };
  }

  if (decision === "REJECT") {
    popPendingApproval(traceId);
    return { trace: record(req, "APPROVE", "BLOCKED", det("DENY", `Human rejected pending trace '${traceId}'`)) };
  }

  // Time has passed since the request arrived, so every fixed rule must still hold.
  const policy = evaluateDeterministicPolicy(req, { recheck: true });
  if (policy.verdict === "DENY") {
    popPendingApproval(traceId);
    return { trace: record(req, "APPROVE", "BLOCKED", det("DENY", policy.reasons.join("; "))) };
  }
  const vote = recordApprovalVote(traceId, approverId, policy.required_approvals);
  if (!vote.quorum_met) {
    const why = `Approved by ${vote.approved_count} of ${vote.required} (${vote.approvers.join(", ")}) for trace '${traceId}'`;
    return { trace: record(req, "APPROVE", "PENDING_APPROVAL", det("ESCALATE", why)) };
  }
  popPendingApproval(traceId); // before executing, so a second click can't run it twice

  const execution = await run(req, policy);
  const trace = record(
    req,
    "APPROVE",
    execution.ok ? "APPROVED" : "BLOCKED",
    det(execution.ok ? "ALLOW" : "DENY", `Human approved pending trace '${traceId}'`),
    { result_preview: execution.summary, external_url: execution.external_url }
  );
  return { trace, execution };
}
