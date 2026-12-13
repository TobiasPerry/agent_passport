import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { buildAgentBrief } from "@/lib/store";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const denied = requireAuth(req);
  if (denied) return denied;

  const sp = req.nextUrl.searchParams;
  const limitParam = sp.get("limit");
  const limit = limitParam ? Number.parseInt(limitParam, 10) : 20;

  const brief = await buildAgentBrief({
    channel: sp.get("channel") ?? undefined,
    forAgent: sp.get("for") ?? undefined,
    since: sp.get("since") ?? undefined,
    limit: Number.isFinite(limit) ? limit : 20,
  });

  const format = sp.get("format");
  const accept = req.headers.get("accept") ?? "";

  if (format === "json" || accept.includes("application/json")) {
    return NextResponse.json(brief);
  }

  return new NextResponse(brief.markdown, {
    status: 200,
    headers: {
      "Content-Type": "text/markdown; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}
