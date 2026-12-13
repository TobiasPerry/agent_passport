import { NextResponse } from "next/server";
import { getStateSnapshot, removeAgent } from "@agent-passport/core/store";
import { logChange, requireHuman } from "@/lib/session";
import { withAuthority } from "@/lib/authority";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Removes an agent: revokes its passports and cuts off every way it could sign in. */
export const DELETE = withAuthority(async function DELETE(request: Request, context: { params: Promise<{ id: string }> }) {
  const person = requireHuman(request, "agent:manage");
  if (person instanceof NextResponse) return person;

  const { id } = await context.params;
  const removed = removeAgent(id);
  if (!removed.ok) return NextResponse.json({ error: removed.error }, { status: 404 });

  const n = removed.revoked_ids.length;
  logChange(person, "agent:remove", id, `Removed agent '${id}'${n ? ` and revoked ${n} passport${n === 1 ? "" : "s"}` : ""}`);
  return NextResponse.json({ removed: id, revoked_ids: removed.revoked_ids, state: getStateSnapshot() });
});
