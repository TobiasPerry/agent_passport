import { NextResponse } from "next/server";
import { PassportRequestInputSchema } from "@agent-passport/contracts";
import { requestAgentPassport } from "@agent-passport/core/chief/issuance";
import { getPassport, getPendingPassport, getStateSnapshot } from "@agent-passport/core/store";
import { signedIn } from "@/lib/session";
import { withAuthority } from "@/lib/authority";

// OWNED BY: DEV 2 (see DEV2_CHIEF_AGENTS.md)
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The agent signs its request (see signRequest). A signed-in person can also ask for it, unsigned. */
export const POST = withAuthority(async function POST(request: Request) {
  const parsed = PassportRequestInputSchema.safeParse(await request.json().catch(() => undefined));
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid passport request", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const person = parsed.data.request_signature ? undefined : signedIn(request);
  const result = await requestAgentPassport(parsed.data, person);
  if (!result.ok) {
    return NextResponse.json(
      { error: result.error, status: result.trace.status, trace: result.trace },
      { status: result.pending ? 202 : result.trace.event_type === "AUTH_DENIED" ? 401 : 403 }
    );
  }

  return NextResponse.json({
    passport: result.passport,
    trace: result.trace,
    chief_reasoning: result.chief_reasoning,
  });
});

/** Has a person answered yet? `?trace_id=` is the one from the 202 response. */
export const GET = withAuthority(async function GET(request: Request) {
  const id = new URL(request.url).searchParams.get("trace_id") ?? "";
  if (getPendingPassport(id)) return NextResponse.json({ status: "PENDING_APPROVAL" });
  const answer = getStateSnapshot().traces.find(
    (t) => t.ref_trace_id === id && t.action === "authority:issue_passport" && t.status !== "PENDING_APPROVAL"
  );
  if (!answer) return NextResponse.json({ error: `No passport request '${id}'` }, { status: 404 });
  const reasons = answer.deterministic.reasons.join("; ");
  return NextResponse.json({
    status: answer.status,
    trace: answer,
    ...(answer.status === "APPROVED"
      ? { passport: getPassport(answer.passport_id), chief_reasoning: reasons }
      : { error: reasons }),
  });
});
