import { NextResponse } from "next/server";
import { VaultUpdateInputSchema } from "@agent-passport/contracts";
import { getStateSnapshot, updateVaultConfig } from "@agent-passport/core/store";
import { logChange, requireHuman } from "@/lib/session";
import { withAuthority } from "@/lib/authority";

// OWNED BY: DEV 1 (see DEV1_CORE_VAULT.md)
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = withAuthority(async function POST(request: Request) {
  const person = requireHuman(request, "vault:manage", "agent:manage");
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

  const parsed = VaultUpdateInputSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid vault update payload", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const { update_ceiling, update_house_rules, ...settings } = parsed.data;
  updateVaultConfig(parsed.data);
  if (Object.keys(settings).length) {
    logChange(person, "vault:update", "vault", `Changed ${Object.keys(settings).join(", ")}`);
  }
  if (update_ceiling) {
    logChange(person, "agent:set_limits", update_ceiling.agent_id, `Changed the limits of '${update_ceiling.agent_id}'`);
  }
  if (update_house_rules) {
    const { agent_id, house_rules } = update_house_rules;
    logChange(person, "agent:set_rules", agent_id, `House rules of '${agent_id}' are now: ${house_rules.join(" | ") || "none"}`);
  }
  return NextResponse.json(getStateSnapshot());
});
