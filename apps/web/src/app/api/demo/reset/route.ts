import { NextResponse } from "next/server";
import { getStateSnapshot, resetStore } from "@agent-passport/core/store";

// OWNED BY: DEV 2 (see DEV2_CHIEF_AGENTS.md)
export const runtime = "nodejs";

export async function POST() {
  resetStore();
  return NextResponse.json(getStateSnapshot());
}
