import { NextResponse } from "next/server";
import { PassportDelegateInputSchema } from "@agent-passport/contracts";
import { delegateSubPassport } from "@agent-passport/core/chief/issuance";
import { signedIn } from "@/lib/session";
import { withAuthority } from "@/lib/authority";

// OWNED BY: DEV 2 (see DEV2_CHIEF_AGENTS.md)
export const runtime = "nodejs";

/** Signed by the agent that holds the parent passport. A signed-in person can also ask, unsigned. */
export const POST = withAuthority(async function POST(request: Request) {
  const parsed = PassportDelegateInputSchema.safeParse(await request.json().catch(() => undefined));
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid delegation request", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const person = parsed.data.request_signature ? undefined : signedIn(request);
  const result = await delegateSubPassport(parsed.data, person);
  if (!result.ok) {
    return NextResponse.json(
      { error: result.error, trace: result.trace },
      { status: result.trace.event_type === "AUTH_DENIED" ? 401 : 403 }
    );
  }

  return NextResponse.json({
    passport: result.passport,
    trace: result.trace,
    chief_reasoning: result.chief_reasoning,
  });
});
