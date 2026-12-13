import { NextResponse } from "next/server";
import {
  exchangeAuthorizationCode,
  exchangeRefreshToken,
} from "@agent-passport/core/auth/oauth";
import { allowLocalhostCimd, getRequestOrigin } from "@/lib/origin";
import { withAuthority } from "@/lib/authority";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function parseTokenBody(
  request: Request
): Promise<Record<string, string>> {
  const contentType = (request.headers.get("content-type") ?? "").toLowerCase();
  if (contentType.includes("application/x-www-form-urlencoded")) {
    const text = await request.text();
    const params = new URLSearchParams(text);
    const out: Record<string, string> = {};
    for (const [k, v] of params.entries()) {
      out[k] = v;
    }
    return out;
  }

  const json = (await request.json()) as Record<string, unknown>;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(json)) {
    if (typeof v === "string") out[k] = v;
  }
  return out;
}

/**
 * OAuth 2.1 Token Endpoint (supports PKCE S256, RFC 8707 resource, and CIMD private_key_jwt).
 */
export const POST = withAuthority(async function POST(request: Request) {
  let params: Record<string, string>;
  try {
    params = await parseTokenBody(request);
  } catch {
    return NextResponse.json(
      {
        error: "invalid_request",
        error_description: "Expected form-urlencoded or JSON token request body",
      },
      {
        status: 400,
        headers: { "Cache-Control": "no-store", Pragma: "no-cache" },
      }
    );
  }

  const origin = getRequestOrigin(request);
  const cimdOptions = { allowLocalhost: allowLocalhostCimd(origin) };

  try {
    const grantType = params.grant_type ?? "";
    const issued =
      grantType === "refresh_token"
        ? await exchangeRefreshToken(
            {
              grant_type: grantType,
              refresh_token: params.refresh_token ?? "",
              client_id: params.client_id ?? "",
              resource: params.resource || undefined,
              client_assertion_type: params.client_assertion_type,
              client_assertion: params.client_assertion,
              token_endpoint_url: `${origin}/api/oauth/token`,
            },
            cimdOptions
          )
        : await exchangeAuthorizationCode(
            {
              grant_type: grantType,
              code: params.code ?? "",
              redirect_uri: params.redirect_uri ?? "",
              client_id: params.client_id ?? "",
              code_verifier: params.code_verifier ?? "",
              resource: params.resource ?? "",
              client_assertion_type: params.client_assertion_type,
              client_assertion: params.client_assertion,
              token_endpoint_url: `${origin}/api/oauth/token`,
            },
            cimdOptions
          );

    return NextResponse.json(
      {
        access_token: issued.access_token,
        refresh_token: issued.refresh_token,
        token_type: issued.token_type,
        expires_in: issued.expires_in,
        scope: issued.scope,
        passport_id: issued.passport_id,
        agent_id: issued.agent_id,
        role_id: issued.role_id,
      },
      {
        status: 200,
        headers: {
          "Cache-Control": "no-store",
          Pragma: "no-cache",
          "Access-Control-Allow-Origin": "*",
        },
      }
    );
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Token exchange failed";
    return NextResponse.json(
      {
        error: "invalid_grant",
        error_description: message,
      },
      {
        status: 400,
        headers: {
          "Cache-Control": "no-store",
          Pragma: "no-cache",
          "Access-Control-Allow-Origin": "*",
        },
      }
    );
  }
});
