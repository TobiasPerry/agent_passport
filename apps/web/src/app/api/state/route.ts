import { NextResponse } from "next/server";
import { getStateSnapshot } from "@agent-passport/core/store";

// OWNED BY: DEV 1 (see DEV1_CORE_VAULT.md)
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json(getStateSnapshot());
}
