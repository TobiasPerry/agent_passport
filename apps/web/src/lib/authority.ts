import {
  createAgentPassport,
  fileStorage,
  memoryStorage,
  postgresStorage,
  type PassportStorage,
} from "@agent-passport/core/storage";

// The one place this app decides where the authority keeps its state.
// DATABASE_URL set: your Postgres. Otherwise a folder on this machine; in
// production with neither, memory only (a serverless disk is read-only).

declare global {
  // eslint-disable-next-line no-var
  var __agentPassportReady: Promise<unknown> | undefined;
}

async function pickStorage(): Promise<{ storage: PassportStorage; where: string }> {
  const url = process.env.DATABASE_URL?.trim();
  if (url) {
    const { Pool } = await import("pg");
    return { storage: postgresStorage(new Pool({ connectionString: url })), where: "Postgres (DATABASE_URL)" };
  }
  const dir = process.env.AGENT_PASSPORT_DATA?.trim();
  if (dir || process.env.NODE_ENV !== "production") {
    const folder = dir || ".agent-passport";
    return { storage: fileStorage(folder), where: `folder ${folder}` };
  }
  return { storage: memoryStorage(), where: "memory only, lost on restart" };
}

export function openAuthority(): Promise<unknown> {
  return (globalThis.__agentPassportReady ??= (async () => {
    const { storage, where } = await pickStorage();
    // Encrypted at rest whenever there is a secret to do it with.
    const encryptionKey = process.env.VAULT_KEY?.trim() || process.env.ROOT_PRIVKEY?.trim() || undefined;
    await createAgentPassport({ storage, encryptionKey });
    console.log(`[agent-passport] state: ${where}${encryptionKey ? ", encrypted" : ", NOT encrypted (set VAULT_KEY)"}`);
  })());
}
