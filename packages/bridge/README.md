# `@agent-passport/bridge`

Zero-dependency local `stdio` <-> Streamable HTTP MCP bridge CLI for **Agent Passport** (requires Node.js 22+).

It solves both sides of the local MCP gap:

1. **`connect`** — Bridges any `stdio`-only MCP host (**Claude Desktop**, **Cursor**, **Claude Code**) to Agent Passport's remote Streamable HTTP `/api/mcp` endpoint (supporting both `application/json` and `text/event-stream` SSE responses + `Mcp-Session-Id`).
2. **`wrap`** — Spawns any local `stdio` MCP server (such as `@modelcontextprotocol/server-filesystem`) and exposes an authenticated loopback Streamable HTTP endpoint (`127.0.0.1:<port>/mcp`) protected by a generated `ap_bridge_...` Bearer token so Agent Passport's Access Keys Vault can govern it with policy enforcement, approvals, and audit trails.

---

## Quick Start

### 1. Cursor (`.cursor/mcp.json`)

```json
{
  "mcpServers": {
    "agent-passport": {
      "command": "node",
      "args": [
        "packages/bridge/bin/agent-passport-bridge.mjs",
        "connect",
        "--url",
        "http://localhost:3000/api/mcp",
        "--token",
        "ap_mcp_your_token_here"
      ]
    }
  }
}
```

Or once installed / linked via npm workspaces (`agent-passport-bridge`):

```json
{
  "mcpServers": {
    "agent-passport": {
      "command": "npx",
      "args": ["-y", "@agent-passport/bridge", "connect"],
      "env": {
        "PASSPORT_MCP_URL": "http://localhost:3000/api/mcp",
        "PASSPORT_MCP_TOKEN": "ap_mcp_your_token_here"
      }
    }
  }
}
```

### 2. Claude Desktop (`claude_desktop_config.json`)

On macOS: `~/Library/Application Support/Claude/claude_desktop_config.json`

```json
{
  "mcpServers": {
    "agent-passport": {
      "command": "npx",
      "args": ["-y", "@agent-passport/bridge", "connect"],
      "env": {
        "PASSPORT_MCP_URL": "http://localhost:3000/api/mcp",
        "PASSPORT_MCP_TOKEN": "ap_mcp_your_token_here"
      }
    }
  }
}
```

### 3. Claude Code

```bash
claude mcp add agent-passport -- \
  npx -y @agent-passport/bridge connect \
  --url http://localhost:3000/api/mcp \
  --token ap_mcp_your_token_here
```

---

## Wrapping a Local `stdio` MCP Server Behind Agent Passport

Wrap any local `stdio` MCP server in 10 seconds:

```bash
node packages/bridge/bin/agent-passport-bridge.mjs wrap \
  --id local-fs \
  -- npx -y @modelcontextprotocol/server-filesystem .
```

The CLI binds strictly to `127.0.0.1`, generates a random Bearer token (`ap_bridge_<random>`), multiplexes concurrent JSON-RPC request IDs over child `stdin`/`stdout`, and prints the exact Vault registration details:

```text
Agent Passport Local MCP Bridge (wrap mode)
-------------------------------------------
Upstream ID:   local-fs
Wrapped Cmd:   npx -y @modelcontextprotocol/server-filesystem .
Vault URL:     http://127.0.0.1:54321/mcp
Auth Header:   Authorization: Bearer ap_bridge_...
Health Check:  http://127.0.0.1:54321/health
-------------------------------------------
```

Paste the **Vault URL** and **Auth Header** into **Agent Passport -> Access Keys Vault -> Add MCP Server** to govern the local server with per-tool allow/block lists, spend ceilings, human approvals, and tamper-evident audit logs.

---

## CLI Reference

```bash
agent-passport-bridge --help
agent-passport-bridge connect --url <url> --token <token> [--timeout 30000]
agent-passport-bridge wrap [--port 0] [--id local-fs] [--token <custom>] [--timeout 30000] -- <cmd> [args...]
```

### Environment Variables (`connect`)

| Variable | Description |
| --- | --- |
| `PASSPORT_MCP_URL` | Fallback URL when `--url` is omitted |
| `PASSPORT_MCP_TOKEN` | Fallback Bearer token when `--token` is omitted |

### Security Properties

- **Zero external runtime dependencies** — pure Node.js 22+ built-ins (`node:http`, `node:crypto`, `node:child_process`, `node:readline`).
- **Loopback-only binding** — `wrap` binds strictly to `127.0.0.1` and never exposes your local `stdio` server to the network.
- **Timing-safe Bearer auth** — `wrap` protects `POST /mcp` and `DELETE /mcp` with a 192-bit random token checked via `crypto.timingSafeEqual`.
- **Clean stdio separation** — `connect` writes ONLY valid newline-delimited JSON-RPC frames to `stdout`; all diagnostics go to `stderr`.
