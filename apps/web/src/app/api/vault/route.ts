import { NextResponse } from "next/server";
import { VaultUpdateInputSchema } from "@agent-passport/contracts";
import { updateVaultConfig } from "@agent-passport/core/store";

// OWNED BY: DEV 1 (see DEV1_CORE_VAULT.md)
export const runtime = "nodejs";

export async function POST(request: Request) {
  const body = await request.json();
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
