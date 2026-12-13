"use client";

// OWNED BY: DEV 3 (see DEV3_MISSION_CONTROL.md)
// Vault → Connected systems: register any remote MCP server (Streamable HTTP)
// behind the Vault proxy, switch it on or off, review its tools, and choose
// which of them agents may call.
// Backend: GET/POST /api/vault/upstreams, POST/DELETE /api/vault/upstreams/[id].
// The credential is write-only: it is sent once, stored server-side, and the
// UI never renders it (not even the masked form).
//
// Every change to an existing system is a full re-registration (same
// upstream_id). What the backend does with fields left out of that request:
//   auth_header       kept (so settings can change without re-typing the key)
//   secret_env        kept
//   auth_header_name  RESET to "Authorization", and the summary never reports it
//   allowed_tools / blocked_tools / enabled   replaced (defaults: ["*"], [], true)
// So every request here sends the tool lists and `enabled` explicitly, and the
// header name is remembered in this browser (see HEADER_MEMORY_KEY).

import { useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  ChevronRight,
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

/** "except": every tool is allowed unless blocked. "only": nothing is allowed unless picked. */
type ToolMode = "except" | "only";

interface ToolRow {
  name: string;
  description: string | null; // null when the backend did not list it (it hides tools agents can't use)
  policy: ToolPolicy;
}

interface ConnectedSystemsProps {
  upstreams: UpstreamMcpServerSummary[];
  onUpstreamsChange: (upstreams: UpstreamMcpServerSummary[]) => void;
  /** Rows (`<li>`) listed before the ones added here: the presets that already hold a key. */
  leading?: React.ReactNode;
  /** Shown under the list: the presets still on offer. */
  footer?: React.ReactNode;
}

interface UpstreamsResponse {
  upstream?: UpstreamMcpServerSummary;
  upstreams?: UpstreamMcpServerSummary[];
  discovery_error?: string;
  /** OAuth: where to send the person to sign in. */
  authorize_url?: string;
  error?: string;
}

/** What is being added, and how the vault gets in. */
type How = "key" | "oauth" | "api";

const HOW_OPTIONS: { id: How; label: string; detail: string }[] = [
  {
    id: "api",
    label: "API key",
    detail:
      "The key of any service with an HTTP API. Agents get one tool that calls it, and the vault adds the key to each call a passport allows.",
  },
  {
    id: "key",
    label: "MCP server + key",
    detail: "An MCP server that takes an API key or access token.",
  },
  {
    id: "oauth",
    label: "MCP server + sign-in",
    detail:
      "An MCP server you sign in to (OAuth), like Linear or Notion. You approve it once in your browser and the vault keeps the tokens.",
  },
];

// A new entry starts as a plain API key: the commonest case, and it works for any service.
const howOf = (u: UpstreamMcpServerSummary | null): How =>
  !u || u.kind === "http" ? "api" : u.auth === "oauth" ? "oauth" : "key";

function accessLabel(u: UpstreamMcpServerSummary): string {
  if (u.auth === "oauth") return u.oauth_connected ? "Signed in" : "Not signed in";
  return u.has_auth_header ? "Key in vault" : "No key";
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

const DEFAULT_HEADER = "Authorization";

/** Agents send this as the Authorization header value. Bare keys become Bearer tokens. */
function toAuthHeaderValue(credential: string): string {
  const v = credential.trim();
  return /^(Bearer|Basic|Token)\s+/i.test(v) ? v : `Bearer ${v}`;
}

// The summary does not report a system's header name, and re-registering
// without it resets it to "Authorization". Remember a custom name here so the
// switch and the tool choices can send it again. Names only, never the key.
// Tied to the address so an entry can't follow a different system with the same id.
const HEADER_MEMORY_KEY = "agent-passport:connected-system-headers";
type HeaderMemory = Record<string, { url?: unknown; name?: unknown }>;

function readHeaderMemory(): HeaderMemory {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(HEADER_MEMORY_KEY) ?? "{}");
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as HeaderMemory) : {};
  } catch {
    return {};
  }
}

function rememberedHeaderName(id: string, url: string): string | null {
  const entry = readHeaderMemory()[id];
  return entry && entry.url === url && typeof entry.name === "string" ? entry.name : null;
}

/** Pass null (or the default name) to forget. */
function rememberHeaderName(id: string, url: string, name: string | null) {
  try {
    const all = readHeaderMemory();
    if (name && name.toLowerCase() !== DEFAULT_HEADER.toLowerCase()) all[id] = { url, name };
    else delete all[id];
    window.localStorage.setItem(HEADER_MEMORY_KEY, JSON.stringify(all));
  } catch {
    /* storage unavailable: the header name falls back to Authorization on the next save */
  }
}

/** Re-registration body that changes nothing. Leaving out auth_header keeps the stored key. */
function currentSettings(u: UpstreamMcpServerSummary): Record<string, unknown> {
  const headerName = rememberedHeaderName(u.upstream_id, u.url);
  return {
    upstream_id: u.upstream_id,
    display_name: u.display_name,
    url: u.url,
    allowed_tools: u.allowed_tools,
    blocked_tools: u.blocked_tools,
    enabled: u.enabled,
    ...(headerName ? { auth_header_name: headerName } : {}),
  };
}

/** The server variable a system reads its key from, when the server reports it as not set. */
function unsetServerVariable(u: UpstreamMcpServerSummary): string {
  return /^ENV:(.+) \(unset\)$/.exec(u.auth_header_masked)?.[1] ?? "";
}

function toolModeOf(u: UpstreamMcpServerSummary): ToolMode {
  return u.allowed_tools.includes("*") ? "except" : "only";
}

/** Every tool this system is known to have, with the policy the backend enforces for it. */
function toolRowsFor(upstream: UpstreamMcpServerSummary): ToolRow[] {
  const { allowed_tools: allowed, blocked_tools: blocked } = upstream;
  const policyOf = (name: string): ToolPolicy =>
    !blocked.includes("*") && !blocked.includes(name) && (allowed.includes("*") || allowed.includes(name))
      ? "allow"
      : "block";
  const rows = new Map<string, ToolRow>();
  for (const t of upstream.discovered_tools) {
    rows.set(t.name, { name: t.name, description: cleanToolDescription(t.description), policy: policyOf(t.name) });
  }
  for (const name of [...allowed, ...blocked]) {
    if (name !== "*" && !rows.has(name)) rows.set(name, { name, description: null, policy: policyOf(name) });
  }
  return [...rows.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** A fresh tool list from the server, keeping the choices made in the open dialog. */
function withDraftChoices(fresh: ToolRow[], draft: ToolRow[]): ToolRow[] {
  const draftByName = new Map(draft.map((r) => [r.name, r]));
  return fresh.map((r) => {
    const d = draftByName.get(r.name);
    return d ? { ...r, description: r.description ?? d.description, policy: d.policy } : r;
  });
}

function toolsSummary(u: UpstreamMcpServerSummary): string {
  const rows = toolRowsFor(u);
  const blocked = rows.filter((r) => r.policy === "block").length;
  const allowed = rows.length - blocked;
  if (toolModeOf(u) === "only") return `Only picked tools · ${allowed} allowed`;
  return `${blocked > 0 ? `All tools except ${blocked} blocked` : "All tools"} · ${allowed} allowed`;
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

export function ConnectedSystems({ upstreams, onUpstreamsChange, leading, footer }: ConnectedSystemsProps) {
  const [dialog, setDialog] = useState<{ mode: "add" } | { mode: "edit"; id: string } | null>(null);
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [rowError, setRowError] = useState<{ id: string; text: string } | null>(null);

  const sorted = useMemo(
    () => [...upstreams].sort((a, b) => a.display_name.localeCompare(b.display_name)),
    [upstreams]
  );
  const editing = dialog?.mode === "edit" ? upstreams.find((u) => u.upstream_id === dialog.id) ?? null : null;

  const remove = async (u: UpstreamMcpServerSummary) => {
    const id = u.upstream_id;
    setBusyId(id);
    setRowError(null);
    try {
      const data = await callUpstreamsApi(`/api/vault/upstreams/${encodeURIComponent(id)}`, { method: "DELETE" });
      rememberHeaderName(id, u.url, null);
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
      setRowError({ id, text: err instanceof Error ? err.message : "Could not reach it" });
    } finally {
      setBusyId(null);
    }
  };

  // OAuth systems: leave for the system's own sign-in page; it sends the person back to the vault.
  const signIn = async (id: string) => {
    setBusyId(id);
    setRowError(null);
    try {
      const data = await callUpstreamsApi(`/api/vault/upstreams/${encodeURIComponent(id)}/signin`, { method: "POST" });
      if (data.authorize_url) window.location.assign(data.authorize_url);
    } catch (err) {
      setRowError({ id, text: err instanceof Error ? err.message : "Could not start the sign-in" });
      setBusyId(null);
    }
  };

  // On/off is a re-registration with everything else unchanged. Turning a
  // system on also re-checks its tools; turning it off never contacts it.
  const setEnabled = async (u: UpstreamMcpServerSummary, enabled: boolean) => {
    const id = u.upstream_id;
    setBusyId(id);
    setRowError(null);
    try {
      const data = await callUpstreamsApi("/api/vault/upstreams", {
        method: "POST",
        body: JSON.stringify({ ...currentSettings(u), enabled }),
      });
      if (data.upstreams) onUpstreamsChange(data.upstreams);
      if (data.discovery_error) {
        setRowError({ id, text: `It's on, but its tools couldn't be checked: ${data.discovery_error}` });
      }
    } catch (err) {
      setRowError({ id, text: err instanceof Error ? err.message : `Could not turn it ${enabled ? "on" : "off"}` });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="text-[18px] font-semibold tracking-[-0.02em] text-ink">Keys</h2>
          <p className="mt-1 max-w-[560px] text-[13px] leading-[1.5] text-muted">
            The key of any service you use, or its MCP server with a key or a sign-in. Agents reach them only
            through a passport, and never see the key.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setDialog({ mode: "add" })}
          className="inline-flex h-9 items-center gap-1.5 rounded-[9px] bg-ink px-3.5 text-[13px] font-medium text-on-ink hover:bg-ink-2"
        >
          <Plus className="h-3.5 w-3.5" />
          Add key
        </button>
      </div>

      <div className="mt-4 overflow-hidden rounded-[14px] border border-line bg-canvas">
      {sorted.length === 0 && !leading ? (
        <div className="m-5 flex items-center gap-3.5 rounded-[12px] border border-dashed border-line-strong bg-surface px-4 py-4">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[9px] border border-line bg-canvas">
            <Plug className="h-4 w-4 text-muted" />
          </span>
          <p className="text-[13px] leading-[1.5] text-muted">
            Your vault is empty. Add the key of any service you use, and you choose what agents may do with it.
          </p>
        </div>
      ) : (
        <ul>
          {leading}

          {sorted.map((u) => {
            const busy = busyId === u.upstream_id;
            return (
              <li key={u.upstream_id} className="border-b border-line px-6 py-4 last:border-b-0">
                <div className="flex flex-wrap items-center gap-3.5">
                  <span
                    className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] border border-line bg-surface font-semibold text-ink ${
                      u.enabled ? "" : "opacity-50"
                    }`}
                  >
                    {u.display_name.charAt(0).toUpperCase()}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={`truncate text-[14.5px] font-semibold ${u.enabled ? "text-ink" : "text-muted"}`}>
                        {u.display_name}
                      </span>
                      {u.kind === "http" && (
                        <span className="rounded-full bg-surface px-2 py-0.5 text-[11px] font-medium text-muted">API key</span>
                      )}
                      {!u.enabled && (
                        <span className="rounded-full bg-surface px-2 py-0.5 text-[11px] font-medium text-muted">Off</span>
                      )}
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[12.5px] text-muted">
                      <span className="font-mono text-[12px]">{u.domain}</span>
                      <span className="text-faint">·</span>
                      {u.enabled ? (
                        <>
                          <span>{toolsSummary(u)}</span>
                          <span className="text-faint">·</span>
                          <span className="inline-flex items-center gap-1">
                            <KeyRound className="h-3 w-3" />
                            {accessLabel(u)}
                          </span>
                          <span className="text-faint">·</span>
                          <span>{formatSynced(u.last_synced_at)}</span>
                        </>
                      ) : (
                        <span>Agents can&apos;t reach it while it&apos;s off.</span>
                      )}
                    </div>
                  </div>

                  {confirmRemoveId === u.upstream_id ? (
                    <div className="flex items-center gap-2">
                      <span className="text-[12.5px] text-muted">Remove and forget its key?</span>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => remove(u)}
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
                      {u.auth === "oauth" && !u.oauth_connected && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void signIn(u.upstream_id)}
                          className="mr-1.5 inline-flex h-8 items-center gap-1.5 rounded-[8px] bg-ink px-3 text-[12.5px] font-medium text-on-ink hover:bg-ink-2 disabled:opacity-60"
                        >
                          {busy && <Loader2 className="h-3 w-3 animate-spin" />}
                          Sign in
                        </button>
                      )}
                      <button
                        type="button"
                        role="switch"
                        aria-checked={u.enabled}
                        aria-label={`Agents can reach ${u.display_name}`}
                        title={u.enabled ? "Turn off" : "Turn on"}
                        disabled={busy}
                        onClick={() => void setEnabled(u, !u.enabled)}
                        className={`relative mr-1.5 inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors disabled:opacity-50 ${
                          u.enabled ? "bg-ink" : "bg-line-strong"
                        }`}
                      >
                        <span
                          className={`inline-block h-4.5 w-4.5 rounded-full bg-canvas shadow-[0_1px_2px_rgba(0,0,0,0.15)] transition-transform ${
                            u.enabled ? "translate-x-[22px]" : "translate-x-[3px]"
                          }`}
                        />
                      </button>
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
      {footer}
      </div>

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

const TOOL_MODES: { id: ToolMode; label: string; detail: string }[] = [
  {
    id: "except",
    label: "All tools except the ones I block",
    detail: "Tools it adds later are allowed too.",
  },
  {
    id: "only",
    label: "Only the tools I pick",
    detail: "Tools it adds later stay off.",
  },
];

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
  const [how, setHow] = useState<How>(() => howOf(existing));
  const [headerName, setHeaderName] = useState(
    () => (existing ? rememberedHeaderName(existing.upstream_id, existing.url) : null) ?? DEFAULT_HEADER
  );
  const [secretEnv, setSecretEnv] = useState(() => (existing ? unsetServerVariable(existing) : ""));
  // Collapsed unless this system already uses one of the advanced settings.
  const [advancedOpen, setAdvancedOpen] = useState(() => headerName !== DEFAULT_HEADER || secretEnv !== "");
  const [registered, setRegistered] = useState<UpstreamMcpServerSummary | null>(existing);
  const [mode, setMode] = useState<ToolMode>(() => (existing ? toolModeOf(existing) : "except"));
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
  const allowedNames = tools.filter((t) => t.policy !== "block").map((t) => t.name);
  const header = headerName.trim() || DEFAULT_HEADER;
  const usesDefaultHeader = header.toLowerCase() === DEFAULT_HEADER.toLowerCase();
  const serverVariable = secretEnv.trim();

  // Step 1: register (or update address, key and header) and list the server's tools.
  const submitDetails = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!/^[A-Za-z0-9_-]+$/.test(header)) {
      setAdvancedOpen(true);
      setError("The header name can only use letters, numbers, hyphens and underscores.");
      return;
    }
    if (serverVariable && !/^[A-Za-z_][A-Za-z0-9_]*$/.test(serverVariable)) {
      setAdvancedOpen(true);
      setError("The server variable name can only use letters, numbers and underscores.");
      return;
    }
    setWorking(true);
    try {
      const body: Record<string, unknown> = {
        upstream_id: upstreamId,
        display_name: name.trim(),
        url: url.trim(),
        // Changing the address, key or header leaves the saved tool choices and on/off as they are.
        allowed_tools: registered?.allowed_tools ?? ["*"],
        blocked_tools: registered?.blocked_tools ?? [],
        enabled: registered?.enabled ?? true,
        auth_header_name: header,
      };
      if (how === "api") body.kind = "http";
      if (how === "oauth") {
        body.auth = "oauth";
      } else if (serverVariable) {
        // The stored key wins over the server variable, so clear it.
        body.secret_env = serverVariable;
        body.auth_header = "";
      } else if (credential.trim()) {
        body.auth_header = usesDefaultHeader ? toAuthHeaderValue(credential) : credential.trim();
      }
      // Otherwise auth_header is left out and the stored key is kept.
      const data = await callUpstreamsApi("/api/vault/upstreams", {
        method: "POST",
        body: JSON.stringify(body),
      });
      setCredential(""); // never keep the secret around in the browser
      rememberHeaderName(upstreamId, data.upstream?.url ?? url.trim(), header);
      if (data.upstreams) onUpstreamsChange(data.upstreams);
      if (data.authorize_url) {
        // Its tools are read once the person is back from signing in.
        window.location.assign(data.authorize_url);
        return;
      }
      if (data.upstream) {
        const fresh = toolRowsFor(data.upstream);
        setRegistered(data.upstream);
        setTools((draft) => withDraftChoices(fresh, draft));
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
        const fresh = toolRowsFor(data.upstream);
        setRegistered(data.upstream);
        setTools((draft) => withDraftChoices(fresh, draft));
      }
      setDiscoveryError(null);
    } catch (err) {
      setDiscoveryError(err instanceof Error ? err.message : "Could not reach it");
    } finally {
      setWorking(false);
    }
  };

  // Step 2: save the tool choices. No auth_header → the stored key is kept.
  // Tools that are off are always sent as blocked_tools, in both modes: the
  // backend only lists tools agents may use, so this is how they stay visible
  // here and can be allowed again later.
  const saveTools = async () => {
    if (!registered) return;
    setError(null);
    setWorking(true);
    try {
      const data = await callUpstreamsApi("/api/vault/upstreams", {
        method: "POST",
        body: JSON.stringify({
          ...currentSettings(registered),
          display_name: name.trim() || registered.display_name,
          allowed_tools: mode === "only" ? allowedNames : ["*"],
          blocked_tools: blockedNames,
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
        rememberHeaderName(registered.upstream_id, registered.url, null);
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
    "mt-1.5 h-10 w-full rounded-[10px] border border-line bg-canvas px-3 text-[13.5px] text-ink placeholder:text-faint transition-colors focus:border-ink focus:outline-none disabled:bg-surface";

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
              {isEdit ? `Edit ${existing.display_name}` : step === "details" ? "Add a key" : `Tools in ${name}`}
            </h2>
            <p className="mt-1 text-[13px] text-muted">
              {step === "details"
                ? "The key or sign-in goes straight into your vault. Agents never see it."
                : "Choose what agents may do here. A passport still has to grant it before any agent can use it."}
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
            {!isEdit && (
              <div>
                <div className="text-[12.5px] font-medium">What are you adding?</div>
                <div role="radiogroup" aria-label="What are you adding?" className="mt-1.5 flex gap-1 rounded-[10px] bg-surface p-1">
                  {HOW_OPTIONS.map((o) => (
                    <button
                      key={o.id}
                      type="button"
                      role="radio"
                      aria-checked={how === o.id}
                      onClick={() => setHow(o.id)}
                      className={`flex-1 rounded-[7px] px-2 py-1.5 text-[12.5px] font-semibold ${
                        how === o.id ? "bg-canvas text-ink shadow-[0_0_0_1px_var(--color-line)]" : "text-muted"
                      }`}
                    >
                      {o.label}
                    </button>
                  ))}
                </div>
                <p className="mt-1.5 text-[12.5px] leading-[1.5] text-muted">
                  {HOW_OPTIONS.find((o) => o.id === how)?.detail}
                </p>
              </div>
            )}
            <label className="block text-[12.5px] font-medium">
              Name
              <input
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={how === "api" ? "e.g. Stripe, Resend, OpenWeather" : "e.g. Notion, Home Assistant, Linear"}
                className={inputClass}
                autoFocus={!isEdit}
              />
            </label>
            <label className="block text-[12.5px] font-medium">
              {how === "api" ? "API base address" : "MCP server address"}
              <input
                required
                type="url"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder={how === "api" ? "https://api.example.com/v1" : "https://mcp.example.com/mcp"}
                className={`${inputClass} font-mono text-[12.5px]`}
              />
            </label>
            {how === "oauth" && (
              <p className="rounded-[10px] bg-surface px-3.5 py-3 text-[12.5px] leading-[1.5] text-muted">
                {isEdit && existing.oauth_connected
                  ? "Signed in. The vault holds the tokens and renews them."
                  : "Next you sign in on the service's own page and approve Agent Passport. Then you come back here."}
              </p>
            )}
            {how !== "oauth" && (
            <label className="block text-[12.5px] font-medium">
              Key or token <span className="font-normal text-faint">· optional</span>
              <input
                type="password"
                autoComplete="off"
                disabled={serverVariable !== ""}
                value={serverVariable ? "" : credential}
                onChange={(e) => setCredential(e.target.value)}
                placeholder={
                  serverVariable
                    ? "Not needed. The key is read from the server"
                    : isEdit && existing.has_auth_header
                      ? "Saved in vault. Paste a new one to replace it"
                      : "Paste the API key or access token"
                }
                className={`${inputClass} font-mono text-[12.5px]`}
              />
              <span className="mt-1.5 block font-normal leading-[1.5] text-muted">
                {serverVariable ? (
                  <>
                    Read from <span className="font-mono text-[12px]">{serverVariable}</span> on the server, and
                    sent as <span className="font-mono text-[12px]">{header}</span>. Nothing is pasted here.
                  </>
                ) : usesDefaultHeader ? (
                  <>
                    Sent as <span className="font-mono text-[12px]">Authorization: Bearer …</span> (paste a full
                    &ldquo;Basic …&rdquo; value to override). You won&apos;t see it again here.
                  </>
                ) : (
                  <>
                    Sent as <span className="font-mono text-[12px]">{header}</span>, exactly as you paste it. You
                    won&apos;t see it again here.
                  </>
                )}
              </span>
            </label>
            )}

            <div className={how === "oauth" ? "hidden" : undefined}>
              <button
                type="button"
                onClick={() => setAdvancedOpen((v) => !v)}
                aria-expanded={advancedOpen}
                aria-controls="system-dialog-advanced"
                className="inline-flex items-center gap-1 text-[12.5px] font-medium text-muted hover:text-ink"
              >
                <ChevronRight className={`h-3.5 w-3.5 transition-transform ${advancedOpen ? "rotate-90" : ""}`} />
                Advanced
              </button>
              {advancedOpen && (
                <div id="system-dialog-advanced" className="mt-3 flex flex-col gap-4 border-l border-line pl-4">
                  <label className="block text-[12.5px] font-medium">
                    Header name
                    <input
                      value={headerName}
                      onChange={(e) => setHeaderName(e.target.value)}
                      maxLength={64}
                      autoComplete="off"
                      spellCheck={false}
                      placeholder={DEFAULT_HEADER}
                      className={`${inputClass} font-mono text-[12.5px]`}
                    />
                    <span className="mt-1.5 block font-normal leading-[1.5] text-muted">
                      The key is sent under this name. Most services use Authorization.
                      {isEdit && existing.has_auth_header ? " If you change it, paste the key again." : ""}
                    </span>
                  </label>
                  <label className="block text-[12.5px] font-medium">
                    Read the key from the server <span className="font-normal text-faint">· optional</span>
                    <input
                      value={secretEnv}
                      onChange={(e) => setSecretEnv(e.target.value)}
                      maxLength={64}
                      autoComplete="off"
                      spellCheck={false}
                      placeholder="e.g. NOTION_MCP_KEY"
                      className={`${inputClass} font-mono text-[12.5px]`}
                    />
                    <span className="mt-1.5 block font-normal leading-[1.5] text-muted">
                      The name of an environment variable on the server that holds the key. Use it instead of
                      pasting the key.
                      {isEdit && existing.has_auth_header ? " The key saved in the vault is then removed." : ""}
                    </span>
                  </label>
                </div>
              )}
            </div>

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
                {how === "oauth" && !registered?.oauth_connected
                  ? "Continue to sign in"
                  : !isEdit
                    ? how === "api"
                      ? "Save key"
                      : "Connect and find tools"
                    : registered?.enabled === false
                      ? "Save"
                      : "Save and re-check tools"}
              </button>
            </div>
          </form>
        ) : (
          <div className="flex min-h-0 flex-1 flex-col">
            <div className="min-h-0 flex-1 overflow-y-auto px-6">
              {registered && !registered.enabled && (
                <p className="mb-3 rounded-[10px] bg-surface px-3.5 py-3 text-[13px] text-muted">
                  This key is off. Agents can&apos;t reach it until you turn it back on.
                </p>
              )}

              {discoveryError && (
                <div className="mb-3 rounded-[10px] bg-ask-soft px-3.5 py-3 text-[12.5px] leading-[1.5] text-ask-ink">
                  <div className="font-semibold">Couldn&apos;t list its tools</div>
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
                <p className="mb-3 rounded-[10px] bg-surface px-3.5 py-3 text-[13px] text-muted">
                  This server didn&apos;t list any tools.
                </p>
              )}

              {(tools.length > 0 || mode === "only") && (
                <fieldset className="mb-4 grid gap-2 sm:grid-cols-2">
                  <legend className="sr-only">Which tools agents may use</legend>
                  {TOOL_MODES.map((m) => {
                    const on = mode === m.id;
                    return (
                      <label
                        key={m.id}
                        className={`relative block cursor-pointer rounded-[10px] border px-3 py-2.5 transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ink ${
                          on ? "border-ink" : "border-line hover:bg-surface"
                        }`}
                      >
                        <input
                          type="radio"
                          name="system-tool-mode"
                          className="sr-only"
                          checked={on}
                          onChange={() => setMode(m.id)}
                        />
                        <span className={`block text-[13px] font-semibold ${on ? "text-ink" : "text-muted"}`}>
                          {m.label}
                        </span>
                        <span className="mt-0.5 block text-[12px] leading-[1.45] text-muted">{m.detail}</span>
                      </label>
                    );
                  })}
                </fieldset>
              )}

              {tools.length > 0 && (
                <>
                  <div className="flex items-center justify-between pb-2 text-[12px] text-muted">
                    <span>
                      {tools.length} tool{tools.length === 1 ? "" : "s"} ·{" "}
                      {mode === "only" ? `${allowedNames.length} allowed` : `${blockedNames.length} blocked`}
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
                            {t.description ??
                              (t.policy === "block"
                                ? "Blocked. Agents can't see or call it."
                                : "Allowed. Its description shows after the next check.")}
                          </p>
                        </div>
                        <PolicySwitch value={t.policy} onChange={(p) => setPolicy(t.name, p)} label={t.name} />
                      </li>
                    ))}
                  </ul>
                  <p className="py-3 text-[12px] leading-[1.5] text-faint">
                    &ldquo;Ask me&rdquo; for single tools isn&apos;t available yet: calls through these keys are allowed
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
            title={unavailable ? "Not available for these keys yet" : undefined}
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
