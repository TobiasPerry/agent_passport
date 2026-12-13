import { NextResponse } from "next/server";
import { beginUpstreamOAuth } from "@agent-passport/core/vault/upstream-oauth";
import { requireHuman } from "@/lib/session";
import { oauthCallbackUrl } from "@/lib/vaultOAuth";
import { withAuthority } from "@/lib/authority";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Starts (or restarts) the OAuth sign-in for one system and says where to send the person. */
export const POST = withAuthority(async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const person = requireHuman(request, "vault:manage");
  if (person instanceof NextResponse) return person;

  const { id } = await context.params;
  try {
    return NextResponse.json({ authorize_url: await beginUpstreamOAuth(id, oauthCallbackUrl(request)) });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "Could not start the sign-in" }, { status: 400 });
  }
});
