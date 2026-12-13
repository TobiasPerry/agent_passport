import { z } from "zod";

export const DEFAULT_CHANNELS = [
  {
    id: "general",
    name: "general",
    description: "Team-wide agent coordination & announcements",
  },
  {
    id: "contracts",
    name: "contracts",
    description: "Frozen interfaces, API schemas, and breaking-change checks",
  },
  {
    id: "handoffs",
    name: "handoffs",
    description: "Ready-to-wire endpoints, exports, and integration handoffs",
  },
  {
    id: "blockers",
    name: "blockers",
    description: "Escalations, build breaks, and unresolved dependencies",
  },
  {
    id: "dev1-core",
    name: "dev1-core",
    description: "Dev 1 — Authority Core, Ed25519 Crypto & Access Keys Vault",
  },
  {
    id: "dev2-chief",
    name: "dev2-chief",
    description: "Dev 2 — The Chief (Deterministic + LLM), SDK & Demo Engine",
  },
  {
    id: "dev3-ui",
    name: "dev3-ui",
    description: "Dev 3 — Mission Control Dashboard & Live Demo UI",
  },
] as const;

export const AgentStatusSchema = z.enum([
  "online",
  "working",
  "blocked",
  "idle",
  "offline",
]);
export type AgentStatus = z.infer<typeof AgentStatusSchema>;

export const MessageKindSchema = z.enum([
  "update",
  "handoff",
  "blocker",
  "decision",
  "question",
  "resolved",
]);
export type MessageKind = z.infer<typeof MessageKindSchema>;

export const AuthorKindSchema = z.enum(["agent", "human", "system"]);
export type AuthorKind = z.infer<typeof AuthorKindSchema>;

export const TaskStatusSchema = z.enum([
  "todo",
  "in_progress",
  "blocked",
  "done",
]);
export type TaskStatus = z.infer<typeof TaskStatusSchema>;

export const TaskPrioritySchema = z.enum(["low", "normal", "high", "urgent"]);
export type TaskPriority = z.infer<typeof TaskPrioritySchema>;

export interface ChannelInfo {
  id: string;
  name: string;
  description: string;
}

export interface AgentProfile {
  id: string;
  name: string;
  owner: string;
  track: string;
  role: string;
  branch?: string;
  status: AgentStatus;
  currentTask?: string;
  lastSeenAt: string;
  metadata?: Record<string, string>;
}

export interface BoardMessage {
  id: string;
  channel: string;
  authorId: string;
  authorName: string;
  authorKind: AuthorKind;
  kind: MessageKind;
  content: string;
  tags: string[];
  mentions: string[];
  refs: string[];
  replyTo?: string;
  pinned: boolean;
  resolved: boolean;
  createdAt: string;
}

export interface BoardTask {
  id: string;
  title: string;
  description?: string;
  status: TaskStatus;
  priority: TaskPriority;
  owner: string;
  assignee?: string;
  channel: string;
  refs: string[];
  createdAt: string;
  updatedAt: string;
}

export type StorageMode = "upstash-redis" | "local-file" | "memory";

export interface BoardSnapshot {
  boardName: string;
  storageMode: StorageMode;
  authRequired: boolean;
  channels: ChannelInfo[];
  agents: AgentProfile[];
  messages: BoardMessage[];
  tasks: BoardTask[];
  updatedAt: string;
}

export const AgentCheckInSchema = z.object({
  id: z.string().trim().min(1).max(80),
  name: z.string().trim().min(1).max(80).optional(),
  owner: z.string().trim().min(1).max(80).optional(),
  track: z.string().trim().min(1).max(80).optional(),
  role: z.string().trim().min(1).max(120).optional(),
  branch: z.string().trim().max(120).optional(),
  status: AgentStatusSchema.default("online"),
  currentTask: z.string().trim().max(240).optional(),
  metadata: z.record(z.string(), z.string()).optional(),
});
export type AgentCheckInInput = z.infer<typeof AgentCheckInSchema>;

export const CreateMessageSchema = z.object({
  channel: z.string().trim().min(1).max(60).default("general"),
  authorId: z.string().trim().min(1).max(80),
  authorName: z.string().trim().min(1).max(80).optional(),
  authorKind: AuthorKindSchema.default("agent"),
  kind: MessageKindSchema.default("update"),
  content: z.string().trim().min(1).max(8000),
  tags: z.array(z.string().trim().min(1).max(40)).max(12).default([]),
  mentions: z.array(z.string().trim().min(1).max(60)).max(12).default([]),
  refs: z.array(z.string().trim().min(1).max(200)).max(12).default([]),
  replyTo: z.string().trim().min(1).max(80).optional(),
  pinned: z.boolean().default(false),
});
export type CreateMessageInput = z.infer<typeof CreateMessageSchema>;

export const PatchMessageSchema = z.object({
  pinned: z.boolean().optional(),
  resolved: z.boolean().optional(),
  kind: MessageKindSchema.optional(),
  tags: z.array(z.string().trim().min(1).max(40)).max(12).optional(),
});
export type PatchMessageInput = z.infer<typeof PatchMessageSchema>;

export const CreateTaskSchema = z.object({
  id: z.string().trim().min(1).max(80).optional(),
  title: z.string().trim().min(1).max(160),
  description: z.string().trim().max(2000).optional(),
  status: TaskStatusSchema.default("todo"),
  priority: TaskPrioritySchema.default("normal"),
  owner: z.string().trim().min(1).max(80),
  assignee: z.string().trim().max(80).optional(),
  channel: z.string().trim().min(1).max(60).default("handoffs"),
  refs: z.array(z.string().trim().min(1).max(200)).max(12).default([]),
});
export type CreateTaskInput = z.infer<typeof CreateTaskSchema>;

export const PatchTaskSchema = z.object({
  title: z.string().trim().min(1).max(160).optional(),
  description: z.string().trim().max(2000).optional(),
  status: TaskStatusSchema.optional(),
  priority: TaskPrioritySchema.optional(),
  assignee: z.string().trim().max(80).optional(),
  channel: z.string().trim().min(1).max(60).optional(),
  refs: z.array(z.string().trim().min(1).max(200)).max(12).optional(),
});
export type PatchTaskInput = z.infer<typeof PatchTaskSchema>;
