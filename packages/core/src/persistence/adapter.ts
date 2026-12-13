import crypto from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import type {
  ActionJournalEntry,
  AgentPassport,
  AgentProfile,
  AgentRole,
  CapabilityScope,
  CimdMetadata,
  ConnectedCimdClient,
  ExecutionRequest,
  HumanPrincipal,
  PassportUsage,
  TraceEvent,
  UpstreamMcpTool,
} from "@agent-passport/contracts";
import {
  decryptSecret,
  encryptSecret,
  isEncryptedEnvelope,
  resolveDataDir,
} from "./crypto-box";

// ============================================================================
// Durable Persistence Adapters
// Primary: zero-config synchronous SQLite via Node built-in `node:sqlite`
// Fallback: atomic-rename AES-256-GCM encrypted file (`state.json.enc`)
// Optional write-through: `PostgresSyncMirror` via dynamic `import("pg")`
// Test/Eval isolation: `MemoryPersistence` (zero disk mutation)
// ============================================================================

export type PersistenceMode = "sqlite" | "file" | "memory" | "postgres";

export interface PersistenceInfo {
  mode: PersistenceMode;
  location: string;
  encrypted: boolean;
}

export type PersistedAgent = AgentProfile & {
  /** AES-256-GCM encrypted envelope (`enc:v1:...`) or empty string */
  privkey: string;
};

export interface PersistedUpstreamMcpServer {
  upstream_id: string;
  display_name: string;
  url: string;
  domain: string;
  auth_header_name: string;
  /** AES-256-GCM encrypted envelope (`enc:v1:...`) or empty string */
  auth_header: string;
  secret_env?: string;
  allowed_tools: string[];
  blocked_tools: string[];
  discovered_tools: UpstreamMcpTool[];
  last_synced_at?: number;
  enabled: boolean;
}

export interface PersistedPendingOAuthRequest {
  request_id: string;
  client_id: string;
  client_name: string;
  client_domain: string;
  redirect_uri: string;
  scope: string;
  resource: string;
  code_challenge: string;
  code_challenge_method: "S256";
  state?: string;
  cimd: CimdMetadata;
  consent_token: string;
  is_dcr?: boolean;
  created_at: number;
  expires_at: number;
}

export interface PersistedIssuedAuthCode {
  code: string;
  client_id: string;
  redirect_uri: string;
  resource: string;
  code_challenge: string;
  code_challenge_method: "S256";
  principal_id: string;
  agent_id: string;
  role_id: string;
  mandate_intent: string;
  approved_scope: CapabilityScope;
  cimd: CimdMetadata;
  created_at: number;
  expires_at: number;
  used: boolean;
}

export interface PersistedIssuedBearerToken {
  token_hash: string;
  passport_id: string;
  agent_id: string;
  client_id: string;
  role_id: string;
  principal_id: string;
  resource: string;
  scope_str: string;
  issued_at: number;
  expires_at: number;
}

export interface PersistedIssuedRefreshToken {
  token_hash: string;
  client_id: string;
  agent_id: string;
  role_id: string;
  principal_id: string;
  resource: string;
  mandate_intent: string;
  approved_scope: CapabilityScope;
  cimd: CimdMetadata;
  issued_at: number;
  expires_at: number;
  used: boolean;
}

export interface PersistedPassportTaintRecord {
  source: string;
  excerpt: string;
  recorded_at: number;
}

export interface PersistedPendingPassport {
  agent_id: string;
  task: string;
  scope: CapabilityScope;
  ttl_seconds: number;
  reasoning: string;
}

export interface PersistedState {
  schema_version: 1;
  workspace_id: string;
  updated_at: number;
  root: {
    principal: string;
    pubkey: string;
    /** AES-256-GCM encrypted envelope */
    privkey: string;
  };
  vault: {
    /** AES-256-GCM encrypted envelope */
    github_token: string;
    github_default_repo: string;
    pagos_balance_cents: number;
    pagos_spent_cents: number;
    mock_mode: boolean;
  };
  /** Values are AES-256-GCM encrypted envelopes */
  serviceTokens: [string, string][];
  roles: [string, AgentRole][];
  humans: [string, HumanPrincipal][];
  agents: [string, PersistedAgent][];
  connectedCimdClients: [string, ConnectedCimdClient][];
  upstreamMcpServers: [string, PersistedUpstreamMcpServer][];
  oauth: {
    registeredClients: [string, CimdMetadata][];
    pendingRequests?: [string, PersistedPendingOAuthRequest][];
    authCodes?: [string, PersistedIssuedAuthCode][];
    refreshTokens: [string, PersistedIssuedRefreshToken][];
    accessTokens?: [string, PersistedIssuedBearerToken][];
  };
  passports: [string, AgentPassport][];
  statusReasons: [string, string][];
  passportUsage: [string, PassportUsage][];
  passportTaints?: [string, PersistedPassportTaintRecord[]][];
  seenNonces: [string, number][];
  denialStrikes?: [string, number[]][];
  actionJournal: ActionJournalEntry[];
  pendingApprovals: [string, ExecutionRequest][];
  pendingPassports?: [string, PersistedPendingPassport][];
  approvalVotes: [string, string[]][];
  traces: TraceEvent[];
  /** Values are AES-256-GCM encrypted envelopes */
  requestTexts?: [string, string][];
}

export interface PersistenceAdapter {
  load(): PersistedState | null;
  save(state: PersistedState): void;
  clear(): void;
  info(): PersistenceInfo;
  close?(): void;
  /** True when backed by a shared remote database across serverless instances. */
  readonly hasRemote?: boolean;
  /** Loads the latest persisted snapshot from the shared remote database. */
  loadRemote?(): Promise<{ state: PersistedState; updatedAt: number } | null>;
  /** Awaits completion of all pending remote writes before ending a request. */
  flushRemote?(): Promise<void>;
}

// Minimal structural types for Node's built-in `node:sqlite` (`DatabaseSync`)
interface SqliteStatementLike {
  get(...params: unknown[]): Record<string, unknown> | undefined;
  run(...params: unknown[]): unknown;
}

interface SqliteDatabaseLike {
  exec(sql: string): void;
  prepare(sql: string): SqliteStatementLike;
  close(): void;
}

interface NodeSqliteModuleLike {
  DatabaseSync: new (location: string) => SqliteDatabaseLike;
}

function loadNodeSqlite(): NodeSqliteModuleLike | null {
  try {
    const getBuiltin = (
      process as unknown as { getBuiltinModule?: (id: string) => unknown }
    ).getBuiltinModule;
    if (typeof getBuiltin === "function") {
      const mod = getBuiltin("node:sqlite") as Partial<NodeSqliteModuleLike> | undefined;
      if (mod && typeof mod.DatabaseSync === "function") {
        return mod as NodeSqliteModuleLike;
      }
    }
    const req = createRequire(path.join(process.cwd(), "package.json"));
    const specifier = `node:${"sqlite"}`;
    const mod = req(specifier) as Partial<NodeSqliteModuleLike>;
    if (mod && typeof mod.DatabaseSync === "function") {
      return mod as NodeSqliteModuleLike;
    }
    return null;
  } catch {
    return null;
  }
}

function sanitizeDatabaseUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.host || "localhost";
    const db = parsed.pathname || "/";
    return `${parsed.protocol}//${host}${db}`;
  } catch {
    return "postgres://<configured>";
  }
}

function defaultWorkspaceId(): string {
  return process.env.PASSPORT_WORKSPACE_ID?.trim() || "default";
}

function isEvalOrTestRuntime(): boolean {
  if (process.env.NODE_ENV === "test") return true;
  const entry = process.argv[1] ?? "";
  return entry.includes("/evals/") || entry.includes("\\evals\\");
}

// ============================================================================
// 1. MemoryPersistence (isolated, zero disk writes)
// ============================================================================

export class MemoryPersistence implements PersistenceAdapter {
  private snapshot: PersistedState | null = null;

  load(): PersistedState | null {
    if (!this.snapshot) return null;
    return JSON.parse(JSON.stringify(this.snapshot)) as PersistedState;
  }

  save(state: PersistedState): void {
    this.snapshot = JSON.parse(JSON.stringify(state)) as PersistedState;
  }

  clear(): void {
    this.snapshot = null;
  }

  info(): PersistenceInfo {
    return {
      mode: "memory",
      location: "in-memory",
      encrypted: true,
    };
  }
}

// ============================================================================
// 2. SqlitePersistence (zero-config built-in `node:sqlite`, WAL mode)
// ============================================================================

export class SqlitePersistence implements PersistenceAdapter {
  private readonly db: SqliteDatabaseLike;
  private readonly dbPath: string;
  private readonly dataDir: string;
  private readonly workspaceId: string;
  private readonly selectStmt: SqliteStatementLike;
  private readonly upsertStmt: SqliteStatementLike;
  private readonly deleteStmt: SqliteStatementLike;
  private closed = false;

  constructor(options?: { dataDir?: string; workspaceId?: string }) {
    const sqlite = loadNodeSqlite();
    if (!sqlite) {
      throw new Error("Node built-in `node:sqlite` (DatabaseSync) is unavailable");
    }

    this.dataDir = resolveDataDir(options?.dataDir);
    this.workspaceId = options?.workspaceId ?? defaultWorkspaceId();
    fs.mkdirSync(this.dataDir, { recursive: true, mode: 0o700 });

    this.dbPath = path.join(this.dataDir, "agent_passport.sqlite");
    this.db = new sqlite.DatabaseSync(this.dbPath);

    try {
      this.db.exec("PRAGMA journal_mode = WAL;");
      this.db.exec("PRAGMA synchronous = NORMAL;");
      this.db.exec("PRAGMA busy_timeout = 5000;");
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS kv_state (
          workspace_id TEXT PRIMARY KEY,
          payload TEXT NOT NULL,
          updated_at INTEGER NOT NULL
        );
      `);
    } catch (err) {
      try {
        this.db.close();
      } catch {
        // ignore close error
      }
      throw err;
    }

    try {
      fs.chmodSync(this.dbPath, 0o600);
    } catch {
      // Best-effort permission hardening
    }

    this.selectStmt = this.db.prepare(
      "SELECT payload FROM kv_state WHERE workspace_id = ?"
    );
    this.upsertStmt = this.db.prepare(
      "INSERT OR REPLACE INTO kv_state (workspace_id, payload, updated_at) VALUES (?, ?, ?)"
    );
    this.deleteStmt = this.db.prepare(
      "DELETE FROM kv_state WHERE workspace_id = ?"
    );
  }

  load(): PersistedState | null {
    if (this.closed) return null;
    const row = this.selectStmt.get(this.workspaceId);
    if (!row || typeof row.payload !== "string" || !row.payload) {
      return null;
    }
    const raw = isEncryptedEnvelope(row.payload)
      ? decryptSecret(row.payload, `sqlite:${this.workspaceId}`, {
          dataDir: this.dataDir,
        })
      : row.payload;
    return JSON.parse(raw) as PersistedState;
  }

  save(state: PersistedState): void {
    if (this.closed) return;
    const serialized = JSON.stringify(state);
    this.upsertStmt.run(
      this.workspaceId,
      serialized,
      state.updated_at || Date.now()
    );
  }

  clear(): void {
    if (this.closed) return;
    this.deleteStmt.run(this.workspaceId);
  }

  info(): PersistenceInfo {
    return {
      mode: "sqlite",
      location: this.dbPath,
      encrypted: true,
    };
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    try {
      this.db.close();
    } catch {
      // ignore close errors
    }
  }
}

// ============================================================================
// 3. FilePersistence (atomic-rename AES-256-GCM encrypted file fallback)
// ============================================================================

export class FilePersistence implements PersistenceAdapter {
  private readonly dataDir: string;
  private readonly filePath: string;
  private readonly workspaceId: string;

  constructor(options?: { dataDir?: string; workspaceId?: string }) {
    this.dataDir = resolveDataDir(options?.dataDir);
    this.workspaceId = options?.workspaceId ?? defaultWorkspaceId();
    fs.mkdirSync(this.dataDir, { recursive: true, mode: 0o700 });
    this.filePath = path.join(this.dataDir, "state.json.enc");
  }

  load(): PersistedState | null {
    if (!fs.existsSync(this.filePath)) return null;
    const raw = fs.readFileSync(this.filePath, "utf8").trim();
    if (!raw) return null;
    const decrypted = decryptSecret(raw, `file-state:${this.workspaceId}`, {
      dataDir: this.dataDir,
    });
    return JSON.parse(decrypted) as PersistedState;
  }

  save(state: PersistedState): void {
    fs.mkdirSync(this.dataDir, { recursive: true, mode: 0o700 });
    const json = JSON.stringify(state);
    const envelope = encryptSecret(json, `file-state:${this.workspaceId}`, {
      dataDir: this.dataDir,
    });
    const tmpPath = `${this.filePath}.${process.pid}.${crypto.randomBytes(6).toString("hex")}.tmp`;
    fs.writeFileSync(tmpPath, `${envelope}\n`, {
      encoding: "utf8",
      mode: 0o600,
    });
    fs.renameSync(tmpPath, this.filePath);
    try {
      fs.chmodSync(this.filePath, 0o600);
    } catch {
      // Best-effort permission hardening
    }
  }

  clear(): void {
    if (fs.existsSync(this.filePath)) {
      fs.unlinkSync(this.filePath);
    }
  }

  info(): PersistenceInfo {
    return {
      mode: "file",
      location: this.filePath,
      encrypted: true,
    };
  }
}

// ============================================================================
// 4. PostgresSyncMirror (Neon Serverless HTTP + optional fallback `pg` driver)
// ============================================================================

interface PgPoolLike {
  query(text: string, values?: unknown[]): Promise<{ rows?: Record<string, unknown>[] }>;
  end(): Promise<void>;
}

interface PgModuleLike {
  Pool?: new (config: { connectionString: string }) => PgPoolLike;
  default?: {
    Pool?: new (config: { connectionString: string }) => PgPoolLike;
  };
}

interface NeonSqlLike {
  query(text: string, params?: unknown[]): Promise<Record<string, unknown>[]>;
}

interface NeonModuleLike {
  neon?: (connectionString: string) => NeonSqlLike;
}

interface RemoteSqlClient {
  queryRows(text: string, values?: unknown[]): Promise<Record<string, unknown>[]>;
  end(): Promise<void>;
}

function isNeonConnectionUrl(rawUrl: string): boolean {
  try {
    const host = new URL(rawUrl).hostname.toLowerCase();
    return host.endsWith(".neon.tech") || host.includes("neon");
  } catch {
    return false;
  }
}

export class PostgresSyncMirror {
  private readonly connectionString: string;
  private readonly workspaceId: string;
  private clientPromise: Promise<RemoteSqlClient | null> | null = null;
  private active = false;
  private disabled = false;
  private pendingState: PersistedState | null = null;
  private pendingClear = false;
  private flushing = false;
  private lastFlushPromise: Promise<void> = Promise.resolve();

  constructor(connectionString: string, workspaceId = defaultWorkspaceId()) {
    this.connectionString = connectionString;
    this.workspaceId = workspaceId;
  }

  isActive(): boolean {
    return this.active && !this.disabled;
  }

  sanitizedLocation(): string {
    return sanitizeDatabaseUrl(this.connectionString);
  }

  private async connectClient(): Promise<RemoteSqlClient | null> {
    const tryNeon = async (): Promise<RemoteSqlClient | null> => {
      try {
        const mod = (await import("@neondatabase/serverless")) as NeonModuleLike;
        if (typeof mod.neon !== "function") return null;
        const sql = mod.neon(this.connectionString);
        return {
          queryRows: async (text, values) => {
            const rows = await sql.query(text, values ?? []);
            return Array.isArray(rows) ? rows : [];
          },
          end: async () => {},
        };
      } catch {
        return null;
      }
    };

    const tryPg = async (): Promise<RemoteSqlClient | null> => {
      try {
        const pgPkg = "pg";
        const mod = (await import(/* webpackIgnore: true */ pgPkg)) as PgModuleLike;
        const PoolCtor = mod.Pool ?? mod.default?.Pool;
        if (!PoolCtor) return null;
        const pool = new PoolCtor({ connectionString: this.connectionString });
        return {
          queryRows: async (text, values) => {
            const res = await pool.query(text, values);
            return Array.isArray(res?.rows) ? res.rows : [];
          },
          end: () => pool.end(),
        };
      } catch {
        return null;
      }
    };

    // Prefer Neon HTTP driver for Neon hosts (zero TCP pooling issues on Vercel);
    // fall back to `pg` for local/self-hosted Postgres.
    const client = isNeonConnectionUrl(this.connectionString)
      ? (await tryNeon()) ?? (await tryPg())
      : (await tryPg()) ?? (await tryNeon());

    if (!client) {
      this.disabled = true;
      this.active = false;
      return null;
    }

    await client.queryRows(`
      CREATE TABLE IF NOT EXISTS kv_state (
        workspace_id TEXT PRIMARY KEY,
        schema_version INTEGER NOT NULL DEFAULT 1,
        payload JSONB NOT NULL,
        updated_at BIGINT NOT NULL
      );
    `);
    this.active = true;
    return client;
  }

  private async ensureClient(): Promise<RemoteSqlClient | null> {
    if (this.disabled) return null;
    if (!this.clientPromise) {
      this.clientPromise = this.connectClient().catch((err) => {
        // Allow retry on next call if it was a transient network error
        this.clientPromise = null;
        this.active = false;
        console.error(
          "[agent-passport] Remote Postgres init error:",
          err instanceof Error ? err.message : String(err)
        );
        return null;
      });
    }
    return this.clientPromise;
  }

  async loadRemote(): Promise<{ state: PersistedState; updatedAt: number } | null> {
    const client = await this.ensureClient();
    if (!client) return null;
    try {
      const rows = await client.queryRows(
        "SELECT payload, updated_at FROM kv_state WHERE workspace_id = $1",
        [this.workspaceId]
      );
      if (!rows.length) return null;
      const row = rows[0];
      const rawPayload = row.payload;
      const parsed =
        typeof rawPayload === "string"
          ? (JSON.parse(rawPayload) as PersistedState)
          : (rawPayload as PersistedState | null);
      if (!parsed || typeof parsed !== "object") return null;
      const updatedAt = Number(row.updated_at ?? parsed.updated_at ?? 0);
      return {
        state: parsed,
        updatedAt: Number.isFinite(updatedAt) ? updatedAt : 0,
      };
    } catch (err) {
      console.error(
        "[agent-passport] Remote Postgres load error:",
        err instanceof Error ? err.message : String(err)
      );
      return null;
    }
  }

  mirrorSave(state: PersistedState): void {
    if (this.disabled) return;
    // Coalesce rapid mutations so only the latest state is written in order
    this.pendingState = JSON.parse(JSON.stringify(state)) as PersistedState;
    this.pendingClear = false;
    this.scheduleFlush();
  }

  mirrorClear(): void {
    if (this.disabled) return;
    this.pendingState = null;
    this.pendingClear = true;
    this.scheduleFlush();
  }

  private scheduleFlush(): void {
    if (this.flushing) return;
    this.flushing = true;
    this.lastFlushPromise = this.drainQueue().finally(() => {
      this.flushing = false;
      if (this.pendingState || this.pendingClear) {
        this.scheduleFlush();
      }
    });
  }

  private async drainQueue(): Promise<void> {
    const client = await this.ensureClient();
    if (!client) {
      this.pendingState = null;
      this.pendingClear = false;
      return;
    }

    while (this.pendingState || this.pendingClear) {
      if (this.pendingClear) {
        this.pendingClear = false;
        try {
          await client.queryRows("DELETE FROM kv_state WHERE workspace_id = $1", [
            this.workspaceId,
          ]);
        } catch (err) {
          console.error(
            "[agent-passport] Remote Postgres delete error:",
            err instanceof Error ? err.message : String(err)
          );
        }
        continue;
      }

      const next = this.pendingState;
      this.pendingState = null;
      if (!next) continue;

      try {
        await client.queryRows(
          `INSERT INTO kv_state (workspace_id, schema_version, payload, updated_at)
           VALUES ($1, $2, $3::jsonb, $4)
           ON CONFLICT (workspace_id) DO UPDATE
             SET schema_version = EXCLUDED.schema_version,
                 payload = EXCLUDED.payload,
                 updated_at = EXCLUDED.updated_at`,
          [
            next.workspace_id || this.workspaceId,
            next.schema_version ?? 1,
            JSON.stringify(next),
            next.updated_at || Date.now(),
          ]
        );
      } catch (err) {
        console.error(
          "[agent-passport] Remote Postgres save error:",
          err instanceof Error ? err.message : String(err)
        );
      }
    }
  }

  async flush(): Promise<void> {
    while (this.flushing || this.pendingState || this.pendingClear) {
      if (!this.flushing && (this.pendingState || this.pendingClear)) {
        this.scheduleFlush();
      }
      await this.lastFlushPromise;
    }
  }

  async close(): Promise<void> {
    await this.flush();
    const client = this.clientPromise ? await this.clientPromise : null;
    this.clientPromise = null;
    this.active = false;
    if (client) {
      try {
        await client.end();
      } catch {
        // ignore close errors
      }
    }
  }
}

// ============================================================================
// Write-through composite wrapper (Local synchronous adapter + Postgres mirror)
// ============================================================================

class MirroredPersistenceAdapter implements PersistenceAdapter {
  private readonly primary: PersistenceAdapter;
  private readonly mirror: PostgresSyncMirror;
  private readonly reportPostgresMode: boolean;
  readonly hasRemote = true;

  constructor(
    primary: PersistenceAdapter,
    mirror: PostgresSyncMirror,
    reportPostgresMode: boolean
  ) {
    this.primary = primary;
    this.mirror = mirror;
    this.reportPostgresMode = reportPostgresMode;
  }

  load(): PersistedState | null {
    return this.primary.load();
  }

  save(state: PersistedState): void {
    this.primary.save(state);
    this.mirror.mirrorSave(state);
  }

  clear(): void {
    this.primary.clear();
    this.mirror.mirrorClear();
  }

  loadRemote(): Promise<{ state: PersistedState; updatedAt: number } | null> {
    return this.mirror.loadRemote();
  }

  flushRemote(): Promise<void> {
    return this.mirror.flush();
  }

  info(): PersistenceInfo {
    const base = this.primary.info();
    if (this.reportPostgresMode || this.mirror.isActive()) {
      return {
        mode: "postgres",
        location: `${this.mirror.sanitizedLocation()} (cache: ${base.location})`,
        encrypted: true,
      };
    }
    return base;
  }

  close(): void {
    this.primary.close?.();
    void this.mirror.close();
  }
}

// ============================================================================
// Factory: Auto-selects the best persistence adapter for the current runtime
// ============================================================================

export function createPersistenceAdapter(options?: {
  mode?: PersistenceMode;
  dataDir?: string;
  workspaceId?: string;
  databaseUrl?: string;
}): PersistenceAdapter {
  const envMode = (
    options?.mode ?? process.env.PASSPORT_PERSISTENCE?.trim().toLowerCase()
  ) as PersistenceMode | "" | undefined;
  const workspaceId = options?.workspaceId ?? defaultWorkspaceId();
  const dataDir = options?.dataDir;

  if (envMode === "memory" || (!envMode && isEvalOrTestRuntime())) {
    return new MemoryPersistence();
  }

  const databaseUrl =
    options?.databaseUrl ??
    process.env.DATABASE_URL?.trim() ??
    process.env.POSTGRES_URL?.trim();

  // In serverless environments (Vercel) or explicit postgres mode with DATABASE_URL,
  // use in-memory cache backed by shared Neon Postgres (never writes to read-only FS).
  if (databaseUrl && (envMode === "postgres" || Boolean(process.env.VERCEL))) {
    const primary = new MemoryPersistence();
    const mirror = new PostgresSyncMirror(databaseUrl, workspaceId);
    return new MirroredPersistenceAdapter(primary, mirror, true);
  }

  let primary: PersistenceAdapter;
  if (envMode === "file") {
    primary = new FilePersistence({ dataDir, workspaceId });
  } else {
    try {
      primary = new SqlitePersistence({ dataDir, workspaceId });
    } catch {
      try {
        primary = new FilePersistence({ dataDir, workspaceId });
      } catch {
        primary = new MemoryPersistence();
      }
    }
  }

  if (databaseUrl) {
    const mirror = new PostgresSyncMirror(databaseUrl, workspaceId);
    return new MirroredPersistenceAdapter(
      primary,
      mirror,
      envMode === "postgres"
    );
  }

  return primary;
}
