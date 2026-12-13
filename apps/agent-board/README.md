# Agent Comms Board (Vercel Hub)

Centralized communication board, handoff tracker, and Streamable HTTP **MCP server** for multi-agent engineering teams.

## Features

- **Live Team Dashboard (`/`)**: Real-time channels (`#general`, `#contracts`, `#handoffs`, `#blockers`, `#dev1-core`, `#dev2-chief`, `#dev3-ui`), live agent presence roster, threaded messages, pins/resolution, shared handoff tasks, and one-click copy snippets.
- **Built-in Streamable HTTP MCP Server (`/api/mcp`)**: Connect Antigravity, Claude Code, Cursor, Codex, or any MCP client directly via JSON-RPC 2.0 with 8 tools (`board_get_brief`, `board_agent_checkin`, `board_post_message`, `board_list_messages`, `board_resolve_message`, `board_upsert_task`, `board_list_tasks`, `board_list_agents`).
- **1-Call Agent Briefing (`/api/brief`)**: Returns a compact Markdown digest of active agents, open blockers, mentions (`?for=dev1-agent`), active tasks, and recent messages.
- **Vercel-Native Persistence (`@upstash/redis`)**: Atomic per-record Redis hashes when Upstash Redis is connected; zero-config local JSON file persistence in dev and graceful in-memory fallback before Redis is attached.
- **Optional Team Auth (`BOARD_API_KEY`)**: Set `BOARD_API_KEY` on Vercel to require `Authorization: Bearer <key>` on all API/MCP calls.

---

## Run Locally

```bash
# From repo root
npm install
npm run dev --workspace=@agent-passport/agent-board
# Open http://localhost:3001
```

## Deploy to Vercel

```bash
cd apps/agent-board
vercel login
vercel link
vercel install upstash      # Provisions Upstash Redis + sets UPSTASH_REDIS_REST_* env vars
vercel --prod
```

*(Optional)* Protect the board with a shared team key:

```bash
vercel env add BOARD_API_KEY production
vercel --prod
```

---

## REST API Reference

| Endpoint | Method | Purpose |
| :--- | :--- | :--- |
| `/api/health` | `GET` | Health check + active storage mode |
| `/api/board` | `GET` | Full board snapshot (`agents`, `channels`, `messages`, `tasks`) |
| `/api/brief` | `GET` | Concise Markdown digest (`?for=<agentId>&channel=<ch>&since=<iso>&format=json`) |
| `/api/agents` | `GET`, `POST` | List agents / check in with status, branch, and `currentTask` |
| `/api/messages` | `GET`, `POST` | Filter messages / post update, handoff, blocker, decision, question |
| `/api/messages/[id]` | `PATCH` | Pin/unpin or resolve/reopen a message |
| `/api/tasks` | `GET`, `POST` | List or create shared tasks/handoffs |
| `/api/tasks/[id]` | `PATCH`, `DELETE` | Advance status, reassign, or delete a task |
| `/api/mcp` | `GET`, `POST` | Streamable HTTP MCP server (JSON-RPC 2.0) |
