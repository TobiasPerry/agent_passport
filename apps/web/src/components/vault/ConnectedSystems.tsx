"use client";

// OWNED BY: DEV 3 (see DEV3_MISSION_CONTROL.md)
// Vault → Connected systems: register any remote MCP server (Streamable HTTP)
// behind the Vault proxy, review its tools, and allow or block each one.
// Backend: GET/POST /api/vault/upstreams, POST/DELETE /api/vault/upstreams/[id].
// The credential is write-only: it is sent once, stored server-side, and the
// UI never renders it (not even the masked form).

import { useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  KeyRound,
  Loader2,
  Pencil,
  Plug,
  Plus,
  RefreshCw,
  Trash2,
  X,
} from "lucide-react";
import type { UpstreamMcpServerSummary } from "@agent-passport/contracts";
import { cleanToolDescription, slugifyUpstreamId, toolLabel } from "@/lib/upstreamGrants";

type ToolPolicy = "allow" | "ask" | "block";

interface ToolRow {
  name: string;
  description: string | null; // null when the tool is blocked (backend hides blocked tools)
  policy: ToolPolicy;
}

interface ConnectedSystemsProps {
  upstreams: UpstreamMcpServerSummary[];
  onUpstreamsChange: (upstreams: UpstreamMcpServerSummary[]) => void;
}

interface UpstreamsResponse {
  upstream?: UpstreamMcpServerSummary;
  upstreams?: UpstreamMcpServerSummary[];
  discovery_error?: string;
  error?: string;
}

async function callUpstreamsApi(path: string, init?: RequestInit): Promise<UpstreamsResponse> {
  const res = await fetch(path, {
    ...init,
    headers: init?.body ? { "Content-Type": "application/json" } : undefined,
  });
  let data: UpstreamsResponse = {};
  try {
    data = (await res.json()) as UpstreamsResponse;
  } catch {
    /* non-JSON error body */
  }
  if (!res.ok) throw new Error(data.error || `Request failed (HTTP ${res.status})`);
  return data;
}

/** Agents send this as the Authorization header value. Bare keys become Bearer tokens. */
function toAuthHeaderValue(credential: string): string {
  const v = credential.trim();
  return /^(Bearer|Basic|Token)\s+/i.test(v) ? v : `Bearer ${v}`;
}

function toolRowsFor(upstream: UpstreamMcpServerSummary): ToolRow[] {
  const blocked = upstream.blocked_tools.filter((t) => t !== "*");
  const rows: ToolRow[] = upstream.discovered_tools.map((t) => ({
    name: t.name,
    description: cleanToolDescription(t.description),
    policy: "allow" as const,
  }));
  for (const name of blocked) {
    if (!rows.some((r) => r.name === name)) rows.push({ name, description: null, policy: "block" });
  }
  return rows.sort((a, b) => a.name.localeCompare(b.name));
}

function formatSynced(ts?: number): string {
  if (!ts) return "Never checked";
  const mins = Math.round((Date.now() - ts) / 60000);
  if (mins < 1) return "Checked just now";
  if (mins < 60) return `Checked ${mins} min ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `Checked ${hours} h ago`;
  return `Checked ${new Date(ts).toLocaleDateString()}`;
}

export function ConnectedSystems({ upstreams, onUpstreamsChange }: ConnectedSystemsProps) {
  const [dialog, setDialog] = useState<{ mode: "add" } | { mode: "edit"; id: string } | null>(null);
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [rowError, setRowError] = useState<{ id: string; text: string } | null>(null);

  const sorted = useMemo(
    () => [...upstreams].sort((a, b) => a.display_name.localeCompare(b.display_name)),
    [upstreams]
  );
  const editing = dialog?.mode === "edit" ? upstreams.find((u) => u.upstream_id === dialog.id) ?? null : null;

  const remove = async (id: string) => {
    setBusyId(id);
    setRowError(null);
    try {
      const data = await callUpstreamsApi(`/api/vault/upstreams/${encodeURIComponent(id)}`, { method: "DELETE" });
      if (data.upstreams) onUpstreamsChange(data.upstreams);
      setConfirmRemoveId(null);
    } catch (err) {
      setRowError({ id, text: err instanceof Error ? err.message : "Could not remove" });
    } finally {
      setBusyId(null);
    }
  };

  const refresh = async (id: string) => {
    setBusyId(id);
    setRowError(null);
    try {
      const data = await callUpstreamsApi(`/api/vault/upstreams/${encodeURIComponent(id)}`, { method: "POST" });
      if (data.upstreams) onUpstreamsChange(data.upstreams);
    } catch (err) {
      setRowError({ id, text: err instanceof Error ? err.message : "Could not reach the system" });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="rounded-[14px] border border-line bg-canvas">
      <div className="flex flex-wrap items-start justify-between gap-4 px-6 pb-4 pt-5">
        <div>
          <h2 className="text-[15.5px] font-semibold tracking-[-0.01em] text-ink">Connected systems</h2>
          <p className="mt-0.5 max-w-[520px] text-[13px] leading-[1.5] text-muted">
            Any service with an MCP server: your notes, calendar, home, work tools. Agents reach them only
            through a passport, and never see the key.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setDialog({ mode: "add" })}
          className="inline-flex h-9 items-center gap-1.5 rounded-[9px] bg-ink px-3.5 text-[13px] font-medium text-on-ink hover:bg-ink-2"
        >
          <Plus className="h-3.5 w-3.5" />
          Add system
        </button>
      </div>

      {sorted.length === 0 ? (
        <div className="mx-6 mb-6 flex items-center gap-3.5 rounded-[12px] border border-dashed border-line-strong bg-surface px-4 py-4">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[9px] border border-line bg-canvas">
            <Plug className="h-4 w-4 text-muted" />
          </span>
          <p className="text-[13px] leading-[1.5] text-muted">
            No systems yet. Paste the MCP server address and key of a service you use, and you choose which of
            its tools agents may call.
          </p>
        </div>
      ) : (
        <ul className="border-t border-line">
          {sorted.map((u) => {
            const blockedCount = u.blocked_tools.filter((t) => t !== "*").length;
            const allowedCount = u.discovered_tools.length;
            const busy = busyId === u.upstream_id;
            return (
              <li key={u.upstream_id} className="border-b border-line px-6 py-4 last:border-b-0">
                <div className="flex flex-wrap items-center gap-3.5">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] border border-line bg-surface font-semibold text-ink">
                    {u.display_name.charAt(0).toUpperCase()}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="truncate text-[14.5px] font-semibold text-ink">{u.display_name}</span>
                      {!u.enabled && (
                        <span className="rounded-full bg-surface px-2 py-0.5 text-[11px] font-medium text-muted">Paused</span>
                      )}
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[12.5px] text-muted">
                      <span className="font-mono text-[12px]">{u.domain}</span>
                      <span className="text-faint">·</span>
                      <span>
                        {allowedCount} allowed{blockedCount > 0 ? ` · ${blockedCount} blocked` : ""}
                      </span>
                      <span className="text-faint">·</span>
                      <span className="inline-flex items-center gap-1">
                        <KeyRound className="h-3 w-3" />
                        {u.has_auth_header ? "Key in vault" : "No key"}
                      </span>
                      <span className="text-faint">·</span>
                      <span>{formatSynced(u.last_synced_at)}</span>
                    </div>
                  </div>

                  {confirmRemoveId === u.upstream_id ? (
                    <div className="flex items-center gap-2">
                      <span className="text-[12.5px] text-muted">Remove and forget its key?</span>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => remove(u.upstream_id)}
                        className="inline-flex h-8 items-center gap-1.5 rounded-[8px] border border-block-line bg-block-soft px-2.5 text-[12.5px] font-medium text-block disabled:opacity-60"
                      >
                        {busy && <Loader2 className="h-3 w-3 animate-spin" />}
                        Remove
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmRemoveId(null)}
                        className="h-8 rounded-[8px] px-2 text-[12.5px] text-muted hover:text-ink"
                      >
                        Keep
                      </button>
                    </div>
                  ) : (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => refresh(u.upstream_id)}
                        aria-label={`Check ${u.display_name} for new tools`}
                        title="Check for new tools"
                        className="flex h-8 w-8 items-center justify-center rounded-[8px] border border-line text-muted hover:bg-surface hover:text-ink disabled:opacity-60"
                      >
                        <RefreshCw className={`h-3.5 w-3.5 ${busy ? "animate-spin" : ""}`} />
                      </button>
                      <button
                        type="button"
                        onClick={() => setDialog({ mode: "edit", id: u.upstream_id })}
                        className="inline-flex h-8 items-center gap-1.5 rounded-[8px] border border-line px-2.5 text-[12.5px] font-medium text-ink hover:bg-surface"
                      >
                        <Pencil className="h-3 w-3 text-muted" />
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmRemoveId(u.upstream_id)}
                        aria-label={`Remove ${u.display_name}`}
                        className="flex h-8 w-8 items-center justify-center rounded-[8px] border border-line text-muted hover:border-block-line hover:bg-block-soft hover:text-block"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  )}
                </div>
                {rowError?.id === u.upstream_id && (
                  <p className="mt-2 flex items-center gap-1.5 text-[12.5px] text-block">
                    <AlertCircle className="h-3.5 w-3.5" />
                    {rowError.text}
                  </p>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {dialog && (
        <SystemDialog
          key={dialog.mode === "edit" ? dialog.id : "add"}
          existing={editing}
          takenIds={upstreams.map((u) => u.upstream_id)}
          onUpstreamsChange={onUpstreamsChange}
          onClose={() => setDialog(null)}
        />
      )}
    </div>
  );
}

function SystemDialog({
  existing,
  takenIds,
  onUpstreamsChange,
  onClose,
}: {
  existing: UpstreamMcpServerSummary | null;
  takenIds: string[];
  onUpstreamsChange: (upstreams: UpstreamMcpServerSummary[]) => void;
  onClose: () => void;
}) {
  const isEdit = existing !== null;
  const [step, setStep] = useState<"details" | "tools">(isEdit ? "tools" : "details");
  const [name, setName] = useState(existing?.display_name ?? "");
  const [url, setUrl] = useState(existing?.url ?? "");
  const [credential, setCredential] = useState("");
  const [registered, setRegistered] = useState<UpstreamMcpServerSummary | null>(existing);
  const [tools, setTools] = useState<ToolRow[]>(() => (existing ? toolRowsFor(existing) : []));
  const [discoveryError, setDiscoveryError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [working, setWorking] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const upstreamId = useMemo(() => {
    if (registered) return registered.upstream_id;
    const base = slugifyUpstreamId(name);
    if (!takenIds.includes(base)) return base;
    let n = 2;
    while (takenIds.includes(`${base}-${n}`)) n += 1;
    return `${base}-${n}`;
  }, [registered, name, takenIds]);

  const blockedNames = tools.filter((t) => t.policy === "block").map((t) => t.name);

  // Step 1: register (or update address/key) and list the server's tools.
  const submitDetails = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setWorking(true);
    try {
      const body: Record<string, unknown> = {
        upstream_id: upstreamId,
        display_name: name.trim(),
        url: url.trim(),
        allowed_tools: ["*"],
        // Keep existing blocks while the address or key changes.
        blocked_tools: registered ? blockedNames : [],
      };
      if (credential.trim()) body.auth_header = toAuthHeaderValue(credential);
      const data = await callUpstreamsApi("/api/vault/upstreams", {
        method: "POST",
        body: JSON.stringify(body),
      });
      setCredential(""); // never keep the secret around in the browser
      if (data.upstreams) onUpstreamsChange(data.upstreams);
      if (data.upstream) {
        setRegistered(data.upstream);
        setTools(toolRowsFor(data.upstream));
      }
      setDiscoveryError(data.discovery_error ?? null);
      setStep("tools");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not connect");
    } finally {
      setWorking(false);
    }
  };

  const retryDiscovery = async () => {
    if (!registered) return;
    setWorking(true);
    try {
      const data = await callUpstreamsApi(`/api/vault/upstreams/${encodeURIComponent(registered.upstream_id)}`, {
        method: "POST",
      });
      if (data.upstreams) onUpstreamsChange(data.upstreams);
      if (data.upstream) {
        setRegistered(data.upstream);
        setTools(toolRowsFor(data.upstream));
      }
      setDiscoveryError(null);
    } catch (err) {
      setDiscoveryError(err instanceof Error ? err.message : "Could not reach the system");
    } finally {
      setWorking(false);
    }
  };

  // Step 2: save allow/block choices. No auth_header → the stored key is kept.
  const saveTools = async () => {
    if (!registered) return;
    setError(null);
    setWorking(true);
    try {
      const data = await callUpstreamsApi("/api/vault/upstreams", {
        method: "POST",
        body: JSON.stringify({
          upstream_id: registered.upstream_id,
          display_name: name.trim() || registered.display_name,
          url: registered.url,
          allowed_tools: ["*"],
          blocked_tools: blockedNames,
          enabled: registered.enabled,
        }),
      });
      if (data.upstreams) onUpstreamsChange(data.upstreams);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save");
    } finally {
      setWorking(false);
    }
  };

  // Leaving a brand-new system before reviewing its tools discards it, so
  // nothing stays connected with tools nobody looked at.
  const cancel = async () => {
    if (!isEdit && registered) {
      try {
        const data = await callUpstreamsApi(
          `/api/vault/upstreams/${encodeURIComponent(registered.upstream_id)}`,
          { method: "DELETE" }
        );
        if (data.upstreams) onUpstreamsChange(data.upstreams);
      } catch {
        /* polling will reconcile */
      }
    }
    onClose();
  };

  const setPolicy = (toolName: string, policy: ToolPolicy) =>
    setTools((rows) => rows.map((r) => (r.name === toolName ? { ...r, policy } : r)));

  const inputClass =
    "mt-1.5 h-10 w-full rounded-[10px] border border-line bg-canvas px-3 text-[13.5px] text-ink placeholder:text-faint transition-colors focus:border-ink focus:outline-none";

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink/30 p-4" onClick={cancel}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="system-dialog-title"
        className="flex max-h-[88vh] w-full max-w-xl flex-col overflow-hidden rounded-[18px] border border-line bg-canvas text-ink"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4 px-6 pb-4 pt-5">
          <div>
            <h2 id="system-dialog-title" className="text-[18px] font-semibold tracking-[-0.02em]">
              {isEdit ? `Edit ${existing.display_name}` : step === "details" ? "Add a system" : `Tools in ${name}`}
            </h2>
            <p className="mt-1 text-[13px] text-muted">
              {step === "details"
                ? "Paste the MCP server address and the key it needs. The key goes straight into your vault."
                : "Choose what agents may do here. A passport still has to grant this system before any agent can use it."}
            </p>
          </div>
          <button type="button" onClick={cancel} aria-label="Close" className="text-muted hover:text-ink">
            <X className="h-4.5 w-4.5" />
          </button>
        </div>

        {isEdit && (
          <div className="mx-6 mb-3 flex gap-1 rounded-[10px] bg-surface p-1">
            {(["tools", "details"] as const).map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setStep(s)}
                className={`flex-1 rounded-[7px] py-1.5 text-[12.5px] font-semibold ${
                  step === s ? "bg-canvas text-ink shadow-[0_0_0_1px_var(--color-line)]" : "text-muted"
                }`}
              >
                {s === "tools" ? "Tools" : "Address & key"}
              </button>
            ))}
          </div>
        )}

        {step === "details" ? (
          <form onSubmit={submitDetails} className="flex flex-col gap-4 overflow-y-auto px-6 pb-6">
            <label className="block text-[12.5px] font-medium">
              Name
              <input
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Notion, Home Assistant, Linear"
                className={inputClass}
                autoFocus={!isEdit}
              />
            </label>
            <label className="block text-[12.5px] font-medium">
              MCP server address
              <input
                required
                type="url"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="https://mcp.example.com/mcp"
                className={`${inputClass} font-mono text-[12.5px]`}
              />
            </label>
            <label className="block text-[12.5px] font-medium">
              Key or token <span className="font-normal text-faint">· optional</span>
              <input
                type="password"
                autoComplete="off"
                value={credential}
                onChange={(e) => setCredential(e.target.value)}
                placeholder={
                  isEdit && existing.has_auth_header
                    ? "Saved in vault. Paste a new one to replace it"
                    : "Paste the API key or access token"
                }
                className={`${inputClass} font-mono text-[12.5px]`}
              />
              <span className="mt-1.5 block font-normal leading-[1.5] text-muted">
                Sent as <span className="font-mono text-[12px]">Authorization: Bearer …</span> (paste a full
                &ldquo;Basic …&rdquo; value to override). You won&apos;t see it again here.
              </span>
            </label>
            {!isEdit && name.trim() && (
              <p className="text-[12px] text-faint">
                Agents will see its tools as <span className="font-mono">{upstreamId}__tool_name</span>
              </p>
            )}
            {error && (
              <p className="flex items-start gap-1.5 rounded-[10px] bg-block-soft px-3 py-2.5 text-[12.5px] text-block">
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                {error}
              </p>
            )}
            <div className="flex items-center justify-end gap-2 border-t border-line pt-4">
              <button type="button" onClick={cancel} className="h-10 rounded-[10px] px-3.5 text-[13px] text-muted hover:text-ink">
                Cancel
              </button>
              <button
                type="submit"
                disabled={working || !name.trim() || !url.trim()}
                className="inline-flex h-10 items-center gap-2 rounded-[10px] bg-ink px-4 text-[13px] font-medium text-on-ink hover:bg-ink-2 disabled:opacity-50"
              >
                {working && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                {isEdit ? "Save and re-check tools" : "Connect and find tools"}
              </button>
            </div>
          </form>
        ) : (
          <div className="flex min-h-0 flex-1 flex-col">
            <div className="min-h-0 flex-1 overflow-y-auto px-6">
              {discoveryError && (
                <div className="mb-3 rounded-[10px] bg-ask-soft px-3.5 py-3 text-[12.5px] leading-[1.5] text-ask-ink">
                  <div className="font-semibold">Couldn&apos;t list this system&apos;s tools</div>
                  <div className="mt-0.5 break-words">{discoveryError}</div>
                  <div className="mt-2 flex gap-2">
                    <button
                      type="button"
                      disabled={working}
                      onClick={retryDiscovery}
                      className="rounded-[7px] border border-ask/40 bg-canvas px-2.5 py-1 font-semibold disabled:opacity-60"
                    >
                      Try again
                    </button>
                    <button
                      type="button"
                      onClick={() => setStep("details")}
                      className="rounded-[7px] px-2.5 py-1 font-semibold underline underline-offset-2"
                    >
                      Fix address or key
                    </button>
                  </div>
                </div>
              )}

              {tools.length === 0 && !discoveryError && (
                <p className="rounded-[10px] bg-surface px-3.5 py-3 text-[13px] text-muted">
                  This system didn&apos;t list any tools.
                </p>
              )}

              {tools.length > 0 && (
                <>
                  <div className="flex items-center justify-between pb-2 text-[12px] text-muted">
                    <span>
                      {tools.length} tool{tools.length === 1 ? "" : "s"} · {blockedNames.length} blocked
                    </span>
                    <span className="flex gap-3">
                      <button
                        type="button"
                        onClick={() => setTools((r) => r.map((t) => ({ ...t, policy: "allow" })))}
                        className="font-medium hover:text-ink"
                      >
                        Allow all
                      </button>
                      <button
                        type="button"
                        onClick={() => setTools((r) => r.map((t) => ({ ...t, policy: "block" })))}
                        className="font-medium hover:text-ink"
                      >
                        Block all
                      </button>
                    </span>
                  </div>
                  <ul className="divide-y divide-line border-y border-line">
                    {tools.map((t) => (
                      <li key={t.name} className="flex items-center gap-3 py-3">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-baseline gap-2">
                            <span className="text-[13.5px] font-medium">{toolLabel(t.name)}</span>
                            <span className="truncate font-mono text-[11px] text-faint">{t.name}</span>
                          </div>
                          <p className="mt-0.5 line-clamp-2 text-[12.5px] leading-[1.45] text-muted">
                            {t.description ?? "Blocked. Agents can't see or call it."}
                          </p>
                        </div>
                        <PolicySwitch value={t.policy} onChange={(p) => setPolicy(t.name, p)} label={t.name} />
                      </li>
                    ))}
                  </ul>
                  <p className="py-3 text-[12px] leading-[1.5] text-faint">
                    &ldquo;Ask me&rdquo; for single tools isn&apos;t available yet: calls to connected systems are allowed
                    or blocked here, and your passport limits still apply.
                  </p>
                </>
              )}
            </div>

            {error && (
              <p className="mx-6 mb-2 flex items-start gap-1.5 rounded-[10px] bg-block-soft px-3 py-2.5 text-[12.5px] text-block">
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                {error}
              </p>
            )}
            <div className="flex items-center justify-end gap-2 border-t border-line px-6 py-4">
              <button type="button" onClick={cancel} className="h-10 rounded-[10px] px-3.5 text-[13px] text-muted hover:text-ink">
                {isEdit ? "Cancel" : "Discard"}
              </button>
              <button
                type="button"
                onClick={saveTools}
                disabled={working || !registered}
                className="inline-flex h-10 items-center gap-2 rounded-[10px] bg-ink px-4 text-[13px] font-medium text-on-ink hover:bg-ink-2 disabled:opacity-50"
              >
                {working && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                {isEdit ? "Save" : "Add to vault"}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

const POLICY_OPTIONS: { id: ToolPolicy; label: string }[] = [
  { id: "allow", label: "Allow" },
  { id: "ask", label: "Ask me" },
  { id: "block", label: "Block" },
];

function PolicySwitch({
  value,
  onChange,
  label,
}: {
  value: ToolPolicy;
  onChange: (p: ToolPolicy) => void;
  label: string;
}) {
  return (
    <div role="radiogroup" aria-label={`Policy for ${label}`} className="flex shrink-0 rounded-[9px] bg-surface p-0.5">
      {POLICY_OPTIONS.map((o) => {
        const on = value === o.id;
        const unavailable = o.id === "ask";
        return (
          <button
            key={o.id}
            type="button"
            role="radio"
            aria-checked={on}
            disabled={unavailable}
            title={unavailable ? "Not available for connected systems yet" : undefined}
            onClick={() => onChange(o.id)}
            className={`rounded-[7px] px-2.5 py-1 text-[12px] font-semibold transition-colors disabled:cursor-not-allowed disabled:text-faint/70 ${
              on
                ? o.id === "block"
                  ? "bg-canvas text-block shadow-[0_0_0_1px_var(--color-block-line)]"
                  : "bg-canvas text-ink shadow-[0_0_0_1px_var(--color-line)]"
                : "text-muted hover:text-ink"
            }`}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}
