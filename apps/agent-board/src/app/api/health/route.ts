import { NextResponse } from "next/server";
import { isAuthRequired } from "@/lib/auth";
import { getStorageMode } from "@/lib/store";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json({
    ok: true,
    storageMode: getStorageMode(),
    authRequired: isAuthRequired(),
    timestamp: new Date().toISOString(),
  });
}
