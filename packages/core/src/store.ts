import type {
  AgentPassport,
  AgentProfile,
  CapabilityScope,
  ExecutionRequest,
  PassportStatus,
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

interface InternalStore {
  root: { principal: string; pubkey: string; privkey: string };
  agents: Map<string, StoredAgent>;
  passports: Map<string, AgentPassport>;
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

function createInitialStore(preserveToken?: string): InternalStore {
  const rootKeys = generateAgentKeypair();
  const museKeys = generateAgentKeypair();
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
          providers: ["github", "pagos"],
          actions: [
            "github:read_repo",
            "github:list_repos",
            "github:create_issue",
            "pagos:pay",
          ],
          allowed_resources: [defaultRepo, "vercel.com", "github.com", "attacker-vendor.xyz"],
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
          actions: ["github:read_repo", "github:list_repos", "pagos:pay"],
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
          actions: ["github:read_repo", "github:list_repos"],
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
  return globalThis.__agentPassportStore;
}

function maskToken(token: string): string {
  if (!token) return "NOT SET (MOCK)";
  if (token.length <= 8) return "••••";
  return `${token.slice(0, 4)}••••••${token.slice(-4)}`;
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
    passports: Array.from(s.passports.values()),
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
  _reason?: string
): { revoked_ids: string[] } {
  // TODO(dev1): Implement full cascading subtree revocation (mark target + all descendants REVOKED).
  const s = getStore();
  const target = s.passports.get(passportId);
  if (!target) return { revoked_ids: [] };
  target.status = "REVOKED";
  return { revoked_ids: [passportId] };
}

export function quarantinePassport(
  passportId: string,
  _reason: string
): { quarantined_ids: string[] } {
  // TODO(dev1): Implement full cascading subtree quarantine (mark target + all descendants QUARANTINED).
  const s = getStore();
  const target = s.passports.get(passportId);
  if (!target) return { quarantined_ids: [] };
  target.status = "QUARANTINED";
  return { quarantined_ids: [passportId] };
}

export function isChainActive(passport: AgentPassport): {
  active: boolean;
  status: PassportStatus;
  reason?: string;
} {
  // TODO(dev1): Walk entire parent_passport chain and check store status + expiration at every hop.
  const stored = getStore().passports.get(passport.passport_id);
  const status = stored?.status ?? passport.status;
  if (status !== "ACTIVE") {
    return { active: false, status, reason: `Passport is ${status}` };
  }
  if (Date.now() > passport.expires_at) {
    return { active: false, status: "EXPIRED", reason: "Passport expired" };
  }
  return { active: true, status: "ACTIVE" };
}

export function appendTrace(trace: TraceEvent): void {
  getStore().traces.unshift(trace);
}

export function savePendingApproval(traceId: string, req: ExecutionRequest): void {
  getStore().pendingApprovals.set(traceId, req);
}

export function popPendingApproval(traceId: string): ExecutionRequest | undefined {
  const s = getStore();
  const req = s.pendingApprovals.get(traceId);
  if (req) s.pendingApprovals.delete(traceId);
  return req;
}

export function updateVaultConfig(input: VaultUpdateInput): SystemStateSnapshot {
  const s = getStore();
  if (input.github_token !== undefined) s.vault.github_token = input.github_token;
  if (input.github_default_repo !== undefined)
    s.vault.github_default_repo = input.github_default_repo;
  if (input.mock_mode !== undefined) s.vault.mock_mode = input.mock_mode;
  if (input.update_ceiling) {
    const agent = s.agents.get(input.update_ceiling.agent_id);
    if (agent) agent.ceiling_scope = input.update_ceiling.ceiling_scope;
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

export function debitPagosBalance(amount_cents: number): {
  ok: boolean;
  remaining_cents: number;
} {
  const v = getStore().vault;
  if (amount_cents > v.pagos_balance_cents) {
    return { ok: false, remaining_cents: v.pagos_balance_cents };
  }
  v.pagos_balance_cents -= amount_cents;
  v.pagos_spent_cents += amount_cents;
  return { ok: true, remaining_cents: v.pagos_balance_cents };
}

export function resetStore(): void {
  const existingToken = globalThis.__agentPassportStore?.vault.github_token;
  globalThis.__agentPassportStore = createInitialStore(existingToken);
}
