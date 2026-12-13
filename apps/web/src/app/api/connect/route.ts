import { NextResponse } from "next/server";
import { connectedAgents, createConnection } from "@/lib/agentMcp";
import { getRequestOrigin } from "@/lib/origin";
import { logChange, requireHuman } from "@/lib/session";
import { withAuthority } from "@/lib/authority";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Which agents hold a connection key right now, and whether they have used it. */
export const GET = withAuthority(async function GET(request: Request) {
  const person = requireHuman(request, "trace:read");
  if (person instanceof NextResponse) return person;
  return NextResponse.json({ agents: connectedAgents() });
});

/** `{ name }` → a key for that agent and what to paste into it. The key is only returned here. */
export const POST = withAuthority(async function POST(request: Request) {
  const person = requireHuman(request, "agent:manage");
  if (person instanceof NextResponse) return person;

  const body = (await request.json().catch(() => ({}))) as { name?: unknown };
  const made = createConnection(typeof body.name === "string" ? body.name : "");
  if (!made.ok) return NextResponse.json({ error: made.error }, { status: 400 });

  const url = `${getRequestOrigin(request)}/api/mcp`;
  const auth = `Authorization: Bearer ${made.key}`;
  logChange(person, "agent:connect", made.agent_id, `Created a connection key for '${made.agent_id}'`);
  return NextResponse.json({
    agent_id: made.agent_id,
    key: made.key,
    mcp_url: url,
    command: `claude mcp add --transport http agent-passport ${url} --header "${auth}"`,
    config: { mcpServers: { "agent-passport": { type: "http", url, headers: { Authorization: `Bearer ${made.key}` } } } },
  });
});
