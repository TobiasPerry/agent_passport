import { NextResponse } from "next/server";
import { PassportDelegateInputSchema } from "@agent-passport/contracts";
import { delegateSubPassport } from "@agent-passport/core/chief/issuance";

// OWNED BY: DEV 2 (see DEV2_CHIEF_AGENTS.md)
export const runtime = "nodejs";

export async function POST(request: Request) {
  const body = await request.json();
  const parsed = PassportDelegateInputSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid delegation request", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const result = await delegateSubPassport(parsed.data);
  if (!result.ok) {
    return NextResponse.json(
      { error: result.error, trace: result.trace },
      { status: 403 }
    );
  }

  return NextResponse.json({
    passport: result.passport,
    trace: result.trace,
    chief_reasoning: result.chief_reasoning,
  });
}
