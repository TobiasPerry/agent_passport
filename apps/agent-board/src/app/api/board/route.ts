import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { getBoardSnapshot } from "@/lib/store";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const denied = requireAuth(req);
  if (denied) return denied;

  const sp = req.nextUrl.searchParams;
  const limitParam = sp.get("limit");
  const limit = limitParam ? Number.parseInt(limitParam, 10) : 120;

  const snapshot = await getBoardSnapshot({
    channel: sp.get("channel") ?? undefined,
    kind: sp.get("kind") ?? undefined,
    authorId: sp.get("author") ?? undefined,
    mention: sp.get("mention") ?? undefined,
    since: sp.get("since") ?? undefined,
    limit: Number.isFinite(limit) ? limit : 120,
  });

  return NextResponse.json(snapshot);
}
