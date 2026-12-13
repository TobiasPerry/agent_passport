"use client";

// OWNED BY: DEV 3 (see DEV3_MISSION_CONTROL.md)
// One form to create a role or edit one. roleForm.ts turns it into /api/roles requests.

import { type ReactNode, useId, useMemo, useState } from "react";
import { ChevronDown, X } from "lucide-react";
import type {
  AgentRole,
  AuthorityCapability,
  AutonomyLevel,
  CatalogActionSummary,
  UpstreamMcpServerSummary,
} from "@agent-passport/contracts";
import {
  AGENT_AUTHORITY,
  ALL_SYSTEMS,
  AUTHORITY_LABELS,
  AUTONOMY_LABELS,
  PEOPLE_AUTHORITY,
  type RoleForm,
  type RoleKind,
  type SaveRequest,
  actionTitle,
  buildSave,
  cleanName,
  formFor,
  isForPeople,
  isLastManager,
  kindOf,
  serviceName,
  slugify,
  systemAction,
  withKind,
} from "./roleForm";

interface RoleEditorProps {
  /** The role to edit, or null to create one. */
  role: AgentRole | null;
  roles: AgentRole[];
  catalog: CatalogActionSummary[];
  upstreams: UpstreamMcpServerSummary[];
  className?: string;
  /** Sends the requests. Resolves true when they all worked; the parent then closes this form. */
  onSave: (requests: SaveRequest[], done: string) => Promise<boolean>;
  onClose: () => void;
}

const KINDS: { id: RoleKind; label: string; help: string }[] = [
  { id: "grant", label: "Grants permissions", help: "Gives agents visas and an allowance." },
  { id: "restrict", label: "Guardrail", help: "Only narrows what an agent's other roles give. It never adds anything." },
];

const inputClass =
  "h-10 w-full rounded-[10px] border border-line bg-canvas px-3 text-[14px] text-ink placeholder:text-faint transition-colors focus:border-ink focus:outline-none";
const labelClass = "mb-1.5 block text-[12.5px] font-medium text-ink";
const hintClass = "mt-1.5 block text-[12px] leading-[1.45] text-muted";

export function RoleEditor({ role, roles, catalog, upstreams, className = "", onSave, onClose }: RoleEditorProps) {
  // Filled once. The page refreshes its data every second or so and must not wipe what is being typed.
  const [form, setForm] = useState<RoleForm>(() => formFor(role, upstreams));
  // Actions already on the role that are neither in the catalog nor a whole connected system.
  const [otherActions] = useState(() =>
    form.actions.filter(
      (a) =>
        a !== ALL_SYSTEMS &&
        !catalog.some((c) => c.action === a) &&
        !upstreams.some((u) => a === systemAction(u.upstream_id))
    )
  );
  const [idEdited, setIdEdited] = useState(false);
  const [advanced, setAdvanced] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const advancedId = useId();

  const services = useMemo(() => {
    const byProvider = new Map<string, CatalogActionSummary[]>();
    for (const item of catalog) {
      if (item.action.startsWith("mcp:")) continue;
      byProvider.set(item.provider, [...(byProvider.get(item.provider) ?? []), item]);
    }
    return [...byProvider.entries()];
  }, [catalog]);

  const forPeople = role !== null && isForPeople(role);
  const guardrail = form.kind === "restrict";
  const set = (patch: Partial<RoleForm>) => {
    setForm((f) => ({ ...f, ...patch }));
    setError(null);
  };
  const has = (action: string) => form.actions.includes(action);
  const pick = (actions: string[], on: boolean) =>
    set({
      actions: on
        ? [...new Set([...form.actions, ...actions])]
        : form.actions.filter((a) => !actions.includes(a)),
    });
  const flip = <T,>(list: T[], item: T, on: boolean) => (on ? [...new Set([...list, item])] : list.filter((x) => x !== item));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const out = buildSave(form, role, roles, upstreams);
    if ("error" in out) {
      setError(out.error);
      if (out.advanced) setAdvanced(true);
      return;
    }
    setBusy(true);
    const name = form.name.trim();
    const ok = await onSave(out.requests, role ? `Saved ${name}.` : `Created ${name}.`);
    if (!ok) setBusy(false);
  };

  const authority = (
    label: string,
    options: AuthorityCapability[],
    value: AuthorityCapability[],
    onChange: (next: AuthorityCapability[]) => void,
    hint?: string
  ) => (
    <div role="group" aria-label={label}>
      <span className={labelClass}>{label}</span>
      <div className="flex flex-wrap gap-2">
        {options.map((cap) => (
          <Chip key={cap} checked={value.includes(cap)} onChange={(on) => onChange(flip(value, cap, on))}>
            {AUTHORITY_LABELS[cap]}
          </Chip>
        ))}
      </div>
      {hint && <span className={hintClass}>{hint}</span>}
    </div>
  );

  // Roles a sub-agent can be given: the ones that grant something to agents.
  const childOptions = roles.filter(
    (r) => (kindOf(r) === "grant" && !isForPeople(r)) || form.childRoles.includes(r.role_id)
  );

  return (
    <form onSubmit={submit} noValidate className={`flex flex-col gap-5 ${className}`}>
      <div className="flex items-center justify-between gap-3">
        <span className="text-[16px] font-semibold tracking-[-0.01em] text-ink">
          {role ? `Edit ${cleanName(role)}` : "New role"}
        </span>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close without saving"
          className="rounded-[6px] p-1 text-muted hover:bg-surface-2 hover:text-ink"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <label className="block">
          <span className={labelClass}>Name</span>
          <input
            autoFocus
            value={form.name}
            maxLength={120}
            onChange={(e) =>
              set({ name: e.target.value, ...(role || idEdited ? {} : { id: slugify(e.target.value) }) })
            }
            placeholder="e.g. Docs Writer"
            className={inputClass}
          />
        </label>
        {!role && (
          <label className="block">
            <span className={labelClass}>Id</span>
            <input
              value={form.id}
              maxLength={64}
              spellCheck={false}
              autoComplete="off"
              onChange={(e) => {
                setIdEdited(true);
                set({ id: e.target.value });
              }}
              placeholder="docs_writer"
              className={`${inputClass} font-mono text-[13px]`}
            />
            <span className={hintClass}>Shown in passports and the travel log. It can&apos;t change later.</span>
          </label>
        )}
        <label className={`block ${role ? "" : "md:col-span-2"}`}>
          <span className={labelClass}>Description</span>
          <input
            value={form.description}
            maxLength={500}
            onChange={(e) => set({ description: e.target.value })}
            placeholder="One line on what this role is for"
            className={inputClass}
          />
        </label>
      </div>

      {forPeople ? (
        authority(
          "What people with this role can do here",
          PEOPLE_AUTHORITY,
          form.can,
          (can) => set({ can }),
          role && isLastManager(role, roles)
            ? "This is the only role that can change roles. Keep “Everything” or “Change roles” ticked."
            : undefined
        )
      ) : (
        <>
          <div role="group" aria-label="Kind">
            <span className={labelClass}>Kind</span>
            <div className="inline-flex h-10 items-center gap-1 rounded-[9px] bg-surface-2 p-1">
              {KINDS.map((k) => (
                <button
                  key={k.id}
                  type="button"
                  aria-pressed={form.kind === k.id}
                  onClick={() => {
                    setForm((f) => withKind(f, k.id));
                    setError(null);
                  }}
                  className={`h-8 rounded-[7px] px-3 text-[13px] font-semibold ${
                    form.kind === k.id
                      ? "bg-canvas text-ink shadow-[0_0_0_1px_var(--color-line)]"
                      : "text-muted hover:text-ink"
                  }`}
                >
                  {k.label}
                </button>
              ))}
            </div>
            <span className={hintClass}>{KINDS.find((k) => k.id === form.kind)?.help}</span>
          </div>

          <div>
            <div className="mb-1.5 flex flex-wrap items-baseline justify-between gap-2">
              <span className="text-[12.5px] font-medium text-ink">
                {guardrail ? "Only allow these" : "What it may use"}
              </span>
              <span className="text-[12px] text-muted" aria-live="polite">
                {form.actions.length === 0
                  ? guardrail
                    ? "Nothing picked, so services are not limited"
                    : "Nothing picked yet"
                  : `${form.actions.length} picked`}
              </span>
            </div>
            <div className="flex flex-col gap-2.5">
              {services.map(([provider, items]) => {
                const ids = items.map((i) => i.action);
                const count = ids.filter(has).length;
                return (
                  <ServiceCard
                    key={provider}
                    name={serviceName(provider)}
                    all={{ checked: count === ids.length, some: count > 0, onChange: (on) => pick(ids, on) }}
                  >
                    {items.map((item) => (
                      <Check
                        key={item.action}
                        checked={has(item.action)}
                        onChange={(on) => pick([item.action], on)}
                        title={actionTitle(item.action)}
                        detail={item.description}
                      />
                    ))}
                  </ServiceCard>
                );
              })}

              {(upstreams.length > 0 || has(ALL_SYSTEMS)) && (
                <ServiceCard name="Connected systems">
                  {upstreams.map((u) => (
                    <Check
                      key={u.upstream_id}
                      checked={has(ALL_SYSTEMS) || has(systemAction(u.upstream_id))}
                      disabled={has(ALL_SYSTEMS)}
                      onChange={(on) => pick([systemAction(u.upstream_id)], on)}
                      title={u.display_name}
                      detail={`${u.discovered_tools.length} tool${u.discovered_tools.length === 1 ? "" : "s"} · ${u.domain}${u.enabled ? "" : " · switched off"}`}
                    />
                  ))}
                  <Check
                    checked={has(ALL_SYSTEMS)}
                    onChange={(on) => pick([ALL_SYSTEMS], on)}
                    title="Every connected system"
                    detail="Also the ones you connect later"
                  />
                </ServiceCard>
              )}

              {otherActions.length > 0 && (
                <ServiceCard name="Other">
                  {otherActions.map((action) => (
                    <Check key={action} mono checked={has(action)} onChange={(on) => pick([action], on)} title={action} />
                  ))}
                </ServiceCard>
              )}
            </div>
          </div>

          <label className="block">
            <span className={labelClass}>Where</span>
            <textarea
              rows={Math.min(8, Math.max(3, form.places.split("\n").length))}
              value={form.places}
              spellCheck={false}
              onChange={(e) => set({ places: e.target.value })}
              placeholder={"owner/repo\nslack:#ops\nvercel.com"}
              className="w-full rounded-[10px] border border-line bg-canvas p-3 font-mono text-[12.5px] leading-[1.6] text-ink placeholder:text-faint focus:border-ink focus:outline-none"
            />
            <span className={hintClass}>
              One per line: a repo, a Slack channel, a Linear team (linear:ENG) or a merchant. Use * for
              anywhere. Connected systems you picked are added for you.{" "}
              {form.places.trim() === "" &&
                (guardrail ? (
                  "Left empty, places are not limited."
                ) : (
                  <span className="text-ask-ink">Left empty, it can&apos;t act anywhere.</span>
                ))}
            </span>
          </label>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <label className="block">
              <span className={labelClass}>Allowance ($)</span>
              <input
                type="number"
                min="0"
                step="any"
                value={form.allowance}
                onChange={(e) => set({ allowance: e.target.value })}
                placeholder={guardrail ? "Not limited" : "0"}
                className={`${inputClass} tabular-nums`}
              />
              <span className={hintClass}>
                {guardrail ? "The most an agent may spend in total." : "The most it may spend in total. 0 means no spending."}
              </span>
            </label>
            <label className="block">
              <span className={labelClass}>Ask me first above ($)</span>
              <input
                type="number"
                min="0"
                step="any"
                value={form.askAbove}
                onChange={(e) => set({ askAbove: e.target.value })}
                placeholder="Never asks"
                className={`${inputClass} tabular-nums`}
              />
              <span className={hintClass}>A payment over this waits for you at a checkpoint.</span>
            </label>
          </div>

          <div>
            <button
              type="button"
              aria-expanded={advanced}
              aria-controls={advancedId}
              onClick={() => setAdvanced((open) => !open)}
              className="inline-flex items-center gap-1.5 rounded-[8px] py-1 pr-2 text-[13px] font-medium text-ink"
            >
              <ChevronDown className={`h-4 w-4 text-muted transition-transform ${advanced ? "" : "-rotate-90"}`} aria-hidden />
              Advanced
            </button>

            {advanced && (
              <div id={advancedId} className="mt-4 flex flex-col gap-5">
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                  <label className="block">
                    <span className={labelClass}>Autonomy level</span>
                    <select
                      value={form.autonomy}
                      onChange={(e) => set({ autonomy: e.target.value as AutonomyLevel })}
                      className={`${inputClass} px-2.5`}
                    >
                      {(Object.keys(AUTONOMY_LABELS) as AutonomyLevel[]).map((level) => (
                        <option key={level} value={level}>
                          {AUTONOMY_LABELS[level]}
                        </option>
                      ))}
                    </select>
                    <span className={hintClass}>A label only. It doesn&apos;t change what the role allows.</span>
                  </label>
                  <NumberField
                    label="Longest passport (minutes)"
                    value={form.validityMinutes}
                    onChange={(validityMinutes) => set({ validityMinutes })}
                    min={1}
                    max={1440}
                    placeholder={guardrail ? "Not limited" : "30"}
                    hint="Up to 1440, which is one day."
                  />
                  <NumberField
                    label="Sub-passport levels"
                    value={form.subLevels}
                    onChange={(subLevels) => set({ subLevels })}
                    min={0}
                    placeholder={guardrail ? "Not limited" : "0"}
                    hint="How deep sub-passports may go. 0 means none."
                  />
                  <NumberField
                    label="Border control strictness"
                    value={form.strictness}
                    onChange={(strictness) => set({ strictness })}
                    min={0}
                    max={100}
                    placeholder={guardrail ? "Not changed" : "55"}
                    hint="0 to 100. Lower is stricter."
                  />
                </div>

                {childOptions.length > 0 && (
                  <div role="group" aria-label="Roles its sub-agents may get">
                    <span className={labelClass}>Roles its sub-agents may get</span>
                    <div className="flex flex-wrap gap-2">
                      {childOptions.map((r) => (
                        <Chip
                          key={r.role_id}
                          checked={form.childRoles.includes(r.role_id)}
                          onChange={(on) => set({ childRoles: flip(form.childRoles, r.role_id, on) })}
                        >
                          {cleanName(r)}
                        </Chip>
                      ))}
                    </div>
                    <span className={hintClass}>
                      {guardrail
                        ? "Tick some to allow only those. With none ticked, this is not limited."
                        : "Only matters when sub-passport levels is above 0."}
                    </span>
                  </div>
                )}

                {guardrail
                  ? authority("What it takes away", AGENT_AUTHORITY, form.takesAway, (takesAway) => set({ takesAway }))
                  : authority(
                      "What it may do in Agent Passport",
                      AGENT_AUTHORITY.filter((c) => c !== "passport:delegate"),
                      form.can,
                      (can) => set({ can }),
                      "Issuing sub-passports follows the levels above."
                    )}

                {role && (
                  <label className="flex cursor-pointer items-start gap-2.5 text-[13px] text-ink">
                    <input
                      type="checkbox"
                      checked={form.cancelIssued}
                      onChange={(e) => set({ cancelIssued: e.target.checked })}
                      className="mt-0.5 h-4 w-4 shrink-0 accent-ink"
                    />
                    <span>
                      Also cancel passports already issued under this role
                      <span className="block text-[12px] text-muted">Agents holding one will need a new passport.</span>
                    </span>
                  </label>
                )}
              </div>
            )}
          </div>
        </>
      )}

      <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line pt-4">
        <p role="alert" className="mr-auto text-[13px] text-block">
          {error}
        </p>
        <button
          type="button"
          onClick={onClose}
          className="inline-flex h-10 items-center justify-center rounded-[10px] px-3.5 text-[13px] font-medium text-muted transition-colors hover:bg-surface-2 hover:text-ink"
        >
          Cancel
        </button>
        <button
          type="submit"
          disabled={busy}
          className="inline-flex h-10 items-center justify-center rounded-[10px] bg-ink px-4 text-[13px] font-medium text-on-ink transition-colors hover:bg-ink-2 disabled:opacity-40"
        >
          {busy ? "Saving…" : role ? "Save changes" : "Create role"}
        </button>
      </div>
    </form>
  );
}

function ServiceCard({
  name,
  all,
  children,
}: {
  name: string;
  /** The "All" box in the header: ticked when every action is, half-ticked when some are. */
  all?: { checked: boolean; some: boolean; onChange: (on: boolean) => void };
  children: ReactNode;
}) {
  return (
    <div role="group" aria-label={name} className="overflow-hidden rounded-[12px] border border-line bg-canvas">
      <div className="flex items-center justify-between gap-3 border-b border-line bg-surface px-3.5 py-2">
        <span className="text-[11.5px] font-semibold uppercase tracking-[0.08em] text-muted">{name}</span>
        {all && (
          <label className="flex cursor-pointer items-center gap-1.5 text-[12px] font-medium text-muted">
            All
            <input
              type="checkbox"
              aria-label={`All of ${name}`}
              checked={all.checked}
              ref={(el) => {
                if (el) el.indeterminate = all.some && !all.checked;
              }}
              onChange={(e) => all.onChange(e.target.checked)}
              className="h-3.5 w-3.5 accent-ink"
            />
          </label>
        )}
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2">{children}</div>
    </div>
  );
}

function Check({
  checked,
  onChange,
  title,
  detail,
  disabled = false,
  mono = false,
}: {
  checked: boolean;
  onChange: (on: boolean) => void;
  title: string;
  detail?: string;
  disabled?: boolean;
  mono?: boolean;
}) {
  return (
    <label
      className={`flex min-w-0 items-start gap-2.5 px-3.5 py-2 ${disabled ? "opacity-60" : "cursor-pointer hover:bg-surface"}`}
    >
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
        className="mt-0.5 h-4 w-4 shrink-0 accent-ink"
      />
      <span className="min-w-0">
        <span className={`block truncate text-ink ${mono ? "font-mono text-[12px]" : "text-[13px] font-medium"}`}>
          {title}
        </span>
        {detail && (
          <span className="block truncate text-[12px] text-muted" title={detail}>
            {detail}
          </span>
        )}
      </span>
    </label>
  );
}

function Chip({ checked, onChange, children }: { checked: boolean; onChange: (on: boolean) => void; children: ReactNode }) {
  return (
    <label
      className={`inline-flex cursor-pointer items-center gap-2 rounded-[9px] border bg-canvas px-2.5 py-1.5 text-[13px] text-ink ${
        checked ? "border-line-strong" : "border-line"
      }`}
    >
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="h-3.5 w-3.5 accent-ink"
      />
      {children}
    </label>
  );
}

function NumberField({
  label,
  value,
  onChange,
  min,
  max,
  placeholder,
  hint,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  min: number;
  max?: number;
  placeholder: string;
  hint: string;
}) {
  return (
    <label className="block">
      <span className={labelClass}>{label}</span>
      <input
        type="number"
        min={min}
        max={max}
        step="1"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className={`${inputClass} tabular-nums`}
      />
      <span className={hintClass}>{hint}</span>
    </label>
  );
}
