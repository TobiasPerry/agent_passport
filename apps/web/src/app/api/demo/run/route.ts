import { NextResponse } from "next/server";
import { DemoRunInputSchema } from "@agent-passport/contracts";
import { runDemoScenario } from "@/lib/demo/scenarios";

// OWNED BY: DEV 2 (see DEV2_CHIEF_AGENTS.md)
export const runtime = "nodejs";

export async function POST(request: Request) {
  const body = await request.json();
  const parsed = DemoRunInputSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid demo scenario payload", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const result = await runDemoScenario(parsed.data);
  return NextResponse.json(result);
}
