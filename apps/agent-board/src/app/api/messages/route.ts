import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { listMessages, postMessage } from "@/lib/store";
import { CreateMessageSchema } from "@/lib/types";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const denied = requireAuth(req);
  if (denied) return denied;

  const sp = req.nextUrl.searchParams;
  const limitParam = sp.get("limit");
  const limit = limitParam ? Number.parseInt(limitParam, 10) : 100;

  const messages = await listMessages({
    channel: sp.get("channel") ?? undefined,
    kind: sp.get("kind") ?? undefined,
    authorId: sp.get("author") ?? undefined,
    mention: sp.get("mention") ?? undefined,
    since: sp.get("since") ?? undefined,
    unresolvedOnly: sp.get("unresolved") === "true",
    limit: Number.isFinite(limit) ? limit : 100,
  });

  return NextResponse.json({
    count: messages.length,
    messages,
  });
}

export async function POST(req: NextRequest) {
  const denied = requireAuth(req);
  if (denied) return denied;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = CreateMessageSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const message = await postMessage(parsed.data);
  return NextResponse.json({ message }, { status: 201 });
}
