import { NextResponse } from "next/server";
import { getRequestOrigin } from "@/lib/origin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * RFC 9728 — OAuth 2.0 Protected Resource Metadata for the MCP Gateway.
 */
export async function GET(request: Request) {
  const origin = getRequestOrigin(request);

  return NextResponse.json(
    {
      resource: `${origin}/api/mcp`,
      authorization_servers: [origin],
      scopes_supported: [
        "mcp:tools",
        "github:read_repo",
        "github:list_repos",
        "github:create_issue",
        "pagos:pay",
      ],
      bearer_methods_supported: ["header"],
      resource_name: "Agent Passport MCP Gateway",
      resource_documentation: `${origin}`,
    },
    {
      headers: {
        "Cache-Control": "public, max-age=300",
        "Access-Control-Allow-Origin": "*",
      },
    }
  );
}
