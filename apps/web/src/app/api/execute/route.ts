import { NextResponse } from "next/server";
import { ExecutionRequestSchema } from "@agent-passport/contracts";
import { verifyAndExecute } from "@agent-passport/core/chief/runtime";

// OWNED BY: DEV 2 (see DEV2_CHIEF_AGENTS.md)
export const runtime = "nodejs";

export async function POST(request: Request) {
  const body = await request.json();
  const parsed = ExecutionRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid execution request", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const result = await verifyAndExecute(parsed.data);
  return NextResponse.json(
    { trace: result.trace, execution: result.execution },
    { status: result.httpStatus }
  );
}
