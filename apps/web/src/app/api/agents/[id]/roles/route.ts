import crypto from "node:crypto";
import { NextResponse } from "next/server";
import {
  AssignAgentRolesInputSchema,
  type TraceEvent,
} from "@agent-passport/contracts";
import {
  getRoleSummaryForAgent,
  listAuthorizedMcpTools,
} from "@agent-passport/core/auth/authorize";
import {
  appendTrace,
  assignAgentRoles,
  getStateSnapshot,
  getStoredAgent,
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
  const agent = getStoredAgent(id);
  if (!agent) {
    return NextResponse.json(
      { error: `Agent '${id}' not found` },
      { status: 404 }
    );
  }

  const summary = getRoleSummaryForAgent(id);
  const tools = listAuthorizedMcpTools({
    principal_id: agent.agent_id,
    principal_type: agent.is_sub_agent ? "sub_agent" : "agent",
  });

  return NextResponse.json({
    agent_id: agent.agent_id,
    status: agent.status ?? "ACTIVE",
    role_ids: summary.role_ids,
    roles: summary.roles,
    effective: summary.effective,
    mcp_tools: tools,
  });
});

export const PATCH = withAuthority(async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const t0 = performance.now();
  const person = requireHuman(request, "agent:manage");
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

  const parsed = AssignAgentRolesInputSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "Invalid agent role assignment payload",
        details: parsed.error.flatten(),
      },
      { status: 400 }
    );
  }

  const result = assignAgentRoles(id, parsed.data);
  if (!result.ok) {
    return NextResponse.json(
      { error: result.error },
      { status: result.error.includes("not found") ? 404 : 400 }
    );
  }

  const { privkey: _privkey, ...publicAgent } = result.agent;
  const tools = listAuthorizedMcpTools({
    principal_id: publicAgent.agent_id,
    principal_type: publicAgent.is_sub_agent ? "sub_agent" : "agent",
  });

  const trace: TraceEvent = {
    trace_id: `tr_role_${crypto.randomBytes(6).toString("hex")}`,
    timestamp: Date.now(),
    event_type: "ROLE_CHANGE",
    ...asPerson(person.principal_id),
    agent_id: publicAgent.agent_id,
    passport_id: `agent:${publicAgent.agent_id}`,
    action: "agent:assign_roles",
    resource: publicAgent.agent_id,
    status: publicAgent.status === "ACTIVE" || !publicAgent.status ? "APPROVED" : "BLOCKED",
    roles_snapshot: result.effective.active_roles,
    deterministic: {
      verdict: publicAgent.status && publicAgent.status !== "ACTIVE" ? "DENY" : "ALLOW",
      reasons: [
        `Agent '${publicAgent.agent_id}' status=${publicAgent.status ?? "ACTIVE"}, active roles=[${result.effective.active_roles.join(", ") || "none"}]`,
      ],
      latency_ms: Number(Math.max(0.01, performance.now() - t0).toFixed(2)),
    },
    result_preview: `Updated roles for '${publicAgent.agent_id}': [${result.effective.active_roles.join(", ") || "none"}]`,
  };
  appendTrace(trace);

  return NextResponse.json({
    agent: publicAgent,
    effective: result.effective,
    mcp_tools: tools,
    trace,
    state: getStateSnapshot(),
  });
});
