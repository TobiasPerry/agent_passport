// Agent B's whole setup: put the five services in the Agent Passport vault once, connect the
// agent, and write its one-server config. `node setup.mjs`, or `node setup.mjs --undo` to remove
// everything this script added.
//
// Needs servers.mjs running and Agent Passport running at PASSPORT_URL (default localhost:3000).
// If your Passport asks for sign-in, pass the key as PASSPORT_SIGNIN_KEY.

import { writeFileSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { BOARD_URL, PASSPORT_URL, SERVICES } from "./config.mjs";

const AGENT_NAME = "Agent B";
const AGENT_ID = "agent-b";
const CONFIG = fileURLToPath(new URL("./agent-passport/.mcp.json", import.meta.url));

const signIn = process.env.PASSPORT_SIGNIN_KEY?.trim();

async function passport(path, method = "GET", body) {
  let res;
  try {
    res = await fetch(PASSPORT_URL + path, {
      method,
      headers: { "Content-Type": "application/json", ...(signIn ? { Authorization: `Bearer ${signIn}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    stop(`Agent Passport is not answering at ${PASSPORT_URL}. Start it with 'npm run dev' in the repo root.`);
  }
  if (res.status === 401) stop("Agent Passport asks for sign-in. Run again with PASSPORT_SIGNIN_KEY=<your key>.");
  const text = await res.text();
  let data = {};
  try {
    data = JSON.parse(text);
  } catch {}
  return { status: res.status, data };
}

function stop(message) {
  console.error(`\n${message}`);
  process.exit(1);
}

async function undo() {
  for (const s of SERVICES) {
    const { status } = await passport(`/api/vault/upstreams/${s.id}`, "DELETE");
    console.log(`  vault: ${s.name} ${status === 200 ? "removed" : `not removed (${status})`}`);
  }
  const { status } = await passport(`/api/agents/${AGENT_ID}`, "DELETE");
  console.log(`  ${AGENT_NAME} ${status === 200 ? "removed" : `not removed (${status})`}`);
  rmSync(CONFIG, { force: true });
  await fetch(`${BOARD_URL}/reset`, { method: "POST" }).catch(() => {});
}

async function setUp() {
  if (!(await fetch(`${BOARD_URL}/state`).then((r) => r.ok, () => false))) {
    stop("The five fake servers are not running. Start them first: node servers.mjs");
  }

  // Calls to added servers are simulated while Safe demo mode is on; this demo needs them to arrive.
  const state = await passport("/api/state");
  if (state.data.vault?.mock_mode) {
    await passport("/api/vault", "POST", { mock_mode: false });
    console.log("Safe demo mode was on in your vault; switched it off so calls reach the fake servers.");
  }

  console.log("1. Add the five services to the vault (once, for every agent):");
  for (const s of SERVICES) {
    const { status, data } = await passport("/api/vault/upstreams", "POST", {
      upstream_id: s.id,
      display_name: s.name,
      url: s.url,
      auth_header: `Bearer ${s.keys.vault}`,
    });
    if (status >= 400) stop(`Could not add ${s.name}: ${data.error ?? status}`);
    const tools = data.summary?.discovered_tools?.length ?? data.upstream?.discovered_tools?.length;
    console.log(`   ${s.name.padEnd(9)} added${tools ? `, ${tools} tools found` : ""}${data.discovery_error ? ` (tools not listed: ${data.discovery_error})` : ""}`);
  }

  console.log("\n2. Connect the agent:");
  const made = await passport("/api/connect", "POST", { name: AGENT_NAME });
  if (made.status >= 400) stop(`Could not connect ${AGENT_NAME}: ${made.data.error ?? made.status}`);
  writeFileSync(CONFIG, JSON.stringify(made.data.config, null, 2) + "\n");
  console.log(`   ${AGENT_NAME} connected. Its config: agent-passport/.mcp.json (one server, no service keys)`);

  console.log(`\nReady. Run the comparison: node run.mjs    Watch it: ${BOARD_URL}`);
}

await (process.argv.includes("--undo") ? undo() : setUp());
