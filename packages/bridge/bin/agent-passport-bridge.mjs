#!/usr/bin/env node

import { spawn } from "node:child_process";
import crypto from "node:crypto";
import http from "node:http";
import process from "node:process";
import readline from "node:readline";

const VERSION = "0.1.0";
const DEFAULT_PROTOCOL_VERSION = "2025-03-26";
const MAX_HTTP_BODY_BYTES = 2 * 1024 * 1024;
const DEFAULT_WRAP_TIMEOUT_MS = 30_000;

function printHelp() {
  process.stdout.write(`agent-passport-bridge v${VERSION}
Zero-dependency local stdio <-> Streamable HTTP MCP bridge for Agent Passport.

USAGE:
  agent-passport-bridge connect --url <mcp-url> --token <bearer-token>
  agent-passport-bridge wrap [--port 0] [--id local-fs] -- <cmd> [args...]
  agent-passport-bridge --help

SUBCOMMANDS:
  connect
    Bridges a stdio-only MCP host (Claude Desktop, Cursor, Claude Code) to
    Agent Passport's remote Streamable HTTP /api/mcp endpoint.

    Options:
      --url <url>       Remote MCP endpoint (or env PASSPORT_MCP_URL)
      --token <token>   Bearer access token (or env PASSPORT_MCP_TOKEN)
      --timeout <ms>    Per-request HTTP timeout in ms (default: 30000)

  wrap
    Spawns any local stdio MCP server and exposes an authenticated loopback
    Streamable HTTP endpoint (127.0.0.1:<port>/mcp) so Agent Passport's Vault
    can govern and proxy its tools with policy, approvals, and audit trails.

    Options:
      --port <port>     Loopback TCP port (default: 0 = ephemeral)
      --id <id>         Upstream ID label for Vault registration (default: local-mcp)
      --token <token>   Optional custom Bearer token (default: generated ap_bridge_...)
      --timeout <ms>    Per-RPC child response timeout in ms (default: 30000)

EXAMPLES:
  1. Cursor (.cursor/mcp.json):
     {
       "mcpServers": {
         "agent-passport": {
           "command": "npx",
           "args": [
             "-y", "@agent-passport/bridge", "connect",
             "--url", "http://localhost:3000/api/mcp",
             "--token", "ap_mcp_your_token_here"
           ]
         }
       }
     }

  2. Claude Desktop (claude_desktop_config.json):
     {
       "mcpServers": {
         "agent-passport": {
           "command": "agent-passport-bridge",
           "args": ["connect"],
           "env": {
             "PASSPORT_MCP_URL": "http://localhost:3000/api/mcp",
             "PASSPORT_MCP_TOKEN": "ap_mcp_your_token_here"
           }
         }
       }
     }

  3. Claude Code:
     claude mcp add agent-passport -- \\
       agent-passport-bridge connect \\
       --url http://localhost:3000/api/mcp \\
       --token ap_mcp_your_token_here

  4. Wrap a local stdio MCP server behind Agent Passport's Vault:
     agent-passport-bridge wrap --id local-fs -- \\
       npx -y @modelcontextprotocol/server-filesystem .
`);
}

function logErr(msg) {
  process.stderr.write(`[agent-passport-bridge] ${msg}\n`);
}

function parseFlagValue(args, idx, flagName) {
  const token = args[idx];
  const eqIdx = token.indexOf("=");
  if (eqIdx >= 0) {
    return { value: token.slice(eqIdx + 1), consumed: 1 };
  }
  const next = args[idx + 1];
  if (next === undefined) {
    throw new Error(`Missing value for ${flagName}`);
  }
  return { value: next, consumed: 2 };
}

function writeJsonLine(obj) {
  process.stdout.write(`${JSON.stringify(obj)}\n`);
}

function parseSseEventBlock(block) {
  const dataLines = [];
  for (const rawLine of block.split(/\r?\n/)) {
    if (!rawLine || rawLine.startsWith(":")) continue;
    if (rawLine.startsWith("data:")) {
      const rest = rawLine.slice(5);
      dataLines.push(rest.startsWith(" ") ? rest.slice(1) : rest);
    }
  }
  return dataLines.join("\n").trim();
}

function emitParsedJsonRpc(payload) {
  if (!payload || payload === "[DONE]") return;
  let parsed;
  try {
    parsed = JSON.parse(payload);
  } catch (err) {
    logErr(`Ignoring non-JSON SSE/HTTP payload: ${err instanceof Error ? err.message : String(err)}`);
    return;
  }
  if (Array.isArray(parsed)) {
    for (const item of parsed) {
      if (item && typeof item === "object") {
        writeJsonLine(item);
      }
    }
  } else if (parsed && typeof parsed === "object") {
    writeJsonLine(parsed);
  }
}

async function streamSseToStdout(res) {
  if (!res.body) {
    const text = await res.text();
    for (const block of text.split(/\r?\n\r?\n/)) {
      const data = parseSseEventBlock(block);
      if (data) emitParsedJsonRpc(data);
    }
    return;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder("utf-8");
  let buffer = "";

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        buffer += decoder.decode(value, { stream: true });
        const blocks = buffer.split(/\r?\n\r?\n/);
        buffer = blocks.pop() ?? "";
        for (const block of blocks) {
          const data = parseSseEventBlock(block);
          if (data) emitParsedJsonRpc(data);
        }
      }
    }
    buffer += decoder.decode();
    if (buffer.trim()) {
      for (const block of buffer.split(/\r?\n\r?\n/)) {
        const data = parseSseEventBlock(block);
        if (data) emitParsedJsonRpc(data);
      }
    }
  } finally {
    reader.releaseLock();
  }
}

async function runConnect(args) {
  let url = process.env.PASSPORT_MCP_URL?.trim() || "";
  let token = process.env.PASSPORT_MCP_TOKEN?.trim() || "";
  let timeoutMs = DEFAULT_WRAP_TIMEOUT_MS;

  for (let i = 0; i < args.length; ) {
    const arg = args[i];
    if (arg === "--help" || arg === "-h") {
      printHelp();
      return;
    } else if (arg === "--url" || arg.startsWith("--url=")) {
      const { value, consumed } = parseFlagValue(args, i, "--url");
      url = value.trim();
      i += consumed;
    } else if (arg === "--token" || arg.startsWith("--token=")) {
      const { value, consumed } = parseFlagValue(args, i, "--token");
      token = value.trim();
      i += consumed;
    } else if (arg === "--timeout" || arg.startsWith("--timeout=")) {
      const { value, consumed } = parseFlagValue(args, i, "--timeout");
      const n = Number(value);
      if (!Number.isFinite(n) || n <= 0) {
        throw new Error(`Invalid --timeout value '${value}'`);
      }
      timeoutMs = Math.floor(n);
      i += consumed;
    } else {
      throw new Error(`Unknown option for connect: '${arg}'`);
    }
  }

  if (!url) {
    throw new Error("Missing --url (or PASSPORT_MCP_URL env var)");
  }
  try {
    const parsedUrl = new URL(url);
    if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
      throw new Error("URL must use http:// or https://");
    }
  } catch (err) {
    throw new Error(`Invalid --url '${url}': ${err instanceof Error ? err.message : String(err)}`);
  }

  if (!token) {
    throw new Error("Missing --token (or PASSPORT_MCP_TOKEN env var)");
  }

  let mcpSessionId = "";
  let protocolVersion = DEFAULT_PROTOCOL_VERSION;
  const inflight = new Set();

  const forwardLine = async (rawLine) => {
    const trimmed = rawLine.trim();
    if (!trimmed) return;

    let msg;
    try {
      msg = JSON.parse(trimmed);
    } catch {
      logErr("Received invalid JSON on stdin");
      writeJsonLine({
        jsonrpc: "2.0",
        id: null,
        error: { code: -32700, message: "Parse error: invalid JSON" },
      });
      return;
    }

    const hasId =
      msg &&
      typeof msg === "object" &&
      !Array.isArray(msg) &&
      Object.prototype.hasOwnProperty.call(msg, "id") &&
      msg.id !== undefined;

    if (
      msg &&
      typeof msg === "object" &&
      msg.method === "initialize" &&
      typeof msg.params?.protocolVersion === "string" &&
      msg.params.protocolVersion.trim()
    ) {
      protocolVersion = msg.params.protocolVersion.trim();
    }

    const headers = {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      Authorization: token.toLowerCase().startsWith("bearer ") ? token : `Bearer ${token}`,
      "MCP-Protocol-Version": protocolVersion,
      "User-Agent": `agent-passport-bridge/${VERSION}`,
    };
    if (mcpSessionId) {
      headers["Mcp-Session-Id"] = mcpSessionId;
    }

    try {
      const res = await fetch(url, {
        method: "POST",
        headers,
        body: JSON.stringify(msg),
        signal: AbortSignal.timeout(timeoutMs),
      });

      const returnedSession = res.headers.get("mcp-session-id")?.trim();
      if (returnedSession) {
        mcpSessionId = returnedSession;
      }

      if (res.status === 202 || res.status === 204) {
        if (res.body) {
          await res.body.cancel().catch(() => {});
        }
        return;
      }

      const contentType = (res.headers.get("content-type") ?? "").toLowerCase();

      if (!res.ok) {
        const errText = await res.text().catch(() => "");
        logErr(`Remote MCP HTTP ${res.status}: ${errText.slice(0, 300)}`);
        if (hasId) {
          // If server returned a valid JSON-RPC error object, relay it verbatim
          try {
            const parsedErr = JSON.parse(errText);
            if (parsedErr && typeof parsedErr === "object" && parsedErr.error) {
              writeJsonLine({
                jsonrpc: "2.0",
                id: msg.id,
                error: parsedErr.error,
              });
              return;
            }
          } catch {
            // fall through to synthesized JSON-RPC error
          }
          writeJsonLine({
            jsonrpc: "2.0",
            id: msg.id,
            error: {
              code: res.status === 401 ? -32001 : res.status === 403 ? -32003 : -32000,
              message: `Remote MCP endpoint returned HTTP ${res.status}`,
            },
          });
        }
        return;
      }

      if (contentType.includes("text/event-stream")) {
        await streamSseToStdout(res);
      } else {
        const text = await res.text();
        if (text.trim()) {
          emitParsedJsonRpc(text.trim());
        }
      }
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      logErr(`Transport error calling ${url}: ${errMsg}`);
      if (hasId) {
        writeJsonLine({
          jsonrpc: "2.0",
          id: msg.id,
          error: {
            code: -32000,
            message: `Bridge transport error: ${errMsg}`,
          },
        });
      }
    }
  };

  const rl = readline.createInterface({
    input: process.stdin,
    crlfDelay: Infinity,
  });

  rl.on("line", (line) => {
    const p = forwardLine(line).finally(() => {
      inflight.delete(p);
    });
    inflight.add(p);
  });

  await new Promise((resolve) => {
    rl.once("close", resolve);
  });

  if (inflight.size > 0) {
    await Promise.allSettled(Array.from(inflight));
  }
}

function timingSafeBearerEquals(authHeader, expectedToken) {
  const match = /^Bearer\s+(.+)$/i.exec((authHeader || "").trim());
  if (!match) return false;
  const providedBuf = Buffer.from(match[1].trim(), "utf8");
  const expectedBuf = Buffer.from(expectedToken, "utf8");
  if (providedBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(providedBuf, expectedBuf);
}

function readHttpBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on("data", (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error(`Request body exceeded ${maxBytes} bytes`));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.once("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.once("error", reject);
  });
}

async function runWrap(args) {
  const dashDashIdx = args.indexOf("--");
  const flagArgs = dashDashIdx >= 0 ? args.slice(0, dashDashIdx) : args;
  const cmdArgs = dashDashIdx >= 0 ? args.slice(dashDashIdx + 1) : [];

  let port = 0;
  let id = "local-mcp";
  let token = `ap_bridge_${crypto.randomBytes(24).toString("base64url")}`;
  let timeoutMs = DEFAULT_WRAP_TIMEOUT_MS;

  for (let i = 0; i < flagArgs.length; ) {
    const arg = flagArgs[i];
    if (arg === "--help" || arg === "-h") {
      printHelp();
      return;
    } else if (arg === "--port" || arg.startsWith("--port=")) {
      const { value, consumed } = parseFlagValue(flagArgs, i, "--port");
      const n = Number(value);
      if (!Number.isInteger(n) || n < 0 || n > 65535) {
        throw new Error(`Invalid --port value '${value}'`);
      }
      port = n;
      i += consumed;
    } else if (arg === "--id" || arg.startsWith("--id=")) {
      const { value, consumed } = parseFlagValue(flagArgs, i, "--id");
      const cleaned = value.trim();
      if (!cleaned) throw new Error("--id must be non-empty");
      id = cleaned;
      i += consumed;
    } else if (arg === "--token" || arg.startsWith("--token=")) {
      const { value, consumed } = parseFlagValue(flagArgs, i, "--token");
      const cleaned = value.trim();
      if (!cleaned) throw new Error("--token must be non-empty");
      token = cleaned;
      i += consumed;
    } else if (arg === "--timeout" || arg.startsWith("--timeout=")) {
      const { value, consumed } = parseFlagValue(flagArgs, i, "--timeout");
      const n = Number(value);
      if (!Number.isFinite(n) || n <= 0) {
        throw new Error(`Invalid --timeout value '${value}'`);
      }
      timeoutMs = Math.floor(n);
      i += consumed;
    } else {
      throw new Error(`Unknown option for wrap: '${arg}' (put child command after '--')`);
    }
  }

  if (cmdArgs.length === 0) {
    throw new Error(
      "Missing child stdio MCP command. Example: agent-passport-bridge wrap --id local-fs -- npx -y @modelcontextprotocol/server-filesystem ."
    );
  }

  const [childCmd, ...childParams] = cmdArgs;
  const child = spawn(childCmd, childParams, {
    stdio: ["pipe", "pipe", "inherit"],
    env: process.env,
  });

  let childAlive = true;
  let internalIdSeq = 1;
  /** @type {Map<number, { originalId: unknown, resolve: (val: unknown) => void, reject: (err: Error) => void, timer: NodeJS.Timeout }>} */
  const pending = new Map();
  const activeSessions = new Set();

  const rejectAllPending = (reason) => {
    for (const [reqId, entry] of pending.entries()) {
      clearTimeout(entry.timer);
      entry.reject(new Error(reason));
      pending.delete(reqId);
    }
  };

  child.once("error", (err) => {
    childAlive = false;
    logErr(`Child process failed to start: ${err.message}`);
    rejectAllPending(`Child MCP process error: ${err.message}`);
  });

  child.once("exit", (code, signal) => {
    childAlive = false;
    const detail = signal ? `signal ${signal}` : `code ${code}`;
    logErr(`Child stdio MCP server exited (${detail})`);
    rejectAllPending(`Child MCP process exited (${detail})`);
  });

  const childRl = readline.createInterface({
    input: child.stdout,
    crlfDelay: Infinity,
  });

  childRl.on("line", (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let msg;
    try {
      msg = JSON.parse(trimmed);
    } catch {
      logErr(`Ignoring non-JSON line from child stdout: ${trimmed.slice(0, 120)}`);
      return;
    }

    if (!msg || typeof msg !== "object" || Array.isArray(msg)) return;
    const key = typeof msg.id === "number" ? msg.id : Number(msg.id);
    if (Number.isInteger(key) && pending.has(key)) {
      const entry = pending.get(key);
      pending.delete(key);
      clearTimeout(entry.timer);
      entry.resolve({
        ...msg,
        id: entry.originalId,
      });
    }
  });

  const sendToChildRequest = (rpc) => {
    if (!childAlive || !child.stdin || child.stdin.destroyed) {
      return Promise.reject(new Error("Wrapped stdio MCP child process is not running"));
    }

    const internalId = internalIdSeq++;
    const originalId = rpc.id;
    const payload = JSON.stringify({ ...rpc, id: internalId });

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(internalId);
        reject(new Error(`Timed out after ${timeoutMs}ms waiting for child MCP response`));
      }, timeoutMs);

      pending.set(internalId, { originalId, resolve, reject, timer });
      child.stdin.write(`${payload}\n`, (err) => {
        if (err) {
          clearTimeout(timer);
          pending.delete(internalId);
          reject(err);
        }
      });
    });
  };

  const sendToChildNotification = (rpc) => {
    if (!childAlive || !child.stdin || child.stdin.destroyed) {
      throw new Error("Wrapped stdio MCP child process is not running");
    }
    child.stdin.write(`${JSON.stringify(rpc)}\n`);
  };

  const server = http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url || "/", "http://127.0.0.1");

    if (req.method === "OPTIONS" && reqUrl.pathname === "/mcp") {
      res.writeHead(204, {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "POST, DELETE, OPTIONS",
        "Access-Control-Allow-Headers":
          "Content-Type, Authorization, MCP-Protocol-Version, Mcp-Session-Id",
      });
      res.end();
      return;
    }

    if (req.method === "GET" && reqUrl.pathname === "/health") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: childAlive, id, child_alive: childAlive }));
      return;
    }

    if (reqUrl.pathname !== "/mcp") {
      res.writeHead(404, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Not found (use POST /mcp)" }));
      return;
    }

    if (!timingSafeBearerEquals(req.headers.authorization, token)) {
      res.writeHead(401, {
        "Content-Type": "application/json",
        "WWW-Authenticate": 'Bearer realm="agent-passport-bridge"',
      });
      res.end(
        JSON.stringify({
          jsonrpc: "2.0",
          id: null,
          error: {
            code: -32001,
            message: "Unauthorized: valid Bearer token required",
          },
        })
      );
      return;
    }

    if (req.method === "DELETE") {
      const sid = String(req.headers["mcp-session-id"] || "").trim();
      if (sid) activeSessions.delete(sid);
      res.writeHead(204);
      res.end();
      return;
    }

    if (req.method !== "POST") {
      res.writeHead(405, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Method not allowed (use POST /mcp)" }));
      return;
    }

    let rawBody;
    try {
      rawBody = await readHttpBody(req, MAX_HTTP_BODY_BYTES);
    } catch (err) {
      res.writeHead(413, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          jsonrpc: "2.0",
          id: null,
          error: {
            code: -32000,
            message: err instanceof Error ? err.message : "Body read error",
          },
        })
      );
      return;
    }

    let rpc;
    try {
      rpc = JSON.parse(rawBody);
    } catch {
      res.writeHead(400, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          jsonrpc: "2.0",
          id: null,
          error: { code: -32700, message: "Parse error: invalid JSON" },
        })
      );
      return;
    }

    if (!rpc || typeof rpc !== "object" || Array.isArray(rpc)) {
      res.writeHead(400, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          jsonrpc: "2.0",
          id: null,
          error: { code: -32600, message: "Invalid JSON-RPC request object" },
        })
      );
      return;
    }

    const hasId =
      Object.prototype.hasOwnProperty.call(rpc, "id") && rpc.id !== undefined;

    if (!hasId) {
      try {
        sendToChildNotification(rpc);
        res.writeHead(202);
        res.end();
      } catch (err) {
        res.writeHead(502, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            jsonrpc: "2.0",
            id: null,
            error: {
              code: -32000,
              message: err instanceof Error ? err.message : "Failed to forward notification",
            },
          })
        );
      }
      return;
    }

    try {
      const responseObj = await sendToChildRequest(rpc);
      const responseHeaders = {
        "Content-Type": "application/json",
      };
      if (rpc.method === "initialize") {
        const sessionId = `ap_sess_${crypto.randomUUID()}`;
        activeSessions.add(sessionId);
        responseHeaders["Mcp-Session-Id"] = sessionId;
      } else {
        const incomingSession = String(req.headers["mcp-session-id"] || "").trim();
        if (incomingSession && activeSessions.has(incomingSession)) {
          responseHeaders["Mcp-Session-Id"] = incomingSession;
        }
      }
      res.writeHead(200, responseHeaders);
      res.end(JSON.stringify(responseObj));
    } catch (err) {
      res.writeHead(502, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          jsonrpc: "2.0",
          id: rpc.id,
          error: {
            code: -32000,
            message: err instanceof Error ? err.message : "Child MCP error",
          },
        })
      );
    }
  });

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", resolve);
  });

  const addr = server.address();
  const actualPort = typeof addr === "object" && addr ? addr.port : port;
  const endpointUrl = `http://127.0.0.1:${actualPort}/mcp`;

  process.stdout.write(`
Agent Passport Local MCP Bridge (wrap mode)
-------------------------------------------
Upstream ID:   ${id}
Wrapped Cmd:   ${cmdArgs.join(" ")}
Vault URL:     ${endpointUrl}
Auth Header:   Authorization: Bearer ${token}
Health Check:  http://127.0.0.1:${actualPort}/health

Register in Agent Passport Vault (UI -> Access Keys Vault -> Add MCP Server):
  upstream_id:      ${id}
  url:              ${endpointUrl}
  auth_header_name: Authorization
  auth_header:      Bearer ${token}
-------------------------------------------
`);

  const shutdown = () => {
    logErr("Shutting down bridge...");
    rejectAllPending("Bridge shutting down");
    server.close(() => {
      if (childAlive) {
        child.kill("SIGTERM");
      }
      process.exit(0);
    });
    setTimeout(() => {
      if (childAlive) child.kill("SIGKILL");
      process.exit(0);
    }, 2000).unref();
  };

  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);

  // Keep process alive until child exits AND server closes, or signal received
  child.once("exit", () => {
    server.close(() => {
      process.exit(0);
    });
  });
}

async function main() {
  const argv = process.argv.slice(2);
  const cmd = argv[0];

  if (!cmd || cmd === "--help" || cmd === "-h" || cmd === "help") {
    printHelp();
    return;
  }

  if (cmd === "--version" || cmd === "-v") {
    process.stdout.write(`${VERSION}\n`);
    return;
  }

  if (cmd === "connect") {
    await runConnect(argv.slice(1));
    return;
  }

  if (cmd === "wrap") {
    await runWrap(argv.slice(1));
    return;
  }

  throw new Error(`Unknown subcommand '${cmd}'. Run with --help for usage.`);
}

main().catch((err) => {
  logErr(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
