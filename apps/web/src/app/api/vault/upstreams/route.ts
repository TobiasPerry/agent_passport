import { NextResponse } from "next/server";
import { RegisterUpstreamMcpInputSchema } from "@agent-passport/contracts";
import {
  deleteUpstreamMcpServer,
  getStoredUpstreamMcpServer,
  listUpstreamMcpServers,
} from "@agent-passport/core/store";
import { registerUpstreamMcpServer } from "@agent-passport/core/vault/mcp-upstream";
import { beginUpstreamOAuth } from "@agent-passport/core/vault/upstream-oauth";
import { openSystemToConnectedAgents } from "@/lib/agentMcp";
import { oauthCallbackUrl } from "@/lib/vaultOAuth";
import { logChange, requireHuman } from "@/lib/session";
import { withAuthority } from "@/lib/authority";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = withAuthority(async function GET(request: Request) {
  const person = requireHuman(request, "vault:read");
  if (person instanceof NextResponse) return person;

  return NextResponse.json({
    upstreams: listUpstreamMcpServers(),
  });
});

export const POST = withAuthority(async function POST(request: Request) {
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

  const isNew = !getStoredUpstreamMcpServer(parsed.data.upstream_id);
  try {
    const { summary, discovery_error } = await registerUpstreamMcpServer(
      parsed.data
    );
    logChange(
      person,
      "vault:add_mcp_server",
      summary.upstream_id,
      summary.kind === "http"
        ? `Stored a key for '${summary.upstream_id}' (${summary.domain})`
        : `Connected MCP server '${summary.upstream_id}' (${summary.domain})`
    );
    openSystemToConnectedAgents(summary.upstream_id);
    // OAuth: nothing works until a person signs in, so hand back where to send them.
    let authorize_url: string | undefined;
    if (parsed.data.auth === "oauth" && !summary.oauth_connected) {
      try {
        authorize_url = await beginUpstreamOAuth(summary.upstream_id, oauthCallbackUrl(request));
      } catch (err) {
        // A system nobody can sign in to is no use: do not leave it behind.
        if (isNew) deleteUpstreamMcpServer(summary.upstream_id);
        throw err;
      }
    }
    return NextResponse.json({
      upstream: listUpstreamMcpServers().find((u) => u.upstream_id === summary.upstream_id) ?? summary,
      ...(authorize_url ? { authorize_url } : {}),
      ...(discovery_error ? { discovery_error } : {}),
      upstreams: listUpstreamMcpServers(),
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to register upstream MCP server";
    return NextResponse.json({ error: message }, { status: 400 });
  }
});
