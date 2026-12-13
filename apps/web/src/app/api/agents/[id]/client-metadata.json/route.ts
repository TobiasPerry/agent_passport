import { NextResponse } from "next/server";
import { buildAgentCimdDocument } from "@agent-passport/core/auth/cimd";
import { getStoredAgent } from "@agent-passport/core/store";
import { getRequestOrigin } from "@/lib/origin";
import { withAuthority } from "@/lib/authority";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Serves a spec-compliant CIMD (Client ID Metadata Document) for a registered agent.
 */
export const GET = withAuthority(async function GET(
  request: Request,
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

  const origin = getRequestOrigin(request);
  const { privkey: _privkey, ...publicAgent } = agent;
  const doc = buildAgentCimdDocument(publicAgent, origin);

  return NextResponse.json(doc, {
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "public, max-age=300",
      "Access-Control-Allow-Origin": "*",
    },
  });
});
