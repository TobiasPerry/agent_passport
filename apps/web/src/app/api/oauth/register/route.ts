import { NextResponse } from "next/server";
import { z } from "zod";
import { registerDynamicOAuthClient } from "@agent-passport/core/auth/oauth";
import { getRequestOrigin } from "@/lib/origin";
import { withAuthority } from "@/lib/authority";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const RegisterClientSchema = z.object({
  client_name: z.string().min(1).max(200),
  redirect_uris: z.array(z.string().min(1)).min(1),
  grant_types: z.array(z.string()).optional(),
  response_types: z.array(z.string()).optional(),
  token_endpoint_auth_method: z.enum(["none", "private_key_jwt"]).optional(),
  scope: z.string().optional(),
  jwks_uri: z.string().url().optional(),
  jwks: z
    .object({
      keys: z.array(z.record(z.unknown())),
    })
    .optional(),
  x_agent_passport: z
    .object({
      requested_role: z.string().min(1).optional(),
    })
    .optional(),
});

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
};

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS_HEADERS });
}

/**
 * RFC 7591 Dynamic Client Registration (DCR) endpoint — fallback for MCP clients
 * (such as Cursor, Claude Desktop, or custom clients) that do not host a CIMD URL.
 */
export const POST = withAuthority(async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      {
        error: "invalid_client_metadata",
        error_description: "Invalid JSON request body",
      },
      { status: 400, headers: CORS_HEADERS }
    );
  }

  const parsed = RegisterClientSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "invalid_client_metadata",
        error_description: parsed.error.issues
          .map((i) => `${i.path.join(".")}: ${i.message}`)
          .join("; "),
      },
      { status: 400, headers: CORS_HEADERS }
    );
  }

  try {
    const origin = getRequestOrigin(request);
    const registered = registerDynamicOAuthClient({
      origin,
      client_name: parsed.data.client_name,
      redirect_uris: parsed.data.redirect_uris,
      grant_types: parsed.data.grant_types,
      response_types: parsed.data.response_types,
      token_endpoint_auth_method: parsed.data.token_endpoint_auth_method,
      scope: parsed.data.scope,
      jwks_uri: parsed.data.jwks_uri,
      jwks: parsed.data.jwks,
      requested_role: parsed.data.x_agent_passport?.requested_role,
    });

    return NextResponse.json(registered, {
      status: 201,
      headers: {
        ...CORS_HEADERS,
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    return NextResponse.json(
      {
        error: "invalid_client_metadata",
        error_description:
          err instanceof Error ? err.message : "Client registration failed",
      },
      { status: 400, headers: CORS_HEADERS }
    );
  }
});
