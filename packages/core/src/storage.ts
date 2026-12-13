import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { attachStorage, flushStorage, refreshFromStorage } from "./store";

// ============================================================================
// Where an authority keeps its state. The whole contract is two functions, so
// any database works: Postgres, Redis, DynamoDB, a file. The authority reads
// everything once at start-up and writes changed collections back as it runs.
// ============================================================================

export interface PassportStorage {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
}

/** Nothing survives a restart. The default when no storage is given. */
export function memoryStorage(): PassportStorage {
  const data = new Map<string, string>();
  return {
    get: async (key) => data.get(key) ?? null,
    set: async (key, value) => void data.set(key, value),
  };
}

/** One file per collection inside `dir`. Good for one machine. */
export function fileStorage(dir: string): PassportStorage {
  const file = (key: string) =>
    path.join(dir, `${key.replace(/[^a-zA-Z0-9_-]/g, "_")}.json`);
  return {
    async get(key) {
      try {
        return await fs.readFile(file(key), "utf8");
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
        throw err;
      }
    },
    async set(key, value) {
      await fs.mkdir(dir, { recursive: true, mode: 0o700 });
      // Write beside the target, then rename: a crash mid-write leaves the old file whole.
      const tmp = `${file(key)}.${process.pid}.tmp`;
      await fs.writeFile(tmp, value, { mode: 0o600 });
      await fs.rename(tmp, file(key));
    },
  };
}

/** Anything with pg's `query(text, params)`: `pg.Pool`, `pg.Client`, Neon, PGlite. */
export interface SqlClient {
  query(
    text: string,
    params?: unknown[]
  ): Promise<{ rows: Array<Record<string, unknown>> }>;
}

/** One row per collection in a Postgres table, created on first use. */
export function postgresStorage(
  client: SqlClient,
  table = "agent_passport_state"
): PassportStorage {
  if (!/^[a-z_][a-z0-9_]*$/.test(table)) {
    throw new Error(`Invalid table name '${table}'`);
  }
  let ready: Promise<unknown> | undefined;
  const ensure = () =>
    (ready ??= client
      .query(
        `CREATE TABLE IF NOT EXISTS ${table} (
           key text PRIMARY KEY,
           value text NOT NULL,
           updated_at timestamptz NOT NULL DEFAULT now()
         )`
      )
      .catch((err: unknown) => {
        ready = undefined; // a dropped connection must not fail every later call
        throw err;
      }));
  return {
    async get(key) {
      await ensure();
      const { rows } = await client.query(
        `SELECT value FROM ${table} WHERE key = $1`,
        [key]
      );
      return typeof rows[0]?.value === "string" ? rows[0].value : null;
    },
    async set(key, value) {
      await ensure();
      await client.query(
        `INSERT INTO ${table} (key, value) VALUES ($1, $2)
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
        [key, value]
      );
    },
  };
}

/**
 * Encrypts every value before it reaches `inner` (AES-256-GCM), so the
 * database never holds a readable vault key or signing key. `secret` should be
 * long and random; it is the only thing that can read the data back.
 */
export function encryptedStorage(
  inner: PassportStorage,
  secret: string
): PassportStorage {
  // Fixed salt: the secret is a random key, not a password someone chose.
  const key = crypto.scryptSync(secret, "agent-passport-storage-v1", 32);
  return {
    async get(name) {
      const raw = await inner.get(name);
      if (raw === null) return null;
      const [version, iv, tag, body] = raw.split(".");
      if (version !== "v1" || !iv || !tag || !body) {
        throw new Error(
          `Stored '${name}' is not encrypted. It was written without an encryption key; remove the key or the stored data.`
        );
      }
      try {
        const decipher = crypto.createDecipheriv(
          "aes-256-gcm",
          key,
          Buffer.from(iv, "base64url")
        );
        // The collection name is authenticated, so one value cannot be swapped for another.
        decipher.setAAD(Buffer.from(name));
        decipher.setAuthTag(Buffer.from(tag, "base64url"));
        return Buffer.concat([
          decipher.update(Buffer.from(body, "base64url")),
          decipher.final(),
        ]).toString("utf8");
      } catch {
        throw new Error(
          `Cannot decrypt stored '${name}': the encryption key is not the one it was written with.`
        );
      }
    },
    async set(name, value) {
      const iv = crypto.randomBytes(12);
      const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
      cipher.setAAD(Buffer.from(name));
      const body = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
      await inner.set(
        name,
        ["v1", iv, cipher.getAuthTag(), body]
          .map((part) =>
            typeof part === "string" ? part : part.toString("base64url")
          )
          .join(".")
      );
    },
  };
}

export interface AgentPassportOptions {
  /** Where state lives. Default: memory, lost on restart. */
  storage?: PassportStorage;
  /** Encrypt everything at rest with this secret. */
  encryptionKey?: string;
}

/**
 * Starts the authority on your storage: loads what is there, then keeps it
 * up to date. Await it once before serving requests.
 *
 *   const passport = await createAgentPassport({
 *     storage: postgresStorage(new Pool({ connectionString })),
 *     encryptionKey: process.env.VAULT_KEY,
 *   });
 */
export async function createAgentPassport(
  options: AgentPassportOptions = {}
): Promise<{
  /** Writes what changed. Await it before answering when the process may be frozen afterwards (serverless). */
  flush: () => Promise<void>;
  /** Reloads when another instance wrote to the same storage. Returns true when it did. */
  refresh: () => Promise<boolean>;
}> {
  const base = options.storage ?? memoryStorage();
  await attachStorage(
    options.encryptionKey
      ? encryptedStorage(base, options.encryptionKey)
      : base
  );
  return { flush: flushStorage, refresh: refreshFromStorage };
}
