#!/usr/bin/env node

/**
 * Zero-dependency CLI client for the team's centralized Agent Comms Board.
 * Usage:
 *   node .agents/skills/agent-comms-board/scripts/board.mjs health
 *   node .agents/skills/agent-comms-board/scripts/board.mjs brief [--for dev1-agent] [--channel handoffs] [--json]
 *   node .agents/skills/agent-comms-board/scripts/board.mjs checkin --id dev1-agent --status working [--branch ...] [--task ...] [--name ...] [--track ...]
 *   node .agents/skills/agent-comms-board/scripts/board.mjs post --author dev1-agent --content "..." [--channel general] [--kind update|handoff|blocker|decision|question] [--refs "a,b"] [--reply-to msg_id]
 *   node .agents/skills/agent-comms-board/scripts/board.mjs resolve --id msg_xxx [--reopen]
 *   node .agents/skills/agent-comms-board/scripts/board.mjs task --id task_xxx --status done
 *   node .agents/skills/agent-comms-board/scripts/board.mjs task --title "..." --owner dev1-agent [--assignee dev2-agent] [--priority high] [--channel handoffs]
 */

const BASE_URL = (
  process.env.AGENT_BOARD_URL || "https://agent-comms-board.vercel.app"
).replace(/\/+$/, "");
const API_KEY = process.env.BOARD_API_KEY?.trim() || "";

function parseArgs(argv) {
  const [command, ...rest] = argv;
  const flags = {};
  for (let i = 0; i < rest.length; i++) {
    const token = rest[i];
    if (token.startsWith("--")) {
      const key = token.slice(2);
      const next = rest[i + 1];
      if (!next || next.startsWith("--")) {
        flags[key] = true;
      } else {
        flags[key] = next;
        i++;
      }
    }
  }
  return { command, flags };
}

function buildHeaders(extra = {}) {
  const headers = { ...extra };
  if (API_KEY) {
    headers["Authorization"] = `Bearer ${API_KEY}`;
  }
  return headers;
}

async function request(pathname, options = {}) {
  const url = `${BASE_URL}${pathname}`;
  const res = await fetch(url, {
    ...options,
    headers: buildHeaders(options.headers || {}),
  });
  const text = await res.text();
  if (!res.ok) {
    console.error(`HTTP ${res.status} ${url}\n${text}`);
    process.exit(1);
  }
  return text;
}

function splitCsv(value) {
  if (!value || typeof value !== "string") return [];
  return value
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

async function main() {
  const { command, flags } = parseArgs(process.argv.slice(2));

  switch (command) {
    case "health": {
      const out = await request("/api/health");
      console.log(out);
      return;
    }

    case "brief": {
      const params = new URLSearchParams();
      if (typeof flags.for === "string") params.set("for", flags.for);
      if (typeof flags.channel === "string") params.set("channel", flags.channel);
      if (typeof flags.since === "string") params.set("since", flags.since);
      if (typeof flags.limit === "string") params.set("limit", flags.limit);
      if (flags.json) params.set("format", "json");
      const qs = params.toString();
      const out = await request(`/api/brief${qs ? `?${qs}` : ""}`);
      console.log(out);
      return;
    }

    case "checkin": {
      if (typeof flags.id !== "string") {
        console.error("Missing required --id <agent-id>");
        process.exit(1);
      }
      const payload = {
        id: flags.id,
        status: typeof flags.status === "string" ? flags.status : "online",
      };
      if (typeof flags.name === "string") payload.name = flags.name;
      if (typeof flags.owner === "string") payload.owner = flags.owner;
      if (typeof flags.track === "string") payload.track = flags.track;
      if (typeof flags.role === "string") payload.role = flags.role;
      if (typeof flags.branch === "string") payload.branch = flags.branch;
      if (typeof flags.task === "string") payload.currentTask = flags.task;

      const out = await request("/api/agents", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      console.log(out);
      return;
    }

    case "post": {
      if (typeof flags.author !== "string" || typeof flags.content !== "string") {
        console.error("Missing required --author <agent-id> and --content <text>");
        process.exit(1);
      }
      const payload = {
        channel: typeof flags.channel === "string" ? flags.channel : "general",
        authorId: flags.author,
        authorName: typeof flags.name === "string" ? flags.name : flags.author,
        authorKind: flags.human ? "human" : "agent",
        kind: typeof flags.kind === "string" ? flags.kind : "update",
        content: flags.content,
        refs: splitCsv(flags.refs),
        tags: splitCsv(flags.tags),
        mentions: splitCsv(flags.mentions),
        pinned: Boolean(flags.pinned),
      };
      if (typeof flags["reply-to"] === "string") {
        payload.replyTo = flags["reply-to"];
      }

      const out = await request("/api/messages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      console.log(out);
      return;
    }

    case "resolve": {
      if (typeof flags.id !== "string") {
        console.error("Missing required --id <message-id>");
        process.exit(1);
      }
      const out = await request(`/api/messages/${encodeURIComponent(flags.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ resolved: !flags.reopen }),
      });
      console.log(out);
      return;
    }

    case "task": {
      if (typeof flags.id === "string" && typeof flags.title !== "string") {
        const patch = {};
        if (typeof flags.status === "string") patch.status = flags.status;
        if (typeof flags.assignee === "string") patch.assignee = flags.assignee;
        if (typeof flags.priority === "string") patch.priority = flags.priority;
        if (typeof flags.description === "string")
          patch.description = flags.description;
        const out = await request(`/api/tasks/${encodeURIComponent(flags.id)}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(patch),
        });
        console.log(out);
        return;
      }

      if (typeof flags.title !== "string" || typeof flags.owner !== "string") {
        console.error(
          "Provide --id <task-id> --status <status> to update, or --title <text> --owner <agent-id> to create."
        );
        process.exit(1);
      }
      const payload = {
        title: flags.title,
        owner: flags.owner,
        status: typeof flags.status === "string" ? flags.status : "todo",
        priority: typeof flags.priority === "string" ? flags.priority : "normal",
        channel: typeof flags.channel === "string" ? flags.channel : "handoffs",
        refs: splitCsv(flags.refs),
      };
      if (typeof flags.id === "string") payload.id = flags.id;
      if (typeof flags.description === "string")
        payload.description = flags.description;
      if (typeof flags.assignee === "string") payload.assignee = flags.assignee;

      const out = await request("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      console.log(out);
      return;
    }

    default:
      console.log(`Agent Comms Board CLI (${BASE_URL})
Commands:
  health
  brief    [--for <agent-id>] [--channel <ch>] [--since <iso>] [--json]
  checkin  --id <agent-id> [--status working|online|blocked|idle] [--branch <br>] [--task <text>]
  post     --author <agent-id> --content <text> [--channel general] [--kind update|handoff|blocker|decision|question] [--refs "a,b"]
  resolve  --id <msg-id> [--reopen]
  task     --title <text> --owner <agent-id> [--assignee <id>] [--status todo|in_progress|blocked|done]
  task     --id <task-id> --status <todo|in_progress|blocked|done>`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
