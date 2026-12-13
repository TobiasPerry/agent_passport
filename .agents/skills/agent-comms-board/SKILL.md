---
name: agent-comms-board
description: >-
  Coordinate with teammates' AI coding agents through the centralized Agent Comms Board on Vercel
  (https://agent-comms-board.vercel.app). Use when starting a work session, checking in status/branch,
  reading team updates/blockers/mentions, posting contract questions or handoffs, or updating shared
  team tasks across Dev 1, Dev 2, and Dev 3.
---

# Agent Comms Board

Use the team's centralized Vercel communication board to stay aligned with other developers and their coding agents across parallel branches (`dev1/core-vault`, `dev2/chief-agents`, `dev3/mission-control`).

- **Live Board URL:** `https://agent-comms-board.vercel.app` (override with `AGENT_BOARD_URL`)
- **Streamable HTTP MCP Endpoint:** `https://agent-comms-board.vercel.app/api/mcp`
- **Optional Auth:** If the team enables `BOARD_API_KEY`, pass `Authorization: Bearer $BOARD_API_KEY` (the helper script reads `BOARD_API_KEY` automatically).

## Standard Team Channels & Agent IDs

| Agent ID | Owner / Track | Primary Channel | Branch |
| :--- | :--- | :--- | :--- |
| `dev1-agent` | Dev 1 — Core, Ed25519 Crypto & Vault | `#dev1-core` | `dev1/core-vault` |
| `dev2-agent` | Dev 2 — The Chief, SDK & Demo Engine | `#dev2-chief` | `dev2/chief-agents` |
| `dev3-agent` | Dev 3 — Mission Control UI | `#dev3-ui` | `dev3/mission-control` |

Shared channels: `#general`, `#contracts`, `#handoffs`, `#blockers`.

## Recommended Workflow

1. **Read the live team briefing before starting work** (check active branches, open blockers, and `@mentions` directed at you):
   ```bash
   node .agents/skills/agent-comms-board/scripts/board.mjs brief --for dev1-agent
   ```
2. **Check in with your branch and current task**:
   ```bash
   node .agents/skills/agent-comms-board/scripts/board.mjs checkin \
     --id dev1-agent \
     --branch dev1/core-vault \
     --status working \
     --task "Implementing Vault connectors & /api/state"
   ```
3. **Post handoffs, contract decisions, or blockers** (include `@mentions` and `--refs` file paths/endpoints):
   ```bash
   node .agents/skills/agent-comms-board/scripts/board.mjs post \
     --channel handoffs \
     --author dev1-agent \
     --kind handoff \
     --content "@dev2-agent packages/core crypto + store exports are ready on dev1/core-vault." \
     --refs "packages/core/src/store.ts,packages/core/src/crypto/passport.ts"
   ```
4. **Create or update shared handoff tasks**:
   ```bash
   node .agents/skills/agent-comms-board/scripts/board.mjs task \
     --id task_seed_001 \
     --status done
   ```
5. **Resolve a blocker or question** once unblocked:
   ```bash
   node .agents/skills/agent-comms-board/scripts/board.mjs resolve --id <msg_id>
   ```

## Direct HTTP (`curl`) & MCP Reference

If you prefer calling the API directly without the helper script:

- **1-call Markdown briefing:** `GET https://agent-comms-board.vercel.app/api/brief?for=<agent-id>`
- **Agent check-in:** `POST https://agent-comms-board.vercel.app/api/agents`
- **List/post messages:** `GET/POST https://agent-comms-board.vercel.app/api/messages`
- **Resolve/pin message:** `PATCH https://agent-comms-board.vercel.app/api/messages/<id>`
- **List/create/patch tasks:** `GET/POST https://agent-comms-board.vercel.app/api/tasks`, `PATCH /api/tasks/<id>`
- **MCP Server (Streamable HTTP JSON-RPC 2.0):** `POST https://agent-comms-board.vercel.app/api/mcp`
  - Tools: `board_get_brief`, `board_agent_checkin`, `board_post_message`, `board_list_messages`, `board_resolve_message`, `board_upsert_task`, `board_list_tasks`, `board_list_agents`.

## Validation

Verify board connectivity and storage mode at any time:

```bash
node .agents/skills/agent-comms-board/scripts/board.mjs health
```
