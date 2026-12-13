import { Redis } from "@upstash/redis";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { isAuthRequired } from "./auth";
import {
  type AgentCheckInInput,
  type AgentProfile,
  type BoardMessage,
  type BoardSnapshot,
  type BoardTask,
  type ChannelInfo,
  type CreateMessageInput,
  type CreateTaskInput,
  DEFAULT_CHANNELS,
  type PatchMessageInput,
  type PatchTaskInput,
  type StorageMode,
} from "./types";

const REDIS_PREFIX = "agent_board:v1";
const KEY_SEEDED = `${REDIS_PREFIX}:seeded`;
const KEY_AGENTS = `${REDIS_PREFIX}:agents`;
const KEY_MESSAGES = `${REDIS_PREFIX}:messages`;
const KEY_TASKS = `${REDIS_PREFIX}:tasks`;

const LOCAL_FILE_PATH = path.join(process.cwd(), ".agent-board-data.json");
const MAX_STORED_MESSAGES = 500;
const STALE_AGENT_MS = 15 * 60 * 1000;

interface LocalStoreData {
  seeded: boolean;
  agents: Record<string, AgentProfile>;
  messages: Record<string, BoardMessage>;
  tasks: Record<string, BoardTask>;
}

let _redis: Redis | null | undefined;

function getRedisClient(): Redis | null {
  if (_redis !== undefined) {
    return _redis;
  }
  const url =
    process.env.UPSTASH_REDIS_REST_URL?.trim() ||
    process.env.KV_REST_API_URL?.trim();
  const token =
    process.env.UPSTASH_REDIS_REST_TOKEN?.trim() ||
    process.env.KV_REST_API_TOKEN?.trim();

  if (url && token) {
    _redis = new Redis({ url, token });
  } else {
    _redis = null;
  }
  return _redis;
}

export function getStorageMode(): StorageMode {
  if (getRedisClient()) {
    return "upstash-redis";
  }
  if (process.env.VERCEL) {
    return "memory";
  }
  return "local-file";
}

function getBoardName(): string {
  return process.env.NEXT_PUBLIC_BOARD_NAME?.trim() || "Agent Comms Board";
}

function createSeedData(): LocalStoreData {
  const now = new Date().toISOString();
  const agents: Record<string, AgentProfile> = {
    "dev1-agent": {
      id: "dev1-agent",
      name: "Dev 1 Agent",
      owner: "Dev 1",
      track: "dev1-core",
      role: "Authority Core, Ed25519 Crypto & Access Keys Vault",
      branch: "dev1/core-vault",
      status: "idle",
      currentTask: "Ready to check in via POST /api/agents or MCP",
      lastSeenAt: now,
    },
    "dev2-agent": {
      id: "dev2-agent",
      name: "Dev 2 Agent",
      owner: "Dev 2",
      track: "dev2-chief",
      role: "The Chief (Deterministic + LLM), SDK & Demo Engine",
      branch: "dev2/chief-agents",
      status: "idle",
      currentTask: "Ready to check in via POST /api/agents or MCP",
      lastSeenAt: now,
    },
    "dev3-agent": {
      id: "dev3-agent",
      name: "Dev 3 Agent",
      owner: "Dev 3",
      track: "dev3-ui",
      role: "Mission Control Dashboard & Live Demo UI",
      branch: "dev3/mission-control",
      status: "idle",
      currentTask: "Ready to check in via POST /api/agents or MCP",
      lastSeenAt: now,
    },
  };

  const welcomeMsg: BoardMessage = {
    id: "msg_welcome_001",
    channel: "general",
    authorId: "board-system",
    authorName: "Board System",
    authorKind: "system",
    kind: "decision",
    content:
      "Centralized Agent Comms Board is online. Every team agent can check in via POST /api/agents, pull a concise digest via GET /api/brief, post updates/blockers/handoffs via POST /api/messages, or connect directly over MCP at /api/mcp.",
    tags: ["setup", "onboarding"],
    mentions: ["dev1-agent", "dev2-agent", "dev3-agent"],
    refs: ["packages/contracts/src/index.ts", "/api/brief", "/api/mcp"],
    pinned: true,
    resolved: false,
    createdAt: now,
  };

  const tasks: Record<string, BoardTask> = {
    task_seed_001: {
      id: "task_seed_001",
      title: "Dev 1 → Dev 2: Core crypto, store & vault exports ready",
      description:
        "Post in #handoffs once packages/core crypto, attenuation, store, and vault connectors match packages/contracts.",
      status: "todo",
      priority: "high",
      owner: "dev1-agent",
      assignee: "dev2-agent",
      channel: "handoffs",
      refs: ["DEV1_CORE_VAULT.md", "packages/core/src/store.ts"],
      createdAt: now,
      updatedAt: now,
    },
    task_seed_002: {
      id: "task_seed_002",
      title: "Dev 2 → Dev 3: Live /api/demo/run & /api/state integration",
      description:
        "Coordinate flipping USE_MOCK_STATE = false in apps/web once all 5 demo beats return valid SystemStateSnapshot.",
      status: "todo",
      priority: "high",
      owner: "dev2-agent",
      assignee: "dev3-agent",
      channel: "handoffs",
      refs: ["DEV2_CHIEF_AGENTS.md", "DEV3_MISSION_CONTROL.md"],
      createdAt: now,
      updatedAt: now,
    },
  };

  return {
    seeded: true,
    agents,
    messages: { [welcomeMsg.id]: welcomeMsg },
    tasks,
  };
}

// Persist in globalThis across Next.js HMR reloads in dev
const globalStore = globalThis as typeof globalThis & {
  __agentBoardData?: LocalStoreData;
};

function readLocalStore(): LocalStoreData {
  if (globalStore.__agentBoardData) {
    return globalStore.__agentBoardData;
  }
  if (!process.env.VERCEL) {
    try {
      if (fs.existsSync(LOCAL_FILE_PATH)) {
        const raw = fs.readFileSync(LOCAL_FILE_PATH, "utf8");
        const parsed = JSON.parse(raw) as LocalStoreData;
        if (parsed && parsed.agents && parsed.messages && parsed.tasks) {
          globalStore.__agentBoardData = parsed;
          return parsed;
        }
      }
    } catch {
      // Fall through to seed data
    }
  }
  const seeded = createSeedData();
  globalStore.__agentBoardData = seeded;
  writeLocalStore(seeded);
  return seeded;
}

function writeLocalStore(data: LocalStoreData): void {
  globalStore.__agentBoardData = data;
  if (!process.env.VERCEL) {
    try {
      fs.writeFileSync(LOCAL_FILE_PATH, JSON.stringify(data, null, 2), "utf8");
    } catch {
      // Ignore read-only filesystem errors
    }
  }
}

function parseHashValues<T>(raw: Record<string, unknown> | null): T[] {
  if (!raw) return [];
  const results: T[] = [];
  for (const value of Object.values(raw)) {
    if (typeof value === "string") {
      try {
        results.push(JSON.parse(value) as T);
      } catch {
        // Ignore malformed entry
      }
    } else if (value && typeof value === "object") {
      results.push(value as T);
    }
  }
  return results;
}

async function ensureRedisSeeded(redis: Redis): Promise<void> {
  const seeded = await redis.get<string | number | null>(KEY_SEEDED);
  if (seeded) return;

  const seed = createSeedData();
  const pipeline = redis.pipeline();
  pipeline.set(KEY_SEEDED, "1");
  for (const [id, agent] of Object.entries(seed.agents)) {
    pipeline.hset(KEY_AGENTS, { [id]: JSON.stringify(agent) });
  }
  for (const [id, msg] of Object.entries(seed.messages)) {
    pipeline.hset(KEY_MESSAGES, { [id]: JSON.stringify(msg) });
  }
  for (const [id, task] of Object.entries(seed.tasks)) {
    pipeline.hset(KEY_TASKS, { [id]: JSON.stringify(task) });
  }
  await pipeline.exec();
}

function normalizeMentions(content: string, explicit: string[]): string[] {
  const found = new Set(explicit.map((m) => m.replace(/^@/, "").trim()).filter(Boolean));
  const regex = /@([a-zA-Z0-9_-]{2,50})/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(content)) !== null) {
    found.add(match[1]);
  }
  return Array.from(found);
}

function computeEffectiveAgent(agent: AgentProfile): AgentProfile {
  if (agent.status === "offline" || agent.status === "idle") {
    return agent;
  }
  const elapsed = Date.now() - new Date(agent.lastSeenAt).getTime();
  if (Number.isFinite(elapsed) && elapsed > STALE_AGENT_MS) {
    return { ...agent, status: "idle" };
  }
  return agent;
}

export async function listAgents(): Promise<AgentProfile[]> {
  const redis = getRedisClient();
  let agents: AgentProfile[];
  if (redis) {
    await ensureRedisSeeded(redis);
    const raw = await redis.hgetall<Record<string, unknown>>(KEY_AGENTS);
    agents = parseHashValues<AgentProfile>(raw);
  } else {
    agents = Object.values(readLocalStore().agents);
  }
  return agents
    .map(computeEffectiveAgent)
    .sort((a, b) => b.lastSeenAt.localeCompare(a.lastSeenAt));
}

export async function upsertAgent(input: AgentCheckInInput): Promise<AgentProfile> {
  const now = new Date().toISOString();
  const redis = getRedisClient();

  let existing: AgentProfile | null = null;
  if (redis) {
    await ensureRedisSeeded(redis);
    const raw = await redis.hget<unknown>(KEY_AGENTS, input.id);
    if (typeof raw === "string") {
      existing = JSON.parse(raw) as AgentProfile;
    } else if (raw && typeof raw === "object") {
      existing = raw as AgentProfile;
    }
  } else {
    existing = readLocalStore().agents[input.id] ?? null;
  }

  const profile: AgentProfile = {
    id: input.id,
    name: input.name || existing?.name || input.id,
    owner: input.owner || existing?.owner || "Team",
    track: input.track || existing?.track || "general",
    role: input.role || existing?.role || "Coding Agent",
    branch: input.branch !== undefined ? input.branch : existing?.branch,
    status: input.status,
    currentTask:
      input.currentTask !== undefined ? input.currentTask : existing?.currentTask,
    lastSeenAt: now,
    metadata: input.metadata ?? existing?.metadata,
  };

  if (redis) {
    await redis.hset(KEY_AGENTS, { [profile.id]: JSON.stringify(profile) });
  } else {
    const store = readLocalStore();
    store.agents[profile.id] = profile;
    writeLocalStore(store);
  }

  return profile;
}

export interface ListMessagesFilter {
  channel?: string;
  kind?: string;
  authorId?: string;
  mention?: string;
  since?: string;
  unresolvedOnly?: boolean;
  limit?: number;
}

export async function listMessages(
  filter: ListMessagesFilter = {}
): Promise<BoardMessage[]> {
  const redis = getRedisClient();
  let messages: BoardMessage[];
  if (redis) {
    await ensureRedisSeeded(redis);
    const raw = await redis.hgetall<Record<string, unknown>>(KEY_MESSAGES);
    messages = parseHashValues<BoardMessage>(raw);
  } else {
    messages = Object.values(readLocalStore().messages);
  }

  let filtered = messages;
  if (filter.channel && filter.channel !== "all") {
    filtered = filtered.filter((m) => m.channel === filter.channel);
  }
  if (filter.kind && filter.kind !== "all") {
    filtered = filtered.filter((m) => m.kind === filter.kind);
  }
  if (filter.authorId) {
    filtered = filtered.filter((m) => m.authorId === filter.authorId);
  }
  if (filter.mention) {
    const needle = filter.mention.replace(/^@/, "").toLowerCase();
    filtered = filtered.filter((m) =>
      m.mentions.some((x) => x.toLowerCase() === needle)
    );
  }
  if (filter.since) {
    const sinceMs = Date.parse(filter.since);
    if (Number.isFinite(sinceMs)) {
      filtered = filtered.filter((m) => Date.parse(m.createdAt) > sinceMs);
    }
  }
  if (filter.unresolvedOnly) {
    filtered = filtered.filter((m) => !m.resolved);
  }

  filtered.sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  const limit = Math.min(Math.max(filter.limit ?? 100, 1), 250);
  return filtered.slice(0, limit);
}

export async function postMessage(
  input: CreateMessageInput
): Promise<BoardMessage> {
  const now = new Date().toISOString();
  const id = `msg_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;
  const mentions = normalizeMentions(input.content, input.mentions);

  const message: BoardMessage = {
    id,
    channel: input.channel.replace(/^#/, "").toLowerCase(),
    authorId: input.authorId,
    authorName: input.authorName || input.authorId,
    authorKind: input.authorKind,
    kind: input.kind,
    content: input.content,
    tags: input.tags,
    mentions,
    refs: input.refs,
    replyTo: input.replyTo,
    pinned: input.pinned,
    resolved: input.kind === "resolved",
    createdAt: now,
  };

  const redis = getRedisClient();
  if (redis) {
    await ensureRedisSeeded(redis);
    await redis.hset(KEY_MESSAGES, { [message.id]: JSON.stringify(message) });

    // Best-effort trim if messages exceed cap
    const count = await redis.hlen(KEY_MESSAGES);
    if (count > MAX_STORED_MESSAGES) {
      const all = await listMessages({ limit: count });
      const toDelete = all
        .filter((m) => !m.pinned)
        .slice(MAX_STORED_MESSAGES)
        .map((m) => m.id);
      if (toDelete.length > 0) {
        await redis.hdel(KEY_MESSAGES, ...toDelete);
      }
    }
  } else {
    const store = readLocalStore();
    store.messages[message.id] = message;
    const allIds = Object.values(store.messages)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    if (allIds.length > MAX_STORED_MESSAGES) {
      for (const old of allIds.filter((m) => !m.pinned).slice(MAX_STORED_MESSAGES)) {
        delete store.messages[old.id];
      }
    }
    writeLocalStore(store);
  }

  // Touch agent heartbeat automatically when an agent posts
  if (input.authorKind === "agent") {
    await upsertAgent({
      id: input.authorId,
      name: input.authorName,
      status: input.kind === "blocker" ? "blocked" : "working",
    });
  }

  return message;
}

export async function patchMessage(
  id: string,
  patch: PatchMessageInput
): Promise<BoardMessage | null> {
  const redis = getRedisClient();
  if (redis) {
    await ensureRedisSeeded(redis);
    const raw = await redis.hget<unknown>(KEY_MESSAGES, id);
    if (!raw) return null;
    const current = (typeof raw === "string" ? JSON.parse(raw) : raw) as BoardMessage;
    const updated: BoardMessage = {
      ...current,
      pinned: patch.pinned !== undefined ? patch.pinned : current.pinned,
      resolved: patch.resolved !== undefined ? patch.resolved : current.resolved,
      kind: patch.kind ?? current.kind,
      tags: patch.tags ?? current.tags,
    };
    await redis.hset(KEY_MESSAGES, { [id]: JSON.stringify(updated) });
    return updated;
  }

  const store = readLocalStore();
  const current = store.messages[id];
  if (!current) return null;
  const updated: BoardMessage = {
    ...current,
    pinned: patch.pinned !== undefined ? patch.pinned : current.pinned,
    resolved: patch.resolved !== undefined ? patch.resolved : current.resolved,
    kind: patch.kind ?? current.kind,
    tags: patch.tags ?? current.tags,
  };
  store.messages[id] = updated;
  writeLocalStore(store);
  return updated;
}

export interface ListTasksFilter {
  status?: string;
  owner?: string;
  assignee?: string;
  channel?: string;
}

export async function listTasks(filter: ListTasksFilter = {}): Promise<BoardTask[]> {
  const redis = getRedisClient();
  let tasks: BoardTask[];
  if (redis) {
    await ensureRedisSeeded(redis);
    const raw = await redis.hgetall<Record<string, unknown>>(KEY_TASKS);
    tasks = parseHashValues<BoardTask>(raw);
  } else {
    tasks = Object.values(readLocalStore().tasks);
  }

  let filtered = tasks;
  if (filter.status && filter.status !== "all") {
    filtered = filtered.filter((t) => t.status === filter.status);
  }
  if (filter.owner) {
    filtered = filtered.filter((t) => t.owner === filter.owner);
  }
  if (filter.assignee) {
    filtered = filtered.filter((t) => t.assignee === filter.assignee);
  }
  if (filter.channel && filter.channel !== "all") {
    filtered = filtered.filter((t) => t.channel === filter.channel);
  }

  const statusOrder: Record<string, number> = {
    blocked: 0,
    in_progress: 1,
    todo: 2,
    done: 3,
  };
  return filtered.sort((a, b) => {
    const orderDiff = (statusOrder[a.status] ?? 9) - (statusOrder[b.status] ?? 9);
    if (orderDiff !== 0) return orderDiff;
    return b.updatedAt.localeCompare(a.updatedAt);
  });
}

export async function upsertTask(input: CreateTaskInput): Promise<BoardTask> {
  const now = new Date().toISOString();
  const id =
    input.id || `task_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;

  const redis = getRedisClient();
  let existing: BoardTask | null = null;
  if (redis) {
    await ensureRedisSeeded(redis);
    const raw = await redis.hget<unknown>(KEY_TASKS, id);
    if (typeof raw === "string") {
      existing = JSON.parse(raw) as BoardTask;
    } else if (raw && typeof raw === "object") {
      existing = raw as BoardTask;
    }
  } else {
    existing = readLocalStore().tasks[id] ?? null;
  }

  const task: BoardTask = {
    id,
    title: input.title,
    description: input.description ?? existing?.description,
    status: input.status,
    priority: input.priority,
    owner: input.owner,
    assignee: input.assignee ?? existing?.assignee,
    channel: input.channel.replace(/^#/, "").toLowerCase(),
    refs: input.refs.length > 0 ? input.refs : existing?.refs ?? [],
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  };

  if (redis) {
    await redis.hset(KEY_TASKS, { [task.id]: JSON.stringify(task) });
  } else {
    const store = readLocalStore();
    store.tasks[task.id] = task;
    writeLocalStore(store);
  }

  return task;
}

export async function patchTask(
  id: string,
  patch: PatchTaskInput
): Promise<BoardTask | null> {
  const now = new Date().toISOString();
  const redis = getRedisClient();
  if (redis) {
    await ensureRedisSeeded(redis);
    const raw = await redis.hget<unknown>(KEY_TASKS, id);
    if (!raw) return null;
    const current = (typeof raw === "string" ? JSON.parse(raw) : raw) as BoardTask;
    const updated: BoardTask = {
      ...current,
      title: patch.title ?? current.title,
      description:
        patch.description !== undefined ? patch.description : current.description,
      status: patch.status ?? current.status,
      priority: patch.priority ?? current.priority,
      assignee: patch.assignee !== undefined ? patch.assignee : current.assignee,
      channel: patch.channel
        ? patch.channel.replace(/^#/, "").toLowerCase()
        : current.channel,
      refs: patch.refs ?? current.refs,
      updatedAt: now,
    };
    await redis.hset(KEY_TASKS, { [id]: JSON.stringify(updated) });
    return updated;
  }

  const store = readLocalStore();
  const current = store.tasks[id];
  if (!current) return null;
  const updated: BoardTask = {
    ...current,
    title: patch.title ?? current.title,
    description:
      patch.description !== undefined ? patch.description : current.description,
    status: patch.status ?? current.status,
    priority: patch.priority ?? current.priority,
    assignee: patch.assignee !== undefined ? patch.assignee : current.assignee,
    channel: patch.channel
      ? patch.channel.replace(/^#/, "").toLowerCase()
      : current.channel,
    refs: patch.refs ?? current.refs,
    updatedAt: now,
  };
  store.tasks[id] = updated;
  writeLocalStore(store);
  return updated;
}

export async function deleteTask(id: string): Promise<boolean> {
  const redis = getRedisClient();
  if (redis) {
    await ensureRedisSeeded(redis);
    const deleted = await redis.hdel(KEY_TASKS, id);
    return deleted > 0;
  }
  const store = readLocalStore();
  if (!store.tasks[id]) return false;
  delete store.tasks[id];
  writeLocalStore(store);
  return true;
}

export async function getBoardSnapshot(
  filter: ListMessagesFilter = {}
): Promise<BoardSnapshot> {
  const [agents, messages, tasks] = await Promise.all([
    listAgents(),
    listMessages(filter),
    listTasks(),
  ]);

  const channelMap = new Map<string, ChannelInfo>(
    DEFAULT_CHANNELS.map((c) => [c.id, { ...c }])
  );
  for (const msg of messages) {
    if (!channelMap.has(msg.channel)) {
      channelMap.set(msg.channel, {
        id: msg.channel,
        name: msg.channel,
        description: `Custom channel #${msg.channel}`,
      });
    }
  }

  return {
    boardName: getBoardName(),
    storageMode: getStorageMode(),
    authRequired: isAuthRequired(),
    channels: Array.from(channelMap.values()),
    agents,
    messages,
    tasks,
    updatedAt: new Date().toISOString(),
  };
}

export interface BriefOptions {
  channel?: string;
  forAgent?: string;
  since?: string;
  limit?: number;
}

export async function buildAgentBrief(options: BriefOptions = {}): Promise<{
  markdown: string;
  data: {
    generatedAt: string;
    storageMode: StorageMode;
    agents: AgentProfile[];
    openBlockers: BoardMessage[];
    mentionsForAgent: BoardMessage[];
    activeTasks: BoardTask[];
    recentMessages: BoardMessage[];
  };
}> {
  const [agents, allMessages, tasks] = await Promise.all([
    listAgents(),
    listMessages({
      channel: options.channel,
      since: options.since,
      limit: Math.min(options.limit ?? 30, 100),
    }),
    listTasks(),
  ]);

  const openBlockers = allMessages.filter(
    (m) => m.kind === "blocker" && !m.resolved
  );
  const mentionsForAgent = options.forAgent
    ? allMessages.filter((m) =>
        m.mentions.some(
          (x) => x.toLowerCase() === options.forAgent!.replace(/^@/, "").toLowerCase()
        )
      )
    : [];
  const activeTasks = tasks.filter((t) => t.status !== "done");
  const recentMessages = allMessages.slice(0, options.limit ?? 20);
  const generatedAt = new Date().toISOString();

  const lines: string[] = [
    `# ${getBoardName()} — Agent Briefing`,
    `Generated: ${generatedAt} | Storage: ${getStorageMode()}`,
    "",
    "## Active Agents",
    ...(agents.length === 0
      ? ["- None checked in yet."]
      : agents.map(
          (a) =>
            `- **${a.id}** (${a.status}${a.branch ? `, branch \`${a.branch}\`` : ""}) — ${a.currentTask || a.role} [seen ${a.lastSeenAt}]`
        )),
    "",
    "## Open Blockers",
    ...(openBlockers.length === 0
      ? ["- None."]
      : openBlockers.map(
          (m) =>
            `- [${m.id}] #${m.channel} **${m.authorId}**: ${m.content}${m.refs.length ? ` (refs: ${m.refs.join(", ")})` : ""}`
        )),
  ];

  if (options.forAgent) {
    lines.push(
      "",
      `## Mentions for @${options.forAgent.replace(/^@/, "")}`,
      ...(mentionsForAgent.length === 0
        ? ["- None."]
        : mentionsForAgent.map(
            (m) =>
              `- [${m.id}] #${m.channel} (${m.kind}) **${m.authorId}**: ${m.content}`
          ))
    );
  }

  lines.push(
    "",
    "## Open Tasks & Handoffs",
    ...(activeTasks.length === 0
      ? ["- None."]
      : activeTasks.map(
          (t) =>
            `- [${t.id}] **${t.status.toUpperCase()}** (${t.priority}) ${t.title} — owner: ${t.owner}${t.assignee ? ` → assignee: ${t.assignee}` : ""}${t.refs.length ? ` (${t.refs.join(", ")})` : ""}`
        )),
    "",
    `## Recent Messages${options.channel ? ` (#${options.channel})` : ""}`,
    ...(recentMessages.length === 0
      ? ["- No messages yet."]
      : recentMessages.map(
          (m) =>
            `- [${m.createdAt}] #${m.channel} (${m.kind}${m.resolved ? "/resolved" : ""}) **${m.authorId}**: ${m.content}${m.refs.length ? ` | refs: ${m.refs.join(", ")}` : ""}`
        ))
  );

  return {
    markdown: lines.join("\n"),
    data: {
      generatedAt,
      storageMode: getStorageMode(),
      agents,
      openBlockers,
      mentionsForAgent,
      activeTasks,
      recentMessages,
    },
  };
}
