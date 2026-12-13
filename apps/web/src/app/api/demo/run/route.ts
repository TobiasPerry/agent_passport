import { NextResponse } from "next/server";
import { DemoRunInputSchema } from "@agent-passport/contracts";
import { runDemoScenario } from "@/lib/demo/scenarios";
import { requireHuman } from "@/lib/session";
import { withAuthority } from "@/lib/authority";

// OWNED BY: DEV 2 (see DEV2_CHIEF_AGENTS.md)
export const runtime = "nodejs";

export const POST = withAuthority(async function POST(request: Request) {
  const person = requireHuman(request, "demo:run");
  if (person instanceof NextResponse) return person;

  const parsed = DemoRunInputSchema.safeParse(await request.json().catch(() => undefined));
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid demo scenario payload", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const result = await runDemoScenario(parsed.data);
  return NextResponse.json(result);
});
