import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Local OAuth callback helper for development & interactive browser verification.
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const error = url.searchParams.get("error");
  const errorDescription = url.searchParams.get("error_description");

  if (error) {
    return NextResponse.json(
      { ok: false, error, error_description: errorDescription, state },
      { status: 400 }
    );
  }

  return NextResponse.json({
    ok: true,
    code,
    state,
    next_step:
      "POST /api/oauth/token with grant_type=authorization_code, code, client_id, redirect_uri, code_verifier, and resource",
  });
}
