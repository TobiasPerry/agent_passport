"use client";

// OWNED BY: DEV 3 (see DEV3_MISSION_CONTROL.md)
// Roles tab of the Agents page: see every role, switch it on or off, create, edit, delete.
// Talks to /api/roles and /api/roles/[id].

import { useState } from "react";
import { Plus } from "lucide-react";
import type {
  AgentProfile,
  AgentRole,
  CatalogActionSummary,
  SystemStateSnapshot,
  UpdateCustomRoleInput,
  UpstreamMcpServerSummary,
} from "@agent-passport/contracts";
import { RoleEditor } from "./RoleEditor";
import {
  type SaveRequest,
  cleanName,
  holdersOf,
  isForPeople,
  isLastManager,
  kindOf,
  roleUrl,
  summarize,
} from "./roleForm";

export interface RolesViewProps {
  roles: AgentRole[];
  agents: AgentProfile[];
  catalog: CatalogActionSummary[];
  upstreams: UpstreamMcpServerSummary[];
  /** Called with the fresh state after every change that worked. */
  onStateChange: (state: SystemStateSnapshot) => void;
  onNotify: (kind: "error" | "info", text: string) => void;
}

const NEW = Symbol("new role");

export function RolesView({ roles, agents, catalog, upstreams, onStateChange, onNotify }: RolesViewProps) {
  const [editing, setEditing] = useState<string | typeof NEW | null>(null); // a role id, or NEW
  const [deleting, setDeleting] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  /** Sends the requests in order. Says what went wrong, in the server's own words, and stops. */
  const send = async (requests: SaveRequest[]): Promise<boolean> => {
    try {
      for (const { url, method, body } of requests) {
        const res = await fetch(url, {
          method,
          headers: body ? { "Content-Type": "application/json" } : undefined,
          body: body ? JSON.stringify(body) : undefined,
        });
        const data = (await res.json().catch(() => ({}))) as { error?: unknown; state?: SystemStateSnapshot };
        if (!res.ok) {
          onNotify("error", typeof data.error === "string" ? data.error : `That didn't save (HTTP ${res.status}).`);
          return false;
        }
        if (data.state) onStateChange(data.state);
      }
      return true;
    } catch {
      onNotify("error", "Couldn't reach the server. Try again.");
      return false;
    }
  };

  const toggle = async (role: AgentRole) => {
    const on = role.active === false; // the state it is going to
    const body: UpdateCustomRoleInput = on ? { active: true } : { active: false, invalidate_existing_passports: true };
    setBusy(role.role_id);
    if (await send([{ url: roleUrl(role.role_id), method: "PATCH", body }])) {
      const name = cleanName(role);
      onNotify(
        "info",
        on
          ? `${name} is on.`
          : isForPeople(role)
            ? `${name} is off. People who hold it lost what it allowed.`
            : `${name} is off. Passports issued under it stopped working.`
      );
    }
    setBusy(null);
  };

  const remove = async (role: AgentRole) => {
    setBusy(role.role_id);
    if (await send([{ url: roleUrl(role.role_id), method: "DELETE" }])) {
      onNotify("info", `Deleted ${cleanName(role)}.`);
      setDeleting(null);
      setEditing((current) => (current === role.role_id ? null : current));
    }
    setBusy(null);
  };

  const save = async (requests: SaveRequest[], done: string) => {
    const ok = await send(requests);
    if (ok) {
      onNotify("info", done);
      setEditing(null);
    }
    return ok;
  };

  const forAgents = roles.filter((r) => !isForPeople(r));
  const groups = [
    {
      title: "Roles",
      hint: "Each one gives an agent visas and an allowance.",
      roles: forAgents.filter((r) => kindOf(r) === "grant"),
    },
    {
      title: "Guardrails",
      hint: "They only narrow what an agent's roles give. They never add anything.",
      roles: forAgents.filter((r) => kindOf(r) === "restrict"),
    },
    {
      title: "For people",
      hint: "What the people who sign in here can do.",
      roles: roles.filter(isForPeople),
    },
  ].filter((g) => g.roles.length > 0);

  const editorProps = { roles, catalog, upstreams, onSave: save, onClose: () => setEditing(null) };

  return (
    <section className="flex w-full flex-col gap-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <p className="max-w-[600px] text-[14.5px] leading-[1.5] text-muted">
          A role says what an agent may use and spend. Switch one off and every agent that holds it loses it
          at once.
        </p>
        <button
          type="button"
          onClick={() => setEditing(NEW)}
          disabled={editing === NEW}
          className="inline-flex items-center gap-1.5 rounded-[10px] bg-ink px-3.5 py-2 text-[13px] font-medium text-on-ink transition-colors hover:bg-ink-2 disabled:opacity-40"
        >
          <Plus className="h-3.5 w-3.5" aria-hidden />
          <span>New role</span>
        </button>
      </div>

      {editing === NEW && <RoleEditor role={null} {...editorProps} className="rounded-[16px] border border-line p-5" />}

      {roles.length === 0 && editing !== NEW && (
        <p className="rounded-[14px] bg-surface px-5 py-4 text-[14px] text-muted">
          No roles yet. Create one to say what your agents may use.
        </p>
      )}

      {groups.map((group) => (
        <div key={group.title}>
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-[18px] font-semibold tracking-[-0.02em] text-ink">{group.title}</h2>
            <span className="text-[13px] tabular-nums text-muted">
              {group.roles.length} · {group.roles.filter((r) => r.active !== false).length} on
            </span>
          </div>
          <p className="mt-0.5 text-[13px] text-muted">{group.hint}</p>

          <ul className="mt-3 divide-y divide-line overflow-hidden rounded-[14px] border border-line bg-canvas">
            {group.roles.map((role) => {
              const id = role.role_id;
              const name = cleanName(role);
              const on = role.active !== false;
              const people = isForPeople(role);
              const holders = holdersOf(role, agents);
              const locked = isLastManager(role, roles);
              const open = editing === id;

              return (
                <li key={id}>
                  <div className="flex flex-wrap items-start gap-x-6 gap-y-3 px-5 py-4">
                    <div className="min-w-0 flex-1 basis-[340px]">
                      <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
                        <span className={`text-[15px] font-semibold tracking-[-0.01em] ${on ? "text-ink" : "text-muted"}`}>
                          {name}
                        </span>
                        <span className="font-mono text-[11.5px] text-faint">{id}</span>
                        {!on && <span className="rounded-full bg-surface px-2 py-0.5 text-[11.5px] text-muted">Off</span>}
                      </div>
                      <p className="mt-0.5 truncate text-[13px] text-muted" title={role.description}>
                        {role.description}
                      </p>
                      <p className={`mt-2 text-[13.5px] leading-[1.5] ${on ? "text-ink" : "text-muted"}`}>
                        {summarize(role, upstreams).map(([label, text], i) => (
                          <span key={label}>
                            {i > 0 && <span className="text-faint"> · </span>}
                            <span className="text-muted">{label}:</span> {text}
                          </span>
                        ))}
                      </p>
                      {(!people || locked) && (
                        <p className="mt-1 text-[12.5px] text-muted" title={holders.join(", ") || undefined}>
                          {locked
                            ? "The only role that can change roles, so it stays on."
                            : holders.length === 0
                              ? "No agent holds it yet."
                              : `Held by ${holders.length} agent${holders.length === 1 ? "" : "s"}: ${holders.slice(0, 4).join(", ")}${
                                  holders.length > 4 ? ` and ${holders.length - 4} more` : ""
                                }`}
                        </p>
                      )}
                    </div>

                    <div className="flex shrink-0 items-center gap-2">
                      <button
                        type="button"
                        role="switch"
                        aria-checked={on}
                        aria-label={`${name} is on`}
                        disabled={busy !== null || locked}
                        onClick={() => void toggle(role)}
                        className={`relative mr-1.5 inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors disabled:opacity-50 ${
                          on ? "bg-ink" : "bg-line-strong"
                        }`}
                      >
                        <span
                          className={`inline-block h-4.5 w-4.5 rounded-full bg-canvas shadow-[0_1px_2px_rgba(0,0,0,0.15)] transition-transform ${
                            on ? "translate-x-[22px]" : "translate-x-[3px]"
                          }`}
                        />
                      </button>
                      <button
                        type="button"
                        aria-expanded={open}
                        onClick={() => setEditing(open ? null : id)}
                        className="inline-flex h-9 min-w-[64px] items-center justify-center rounded-[10px] border border-line bg-canvas px-3.5 text-[13px] font-medium text-ink transition-colors hover:bg-surface"
                      >
                        {open ? "Close" : "Edit"}
                      </button>
                      {!locked && (
                        <button
                          type="button"
                          aria-expanded={deleting === id}
                          onClick={() => setDeleting(deleting === id ? null : id)}
                          className="inline-flex h-9 items-center justify-center rounded-[10px] px-3 text-[13px] font-medium text-muted transition-colors hover:bg-block-soft hover:text-block"
                        >
                          Delete
                        </button>
                      )}
                    </div>
                  </div>

                  {deleting === id && (
                    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-block-line bg-block-soft px-5 py-3.5">
                      <p className="text-[13.5px] text-ink">
                        <span className="font-semibold">Delete {name}?</span>{" "}
                        {people
                          ? "People who hold it lose what it allows."
                          : holders.length === 0
                            ? "No agent holds it."
                            : `${holders.length} agent${holders.length === 1 ? " loses" : "s lose"} it: ${holders.join(", ")}.${
                                kindOf(role) === "grant" ? ` Limits you set for ${holders.length === 1 ? "it" : "them"} reset.` : ""
                              }`}{" "}
                        This can&apos;t be undone.
                      </p>
                      <div className="flex shrink-0 items-center gap-2">
                        <button
                          type="button"
                          autoFocus
                          onClick={() => setDeleting(null)}
                          className="inline-flex h-9 items-center justify-center rounded-[10px] border border-line bg-canvas px-3.5 text-[13px] font-medium text-ink transition-colors hover:bg-surface"
                        >
                          Keep it
                        </button>
                        <button
                          type="button"
                          disabled={busy !== null}
                          onClick={() => void remove(role)}
                          className="inline-flex h-9 items-center justify-center rounded-[10px] border border-block-line bg-canvas px-3.5 text-[13px] font-semibold text-block transition-colors hover:border-block disabled:opacity-60"
                        >
                          {busy === id ? "Deleting…" : "Delete role"}
                        </button>
                      </div>
                    </div>
                  )}

                  {open && (
                    <RoleEditor key={id} role={role} {...editorProps} className="border-t border-line bg-surface px-5 py-5" />
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </section>
  );
}
