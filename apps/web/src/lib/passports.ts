// OWNED BY: DEV 3 (see DEV3_MISSION_CONTROL.md)
// Display helpers that speak "passport": status, visas, families of sub-passports.

import type { AgentPassport, UpstreamMcpServerSummary } from "@agent-passport/contracts";
import { builtInActionsFor, describeAction, grantedSystemsFor } from "@/lib/upstreamGrants";

export type PassportState = "valid" | "suspended" | "revoked" | "expired";

export function passportState(p: AgentPassport, now: number): PassportState {
  if (p.status === "REVOKED") return "revoked";
  if (p.status === "QUARANTINED") return "suspended";
  if (p.status === "EXPIRED" || p.expires_at <= now) return "expired";
  return "valid";
}

export const STATE_LABEL: Record<PassportState, string> = {
  valid: "Valid",
  suspended: "Suspended",
  revoked: "Revoked",
  expired: "Expired",
};

export function money(cents: number) {
  return `$${(cents / 100).toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
}

export function timeLeft(ms: number) {
  if (ms <= 0) return "expired";
  const min = Math.floor(ms / 60000);
  if (min >= 120) return `${Math.round(min / 60)} h`;
  if (min >= 60) return `1 h ${min - 60} min`;
  if (min >= 1) return `${min} min`;
  return "under a minute";
}

export function stampDate(ts: number) {
  const d = new Date(ts);
  const months = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return `${d.getDate()} ${months[d.getMonth()]} · ${hh}:${mm}`;
}

export interface Visa {
  key: string;
  service: string; // "GitHub", "Payments", "Linear (MCP)"
  rights: string[]; // plain-language rights
  kind: "access" | "payments" | "system";
  allowanceCents?: number;
  asksAboveCents?: number;
  where?: string;
}

/** One visa per service the passport reaches. */
export function visasFor(p: AgentPassport, upstreams: readonly UpstreamMcpServerSummary[] = []): Visa[] {
  const byService = new Map<string, string[]>();
  let pays = false;
  for (const action of builtInActionsFor(p)) {
    if (action.endsWith(":pay")) {
      pays = true;
      continue;
    }
    const { service, label } = describeAction(action);
    byService.set(service, [...(byService.get(service) ?? []), label]);
  }
  const visas: Visa[] = [...byService.entries()].map(([service, rights]) => ({
    key: service,
    service,
    rights,
    kind: "access" as const,
    where: p.scope.allowed_resources.filter((r) => r.includes("/")).join(", ") || undefined,
  }));
  if (pays) {
    const merchants = p.scope.allowed_resources.filter((r) => r.includes(".") && !r.includes("/"));
    visas.push({
      key: "payments",
      service: "Payments",
      rights: ["Pay"],
      kind: "payments",
      allowanceCents: p.scope.max_spend_cents,
      asksAboveCents: p.scope.human_approval_above_cents,
      where: merchants.join(", ") || undefined,
    });
  }
  for (const g of grantedSystemsFor(p, upstreams)) {
    visas.push({
      key: `mcp:${g.upstream.upstream_id}`,
      service: g.upstream.display_name,
      rights: g.tools.map((t) => t.name.replace(/[_-]+/g, " ")),
      kind: "system",
      where: g.upstream.domain,
    });
  }
  return visas;
}

export interface PassportFamily {
  root: AgentPassport;
  subs: AgentPassport[]; // every descendant, newest first
}

/** Group passports into root passports with all their sub-passports. */
export function passportFamilies(passports: AgentPassport[]): PassportFamily[] {
  const byId = new Map(passports.map((p) => [p.passport_id, p]));
  const rootOf = (p: AgentPassport): AgentPassport => {
    let cur = p;
    const seen = new Set<string>();
    while (cur.parent_passport_id && byId.has(cur.parent_passport_id) && !seen.has(cur.passport_id)) {
      seen.add(cur.passport_id);
      cur = byId.get(cur.parent_passport_id)!;
    }
    return cur;
  };
  const families = new Map<string, PassportFamily>();
  for (const p of passports) {
    const root = rootOf(p);
    const fam = families.get(root.passport_id) ?? { root, subs: [] };
    if (p.passport_id !== root.passport_id) fam.subs.push(p);
    families.set(root.passport_id, fam);
  }
  return [...families.values()]
    .map((f) => ({ ...f, subs: f.subs.sort((a, b) => b.issued_at - a.issued_at) }))
    .sort((a, b) => b.root.issued_at - a.root.issued_at);
}
