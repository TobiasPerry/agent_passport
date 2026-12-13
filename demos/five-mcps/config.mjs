// Shared by servers.mjs, setup.mjs and run.mjs. Nothing here is real: the services are fake and
// so are their keys.

export const BOARD_PORT = 4100;
export const BOARD_URL = `http://localhost:${BOARD_PORT}`;
export const PASSPORT_URL = (process.env.PASSPORT_URL ?? "http://localhost:3000").replace(/\/$/, "");

// Each fake service hands out two keys, the way a real one gives one key per client:
// `manual` sits in agent A's own config, `vault` is stored once in Agent Passport.
export const SERVICES = [
  { id: "mail", name: "Mail", port: 4101 },
  { id: "calendar", name: "Calendar", port: 4102 },
  { id: "files", name: "Files", port: 4103 },
  { id: "payments", name: "Payments", port: 4104 },
  { id: "tickets", name: "Tickets", port: 4105 },
].map((s) => ({
  ...s,
  url: `http://localhost:${s.port}/mcp`,
  keys: { manual: `demo_${s.id}_key_A_4f9c27d1e8`, vault: `demo_${s.id}_key_vault_b61a03e75c` },
}));

// The one task both agents are given.
export const TASK = "Read the open tickets in Tickets and send a summary to team@acme.test with Mail.";
