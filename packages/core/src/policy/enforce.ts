import type {
  AgentPassport,
  ExecutionRequest,
  ParamRule,
  ValidHoursUtc,
  Verdict,
} from "@agent-passport/contracts";
import { actionDef, catalogCheck } from "../catalog";
import {
  verifyPassportChain,
  verifyRequestSignature,
} from "../crypto/passport";
import {
  consumeNonce,
  getPassportUsage,
  getRolesMap,
  getRootKeys,
  getStoredAgent,
  isChainActive,
  recordDenialStrike,
} from "../store";
import {
  applyPartialScopeRestriction,
  composeRolePermissions,
  getAgentRoleIds,
} from "../auth/roles";

// ============================================================================
// OWNED BY: DEV 1 (see DEV1_CORE_VAULT.md)
// Pure headless Layer 1 Deterministic Policy Engine (<1ms, zero LLM calls).
// Combines Ed25519 verification, replay protection, quotas, time windows,
// parameter predicates, live granular roles, taint escalation, and probing auto-quarantine.
// ============================================================================

const MAX_REGEX_PATTERN_LENGTH = 128;

export interface DeterministicPolicyOptions {
  /** Override current timestamp (ms) for deterministic testing. */
  nowMs?: number;
  /**
   * Set when re-checking a request a person just approved: its nonce was already used and its
   * timestamp is old by now, and a denial is not the agent probing.
   */
  recheck?: boolean;
  /** The caller's LLM judge reads untrusted_context, so its presence alone needs no approval. */
  contextIsJudged?: boolean;
  /** Number of denials within strike window before auto-quarantine (default: 3). */
  strikeThreshold?: number;
  /** Strike sliding window in ms (default: 60_000). */
  strikeWindowMs?: number;
  /**
   * Skip Ed25519 request_signature check when caller identity was already
   * authenticated via an MCP OAuth 2.1 Bearer session (default: false).
   */
  skipRequestSignature?: boolean;
  /**
   * Enforce live agent status, role membership, role versions, and stacked
   * guardrail roles on every node in the passport chain (default: true).
   */
  enforceLiveRoles?: boolean;
}

export interface DeterministicPolicyResult {
  verdict: Verdict;
  reasons: string[];
  latency_ms: number;
  dry_run: boolean;
  required_approvals: number;
  auto_quarantined: boolean;
  quarantined_ids: string[];
  chain_ids: string[];
}

function isMutatingAction(action: string): boolean {
  return actionDef(action)?.kind !== "read";
}

function isActionAllowed(
  action: string,
  allowedActions: readonly string[]
): boolean {
  if (allowedActions.includes(action)) return true;
  if (action.startsWith("mcp:")) {
    if (allowedActions.includes("mcp:*")) return true;
    const parts = action.split(":");
    if (parts.length >= 3 && allowedActions.includes(`mcp:${parts[1]}:*`)) {
      return true;
    }
  }
  return false;
}

/**
 * Checks whether `nowMs` (default `Date.now()`) falls inside `validHours` UTC.
 * Supports daytime windows (e.g. 9..17) and overnight wrap-around (e.g. 22..6).
 */
export function isWithinValidHours(
  validHours: ValidHoursUtc,
  nowMs = Date.now()
): boolean {
  const hour = new Date(nowMs).getUTCHours();
  const start = ((Math.floor(validHours.start) % 24) + 24) % 24;
  const end = Math.floor(validHours.end);

  if (validHours.start === 0 && end >= 24) return true;
  const normEnd = end === 24 ? 24 : ((end % 24) + 24) % 24;

  if (start < normEnd) {
    return hour >= start && hour < normEnd;
  }
  if (start > normEnd) {
    return hour >= start || hour < normEnd;
  }
  return false;
}

function extractStringValues(
  params: Record<string, unknown>,
  keys: readonly string[]
): string[] {
  const out: string[] = [];
  for (const key of keys) {
    const val = params[key];
    if (typeof val === "string" && val.trim()) {
      out.push(val.trim());
    } else if (Array.isArray(val)) {
      for (const item of val) {
        if (typeof item === "string" && item.trim()) {
          out.push(item.trim());
        }
      }
    }
  }
  return out;
}

/**
 * Deterministically validates `params` against any matching `ParamRule`s for `action`.
 */
export function evaluateParamRules(
  action: string,
  params: Record<string, unknown>,
  rules?: readonly ParamRule[]
): { ok: boolean; reasons: string[] } {
  if (!rules || rules.length === 0) {
    return { ok: true, reasons: [] };
  }

  const reasons: string[] = [];
  const matchingRules = rules.filter(
    (r) => r.action === action || r.action === "*"
  );

  if (matchingRules.length === 0) {
    return { ok: true, reasons: [] };
  }

  let serializedParams: string | undefined;

  for (const rule of matchingRules) {
    if (rule.required_labels && rule.required_labels.length > 0) {
      const provided = new Set(
        extractStringValues(params, ["labels"]).map((l) => l.toLowerCase())
      );
      for (const required of rule.required_labels) {
        if (!provided.has(required.trim().toLowerCase())) {
          reasons.push(
            `Action '${action}' requires label '${required}' in params.labels`
          );
        }
      }
    }

    if (rule.allowed_branch_prefixes && rule.allowed_branch_prefixes.length > 0) {
      const branches = extractStringValues(params, [
        "branch",
        "head",
        "base",
        "ref",
      ]);
      for (const branch of branches) {
        const cleanBranch = branch.replace(/^refs\/heads\//, "");
        const allowed = rule.allowed_branch_prefixes.some((prefix) =>
          cleanBranch.startsWith(prefix)
        );
        if (!allowed) {
          reasons.push(
            `Branch '${cleanBranch}' violates allowed_branch_prefixes [${rule.allowed_branch_prefixes.join(", ")}]`
          );
        }
      }
    }

    if (
      rule.allowed_recipient_domains &&
      rule.allowed_recipient_domains.length > 0
    ) {
      const allowedDomains = new Set(
        rule.allowed_recipient_domains.map((d) => d.trim().toLowerCase())
      );
      const recipients = extractStringValues(params, [
        "to",
        "recipient",
        "recipients",
        "email",
        "cc",
        "bcc",
      ]);
      for (const recipient of recipients) {
        const atIdx = recipient.lastIndexOf("@");
        const domain =
          atIdx >= 0 ? recipient.slice(atIdx + 1).toLowerCase() : recipient.toLowerCase();
        if (!allowedDomains.has(domain)) {
          reasons.push(
            `Recipient '${recipient}' violates allowed_recipient_domains [${rule.allowed_recipient_domains.join(", ")}]`
          );
        }
      }
    }

    if (rule.blocked_patterns && rule.blocked_patterns.length > 0) {
      if (serializedParams === undefined) {
        serializedParams = JSON.stringify(params ?? {});
      }
      for (const rawPattern of rule.blocked_patterns) {
        if (!rawPattern || rawPattern.length > MAX_REGEX_PATTERN_LENGTH) {
          reasons.push(`Invalid blocked_pattern rule for '${action}'`);
          continue;
        }
        try {
          const regex = new RegExp(rawPattern, "i");
          if (regex.test(serializedParams)) {
            reasons.push(
              `Request params matched blocked pattern '${rawPattern}' for '${action}'`
            );
          }
        } catch {
          reasons.push(`Malformed blocked_pattern '${rawPattern}' for '${action}'`);
        }
      }
    }
  }

  return { ok: reasons.length === 0, reasons };
}

function collectChain(passport: AgentPassport): AgentPassport[] {
  const chain: AgentPassport[] = [];
  const visited = new Set<string>();
  let current: AgentPassport | undefined = passport;
  while (current && !visited.has(current.passport_id)) {
    visited.add(current.passport_id);
    chain.push(current);
    current = current.parent_passport;
  }
  return chain;
}

/**
 * Total spend and call limits, for the passport and every one above it. Also called right before
 * executing: other requests may have used the budget while this one was being judged.
 */
export function checkQuotas(passport: AgentPassport, amount: number): string[] {
  const reasons: string[] = [];
  for (const { passport_id, scope } of collectChain(passport)) {
    const usage = getPassportUsage(passport_id);
    if (amount > 0 && usage.spent_cents + amount > scope.max_spend_cents) {
      reasons.push(
        `Amount ${amount}c exceeds spend cap ${scope.max_spend_cents}c (${usage.spent_cents}c already spent) on '${passport_id}'`
      );
    }
    if (scope.max_calls !== undefined && usage.calls + 1 > scope.max_calls) {
      reasons.push(`Call quota exceeded on '${passport_id}' (${usage.calls}/${scope.max_calls} calls used)`);
    }
  }
  return reasons;
}

/**
 * Full Layer 1 Deterministic Policy Evaluation (<1ms, zero LLM cost).
 * Enforces Ed25519 chain + request signature, active status + idle TTL,
 * replay nonces, scope/resource/action permissions, cumulative & per-tx spend,
 * call quotas, execution hours, param predicates, taint escalation, dry-run
 * inheritance, quorum requirement, and probing auto-quarantine.
 */
export function evaluateDeterministicPolicy(
  req: ExecutionRequest,
  options: DeterministicPolicyOptions = {}
): DeterministicPolicyResult {
  const t0 = performance.now();
  const nowMs = options.nowMs ?? Date.now();
  const denyReasons: string[] = [];
  const escalateReasons: string[] = [];

  const chain = collectChain(req.passport);
  const chainIds = chain.map((p) => p.passport_id).reverse(); // root -> leaf
  let effectiveDryRun = chain.some((p) => p.scope.dry_run === true);
  let requiredApprovals = chain.reduce(
    (max, p) => Math.max(max, p.scope.require_approvals ?? 1),
    1
  );

  // 1. Cryptographic passport chain verification (signatures, TTL, attenuation, depth)
  const chainCheck = verifyPassportChain(req.passport, getRootKeys().pubkey);
  if (!chainCheck.valid) {
    denyReasons.push(...chainCheck.reasons);
  }

  // 2. Ed25519 request signature verification
  if (!options.skipRequestSignature && !verifyRequestSignature(req)) {
    denyReasons.push("Invalid Ed25519 request_signature for subject agent");
  }
  // Only the agent itself may use up a nonce or earn strikes. Otherwise anyone who knows a
  // passport id could get it frozen with forged requests.
  const authentic = denyReasons.length === 0;

  // 3. Cascading active status + idle TTL check
  const activeCheck = isChainActive(req.passport);
  if (!activeCheck.active) {
    denyReasons.push(
      activeCheck.reason ?? `Passport chain is ${activeCheck.status}`
    );
  }

  // 3b. Live Agent Status & Granular Stacked Role Enforcement (<1ms kill switch & guardrail snap-on)
  if (options.enforceLiveRoles !== false) {
    const rolesMap = getRolesMap();
    const amountForRoles = req.amount_cents ?? 0;

    for (const node of chain) {
      const agent = getStoredAgent(node.subject_agent_id);
      if (!agent) continue;

      if (agent.status && agent.status !== "ACTIVE") {
        denyReasons.push(
          `Agent '${agent.agent_id}' is ${agent.status} (blocking passport '${node.passport_id}')`
        );
        continue;
      }

      const assignedRoleIds = getAgentRoleIds(agent);
      const stampedRoles =
        node.role_ids && node.role_ids.length > 0
          ? node.role_ids
          : node.role_id
            ? [node.role_id]
            : [];

      // Verify stamped roles at mint time have not been detached, deactivated, or version-revoked
      for (const stampedRoleId of stampedRoles) {
        if (!assignedRoleIds.includes(stampedRoleId)) {
          denyReasons.push(
            `Role '${stampedRoleId}' was removed from agent '${agent.agent_id}' (invalidating '${node.passport_id}')`
          );
          continue;
        }
        const roleDef = rolesMap.get(stampedRoleId);
        if (!roleDef || roleDef.active === false) {
          denyReasons.push(
            `Role '${stampedRoleId}' is inactive or deleted (invalidating '${node.passport_id}')`
          );
          continue;
        }
        const stampedVersion = node.role_versions?.[stampedRoleId];
        if (
          stampedVersion !== undefined &&
          (roleDef.revoked_before_version ?? 0) > stampedVersion
        ) {
          denyReasons.push(
            `Role '${stampedRoleId}' was version-revoked (v${stampedVersion} < v${roleDef.revoked_before_version})`
          );
        }
      }

      // Re-evaluate live stacked roles (or custom ceiling_scope + attached restrict guardrails)
      if (assignedRoleIds.length > 0 || agent.ceiling_custom) {
        let liveScope = agent.ceiling_scope;
        let activeRoleLabels: string[] = [];

        if (agent.ceiling_custom) {
          // User explicitly edited this agent's ceiling_scope; keep it as the base
          // and monotonically intersect any attached `mode: "restrict"` guardrails.
          for (const roleId of assignedRoleIds) {
            const roleDef = rolesMap.get(roleId);
            if (!roleDef || roleDef.active === false) continue;
            activeRoleLabels.push(roleDef.role_id);
            if (roleDef.mode === "restrict") {
              const restriction = roleDef.scope_restrictions ?? roleDef.ceiling_scope;
              if (restriction) {
                liveScope = applyPartialScopeRestriction(liveScope, restriction);
              }
            }
          }
          if (activeRoleLabels.length === 0) activeRoleLabels = ["custom_policy"];
        } else {
          const liveEffective = composeRolePermissions({
            principalId: agent.agent_id,
            principalType: agent.is_sub_agent ? "sub_agent" : "agent",
            roleIds: assignedRoleIds,
            rolesRegistry: rolesMap,
            ceilingOverride: agent.ceiling_override,
          });
          liveScope = liveEffective.ceiling_scope;
          activeRoleLabels = liveEffective.active_roles;
        }

        if (!liveScope.providers.includes(req.provider)) {
          denyReasons.push(
            `Provider '${req.provider}' is no longer permitted by agent '${agent.agent_id}' live policy [${activeRoleLabels.join(", ") || "none"}]`
          );
        }
        if (!isActionAllowed(req.action, liveScope.actions)) {
          denyReasons.push(
            `Action '${req.action}' is no longer permitted by agent '${agent.agent_id}' live policy [${activeRoleLabels.join(", ") || "none"}]`
          );
        }
        if (
          !liveScope.allowed_resources.includes("*") &&
          !liveScope.allowed_resources.includes(req.resource)
        ) {
          denyReasons.push(
            `Resource '${req.resource}' is outside agent '${agent.agent_id}' live policy resources`
          );
        }
        if (
          Number.isFinite(amountForRoles) &&
          amountForRoles > liveScope.max_spend_cents
        ) {
          denyReasons.push(
            `Amount ${amountForRoles}c exceeds agent '${agent.agent_id}' live role cap ${liveScope.max_spend_cents}c`
          );
        }
        if (
          liveScope.max_spend_per_tx_cents !== undefined &&
          amountForRoles > liveScope.max_spend_per_tx_cents
        ) {
          denyReasons.push(
            `Amount ${amountForRoles}c exceeds agent '${agent.agent_id}' live role per-tx cap ${liveScope.max_spend_per_tx_cents}c`
          );
        }
        if (
          liveScope.valid_hours_utc !== undefined &&
          !isWithinValidHours(liveScope.valid_hours_utc, nowMs)
        ) {
          const currentHour = new Date(nowMs).getUTCHours();
          denyReasons.push(
            `Current UTC hour (${currentHour}:00) is outside live role valid_hours_utc (${liveScope.valid_hours_utc.start}:00–${liveScope.valid_hours_utc.end}:00) on agent '${agent.agent_id}'`
          );
        }

        const liveParamCheck = evaluateParamRules(
          req.action,
          req.params ?? {},
          liveScope.param_rules
        );
        if (!liveParamCheck.ok) {
          denyReasons.push(...liveParamCheck.reasons);
        }

        if (liveScope.dry_run === true) {
          effectiveDryRun = true;
        }
        if (liveScope.require_approvals !== undefined) {
          requiredApprovals = Math.max(
            requiredApprovals,
            liveScope.require_approvals
          );
        }
        if (
          liveScope.human_approval_above_cents !== undefined &&
          amountForRoles > liveScope.human_approval_above_cents
        ) {
          escalateReasons.push(
            `Amount ${amountForRoles}c exceeds live role human_approval_above_cents (${liveScope.human_approval_above_cents}c) on agent '${agent.agent_id}'`
          );
        }
      }
    }
  }

  // 4. Replay protection (nonce + request_timestamp)
  if (options.recheck) {
    // Already checked when the request first arrived.
  } else if (req.nonce !== undefined && authentic) {
    const nonceCheck = consumeNonce(req.nonce, req.request_timestamp);
    if (!nonceCheck.ok && nonceCheck.reason) {
      denyReasons.push(nonceCheck.reason);
    }
  } else if (req.request_timestamp !== undefined) {
    if (
      !Number.isFinite(req.request_timestamp) ||
      Math.abs(nowMs - req.request_timestamp) > 60_000
    ) {
      denyReasons.push("Request timestamp outside allowed ±60s window");
    }
  }

  // 5. Base scope checks (provider, action, resource, spend)
  const leafScope = req.passport.scope;
  const amount = req.amount_cents ?? 0;

  if (!leafScope.providers.includes(req.provider)) {
    denyReasons.push(
      `Provider '${req.provider}' not authorized in passport '${req.passport.passport_id}'`
    );
  }
  if (!isActionAllowed(req.action, leafScope.actions)) {
    denyReasons.push(
      `Action '${req.action}' not authorized in passport '${req.passport.passport_id}'`
    );
  }
  if (
    !leafScope.allowed_resources.includes("*") &&
    !leafScope.allowed_resources.includes(req.resource)
  ) {
    denyReasons.push(
      `Resource '${req.resource}' not in allowed_resources for passport '${req.passport.passport_id}'`
    );
  }
  if (!Number.isFinite(amount) || amount < 0) {
    denyReasons.push(`Invalid amount_cents '${amount}'`);
  }

  const catalog =
    req.provider === "mcp"
      ? { deny: [] as string[], malformed: [] as string[], human: [] as string[] }
      : catalogCheck(req);
  denyReasons.push(...catalog.deny);
  escalateReasons.push(...catalog.human);

  // 6. Extended chain-wide deterministic checks (cumulative spend, per-tx spend,
  //    call quotas, valid UTC hours, and param predicates)
  denyReasons.push(...checkQuotas(req.passport, amount));
  for (const node of chain) {
    const scope = node.scope;
    const usage = getPassportUsage(node.passport_id);

    if (
      scope.max_spend_per_tx_cents !== undefined &&
      amount > scope.max_spend_per_tx_cents
    ) {
      denyReasons.push(
        `Amount ${amount}c exceeds per-tx limit ${scope.max_spend_per_tx_cents}c on '${node.passport_id}'`
      );
    }

    if (
      scope.valid_hours_utc !== undefined &&
      !isWithinValidHours(scope.valid_hours_utc, nowMs)
    ) {
      const currentHour = new Date(nowMs).getUTCHours();
      denyReasons.push(
        `Current UTC hour (${currentHour}:00) is outside valid_hours_utc (${scope.valid_hours_utc.start}:00–${scope.valid_hours_utc.end}:00) on '${node.passport_id}'`
      );
    }

    const paramCheck = evaluateParamRules(
      req.action,
      req.params ?? {},
      scope.param_rules
    );
    if (!paramCheck.ok) {
      denyReasons.push(...paramCheck.reasons);
    }

    // The running total, so splitting a payment does not avoid approval.
    const total = usage.spent_cents + amount;
    if (
      scope.human_approval_above_cents !== undefined &&
      amount > 0 &&
      total > scope.human_approval_above_cents
    ) {
      escalateReasons.push(
        `Total of ${total}c exceeds human_approval_above_cents (${scope.human_approval_above_cents}c) on '${node.passport_id}'`
      );
    }
  }

  // Handle DENY immediately (with optional probing auto-quarantine)
  if (denyReasons.length + catalog.malformed.length > 0) {
    const probing = authentic && denyReasons.length > 0 && !options.recheck;
    denyReasons.push(...catalog.malformed);
    let autoQuarantined = false;
    let quarantinedIds: string[] = [];

    if (probing) {
      const strikeRes = recordDenialStrike(
        req.passport.passport_id,
        denyReasons[0],
        {
          threshold: options.strikeThreshold,
          windowMs: options.strikeWindowMs,
        }
      );
      autoQuarantined = strikeRes.auto_quarantined;
      quarantinedIds = strikeRes.quarantined_ids;
      if (autoQuarantined) {
        denyReasons.push(
          `Auto-quarantined subtree (${quarantinedIds.join(", ")}) after ${strikeRes.strikes} repeated policy denials`
        );
      }
    }

    const latency_ms = Number(Math.max(0.01, performance.now() - t0).toFixed(2));
    return {
      verdict: "DENY",
      reasons: denyReasons,
      latency_ms,
      dry_run: effectiveDryRun,
      required_approvals: requiredApprovals,
      auto_quarantined: autoQuarantined,
      quarantined_ids: quarantinedIds,
      chain_ids: chainIds,
    };
  }

  // 7. Taint-gated escalation: untrusted/tainted input + mutating or spend action
  const hasContext = Boolean(req.untrusted_context?.trim());
  const isTainted = hasContext ? !options.contextIsJudged : req.input_tainted === true;
  if (isTainted && (isMutatingAction(req.action) || amount > 0)) {
    escalateReasons.push(
      `Tainted/untrusted input cannot trigger mutating or spend action '${req.action}' without approval`
    );
  }

  // 8. Quorum escalation: require_approvals > 1 on mutating/spend actions
  if (requiredApprovals > 1 && (isMutatingAction(req.action) || amount > 0)) {
    escalateReasons.push(
      `Passport requires ${requiredApprovals}-party quorum approval for '${req.action}'`
    );
  }

  const latency_ms = Number(Math.max(0.01, performance.now() - t0).toFixed(2));
  const verdict: Verdict = escalateReasons.length > 0 ? "ESCALATE" : "ALLOW";

  return {
    verdict,
    reasons:
      escalateReasons.length > 0
        ? escalateReasons
        : [
            effectiveDryRun
              ? "All deterministic checks passed (dry_run mode enforced)"
              : "All deterministic checks passed",
          ],
    latency_ms,
    dry_run: effectiveDryRun,
    required_approvals: requiredApprovals,
    auto_quarantined: false,
    quarantined_ids: [],
    chain_ids: chainIds,
  };
}
