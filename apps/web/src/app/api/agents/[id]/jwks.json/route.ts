import { NextResponse } from "next/server";
import { exportAgentPublicJwk } from "@agent-passport/core/auth/cimd";
import { getStoredAgent } from "@agent-passport/core/store";
import { withAuthority } from "@/lib/authority";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Serves the public Ed25519 JWK Set for a registered agent (used by CIMD private_key_jwt).
 */
export const GET = withAuthority(async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const agent = getStoredAgent(id);
  if (!agent) {
    return NextResponse.json(
      { error: `Agent '${id}' not found` },
      { status: 404 }
    );
  }

  return NextResponse.json(
    {
      keys: [exportAgentPublicJwk(agent)],
    },
    {
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": "public, max-age=300",
        "Access-Control-Allow-Origin": "*",
      },
    }
  );
});
