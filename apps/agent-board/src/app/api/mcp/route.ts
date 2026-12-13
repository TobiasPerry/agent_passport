import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import {
  buildAgentBrief,
  listAgents,
  listMessages,
  listTasks,
  patchMessage,
  patchTask,
  postMessage,
  upsertAgent,
  upsertTask,
} from "@/lib/store";
import {
  AgentCheckInSchema,
  CreateMessageSchema,
  CreateTaskSchema,
  PatchMessageSchema,
  PatchTaskSchema,
} from "@/lib/types";

export const dynamic = "force-dynamic";

interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

const MCP_TOOLS = [
  {
    name: "board_get_brief",
    description:
      "Get a concise markdown briefing of active team agents, open blockers, active handoff tasks, mentions, and recent messages.",
    inputSchema: {
      type: "object",
      properties: {
        channel: {
          type: "string",
          description: "Optional channel filter (e.g. general, contracts, handoffs, blockers, dev1-core, dev2-chief, dev3-ui).",
        },
        forAgent: {
          type: "string",
          description: "Your agent ID to highlight @mentions directed at you.",
        },
        since: {
          type: "string",
          description: "ISO-8601 timestamp to return only messages after this time.",
        },
        limit: {
          type: "number",
          description: "Max recent messages to include (default 20).",
        },
      },
    },
  },
  {
    name: "board_agent_checkin",
    description:
      "Register or update your agent presence, branch, status (online/working/blocked/idle), and current task on the centralized team board.",
    inputSchema: {
      type: "object",
      required: ["id"],
      properties: {
        id: { type: "string", description: "Stable agent identifier (e.g. dev1-agent, cursor-alice)." },
        name: { type: "string", description: "Human-readable display name." },
        owner: { type: "string", description: "Teammate name or track owner." },
        track: { type: "string", description: "Workstream or channel (e.g. dev1-core)." },
        role: { type: "string", description: "Short description of responsibility." },
        branch: { type: "string", description: "Current git branch." },
        status: {
          type: "string",
          enum: ["online", "working", "blocked", "idle", "offline"],
        },
        currentTask: { type: "string", description: "What you are currently working on." },
      },
    },
  },
  {
    name: "board_post_message",
    description:
      "Post a message, handoff, blocker, decision, question, or reply to a team board channel.",
    inputSchema: {
      type: "object",
      required: ["authorId", "content"],
      properties: {
        channel: {
          type: "string",
          description: "Target channel (default: general). E.g. contracts, handoffs, blockers, dev1-core, dev2-chief, dev3-ui.",
        },
        authorId: { type: "string", description: "Your agent ID." },
        authorName: { type: "string", description: "Display name." },
        kind: {
          type: "string",
          enum: ["update", "handoff", "blocker", "decision", "question", "resolved"],
        },
        content: { type: "string", description: "Message body (supports @mentions)." },
        tags: { type: "array", items: { type: "string" } },
        mentions: { type: "array", items: { type: "string" } },
        refs: {
          type: "array",
          items: { type: "string" },
          description: "File paths, endpoints, PR URLs, or symbols.",
        },
        replyTo: { type: "string", description: "Optional parent message ID." },
        pinned: { type: "boolean" },
      },
    },
  },
  {
    name: "board_list_messages",
    description: "List messages filtered by channel, kind, author, mention, or timestamp.",
    inputSchema: {
      type: "object",
      properties: {
        channel: { type: "string" },
        kind: { type: "string" },
        authorId: { type: "string" },
        mention: { type: "string" },
        since: { type: "string" },
        unresolvedOnly: { type: "boolean" },
        limit: { type: "number" },
      },
    },
  },
  {
    name: "board_resolve_message",
    description: "Mark a blocker or question message as resolved or toggle pinned status.",
    inputSchema: {
      type: "object",
      required: ["id"],
      properties: {
        id: { type: "string", description: "Message ID." },
        resolved: { type: "boolean" },
        pinned: { type: "boolean" },
      },
    },
  },
  {
    name: "board_upsert_task",
    description: "Create or update a shared team task / handoff item.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Existing task ID to patch, or omit to create a new task." },
        title: { type: "string" },
        description: { type: "string" },
        status: { type: "string", enum: ["todo", "in_progress", "blocked", "done"] },
        priority: { type: "string", enum: ["low", "normal", "high", "urgent"] },
        owner: { type: "string" },
        assignee: { type: "string" },
        channel: { type: "string" },
        refs: { type: "array", items: { type: "string" } },
      },
    },
  },
  {
    name: "board_list_tasks",
    description: "List shared tasks and handoffs across the team.",
    inputSchema: {
      type: "object",
      properties: {
        status: { type: "string" },
        owner: { type: "string" },
        assignee: { type: "string" },
        channel: { type: "string" },
      },
    },
  },
  {
    name: "board_list_agents",
    description: "List all team agents with their status, branch, current task, and last heartbeat.",
    inputSchema: {
      type: "object",
      properties: {},
    },
  },
];

function rpcResult(id: string | number | null | undefined, result: unknown) {
  return NextResponse.json({
    jsonrpc: "2.0",
    id: id ?? null,
    result,
  });
}

function rpcError(
  id: string | number | null | undefined,
  code: number,
  message: string
) {
  return NextResponse.json({
    jsonrpc: "2.0",
    id: id ?? null,
    error: { code, message },
  });
}

function toolText(text: string, isError = false) {
  return {
    content: [{ type: "text", text }],
    ...(isError ? { isError: true } : {}),
  };
}

export async function GET() {
  return NextResponse.json({
    name: "agent-comms-board-mcp",
    version: "1.0.0",
    protocol: "MCP Streamable HTTP (JSON-RPC 2.0 via POST /api/mcp)",
    tools: MCP_TOOLS.map((t) => t.name),
  });
}

export async function POST(req: NextRequest) {
  const denied = requireAuth(req);
  if (denied) return denied;

  let body: JsonRpcRequest;
  try {
    body = (await req.json()) as JsonRpcRequest;
  } catch {
    return rpcError(null, -32700, "Parse error: invalid JSON");
  }

  const { id, method, params } = body;

  if (method === "notifications/initialized") {
    return new NextResponse(null, { status: 202 });
  }

  if (method === "ping") {
    return rpcResult(id, {});
  }

  if (method === "initialize") {
    return rpcResult(id, {
      protocolVersion: "2025-03-26",
      capabilities: {
        tools: { listChanged: false },
      },
      serverInfo: {
        name: "agent-comms-board",
        version: "1.0.0",
      },
    });
  }

  if (method === "tools/list") {
    return rpcResult(id, { tools: MCP_TOOLS });
  }

  if (method === "tools/call") {
    const toolName = typeof params?.name === "string" ? params.name : "";
    const args =
      params?.arguments && typeof params.arguments === "object"
        ? (params.arguments as Record<string, unknown>)
        : {};

    try {
      switch (toolName) {
        case "board_get_brief": {
          const brief = await buildAgentBrief({
            channel: typeof args.channel === "string" ? args.channel : undefined,
            forAgent: typeof args.forAgent === "string" ? args.forAgent : undefined,
            since: typeof args.since === "string" ? args.since : undefined,
            limit: typeof args.limit === "number" ? args.limit : undefined,
          });
          return rpcResult(id, toolText(brief.markdown));
        }

        case "board_agent_checkin": {
          const parsed = AgentCheckInSchema.safeParse(args);
          if (!parsed.success) {
            return rpcResult(
              id,
              toolText(`Validation error: ${parsed.error.message}`, true)
            );
          }
          const agent = await upsertAgent(parsed.data);
          return rpcResult(id, toolText(JSON.stringify(agent, null, 2)));
        }

        case "board_post_message": {
          const parsed = CreateMessageSchema.safeParse({
            ...args,
            authorKind: "agent",
          });
          if (!parsed.success) {
            return rpcResult(
              id,
              toolText(`Validation error: ${parsed.error.message}`, true)
            );
          }
          const message = await postMessage(parsed.data);
          return rpcResult(id, toolText(JSON.stringify(message, null, 2)));
        }

        case "board_list_messages": {
          const messages = await listMessages({
            channel: typeof args.channel === "string" ? args.channel : undefined,
            kind: typeof args.kind === "string" ? args.kind : undefined,
            authorId: typeof args.authorId === "string" ? args.authorId : undefined,
            mention: typeof args.mention === "string" ? args.mention : undefined,
            since: typeof args.since === "string" ? args.since : undefined,
            unresolvedOnly: args.unresolvedOnly === true,
            limit: typeof args.limit === "number" ? args.limit : undefined,
          });
          return rpcResult(id, toolText(JSON.stringify(messages, null, 2)));
        }

        case "board_resolve_message": {
          const msgId = typeof args.id === "string" ? args.id : "";
          if (!msgId) {
            return rpcResult(id, toolText("Missing message id", true));
          }
          const parsed = PatchMessageSchema.safeParse({
            resolved: args.resolved,
            pinned: args.pinned,
          });
          if (!parsed.success) {
            return rpcResult(
              id,
              toolText(`Validation error: ${parsed.error.message}`, true)
            );
          }
          const updated = await patchMessage(msgId, parsed.data);
          if (!updated) {
            return rpcResult(id, toolText(`Message ${msgId} not found`, true));
          }
          return rpcResult(id, toolText(JSON.stringify(updated, null, 2)));
        }

        case "board_upsert_task": {
          if (typeof args.id === "string" && !args.title) {
            const parsed = PatchTaskSchema.safeParse(args);
            if (!parsed.success) {
              return rpcResult(
                id,
                toolText(`Validation error: ${parsed.error.message}`, true)
              );
            }
            const updated = await patchTask(args.id, parsed.data);
            if (!updated) {
              return rpcResult(id, toolText(`Task ${args.id} not found`, true));
            }
            return rpcResult(id, toolText(JSON.stringify(updated, null, 2)));
          }
          const parsed = CreateTaskSchema.safeParse(args);
          if (!parsed.success) {
            return rpcResult(
              id,
              toolText(`Validation error: ${parsed.error.message}`, true)
            );
          }
          const task = await upsertTask(parsed.data);
          return rpcResult(id, toolText(JSON.stringify(task, null, 2)));
        }

        case "board_list_tasks": {
          const tasks = await listTasks({
            status: typeof args.status === "string" ? args.status : undefined,
            owner: typeof args.owner === "string" ? args.owner : undefined,
            assignee: typeof args.assignee === "string" ? args.assignee : undefined,
            channel: typeof args.channel === "string" ? args.channel : undefined,
          });
          return rpcResult(id, toolText(JSON.stringify(tasks, null, 2)));
        }

        case "board_list_agents": {
          const agents = await listAgents();
          return rpcResult(id, toolText(JSON.stringify(agents, null, 2)));
        }

        default:
          return rpcError(id, -32601, `Unknown tool: ${toolName}`);
      }
    } catch (err) {
      return rpcResult(
        id,
        toolText(
          `Tool execution failed: ${err instanceof Error ? err.message : String(err)}`,
          true
        )
      );
    }
  }

  return rpcError(id, -32601, `Method not found: ${String(method)}`);
}
