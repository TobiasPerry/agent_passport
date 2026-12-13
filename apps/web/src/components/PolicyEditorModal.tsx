"use client";

import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import {
  AlertCircle,
  Check,
  ChevronDown,
  Copy,
  Download,
  FileCode2,
  Loader2,
  Plus,
  Shield,
  SlidersHorizontal,
  X,
} from "lucide-react";
import type {
  AgentProfile,
  CapabilityScope,
  CatalogActionSummary,
  ParamRule,
  PassportManifestDiff,
  Provider,
  SystemStateSnapshot,
} from "@agent-passport/contracts";

interface PolicyEditorModalProps {
  mode: "agent" | "full" | null;
  agent: AgentProfile | null;
  state: SystemStateSnapshot;
  saving: boolean;
  onClose: () => void;
  onSaveCeiling: (agentId: string, scope: CapabilityScope) => Promise<void>;
  onToggleGuardrail: (
    agentId: string,
    roleId: string,
    enabled: boolean
  ) => Promise<void>;
  onRefreshState: () => Promise<void>;
}

type EditorTab = "simple" | "manifest";

const FALLBACK_CATALOG: CatalogActionSummary[] = [
  { action: "github:read_repo", provider: "github", kind: "read", description: "Read a repository's basic data" },
  { action: "github:list_repos", provider: "github", kind: "read", description: "List accessible repositories" },
  { action: "github:list_files", provider: "github", kind: "read", description: "List repository files" },
  { action: "github:read_file", provider: "github", kind: "read", description: "Read a file from the repo" },
  { action: "github:list_issues", provider: "github", kind: "read", description: "List open GitHub issues" },
  { action: "github:create_issue", provider: "github", kind: "publish", description: "Create a GitHub issue" },
  { action: "github:comment_issue", provider: "github", kind: "publish", description: "Comment on an issue" },
  { action: "github:open_pr", provider: "github", kind: "publish", description: "Open a pull request" },
  { action: "slack:read_channel", provider: "slack", kind: "read", description: "Read Slack channel messages" },
  { action: "slack:post_message", provider: "slack", kind: "publish", description: "Post a message to Slack" },
  { action: "linear:list_tickets", provider: "linear", kind: "read", description: "List Linear team tickets" },
  { action: "linear:create_ticket", provider: "linear", kind: "publish", description: "Create a Linear ticket" },
  { action: "linear:comment_ticket", provider: "linear", kind: "publish", description: "Comment on a Linear ticket" },
  { action: "vercel:list_deploys", provider: "vercel", kind: "read", description: "List Vercel deployments" },
  { action: "vercel:redeploy", provider: "vercel", kind: "change", description: "Redeploy a Vercel project" },
  { action: "pagos:pay", provider: "pagos", kind: "spend", description: "Pay a merchant within spend cap" },
];

const PROVIDER_LABELS: Record<string, string> = {
  github: "GitHub",
  slack: "Slack",
  linear: "Linear",
  vercel: "Vercel",
  pagos: "Pagos Wallet",
  mcp: "Downstream MCP",
};

function friendlyActionTitle(action: string): string {
  const [, tail = action] = action.split(":");
  return tail
    .replace(/_/g, " ")
    .replace(/\bpr\b/i, "PR")
    .replace(/^\w/, (c) => c.toUpperCase());
}

// ---- "More limits": the optional CapabilityScope fields ---------------------------------------

/** Border control refuses longer patterns (MAX_REGEX_PATTERN_LENGTH in core/policy/enforce.ts). */
const MAX_PATTERN_LENGTH = 128;
const HOURS = Array.from({ length: 25 }, (_, h) => h);

/** One param_rule as the person types it. Lists are comma-separated; patterns are one per line. */
interface RuleDraft {
  key: number;
  action: string;
  labels: string;
  branches: string;
  domains: string;
  blocked: string;
}

const hourLabel = (h: number) => `${String(h).padStart(2, "0")}:00`;

/** A UTC hour as the viewer's own clock shows it today. */
function localHourLabel(utcHour: number): string {
  const d = new Date();
  d.setUTCHours(utcHour % 24, 0, 0, 0);
  return d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

function splitList(text: string, separator: RegExp): string[] {
  return Array.from(new Set(text.split(separator).map((s) => s.trim()).filter(Boolean)));
}

function draftFromRule(rule: ParamRule, key: number): RuleDraft {
  return {
    key,
    action: rule.action,
    labels: (rule.required_labels ?? []).join(", "),
    branches: (rule.allowed_branch_prefixes ?? []).join(", "),
    domains: (rule.allowed_recipient_domains ?? []).join(", "),
    blocked: (rule.blocked_patterns ?? []).join("\n"),
  };
}

/** Null when the rule has no conditions: it would check nothing, so it is not saved. */
function ruleFromDraft(draft: RuleDraft): ParamRule | null {
  const rule: ParamRule = { action: draft.action };
  const labels = splitList(draft.labels, /,/);
  const branches = splitList(draft.branches, /,/);
  // Border control compares the part after "@" exactly, so "@acme.com" would never match.
  const domains = Array.from(
    new Set(splitList(draft.domains, /,/).map((d) => d.replace(/^@/, "").toLowerCase()).filter(Boolean))
  );
  const blocked = splitList(draft.blocked, /\n/);
  if (labels.length) rule.required_labels = labels;
  if (branches.length) rule.allowed_branch_prefixes = branches;
  if (domains.length) rule.allowed_recipient_domains = domains;
  if (blocked.length) rule.blocked_patterns = blocked;
  return Object.keys(rule).length > 1 ? rule : null;
}

const rowInputClass =
  "h-9 rounded-[9px] border bg-canvas px-3 font-mono text-[13px] tabular-nums text-ink placeholder:text-faint focus:border-ink focus:outline-none";

function LimitGroup({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-3.5 px-3.5 py-4">
      <h3 className="text-[11.5px] font-semibold uppercase tracking-[0.08em] text-muted">
        {title}
      </h3>
      {children}
    </section>
  );
}

/** Label and hint on the left, the control on the right. `id` is the control's id. */
function LimitRow({
  id,
  label,
  hint,
  note,
  error,
  children,
}: {
  id: string;
  label: string;
  hint: string;
  note?: ReactNode;
  error?: string;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between sm:gap-6">
      <div className="min-w-0">
        <label htmlFor={id} className="text-[13px] font-medium text-ink">
          {label}
        </label>
        <p id={`${id}-hint`} className="mt-0.5 text-[11.5px] leading-[1.45] text-muted">
          {hint}
        </p>
        {note}
        {error && (
          <p id={`${id}-error`} role="alert" className="mt-1 text-[11.5px] leading-[1.45] text-block">
            {error}
          </p>
        )}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

function RuleField({
  id,
  label,
  hint,
  value,
  placeholder,
  multiline,
  onChange,
}: {
  id: string;
  label: string;
  hint: string;
  value: string;
  placeholder: string;
  multiline?: boolean;
  onChange: (value: string) => void;
}) {
  const shared = {
    id,
    value,
    placeholder,
    spellCheck: false,
    "aria-describedby": `${id}-hint`,
  };
  return (
    <div>
      <label htmlFor={id} className="text-[12px] font-medium text-ink">
        {label}
      </label>
      {multiline ? (
        <textarea
          {...shared}
          rows={2}
          onChange={(e) => onChange(e.target.value)}
          className="mt-1 block w-full rounded-[9px] border border-line bg-canvas px-3 py-2 font-mono text-[12.5px] leading-[1.5] text-ink placeholder:text-faint focus:border-ink focus:outline-none"
        />
      ) : (
        <input
          {...shared}
          type="text"
          onChange={(e) => onChange(e.target.value)}
          className={`${rowInputClass} mt-1 block w-full border-line`}
        />
      )}
      <p id={`${id}-hint`} className="mt-1 text-[11px] leading-[1.4] text-muted">
        {hint}
      </p>
    </div>
  );
}

export function PolicyEditorModal({
  mode,
  agent,
  state,
  saving,
  onClose,
  onSaveCeiling,
  onToggleGuardrail,
  onRefreshState,
}: PolicyEditorModalProps) {
  const [tab, setTab] = useState<EditorTab>("simple");
  const [providers, setProviders] = useState<Provider[]>([]);
  const [actions, setActions] = useState<string[]>([]);
  const [resourcesText, setResourcesText] = useState("");
  const [maxSpendUsd, setMaxSpendUsd] = useState("0");
  const [hitlAboveUsd, setHitlAboveUsd] = useState("");
  const [maxCallsText, setMaxCallsText] = useState("");
  const [togglingGuard, setTogglingGuard] = useState<string | null>(null);

  // "More limits": every field is optional, so an empty input means "not set".
  const uid = useId();
  const [moreOpen, setMoreOpen] = useState(false);
  const [perTxUsd, setPerTxUsd] = useState("");
  const [approvalsText, setApprovalsText] = useState("");
  const [depthText, setDepthText] = useState("");
  const [hoursStart, setHoursStart] = useState("");
  const [hoursEnd, setHoursEnd] = useState("");
  const [idleMinutes, setIdleMinutes] = useState("");
  const [dryRun, setDryRun] = useState(false);
  const [ruleDrafts, setRuleDrafts] = useState<RuleDraft[]>([]);
  // Rules the person never touched are saved back untouched, not re-read from the text boxes.
  const [rulesDirty, setRulesDirty] = useState(false);
  const [saveBlocked, setSaveBlocked] = useState(false);
  const nextRuleKey = useRef(0);

  // Unified .passport Policy-as-Code manifest state
  const [manifestYaml, setManifestYaml] = useState("");
  const [loadingManifest, setLoadingManifest] = useState(false);
  const [manifestError, setManifestError] = useState<string | null>(null);
  const [manifestDiff, setManifestDiff] = useState<PassportManifestDiff | null>(null);
  const [syncingManifest, setSyncingManifest] = useState(false);
  const [copied, setCopied] = useState(false);

  // Track modal session key so 1.5s /api/state polling NEVER wipes user edits!
  const sessionKey = mode ? `${mode}:${agent?.agent_id ?? "full"}` : null;
  const initializedForRef = useRef<string | null>(null);

  const catalog = useMemo(
    () => (state.catalog && state.catalog.length > 0 ? state.catalog : FALLBACK_CATALOG),
    [state.catalog]
  );

  const groupedCatalog = useMemo(() => {
    const map = new Map<string, CatalogActionSummary[]>();
    for (const item of catalog) {
      const list = map.get(item.provider) ?? [];
      list.push(item);
      map.set(item.provider, list);
    }
    return Array.from(map.entries());
  }, [catalog]);

  const guardrailRoles = useMemo(
    () => (state.roles ?? []).filter((r) => r.mode === "restrict"),
    [state.roles]
  );

  // How deep the agent's roles let it hand out Sub-passports. The server takes the lower of this
  // and the agent's own number (composeRolePermissions in core/auth/roles.ts).
  const roleDepthLimit = useMemo(() => {
    if (!agent || !state.roles) return null;
    const ids = agent.role_ids ?? (agent.role_id ? [agent.role_id] : []);
    const mine = state.roles.filter((r) => ids.includes(r.role_id) && r.active !== false);
    let limit = 0;
    for (const r of mine) {
      if ((r.mode ?? "grant") === "grant") limit = Math.max(limit, r.max_delegation_depth ?? 0);
    }
    for (const r of mine) {
      if (r.mode !== "restrict") continue;
      const cap =
        r.scope_restrictions?.max_delegation_depth ??
        (r.max_delegation_depth === 0 ? 0 : undefined);
      if (cap !== undefined) limit = Math.min(limit, cap);
    }
    return limit;
  }, [agent, state.roles]);

  const loadManifestFromServer = async () => {
    setLoadingManifest(true);
    setManifestError(null);
    setManifestDiff(null);
    try {
      const res = await fetch("/api/policy/passport-file", { cache: "no-store" });
      const text = await res.text();
      if (!res.ok) throw new Error(text || `HTTP ${res.status}`);
      setManifestYaml(text);
    } catch (err) {
      setManifestError(
        err instanceof Error ? err.message : "Failed to export .passport manifest"
      );
    } finally {
      setLoadingManifest(false);
    }
  };

  useEffect(() => {
    if (!sessionKey) {
      initializedForRef.current = null;
      return;
    }
    if (initializedForRef.current === sessionKey) {
      return; // Already initialized for this open modal — ignore live poll refreshes!
    }
    initializedForRef.current = sessionKey;
    setManifestError(null);
    setManifestDiff(null);

    if (mode === "agent" && agent) {
      const s = agent.ceiling_scope;
      setProviders([...s.providers]);
      setActions([...s.actions]);
      setResourcesText(s.allowed_resources.join("\n"));
      setMaxSpendUsd((s.max_spend_cents / 100).toFixed(2));
      setHitlAboveUsd(
        s.human_approval_above_cents !== undefined
          ? (s.human_approval_above_cents / 100).toFixed(2)
          : ""
      );
      setMaxCallsText(s.max_calls !== undefined ? String(s.max_calls) : "");

      setPerTxUsd(
        s.max_spend_per_tx_cents !== undefined
          ? (s.max_spend_per_tx_cents / 100).toFixed(2)
          : ""
      );
      setApprovalsText(s.require_approvals !== undefined ? String(s.require_approvals) : "");
      setDepthText(s.max_delegation_depth !== undefined ? String(s.max_delegation_depth) : "");
      setHoursStart(s.valid_hours_utc ? String(s.valid_hours_utc.start) : "");
      setHoursEnd(s.valid_hours_utc ? String(s.valid_hours_utc.end) : "");
      // Two decimals of a minute is under half a second, so seconds survive the round trip.
      setIdleMinutes(
        s.idle_ttl_seconds !== undefined ? String(Number((s.idle_ttl_seconds / 60).toFixed(2))) : ""
      );
      setDryRun(s.dry_run === true);
      const rules = s.param_rules ?? [];
      setRuleDrafts(rules.map(draftFromRule));
      nextRuleKey.current = rules.length;
      setRulesDirty(false);
      setSaveBlocked(false);
      // Sub-passport depth is left out: every seeded agent has one, so it would always open.
      setMoreOpen(
        s.max_spend_per_tx_cents !== undefined ||
          s.require_approvals !== undefined ||
          s.valid_hours_utc !== undefined ||
          s.idle_ttl_seconds !== undefined ||
          s.dry_run === true ||
          rules.length > 0
      );
      setTab("simple");
    } else if (mode === "full") {
      setTab("manifest");
      void loadManifestFromServer();
    }
  }, [sessionKey, mode, agent]);

  if (!mode) return null;

  const cleanAgentTitle = agent
    ? agent.display_name.split(/—|·/)[0].trim()
    : "";

  const activeAgentRoleIds = agent?.role_ids ?? (agent?.role_id ? [agent.role_id] : []);

  // Reads the "More limits" inputs. A value is undefined when its input is empty or invalid;
  // invalid ones also get a message, and Save waits until there are none.
  const more = (() => {
    const errors: {
      perTx?: string;
      approvals?: string;
      depth?: string;
      hours?: string;
      hoursIncomplete?: boolean;
      idle?: string;
      rules: Record<number, string>;
    } = { rules: {} };

    let perTxCents: number | undefined;
    if (perTxUsd.trim()) {
      const n = Number(perTxUsd);
      if (Number.isFinite(n) && n >= 0) perTxCents = Math.round(n * 100);
      else errors.perTx = "Enter an amount of 0 or more.";
    }

    let approvals: number | undefined;
    if (approvalsText.trim()) {
      const n = Number(approvalsText);
      if (Number.isInteger(n) && n >= 1 && n <= 10) approvals = n;
      else errors.approvals = "Enter a whole number from 1 to 10.";
    }

    let depth: number | undefined;
    if (depthText.trim()) {
      const n = Number(depthText);
      if (Number.isInteger(n) && n >= 0) depth = n;
      else errors.depth = "Enter a whole number, 0 or more.";
    }

    let hours: { start: number; end: number } | undefined;
    if (hoursStart !== "" || hoursEnd !== "") {
      if (hoursStart === "" || hoursEnd === "") {
        errors.hoursIncomplete = true;
      } else if (Number(hoursStart) === Number(hoursEnd)) {
        // Border control reads an empty window as "never", which would block the agent all day.
        errors.hours = "Start and end can't be the same hour.";
      } else {
        hours = { start: Number(hoursStart), end: Number(hoursEnd) };
      }
    }

    let idleSeconds: number | undefined;
    if (idleMinutes.trim()) {
      const n = Number(idleMinutes);
      if (Number.isFinite(n) && n > 0 && Math.round(n * 60) >= 1) idleSeconds = Math.round(n * 60);
      else errors.idle = "Enter minutes above 0, or leave it empty.";
    }

    const rules: ParamRule[] = [];
    const seenActions = new Set<string>();
    for (const draft of ruleDrafts) {
      const rule = ruleFromDraft(draft);
      if (!rule) continue;
      if (seenActions.has(rule.action)) {
        errors.rules[draft.key] = "There is already a rule for this action. Put the conditions in one rule.";
        continue;
      }
      seenActions.add(rule.action);
      const badPattern = (rule.blocked_patterns ?? []).find((p) => {
        if (p.length > MAX_PATTERN_LENGTH) return true;
        try {
          new RegExp(p, "i");
          return false;
        } catch {
          return true;
        }
      });
      if (badPattern !== undefined) {
        errors.rules[draft.key] =
          badPattern.length > MAX_PATTERN_LENGTH
            ? `Keep each pattern to ${MAX_PATTERN_LENGTH} characters or fewer.`
            : `"${badPattern}" is not a valid pattern.`;
        continue;
      }
      rules.push(rule);
    }

    const hasErrors = Boolean(
      errors.perTx ||
        errors.approvals ||
        errors.depth ||
        errors.hours ||
        errors.hoursIncomplete ||
        errors.idle ||
        Object.keys(errors.rules).length > 0
    );
    return { perTxCents, approvals, depth, hours, idleSeconds, rules, errors, hasErrors };
  })();

  const moreCount = [
    perTxUsd.trim(),
    approvalsText.trim(),
    depthText.trim(),
    hoursStart || hoursEnd,
    idleMinutes.trim(),
    dryRun,
    ruleDrafts.length > 0,
  ].filter(Boolean).length;

  const hoursSummary = (() => {
    if (!more.hours) return null;
    const { start, end } = more.hours;
    if (start === 0 && end === 24) return "All day, the same as leaving both empty.";
    const utc = `${hourLabel(start)} to ${hourLabel(end)} UTC${
      start > end && end !== 0 ? ", running past midnight" : ""
    }.`;
    if (new Date().getTimezoneOffset() === 0) return utc;
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone?.replace(/_/g, " ");
    return `${utc} On your clock today: ${localHourLabel(start)} to ${localHourLabel(end)}${
      zone ? ` (${zone})` : ""
    }.`;
  })();

  // A rule is matched by the exact action name, so "mcp:linear:*" would match nothing. Offer the
  // tools behind it instead.
  const ruleActionOptions = (() => {
    const out = new Set<string>();
    for (const a of actions) {
      if (!a.endsWith(":*")) {
        out.add(a);
        continue;
      }
      for (const system of state.upstream_mcp_servers ?? []) {
        if (a === "mcp:*" || a === `mcp:${system.upstream_id}:*`) {
          for (const tool of system.discovered_tools) out.add(tool.action);
        }
      }
    }
    return Array.from(out);
  })();

  const ruleActionLabel = (action: string) => {
    if (action === "*") return "Every action";
    const known = catalog.find((c) => c.action === action);
    return known
      ? `${PROVIDER_LABELS[known.provider] ?? known.provider}: ${friendlyActionTitle(action)}`
      : action;
  };

  const updateRule = (key: number, patch: Partial<RuleDraft>) => {
    setRulesDirty(true);
    setRuleDrafts((prev) => prev.map((d) => (d.key === key ? { ...d, ...patch } : d)));
  };

  const removeRule = (key: number) => {
    setRulesDirty(true);
    setRuleDrafts((prev) => prev.filter((d) => d.key !== key));
  };

  const addRule = () => {
    const used = new Set(ruleDrafts.map((d) => d.action));
    const action = [...ruleActionOptions, "*"].find((a) => !used.has(a)) ?? "*";
    const key = nextRuleKey.current++;
    setRulesDirty(true);
    setRuleDrafts((prev) => [
      ...prev,
      { key, action, labels: "", branches: "", domains: "", blocked: "" },
    ]);
  };

  const buildScopeFromForm = (): CapabilityScope => {
    const parsedMax = Number(maxSpendUsd);
    const maxSpendCents =
      Number.isFinite(parsedMax) && parsedMax >= 0
        ? Math.round(parsedMax * 100)
        : 0;

    const trimmedHitl = hitlAboveUsd.trim();
    const parsedHitl = trimmedHitl ? Number(trimmedHitl) : NaN;
    const hitlCents =
      trimmedHitl && Number.isFinite(parsedHitl) && parsedHitl >= 0
        ? Math.round(parsedHitl * 100)
        : undefined;

    const trimmedCalls = maxCallsText.trim();
    const parsedCalls = trimmedCalls ? Number(trimmedCalls) : NaN;
    const maxCalls =
      trimmedCalls && Number.isInteger(parsedCalls) && parsedCalls >= 0
        ? parsedCalls
        : undefined;

    const allowedResources = resourcesText
      .split(/[\n,]/)
      .map((s) => s.trim())
      .filter(Boolean);

    const derivedProviders = Array.from(
      new Set([
        ...providers.filter((p) => actions.some((a) => a.startsWith(`${p}:`))),
        ...actions.map((a) => a.split(":")[0]).filter(Boolean),
      ])
    ) as Provider[];

    // Preserve all extended CapabilityScope fields (max_delegation_depth, param_rules, etc.)
    const base = agent?.ceiling_scope ?? {
      providers: [],
      actions: [],
      allowed_resources: [],
      max_spend_cents: 0,
    };
    const next: CapabilityScope = {
      ...base,
      providers: derivedProviders,
      actions,
      allowed_resources: allowedResources,
      max_spend_cents: maxSpendCents,
    };

    if (hitlCents !== undefined) {
      next.human_approval_above_cents = hitlCents;
    } else {
      delete next.human_approval_above_cents;
    }

    if (maxCalls !== undefined) {
      next.max_calls = maxCalls;
    } else {
      delete next.max_calls;
    }

    // "More limits": an empty input takes the field out of the saved limits.
    if (more.perTxCents !== undefined) next.max_spend_per_tx_cents = more.perTxCents;
    else delete next.max_spend_per_tx_cents;

    if (more.approvals !== undefined) next.require_approvals = more.approvals;
    else delete next.require_approvals;

    if (more.depth !== undefined) next.max_delegation_depth = more.depth;
    else delete next.max_delegation_depth;

    if (more.hours) next.valid_hours_utc = more.hours;
    else delete next.valid_hours_utc;

    if (more.idleSeconds !== undefined) next.idle_ttl_seconds = more.idleSeconds;
    else delete next.idle_ttl_seconds;

    if (dryRun) next.dry_run = true;
    else delete next.dry_run;

    if (rulesDirty) {
      if (more.rules.length > 0) next.param_rules = more.rules;
      else delete next.param_rules;
    }

    return next;
  };

  const toggleAction = (actionId: string, provider: Provider) => {
    setActions((prev) => {
      const exists = prev.includes(actionId);
      if (exists) {
        const nextActions = prev.filter((a) => a !== actionId);
        if (!nextActions.some((a) => a.startsWith(`${provider}:`))) {
          setProviders((p) => p.filter((item) => item !== provider));
        }
        return nextActions;
      }
      if (!providers.includes(provider)) {
        setProviders((p) => [...p, provider]);
      }
      return [...prev, actionId];
    });
  };

  const handleSwitchTab = (next: EditorTab) => {
    setTab(next);
    if (next === "manifest" && !manifestYaml) {
      void loadManifestFromServer();
    }
  };

  const handlePreviewDiff = async () => {
    setSyncingManifest(true);
    setManifestError(null);
    try {
      const res = await fetch("/api/policy/passport-file", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content: manifestYaml, dry_run: true }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || `Diff failed (HTTP ${res.status})`);
      }
      setManifestDiff(data.diff as PassportManifestDiff);
    } catch (err) {
      setManifestError(err instanceof Error ? err.message : "Failed to diff .passport");
    } finally {
      setSyncingManifest(false);
    }
  };

  const handleApplyManifest = async (allowHighRisk: boolean) => {
    setSyncingManifest(true);
    setManifestError(null);
    try {
      const res = await fetch("/api/policy/passport-file", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          content: manifestYaml,
          dry_run: false,
          allow_high_risk: allowHighRisk,
        }),
      });
      const data = await res.json();
      if (data.diff) setManifestDiff(data.diff as PassportManifestDiff);
      if (!res.ok) {
        throw new Error(data.error || `Sync failed (HTTP ${res.status})`);
      }
      await onRefreshState();
      onClose();
    } catch (err) {
      setManifestError(err instanceof Error ? err.message : "Failed to sync .passport");
    } finally {
      setSyncingManifest(false);
    }
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(manifestYaml);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard failures
    }
  };

  const handleDownload = () => {
    const blob = new Blob([manifestYaml], { type: "text/yaml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "agent.passport";
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handleSave = async () => {
    if (mode !== "agent" || !agent) return;
    if (more.hasErrors) {
      setMoreOpen(true);
      setSaveBlocked(true);
      return;
    }
    await onSaveCeiling(agent.agent_id, buildScopeFromForm());
    onClose();
  };

  const secondaryBtn =
    "inline-flex items-center gap-1.5 rounded-[9px] border border-line bg-canvas px-2.5 py-1 text-[12px] font-medium text-ink transition-colors hover:bg-surface";
  const inputClass =
    "mt-2 h-9 w-full rounded-[9px] border border-line bg-canvas px-3 font-mono text-[13px] tabular-nums text-ink placeholder:text-faint focus:border-ink focus:outline-none";

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink/30 p-4"
      onClick={onClose}
    >
      <div
        className="flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-[18px] border border-line bg-canvas text-ink"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-4 px-6 pb-4 pt-5">
          <div>
            <h2 className="text-[18px] font-semibold tracking-[-0.02em] text-ink">
              {mode === "full"
                ? "Policy-as-Code (.passport)"
                : `${cleanAgentTitle} · Spending, Access & Guardrails`}
            </h2>
            <p className="mt-1 text-[13.5px] leading-[1.5] text-muted">
              {mode === "full"
                ? "Zero-secret .passport manifest synced with the Authority store. Safe to commit to Git."
                : "Hard deterministic caps enforced in <1ms before any AI check runs."}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="-mr-1.5 rounded-[9px] p-1.5 text-muted transition-colors hover:bg-surface hover:text-ink"
            aria-label="Close limits editor"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Simple Limits vs .passport Manifest Switch */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-y border-line px-6 py-2.5">
          {mode === "agent" ? (
            <div className="flex items-center gap-0.5 rounded-full border border-line bg-surface p-0.5">
              <button
                type="button"
                onClick={() => handleSwitchTab("simple")}
                className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[12.5px] font-medium transition-colors ${
                  tab === "simple"
                    ? "bg-canvas text-ink shadow-[0_0_0_1px_var(--color-line)]"
                    : "text-muted hover:text-ink"
                }`}
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
                <span>Agent Limits</span>
              </button>
              <button
                type="button"
                onClick={() => handleSwitchTab("manifest")}
                className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[12.5px] font-medium transition-colors ${
                  tab === "manifest"
                    ? "bg-canvas text-ink shadow-[0_0_0_1px_var(--color-line)]"
                    : "text-muted hover:text-ink"
                }`}
              >
                <FileCode2 className="h-3.5 w-3.5" />
                <span>
                  Authority <span className="font-mono text-[12px]">.passport</span>
                </span>
              </button>
            </div>
          ) : (
            <span className="font-mono text-[12px] text-muted">
              agent.passport · zero-secret manifest
            </span>
          )}

          {tab === "manifest" && (
            <div className="flex items-center gap-1.5">
              <button type="button" onClick={handleCopy} className={secondaryBtn}>
                {copied ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-ink" />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5 text-muted" />
                    <span>Copy</span>
                  </>
                )}
              </button>
              <button type="button" onClick={handleDownload} className={secondaryBtn}>
                <Download className="h-3.5 w-3.5 text-muted" />
                <span>Download</span>
              </button>
            </div>
          )}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-6 py-5">
          {mode === "agent" && tab === "simple" && agent ? (
            <div className="space-y-6">
              {/* Spend & Quota Caps */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <label className="block">
                  <span className="text-[13px] font-medium text-ink">
                    Max Spend ($)
                  </span>
                  <p className="mt-0.5 text-[11.5px] text-muted">Hard lifetime cap</p>
                  <input
                    type="number"
                    min="0"
                    step="10"
                    value={maxSpendUsd}
                    onChange={(e) => setMaxSpendUsd(e.target.value)}
                    className={inputClass}
                  />
                </label>

                <label className="block">
                  <span className="text-[13px] font-medium text-ink">
                    Ask Above ($)
                  </span>
                  <p className="mt-0.5 text-[11.5px] text-muted">Human tap required</p>
                  <input
                    type="number"
                    min="0"
                    step="10"
                    value={hitlAboveUsd}
                    onChange={(e) => setHitlAboveUsd(e.target.value)}
                    placeholder="Optional"
                    className={inputClass}
                  />
                </label>

                <label className="block">
                  <span className="text-[13px] font-medium text-ink">
                    Max Calls
                  </span>
                  <p className="mt-0.5 text-[11.5px] text-muted">Per passport quota</p>
                  <input
                    type="number"
                    min="0"
                    step="1"
                    value={maxCallsText}
                    onChange={(e) => setMaxCallsText(e.target.value)}
                    placeholder="Unlimited"
                    className={inputClass}
                  />
                </label>
              </div>

              {/* Composable Snap-On Guardrails */}
              {guardrailRoles.length > 0 && (
                <div>
                  <div className="mb-2 flex items-center gap-1.5 text-[13px] font-medium text-ink">
                    <Shield className="h-3.5 w-3.5 text-muted" />
                    <span>Live Snap-On Guardrails</span>
                  </div>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {guardrailRoles.map((guard) => {
                      const active = activeAgentRoleIds.includes(guard.role_id);
                      const busy = togglingGuard === guard.role_id;
                      return (
                        <button
                          key={guard.role_id}
                          type="button"
                          disabled={busy}
                          onClick={async () => {
                            setTogglingGuard(guard.role_id);
                            try {
                              await onToggleGuardrail(agent.agent_id, guard.role_id, !active);
                            } finally {
                              setTogglingGuard(null);
                            }
                          }}
                          className={`flex items-start justify-between gap-2 rounded-[10px] border p-3 text-left transition-colors ${
                            active
                              ? "border-ink bg-surface"
                              : "border-line bg-canvas hover:bg-surface"
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="text-[12.5px] font-semibold text-ink">
                              {guard.display_name.replace(/^Guardrail:\s*/i, "")}
                            </div>
                            <div className="mt-0.5 text-[11.5px] leading-[1.4] text-muted">
                              {guard.description}
                            </div>
                          </div>
                          <span
                            className={`mt-0.5 shrink-0 rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${
                              active
                                ? "bg-ink text-on-ink"
                                : "border border-line text-muted"
                            }`}
                          >
                            {busy ? "…" : active ? "ON" : "OFF"}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Unified Catalog Action Toggles (Grouped by Service) */}
              <div>
                <div className="mb-2 text-[13px] font-medium text-ink">
                  Allowed Actions ({actions.length} enabled)
                </div>
                <div className="space-y-3">
                  {groupedCatalog.map(([provider, items]) => (
                    <div
                      key={provider}
                      className="overflow-hidden rounded-[12px] border border-line"
                    >
                      <div className="border-b border-line bg-surface px-3.5 py-2 text-[11.5px] font-semibold uppercase tracking-[0.08em] text-muted">
                        {PROVIDER_LABELS[provider] ?? provider}
                      </div>
                      <div className="divide-y divide-line">
                        {items.map((item) => {
                          const checked = actions.includes(item.action);
                          return (
                            <label
                              key={item.action}
                              className="flex cursor-pointer items-center justify-between gap-3 bg-canvas px-3.5 py-2.5 transition-colors hover:bg-surface"
                            >
                              <div className="min-w-0">
                                <div className="flex items-center gap-2">
                                  <span className="text-[13px] font-medium text-ink">
                                    {friendlyActionTitle(item.action)}
                                  </span>
                                  <span className="font-mono text-[11px] text-faint">
                                    {item.action}
                                  </span>
                                </div>
                                <div className="text-[11.5px] text-muted">
                                  {item.description}
                                </div>
                              </div>
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleAction(item.action, item.provider)}
                                className="h-4 w-4 shrink-0 accent-ink"
                              />
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Allowed Places */}
              <label className="block">
                <span className="text-[13px] font-medium text-ink">
                  Allowed Repos, Channels, Teams &amp; Merchants
                </span>
                <span className="ml-1.5 text-[12px] text-faint">
                  (one per line, e.g. owner/repo, slack:#ops, linear:ENG, vercel.com)
                </span>
                <textarea
                  rows={4}
                  value={resourcesText}
                  onChange={(e) => setResourcesText(e.target.value)}
                  className="mt-2 w-full rounded-[10px] border border-line bg-canvas p-3 font-mono text-[12.5px] leading-[1.6] text-ink focus:border-ink focus:outline-none"
                />
              </label>

              {/* More limits: the optional fields, out of the way until someone needs them */}
              <div className="overflow-hidden rounded-[12px] border border-line">
                <button
                  type="button"
                  aria-expanded={moreOpen}
                  aria-controls={moreOpen ? `${uid}-more` : undefined}
                  onClick={() => setMoreOpen((open) => !open)}
                  className="flex w-full items-center justify-between gap-3 bg-canvas px-3.5 py-2.5 text-left transition-colors hover:bg-surface"
                >
                  <span className="min-w-0">
                    <span className="block text-[13px] font-medium text-ink">More limits</span>
                    <span className="block text-[11.5px] text-muted">
                      Per-payment cap, approvals, working hours, Sub-passports, practice mode
                      and rules per action
                    </span>
                  </span>
                  <span className="flex shrink-0 items-center gap-2">
                    {moreCount > 0 && (
                      <span className="rounded-full border border-line px-2 py-0.5 text-[10.5px] font-semibold text-muted">
                        {moreCount} set
                      </span>
                    )}
                    <ChevronDown
                      aria-hidden
                      className={`h-4 w-4 text-muted transition-transform ${moreOpen ? "rotate-180" : ""}`}
                    />
                  </span>
                </button>

                {moreOpen && (
                  <div id={`${uid}-more`} className="divide-y divide-line border-t border-line">
                    <LimitGroup title="Spending">
                      <LimitRow
                        id={`${uid}-pertx`}
                        label="Most per payment ($)"
                        hint="A single payment above this is blocked. Leave empty for no per-payment cap."
                        error={more.errors.perTx}
                      >
                        <input
                          id={`${uid}-pertx`}
                          type="number"
                          min="0"
                          step="10"
                          value={perTxUsd}
                          onChange={(e) => setPerTxUsd(e.target.value)}
                          placeholder="No cap"
                          aria-describedby={`${uid}-pertx-hint`}
                          aria-invalid={more.errors.perTx ? true : undefined}
                          className={`${rowInputClass} w-full sm:w-36 ${more.errors.perTx ? "border-block-line" : "border-line"}`}
                        />
                      </LimitRow>
                    </LimitGroup>

                    <LimitGroup title="Approvals">
                      <LimitRow
                        id={`${uid}-approvals`}
                        label="People needed to approve"
                        hint="With 2 or more, anything that changes something or spends money waits at the Checkpoint until that many different people approve. Reads go through. Empty means one person is enough."
                        error={more.errors.approvals}
                      >
                        <input
                          id={`${uid}-approvals`}
                          type="number"
                          min="1"
                          max="10"
                          step="1"
                          value={approvalsText}
                          onChange={(e) => setApprovalsText(e.target.value)}
                          placeholder="1"
                          aria-describedby={`${uid}-approvals-hint`}
                          aria-invalid={more.errors.approvals ? true : undefined}
                          className={`${rowInputClass} w-full sm:w-36 ${more.errors.approvals ? "border-block-line" : "border-line"}`}
                        />
                      </LimitRow>
                    </LimitGroup>

                    <LimitGroup title="Time">
                      <LimitRow
                        id={`${uid}-hours-start`}
                        label="Working hours (UTC)"
                        hint="Outside these hours every action is blocked. The hours are in UTC, not your local time. Leave both empty for any time."
                        note={
                          hoursSummary && (
                            <p aria-live="polite" className="mt-1 text-[11.5px] leading-[1.45] text-ink">
                              {hoursSummary}
                            </p>
                          )
                        }
                        error={
                          more.errors.hours ??
                          (more.errors.hoursIncomplete && saveBlocked
                            ? "Pick both a start and an end, or clear both."
                            : undefined)
                        }
                      >
                        <div className="flex items-center gap-2">
                          <select
                            id={`${uid}-hours-start`}
                            value={hoursStart}
                            onChange={(e) => setHoursStart(e.target.value)}
                            aria-describedby={`${uid}-hours-start-hint`}
                            className={`${rowInputClass} w-full sm:w-[104px] ${more.errors.hours ? "border-block-line" : "border-line"}`}
                          >
                            <option value="">From</option>
                            {HOURS.slice(0, 24).map((h) => (
                              <option key={h} value={h}>
                                {hourLabel(h)}
                              </option>
                            ))}
                          </select>
                          <span className="text-[12px] text-muted">to</span>
                          <select
                            value={hoursEnd}
                            onChange={(e) => setHoursEnd(e.target.value)}
                            aria-label="Working hours end, UTC"
                            aria-describedby={`${uid}-hours-start-hint`}
                            className={`${rowInputClass} w-full sm:w-[104px] ${more.errors.hours ? "border-block-line" : "border-line"}`}
                          >
                            <option value="">Until</option>
                            {HOURS.map((h) => (
                              <option key={h} value={h}>
                                {hourLabel(h)}
                              </option>
                            ))}
                          </select>
                        </div>
                      </LimitRow>

                      <LimitRow
                        id={`${uid}-idle`}
                        label="Expire when unused (minutes)"
                        hint="A Passport stops working once this long passes without one of its actions going through. Applies to Passports issued after you save."
                        error={more.errors.idle}
                      >
                        <input
                          id={`${uid}-idle`}
                          type="number"
                          min="1"
                          step="5"
                          value={idleMinutes}
                          onChange={(e) => setIdleMinutes(e.target.value)}
                          placeholder="Never"
                          aria-describedby={`${uid}-idle-hint`}
                          aria-invalid={more.errors.idle ? true : undefined}
                          className={`${rowInputClass} w-full sm:w-36 ${more.errors.idle ? "border-block-line" : "border-line"}`}
                        />
                      </LimitRow>
                    </LimitGroup>

                    <LimitGroup title="Sub-passports">
                      <LimitRow
                        id={`${uid}-depth`}
                        label="Levels of Sub-passports"
                        hint={`How many levels down this agent's Passport can be handed on. 0 means it can't hand out Sub-passports. Empty follows its role${
                          roleDepthLimit !== null ? `, which allows ${roleDepthLimit}` : ""
                        }.`}
                        note={
                          roleDepthLimit !== null &&
                          more.depth !== undefined &&
                          more.depth > roleDepthLimit && (
                            <p className="mt-1 text-[11.5px] leading-[1.45] text-ask-ink">
                              Its role stops at {roleDepthLimit}, so a higher number here changes nothing.
                            </p>
                          )
                        }
                        error={more.errors.depth}
                      >
                        <input
                          id={`${uid}-depth`}
                          type="number"
                          min="0"
                          step="1"
                          value={depthText}
                          onChange={(e) => setDepthText(e.target.value)}
                          placeholder="By role"
                          aria-describedby={`${uid}-depth-hint`}
                          aria-invalid={more.errors.depth ? true : undefined}
                          className={`${rowInputClass} w-full sm:w-36 ${more.errors.depth ? "border-block-line" : "border-line"}`}
                        />
                      </LimitRow>
                    </LimitGroup>

                    <LimitGroup title="Practice mode">
                      <LimitRow
                        id={`${uid}-practice`}
                        label="Practice mode"
                        hint="Border control still checks every action and the Travel log records it, but nothing is carried out: no changes, messages or payments, and reads return no real data. Sub-passports are in practice mode too."
                      >
                        <button
                          id={`${uid}-practice`}
                          type="button"
                          role="switch"
                          aria-checked={dryRun}
                          aria-describedby={`${uid}-practice-hint`}
                          onClick={() => setDryRun((on) => !on)}
                          className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
                            dryRun ? "bg-ink" : "bg-line-strong"
                          }`}
                        >
                          <span
                            className={`inline-block h-4.5 w-4.5 rounded-full bg-canvas shadow-[0_1px_2px_rgba(0,0,0,0.15)] transition-transform ${
                              dryRun ? "translate-x-[22px]" : "translate-x-[3px]"
                            }`}
                          />
                        </button>
                      </LimitRow>
                    </LimitGroup>

                    <LimitGroup title="Rules per action">
                      <p className="text-[11.5px] leading-[1.45] text-muted">
                        Extra checks on what a request carries. Border control blocks a request
                        that breaks any rule that applies to it. Separate entries with commas.
                      </p>
                      {ruleDrafts.length > 0 && (
                        <ul className="space-y-2.5">
                          {ruleDrafts.map((draft, index) => {
                            const rid = `${uid}-rule-${draft.key}`;
                            const ruleError = more.errors.rules[draft.key];
                            const options = ["*", ...ruleActionOptions];
                            const orphan = !options.includes(draft.action);
                            return (
                              <li
                                key={draft.key}
                                className={`rounded-[10px] border bg-canvas p-3 ${ruleError ? "border-block-line" : "border-line"}`}
                              >
                                <div className="flex items-end gap-2">
                                  <div className="min-w-0 flex-1">
                                    <label htmlFor={`${rid}-action`} className="text-[12px] font-medium text-ink">
                                      Applies to
                                    </label>
                                    <select
                                      id={`${rid}-action`}
                                      value={draft.action}
                                      onChange={(e) => updateRule(draft.key, { action: e.target.value })}
                                      className={`${rowInputClass} mt-1 block w-full border-line`}
                                    >
                                      {options.map((a) => (
                                        <option key={a} value={a}>
                                          {ruleActionLabel(a)}
                                        </option>
                                      ))}
                                      {orphan && (
                                        <option value={draft.action}>
                                          {ruleActionLabel(draft.action)} (not allowed above)
                                        </option>
                                      )}
                                    </select>
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() => removeRule(draft.key)}
                                    aria-label={`Remove rule ${index + 1}, ${ruleActionLabel(draft.action)}`}
                                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[9px] border border-line bg-canvas text-muted transition-colors hover:bg-surface hover:text-ink"
                                  >
                                    <X className="h-3.5 w-3.5" />
                                  </button>
                                </div>
                                <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                                  <RuleField
                                    id={`${rid}-labels`}
                                    label="Must carry labels"
                                    placeholder="bug, triage"
                                    hint="Every label listed must be on the request. Use it only on actions that send labels, like Create issue: any other request is blocked."
                                    value={draft.labels}
                                    onChange={(labels) => updateRule(draft.key, { labels })}
                                  />
                                  <RuleField
                                    id={`${rid}-branches`}
                                    label="Branch must start with"
                                    placeholder="agent/, fix/"
                                    hint="Checked on every branch a request names, source and target. A request that names no branch passes."
                                    value={draft.branches}
                                    onChange={(branches) => updateRule(draft.key, { branches })}
                                  />
                                  <RuleField
                                    id={`${rid}-domains`}
                                    label="Recipients only at"
                                    placeholder="acme.com, partner.org"
                                    hint="Exact domains for the to, cc, bcc and email fields. Subdomains don't count."
                                    value={draft.domains}
                                    onChange={(domains) => updateRule(draft.key, { domains })}
                                  />
                                  <RuleField
                                    id={`${rid}-blocked`}
                                    label="Block if it contains"
                                    placeholder="password"
                                    hint="One pattern per line, read as a regular expression, in upper or lower case. Checked against everything the request sends."
                                    multiline
                                    value={draft.blocked}
                                    onChange={(blocked) => updateRule(draft.key, { blocked })}
                                  />
                                </div>
                                {ruleError && (
                                  <p role="alert" className="mt-2 text-[11.5px] leading-[1.45] text-block">
                                    {ruleError}
                                  </p>
                                )}
                              </li>
                            );
                          })}
                        </ul>
                      )}
                      <button type="button" onClick={addRule} className={secondaryBtn}>
                        <Plus className="h-3.5 w-3.5 text-muted" />
                        <span>Add rule</span>
                      </button>
                    </LimitGroup>
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              {manifestError && (
                <div className="flex items-start gap-2 rounded-[10px] border border-block-line bg-block-soft px-3 py-2.5 text-[12.5px] text-block">
                  <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>{manifestError}</span>
                </div>
              )}

              {loadingManifest ? (
                <div className="flex items-center justify-center gap-2 py-12 text-[13px] text-muted">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>Loading .passport manifest…</span>
                </div>
              ) : (
                <textarea
                  value={manifestYaml}
                  onChange={(e) => {
                    setManifestYaml(e.target.value);
                    if (manifestError) setManifestError(null);
                  }}
                  spellCheck={false}
                  rows={16}
                  className="w-full rounded-[10px] border border-line bg-surface p-4 font-mono text-[12px] leading-[1.6] text-ink focus:border-ink focus:bg-canvas focus:outline-none"
                />
              )}

              {manifestDiff && (
                <div className="rounded-[12px] border border-line bg-surface p-3.5 text-[12px]">
                  <div className="font-semibold text-ink">
                    Security Diff ({manifestDiff.items.length} items
                    {manifestDiff.has_high_risk_changes ? " · High-risk changes detected" : ""})
                  </div>
                  {manifestDiff.warnings.length > 0 && (
                    <ul className="mt-2 space-y-1 text-block">
                      {manifestDiff.warnings.map((w, i) => (
                        <li key={i}>! {w}</li>
                      ))}
                    </ul>
                  )}
                  <ul className="mt-2 space-y-1 font-mono text-[11.5px] text-muted">
                    {manifestDiff.items.map((item) => (
                      <li key={`${item.kind}:${item.id}`}>
                        [{item.risk.toUpperCase()}] {item.change} {item.kind}:{item.id} — {item.summary}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line px-6 py-4">
          {mode === "agent" && tab === "simple" && saveBlocked && more.hasErrors && (
            <p role="alert" className="mr-auto text-[12.5px] text-block">
              Fix the marked fields under More limits, then save.
            </p>
          )}
          <button
            type="button"
            onClick={onClose}
            className="rounded-[10px] border border-line bg-canvas px-4 py-2 text-[13px] font-medium text-ink transition-colors hover:bg-surface"
          >
            Cancel
          </button>
          {mode === "agent" && tab === "simple" ? (
            <button
              type="button"
              disabled={saving}
              onClick={handleSave}
              className="inline-flex items-center gap-1.5 rounded-[10px] bg-ink px-4 py-2 text-[13px] font-medium text-on-ink transition-colors hover:bg-ink-2 disabled:opacity-50"
            >
              {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              <span>Save Limits</span>
            </button>
          ) : (
            <>
              <button
                type="button"
                disabled={syncingManifest || loadingManifest}
                onClick={handlePreviewDiff}
                className="rounded-[10px] border border-line bg-canvas px-3.5 py-2 text-[13px] font-medium text-ink hover:bg-surface disabled:opacity-50"
              >
                Preview Diff
              </button>
              <button
                type="button"
                disabled={syncingManifest || loadingManifest}
                onClick={() => handleApplyManifest(Boolean(manifestDiff?.has_high_risk_changes))}
                className="inline-flex items-center gap-1.5 rounded-[10px] bg-ink px-4 py-2 text-[13px] font-medium text-on-ink transition-colors hover:bg-ink-2 disabled:opacity-50"
              >
                {syncingManifest && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>
                  {manifestDiff?.has_high_risk_changes
                    ? "Approve & Sync High-Risk Changes"
                    : "Sync .passport"}
                </span>
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
