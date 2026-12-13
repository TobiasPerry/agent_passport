import crypto from "node:crypto";
import { NextResponse } from "next/server";
import {
  AgentRoleSchema,
  CreateCustomRoleInputSchema,
  type TraceEvent,
} from "@agent-passport/contracts";
import {
  appendTrace,
  createCustomRole,
  getStateSnapshot,
  listRoles,
  upsertRole,
} from "@agent-passport/core/store";
import { asPerson } from "@agent-passport/core/auth/identify";
import { requireHuman } from "@/lib/session";
import { withAuthority } from "@/lib/authority";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = withAuthority(async function GET(request: Request) {
  const person = requireHuman(request, "role:read");
  if (person instanceof NextResponse) return person;

  return NextResponse.json({ roles: listRoles() });
});

export const POST = withAuthority(async function POST(request: Request) {
  const t0 = performance.now();
  const person = requireHuman(request, "role:manage");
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

  let role;
  const fullParsed = AgentRoleSchema.safeParse(body);
  if (fullParsed.success) {
    role = upsertRole(fullParsed.data);
  } else {
    const customParsed = CreateCustomRoleInputSchema.safeParse(body);
    if (!customParsed.success) {
      return NextResponse.json(
        {
          error: "Invalid role payload",
          details: customParsed.error.flatten(),
        },
        { status: 400 }
      );
    }
    role = createCustomRole(customParsed.data);
  }

  const trace: TraceEvent = {
    trace_id: `tr_role_${crypto.randomBytes(6).toString("hex")}`,
    timestamp: Date.now(),
    event_type: "ROLE_CHANGE",
    ...asPerson(person.principal_id),
    agent_id: "authority",
    passport_id: `role:${role.role_id}`,
    action: "role:upsert",
    resource: role.role_id,
    status: "APPROVED",
    deterministic: {
      verdict: "ALLOW",
      reasons: [
        `Upserted ${role.mode ?? "grant"} role '${role.role_id}' (v${role.version ?? 1})`,
      ],
      latency_ms: Number(Math.max(0.01, performance.now() - t0).toFixed(2)),
    },
    result_preview: `Role '${role.display_name}' (${role.mode ?? "grant"}) saved at v${role.version ?? 1}`,
  };
  appendTrace(trace);

  return NextResponse.json({
    role,
    roles: listRoles(),
    trace,
    state: getStateSnapshot(),
  });
});
