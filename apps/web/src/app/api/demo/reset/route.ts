import { NextResponse } from "next/server";
import { getStateSnapshot, resetStore } from "@agent-passport/core/store";
import { requireHuman } from "@/lib/session";
import { withAuthority } from "@/lib/authority";

// OWNED BY: DEV 2 (see DEV2_CHIEF_AGENTS.md)
export const runtime = "nodejs";

export const POST = withAuthority(async function POST(request: Request) {
  const person = requireHuman(request, "demo:run");
  if (person instanceof NextResponse) return person;

  resetStore();
  return NextResponse.json(getStateSnapshot());
});
