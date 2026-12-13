import {
  PassportManifestSchema,
  SignedPassportArtifactSchema,
  type AgentPassport,
  type AgentRole,
  type PassportManifest,
  type PassportManifestDiff,
  type PassportManifestDiffItem,
  type SignedPassportArtifact,
} from "@agent-passport/contracts";
import { verifyPassportChain } from "../crypto/passport";
import {
  assignAgentRoles,
  getRole,
  getRootKeys,
  getStateSnapshot,
  getStoredAgent,
  getStoredUpstreamMcpServer,
  listRoles,
  listUpstreamMcpServers,
  updateAgentHouseRules,
  upsertRole,
} from "../store";
import { scanOutboundParams } from "../vault/dlp";
import { registerUpstreamMcpServer } from "../vault/mcp-upstream";
import type { CimdResolveOptions } from "../auth/cimd";

// ============================================================================
// .passport Policy-as-Code Parser, Security Differ, Importer, Exporter &
// Offline Signed Passport Verifier. Zero external YAML deps & zero UI deps!
// ============================================================================

const DESTRUCTIVE_ACTION_PATTERNS = [/delete/i, /destroy/i, /drop/i, /\*/];

function parseScalar(raw: string): unknown {
  const trimmed = raw.trim();
  if (trimmed === "" || trimmed === "null" || trimmed === "~") return null;
  if (trimmed === "true") return true;
  if (trimmed === "false") return false;

  // Quoted strings
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1);
  }

  // Inline JSON/YAML array: [a, b, "c"]
  if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
    const inner = trimmed.slice(1, -1).trim();
    if (!inner) return [];
    const items: unknown[] = [];
    let current = "";
    let quote: string | null = null;
    for (let i = 0; i < inner.length; i++) {
      const ch = inner[i];
      if (quote) {
        if (ch === quote) quote = null;
        current += ch;
      } else if (ch === '"' || ch === "'") {
        quote = ch;
        current += ch;
      } else if (ch === ",") {
        items.push(parseScalar(current));
        current = "";
      } else {
        current += ch;
      }
    }
    if (current.trim()) items.push(parseScalar(current));
    return items;
  }

  // Inline empty object {}
  if (trimmed === "{}") return {};

  // Currency shorthand ($200 -> 20000 cents, $12.50 -> 1250 cents)
  const dollarMatch = /^\$(\d+(?:\.\d{1,2})?)$/.exec(trimmed);
  if (dollarMatch) {
    return Math.round(Number(dollarMatch[1]) * 100);
  }

  // Duration shorthand (30m -> 1800, 1h -> 3600, 90s -> 90)
  const durMatch = /^(\d+)(s|m|h)$/.exec(trimmed);
  if (durMatch) {
    const n = Number(durMatch[1]);
    const unit = durMatch[2];
    if (unit === "s") return n;
    if (unit === "m") return n * 60;
    if (unit === "h") return n * 3600;
  }

  // Pure integer/float
  if (/^-?\d+(?:\.\d+)?$/.test(trimmed)) {
    return Number(trimmed);
  }

  return trimmed;
}

function stripYamlComment(line: string): string {
  let quote: string | null = null;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quote) {
      if (ch === quote && line[i - 1] !== "\\") quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === "#" && (i === 0 || /\s/.test(line[i - 1]))) {
      return line.slice(0, i).trimEnd();
    }
  }
  return line.trimEnd();
}

/**
 * Lightweight deterministic YAML subset parser for `.passport` manifests
 * (nested maps, block lists, inline arrays, `$200` currency & `30m` TTL shorthands).
 */
export function parseSimpleYaml(content: string): Record<string, unknown> {
  const rawLines = content.replace(/\r\n/g, "\n").split("\n");
  const lines: Array<{ indent: number; text: string }> = [];

  for (const rawLine of rawLines) {
    const cleaned = stripYamlComment(rawLine);
    if (!cleaned.trim()) continue;
    const indent = cleaned.length - cleaned.trimStart().length;
    lines.push({ indent, text: cleaned.trim() });
  }

  let idx = 0;

  function parseBlock(minIndent: number): unknown {
    if (idx >= lines.length || lines[idx].indent < minIndent) {
      return {};
    }

    // List block
    if (lines[idx].text.startsWith("- ")) {
      const listIndent = lines[idx].indent;
      const arr: unknown[] = [];
      while (
        idx < lines.length &&
        lines[idx].indent === listIndent &&
        lines[idx].text.startsWith("- ")
      ) {
        const itemText = lines[idx].text.slice(2).trim();
        idx++;
        if (!itemText) {
          arr.push(parseBlock(listIndent + 1));
        } else {
          arr.push(parseScalar(itemText));
        }
      }
      return arr;
    }

    // Object block
    const mapIndent = lines[idx].indent;
    const obj: Record<string, unknown> = {};
    while (idx < lines.length && lines[idx].indent === mapIndent) {
      const line = lines[idx].text;
      if (line.startsWith("- ")) break;
      let key: string;
      let rest: string;
      if (line.startsWith('"') || line.startsWith("'")) {
        const quote = line[0];
        let endQuote = -1;
        for (let i = 1; i < line.length; i++) {
          if (line[i] === quote && line[i - 1] !== "\\") {
            endQuote = i;
            break;
          }
        }
        const colonIdx = endQuote > 0 ? line.indexOf(":", endQuote + 1) : -1;
        if (colonIdx <= 0) {
          throw new Error(`Invalid .passport YAML syntax near: '${line}'`);
        }
        key = line.slice(1, endQuote);
        rest = line.slice(colonIdx + 1).trim();
      } else if (line.endsWith(":")) {
        key = line.slice(0, -1).trim();
        rest = "";
      } else {
        const colonIdx = line.indexOf(":");
        if (colonIdx <= 0) {
          throw new Error(`Invalid .passport YAML syntax near: '${line}'`);
        }
        key = line.slice(0, colonIdx).trim();
        rest = line.slice(colonIdx + 1).trim();
      }
      idx++;

      if (rest === "") {
        if (idx < lines.length && lines[idx].indent > mapIndent) {
          obj[key] = parseBlock(lines[idx].indent);
        } else {
          obj[key] = {};
        }
      } else {
        obj[key] = parseScalar(rest);
      }
    }
    return obj;
  }

  const root = parseBlock(0);
  if (!root || typeof root !== "object" || Array.isArray(root)) {
    throw new Error(".passport manifest root must be a key-value map");
  }
  return root as Record<string, unknown>;
}

function normalizeShorthandAliases(raw: Record<string, unknown>): Record<string, unknown> {
  const copy: Record<string, unknown> = { ...raw };

  if (copy.roles && typeof copy.roles === "object" && !Array.isArray(copy.roles)) {
    const normalizedRoles: Record<string, unknown> = {};
    for (const [roleId, roleVal] of Object.entries(
      copy.roles as Record<string, unknown>
    )) {
      if (!roleVal || typeof roleVal !== "object" || Array.isArray(roleVal)) {
        normalizedRoles[roleId] = roleVal;
        continue;
      }
      const r = { ...(roleVal as Record<string, unknown>) };
      if (r.autonomy !== undefined && r.autonomy_level === undefined) {
        r.autonomy_level = r.autonomy;
        delete r.autonomy;
      }
      if (r.can_delegate !== undefined && r.allowed_child_roles === undefined) {
        r.allowed_child_roles = r.can_delegate;
        delete r.can_delegate;
      }
      if (r.max_ttl !== undefined && r.max_ttl_seconds === undefined) {
        r.max_ttl_seconds = r.max_ttl;
        delete r.max_ttl;
      }
      if (r.scope && typeof r.scope === "object" && !Array.isArray(r.scope)) {
        const s = { ...(r.scope as Record<string, unknown>) };
        if (s.resources !== undefined && s.allowed_resources === undefined) {
          s.allowed_resources = s.resources;
          delete s.resources;
        }
        if (s.max_spend !== undefined && s.max_spend_cents === undefined) {
          s.max_spend_cents = s.max_spend;
          delete s.max_spend;
        }
        if (
          s.human_approval_above !== undefined &&
          s.human_approval_above_cents === undefined
        ) {
          s.human_approval_above_cents = s.human_approval_above;
          delete s.human_approval_above;
        }
        r.scope = s;
      }
      normalizedRoles[roleId] = r;
    }
    copy.roles = normalizedRoles;
  }

  return copy;
}

/**
 * Parses and validates a `.passport` file (YAML or JSON).
 * Enforces the zero-secret invariant by rejecting files containing raw tokens/keys.
 */
export function parsePassportManifest(rawContent: string): PassportManifest {
  const trimmed = rawContent.trim();
  if (!trimmed) {
    throw new Error(".passport manifest content is empty");
  }

  // Enforce zero-secret invariant: reject raw credentials committed into .passport!
  const dlp = scanOutboundParams({ manifest: trimmed });
  if (!dlp.ok) {
    throw new Error(
      `Refusing to load .passport manifest containing raw secrets (${dlp.findings.map((f) => f.category).join(", ")}). Use 'secret_env' references instead of raw keys!`
    );
  }

  let parsedRaw: Record<string, unknown>;
  if (trimmed.startsWith("{")) {
    const json = JSON.parse(trimmed);
    if (!json || typeof json !== "object" || Array.isArray(json)) {
      throw new Error(".passport JSON root must be an object");
    }
    parsedRaw = json as Record<string, unknown>;
  } else {
    parsedRaw = parseSimpleYaml(trimmed);
  }

  const normalized = normalizeShorthandAliases(parsedRaw);
  const validated = PassportManifestSchema.safeParse(normalized);
  if (!validated.success) {
    throw new Error(
      `Invalid .passport manifest: ${validated.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`
    );
  }

  return validated.data;
}

/**
 * Computes a security-focused diff before applying a `.passport` manifest.
 * Flags spend increases, destructive actions, and new external upstream MCP servers.
 */
export function diffPassportManifest(
  manifest: PassportManifest
): PassportManifestDiff {
  const items: PassportManifestDiffItem[] = [];
  const warnings: string[] = [];

  for (const [roleId, roleDef] of Object.entries(manifest.roles)) {
    const existing = getRole(roleId);
    const destructive = roleDef.scope.actions.filter((a) =>
      DESTRUCTIVE_ACTION_PATTERNS.some((p) => p.test(a))
    );

    if (!existing) {
      const highRisk =
        roleDef.scope.max_spend_cents > 0 || destructive.length > 0;
      items.push({
        kind: "role",
        id: roleId,
        change: "create",
        risk: highRisk ? "high" : "low",
        summary: `Create role '${roleDef.display_name}' (${roleDef.autonomy_level}, max spend $${(roleDef.scope.max_spend_cents / 100).toFixed(2)}, actions: ${roleDef.scope.actions.join(", ")})`,
      });
      if (destructive.length > 0) {
        warnings.push(
          `Role '${roleId}' grants wildcard/destructive action(s): ${destructive.join(", ")}`
        );
      }
      if (roleDef.scope.max_spend_cents > 0) {
        warnings.push(
          `New role '${roleId}' permits spend up to $${(roleDef.scope.max_spend_cents / 100).toFixed(2)}`
        );
      }
    } else {
      const spendIncreased =
        roleDef.scope.max_spend_cents > existing.ceiling_scope.max_spend_cents;
      const depthIncreased =
        roleDef.max_delegation_depth > existing.max_delegation_depth;
      const newActions = roleDef.scope.actions.filter(
        (a) => !existing.ceiling_scope.actions.includes(a)
      );
      const changed =
        spendIncreased ||
        depthIncreased ||
        newActions.length > 0 ||
        roleDef.scope.max_spend_cents !== existing.ceiling_scope.max_spend_cents ||
        roleDef.scope.actions.length !== existing.ceiling_scope.actions.length;

      const highRisk =
        spendIncreased || depthIncreased || destructive.some((d) => newActions.includes(d));

      if (spendIncreased) {
        warnings.push(
          `Role '${roleId}' widens max_spend from $${(existing.ceiling_scope.max_spend_cents / 100).toFixed(2)} to $${(roleDef.scope.max_spend_cents / 100).toFixed(2)}`
        );
      }
      if (depthIncreased) {
        warnings.push(
          `Role '${roleId}' widens max_delegation_depth from ${existing.max_delegation_depth} to ${roleDef.max_delegation_depth}`
        );
      }
      if (newActions.length > 0) {
        warnings.push(
          `Role '${roleId}' adds action(s): ${newActions.join(", ")}`
        );
      }

      items.push({
        kind: "role",
        id: roleId,
        change: changed ? "update" : "unchanged",
        risk: highRisk ? "high" : changed ? "medium" : "low",
        summary: changed
          ? `Update role '${roleId}' (spend: $${(existing.ceiling_scope.max_spend_cents / 100).toFixed(2)} -> $${(roleDef.scope.max_spend_cents / 100).toFixed(2)}, +${newActions.length} actions)`
          : `Role '${roleId}' unchanged`,
      });
    }
  }

  for (const [upstreamId, upDef] of Object.entries(manifest.upstreams)) {
    const existing = getStoredUpstreamMcpServer(upstreamId);
    if (!existing) {
      warnings.push(
        `Registering new downstream MCP server '${upstreamId}' at ${upDef.url}`
      );
      items.push({
        kind: "upstream",
        id: upstreamId,
        change: "create",
        risk: "high",
        summary: `Add downstream MCP server '${upDef.display_name}' (${upDef.url}, secret_env=${upDef.secret_env ?? "none"})`,
      });
    } else {
      const urlChanged = existing.url !== upDef.url;
      if (urlChanged) {
        warnings.push(
          `Upstream MCP '${upstreamId}' URL changed from ${existing.url} to ${upDef.url}`
        );
      }
      items.push({
        kind: "upstream",
        id: upstreamId,
        change: urlChanged ? "update" : "unchanged",
        risk: urlChanged ? "high" : "low",
        summary: urlChanged
          ? `Update upstream MCP '${upstreamId}' URL -> ${upDef.url}`
          : `Upstream MCP '${upstreamId}' synced`,
      });
    }
  }

  for (const [agentId, agentDef] of Object.entries(manifest.agents)) {
    const existing = getStoredAgent(agentId);
    const targetRoles =
      agentDef.roles ?? (agentDef.role ? [agentDef.role] : []);
    items.push({
      kind: "agent",
      id: agentId,
      change: existing ? "update" : "create",
      risk: targetRoles.length > 0 ? "medium" : "low",
      summary: existing
        ? `Bind agent '${agentId}' to role(s) [${targetRoles.join(", ")}]`
        : `Declare agent '${agentId}' -> role(s) [${targetRoles.join(", ")}]`,
    });
  }

  return {
    has_high_risk_changes: items.some((i) => i.risk === "high"),
    warnings,
    items,
  };
}

/**
 * Applies a `.passport` manifest into the Authority store (Roles, Agent Role Bindings,
 * and Downstream MCP Upstreams). Requires `allowHighRisk: true` if high-risk expansions exist.
 */
export async function importPassportManifest(
  manifest: PassportManifest,
  options?: {
    allowHighRisk?: boolean;
    discoverUpstreams?: boolean;
    cimdOptions?: CimdResolveOptions;
  }
): Promise<{
  applied: boolean;
  diff: PassportManifestDiff;
  error?: string;
  applied_roles: string[];
  applied_upstreams: string[];
  applied_agents: string[];
}> {
  const diff = diffPassportManifest(manifest);
  if (diff.has_high_risk_changes && !options?.allowHighRisk) {
    return {
      applied: false,
      diff,
      error:
        "Manifest contains high-risk policy changes (new spend limits, destructive actions, or new upstream MCP endpoints). Review the diff and re-submit with allow_high_risk=true.",
      applied_roles: [],
      applied_upstreams: [],
      applied_agents: [],
    };
  }

  const appliedRoles: string[] = [];
  for (const [roleId, roleDef] of Object.entries(manifest.roles)) {
    const role: AgentRole = {
      role_id: roleId,
      display_name: roleDef.display_name,
      description: roleDef.description,
      autonomy_level: roleDef.autonomy_level,
      mode: roleDef.mode,
      principal_types: ["agent", "sub_agent"],
      capabilities: [
        "passport:mint",
        "passport:execute",
        ...(roleDef.max_delegation_depth > 0
          ? (["passport:delegate"] as const)
          : []),
      ],
      denied_capabilities: [],
      ceiling_scope: roleDef.scope,
      allowed_child_roles: roleDef.allowed_child_roles,
      max_delegation_depth: roleDef.max_delegation_depth,
      max_ttl_seconds: roleDef.max_ttl_seconds,
      semantic_risk_threshold: roleDef.semantic_risk_threshold,
      is_custom: true,
      active: true,
    };
    upsertRole(role);
    appliedRoles.push(roleId);
  }

  const appliedUpstreams: string[] = [];
  for (const [upstreamId, upDef] of Object.entries(manifest.upstreams)) {
    await registerUpstreamMcpServer(
      {
        upstream_id: upstreamId,
        display_name: upDef.display_name,
        url: upDef.url,
        auth_header_name: upDef.auth_header_name,
        secret_env: upDef.secret_env,
        allowed_tools: upDef.allowed_tools,
        blocked_tools: upDef.blocked_tools,
        enabled: upDef.enabled,
        discover_tools: options?.discoverUpstreams ?? true,
      },
      options?.cimdOptions
    );
    appliedUpstreams.push(upstreamId);
  }

  const appliedAgents: string[] = [];
  for (const [agentId, agentDef] of Object.entries(manifest.agents)) {
    const targetRoles =
      agentDef.roles ?? (agentDef.role ? [agentDef.role] : []);
    let touched = false;
    if (targetRoles.length > 0 && getStoredAgent(agentId)) {
      assignAgentRoles(agentId, { role_ids: targetRoles });
      touched = true;
    }
    if (agentDef.house_rules && getStoredAgent(agentId)) {
      updateAgentHouseRules(agentId, agentDef.house_rules);
      touched = true;
    }
    if (touched) appliedAgents.push(agentId);
  }

  return {
    applied: true,
    diff,
    applied_roles: appliedRoles,
    applied_upstreams: appliedUpstreams,
    applied_agents: appliedAgents,
  };
}

function yamlStr(val: string): string {
  if (/[:#[\]{},"'\n]/.test(val) || val.trim() !== val) {
    return JSON.stringify(val);
  }
  return val;
}

function yamlArray(items: readonly string[]): string {
  return `[${items.map((i) => yamlStr(i)).join(", ")}]`;
}

/**
 * Exports the current Authority configuration as a zero-secret `.passport` YAML file
 * safe to commit to Git and review in Pull Requests.
 */
export function exportPassportManifestYaml(authorityUrl?: string): string {
  const snapshot = getStateSnapshot();
  const roles = listRoles().filter((r) => !r.principal_types?.every((p) => p === "human"));
  const upstreams = listUpstreamMcpServers();

  const lines: string[] = [
    "# .passport — Zero-secret Agent Passport policy manifest (safe to commit to Git)",
    "# Never place raw API keys here; use 'secret_env' references for Vault upstreams.",
    "version: 1",
  ];
  if (authorityUrl) {
    lines.push(`authority: ${authorityUrl}`);
  }

  lines.push("", "roles:");
  for (const role of roles) {
    lines.push(`  ${role.role_id}:`);
    lines.push(`    display_name: ${yamlStr(role.display_name)}`);
    lines.push(`    description: ${yamlStr(role.description)}`);
    lines.push(`    autonomy_level: ${role.autonomy_level}`);
    lines.push(`    mode: ${role.mode ?? "grant"}`);
    lines.push(`    allowed_child_roles: ${yamlArray(role.allowed_child_roles)}`);
    lines.push(`    max_delegation_depth: ${role.max_delegation_depth}`);
    lines.push(`    max_ttl_seconds: ${role.max_ttl_seconds}`);
    lines.push(`    semantic_risk_threshold: ${role.semantic_risk_threshold}`);
    lines.push(`    scope:`);
    lines.push(`      providers: ${yamlArray(role.ceiling_scope.providers)}`);
    lines.push(`      actions: ${yamlArray(role.ceiling_scope.actions)}`);
    lines.push(
      `      allowed_resources: ${yamlArray(role.ceiling_scope.allowed_resources)}`
    );
    lines.push(
      `      max_spend_cents: ${role.ceiling_scope.max_spend_cents}`
    );
    if (role.ceiling_scope.human_approval_above_cents !== undefined) {
      lines.push(
        `      human_approval_above_cents: ${role.ceiling_scope.human_approval_above_cents}`
      );
    }
    if (role.ceiling_scope.max_calls !== undefined) {
      lines.push(`      max_calls: ${role.ceiling_scope.max_calls}`);
    }
  }

  if (upstreams.length > 0) {
    lines.push("", "upstreams:");
    for (const u of upstreams) {
      const stored = getStoredUpstreamMcpServer(u.upstream_id);
      lines.push(`  ${u.upstream_id}:`);
      lines.push(`    display_name: ${yamlStr(u.display_name)}`);
      lines.push(`    url: ${u.url}`);
      lines.push(
        `    auth_header_name: ${yamlStr(stored?.auth_header_name ?? "Authorization")}`
      );
      if (stored?.secret_env) {
        lines.push(`    secret_env: ${yamlStr(stored.secret_env)}`);
      }
      lines.push(`    allowed_tools: ${yamlArray(u.allowed_tools)}`);
      lines.push(`    blocked_tools: ${yamlArray(u.blocked_tools)}`);
      lines.push(`    enabled: ${u.enabled}`);
    }
  }

  lines.push("", "agents:");
  for (const agent of snapshot.agents) {
    if (agent.is_sub_agent) continue;
    lines.push(`  ${yamlStr(agent.agent_id)}:`);
    lines.push(`    display_name: ${yamlStr(agent.display_name)}`);
    const roleIds =
      agent.role_ids && agent.role_ids.length > 0
        ? agent.role_ids
        : agent.role_id
          ? [agent.role_id]
          : [];
    if (roleIds.length > 0) {
      lines.push(`    roles: ${yamlArray(roleIds)}`);
    }
    if (agent.house_rules && agent.house_rules.length > 0) {
      lines.push(`    house_rules: ${yamlArray(agent.house_rules)}`);
    }
    if (agent.cimd_client_id) {
      lines.push(`    cimd_client_id: ${agent.cimd_client_id}`);
    }
  }

  return `${lines.join("\n")}\n`;
}

/**
 * Wraps a signed Ed25519 AgentPassport into a portable `.passport.signed` artifact.
 */
export function buildSignedPassportArtifact(
  passport: AgentPassport
): SignedPassportArtifact {
  return {
    format: "agent-passport/v1",
    root_pubkey: getRootKeys().pubkey,
    exported_at: Date.now(),
    passport,
  };
}

/**
 * Offline cryptographic verifier for `.passport.signed` JSON artifacts.
 * Verifies Ed25519 signatures, strict scope attenuation at every hop, and expiry.
 */
export function verifySignedPassportArtifact(raw: unknown): {
  valid: boolean;
  depth: number;
  reasons: string[];
  summary?: {
    passport_id: string;
    subject_agent_id: string;
    role_id?: string;
    sub?: string;
    act?: unknown;
    expires_at: number;
    max_spend_cents: number;
    actions: string[];
  };
} {
  const parsed = SignedPassportArtifactSchema.safeParse(raw);
  if (!parsed.success) {
    return {
      valid: false,
      depth: 0,
      reasons: parsed.error.issues.map(
        (i) => `${i.path.join(".")}: ${i.message}`
      ),
    };
  }

  const { passport, root_pubkey } = parsed.data;
  const check = verifyPassportChain(passport, root_pubkey);
  return {
    valid: check.valid,
    depth: check.depth,
    reasons: check.reasons,
    summary: {
      passport_id: passport.passport_id,
      subject_agent_id: passport.subject_agent_id,
      role_id: passport.role_id,
      sub: passport.sub,
      act: passport.act,
      expires_at: passport.expires_at,
      max_spend_cents: passport.scope.max_spend_cents,
      actions: passport.scope.actions,
    },
  };
}
