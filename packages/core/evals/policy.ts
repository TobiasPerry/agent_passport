// The rules engine as the runtime uses it, offline: every limit, and the ways around them.
process.env.MOCK_MODE = "true";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { AgentPassport, CapabilityScope, ExecutionRequest } from "@agent-passport/contracts";
import { delegateSubPassport } from "../src/chief/issuance";
import { resolveApprovalDecision, verifyAndExecute } from "../src/chief/runtime";
import { signExecutionRequest, signPassport, signRequest } from "../src/crypto/passport";
import { evaluateDeterministicPolicy } from "../src/policy/enforce";
import {
  getPassport, getPassportUsage, getRootKeys, getStateSnapshot, getStoredAgent, revokePassport, savePassport,
} from "../src/store";
import { rollbackPassportActions } from "../src/vault/connectors";

const REPO = "TobiasPerry/agent_passport";
const muse = getStoredAgent("muse")!;

function passport(limits: Partial<CapabilityScope> = {}): AgentPassport {
  const p = signPassport(
    {
      passport_id: `pp_${randomUUID()}`, issuer_id: "root:tobias", subject_agent_id: "muse", subject_pubkey: muse.pubkey,
      mandate_intent: "Pay Vercel and open issues, up to $200",
      scope: {
        providers: ["github", "pagos"], actions: ["github:create_issue", "github:read_repo", "github:open_pr", "pagos:pay"],
        allowed_resources: [REPO, "vercel.com"], max_spend_cents: 20000, ...limits,
      },
      issued_at: Date.now(), expires_at: Date.now() + 3600_000, status: "ACTIVE",
    },
    getRootKeys().privkey
  );
  savePassport(p);
  return p;
}
function signed(p: AgentPassport, action: string, extra: Partial<ExecutionRequest> = {}): ExecutionRequest {
  const provider = action.split(":")[0];
  const req = {
    passport: p,
    provider,
    action,
    resource: provider === "pagos" ? "vercel.com" : REPO,
    params: {},
    nonce: randomUUID(),
    request_timestamp: Date.now(),
    ...extra,
  };
  return { ...req, request_signature: signExecutionRequest(req as never, muse.privkey) } as ExecutionRequest;
}
const send = async (p: AgentPassport, action: string, extra?: Partial<ExecutionRequest>) =>
  (await verifyAndExecute(signed(p, action, extra))).trace;
const pay = (p: AgentPassport, cents: number, extra?: Partial<ExecutionRequest>) =>
  send(p, "pagos:pay", { amount_cents: cents, params: { memo: "Vercel Pro" }, ...extra });
const why = (t: { deterministic: { reasons: string[] } }) => t.deterministic.reasons.join("; ");
const balance = () => getStateSnapshot().vault.pagos_balance_cents;

// limits
{
  const p = passport({ max_calls: 2 });
  assert.equal((await send(p, "github:read_repo")).status, "APPROVED");
  assert.equal((await send(p, "github:read_repo")).status, "APPROVED");
  assert.match(why(await send(p, "github:read_repo")), /Call quota/);
  assert.match(why(await pay(passport({ max_spend_per_tx_cents: 1000 }), 1500)), /per-tx/);
  const h = new Date().getUTCHours();
  assert.match(why(await send(passport({ valid_hours_utc: { start: (h + 2) % 24, end: (h + 3) % 24 } }), "github:read_repo")), /valid_hours/);
  const rules = [{ action: "github:create_issue", required_labels: ["agent"] }];
  assert.match(why(await send(passport({ param_rules: rules }), "github:create_issue")), /requires label/);
}

// a payment has to say what it buys, so the judge can compare it with the task
{
  const p = passport();
  const before = balance();
  for (const params of [{}, { memo: "" }]) {
    const t = await send(p, "pagos:pay", { amount_cents: 500, params });
    assert.equal(t.status, "BLOCKED");
    assert.match(why(t), /memo/);
  }
  assert.equal(balance(), before);
}

// splitting a payment still reaches a person, and a failed or blocked one costs nothing
{
  const p = passport({ human_approval_above_cents: 10000 });
  assert.equal((await pay(p, 8000)).status, "APPROVED");
  assert.equal((await pay(p, 8000)).status, "PENDING_APPROVAL");
  assert.equal(getPassportUsage(p.passport_id).spent_cents, 8000);
}

// parallel payments can't exceed the limit together
{
  const p = passport({ max_spend_cents: 2000 });
  const all = await Promise.all([pay(p, 2000), pay(p, 2000), pay(p, 2000)]);
  assert.equal(all.filter((t) => t.status === "APPROVED").length, 1);
  assert.equal(getPassportUsage(p.passport_id).spent_cents, 2000);
}

// the same signed request works once, and signed requests must include nonce + request_timestamp
{
  const req = signed(passport(), "github:create_issue", { nonce: randomUUID(), request_timestamp: Date.now() });
  assert.equal((await verifyAndExecute(req)).trace.status, "APPROVED");
  assert.match(why((await verifyAndExecute(req)).trace), /Replay/);
  const old = signed(passport(), "github:create_issue", { nonce: randomUUID(), request_timestamp: Date.now() - 120_000 });
  assert.match(why((await verifyAndExecute(old)).trace), /window/);
  const missingReplay = signed(passport(), "github:create_issue", { nonce: undefined, request_timestamp: undefined });
  assert.match(why((await verifyAndExecute(missingReplay)).trace), /nonce and request_timestamp/);
}

// three real attempts to break the rules freeze a passport; forged or misshapen ones don't
{
  const p = passport();
  for (let i = 0; i < 5; i++) await verifyAndExecute({ ...signed(p, "pagos:pay", { amount_cents: 1 }), amount_cents: 999999 });
  for (let i = 0; i < 5; i++) await send(p, "github:open_pr", { params: { title: "no files" } });
  assert.equal(getPassport(p.passport_id)!.status, "ACTIVE");
  await pay(p, 999999);
  await pay(p, 999999);
  assert.equal((await pay(p, 999999)).event_type, "QUARANTINE");
  assert.equal(getPassport(p.passport_id)!.status, "QUARANTINED");
}

// an approval works long after the request, once, and not if the passport stopped
{
  const p = passport({ human_approval_above_cents: 100 });
  const ask = () => pay(p, 2000, { nonce: randomUUID(), request_timestamp: Date.now() });
  const now = Date.now;
  const first = await ask();
  Date.now = () => now() + 10 * 60_000;
  const before = balance();
  const twice = await Promise.all([1, 2].map(() => resolveApprovalDecision(first.trace_id, "APPROVE")));
  Date.now = now;
  assert.equal(twice.filter((r) => r.execution?.ok).length, 1);
  assert.equal(balance(), before - 2000);
  const second = await ask();
  revokePassport(p.passport_id, "test");
  assert.equal((await resolveApprovalDecision(second.trace_id, "APPROVE")).trace.status, "BLOCKED");
}

// two people must approve, and one can't vote twice
{
  const t = await pay(passport({ require_approvals: 2 }), 2000);
  assert.equal(t.status, "PENDING_APPROVAL");
  for (let i = 0; i < 2; i++) assert.equal((await resolveApprovalDecision(t.trace_id, "APPROVE", "ana")).trace.status, "PENDING_APPROVAL");
  assert.equal((await resolveApprovalDecision(t.trace_id, "APPROVE", "leo")).trace.status, "APPROVED");
}

// dry run touches nothing
{
  const before = balance();
  const p = passport({ dry_run: true });
  assert.match((await pay(p, 2000)).result_preview!, /DRY-RUN/);
  assert.match((await send(p, "github:open_pr", { params: { title: "a", body: "b", files: [{ path: "a.ts", content: "1" }] } })).result_preview!, /DRY-RUN/);
  assert.equal(balance(), before);
}

// outside content: left to the judge when there is one, a person otherwise
{
  const p = passport();
  assert.equal(
    evaluateDeterministicPolicy(signed(p, "github:create_issue", { untrusted_context: "A normal web page." }), { contextIsJudged: true }).verdict,
    "ALLOW"
  );
  assert.equal(
    evaluateDeterministicPolicy(signed(p, "github:create_issue", { untrusted_context: "A normal web page." })).verdict,
    "ESCALATE"
  );
  const hidden = signed(passport(), "github:create_issue", { input_tainted: true });
  assert.equal(evaluateDeterministicPolicy(hidden, { contextIsJudged: true }).verdict, "ESCALATE");
}

// helpers inherit limits, can't raise them, and spend from their parent
{
  const p = passport({ max_calls: 5, max_delegation_depth: 1 });
  const ask = (scope: Partial<CapabilityScope>) =>
    delegateSubPassport(signRequest({ parent_passport_id: p.passport_id, sub_agent_id: `h_${randomUUID()}`, task: "Open an issue", requested_scope: { actions: ["github:create_issue"], ...scope } }, muse.privkey));
  const child = await ask({});
  assert.ok(child.ok, child.ok ? "" : child.error);
  assert.equal(child.passport.scope.max_calls, 5);
  assert.equal(child.passport.scope.max_delegation_depth, 0);
  assert.equal((await ask({ max_calls: 50 })).ok, false);
  const grandchild = await delegateSubPassport(signRequest({ parent_passport_id: child.passport.passport_id, sub_agent_id: "h_deep", task: "Open an issue", requested_scope: { actions: ["github:create_issue"] } }, getStoredAgent(child.passport.subject_agent_id)!.privkey));
  assert.equal(grandchild.ok, false);
  assert.equal(grandchild.trace.event_type, "DELEGATE"); // refused by the rules, not for a bad signature
}

// the kill switch undoes what the passport did
{
  const p = passport();
  const before = balance();
  await pay(p, 2000);
  await send(p, "github:create_issue", { params: { title: "Fix the docs", body: "Typo." } });
  const { revoked_ids } = revokePassport(p.passport_id, "test");
  const undone = await rollbackPassportActions(revoked_ids);
  assert.equal(undone.length, 2);
  assert.ok(undone.every((r) => r.ok));
  assert.equal(balance(), before);
}

console.log("policy checks passed");
