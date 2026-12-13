import { NextResponse } from "next/server";
import { getStateSnapshot } from "@agent-passport/core/store";
import { requireHuman } from "@/lib/session";
import { withAuthority } from "@/lib/authority";

// OWNED BY: DEV 1 (see DEV1_CORE_VAULT.md)
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = withAuthority(async function GET(request: Request) {
  const person = requireHuman(request, "trace:read");
  if (person instanceof NextResponse) return person;

  return NextResponse.json(getStateSnapshot());
});
