// OWNED BY: DEV 3 (see DEV3_MISSION_CONTROL.md)
// Plain-language text for roles, and the editor's form <-> /api/roles payloads.
// No React here, so the payloads can be checked without a browser.

import type {
  AgentProfile,
  AgentRole,
  AuthorityCapability,
  AutonomyLevel,
  CapabilityScope,
  CreateCustomRoleInput,
  UpdateCustomRoleInput,
  UpstreamMcpServerSummary,
} from "@agent-passport/contracts";
import { getAgentMeta } from "@/lib/agentMeta";
import { money } from "@/lib/passports";

type Upstreams = readonly UpstreamMcpServerSummary[];

const MAX_VALIDITY_SECONDS = 86400;
/** What a role that grants permissions gets when a field is left empty. */
const GRANT_DEFAULTS = { allowance: "0", validityMinutes: "30", subLevels: "0", strictness: "55" };

const uniq = <T,>(items: readonly T[]) => [...new Set(items)];
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

// ---------------------------------------------------------------------------
// Names and labels
// ---------------------------------------------------------------------------

const SERVICE_NAMES: Record<string, string> = {
  github: "GitHub",
  slack: "Slack",
  linear: "Linear",
  vercel: "Vercel",
  pagos: "Payments",
  mcp: "Connected systems",
};

export function serviceName(provider: string): string {
  return SERVICE_NAMES[provider] ?? provider.replace(/^\w/, (c) => c.toUpperCase());
}

/** "github:open_pr" -> "Open PR" */
export function actionTitle(action: string): string {
  const tail = action.split(":").slice(1).join(" ") || action;
  return tail
    .replace(/[_-]+/g, " ")
    .replace(/\bpr\b/i, "PR")
    .replace(/^\w/, (c) => c.toUpperCase());
}

export const ALL_SYSTEMS = "mcp:*";
export const systemAction = (upstreamId: string) => `mcp:${upstreamId}:*`;

export const AUTONOMY_LABELS: Record<AutonomyLevel, string> = {
  L1_OBSERVE: "Only observes",
  L2_ASSISTED: "Works with a person",
  L3_AUTONOMOUS: "Works on its own",
  L4_ORCHESTRATOR: "Directs other agents",
};

export const AUTHORITY_LABELS: Record<AuthorityCapability, string> = {
  "*": "Everything",
  "passport:mint": "Issue passports",
  "passport:delegate": "Issue sub-passports",
  "passport:execute": "Act with a passport",
  "passport:revoke:self": "Revoke own passports",
  "passport:revoke:any": "Revoke any passport",
  "approval:decide": "Decide at checkpoints",
  "role:read": "See roles",
  "role:manage": "Change roles",
  "agent:read": "See agents",
  "agent:manage": "Change agents",
  "vault:read": "See the vault",
  "vault:manage": "Change the vault",
  "trace:read": "Read the travel log",
  "demo:run": "Run demos",
};

/** The authority never lets an agent use these, whatever its role says. */
const PEOPLE_ONLY: readonly AuthorityCapability[] = [
  "*",
  "approval:decide",
  "role:manage",
  "agent:manage",
  "vault:manage",
];

export const PEOPLE_AUTHORITY = Object.keys(AUTHORITY_LABELS) as AuthorityCapability[];
export const AGENT_AUTHORITY = PEOPLE_AUTHORITY.filter((c) => !PEOPLE_ONLY.includes(c));

const DEFAULT_CAN: AuthorityCapability[] = [
  "passport:mint",
  "passport:execute",
  "passport:revoke:self",
  "role:read",
  "trace:read",
];

// ---------------------------------------------------------------------------
// Reading a role
// ---------------------------------------------------------------------------

export type RoleKind = "grant" | "restrict";
export const kindOf = (role: AgentRole): RoleKind => (role.mode === "restrict" ? "restrict" : "grant");

/** Roles for the people who sign in, not for agents. */
export function isForPeople(role: AgentRole): boolean {
  const types = role.principal_types ?? [];
  return types.length > 0 && types.every((t) => t === "human");
}

export const cleanName = (role: AgentRole) => role.display_name.replace(/^(guardrail|human):\s*/i, "");

/** Names of the agents that hold this role. */
export function holdersOf(role: AgentRole, agents: readonly AgentProfile[]): string[] {
  return agents
    .filter((a) => a.role_id === role.role_id || (a.role_ids ?? []).includes(role.role_id))
    .map((a) => getAgentMeta(a.agent_id, a.display_name).name);
}

const managesRoles = (role: AgentRole) =>
  isForPeople(role) &&
  role.active !== false &&
  (role.capabilities ?? []).some((c) => c === "*" || c === "role:manage");

/** Switching this off, or deleting it, would leave nobody able to change roles again. */
export function isLastManager(role: AgentRole, roles: readonly AgentRole[]): boolean {
  return managesRoles(role) && !roles.some((r) => r.role_id !== role.role_id && managesRoles(r));
}

export function duration(seconds: number): string {
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  const rest = minutes % 60;
  return rest === 0 ? `${minutes / 60} h` : `${Math.floor(minutes / 60)} h ${rest} min`;
}

function servicesIn(actions: readonly string[], upstreams: Upstreams): string[] {
  return uniq(
    actions.map((action) => {
      const [provider, id] = action.split(":");
      if (provider !== "mcp") return serviceName(provider);
      if (!id || id === "*") return "Every connected system";
      return upstreams.find((u) => u.upstream_id === id)?.display_name ?? id;
    })
  );
}

const lowerList = (caps: readonly AuthorityCapability[]) =>
  caps.map((c) => AUTHORITY_LABELS[c].toLowerCase()).join(", ");

function guardrailLimits(role: AgentRole, upstreams: Upstreams): string[] {
  const r: Partial<CapabilityScope> = role.scope_restrictions ?? role.ceiling_scope;
  const levels = r.max_delegation_depth ?? (role.max_delegation_depth === 0 ? 0 : undefined);
  const takesAway = (role.denied_capabilities ?? []).filter(
    (c) => !(c === "passport:delegate" && levels === 0)
  );
  const out: string[] = [];
  if (r.dry_run) out.push("Practice runs only, nothing real is changed or paid");
  if (r.require_approvals) out.push(`${r.require_approvals === 1 ? "1 person" : `${r.require_approvals} people`} must approve at checkpoints`);
  if (r.actions) out.push(r.actions.length ? `Only ${servicesIn(r.actions, upstreams).join(", ")}` : "No services");
  if (r.allowed_resources) out.push(r.allowed_resources.length ? `Only in ${r.allowed_resources.join(", ")}` : "No places");
  if (r.max_spend_cents !== undefined) out.push(r.max_spend_cents === 0 ? "No spending" : `Allowance capped at ${money(r.max_spend_cents)}`);
  if (r.max_spend_per_tx_cents !== undefined) out.push(`Up to ${money(r.max_spend_per_tx_cents)} per payment`);
  if (r.human_approval_above_cents !== undefined) out.push(`Asks you first above ${money(r.human_approval_above_cents)}`);
  if (r.max_calls !== undefined) out.push(`At most ${plural(r.max_calls, "call")} per passport`);
  if (levels !== undefined) out.push(levels === 0 ? "No sub-passports" : `Sub-passports up to ${plural(levels, "level")}`);
  if (r.valid_hours_utc) out.push(`Only between ${r.valid_hours_utc.start}:00 and ${r.valid_hours_utc.end}:00 UTC`);
  if (r.idle_ttl_seconds) out.push(`Passports lapse after ${duration(r.idle_ttl_seconds)} unused`);
  if (r.param_rules?.length) out.push(`Extra checks on ${uniq(r.param_rules.map((p) => actionTitle(p.action).toLowerCase())).join(", ")}`);
  if (takesAway.length) out.push(`Takes away: ${lowerList(takesAway)}`);
  if (role.max_ttl_seconds < MAX_VALIDITY_SECONDS) out.push(`Passports last up to ${duration(role.max_ttl_seconds)}`);
  return out.length ? out : ["Changes nothing yet"];
}

/** What a role allows, as short [label, text] pairs for one line of the list. */
export function summarize(role: AgentRole, upstreams: Upstreams): [string, string][] {
  if (isForPeople(role)) {
    const can = role.capabilities ?? [];
    return [["Can do", can.includes("*") ? "everything here" : lowerList(can) || "nothing yet"]];
  }
  if (kindOf(role) === "restrict") return [["Limits", guardrailLimits(role, upstreams).join(" · ")]];

  const scope = role.ceiling_scope;
  const asks = scope.human_approval_above_cents;
  const allowance =
    scope.max_spend_cents === 0
      ? "No spending"
      : `${money(scope.max_spend_cents)}${asks !== undefined && asks < scope.max_spend_cents ? `, asks you first above ${money(asks)}` : ""}`;
  return [
    ["Visas", servicesIn(scope.actions, upstreams).join(", ") || "None"],
    ["Allowance", allowance],
    ["Passports", `up to ${duration(role.max_ttl_seconds)}`],
  ];
}

// ---------------------------------------------------------------------------
// The editor's form
// ---------------------------------------------------------------------------

export interface RoleForm {
  name: string;
  id: string;
  description: string;
  kind: RoleKind;
  actions: string[];
  /** One place per line. Connected systems that are picked are added on save. */
  places: string;
  allowance: string; // dollars
  askAbove: string; // dollars
  autonomy: AutonomyLevel;
  validityMinutes: string;
  subLevels: string;
  strictness: string;
  childRoles: string[];
  /** What the role lets its holder do in the authority (roles that grant, and roles for people). */
  can: AuthorityCapability[];
  /** What a guardrail takes away. */
  takesAway: AuthorityCapability[];
  cancelIssued: boolean;
}

const dollars = (cents: number | undefined) => (cents === undefined ? "" : String(cents / 100));

const reaches = (actions: readonly string[], upstreamId: string) =>
  actions.includes(ALL_SYSTEMS) || actions.some((a) => a.startsWith(`mcp:${upstreamId}:`));

export function formFor(role: AgentRole | null, upstreams: Upstreams): RoleForm {
  if (!role) {
    return {
      name: "",
      id: "",
      description: "",
      kind: "grant",
      actions: [],
      places: "",
      ...GRANT_DEFAULTS,
      askAbove: "",
      autonomy: "L2_ASSISTED",
      childRoles: [],
      can: DEFAULT_CAN,
      takesAway: [],
      cancelIssued: false,
    };
  }

  const guardrail = kindOf(role) === "restrict";
  const scope: Partial<CapabilityScope> = guardrail
    ? role.scope_restrictions ?? role.ceiling_scope
    : role.ceiling_scope;
  const actions = scope.actions ?? [];
  const picked = new Set(upstreams.filter((u) => reaches(actions, u.upstream_id)).map((u) => u.upstream_id));
  // A guardrail leaves a field empty when it does not limit it.
  const guardLevels = scope.max_delegation_depth ?? (role.max_delegation_depth === 0 ? 0 : undefined);

  return {
    name: role.display_name,
    id: role.role_id,
    description: role.description,
    kind: kindOf(role),
    actions: [...actions],
    places: (scope.allowed_resources ?? []).filter((r) => !picked.has(r)).join("\n"),
    allowance: dollars(scope.max_spend_cents),
    askAbove: dollars(scope.human_approval_above_cents),
    autonomy: role.autonomy_level,
    validityMinutes:
      guardrail && role.max_ttl_seconds >= MAX_VALIDITY_SECONDS ? "" : String(Math.round(role.max_ttl_seconds / 60)),
    subLevels: guardrail ? (guardLevels === undefined ? "" : String(guardLevels)) : String(role.max_delegation_depth),
    strictness: guardrail && role.semantic_risk_threshold >= 100 ? "" : String(role.semantic_risk_threshold),
    childRoles: [...(role.allowed_child_roles ?? [])],
    can: role.capabilities ?? DEFAULT_CAN,
    takesAway: role.denied_capabilities ?? [],
    cancelIssued: false,
  };
}

/**
 * The form after switching between "grants permissions" and "guardrail". An empty field means
 * "the default" on a role that grants and "no limit" on a guardrail, so defaults are not
 * carried over as limits.
 */
export function withKind(form: RoleForm, kind: RoleKind): RoleForm {
  const next = { ...form, kind };
  for (const field of ["allowance", "validityMinutes", "subLevels", "strictness"] as const) {
    if (kind === "restrict" && form[field].trim() === GRANT_DEFAULTS[field]) next[field] = "";
    if (kind === "grant" && form[field].trim() === "") next[field] = GRANT_DEFAULTS[field];
  }
  return next;
}

/** Lowercase id from a name: "Bug Triager" -> "bug_triager". */
export function slugify(name: string): string {
  return name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 64);
}

// ---------------------------------------------------------------------------
// Saving
// ---------------------------------------------------------------------------

export interface SaveRequest {
  url: string;
  method: "POST" | "PATCH" | "DELETE";
  body?: unknown;
}

export const roleUrl = (roleId: string) => `/api/roles/${encodeURIComponent(roleId)}`;

/** "" -> undefined, a number -> that number, anything else -> NaN. */
function read(text: string): number | undefined {
  const t = text.trim();
  if (!t) return undefined;
  const n = Number(t);
  return Number.isFinite(n) ? n : NaN;
}

const outside = (n: number | undefined, min: number, max: number, whole: boolean) =>
  n !== undefined && (Number.isNaN(n) || n < min || n > max || (whole && !Number.isInteger(n)));

/** True when `after` lost a key that `before` had. PATCH merges, so it cannot take a key away. */
const dropsKey = (before: object | undefined, after: object) =>
  Object.keys(before ?? {}).some((k) => !(k in after));

/**
 * Turns the form into the requests that save it, or a sentence saying what to fix
 * (`advanced` when the field to fix sits under Advanced).
 * `existing` is the role being edited, or null for a new one.
 */
export function buildSave(
  form: RoleForm,
  existing: AgentRole | null,
  roles: readonly AgentRole[],
  upstreams: Upstreams
): { error: string; advanced?: boolean } | { requests: SaveRequest[] } {
  const display_name = form.name.trim();
  const description = form.description.trim();
  if (!display_name) return { error: "Give the role a name." };
  if (display_name.length > 120) return { error: "Keep the name under 120 characters." };
  if (!description) return { error: "Add a one-line description." };
  if (description.length > 500) return { error: "Keep the description under 500 characters." };

  if (existing && isForPeople(existing)) {
    if (isLastManager(existing, roles) && !form.can.some((c) => c === "*" || c === "role:manage")) {
      return { error: "Keep “Everything” or “Change roles” ticked. This is the only role that can change roles." };
    }
    const body: UpdateCustomRoleInput = { display_name, description, capabilities: form.can };
    return { requests: [{ url: roleUrl(existing.role_id), method: "PATCH", body }] };
  }

  const role_id = form.id.trim();
  if (!existing) {
    if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(role_id)) {
      return { error: "The id needs lowercase letters, numbers, _ or -, and must start with a letter or number." };
    }
    // POST saves over a role that has the same id, so stop that here.
    if (roles.some((r) => r.role_id === role_id)) return { error: "Another role already uses this id." };
  }

  const grant = form.kind === "grant";
  // On a role that grants, an empty field takes the default. On a guardrail it stays empty.
  const field = (name: keyof typeof GRANT_DEFAULTS) => read(form[name].trim() || (grant ? GRANT_DEFAULTS[name] : ""));
  const allowance = field("allowance");
  const askAbove = read(form.askAbove);
  const validity = field("validityMinutes");
  const levels = field("subLevels");
  const strictness = field("strictness");
  if (outside(allowance, 0, Infinity, false)) return { error: "The allowance must be a number, 0 or more." };
  if (outside(askAbove, 0, Infinity, false)) return { error: "“Ask me first above” must be a number, 0 or more." };
  if (outside(validity, 1, MAX_VALIDITY_SECONDS / 60, true)) return { error: "Passport validity must be between 1 and 1440 minutes.", advanced: true };
  if (outside(levels, 0, Infinity, true)) return { error: "Sub-passport levels must be a whole number, 0 or more.", advanced: true };
  if (outside(strictness, 0, 100, true)) return { error: "Border control strictness must be a whole number from 0 to 100.", advanced: true };

  const cents = (n: number | undefined) => (n === undefined ? undefined : Math.round(n * 100));
  const actions = uniq(form.actions);
  const providers = uniq(actions.map((a) => a.split(":")[0]));
  const typed = uniq(form.places.split("\n").map((s) => s.trim()).filter(Boolean));
  // A connected system only answers when its id is among the places.
  const systems = upstreams
    .filter((u) => reaches(actions, u.upstream_id) && !typed.includes(u.domain))
    .map((u) => u.upstream_id);
  const places = typed.includes("*") || (!grant && typed.length === 0) ? typed : uniq([...typed, ...systems]);

  let ceiling_scope: CapabilityScope | undefined;
  let scope_restrictions: Partial<CapabilityScope> | undefined;
  let max_delegation_depth: number;

  if (grant) {
    max_delegation_depth = levels ?? 0;
    ceiling_scope = {
      ...(existing?.ceiling_scope ?? {}),
      providers,
      actions,
      allowed_resources: places,
      max_spend_cents: cents(allowance) ?? 0,
      max_delegation_depth,
    };
    const ask = cents(askAbove);
    if (ask === undefined) delete ceiling_scope.human_approval_above_cents;
    else ceiling_scope.human_approval_above_cents = ask;
  } else {
    // A guardrail only narrows. Whatever is left empty is left out, so it limits nothing there.
    const limits: Partial<CapabilityScope> = {
      providers: actions.length ? providers : undefined,
      actions: actions.length ? actions : undefined,
      allowed_resources: places.length ? places : undefined,
      max_spend_cents: cents(allowance),
      human_approval_above_cents: cents(askAbove),
      max_delegation_depth: levels,
    };
    const kept = existing && kindOf(existing) === "restrict" ? existing.scope_restrictions ?? existing.ceiling_scope : {};
    scope_restrictions = Object.fromEntries(
      Object.entries({ ...kept, ...limits }).filter(([, value]) => value !== undefined)
    );
    // The authority reads a guardrail's own level count as a limit only when it is 0.
    max_delegation_depth = levels ?? (existing?.max_delegation_depth || 2);
  }

  const shared = {
    display_name,
    description,
    mode: form.kind,
    autonomy_level: form.autonomy,
    allowed_child_roles: form.childRoles,
    max_delegation_depth,
    // Left empty on a guardrail: the longest validity and the loosest check, which limit nothing.
    max_ttl_seconds: validity === undefined ? MAX_VALIDITY_SECONDS : validity * 60,
    semantic_risk_threshold: strictness ?? 100,
    ...(ceiling_scope ? { ceiling_scope } : { scope_restrictions }),
    // Issuing sub-passports follows the level count, so the two can't disagree.
    ...(grant
      ? {
          capabilities: uniq<AuthorityCapability>(
            max_delegation_depth > 0
              ? [...form.can, "passport:delegate"]
              : form.can.filter((c) => c !== "passport:delegate")
          ),
        }
      : { denied_capabilities: form.takesAway }),
  };

  if (!existing) {
    const body: CreateCustomRoleInput = {
      ...shared,
      role_id,
      principal_types: ["agent", "sub_agent"],
      active: true,
    };
    return { requests: [{ url: "/api/roles", method: "POST", body }] };
  }

  const url = roleUrl(existing.role_id);
  const cancel: UpdateCustomRoleInput = { invalidate_existing_passports: true };

  // Clearing a limit takes a key away, which PATCH cannot do. Save the whole role instead.
  const replaces = ceiling_scope
    ? dropsKey(existing.ceiling_scope, ceiling_scope)
    : dropsKey(existing.scope_restrictions, scope_restrictions ?? {});
  if (replaces) {
    const body: AgentRole = { ...existing, ...shared };
    return {
      requests: [
        { url: "/api/roles", method: "POST", body },
        ...(form.cancelIssued ? [{ url, method: "PATCH" as const, body: cancel }] : []),
      ],
    };
  }

  const body: UpdateCustomRoleInput = { ...shared, ...(form.cancelIssued ? cancel : {}) };
  return { requests: [{ url, method: "PATCH", body }] };
}
