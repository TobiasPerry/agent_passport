/**
 * Example: Headless External Agent (Grok / Muse / Duet / CLI / Python parity)
 *
 * Demonstrates how ANY external agent connects to the Agent Passport Authority
 * completely headlessly — without touching raw GitHub/Pagos keys and without UI.
 *
 * Run while `npm run dev` is running:
 *   node examples/headless-agent.mjs
 */

const AUTHORITY_URL = process.env.PASSPORT_AUTHORITY_URL || "http://localhost:3000";

async function main() {
  console.log(`Connecting headless agent 'muse' to ${AUTHORITY_URL}...`);

  // 1. Solicita X — request a least-privilege passport for a specific task
  const reqRes = await fetch(`${AUTHORITY_URL}/api/passports/request`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      agent_id: "muse",
      task: "Create a bug report issue in TobiasPerry/agent_passport",
      ttl_seconds: 600,
    }),
  });
  const reqData = await reqRes.json();
  console.log("1) Passport Request Response:", JSON.stringify(reqData, null, 2));
}

main().catch((err) => {
  console.error("Headless agent error:", err);
  process.exit(1);
});
