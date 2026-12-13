import { NextResponse } from "next/server";
import { ExecutionRequestSchema } from "@agent-passport/contracts";
import { verifyAndExecute } from "@agent-passport/core/chief/runtime";
import { withAuthority } from "@/lib/authority";

// OWNED BY: DEV 2 (see DEV2_CHIEF_AGENTS.md)
export const runtime = "nodejs";

export const POST = withAuthority(async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON request body" },
      { status: 400 }
    );
  }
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
});
