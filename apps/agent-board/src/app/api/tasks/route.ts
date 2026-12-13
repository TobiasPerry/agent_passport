import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { listTasks, upsertTask } from "@/lib/store";
import { CreateTaskSchema } from "@/lib/types";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const denied = requireAuth(req);
  if (denied) return denied;

  const sp = req.nextUrl.searchParams;
  const tasks = await listTasks({
    status: sp.get("status") ?? undefined,
    owner: sp.get("owner") ?? undefined,
    assignee: sp.get("assignee") ?? undefined,
    channel: sp.get("channel") ?? undefined,
  });

  return NextResponse.json({ count: tasks.length, tasks });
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

  const parsed = CreateTaskSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const task = await upsertTask(parsed.data);
  return NextResponse.json({ task }, { status: 201 });
}
