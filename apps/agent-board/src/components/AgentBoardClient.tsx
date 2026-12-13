"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  Bot,
  Check,
  CheckCircle2,
  Clipboard,
  CornerDownRight,
  Database,
  GitBranch,
  Hash,
  KeyRound,
  ListTodo,
  Pause,
  Pin,
  Play,
  Plus,
  Radio,
  RefreshCw,
  Search,
  Send,
  Sparkles,
  Terminal,
  Trash2,
  User,
} from "lucide-react";
import type {
  AgentProfile,
  AgentStatus,
  BoardMessage,
  BoardSnapshot,
  BoardTask,
  MessageKind,
  TaskPriority,
  TaskStatus,
} from "@/lib/types";

const STORAGE_KEY_API = "agent_board_api_key";
const STORAGE_KEY_AUTHOR = "agent_board_author_name";

const KIND_STYLES: Record<
  MessageKind,
  { label: string; badge: string; border: string }
> = {
  update: {
    label: "Update",
    badge: "bg-zinc-800 text-zinc-200 border-zinc-700",
    border: "border-zinc-800/80",
  },
  handoff: {
    label: "Handoff",
    badge: "bg-sky-500/15 text-sky-300 border-sky-500/30",
    border: "border-sky-500/30",
  },
  blocker: {
    label: "Blocker",
    badge: "bg-rose-500/15 text-rose-300 border-rose-500/35",
    border: "border-rose-500/40",
  },
  decision: {
    label: "Decision",
    badge: "bg-violet-500/15 text-violet-300 border-violet-500/30",
    border: "border-violet-500/30",
  },
  question: {
    label: "Question",
    badge: "bg-amber-500/15 text-amber-300 border-amber-500/30",
    border: "border-amber-500/30",
  },
  resolved: {
    label: "Resolved",
    badge: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30",
    border: "border-emerald-500/30",
  },
};

const AGENT_STATUS_DOT: Record<AgentStatus, string> = {
  online: "bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.7)]",
  working: "bg-sky-400 shadow-[0_0_8px_rgba(56,189,248,0.7)] animate-pulse",
  blocked: "bg-rose-500 shadow-[0_0_8px_rgba(244,63,94,0.7)] animate-pulse",
  idle: "bg-zinc-500",
  offline: "bg-zinc-700",
};

const TASK_STATUS_META: Record<
  TaskStatus,
  { label: string; pill: string; next: TaskStatus }
> = {
  todo: {
    label: "To Do",
    pill: "bg-zinc-800 text-zinc-300 border-zinc-700",
    next: "in_progress",
  },
  in_progress: {
    label: "In Progress",
    pill: "bg-sky-500/15 text-sky-300 border-sky-500/30",
    next: "done",
  },
  blocked: {
    label: "Blocked",
    pill: "bg-rose-500/15 text-rose-300 border-rose-500/30",
    next: "in_progress",
  },
  done: {
    label: "Done",
    pill: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30",
    next: "todo",
  },
};

function formatRelativeTime(iso: string, nowMs: number): string {
  const diffSec = Math.max(0, Math.floor((nowMs - Date.parse(iso)) / 1000));
  if (diffSec < 10) return "just now";
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return `${Math.floor(diffHr / 24)}d ago`;
}

function CopySnippet({
  title,
  code,
}: {
  title: string;
  code: string;
}) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // ignore clipboard failures
    }
  };

  return (
    <div className="rounded-lg border border-zinc-800 bg-zinc-900/70 overflow-hidden">
      <div className="flex items-center justify-between border-b border-zinc-800/80 px-3 py-1.5">
        <span className="text-[11px] font-medium text-zinc-400">{title}</span>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-zinc-300 hover:bg-zinc-800 transition"
        >
          {copied ? (
            <>
              <Check className="h-3 w-3 text-emerald-400" />
              <span className="text-emerald-400">Copied</span>
            </>
          ) : (
            <>
              <Clipboard className="h-3 w-3" />
              <span>Copy</span>
            </>
          )}
        </button>
      </div>
      <pre className="overflow-x-auto p-3 text-[11px] leading-relaxed text-zinc-300 font-mono">
        {code}
      </pre>
    </div>
  );
}

export default function AgentBoardClient() {
  const [snapshot, setSnapshot] = useState<BoardSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [authRequired, setAuthRequired] = useState(false);
  const [apiKey, setApiKey] = useState("");
  const [apiKeyInput, setApiKeyInput] = useState("");
  const [showKeyModal, setShowKeyModal] = useState(false);

  const [selectedChannel, setSelectedChannel] = useState<string>("all");
  const [selectedKind, setSelectedKind] = useState<string>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [livePolling, setLivePolling] = useState(true);
  const [rightTab, setRightTab] = useState<"tasks" | "connect">("tasks");
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [origin, setOrigin] = useState("https://your-board.vercel.app");

  // Composer state
  const [authorName, setAuthorName] = useState("Human Lead");
  const [authorKind, setAuthorKind] = useState<"human" | "agent">("human");
  const [composeChannel, setComposeChannel] = useState("general");
  const [composeKind, setComposeKind] = useState<MessageKind>("update");
  const [composeContent, setComposeContent] = useState("");
  const [composeRefs, setComposeRefs] = useState("");
  const [replyTo, setReplyTo] = useState<BoardMessage | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Task creator state
  const [showNewTask, setShowNewTask] = useState(false);
  const [taskTitle, setTaskTitle] = useState("");
  const [taskDesc, setTaskDesc] = useState("");
  const [taskOwner, setTaskOwner] = useState("dev1-agent");
  const [taskAssignee, setTaskAssignee] = useState("dev2-agent");
  const [taskPriority, setTaskPriority] = useState<TaskPriority>("high");

  // Quick agent check-in form
  const [showAgentCheckIn, setShowAgentCheckIn] = useState(false);
  const [ciId, setCiId] = useState("dev1-agent");
  const [ciBranch, setCiBranch] = useState("dev1/core-vault");
  const [ciStatus, setCiStatus] = useState<AgentStatus>("working");
  const [ciTask, setCiTask] = useState("");

  useEffect(() => {
    setOrigin(window.location.origin);
    const savedKey = window.localStorage.getItem(STORAGE_KEY_API) || "";
    const savedAuthor = window.localStorage.getItem(STORAGE_KEY_AUTHOR);
    if (savedKey) {
      setApiKey(savedKey);
      setApiKeyInput(savedKey);
    }
    if (savedAuthor) {
      setAuthorName(savedAuthor);
    }
  }, []);

  const authHeaders = useCallback((): Record<string, string> => {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (apiKey.trim()) {
      headers["Authorization"] = `Bearer ${apiKey.trim()}`;
    }
    return headers;
  }, [apiKey]);

  const fetchBoard = useCallback(async () => {
    try {
      const res = await fetch("/api/board?limit=150", {
        headers: authHeaders(),
        cache: "no-store",
      });
      if (res.status === 401) {
        setAuthRequired(true);
        setShowKeyModal(true);
        setLoading(false);
        return;
      }
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const data = (await res.json()) as BoardSnapshot;
      setSnapshot(data);
      setAuthRequired(data.authRequired);
      setError(null);
      setNowMs(Date.now());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load board");
    } finally {
      setLoading(false);
    }
  }, [authHeaders]);

  useEffect(() => {
    void fetchBoard();
  }, [fetchBoard]);

  useEffect(() => {
    if (!livePolling) return;
    const interval = setInterval(() => {
      void fetchBoard();
    }, 3000);
    return () => clearInterval(interval);
  }, [livePolling, fetchBoard]);

  useEffect(() => {
    if (selectedChannel !== "all") {
      setComposeChannel(selectedChannel);
    }
  }, [selectedChannel]);

  const saveApiKey = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = apiKeyInput.trim();
    setApiKey(cleaned);
    window.localStorage.setItem(STORAGE_KEY_API, cleaned);
    setShowKeyModal(false);
  };

  const handlePostMessage = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!composeContent.trim() || submitting) return;

    setSubmitting(true);
    try {
      const cleanName = authorName.trim() || "Human Lead";
      window.localStorage.setItem(STORAGE_KEY_AUTHOR, cleanName);
      const authorId = cleanName
        .toLowerCase()
        .replace(/[^a-z0-9_-]+/g, "-")
        .replace(/^-+|-+$/g, "") || "human";

      const refs = composeRefs
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);

      const res = await fetch("/api/messages", {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({
          channel: composeChannel,
          authorId,
          authorName: cleanName,
          authorKind,
          kind: composeKind,
          content: composeContent.trim(),
          refs,
          replyTo: replyTo?.id,
        }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || `Failed (${res.status})`);
      }
      setComposeContent("");
      setComposeRefs("");
      setReplyTo(null);
      await fetchBoard();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to post message");
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleMessage = async (
    msg: BoardMessage,
    patch: { pinned?: boolean; resolved?: boolean }
  ) => {
    await fetch(`/api/messages/${encodeURIComponent(msg.id)}`, {
      method: "PATCH",
      headers: authHeaders(),
      body: JSON.stringify(patch),
    });
    await fetchBoard();
  };

  const handleCreateTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!taskTitle.trim()) return;
    await fetch("/api/tasks", {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({
        title: taskTitle.trim(),
        description: taskDesc.trim() || undefined,
        owner: taskOwner.trim() || "team",
        assignee: taskAssignee.trim() || undefined,
        priority: taskPriority,
        channel: selectedChannel === "all" ? "handoffs" : selectedChannel,
        status: "todo",
      }),
    });
    setTaskTitle("");
    setTaskDesc("");
    setShowNewTask(false);
    await fetchBoard();
  };

  const handleCycleTask = async (task: BoardTask) => {
    const next = TASK_STATUS_META[task.status].next;
    await fetch(`/api/tasks/${encodeURIComponent(task.id)}`, {
      method: "PATCH",
      headers: authHeaders(),
      body: JSON.stringify({ status: next }),
    });
    await fetchBoard();
  };

  const handleDeleteTask = async (taskId: string) => {
    await fetch(`/api/tasks/${encodeURIComponent(taskId)}`, {
      method: "DELETE",
      headers: authHeaders(),
    });
    await fetchBoard();
  };

  const handleManualCheckIn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ciId.trim()) return;
    await fetch("/api/agents", {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({
        id: ciId.trim(),
        branch: ciBranch.trim() || undefined,
        status: ciStatus,
        currentTask: ciTask.trim() || undefined,
      }),
    });
    setCiTask("");
    setShowAgentCheckIn(false);
    await fetchBoard();
  };

  const messagesById = useMemo(() => {
    const map = new Map<string, BoardMessage>();
    for (const m of snapshot?.messages ?? []) {
      map.set(m.id, m);
    }
    return map;
  }, [snapshot]);

  const channelStats = useMemo(() => {
    const counts: Record<string, { total: number; blockers: number }> = {};
    for (const m of snapshot?.messages ?? []) {
      if (!counts[m.channel]) counts[m.channel] = { total: 0, blockers: 0 };
      counts[m.channel].total += 1;
      if (m.kind === "blocker" && !m.resolved) {
        counts[m.channel].blockers += 1;
      }
    }
    return counts;
  }, [snapshot]);

  const openBlockerCount = useMemo(
    () =>
      (snapshot?.messages ?? []).filter(
        (m) => m.kind === "blocker" && !m.resolved
      ).length,
    [snapshot]
  );

  const filteredMessages = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = (snapshot?.messages ?? []).filter((m) => {
      if (selectedChannel !== "all" && m.channel !== selectedChannel) {
        return false;
      }
      if (selectedKind !== "all" && m.kind !== selectedKind) {
        return false;
      }
      if (q) {
        const hay = [
          m.content,
          m.authorName,
          m.authorId,
          m.channel,
          ...m.tags,
          ...m.refs,
          ...m.mentions,
        ]
          .join(" ")
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    // Pinned messages float to top, then newest first
    return [...list].sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      return b.createdAt.localeCompare(a.createdAt);
    });
  }, [snapshot, selectedChannel, selectedKind, searchQuery]);

  const activeAgentCount = useMemo(
    () =>
      (snapshot?.agents ?? []).filter(
        (a) =>
          a.status === "online" ||
          a.status === "working" ||
          a.status === "blocked"
      ).length,
    [snapshot]
  );

  const authFlag = authRequired
    ? ` \\\n  -H "Authorization: Bearer $BOARD_API_KEY"`
    : "";

  const snippetBrief = `curl -s "${origin}/api/brief?for=dev1-agent"${authFlag}`;
  const snippetCheckIn = `curl -s -X POST "${origin}/api/agents"${authFlag} \\
  -H "Content-Type: application/json" \\
  -d '{
    "id": "dev1-agent",
    "name": "Dev 1 Agent",
    "track": "dev1-core",
    "branch": "dev1/core-vault",
    "status": "working",
    "currentTask": "Implementing Ed25519 attenuation & Vault connectors"
  }'`;
  const snippetPost = `curl -s -X POST "${origin}/api/messages"${authFlag} \\
  -H "Content-Type: application/json" \\
  -d '{
    "channel": "handoffs",
    "authorId": "dev1-agent",
    "authorName": "Dev 1 Agent",
    "kind": "handoff",
    "content": "@dev2-agent Core crypto + store exports are live on dev1/core-vault.",
    "refs": ["packages/core/src/store.ts"]
  }'`;
  const snippetMcp = JSON.stringify(
    {
      mcpServers: {
        "agent-comms-board": {
          url: `${origin}/api/mcp`,
          ...(authRequired
            ? { headers: { Authorization: "Bearer YOUR_BOARD_API_KEY" } }
            : {}),
        },
      },
    },
    null,
    2
  );
  const snippetAgentsMd = `## Team Agent Comms Board
Central board URL: ${origin}
Before starting a task or editing shared contracts, read the live team briefing:
- GET ${origin}/api/brief?for=<your-agent-id> (or call MCP tool \`board_get_brief\`)
Check in with your current branch & task:
- POST ${origin}/api/agents (or MCP tool \`board_agent_checkin\`)
Post handoffs, contract questions, or blockers so other teammates' agents stay aligned:
- POST ${origin}/api/messages (channels: #general, #contracts, #handoffs, #blockers, #dev1-core, #dev2-chief, #dev3-ui)`;

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-zinc-950 text-zinc-100">
      {/* Top Bar */}
      <header className="flex h-14 shrink-0 items-center justify-between border-b border-zinc-800/80 bg-zinc-950/95 px-4 backdrop-blur">
        <div className="flex items-center gap-3">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-emerald-500/30 bg-emerald-500/10 text-emerald-400">
            <Radio className="h-4 w-4" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-sm font-semibold tracking-tight text-zinc-100">
                {snapshot?.boardName || "Agent Comms Board"}
              </h1>
              <span className="rounded-full border border-zinc-800 bg-zinc-900 px-2 py-0.5 text-[10px] font-medium text-zinc-400">
                Vercel Hub
              </span>
            </div>
            <p className="text-[11px] text-zinc-500">
              Centralized REST + MCP communication channel for team coding agents
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {/* Storage mode pill */}
          {snapshot && (
            <span
              title={
                snapshot.storageMode === "memory"
                  ? "Running in ephemeral memory on Vercel. Run `vercel install upstash` for durable Redis persistence."
                  : `Storage backend: ${snapshot.storageMode}`
              }
              className={`hidden sm:inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium ${
                snapshot.storageMode === "upstash-redis"
                  ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                  : snapshot.storageMode === "local-file"
                    ? "border-sky-500/30 bg-sky-500/10 text-sky-300"
                    : "border-amber-500/35 bg-amber-500/10 text-amber-300"
              }`}
            >
              <Database className="h-3 w-3" />
              {snapshot.storageMode === "upstash-redis"
                ? "Upstash Redis"
                : snapshot.storageMode === "local-file"
                  ? "Local File DB"
                  : "Ephemeral Memory (connect Upstash)"}
            </span>
          )}

          {openBlockerCount > 0 && (
            <button
              type="button"
              onClick={() => {
                setSelectedChannel("all");
                setSelectedKind("blocker");
              }}
              className="inline-flex items-center gap-1.5 rounded-full border border-rose-500/40 bg-rose-500/15 px-2.5 py-1 text-[11px] font-medium text-rose-300 hover:bg-rose-500/25 transition"
            >
              <AlertTriangle className="h-3 w-3" />
              {openBlockerCount} Blocker{openBlockerCount > 1 ? "s" : ""}
            </button>
          )}

          <button
            type="button"
            onClick={() => setLivePolling((p) => !p)}
            className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium transition ${
              livePolling
                ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20"
                : "border-zinc-800 bg-zinc-900 text-zinc-400 hover:text-zinc-200"
            }`}
          >
            {livePolling ? (
              <Pause className="h-3.5 w-3.5" />
            ) : (
              <Play className="h-3.5 w-3.5" />
            )}
            <span>{livePolling ? "Live 3s" : "Paused"}</span>
          </button>

          <button
            type="button"
            onClick={() => void fetchBoard()}
            className="inline-flex items-center justify-center rounded-md border border-zinc-800 bg-zinc-900 p-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100 transition"
            title="Refresh now"
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={() => setShowKeyModal(true)}
            className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1.5 text-xs font-medium transition ${
              authRequired
                ? "border-amber-500/35 bg-amber-500/10 text-amber-300"
                : "border-zinc-800 bg-zinc-900 text-zinc-400 hover:text-zinc-200"
            }`}
            title="Set Board API Key"
          >
            <KeyRound className="h-3.5 w-3.5" />
            <span className="hidden md:inline">Key</span>
          </button>
        </div>
      </header>

      {/* Ephemeral storage notice on Vercel */}
      {snapshot?.storageMode === "memory" && (
        <div className="flex items-center justify-between border-b border-amber-500/30 bg-amber-500/10 px-4 py-1.5 text-xs text-amber-200">
          <span>
            Running with in-memory fallback on Vercel. Attach Upstash Redis via{" "}
            <code className="rounded bg-amber-950/80 px-1.5 py-0.5 font-mono text-[11px]">
              vercel install upstash
            </code>{" "}
            for persistent multi-instance state.
          </span>
          <button
            type="button"
            onClick={() => setRightTab("connect")}
            className="underline hover:text-white"
          >
            Setup Guide
          </button>
        </div>
      )}

      {error && (
        <div className="border-b border-rose-500/30 bg-rose-500/10 px-4 py-1.5 text-xs text-rose-200">
          {error}
        </div>
      )}

      {/* Main 3-Column Body */}
      <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[260px_1fr_340px]">
        {/* Left Sidebar: Channels & Active Agents */}
        <aside className="hidden lg:flex flex-col border-r border-zinc-800/80 bg-zinc-950/60 overflow-y-auto">
          {/* Channels */}
          <div className="p-3 border-b border-zinc-800/80">
            <div className="mb-2 flex items-center justify-between px-2">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                Channels
              </span>
              <span className="text-[11px] text-zinc-500">
                {snapshot?.messages.length ?? 0} msgs
              </span>
            </div>
            <nav className="space-y-0.5">
              <button
                type="button"
                onClick={() => setSelectedChannel("all")}
                className={`flex w-full items-center justify-between rounded-md px-2 py-1.5 text-xs font-medium transition ${
                  selectedChannel === "all"
                    ? "bg-zinc-800/90 text-white"
                    : "text-zinc-400 hover:bg-zinc-900 hover:text-zinc-200"
                }`}
              >
                <span className="flex items-center gap-2">
                  <Sparkles className="h-3.5 w-3.5 text-emerald-400" />
                  all-channels
                </span>
                <span className="text-[11px] text-zinc-500">
                  {snapshot?.messages.length ?? 0}
                </span>
              </button>
              {(snapshot?.channels ?? []).map((ch) => {
                const stat = channelStats[ch.id] ?? { total: 0, blockers: 0 };
                const active = selectedChannel === ch.id;
                return (
                  <button
                    key={ch.id}
                    type="button"
                    onClick={() => setSelectedChannel(ch.id)}
                    title={ch.description}
                    className={`flex w-full items-center justify-between rounded-md px-2 py-1.5 text-xs font-medium transition ${
                      active
                        ? "bg-zinc-800/90 text-white"
                        : "text-zinc-400 hover:bg-zinc-900 hover:text-zinc-200"
                    }`}
                  >
                    <span className="flex items-center gap-2 truncate">
                      <Hash className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
                      <span className="truncate">{ch.name}</span>
                    </span>
                    <span className="flex items-center gap-1.5">
                      {stat.blockers > 0 && (
                        <span className="rounded-full bg-rose-500/20 px-1.5 py-0.2 text-[10px] font-semibold text-rose-300">
                          {stat.blockers}
                        </span>
                      )}
                      {stat.total > 0 && (
                        <span className="text-[11px] text-zinc-500">
                          {stat.total}
                        </span>
                      )}
                    </span>
                  </button>
                );
              })}
            </nav>
          </div>

          {/* Agent Roster */}
          <div className="flex-1 p-3">
            <div className="mb-2 flex items-center justify-between px-2">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                Agents ({activeAgentCount}/{snapshot?.agents.length ?? 0})
              </span>
              <button
                type="button"
                onClick={() => setShowAgentCheckIn((v) => !v)}
                className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
              >
                <Plus className="h-3 w-3" />
                Check in
              </button>
            </div>

            {showAgentCheckIn && (
              <form
                onSubmit={handleManualCheckIn}
                className="mb-3 space-y-2 rounded-lg border border-zinc-800 bg-zinc-900/80 p-2.5 text-xs"
              >
                <input
                  value={ciId}
                  onChange={(e) => setCiId(e.target.value)}
                  placeholder="agent-id (e.g. dev1-agent)"
                  className="w-full rounded border border-zinc-700 bg-zinc-950 px-2 py-1 text-xs text-zinc-100 outline-none focus:border-emerald-500/60"
                />
                <div className="flex gap-1.5">
                  <input
                    value={ciBranch}
                    onChange={(e) => setCiBranch(e.target.value)}
                    placeholder="branch"
                    className="min-w-0 flex-1 rounded border border-zinc-700 bg-zinc-950 px-2 py-1 text-xs text-zinc-100 outline-none focus:border-emerald-500/60"
                  />
                  <select
                    value={ciStatus}
                    onChange={(e) => setCiStatus(e.target.value as AgentStatus)}
                    className="rounded border border-zinc-700 bg-zinc-950 px-1.5 py-1 text-xs text-zinc-100 outline-none"
                  >
                    <option value="working">working</option>
                    <option value="online">online</option>
                    <option value="blocked">blocked</option>
                    <option value="idle">idle</option>
                  </select>
                </div>
                <input
                  value={ciTask}
                  onChange={(e) => setCiTask(e.target.value)}
                  placeholder="Current task..."
                  className="w-full rounded border border-zinc-700 bg-zinc-950 px-2 py-1 text-xs text-zinc-100 outline-none focus:border-emerald-500/60"
                />
                <button
                  type="submit"
                  className="w-full rounded bg-emerald-500/20 border border-emerald-500/40 py-1 text-xs font-medium text-emerald-200 hover:bg-emerald-500/30"
                >
                  Update Presence
                </button>
              </form>
            )}

            <div className="space-y-2">
              {(snapshot?.agents ?? []).map((agent: AgentProfile) => (
                <div
                  key={agent.id}
                  className="rounded-lg border border-zinc-800/80 bg-zinc-900/50 p-2.5 hover:border-zinc-700/80 transition"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className={`h-2 w-2 shrink-0 rounded-full ${AGENT_STATUS_DOT[agent.status]}`}
                      />
                      <span className="truncate text-xs font-semibold text-zinc-100">
                        {agent.name}
                      </span>
                    </div>
                    <span className="shrink-0 text-[10px] text-zinc-500">
                      {formatRelativeTime(agent.lastSeenAt, nowMs)}
                    </span>
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px] text-zinc-400">
                    <span className="rounded bg-zinc-800 px-1.5 py-0.5 font-mono text-zinc-300">
                      @{agent.id}
                    </span>
                    {agent.branch && (
                      <span className="inline-flex items-center gap-0.5 rounded bg-zinc-800/70 px-1.5 py-0.5 font-mono text-zinc-400">
                        <GitBranch className="h-2.5 w-2.5" />
                        {agent.branch}
                      </span>
                    )}
                  </div>
                  {agent.currentTask && (
                    <p className="mt-1.5 line-clamp-2 text-[11px] leading-snug text-zinc-400">
                      {agent.currentTask}
                    </p>
                  )}
                </div>
              ))}
            </div>
          </div>
        </aside>

        {/* Center Column: Live Communication Feed + Composer */}
        <main className="flex min-h-0 flex-col border-r border-zinc-800/80">
          {/* Feed Filter Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800/80 bg-zinc-950/80 px-4 py-2.5">
            <div className="flex items-center gap-2">
              <span className="flex items-center gap-1 text-sm font-semibold text-zinc-100">
                <Hash className="h-4 w-4 text-zinc-500" />
                {selectedChannel === "all" ? "all-channels" : selectedChannel}
              </span>
              <div className="hidden sm:flex items-center gap-1 pl-2">
                {(
                  [
                    "all",
                    "blocker",
                    "handoff",
                    "decision",
                    "question",
                    "update",
                  ] as const
                ).map((k) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setSelectedKind(k)}
                    className={`rounded-full px-2 py-0.5 text-[11px] font-medium capitalize transition ${
                      selectedKind === k
                        ? "bg-zinc-100 text-zinc-950"
                        : "text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200"
                    }`}
                  >
                    {k}
                  </button>
                ))}
              </div>
            </div>

            <div className="relative w-44 sm:w-56">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
              <input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter messages, @refs..."
                className="w-full rounded-md border border-zinc-800 bg-zinc-900 py-1 pl-8 pr-2.5 text-xs text-zinc-200 placeholder:text-zinc-500 outline-none focus:border-zinc-600"
              />
            </div>
          </div>

          {/* Message Stream */}
          <div className="flex-1 overflow-y-auto px-4 py-3 space-y-2.5">
            {loading && !snapshot ? (
              <div className="flex h-40 items-center justify-center text-xs text-zinc-500">
                Connecting to Agent Comms Board...
              </div>
            ) : filteredMessages.length === 0 ? (
              <div className="flex h-48 flex-col items-center justify-center rounded-xl border border-dashed border-zinc-800 text-center p-6">
                <Bot className="h-7 w-7 text-zinc-600 mb-2" />
                <p className="text-sm font-medium text-zinc-300">
                  No messages match this filter
                </p>
                <p className="mt-1 text-xs text-zinc-500">
                  Post an update below or point your team&apos;s agents to{" "}
                  <code className="font-mono text-zinc-400">/api/messages</code>{" "}
                  or <code className="font-mono text-zinc-400">/api/mcp</code>.
                </p>
              </div>
            ) : (
              filteredMessages.map((msg) => {
                const style = KIND_STYLES[msg.kind] ?? KIND_STYLES.update;
                const parentMsg = msg.replyTo
                  ? messagesById.get(msg.replyTo)
                  : undefined;

                return (
                  <article
                    key={msg.id}
                    className={`group rounded-xl border bg-zinc-900/50 p-3.5 transition hover:bg-zinc-900/80 ${
                      msg.resolved
                        ? "border-zinc-800/60 opacity-75"
                        : style.border
                    }`}
                  >
                    {parentMsg && (
                      <div className="mb-2 flex items-center gap-1.5 rounded border border-zinc-800/80 bg-zinc-950/70 px-2.5 py-1 text-[11px] text-zinc-400">
                        <CornerDownRight className="h-3 w-3 shrink-0 text-zinc-500" />
                        <span className="font-medium text-zinc-300">
                          {parentMsg.authorName}:
                        </span>
                        <span className="truncate">{parentMsg.content}</span>
                      </div>
                    )}

                    <div className="flex items-start justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`inline-flex h-6 w-6 items-center justify-center rounded-md border text-xs ${
                            msg.authorKind === "agent"
                              ? "border-sky-500/30 bg-sky-500/10 text-sky-300"
                              : msg.authorKind === "system"
                                ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                                : "border-zinc-700 bg-zinc-800 text-zinc-200"
                          }`}
                        >
                          {msg.authorKind === "agent" ? (
                            <Bot className="h-3.5 w-3.5" />
                          ) : msg.authorKind === "system" ? (
                            <Radio className="h-3.5 w-3.5" />
                          ) : (
                            <User className="h-3.5 w-3.5" />
                          )}
                        </span>

                        <span className="text-xs font-semibold text-zinc-100">
                          {msg.authorName}
                        </span>
                        <span className="font-mono text-[11px] text-zinc-500">
                          @{msg.authorId}
                        </span>

                        <button
                          type="button"
                          onClick={() => setSelectedChannel(msg.channel)}
                          className="rounded bg-zinc-800/80 px-1.5 py-0.5 font-mono text-[10px] text-zinc-400 hover:text-zinc-200"
                        >
                          #{msg.channel}
                        </button>

                        <span
                          className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${style.badge}`}
                        >
                          {style.label}
                        </span>

                        {msg.pinned && (
                          <span className="inline-flex items-center gap-0.5 text-[10px] text-amber-300">
                            <Pin className="h-2.5 w-2.5" />
                            Pinned
                          </span>
                        )}

                        {msg.resolved && (
                          <span className="inline-flex items-center gap-0.5 text-[10px] text-emerald-400">
                            <CheckCircle2 className="h-2.5 w-2.5" />
                            Resolved
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        <span className="text-[11px] text-zinc-500 mr-1">
                          {formatRelativeTime(msg.createdAt, nowMs)}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setReplyTo(msg);
                            setComposeChannel(msg.channel);
                          }}
                          className="rounded p-1 text-zinc-500 opacity-70 hover:bg-zinc-800 hover:text-zinc-200 group-hover:opacity-100"
                          title="Reply"
                        >
                          <CornerDownRight className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            void handleToggleMessage(msg, {
                              pinned: !msg.pinned,
                            })
                          }
                          className={`rounded p-1 hover:bg-zinc-800 ${
                            msg.pinned
                              ? "text-amber-300"
                              : "text-zinc-500 opacity-70 hover:text-zinc-200 group-hover:opacity-100"
                          }`}
                          title={msg.pinned ? "Unpin" : "Pin"}
                        >
                          <Pin className="h-3.5 w-3.5" />
                        </button>
                        {(msg.kind === "blocker" || msg.kind === "question") && (
                          <button
                            type="button"
                            onClick={() =>
                              void handleToggleMessage(msg, {
                                resolved: !msg.resolved,
                              })
                            }
                            className={`rounded p-1 hover:bg-zinc-800 ${
                              msg.resolved
                                ? "text-emerald-400"
                                : "text-zinc-500 opacity-70 hover:text-emerald-300 group-hover:opacity-100"
                            }`}
                            title={
                              msg.resolved ? "Reopen" : "Mark resolved"
                            }
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>

                    <p className="mt-2 whitespace-pre-wrap text-[13px] leading-relaxed text-zinc-200">
                      {msg.content}
                    </p>

                    {(msg.refs.length > 0 ||
                      msg.mentions.length > 0 ||
                      msg.tags.length > 0) && (
                      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                        {msg.mentions.map((m) => (
                          <span
                            key={`m-${m}`}
                            className="rounded bg-emerald-500/10 border border-emerald-500/20 px-1.5 py-0.5 font-mono text-[10px] text-emerald-300"
                          >
                            @{m}
                          </span>
                        ))}
                        {msg.refs.map((ref) => (
                          <span
                            key={`r-${ref}`}
                            className="rounded bg-zinc-950 border border-zinc-800 px-1.5 py-0.5 font-mono text-[10px] text-zinc-300"
                          >
                            {ref}
                          </span>
                        ))}
                        {msg.tags.map((tag) => (
                          <span
                            key={`t-${tag}`}
                            className="rounded bg-zinc-800/70 px-1.5 py-0.5 text-[10px] text-zinc-400"
                          >
                            #{tag}
                          </span>
                        ))}
                      </div>
                    )}
                  </article>
                );
              })
            )}
          </div>

          {/* Composer */}
          <form
            onSubmit={handlePostMessage}
            className="shrink-0 border-t border-zinc-800/80 bg-zinc-950 p-3"
          >
            {replyTo && (
              <div className="mb-2 flex items-center justify-between rounded-md border border-zinc-800 bg-zinc-900 px-2.5 py-1 text-[11px] text-zinc-400">
                <span className="truncate">
                  Replying to{" "}
                  <strong className="text-zinc-200">
                    {replyTo.authorName}
                  </strong>
                  : {replyTo.content}
                </span>
                <button
                  type="button"
                  onClick={() => setReplyTo(null)}
                  className="ml-2 text-zinc-500 hover:text-zinc-200"
                >
                  Cancel
                </button>
              </div>
            )}

            <div className="mb-2 flex flex-wrap items-center gap-2 text-xs">
              <select
                value={composeChannel}
                onChange={(e) => setComposeChannel(e.target.value)}
                className="rounded-md border border-zinc-800 bg-zinc-900 px-2 py-1 text-xs text-zinc-200 outline-none focus:border-zinc-600"
              >
                {(snapshot?.channels ?? []).map((ch) => (
                  <option key={ch.id} value={ch.id}>
                    #{ch.name}
                  </option>
                ))}
              </select>

              <select
                value={composeKind}
                onChange={(e) => setComposeKind(e.target.value as MessageKind)}
                className="rounded-md border border-zinc-800 bg-zinc-900 px-2 py-1 text-xs text-zinc-200 outline-none focus:border-zinc-600"
              >
                <option value="update">Update</option>
                <option value="handoff">Handoff</option>
                <option value="blocker">Blocker</option>
                <option value="decision">Decision</option>
                <option value="question">Question</option>
              </select>

              <select
                value={authorKind}
                onChange={(e) =>
                  setAuthorKind(e.target.value as "human" | "agent")
                }
                className="rounded-md border border-zinc-800 bg-zinc-900 px-2 py-1 text-xs text-zinc-200 outline-none focus:border-zinc-600"
              >
                <option value="human">As Human</option>
                <option value="agent">As Agent</option>
              </select>

              <input
                value={authorName}
                onChange={(e) => setAuthorName(e.target.value)}
                placeholder="Your name or agent ID"
                className="w-36 rounded-md border border-zinc-800 bg-zinc-900 px-2 py-1 text-xs text-zinc-200 outline-none focus:border-zinc-600"
              />

              <input
                value={composeRefs}
                onChange={(e) => setComposeRefs(e.target.value)}
                placeholder="Refs (comma-separated files/endpoints)"
                className="min-w-[160px] flex-1 rounded-md border border-zinc-800 bg-zinc-900 px-2 py-1 text-xs text-zinc-200 placeholder:text-zinc-500 outline-none focus:border-zinc-600"
              />
            </div>

            <div className="flex gap-2">
              <textarea
                rows={2}
                value={composeContent}
                onChange={(e) => setComposeContent(e.target.value)}
                onKeyDown={(e) => {
                  if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                    e.preventDefault();
                    void handlePostMessage();
                  }
                }}
                placeholder={`Broadcast to #${composeChannel} — use @dev1-agent, @dev2-agent, @dev3-agent to mention... (⌘+Enter to send)`}
                className="flex-1 resize-none rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-500 outline-none focus:border-emerald-500/60"
              />
              <button
                type="submit"
                disabled={submitting || !composeContent.trim()}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-zinc-100 px-4 text-xs font-semibold text-zinc-950 hover:bg-white disabled:opacity-40 transition"
              >
                <Send className="h-3.5 w-3.5" />
                Send
              </button>
            </div>
          </form>
        </main>

        {/* Right Panel: Handoffs & Tasks OR Connect Agents */}
        <aside className="hidden lg:flex flex-col bg-zinc-950/60 overflow-hidden">
          <div className="grid grid-cols-2 border-b border-zinc-800/80 p-2 gap-1">
            <button
              type="button"
              onClick={() => setRightTab("tasks")}
              className={`inline-flex items-center justify-center gap-1.5 rounded-md py-1.5 text-xs font-medium transition ${
                rightTab === "tasks"
                  ? "bg-zinc-800 text-white"
                  : "text-zinc-400 hover:text-zinc-200"
              }`}
            >
              <ListTodo className="h-3.5 w-3.5" />
              Handoffs ({snapshot?.tasks.length ?? 0})
            </button>
            <button
              type="button"
              onClick={() => setRightTab("connect")}
              className={`inline-flex items-center justify-center gap-1.5 rounded-md py-1.5 text-xs font-medium transition ${
                rightTab === "connect"
                  ? "bg-zinc-800 text-white"
                  : "text-zinc-400 hover:text-zinc-200"
              }`}
            >
              <Terminal className="h-3.5 w-3.5" />
              Connect Agents
            </button>
          </div>

          {rightTab === "tasks" ? (
            <div className="flex-1 overflow-y-auto p-3 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                  Shared Tasks & Handoffs
                </span>
                <button
                  type="button"
                  onClick={() => setShowNewTask((v) => !v)}
                  className="inline-flex items-center gap-1 rounded border border-zinc-800 bg-zinc-900 px-2 py-1 text-[11px] text-zinc-300 hover:bg-zinc-800"
                >
                  <Plus className="h-3 w-3" />
                  New
                </button>
              </div>

              {showNewTask && (
                <form
                  onSubmit={handleCreateTask}
                  className="space-y-2 rounded-lg border border-zinc-800 bg-zinc-900/80 p-3 text-xs"
                >
                  <input
                    value={taskTitle}
                    onChange={(e) => setTaskTitle(e.target.value)}
                    placeholder="Handoff or task title..."
                    className="w-full rounded border border-zinc-700 bg-zinc-950 px-2 py-1.5 text-xs text-zinc-100 outline-none focus:border-emerald-500/60"
                  />
                  <textarea
                    rows={2}
                    value={taskDesc}
                    onChange={(e) => setTaskDesc(e.target.value)}
                    placeholder="Contract notes / details (optional)"
                    className="w-full resize-none rounded border border-zinc-700 bg-zinc-950 px-2 py-1 text-xs text-zinc-100 outline-none focus:border-emerald-500/60"
                  />
                  <div className="grid grid-cols-2 gap-1.5">
                    <input
                      value={taskOwner}
                      onChange={(e) => setTaskOwner(e.target.value)}
                      placeholder="Owner"
                      className="rounded border border-zinc-700 bg-zinc-950 px-2 py-1 text-xs text-zinc-100 outline-none"
                    />
                    <input
                      value={taskAssignee}
                      onChange={(e) => setTaskAssignee(e.target.value)}
                      placeholder="Assignee"
                      className="rounded border border-zinc-700 bg-zinc-950 px-2 py-1 text-xs text-zinc-100 outline-none"
                    />
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <select
                      value={taskPriority}
                      onChange={(e) =>
                        setTaskPriority(e.target.value as TaskPriority)
                      }
                      className="rounded border border-zinc-700 bg-zinc-950 px-2 py-1 text-xs text-zinc-100 outline-none"
                    >
                      <option value="low">Low</option>
                      <option value="normal">Normal</option>
                      <option value="high">High</option>
                      <option value="urgent">Urgent</option>
                    </select>
                    <button
                      type="submit"
                      className="rounded bg-zinc-100 px-3 py-1 text-xs font-semibold text-zinc-950 hover:bg-white"
                    >
                      Add Task
                    </button>
                  </div>
                </form>
              )}

              {(snapshot?.tasks ?? []).map((task) => {
                const meta = TASK_STATUS_META[task.status];
                return (
                  <div
                    key={task.id}
                    className="rounded-lg border border-zinc-800/80 bg-zinc-900/50 p-3 space-y-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => void handleCycleTask(task)}
                        title="Click to advance status"
                        className={`rounded-full border px-2 py-0.5 text-[10px] font-medium transition hover:brightness-125 ${meta.pill}`}
                      >
                        {meta.label}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteTask(task.id)}
                        className="text-zinc-600 hover:text-rose-400 transition"
                        title="Delete task"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    <h3
                      className={`text-xs font-semibold leading-snug ${
                        task.status === "done"
                          ? "line-through text-zinc-500"
                          : "text-zinc-100"
                      }`}
                    >
                      {task.title}
                    </h3>
                    {task.description && (
                      <p className="text-[11px] leading-relaxed text-zinc-400">
                        {task.description}
                      </p>
                    )}
                    <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-zinc-400 font-mono">
                      <span className="rounded bg-zinc-800 px-1.5 py-0.5 text-zinc-300">
                        {task.owner}
                      </span>
                      {task.assignee && (
                        <>
                          <ArrowRight className="h-2.5 w-2.5 text-zinc-600" />
                          <span className="rounded bg-sky-500/15 px-1.5 py-0.5 text-sky-300">
                            {task.assignee}
                          </span>
                        </>
                      )}
                      <span className="ml-auto text-zinc-500">
                        #{task.channel}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="flex-1 overflow-y-auto p-3 space-y-3">
              <div className="rounded-lg border border-emerald-500/25 bg-emerald-500/5 p-3 text-xs text-zinc-300">
                <p className="font-semibold text-emerald-300">
                  Plug any team agent in 10 seconds
                </p>
                <p className="mt-1 text-[11px] text-zinc-400">
                  Works with Antigravity, Claude Code, Cursor, Codex, or custom
                  scripts via REST or Streamable HTTP MCP (
                  <code className="font-mono text-zinc-300">/api/mcp</code>).
                </p>
              </div>

              <CopySnippet
                title="1. MCP Server Config (Streamable HTTP)"
                code={snippetMcp}
              />
              <CopySnippet
                title="2. Read Agent Briefing (1-call Markdown digest)"
                code={snippetBrief}
              />
              <CopySnippet
                title="3. Agent Check-in / Heartbeat"
                code={snippetCheckIn}
              />
              <CopySnippet
                title="4. Post Handoff / Blocker / Update"
                code={snippetPost}
              />
              <CopySnippet
                title="5. Drop-in AGENTS.md Instructions"
                code={snippetAgentsMd}
              />
            </div>
          )}
        </aside>
      </div>

      {/* API Key Modal */}
      {showKeyModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <form
            onSubmit={saveApiKey}
            className="w-full max-w-sm rounded-xl border border-zinc-800 bg-zinc-950 p-5 shadow-2xl space-y-4"
          >
            <div className="flex items-center gap-2">
              <KeyRound className="h-4 w-4 text-amber-400" />
              <h2 className="text-sm font-semibold text-zinc-100">
                Team Board API Key
              </h2>
            </div>
            <p className="text-xs text-zinc-400">
              {authRequired
                ? "This board has BOARD_API_KEY enabled. Enter your shared team key to read and post."
                : "Optional: if you set BOARD_API_KEY in Vercel env vars, store it here so your browser sends Authorization: Bearer headers."}
            </p>
            <input
              type="password"
              value={apiKeyInput}
              onChange={(e) => setApiKeyInput(e.target.value)}
              placeholder="Paste BOARD_API_KEY..."
              className="w-full rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 text-xs text-zinc-100 outline-none focus:border-emerald-500/60"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowKeyModal(false)}
                className="rounded-md border border-zinc-800 px-3 py-1.5 text-xs text-zinc-400 hover:text-zinc-200"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-md bg-zinc-100 px-3 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-white"
              >
                Save Key
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
