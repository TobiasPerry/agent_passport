import crypto from "node:crypto";
import { NextResponse } from "next/server";
import {
  UpdateCustomRoleInputSchema,
  type TraceEvent,
} from "@agent-passport/contracts";
import {
  appendTrace,
  deleteRole,
  getRole,
  getStateSnapshot,
  listRoles,
  updateCustomRole,
} from "@agent-passport/core/store";
import { asPerson } from "@agent-passport/core/auth/identify";
import { requireHuman } from "@/lib/session";
import { withAuthority } from "@/lib/authority";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = withAuthority(async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const role = getRole(id);
  if (!role) {
    return NextResponse.json({ error: `Role '${id}' not found` }, { status: 404 });
  }
  return NextResponse.json({ role });
});

export const PATCH = withAuthority(async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const t0 = performance.now();
  const person = requireHuman(request, "role:manage");
  if (person instanceof NextResponse) return person;

  const { id } = await context.params;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON request body" },
      { status: 400 }
    );
  }

  const parsed = UpdateCustomRoleInputSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid role update payload", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const updated = updateCustomRole(id, parsed.data);
  if (!updated) {
    return NextResponse.json({ error: `Role '${id}' not found` }, { status: 404 });
  }

  const trace: TraceEvent = {
    trace_id: `tr_role_${crypto.randomBytes(6).toString("hex")}`,
    timestamp: Date.now(),
    event_type: "ROLE_CHANGE",
    ...asPerson(person.principal_id),
    agent_id: "authority",
    passport_id: `role:${updated.role_id}`,
    action: updated.active === false ? "role:deactivate" : "role:update",
    resource: updated.role_id,
    status: updated.active === false ? "BLOCKED" : "APPROVED",
    deterministic: {
      verdict: updated.active === false ? "DENY" : "ALLOW",
      reasons: [
        updated.active === false
          ? `Role '${updated.role_id}' deactivated (v${updated.version ?? 1}) — active passports invalidated`
          : `Role '${updated.role_id}' updated to v${updated.version ?? 1}`,
      ],
      latency_ms: Number(Math.max(0.01, performance.now() - t0).toFixed(2)),
    },
    result_preview: `Updated role '${updated.display_name}' (active=${updated.active ?? true}, v${updated.version ?? 1})`,
  };
  appendTrace(trace);

  return NextResponse.json({
    role: updated,
    roles: listRoles(),
    trace,
    state: getStateSnapshot(),
  });
});

export const DELETE = withAuthority(async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const t0 = performance.now();
  const person = requireHuman(request, "role:manage");
  if (person instanceof NextResponse) return person;

  const { id } = await context.params;
  const deleted = deleteRole(id);
  if (!deleted) {
    return NextResponse.json({ error: `Role '${id}' not found` }, { status: 404 });
  }

  const trace: TraceEvent = {
    trace_id: `tr_role_${crypto.randomBytes(6).toString("hex")}`,
    timestamp: Date.now(),
    event_type: "ROLE_CHANGE",
    ...asPerson(person.principal_id),
    agent_id: "authority",
    passport_id: `role:${id}`,
    action: "role:delete",
    resource: id,
    status: "BLOCKED",
    deterministic: {
      verdict: "DENY",
      reasons: [`Deleted role '${id}' and recomputed bound agent ceilings`],
      latency_ms: Number(Math.max(0.01, performance.now() - t0).toFixed(2)),
    },
    result_preview: `Deleted role '${id}'`,
  };
  appendTrace(trace);

  return NextResponse.json({
    deleted: true,
    roles: listRoles(),
    trace,
    state: getStateSnapshot(),
  });
});
