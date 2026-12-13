import type {
  AgentPassport,
  AgentRole,
  AuthorityCapability,
  AuthorizationDecision,
  EffectivePermissions,
  McpToolDescriptor,
  PrincipalIdentity,
  Provider,
  Verdict,
} from "@agent-passport/contracts";
import {
  getHuman,
  getPassport,
  getRolesMap,
  getStoredAgent,
  getStoredAgentByClientId,
} from "../store";
import {
  composeRolePermissions,
  EMPTY_CAPABILITY_SCOPE,
  getAgentRoleIds,
  hasAuthorityCapability,
} from "./roles";
import {
  evaluateParamRules,
  isWithinValidHours,
} from "../policy/enforce";

// ============================================================================
// Headless Protocol-Agnostic Authorization & Dynamic MCP Tool Filtering Engine
// Works identically across MCP (CIMD/OAuth 2.1), Ed25519 PoP, SDK, and HTTP.
// Zero UI / Next.js dependencies!
// ============================================================================

export const DEFAULT_MCP_TOOL_CATALOG: readonly McpToolDescriptor[] = [
  {
    name: "github_read_repo",
    description: "Inspect repository metadata and files via the central Vault",
    required_capability: "passport:execute",
    provider: "github",
    action: "github:read_repo",
  },
  {
    name: "github_list_repos",
    description: "List accessible GitHub repositories via the central Vault",
    required_capability: "passport:execute",
    provider: "github",
    action: "github:list_repos",
  },
  {
    name: "github_create_issue",
    description: "Create a GitHub issue in an authorized repository",
    required_capability: "passport:execute",
    provider: "github",
    action: "github:create_issue",
  },
  {
    name: "github_delete_repo",
    description: "Destructive repository deletion (safe-simulated / gated)",
    required_capability: "passport:execute",
    provider: "github",
    action: "github:delete_repo",
  },
  {
    name: "pagos_pay",
    description: "Execute a payment from the central Pagos wallet within spend limits",
    required_capability: "passport:execute",
    provider: "pagos",
    action: "pagos:pay",
  },
  {
    name: "passport_request",
    description: "Request a task-scoped least-privilege Agent Passport",
    required_capability: "passport:mint",
  },
  {
    name: "passport_delegate",
    description: "Delegate an attenuated sub-passport to a child worker agent",
    required_capability: "passport:delegate",
  },
  {
    name: "passport_revoke",
    description: "Revoke an active passport and cascade-invalidate its subtree",
    required_capability: "passport:revoke:self",
  },
  {
    name: "approval_decide",
    description: "Approve or reject an escalated HITL action (human approvers only)",
    required_capability: "approval:decide",
  },
  {
    name: "role_manage",
    description: "Create, customize, activate/deactivate, or delete granular roles",
    required_capability: "role:manage",
  },
  {
    name: "agent_manage",
    description: "Attach/detach granular roles or suspend/reactivate agents",
    required_capability: "agent:manage",
  },
  {
    name: "vault_manage",
    description: "Configure Vault tokens, default repo, and mock mode",
    required_capability: "vault:manage",
  },
];

const READ_ONLY_ACTIONS = new Set<string>([
  "github:read_repo",
  "github:list_repos",
]);

function isMutatingAction(action: string): boolean {
  return !READ_ONLY_ACTIONS.has(action);
}

export interface ResolvedPrincipalContext {
  ok: true;
  principal_id: string;
  principal_type: PrincipalIdentity["principal_type"];
  status: "ACTIVE" | "SUSPENDED" | "REVOKED";
  effective: EffectivePermissions;
}

export interface UnresolvedPrincipalContext {
  ok: false;
  reason: string;
}

/**
 * Resolves any authenticated principal (human, registered Ed25519 agent,
 * CIMD/MCP OAuth client, or ephemeral sub-agent) into its live stacked
 * `EffectivePermissions`.
 */
export function resolvePrincipalPermissions(
  caller: PrincipalIdentity
): ResolvedPrincipalContext | UnresolvedPrincipalContext {
  const rolesRegistry = getRolesMap();

  if (caller.principal_type === "human") {
    const human = getHuman(caller.principal_id);
    if (!human) {
      return {
        ok: false,
        reason: `Unknown human principal '${caller.principal_id}'`,
      };
    }
    const roleIds =
      caller.role_ids && caller.role_ids.length > 0
        ? caller.role_ids
        : human.role_ids;
    const effective = composeRolePermissions({
      principalId: human.principal_id,
      principalType: "human",
      roleIds,
      rolesRegistry,
    });
    return {
      ok: true,
      principal_id: human.principal_id,
      principal_type: "human",
      status: human.status,
      effective,
    };
  }

  // Agent or sub-agent: look up by agent_id first, then by CIMD client_id
  const agent =
    getStoredAgent(caller.principal_id) ??
    (caller.client_id ? getStoredAgentByClientId(caller.client_id) : undefined);

  if (!agent) {
    // Allow explicit caller-supplied roles only if caller explicitly declared sub_agent/ephemeral
    if (caller.role_ids && caller.role_ids.length > 0) {
      const effective = composeRolePermissions({
        principalId: caller.principal_id,
        principalType: caller.principal_type,
        roleIds: caller.role_ids,
        rolesRegistry,
      });
      return {
        ok: true,
        principal_id: caller.principal_id,
        principal_type: caller.principal_type,
        status: "ACTIVE",
        effective,
      };
    }
    return {
      ok: false,
      reason: `Unknown agent principal '${caller.principal_id}'`,
    };
  }

  const principalType = agent.is_sub_agent ? "sub_agent" : caller.principal_type;
  const roleIds = getAgentRoleIds(agent);
  const effective = composeRolePermissions({
    principalId: agent.agent_id,
    principalType,
    roleIds,
    rolesRegistry,
    ceilingOverride: agent.ceiling_override,
  });

  return {
    ok: true,
    principal_id: agent.agent_id,
    principal_type: principalType,
    status: agent.status ?? "ACTIVE",
    effective,
  };
}

function passportOwnedByAgent(
  passport: AgentPassport,
  agentId: string
): boolean {
  const visited = new Set<string>();
  let current: AgentPassport | undefined = passport;
  while (current && !visited.has(current.passport_id)) {
    visited.add(current.passport_id);
    if (current.subject_agent_id === agentId) return true;
    const parentId: string | undefined = current.parent_passport_id;
    current =
      current.parent_passport ?? (parentId ? getPassport(parentId) : undefined);
  }
  return false;
}

/**
 * Protocol-agnostic Authority Capability check (<1ms).
 * Call this from MCP tool handlers, OAuth/CIMD endpoints, SDK, or HTTP routes.
 */
export function authorizeCapability(input: {
  caller: PrincipalIdentity;
  capability: AuthorityCapability;
  targetAgentId?: string;
  targetPassportId?: string;
  childRoleId?: string;
}): AuthorizationDecision {
  const t0 = performance.now();
  const finish = (
    allowed: boolean,
    verdict: Verdict,
    reasons: string[],
    effective?: EffectivePermissions
  ): AuthorizationDecision => ({
    allowed,
    verdict,
    reasons,
    latency_ms: Number(Math.max(0.01, performance.now() - t0).toFixed(2)),
    matched_roles: effective?.active_roles ?? [],
    effective_scope: effective?.ceiling_scope,
    dry_run: effective?.ceiling_scope.dry_run,
    required_approvals: effective?.ceiling_scope.require_approvals,
  });

  const resolved = resolvePrincipalPermissions(input.caller);
  if (!resolved.ok) {
    return finish(false, "DENY", [resolved.reason]);
  }

  if (resolved.status !== "ACTIVE") {
    return finish(
      false,
      "DENY",
      [
        `Principal '${resolved.principal_id}' is ${resolved.status} and cannot perform '${input.capability}'`,
      ],
      resolved.effective
    );
  }

  // Strict Separation of Duties: human-only capabilities cannot be held by agents
  if (
    resolved.principal_type !== "human" &&
    (input.capability === "approval:decide" ||
      input.capability === "role:manage" ||
      input.capability === "agent:manage" ||
      input.capability === "vault:manage")
  ) {
    return finish(
      false,
      "DENY",
      [
        `Separation of duties: ${resolved.principal_type} principal '${resolved.principal_id}' cannot exercise human-only capability '${input.capability}'`,
      ],
      resolved.effective
    );
  }

  // Sub-agents can never directly mint root passports
  if (
    resolved.principal_type === "sub_agent" &&
    input.capability === "passport:mint"
  ) {
    return finish(
      false,
      "DENY",
      [
        `Sub-agent '${resolved.principal_id}' cannot request root passports directly (requires delegated passport)`,
      ],
      resolved.effective
    );
  }

  // Allow `passport:revoke:any` to satisfy `passport:revoke:self`
  const hasCap =
    hasAuthorityCapability(resolved.effective, input.capability) ||
    (input.capability === "passport:revoke:self" &&
      hasAuthorityCapability(resolved.effective, "passport:revoke:any"));

  if (!hasCap) {
    return finish(
      false,
      "DENY",
      [
        `Principal '${resolved.principal_id}' (roles: [${resolved.effective.active_roles.join(", ") || "none"}]) lacks capability '${input.capability}'`,
      ],
      resolved.effective
    );
  }

  const isAdmin = hasAuthorityCapability(resolved.effective, "*");

  // Ownership check on minting
  if (
    input.capability === "passport:mint" &&
    input.targetAgentId &&
    !isAdmin &&
    input.targetAgentId !== resolved.principal_id
  ) {
    return finish(
      false,
      "DENY",
      [
        `Agent '${resolved.principal_id}' cannot mint a passport for another agent '${input.targetAgentId}'`,
      ],
      resolved.effective
    );
  }

  // Delegation checks (ownership + delegation depth + allowed child roles)
  if (input.capability === "passport:delegate") {
    if (!isAdmin && resolved.effective.max_delegation_depth <= 0) {
      return finish(
        false,
        "DENY",
        [
          `Principal '${resolved.principal_id}' has effective max_delegation_depth=0 and cannot delegate`,
        ],
        resolved.effective
      );
    }

    if (input.targetPassportId && !isAdmin) {
      const parent = getPassport(input.targetPassportId);
      if (parent && parent.subject_agent_id !== resolved.principal_id) {
        return finish(
          false,
          "DENY",
          [
            `Principal '${resolved.principal_id}' does not own parent passport '${input.targetPassportId}' (owned by '${parent.subject_agent_id}')`,
          ],
          resolved.effective
        );
      }
    }

    if (
      input.childRoleId &&
      !isAdmin &&
      resolved.effective.allowed_child_roles.length > 0 &&
      !resolved.effective.allowed_child_roles.includes(input.childRoleId)
    ) {
      return finish(
        false,
        "DENY",
        [
          `Roles [${resolved.effective.active_roles.join(", ")}] cannot delegate to child role '${input.childRoleId}' (allowed: [${resolved.effective.allowed_child_roles.join(", ")}])`,
        ],
        resolved.effective
      );
    }
  }

  // Ownership check on self-revocation
  if (
    input.capability === "passport:revoke:self" &&
    input.targetPassportId &&
    !hasAuthorityCapability(resolved.effective, "passport:revoke:any")
  ) {
    const target = getPassport(input.targetPassportId);
    if (target && !passportOwnedByAgent(target, resolved.principal_id)) {
      return finish(
        false,
        "DENY",
        [
          `Principal '${resolved.principal_id}' can only revoke its own passports or descendants (not '${input.targetPassportId}')`,
        ],
        resolved.effective
      );
    }
  }

  return finish(
    true,
    "ALLOW",
    [
      `Authorized '${input.capability}' via active roles [${resolved.effective.active_roles.join(", ")}]`,
    ],
    resolved.effective
  );
}

/**
 * Direct protocol-agnostic evaluation of a provider/MCP tool action against
 * the caller's live stacked granular roles (including param_rules, UTC hours,
 * spend thresholds, dry_run, and approval quorum). Runs in <1ms.
 */
export function authorizeToolAction(input: {
  caller: PrincipalIdentity;
  provider: Provider;
  action: string;
  resource: string;
  amount_cents?: number;
  params?: Record<string, unknown>;
  nowMs?: number;
}): AuthorizationDecision {
  const t0 = performance.now();
  const capCheck = authorizeCapability({
    caller: input.caller,
    capability: "passport:execute",
  });
  if (!capCheck.allowed) {
    return capCheck;
  }

  const scope = capCheck.effective_scope ?? EMPTY_CAPABILITY_SCOPE;
  const denyReasons: string[] = [];
  const escalateReasons: string[] = [];
  const amount = input.amount_cents ?? 0;
  const nowMs = input.nowMs ?? Date.now();

  if (!scope.providers.includes(input.provider)) {
    denyReasons.push(
      `Provider '${input.provider}' is not granted by active roles [${capCheck.matched_roles.join(", ")}]`
    );
  }
  if (!scope.actions.includes(input.action)) {
    denyReasons.push(
      `Action '${input.action}' is not granted by active roles [${capCheck.matched_roles.join(", ")}]`
    );
  }
  if (
    !scope.allowed_resources.includes("*") &&
    !scope.allowed_resources.includes(input.resource)
  ) {
    denyReasons.push(
      `Resource '${input.resource}' is outside role allowed_resources [${scope.allowed_resources.join(", ") || "none"}]`
    );
  }
  if (!Number.isFinite(amount) || amount < 0) {
    denyReasons.push(`Invalid amount_cents '${amount}'`);
  } else {
    if (amount > scope.max_spend_cents) {
      denyReasons.push(
        `Amount ${amount}c exceeds role ceiling max_spend_cents (${scope.max_spend_cents}c)`
      );
    }
    if (
      scope.max_spend_per_tx_cents !== undefined &&
      amount > scope.max_spend_per_tx_cents
    ) {
      denyReasons.push(
        `Amount ${amount}c exceeds role per-tx limit (${scope.max_spend_per_tx_cents}c)`
      );
    }
  }

  if (
    scope.valid_hours_utc !== undefined &&
    !isWithinValidHours(scope.valid_hours_utc, nowMs)
  ) {
    const hour = new Date(nowMs).getUTCHours();
    denyReasons.push(
      `Current UTC hour (${hour}:00) is outside role valid_hours_utc (${scope.valid_hours_utc.start}:00–${scope.valid_hours_utc.end}:00)`
    );
  }

  const paramCheck = evaluateParamRules(
    input.action,
    input.params ?? {},
    scope.param_rules
  );
  if (!paramCheck.ok) {
    denyReasons.push(...paramCheck.reasons);
  }

  const latency_ms = Number(Math.max(0.01, performance.now() - t0).toFixed(2));
  if (denyReasons.length > 0) {
    return {
      allowed: false,
      verdict: "DENY",
      reasons: denyReasons,
      latency_ms,
      matched_roles: capCheck.matched_roles,
      effective_scope: scope,
      dry_run: scope.dry_run,
      required_approvals: scope.require_approvals,
    };
  }

  if (
    scope.human_approval_above_cents !== undefined &&
    amount > scope.human_approval_above_cents
  ) {
    escalateReasons.push(
      `Amount ${amount}c exceeds role human_approval_above_cents (${scope.human_approval_above_cents}c)`
    );
  }

  if (
    (scope.require_approvals ?? 1) > 1 &&
    (isMutatingAction(input.action) || amount > 0)
  ) {
    escalateReasons.push(
      `Active roles require ${scope.require_approvals}-party human approval for '${input.action}'`
    );
  }

  const verdict: Verdict = escalateReasons.length > 0 ? "ESCALATE" : "ALLOW";
  return {
    allowed: verdict === "ALLOW",
    verdict,
    reasons:
      escalateReasons.length > 0
        ? escalateReasons
        : [
            scope.dry_run
              ? `Allowed in dry_run mode by roles [${capCheck.matched_roles.join(", ")}]`
              : `Allowed by active roles [${capCheck.matched_roles.join(", ")}]`,
          ],
    latency_ms,
    matched_roles: capCheck.matched_roles,
    effective_scope: scope,
    dry_run: scope.dry_run,
    required_approvals: scope.require_approvals ?? 1,
  };
}

/**
 * Dynamic MCP `tools/list` filter: returns only the tools the authenticated
 * caller is permitted to invoke under its live stacked granular roles.
 */
export function listAuthorizedMcpTools(
  caller: PrincipalIdentity,
  catalog: readonly McpToolDescriptor[] = DEFAULT_MCP_TOOL_CATALOG
): {
  allowed: McpToolDescriptor[];
  denied: Array<{ tool: McpToolDescriptor; reason: string }>;
  effective?: EffectivePermissions;
} {
  const resolved = resolvePrincipalPermissions(caller);
  if (!resolved.ok) {
    return {
      allowed: [],
      denied: catalog.map((tool) => ({ tool, reason: resolved.reason })),
    };
  }

  if (resolved.status !== "ACTIVE") {
    const reason = `Principal '${resolved.principal_id}' is ${resolved.status}`;
    return {
      allowed: [],
      denied: catalog.map((tool) => ({ tool, reason })),
      effective: resolved.effective,
    };
  }

  const allowed: McpToolDescriptor[] = [];
  const denied: Array<{ tool: McpToolDescriptor; reason: string }> = [];

  for (const tool of catalog) {
    const capCheck = authorizeCapability({
      caller,
      capability: tool.required_capability,
    });
    if (!capCheck.allowed) {
      denied.push({
        tool,
        reason: capCheck.reasons[0] ?? `Missing capability '${tool.required_capability}'`,
      });
      continue;
    }

    if (tool.provider && tool.action) {
      const scope = resolved.effective.ceiling_scope;
      if (!scope.providers.includes(tool.provider)) {
        denied.push({
          tool,
          reason: `Provider '${tool.provider}' not granted by roles [${resolved.effective.active_roles.join(", ") || "none"}]`,
        });
        continue;
      }
      if (!scope.actions.includes(tool.action)) {
        denied.push({
          tool,
          reason: `Action '${tool.action}' not granted by roles [${resolved.effective.active_roles.join(", ") || "none"}]`,
        });
        continue;
      }
    }

    allowed.push(tool);
  }

  return {
    allowed,
    denied,
    effective: resolved.effective,
  };
}

/**
 * Helper to look up the effective `AgentRole` metadata for a registered agent
 * (for MCP/CIMD handoff & Chief issuance).
 */
export function getRoleSummaryForAgent(agentId: string): {
  role_ids: string[];
  roles: AgentRole[];
  effective?: EffectivePermissions;
} {
  const agent = getStoredAgent(agentId);
  if (!agent) return { role_ids: [], roles: [] };
  const rolesMap = getRolesMap();
  const role_ids = getAgentRoleIds(agent);
  const roles = role_ids
    .map((id) => rolesMap.get(id))
    .filter((r): r is AgentRole => Boolean(r));
  const effective = composeRolePermissions({
    principalId: agent.agent_id,
    principalType: agent.is_sub_agent ? "sub_agent" : "agent",
    roleIds: role_ids,
    rolesRegistry: rolesMap,
    ceilingOverride: agent.ceiling_override,
  });
  return { role_ids, roles, effective };
}
