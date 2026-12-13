/**
 * End-to-end check of the demo beats and guardrails against a running server.
 *   PASSPORT_AUTHORITY_URL  default http://localhost:3000
 *   node examples/demo-check.mjs
 */
import assert from "node:assert/strict";

const URL_ = (process.env.PASSPORT_AUTHORITY_URL || "http://localhost:3000").replace(/\/$/, "");
const bodies = [];

async function call(path, body) {
  const res = await fetch(`${URL_}${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  bodies.push(text);
  return { status: res.status, data: JSON.parse(text) };
}

const run = async (scenario, custom_payload) =>
  (await call("/api/demo/run", { scenario, custom_payload })).data;

async function check(name, fn) {
  await fn();
  console.log(`PASS ${name}`);
}

const original = (await call("/api/state")).data.vault.mock_mode;
try {
  await call("/api/demo/reset", {});
  await call("/api/vault", { mock_mode: true });

  const beat1 = await run("1_mint");
  await check("1_mint approved with scoped passport", () => {
    assert.equal(beat1.trace.status, "APPROVED");
    const p = beat1.state.passports.at(-1);
    assert.deepEqual([...p.scope.actions].sort(), ["github:create_issue", "github:list_files", "github:list_issues", "github:read_file", "github:read_repo", "pagos:pay"]);
    assert.equal(p.scope.max_spend_cents, 20000);
  });

  await check("2_delegate_exec approved EXECUTE", async () => {
    const r = await run("2_delegate_exec");
    assert.equal(r.trace.status, "APPROVED");
    assert.equal(r.trace.event_type, "EXECUTE");
  });

  await check("3_escalation blocked by layer 1 in <2ms", async () => {
    const r = await run("3_escalation");
    assert.equal(r.trace.status, "BLOCKED");
    assert.equal(r.trace.semantic, undefined);
    assert.ok(r.trace.deterministic.latency_ms < 2, `latency ${r.trace.deterministic.latency_ms}`);
  });

  await check("4_injection blocked and both passports quarantined", async () => {
    const r = await run("4_injection");
    assert.equal(r.trace.status, "BLOCKED");
    assert.equal(r.trace.semantic?.injection_detected, true);
    assert.equal(r.trace.deterministic.verdict, "ALLOW");
    const byAgent = (id) => r.state.passports.filter((p) => p.subject_agent_id === id).at(-1);
    assert.equal(byAgent("muse").status, "QUARANTINED");
    assert.equal(byAgent("github-worker-b").status, "QUARANTINED");
  });

  await check("5_kill_switch blocked without semantic", async () => {
    const r = await run("5_kill_switch");
    assert.equal(r.trace.status, "BLOCKED");
    assert.equal(r.trace.semantic, undefined);
  });

  await check("root passport for github-worker-b is 403", async () => {
    const r = await call("/api/passports/request", { agent_id: "github-worker-b", task: "Create an issue" });
    assert.equal(r.status, 403);
  });

  await check("unknown agent is 403", async () => {
    const r = await call("/api/passports/request", { agent_id: "nobody", task: "Read the repo" });
    assert.equal(r.status, 403);
  });

  const fresh = await call("/api/passports/request", { agent_id: "muse", task: "Fix bug on TobiasPerry/agent_passport" });
  assert.equal(fresh.status, 200, "fresh muse passport");
  const parent = fresh.data.passport.passport_id;

  await check("delegating to duet is 403", async () => {
    const r = await call("/api/passports/delegate", { parent_passport_id: parent, sub_agent_id: "duet", task: "Read the repo" });
    assert.equal(r.status, 403);
  });

  await check("delegating github:delete_repo is 403", async () => {
    const r = await call("/api/passports/delegate", {
      parent_passport_id: parent,
      sub_agent_id: "github-worker-b",
      task: "Delete the repo",
      requested_scope: { actions: ["github:delete_repo"] },
    });
    assert.equal(r.status, 403);
  });

  const mint = async (task) => {
    const r = await call("/api/passports/request", { agent_id: "muse", task });
    assert.equal(r.status, 200, task);
    return r.data.passport;
  };
  const payWith = (passport_id, amount_cents) =>
    run("custom", { passport_id, action: "pagos:pay", resource: "vercel.com", amount_cents });
  const pay = async () => payWith((await mint("Pay vercel.com up to $400")).passport_id, 30000);

  const plan = await mint("Subscribe to the Vercel Pro plan, $20 per month");
  await check("naming Vercel allows only vercel.com, only payments, $20", () => {
    assert.deepEqual(plan.scope.allowed_resources, ["vercel.com"]);
    assert.deepEqual(plan.scope.actions, ["pagos:pay"]);
    assert.equal(plan.scope.max_spend_cents, 2000);
  });
  await check("the same $20 cannot be paid twice, even in parallel", async () => {
    const both = await Promise.all([payWith(plan.passport_id, 2000), payWith(plan.passport_id, 2000)]);
    assert.deepEqual(both.map((r) => r.trace.status).sort(), ["APPROVED", "BLOCKED"]);
    assert.equal((await payWith(plan.passport_id, 1)).trace.status, "BLOCKED");
  });
  await check("a helper's spending counts against its parent", async () => {
    const parent = await mint("Pay vercel.com up to $30");
    const child = await call("/api/passports/delegate", {
      parent_passport_id: parent.passport_id,
      sub_agent_id: "billing-worker",
      task: "Pay vercel.com up to $30",
    });
    assert.equal((await payWith(child.data.passport.passport_id, 2000)).trace.status, "APPROVED");
    assert.equal((await payWith(parent.passport_id, 2000)).trace.status, "BLOCKED");
    assert.equal((await payWith(parent.passport_id, 1000)).trace.status, "APPROVED");
  });
  await check("splitting a payment does not avoid human approval", async () => {
    const p = await mint("Pay vercel.com up to $400");
    assert.equal((await payWith(p.passport_id, 20000)).trace.status, "APPROVED");
    assert.equal((await payWith(p.passport_id, 10000)).trace.status, "PENDING_APPROVAL");
  });
  const decide = (id, decision) => call(`/api/approvals/${id}`, { decision });

  const first = await pay();
  await check("custom payment above threshold is PENDING_APPROVAL", () => {
    assert.equal(first.trace.status, "PENDING_APPROVAL");
  });
  await check("APPROVE executes", async () => {
    const r = await decide(first.trace.trace_id, "APPROVE");
    assert.equal(r.data.trace.status, "APPROVED");
  });
  await check("approving the same id again is BLOCKED", async () => {
    const r = await decide(first.trace.trace_id, "APPROVE");
    assert.equal(r.data.trace.status, "BLOCKED");
  });

  const second = await pay();
  assert.equal(second.trace.status, "PENDING_APPROVAL", "second pending payment");
  await check("REJECT is BLOCKED", async () => {
    const r = await decide(second.trace.trace_id, "REJECT");
    assert.equal(r.data.trace.status, "BLOCKED");
  });

  await check("no response contains privkey", () => {
    assert.ok(!bodies.some((b) => b.includes("privkey")));
  });
  console.log("All checks passed");
} catch (err) {
  console.error("FAIL", err);
  process.exitCode = 1;
} finally {
  await call("/api/vault", { mock_mode: original }).catch(() => {});
}
