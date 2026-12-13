import {
  createAgentPassport,
  fileStorage,
  memoryStorage,
  postgresStorage,
  type PassportStorage,
} from "@agent-passport/core/storage";
import { flushStorage, refreshFromStorage } from "@agent-passport/core/store";

// The one place this app decides where the authority keeps its state.
// DATABASE_URL set: your Postgres. Otherwise a folder on this machine; in
// production with neither, memory only (a serverless disk is read-only).
//
// With Postgres several instances share the state (serverless starts one per
// route group and freezes them between requests), so every request goes
// through withAuthority: reload if another instance saved, run, save, answer.

declare global {
  // eslint-disable-next-line no-var
  var __agentPassportReady: Promise<unknown> | undefined;
  // eslint-disable-next-line no-var
  var __agentPassportShared: boolean | undefined;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** A connection that died (a frozen instance wakes up with dead sockets), not a query that is wrong. */
function connectionFailed(err: unknown): boolean {
  const e = err as { code?: string; message?: string };
  return (
    ["ECONNRESET", "ECONNREFUSED", "ETIMEDOUT", "EPIPE", "57P01", "57P02", "57P03", "08000", "08001", "08003", "08006"].includes(e?.code ?? "") ||
    /Connection terminated|socket disconnected|timeout exceeded when trying to connect|connection error|not queryable/i.test(e?.message ?? "")
  );
}

async function pickStorage(): Promise<{ storage: PassportStorage; where: string; shared: boolean }> {
  const url = process.env.DATABASE_URL?.trim();
  if (url) {
    const { Pool } = await import("pg");
    const pool = new Pool({ connectionString: url, max: 5, idleTimeoutMillis: 10_000, connectionTimeoutMillis: 10_000 });
    // An idle connection that drops must not take the process down with an unhandled 'error' event.
    pool.on("error", (err) => console.warn("[agent-passport] idle database connection dropped:", err.message));
    const client = {
      // Every statement the storage sends is safe to repeat (select, upsert, create if missing).
      async query(text: string, params?: unknown[]) {
        for (let attempt = 0; ; attempt++) {
          try {
            return await pool.query(text, params);
          } catch (err) {
            if (attempt >= 3 || !connectionFailed(err)) throw err;
            await sleep(100 * 2 ** attempt);
          }
        }
      },
    };
    return { storage: postgresStorage(client), where: "Postgres (DATABASE_URL)", shared: true };
  }
  const dir = process.env.AGENT_PASSPORT_DATA?.trim();
  if (dir || process.env.NODE_ENV !== "production") {
    const folder = dir || ".agent-passport";
    // Shared too: two servers on one folder stay in step, and it is the same path production takes.
    return { storage: fileStorage(folder), where: `folder ${folder}`, shared: true };
  }
  return { storage: memoryStorage(), where: "memory only, lost on restart", shared: false };
}

export function openAuthority(): Promise<unknown> {
  return (globalThis.__agentPassportReady ??= (async () => {
    const { storage, where, shared } = await pickStorage();
    // Encrypted at rest whenever there is a secret to do it with.
    const encryptionKey = process.env.VAULT_KEY?.trim() || process.env.ROOT_PRIVKEY?.trim() || undefined;
    await createAgentPassport({ storage, encryptionKey });
    globalThis.__agentPassportShared = shared;
    console.log(`[agent-passport] state: ${where}${encryptionKey ? ", encrypted" : ", NOT encrypted (set VAULT_KEY)"}`);
  })().catch((err) => {
    globalThis.__agentPassportReady = undefined; // the next request tries again
    throw err;
  }));
}

/** Before touching state: wait for start-up, then pick up what other instances saved. */
export async function syncAuthority(): Promise<void> {
  await openAuthority();
  if (globalThis.__agentPassportShared) await refreshFromStorage();
}

/** After changing state: save now. A serverless instance can be frozen as soon as it has answered. */
export async function saveAuthority(): Promise<void> {
  if (globalThis.__agentPassportShared) await flushStorage();
}

/**
 * Wraps a route handler so it sees the latest state and its changes are saved before it answers.
 * With memory storage there is nothing to share, so this only waits for start-up.
 */
export function withAuthority<A extends unknown[], R>(handler: (...args: A) => R | Promise<R>) {
  return async (...args: A): Promise<R | Response> => {
    try {
      await syncAuthority();
    } catch (err) {
      // Never answer from an empty store when the real one could not be read.
      console.error("[agent-passport] state storage unavailable:", err instanceof Error ? err.message : err);
      return Response.json({ error: "State storage is unavailable. Try again in a moment." }, { status: 503 });
    }
    try {
      return await handler(...args);
    } finally {
      await saveAuthority();
    }
  };
}
