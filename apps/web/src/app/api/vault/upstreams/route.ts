import { NextResponse } from "next/server";
import { RegisterUpstreamMcpInputSchema } from "@agent-passport/contracts";
import { listUpstreamMcpServers } from "@agent-passport/core/store";
import { registerUpstreamMcpServer } from "@agent-passport/core/vault/mcp-upstream";
import { logChange, requireHuman } from "@/lib/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const person = requireHuman(request, "vault:read");
  if (person instanceof NextResponse) return person;

  return NextResponse.json({
    upstreams: listUpstreamMcpServers(),
  });
}

export async function POST(request: Request) {
  const person = requireHuman(request, "vault:manage");
  if (person instanceof NextResponse) return person;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON request body" },
      { status: 400 }
    );
  }

  const parsed = RegisterUpstreamMcpInputSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "Invalid upstream MCP server configuration",
        details: parsed.error.flatten(),
      },
      { status: 400 }
    );
  }

  try {
    const { summary, discovery_error } = await registerUpstreamMcpServer(
      parsed.data
    );
    logChange(person, "vault:add_mcp_server", summary.upstream_id, `Connected MCP server '${summary.upstream_id}' (${summary.domain})`);
    return NextResponse.json({
      upstream: summary,
      ...(discovery_error ? { discovery_error } : {}),
      upstreams: listUpstreamMcpServers(),
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to register upstream MCP server";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
