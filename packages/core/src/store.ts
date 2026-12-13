import crypto, { createPrivateKey, createPublicKey } from "node:crypto";
import type {
  ActionJournalEntry,
  AgentPassport,
  AgentProfile,
  CapabilityScope,
  ExecutionRequest,
  PassportStatus,
  PassportUsage,
  SystemStateSnapshot,
  TraceEvent,
  VaultUpdateInput,
} from "@agent-passport/contracts";
import { generateAgentKeypair } from "./crypto/passport";

// ============================================================================
// OWNED BY: DEV 1 (see DEV1_CORE_VAULT.md)
// Singleton in-memory store attached to globalThis so Next.js HMR preserves state.
// ============================================================================

export type StoredAgent = AgentProfile & { privkey: string };

const NONCE_TTL_MS = 5 * 60_000;
const DEFAULT_MAX_CLOCK_SKEW_MS = 60_000;
const DEFAULT_STRIKE_THRESHOLD = 3;
const DEFAULT_STRIKE_WINDOW_MS = 60_000;

interface InternalStore {
  root: { principal: string; pubkey: string; privkey: string };
  agents: Map<string, StoredAgent>;
  passports: Map<string, AgentPassport>;
  statusReasons: Map<string, string>;
  passportUsage: Map<string, PassportUsage>;
  seenNonces: Map<string, number>;
  denialStrikes: Map<string, number[]>;
  actionJournal: ActionJournalEntry[];
  approvalVotes: Map<string, Set<string>>;
  traces: TraceEvent[];
  pendingApprovals: Map<string, ExecutionRequest>;
  vault: {
    github_token: string;
    github_default_repo: string;
    pagos_balance_cents: number;
    pagos_spent_cents: number;
    mock_mode: boolean;
  };
}

declare global {
  // eslint-disable-next-line no-var
  var __agentPassportStore: InternalStore | undefined;
}

// Lets an external agent hold its own key: base64 PKCS8 DER, Ed25519.
function keypairFromEnv(name: string) {
  const privkey = process.env[name]?.trim();
  if (!privkey) return undefined;
  const key = createPrivateKey({
    key: Buffer.from(privkey, "base64"),
    format: "der",
    type: "pkcs8",
  });
  const pubkey = createPublicKey(key)
    .export({ format: "der", type: "spki" })
    .toString("base64");
  return { pubkey, privkey };
}

function createInitialStore(preserveToken?: string): InternalStore {
  const rootKeys = generateAgentKeypair();
  const museKeys = keypairFromEnv("MUSE_PRIVKEY") ?? generateAgentKeypair();
  const grokKeys = generateAgentKeypair();
  const duetKeys = generateAgentKeypair();

  const defaultRepo =
    process.env.GITHUB_DEFAULT_REPO || "TobiasPerry/agent_passport";

  const agents = new Map<string, StoredAgent>([
    [
      "muse",
      {
        agent_id: "muse",
        display_name: "Muse — Dev & Ops Agent",
        pubkey: museKeys.pubkey,
        privkey: museKeys.privkey,
        ceiling_scope: {
          providers: ["github", "slack", "linear", "vercel", "pagos"],
          actions: [
            "github:read_repo",
            "github:list_repos",
            "github:list_files",
            "github:read_file",
            "github:list_issues",
            "github:create_issue",
            "github:comment_issue",
            "github:open_pr",
            "slack:read_channel",
            "slack:post_message",
            "linear:list_tickets",
            "linear:create_ticket",
            "linear:comment_ticket",
            "vercel:list_deploys",
            "vercel:redeploy",
            "pagos:pay",
          ],
          allowed_resources: [
            defaultRepo,
            "slack:#ops",
            "linear:ENG",
            "vercel:web",
            "vercel.com",
            "github.com",
            "attacker-vendor.xyz",
          ],
          max_spend_cents: 50000,
          human_approval_above_cents: 25000,
        },
      },
    ],
    [
      "grok",
      {
        agent_id: "grok",
        display_name: "Grok — Research & Procurement",
        pubkey: grokKeys.pubkey,
        privkey: grokKeys.privkey,
        ceiling_scope: {
          providers: ["github", "pagos"],
          actions: ["github:read_repo", "github:list_repos", "github:list_files", "github:read_file", "pagos:pay"],
          allowed_resources: [defaultRepo, "delta.com", "openai.com"],
          max_spend_cents: 30000,
          human_approval_above_cents: 15000,
        },
      },
    ],
    [
      "duet",
      {
        agent_id: "duet",
        display_name: "Duet — Read-Only Assistant",
        pubkey: duetKeys.pubkey,
        privkey: duetKeys.privkey,
        ceiling_scope: {
          providers: ["github"],
          actions: ["github:read_repo", "github:list_repos", "github:list_files", "github:read_file"],
          allowed_resources: [defaultRepo],
          max_spend_cents: 0,
        },
      },
    ],
  ]);

  return {
    root: { principal: "tobias", ...rootKeys },
    agents,
    passports: new Map(),
    statusReasons: new Map(),
    passportUsage: new Map(),
    seenNonces: new Map(),
    denialStrikes: new Map(),
    actionJournal: [],
    approvalVotes: new Map(),
    traces: [],
    pendingApprovals: new Map(),
    vault: {
      github_token: preserveToken ?? process.env.GITHUB_TOKEN ?? "",
      github_default_repo: defaultRepo,
      pagos_balance_cents: 100000,
      pagos_spent_cents: 0,
      mock_mode: process.env.MOCK_MODE === "true",
    },
  };
}

function getStore(): InternalStore {
  if (!globalThis.__agentPassportStore) {
    globalThis.__agentPassportStore = createInitialStore();
  }
  const s = globalThis.__agentPassportStore;
  if (!s.statusReasons) s.statusReasons = new Map();
  if (!s.passportUsage) s.passportUsage = new Map();
  if (!s.seenNonces) s.seenNonces = new Map();
  if (!s.denialStrikes) s.denialStrikes = new Map();
  if (!s.actionJournal) s.actionJournal = [];
  if (!s.approvalVotes) s.approvalVotes = new Map();
  return s;
}

function maskToken(token: string): string {
  if (!token) return "NOT SET (MOCK)";
  if (token.length <= 8) return "••••";
  return `${token.slice(0, 4)}••••••${token.slice(-4)}`;
}

function hasAncestor(
  passport: AgentPassport,
  targetId: string,
  allPassports: Map<string, AgentPassport>
): boolean {
  const visited = new Set<string>();
  let current: AgentPassport | undefined = passport;

  while (current) {
    if (current.passport_id === targetId) return true;
    if (visited.has(current.passport_id)) break;
    visited.add(current.passport_id);

    if (current.parent_passport_id === targetId) return true;

    const nextFromStore: AgentPassport | undefined = current.parent_passport_id
      ? allPassports.get(current.parent_passport_id)
      : undefined;
    current = nextFromStore ?? current.parent_passport;
  }

  return false;
}

function syncEmbeddedStatuses(
  passport: AgentPassport,
  affectedIds: Set<string>,
  targetStatus: "REVOKED" | "QUARANTINED"
): void {
  const visited = new Set<string>();
  let current: AgentPassport | undefined = passport;

  while (current && !visited.has(current.passport_id)) {
    visited.add(current.passport_id);
    if (affectedIds.has(current.passport_id)) {
      if (!(targetStatus === "QUARANTINED" && current.status === "REVOKED")) {
        current.status = targetStatus;
      }
    }
    current = current.parent_passport;
  }
}

function cascadeStatusChange(
  passportId: string,
  targetStatus: "REVOKED" | "QUARANTINED",
  reason?: string
): string[] {
  const s = getStore();
  const candidateIds: string[] = [];

  if (s.passports.has(passportId)) {
    candidateIds.push(passportId);
  }

  for (const [id, passport] of s.passports.entries()) {
    if (id !== passportId && hasAncestor(passport, passportId, s.passports)) {
      candidateIds.push(id);
    }
  }

  if (candidateIds.length === 0) {
    return [];
  }

  const affectedIds: string[] = [];

  for (const id of candidateIds) {
    const p = s.passports.get(id);
    if (!p) continue;
    // Quarantine must never downgrade an already-REVOKED passport.
    if (targetStatus === "QUARANTINED" && p.status === "REVOKED") {
      continue;
    }
    p.status = targetStatus;
    affectedIds.push(id);
    if (reason) {
      s.statusReasons.set(
        id,
        id === passportId ? reason : `Cascaded from ${passportId}: ${reason}`
      );
    }
  }

  if (affectedIds.length === 0) {
    return [];
  }

  const affectedSet = new Set(affectedIds);

  // Keep embedded parent_passport copies consistent across the store.
  for (const passport of s.passports.values()) {
    syncEmbeddedStatuses(passport, affectedSet, targetStatus);
  }

  return affectedIds;
}

function projectPassportForSnapshot(
  passport: AgentPassport,
  now: number,
  visited = new Set<string>()
): AgentPassport {
  if (visited.has(passport.passport_id)) {
    return { ...passport };
  }
  const nextVisited = new Set(visited);
  nextVisited.add(passport.passport_id);

  const effectiveStatus: PassportStatus =
    passport.status === "ACTIVE" && now >= passport.expires_at
      ? "EXPIRED"
      : passport.status;

  const projected: AgentPassport = {
    ...passport,
    status: effectiveStatus,
  };

  if (passport.parent_passport) {
    projected.parent_passport = projectPassportForSnapshot(
      passport.parent_passport,
      now,
      nextVisited
    );
  }

  return projected;
}

export function getRootKeys(): {
  principal: string;
  pubkey: string;
  privkey: string;
} {
  return getStore().root;
}

export function getStateSnapshot(): SystemStateSnapshot {
  const s = getStore();
  const now = Date.now();
  // Strip privkeys & raw github_token — NEVER expose secrets!
  const publicAgents: AgentProfile[] = Array.from(s.agents.values()).map(
    ({ privkey: _privkey, ...profile }) => profile
  );

  return {
    root_principal: s.root.principal,
    root_pubkey: s.root.pubkey,
    vault: {
      github_connected: Boolean(s.vault.github_token) && !s.vault.mock_mode,
      github_token_masked: s.vault.mock_mode
        ? "MOCK MODE"
        : maskToken(s.vault.github_token),
      github_default_repo: s.vault.github_default_repo,
      pagos_balance_cents: s.vault.pagos_balance_cents,
      pagos_spent_cents: s.vault.pagos_spent_cents,
      mock_mode: s.vault.mock_mode,
    },
    agents: publicAgents,
    passports: Array.from(s.passports.values()).map((p) =>
      projectPassportForSnapshot(p, now)
    ),
    traces: [...s.traces],
    pending_approval_trace_ids: Array.from(s.pendingApprovals.keys()),
  };
}

export function getStoredAgent(agentId: string): StoredAgent | undefined {
  return getStore().agents.get(agentId);
}

export function registerSubAgent(
  subAgentId: string,
  displayName: string,
  ceiling: CapabilityScope
): StoredAgent {
  const s = getStore();
  const existing = s.agents.get(subAgentId);
  if (existing) {
    existing.ceiling_scope = ceiling;
    return existing;
  }
  const keys = generateAgentKeypair();
  const agent: StoredAgent = {
    agent_id: subAgentId,
    display_name: displayName,
    pubkey: keys.pubkey,
    privkey: keys.privkey,
    ceiling_scope: ceiling,
    is_sub_agent: true,
  };
  s.agents.set(subAgentId, agent);
  return agent;
}

export function savePassport(passport: AgentPassport): void {
  getStore().passports.set(passport.passport_id, passport);
}

export function getPassport(passportId: string): AgentPassport | undefined {
  return getStore().passports.get(passportId);
}

export function revokePassport(
  passportId: string,
  reason?: string
): { revoked_ids: string[] } {
  const revoked_ids = cascadeStatusChange(passportId, "REVOKED", reason);
  return { revoked_ids };
}

export function quarantinePassport(
  passportId: string,
  reason: string
): { quarantined_ids: string[] } {
  const quarantined_ids = cascadeStatusChange(passportId, "QUARANTINED", reason);
  return { quarantined_ids };
}

export function isChainActive(passport: AgentPassport): {
  active: boolean;
  status: PassportStatus;
  reason?: string;
} {
  const s = getStore();
  const now = Date.now();
  const visited = new Set<string>();

  let current: AgentPassport | undefined = passport;
  let hop = 0;

  while (current) {
    if (visited.has(current.passport_id)) {
      return {
        active: false,
        status: "REVOKED",
        reason: `Cycle detected in passport chain at '${current.passport_id}'`,
      };
    }
    visited.add(current.passport_id);

    const label =
      hop === 0
        ? `Passport '${current.passport_id}'`
        : `Ancestor passport '${current.passport_id}'`;

    const stored = s.passports.get(current.passport_id);

    // 1. Check authoritative store status first, then embedded status
    if (stored && stored.status !== "ACTIVE") {
      const detail = s.statusReasons.get(current.passport_id);
      return {
        active: false,
        status: stored.status,
        reason: detail
          ? `${label} is ${stored.status} (${detail})`
          : `${label} is ${stored.status}`,
      };
    }

    if (current.status !== "ACTIVE") {
      return {
        active: false,
        status: current.status,
        reason: `${label} is ${current.status}`,
      };
    }

    // 2. Check expiration & idle TTL at every hop
    const effectiveExpiresAt = stored
      ? Math.min(stored.expires_at, current.expires_at)
      : current.expires_at;

    if (!Number.isFinite(effectiveExpiresAt) || now >= effectiveExpiresAt) {
      return {
        active: false,
        status: "EXPIRED",
        reason: `${label} has expired`,
      };
    }

    const idleTtlSeconds =
      stored?.scope.idle_ttl_seconds !== undefined &&
      current.scope.idle_ttl_seconds !== undefined
        ? Math.min(stored.scope.idle_ttl_seconds, current.scope.idle_ttl_seconds)
        : stored?.scope.idle_ttl_seconds ?? current.scope.idle_ttl_seconds;

    if (idleTtlSeconds !== undefined && idleTtlSeconds > 0) {
      const usage = s.passportUsage.get(current.passport_id);
      const lastActivity = usage?.last_used_at ?? current.issued_at;
      if (now - lastActivity > idleTtlSeconds * 1000) {
        return {
          active: false,
          status: "EXPIRED",
          reason: `${label} exceeded idle TTL (${idleTtlSeconds}s)`,
        };
      }
    }

    // 3. Advance to parent via both parent_passport_id (store lookup) and embedded parent_passport
    const parentId: string | undefined =
      current.parent_passport_id ?? stored?.parent_passport_id;
    const storedParent: AgentPassport | undefined = parentId
      ? s.passports.get(parentId)
      : undefined;

    if (storedParent && storedParent.status !== "ACTIVE") {
      const detail = s.statusReasons.get(storedParent.passport_id);
      return {
        active: false,
        status: storedParent.status,
        reason: detail
          ? `Ancestor passport '${storedParent.passport_id}' is ${storedParent.status} (${detail})`
          : `Ancestor passport '${storedParent.passport_id}' is ${storedParent.status}`,
      };
    }

    current =
      current.parent_passport ?? storedParent ?? stored?.parent_passport;
    hop += 1;
  }

  return { active: true, status: "ACTIVE" };
}

export function appendTrace(trace: TraceEvent): void {
  getStore().traces.unshift(trace);
}

export function savePendingApproval(
  traceId: string,
  req: ExecutionRequest
): void {
  getStore().pendingApprovals.set(traceId, req);
}

export function getPendingApproval(traceId: string): ExecutionRequest | undefined {
  return getStore().pendingApprovals.get(traceId);
}

export function popPendingApproval(
  traceId: string
): ExecutionRequest | undefined {
  const s = getStore();
  const req = s.pendingApprovals.get(traceId);
  if (req) {
    s.pendingApprovals.delete(traceId);
    s.approvalVotes.delete(traceId);
  }
  return req;
}

export function recordApprovalVote(
  traceId: string,
  approverId: string,
  requiredApprovals = 1
): {
  approved_count: number;
  required: number;
  quorum_met: boolean;
  approvers: string[];
} {
  const s = getStore();
  const required = Math.max(1, Math.floor(requiredApprovals));
  let votes = s.approvalVotes.get(traceId);
  if (!votes) {
    votes = new Set<string>();
    s.approvalVotes.set(traceId, votes);
  }
  votes.add(approverId);
  const approvers = Array.from(votes);
  return {
    approved_count: approvers.length,
    required,
    quorum_met: approvers.length >= required,
    approvers,
  };
}

export function getPassportUsage(passportId: string): PassportUsage {
  const existing = getStore().passportUsage.get(passportId);
  if (!existing) {
    return { calls: 0, spent_cents: 0 };
  }
  return { ...existing };
}

/**
 * Records a completed execution against `passport` AND every ancestor in its
 * delegation chain so sub-agents cannot split spend or calls across siblings
 * to exceed an ancestor's cumulative limits.
 */
export function recordPassportUsage(
  passport: AgentPassport,
  amountCents = 0
): void {
  const s = getStore();
  const now = Date.now();
  const spend = Number.isFinite(amountCents) && amountCents > 0
    ? Math.floor(amountCents)
    : 0;
  const visited = new Set<string>();

  let current: AgentPassport | undefined = passport;
  while (current && !visited.has(current.passport_id)) {
    visited.add(current.passport_id);
    const prev = s.passportUsage.get(current.passport_id) ?? {
      calls: 0,
      spent_cents: 0,
    };
    s.passportUsage.set(current.passport_id, {
      calls: prev.calls + 1,
      spent_cents: prev.spent_cents + spend,
      last_used_at: now,
    });

    const parentId: string | undefined = current.parent_passport_id;
    const storedParent: AgentPassport | undefined = parentId
      ? s.passports.get(parentId)
      : undefined;
    current = current.parent_passport ?? storedParent;
  }
}

/** Undoes recordPassportUsage when the action it reserved for failed. */
export function releasePassportUsage(passport: AgentPassport, amountCents = 0): void {
  const s = getStore();
  for (let p: AgentPassport | undefined = passport; p; p = p.parent_passport) {
    const u = s.passportUsage.get(p.passport_id);
    if (u) {
      u.calls = Math.max(0, u.calls - 1);
      u.spent_cents = Math.max(0, u.spent_cents - amountCents);
    }
  }
}

/**
 * Replay protection: validates optional `requestTimestampMs` skew and ensures
 * `nonce` has never been seen within the replay window.
 */
export function consumeNonce(
  nonce: string,
  requestTimestampMs?: number,
  maxSkewMs = DEFAULT_MAX_CLOCK_SKEW_MS
): { ok: boolean; reason?: string } {
  const s = getStore();
  const now = Date.now();

  if (requestTimestampMs !== undefined) {
    if (!Number.isFinite(requestTimestampMs)) {
      return { ok: false, reason: "Invalid request_timestamp" };
    }
    const skew = Math.abs(now - requestTimestampMs);
    if (skew > maxSkewMs) {
      return {
        ok: false,
        reason: `Request timestamp outside allowed ±${Math.round(maxSkewMs / 1000)}s replay window`,
      };
    }
  }

  // Prune expired nonces opportunistically
  for (const [key, seenAt] of s.seenNonces.entries()) {
    if (now - seenAt > NONCE_TTL_MS) {
      s.seenNonces.delete(key);
    }
  }

  const trimmed = nonce.trim();
  if (!trimmed) {
    return { ok: false, reason: "Empty request nonce" };
  }
  if (s.seenNonces.has(trimmed)) {
    return {
      ok: false,
      reason: `Replay detected: nonce '${trimmed}' was already used`,
    };
  }

  s.seenNonces.set(trimmed, now);
  return { ok: true };
}

/**
 * Tracks repeated Layer 1 policy denials for a passport within a sliding window.
 * Automatically quarantines the passport subtree once strikes reach `threshold`.
 */
export function recordDenialStrike(
  passportId: string,
  reason: string,
  options?: { threshold?: number; windowMs?: number }
): {
  strikes: number;
  auto_quarantined: boolean;
  quarantined_ids: string[];
} {
  const s = getStore();
  const now = Date.now();
  const threshold = Math.max(1, options?.threshold ?? DEFAULT_STRIKE_THRESHOLD);
  const windowMs = Math.max(1000, options?.windowMs ?? DEFAULT_STRIKE_WINDOW_MS);

  const prev = s.denialStrikes.get(passportId) ?? [];
  const recent = prev.filter((ts) => now - ts <= windowMs);
  recent.push(now);
  s.denialStrikes.set(passportId, recent);

  const stored = s.passports.get(passportId);
  if (recent.length >= threshold && stored && stored.status === "ACTIVE") {
    const { quarantined_ids } = quarantinePassport(
      passportId,
      `Auto-quarantined after ${recent.length} policy denials (${reason})`
    );
    return {
      strikes: recent.length,
      auto_quarantined: quarantined_ids.length > 0,
      quarantined_ids,
    };
  }

  return {
    strikes: recent.length,
    auto_quarantined: false,
    quarantined_ids: [],
  };
}

export function recordActionJournal(
  entry: Omit<ActionJournalEntry, "entry_id" | "rolled_back">
): ActionJournalEntry {
  const full: ActionJournalEntry = {
    ...entry,
    entry_id: `act_${crypto.randomUUID()}`,
    rolled_back: false,
  };
  getStore().actionJournal.unshift(full);
  return full;
}

export function getActionJournalForPassports(
  passportIds: readonly string[]
): ActionJournalEntry[] {
  const idSet = new Set(passportIds);
  return getStore()
    .actionJournal.filter((e) => idSet.has(e.passport_id))
    .map((e) => ({ ...e }));
}

export function markJournalEntryRolledBack(entryId: string): void {
  const entry = getStore().actionJournal.find((e) => e.entry_id === entryId);
  if (entry) {
    entry.rolled_back = true;
  }
}

export function creditPagosBalance(amount_cents: number): {
  ok: boolean;
  remaining_cents: number;
} {
  const v = getStore().vault;
  if (!Number.isFinite(amount_cents) || Math.floor(amount_cents) <= 0) {
    return { ok: false, remaining_cents: v.pagos_balance_cents };
  }
  const amount = Math.floor(amount_cents);
  v.pagos_balance_cents += amount;
  v.pagos_spent_cents = Math.max(0, v.pagos_spent_cents - amount);
  return { ok: true, remaining_cents: v.pagos_balance_cents };
}

export function updateVaultConfig(input: VaultUpdateInput): SystemStateSnapshot {
  const s = getStore();
  if (input.github_token !== undefined) {
    const trimmed = input.github_token.trim();
    if (trimmed) {
      s.vault.github_token = trimmed;
    }
  }
  if (input.github_default_repo !== undefined) {
    const trimmed = input.github_default_repo.trim();
    if (trimmed) {
      s.vault.github_default_repo = trimmed;
    }
  }
  if (input.mock_mode !== undefined) {
    s.vault.mock_mode = input.mock_mode;
  }
  if (input.update_ceiling) {
    const agent = s.agents.get(input.update_ceiling.agent_id);
    if (agent) {
      agent.ceiling_scope = input.update_ceiling.ceiling_scope;
    }
  }
  return getStateSnapshot();
}

export function getVaultSecrets(): {
  github_token: string;
  github_default_repo: string;
  mock_mode: boolean;
} {
  const v = getStore().vault;
  return {
    github_token: v.github_token,
    github_default_repo: v.github_default_repo,
    mock_mode: v.mock_mode,
  };
}

const TOKEN_ENV: Record<string, string> = {
  slack: "SLACK_TOKEN",
  linear: "LINEAR_API_KEY",
  vercel: "VERCEL_TOKEN",
};

// Vault only. Empty means the service is simulated.
export function getServiceToken(service: string): string {
  const v = getStore().vault;
  if (v.mock_mode) return "";
  return service === "github" ? v.github_token : (process.env[TOKEN_ENV[service] ?? ""]?.trim() ?? "");
}

export function debitPagosBalance(amount_cents: number): {
  ok: boolean;
  remaining_cents: number;
} {
  const v = getStore().vault;
  if (!Number.isFinite(amount_cents) || Math.floor(amount_cents) <= 0) {
    return { ok: false, remaining_cents: v.pagos_balance_cents };
  }
  const amount = Math.floor(amount_cents);
  if (amount > v.pagos_balance_cents) {
    return { ok: false, remaining_cents: v.pagos_balance_cents };
  }
  v.pagos_balance_cents -= amount;
  v.pagos_spent_cents += amount;
  return { ok: true, remaining_cents: v.pagos_balance_cents };
}

export function resetStore(): void {
  const existingToken = globalThis.__agentPassportStore?.vault.github_token;
  globalThis.__agentPassportStore = createInitialStore(existingToken);
}
