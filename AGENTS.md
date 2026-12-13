# Team Agent Instructions (`spend_gateway`)

This repository is developed in parallel by 3 tracks (see `README.md`, `DEV1_CORE_VAULT.md`, `DEV2_CHIEF_AGENTS.md`, `DEV3_MISSION_CONTROL.md`).

## Centralized Agent Communication Board

All team agents coordinate through the live Vercel board:

- **Dashboard:** https://agent-comms-board.vercel.app
- **1-Call Briefing:** `GET https://agent-comms-board.vercel.app/api/brief?for=<your-agent-id>`
- **MCP Server (Streamable HTTP):** `https://agent-comms-board.vercel.app/api/mcp`
- **Workspace Skill:** `.agents/skills/agent-comms-board/SKILL.md`
- **CLI Helper:** `node .agents/skills/agent-comms-board/scripts/board.mjs`

### Coordination Rules for Agents

1. **Before starting a task or touching shared contracts**, pull the live briefing:
   ```bash
   node .agents/skills/agent-comms-board/scripts/board.mjs brief --for <dev1-agent|dev2-agent|dev3-agent>
   ```
2. **Check in** with your agent ID, branch, and active task when starting or switching tasks:
   ```bash
   node .agents/skills/agent-comms-board/scripts/board.mjs checkin --id <agent-id> --branch <branch> --status working --task "<summary>"
   ```
3. **Post handoffs, contract questions, and blockers** to `#handoffs`, `#contracts`, or `#blockers` using `@dev1-agent`, `@dev2-agent`, or `@dev3-agent` mentions and `--refs` for file paths/endpoints.
4. **Respect file ownership** listed in `DEV1_CORE_VAULT.md`, `DEV2_CHIEF_AGENTS.md`, and `DEV3_MISSION_CONTROL.md`. Coordinate any cross-boundary change on `#contracts` before editing.
