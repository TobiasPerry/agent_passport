import { NextResponse } from "next/server";
import {
  deleteUpstreamMcpServer,
  listUpstreamMcpServers,
} from "@agent-passport/core/store";
import { syncUpstreamMcpTools } from "@agent-passport/core/vault/mcp-upstream";
import { logChange, requireHuman } from "@/lib/session";
import { withAuthority } from "@/lib/authority";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = withAuthority(async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const person = requireHuman(request, "vault:manage");
  if (person instanceof NextResponse) return person;

  const { id } = await context.params;
  try {
    const summary = await syncUpstreamMcpTools(id);
    logChange(person, "vault:sync_mcp_server", id, `Refreshed the tools of MCP server '${id}'`);
    return NextResponse.json({
      upstream: summary,
      upstreams: listUpstreamMcpServers(),
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to sync upstream MCP tools";
    return NextResponse.json({ error: message }, { status: 404 });
  }
});

export const DELETE = withAuthority(async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const person = requireHuman(request, "vault:manage");
  if (person instanceof NextResponse) return person;

  const { id } = await context.params;
  const deleted = deleteUpstreamMcpServer(id);
  if (!deleted) {
    return NextResponse.json(
      { error: `Upstream MCP server '${id}' not found` },
      { status: 404 }
    );
  }
  logChange(person, "vault:remove_mcp_server", id, `Removed MCP server '${id}'`);
  return NextResponse.json({
    deleted: id,
    upstreams: listUpstreamMcpServers(),
  });
});
