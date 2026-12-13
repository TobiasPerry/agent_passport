"use client";

// OWNED BY: DEV 3 (see DEV3_MISSION_CONTROL.md)
import Link from "next/link";
import { Activity, BookOpen, Bot, Check, Code2, FileText, Globe, Lock, LogIn, Plus } from "lucide-react";

export type ShellSection =
  | "passports"
  | "approvals"
  | "agents"
  | "vault"
  | "activity"
  | "connect"
  | "agent"
  | "passport";

export interface SignedInPrincipal {
  principal_id: string;
  display_name: string;
  role_ids: string[];
  /** False when sign-in is off (your own machine): there is nobody to switch to. */
  can_switch?: boolean;
}

interface SidebarProps {
  active: ShellSection;
  onNavigate: (section: ShellSection) => void;
  pendingApprovals: number;
  agentCount: number;
  developerMode: boolean;
  onToggleDeveloperMode: () => void;
  rootPrincipal: string;
  signedInPrincipal?: SignedInPrincipal | null;
  mockMode: boolean;
}

// `developer` items (roles, policy files, raw limits) only show with Developer mode on.
const NAV: { id: ShellSection; label: string; icon: typeof BookOpen; developer?: boolean }[] = [
  { id: "passports", label: "Passports", icon: BookOpen },
  { id: "approvals", label: "Checkpoint", icon: Check },
  { id: "activity", label: "Travel log", icon: Activity },
  { id: "vault", label: "Vault", icon: Lock },
  { id: "agents", label: "Agents", icon: Bot, developer: true },
];

function principalLabel(rootPrincipal: string) {
  const raw = rootPrincipal.replace(/^root:/, "") || "you";
  const name = raw.charAt(0).toUpperCase() + raw.slice(1);
  return { name, initials: name.slice(0, 2).toUpperCase() };
}

export function Sidebar({
  active,
  onNavigate,
  pendingApprovals,
  agentCount,
  developerMode,
  onToggleDeveloperMode,
  rootPrincipal,
  signedInPrincipal = null,
  mockMode,
}: SidebarProps) {
  const who = signedInPrincipal
    ? {
        name: signedInPrincipal.display_name,
        initials: signedInPrincipal.display_name.slice(0, 2).toUpperCase(),
      }
    : principalLabel(rootPrincipal);
  const inConnect = active === "connect";
  const navActive: ShellSection = active === "agent" ? "agents" : active === "passport" ? "passports" : active;

  return (
    <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 flex-col gap-7 border-r border-line bg-surface px-4 pb-5 pt-6 md:flex">
      <a
        href="/"
        title="View Agent Passport overview"
        className="flex items-center gap-2.5 px-2 transition-opacity hover:opacity-80"
      >
        <span className="flex h-[34px] w-7 items-center justify-center rounded-[5px] bg-ink">
          <Globe className="h-4 w-4 text-on-ink" strokeWidth={1.4} />
        </span>
        <span className="text-[16px] font-semibold tracking-[-0.01em]">Agent Passport</span>
      </a>

      <button
        type="button"
        onClick={() => onNavigate("connect")}
        className={`flex h-[38px] items-center gap-2 rounded-[9px] px-3 text-[14px] font-semibold transition-colors ${
          inConnect
            ? "bg-ink text-on-ink"
            : "border border-line bg-canvas text-ink hover:bg-surface-2"
        }`}
      >
        <Plus className="h-4 w-4" strokeWidth={1.8} />
        Connect an agent
      </button>

      <nav className="flex flex-col gap-0.5" aria-label="Main">
        {NAV.filter((item) => developerMode || !item.developer).map(({ id, label, icon: Icon }) => {
          const isActive = navActive === id;
          const badge =
            id === "approvals" && pendingApprovals > 0 ? (
              <span className="ml-auto flex h-5 min-w-5 items-center justify-center rounded-full bg-ask px-1.5 text-[11px] font-semibold text-white">
                {pendingApprovals}
              </span>
            ) : id === "agents" && agentCount > 0 ? (
              <span className="ml-auto text-[12px] text-muted">{agentCount}</span>
            ) : null;
          return (
            <button
              key={id}
              type="button"
              onClick={() => onNavigate(id)}
              aria-current={isActive ? "page" : undefined}
              className={`flex h-9 items-center gap-2.5 rounded-[8px] px-2.5 text-[14px] transition-colors ${
                isActive
                  ? "bg-canvas font-semibold text-ink shadow-[0_0_0_1px_var(--color-line),0_1px_2px_rgba(0,0,0,0.04)]"
                  : "font-medium text-muted hover:bg-surface-2 hover:text-ink"
              }`}
            >
              <Icon className="h-[18px] w-[18px] shrink-0" strokeWidth={1.5} />
              {label}
              {badge}
            </button>
          );
        })}
      </nav>

      <div className="mt-auto flex flex-col gap-3.5">
        {mockMode && (
          <span className="mx-2.5 w-fit rounded-full border border-line bg-canvas px-2 py-0.5 font-mono text-[11px] uppercase tracking-[0.08em] text-muted">
            Mock mode
          </span>
        )}
        <Link
          href="/docs"
          className="flex items-center gap-2.5 px-2.5 text-[13px] font-medium text-muted hover:text-ink"
        >
          <FileText className="h-4 w-4" strokeWidth={1.5} />
          Documentation
        </Link>
        <button
          type="button"
          onClick={onToggleDeveloperMode}
          role="switch"
          aria-checked={developerMode}
          className="flex items-center gap-2.5 px-2.5 text-[13px] font-medium text-muted hover:text-ink"
        >
          <Code2 className="h-4 w-4" strokeWidth={1.5} />
          Developer mode
          <span
            className={`ml-auto flex h-4 w-7 items-center rounded-full p-0.5 transition-colors ${
              developerMode ? "justify-end bg-ink" : "justify-start bg-line-strong"
            }`}
          >
            <span className="h-3 w-3 rounded-full bg-white" />
          </span>
        </button>
        <div className="border-t border-line px-2.5 pt-3">
          {signedInPrincipal ? (
            <div className="flex items-center gap-2.5">
              <span className="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-full bg-surface-2 text-[12px] font-semibold">
                {who.initials}
              </span>
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-[13px] font-semibold">{who.name}</span>
                {signedInPrincipal.can_switch === false ? (
                  <span className="text-[12px] text-muted">Owner of this vault</span>
                ) : (
                  <a
                    href="/login"
                    className="text-[12px] text-muted underline-offset-2 hover:text-ink hover:underline"
                  >
                    Switch / Sign out
                  </a>
                )}
              </span>
            </div>
          ) : (
            <a
              href="/login"
              className="flex h-9 w-full items-center justify-center gap-2 rounded-[8px] bg-ink px-3 text-[13px] font-semibold text-on-ink transition-colors hover:bg-ink-2"
            >
              <LogIn className="h-3.5 w-3.5" />
              <span>Sign in to approve</span>
            </a>
          )}
        </div>
      </div>
    </aside>
  );
}

/** Compact top bar + tab row for small screens, where the sidebar is hidden. */
export function MobileNav({
  active,
  onNavigate,
  pendingApprovals,
  signedInPrincipal = null,
}: Pick<SidebarProps, "active" | "onNavigate" | "pendingApprovals" | "signedInPrincipal">) {
  const navActive: ShellSection = active === "agent" ? "agents" : active === "passport" ? "passports" : active;
  return (
    <div className="sticky top-0 z-30 border-b border-line bg-canvas/95 backdrop-blur md:hidden">
      <div className="flex items-center justify-between px-4 py-3">
        <span className="text-[15px] font-semibold">Agent Passport</span>
        <div className="flex items-center gap-2">
          {signedInPrincipal?.can_switch !== false && (
            <a
              href="/login"
              className="flex h-8 items-center rounded-[8px] border border-line px-2.5 text-[12.5px] font-medium text-ink hover:bg-surface"
            >
              {signedInPrincipal ? signedInPrincipal.display_name.split(" ")[0] : "Sign in"}
            </a>
          )}
          <button
            type="button"
            onClick={() => onNavigate("connect")}
            className="flex h-8 items-center gap-1.5 rounded-[8px] bg-ink px-2.5 text-[13px] font-semibold text-on-ink"
          >
            <Plus className="h-3.5 w-3.5" /> Connect
          </button>
        </div>
      </div>
      <div className="flex gap-1 overflow-x-auto px-3 pb-2">
        {NAV.filter((item) => !item.developer).map(({ id, label }) => (
          <button
            key={id}
            type="button"
            onClick={() => onNavigate(id)}
            className={`shrink-0 rounded-full px-3 py-1 text-[13px] font-medium ${
              navActive === id ? "bg-ink text-on-ink" : "text-muted"
            }`}
          >
            {label}
            {id === "approvals" && pendingApprovals > 0 ? ` · ${pendingApprovals}` : ""}
          </button>
        ))}
      </div>
    </div>
  );
}
