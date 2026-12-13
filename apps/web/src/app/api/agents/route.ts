import { NextResponse } from "next/server";
import { CreateAgentInputSchema } from "@agent-passport/contracts";
import { getStateSnapshot, registerAgent } from "@agent-passport/core/store";
import { logChange, requireHuman } from "@/lib/session";
import { withAuthority } from "@/lib/authority";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = withAuthority(async function GET(request: Request) {
  const person = requireHuman(request, "agent:read");
  if (person instanceof NextResponse) return person;

  const state = getStateSnapshot();
  return NextResponse.json({
    agents: state.agents,
    roles: state.roles ?? [],
  });
});

export const POST = withAuthority(async function POST(request: Request) {
  const person = requireHuman(request, "agent:manage");
  if (person instanceof NextResponse) return person;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON request body" },
      { status: 400 }
    );
  }

  const parsed = CreateAgentInputSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid agent registration payload", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const result = registerAgent(parsed.data);
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: 409 });
  }

  logChange(person, "agent:add", result.agent.agent_id, `Added agent '${result.agent.agent_id}'`);
  return NextResponse.json(
    {
      agent: result.agent,
      ...(result.generated_privkey
        ? { generated_privkey: result.generated_privkey }
        : {}),
      state: getStateSnapshot(),
    },
    { status: 201 }
  );
});
