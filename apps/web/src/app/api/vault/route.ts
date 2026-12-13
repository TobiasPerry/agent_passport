import { NextResponse } from "next/server";
import { VaultUpdateInputSchema } from "@agent-passport/contracts";
import { updateVaultConfig } from "@agent-passport/core/store";

// OWNED BY: DEV 1 (see DEV1_CORE_VAULT.md)
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON request body" },
      { status: 400 }
    );
  }

  const parsed = VaultUpdateInputSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid vault update payload", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const state = updateVaultConfig(parsed.data);
  return NextResponse.json(state);
}
