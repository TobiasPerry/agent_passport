import { NextResponse } from "next/server";
import { verifyLog } from "@agent-passport/core/crypto/audit";
import { getRequestText, getStateSnapshot } from "@agent-passport/core/store";
import { requireHuman } from "@/lib/session";
import { withAuthority } from "@/lib/authority";

// OWNED BY: DEV 2. The whole log, whether it is intact, and exactly what each agent asked for.
//   GET /api/audit            every event, newest first
//   GET /api/audit?agent_id=  only one agent's
//   GET /api/audit?trace_id=  one event and the answers to it
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = withAuthority(async function GET(request: Request) {
  const person = requireHuman(request, "trace:read");
  if (person instanceof NextResponse) return person;

  const { traces, root_pubkey } = getStateSnapshot();
  const query = new URL(request.url).searchParams;
  const agent = query.get("agent_id");
  const id = query.get("trace_id");
  return NextResponse.json(
    {
      log: { ...verifyLog(traces, root_pubkey), root_pubkey },
      events: traces
        .filter((t) => (!agent || t.agent_id === agent) && (!id || t.trace_id === id || t.ref_trace_id === id))
        .map((t) => ({ ...t, request_text: getRequestText(t.trace_id) })),
    },
    { headers: { "Cache-Control": "no-store" } }
  );
});
