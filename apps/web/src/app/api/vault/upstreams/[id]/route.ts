import { NextResponse } from "next/server";
import {
  deleteUpstreamMcpServer,
  listUpstreamMcpServers,
} from "@agent-passport/core/store";
import { syncUpstreamMcpTools } from "@agent-passport/core/vault/mcp-upstream";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  try {
    const summary = await syncUpstreamMcpTools(id);
    return NextResponse.json({
      upstream: summary,
      upstreams: listUpstreamMcpServers(),
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to sync upstream MCP tools";
    return NextResponse.json({ error: message }, { status: 404 });
  }
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const deleted = deleteUpstreamMcpServer(id);
  if (!deleted) {
    return NextResponse.json(
      { error: `Upstream MCP server '${id}' not found` },
      { status: 404 }
    );
  }
  return NextResponse.json({
    deleted: id,
    upstreams: listUpstreamMcpServers(),
  });
}
