import { NextResponse } from "next/server";
import { getRequestOrigin } from "@/lib/origin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * RFC 8414 — OAuth 2.0 Authorization Server Metadata + MCP CIMD support.
 */
export async function GET(request: Request) {
  const origin = getRequestOrigin(request);

  return NextResponse.json(
    {
      issuer: origin,
      authorization_endpoint: `${origin}/oauth/authorize`,
      token_endpoint: `${origin}/api/oauth/token`,
      registration_endpoint: `${origin}/api/oauth/register`,
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none", "private_key_jwt"],
      token_endpoint_auth_signing_alg_values_supported: ["EdDSA", "ES256", "RS256"],
      scopes_supported: [
        "mcp:tools",
        "github:read_repo",
        "github:list_repos",
        "github:list_files",
        "github:read_file",
        "github:list_issues",
        "github:create_issue",
        "github:comment_issue",
        "github:open_pr",
        "slack:read_channel",
        "slack:post_message",
        "linear:list_tickets",
        "linear:create_ticket",
        "vercel:list_deploys",
        "pagos:pay",
      ],
      client_id_metadata_document_supported: true,
    },
    {
      headers: {
        "Cache-Control": "public, max-age=300",
        "Access-Control-Allow-Origin": "*",
      },
    }
  );
}
