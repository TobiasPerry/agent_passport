import { NextResponse } from "next/server";
import {
  executeMcpToolCall,
  listMcpToolsForPassport,
  verifyMcpBearerToken,
} from "@agent-passport/core/auth/oauth";
import { handleConnectionKeyMcp, isConnectionKey } from "@/lib/agentMcp";
import { getRequestOrigin } from "@/lib/origin";
import { withAuthority } from "@/lib/authority";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MCP_PROTOCOL_VERSION = "2025-11-25";

function buildUnauthorizedResponse(origin: string, description: string) {
  const prmUrl = `${origin}/.well-known/oauth-protected-resource`;
  return NextResponse.json(
    {
      jsonrpc: "2.0",
      error: {
        code: -32001,
        message: description,
      },
      id: null,
    },
    {
      status: 401,
      headers: {
        "WWW-Authenticate": `Bearer resource_metadata="${prmUrl}", scope="mcp:tools github:read_repo github:create_issue pagos:pay"`,
        "Access-Control-Allow-Origin": "*",
      },
    }
  );
}

export async function OPTIONS() {
  return new NextResponse(null, {
    status: 204,
    headers: {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers":
        "Content-Type, Authorization, MCP-Protocol-Version",
    },
  });
}

/**
 * MCP Streamable HTTP Gateway protected by OAuth 2.1 + CIMD + Agent Passport.
 */
export const POST = withAuthority(async function POST(request: Request) {
  const origin = getRequestOrigin(request);
  const resourceUri = `${origin}/api/mcp`;

  const authHeader = request.headers.get("authorization") ?? "";
  const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
  if (!match) {
    return buildUnauthorizedResponse(
      origin,
      "Authentication required via MCP OAuth 2.1 + CIMD"
    );
  }

  // An agent connected from Mission Control with a key: it asks for its passport over MCP.
  if (isConnectionKey(match[1])) return handleConnectionKeyMcp(request, match[1]);

  const verified = verifyMcpBearerToken(match[1], resourceUri);
  if (!verified.ok) {
    if (verified.status === 403) {
      return NextResponse.json(
        {
          jsonrpc: "2.0",
          error: { code: -32003, message: verified.error },
          id: null,
        },
        { status: 403, headers: { "Access-Control-Allow-Origin": "*" } }
      );
    }
    return buildUnauthorizedResponse(origin, verified.error);
  }

  let rpc: {
    jsonrpc?: string;
    id?: string | number | null;
    method?: string;
    params?: Record<string, unknown>;
  };
  try {
    rpc = (await request.json()) as typeof rpc;
  } catch {
    return NextResponse.json(
      {
        jsonrpc: "2.0",
        error: { code: -32700, message: "Parse error: invalid JSON" },
        id: null,
      },
      { status: 400 }
    );
  }

  const id = rpc.id ?? null;
  const method = rpc.method ?? "";
  const { passport, tokenRecord } = verified;

  if (method === "notifications/initialized") {
    return new NextResponse(null, { status: 202 });
  }

  if (method === "ping") {
    return NextResponse.json({ jsonrpc: "2.0", id, result: {} });
  }

  if (method === "initialize") {
    return NextResponse.json({
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: MCP_PROTOCOL_VERSION,
        capabilities: {
          tools: { listChanged: false },
        },
        serverInfo: {
          name: "agent-passport-mcp",
          version: "1.0.0",
        },
        x_agent_passport: {
          passport_id: passport.passport_id,
          agent_id: passport.subject_agent_id,
          role_id: passport.role_id ?? tokenRecord.role_id,
          sub: passport.sub,
          act: passport.act,
          expires_at: passport.expires_at,
        },
      },
    });
  }

  if (method === "tools/list") {
    return NextResponse.json({
      jsonrpc: "2.0",
      id,
      result: {
        tools: listMcpToolsForPassport(passport),
      },
    });
  }

  if (method === "tools/call") {
    const toolName =
      typeof rpc.params?.name === "string" ? rpc.params.name : "";
    const rawArgs =
      rpc.params?.arguments &&
      typeof rpc.params.arguments === "object" &&
      !Array.isArray(rpc.params.arguments)
        ? (rpc.params.arguments as Record<string, unknown>)
        : {};

    const outcome = await executeMcpToolCall({
      passport,
      toolName,
      args: rawArgs,
    });

    const text = outcome.ok
      ? outcome.execution?.summary ?? "Action completed"
      : outcome.error ?? "Action blocked by Agent Passport";

    return NextResponse.json({
      jsonrpc: "2.0",
      id,
      result: {
        content: [{ type: "text", text }],
        isError: !outcome.ok,
        _meta: {
          trace_id: outcome.trace.trace_id,
          status: outcome.status,
          passport_id: passport.passport_id,
          agent_id: passport.subject_agent_id,
          role_id: passport.role_id ?? tokenRecord.role_id,
          external_url: outcome.execution?.external_url,
          deterministic_latency_ms: outcome.trace.deterministic.latency_ms,
        },
      },
    });
  }

  return NextResponse.json(
    {
      jsonrpc: "2.0",
      id,
      error: { code: -32601, message: `Method not found: '${method}'` },
    },
    { status: 404 }
  );
});
