import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import type { AuthorityCapability, PrincipalIdentity, TraceEvent } from "@agent-passport/contracts";
import { authorizeCapability } from "@agent-passport/core/auth/authorize";
import { asPerson, identifyHuman } from "@agent-passport/core/auth/identify";
import { composeRolePermissions, hasAuthorityCapability } from "@agent-passport/core/auth/roles";
import { appendTrace, getHuman, getRolesMap } from "@agent-passport/core/store";

// OWNED BY: DEV 2. Which person is calling, and whether their role lets them do it.

export const COOKIE = "passport_key";
export const SSO_COOKIE = "ap_sso";
export const SSO_STATE_COOKIE = "ap_sso_state";

export const SESSION_MAX_AGE_SECONDS = 12 * 3600;
const STATE_MAX_AGE_SECONDS = 10 * 60;

/**
 * Sign-in is only for a shared or hosted Authority. With HUMAN_KEYS empty on your own machine,
 * whoever opens Mission Control is the owner. Same rule as LOGIN_REQUIRED in middleware.ts.
 */
export const loginRequired = () =>
  Boolean(process.env.HUMAN_KEYS?.trim()) ||
  Boolean(process.env.GITHUB_OAUTH_CLIENT_ID?.trim()) ||
  Boolean(process.env.OIDC_ISSUER?.trim()) ||
  process.env.NODE_ENV === "production";
const OWNER: PrincipalIdentity = {
  principal_id: "human:tobias",
  principal_type: "human",
  auth_method: "human_session",
};

export type SsoProvider = "github" | "oidc";

export interface SsoSessionPayload {
  principal_id: string;
  display_name: string;
  role_ids: string[];
  provider: SsoProvider;
  exp: number;
}

export interface SsoStatePayload {
  state: string;
  code_verifier: string;
  provider: SsoProvider;
  next: string;
  redirect_uri: string;
  exp: number;
}

export interface SsoConfig {
  github: boolean;
  oidc: boolean;
  oidcIssuer?: string;
  anyEnabled: boolean;
}

declare global {
  // eslint-disable-next-line no-var
  var __agentPassportSsoSecret: Buffer | undefined;
}

function getSessionSecret(): Buffer {
  const explicit = process.env.SESSION_SECRET?.trim();
  if (explicit) {
    return createHash("sha256").update(`agent-passport:session:${explicit}`).digest();
  }
  const humanKeys = process.env.HUMAN_KEYS?.trim();
  if (humanKeys) {
    return createHash("sha256").update(`agent-passport:sso-derived:${humanKeys}`).digest();
  }
  if (!globalThis.__agentPassportSsoSecret) {
    if (process.env.NODE_ENV === "production") {
      console.warn(
        "SESSION_SECRET is not set; using an ephemeral SSO signing key that will reset on server restart."
      );
    }
    globalThis.__agentPassportSsoSecret = randomBytes(32);
  }
  return globalThis.__agentPassportSsoSecret;
}

function signHmacToken(purpose: string, payload: object): string {
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = createHmac("sha256", getSessionSecret())
    .update(`${purpose}:${encoded}`)
    .digest("base64url");
  return `${encoded}.${sig}`;
}

function verifyHmacToken(purpose: string, token: string | undefined): unknown | undefined {
  if (!token) return undefined;
  const dot = token.indexOf(".");
  if (dot <= 0 || dot !== token.lastIndexOf(".")) return undefined;
  const encoded = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  if (!encoded || !sig) return undefined;

  const expected = createHmac("sha256", getSessionSecret())
    .update(`${purpose}:${encoded}`)
    .digest();
  let actual: Buffer;
  try {
    actual = Buffer.from(sig, "base64url");
  } catch {
    return undefined;
  }
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
    return undefined;
  }
  try {
    return JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"));
  } catch {
    return undefined;
  }
}

export function getSsoConfig(): SsoConfig {
  const github = Boolean(
    process.env.GITHUB_OAUTH_CLIENT_ID?.trim() &&
      process.env.GITHUB_OAUTH_CLIENT_SECRET?.trim()
  );
  const oidcIssuer = process.env.OIDC_ISSUER?.trim().replace(/\/+$/, "");
  const oidc = Boolean(
    oidcIssuer &&
      process.env.OIDC_CLIENT_ID?.trim() &&
      process.env.OIDC_CLIENT_SECRET?.trim()
  );
  return {
    github,
    oidc,
    ...(oidc && oidcIssuer ? { oidcIssuer } : {}),
    anyEnabled: github || oidc,
  };
}

export function createSsoSessionCookie(
  payload: Omit<SsoSessionPayload, "exp"> & { exp?: number }
): string {
  const full: SsoSessionPayload = {
    principal_id: payload.principal_id,
    display_name: payload.display_name,
    role_ids: payload.role_ids,
    provider: payload.provider,
    exp: payload.exp ?? Date.now() + SESSION_MAX_AGE_SECONDS * 1000,
  };
  return signHmacToken("sso-session", full);
}

export function verifySsoSessionCookie(token: string | undefined): SsoSessionPayload | undefined {
  const parsed = verifyHmacToken("sso-session", token);
  if (!parsed || typeof parsed !== "object") return undefined;
  const p = parsed as Record<string, unknown>;
  if (
    typeof p.principal_id !== "string" ||
    !p.principal_id.trim() ||
    typeof p.display_name !== "string" ||
    !p.display_name.trim() ||
    !Array.isArray(p.role_ids) ||
    !p.role_ids.every((r) => typeof r === "string") ||
    (p.provider !== "github" && p.provider !== "oidc") ||
    typeof p.exp !== "number" ||
    !Number.isFinite(p.exp) ||
    p.exp <= Date.now()
  ) {
    return undefined;
  }
  return {
    principal_id: p.principal_id,
    display_name: p.display_name,
    role_ids: p.role_ids,
    provider: p.provider,
    exp: p.exp,
  };
}

export function createSsoStateCookie(
  payload: Omit<SsoStatePayload, "exp"> & { exp?: number }
): string {
  const full: SsoStatePayload = {
    ...payload,
    exp: payload.exp ?? Date.now() + STATE_MAX_AGE_SECONDS * 1000,
  };
  return signHmacToken("sso-state", full);
}

export function verifySsoStateCookie(token: string | undefined): SsoStatePayload | undefined {
  const parsed = verifyHmacToken("sso-state", token);
  if (!parsed || typeof parsed !== "object") return undefined;
  const p = parsed as Record<string, unknown>;
  if (
    typeof p.state !== "string" ||
    !p.state ||
    typeof p.code_verifier !== "string" ||
    !p.code_verifier ||
    (p.provider !== "github" && p.provider !== "oidc") ||
    typeof p.next !== "string" ||
    typeof p.redirect_uri !== "string" ||
    typeof p.exp !== "number" ||
    !Number.isFinite(p.exp) ||
    p.exp <= Date.now()
  ) {
    return undefined;
  }
  return {
    state: p.state,
    code_verifier: p.code_verifier,
    provider: p.provider,
    next: p.next,
    redirect_uri: p.redirect_uri,
    exp: p.exp,
  };
}

/** Only a relative path on this site, so login/SSO redirects can't be abused as open redirects. */
export function safeRedirectPath(value: string | null | undefined): string {
  const next = typeof value === "string" ? value.trim() : "";
  return next.startsWith("/") &&
    !next.startsWith("//") &&
    !next.startsWith("/\\") &&
    !next.startsWith("/login")
    ? next
    : "/passports";
}

export function readCookie(request: Request, name: string): string | undefined {
  const raw = request.headers
    .get("cookie")
    ?.split(/;\s*/)
    .find((c) => c.startsWith(`${name}=`))
    ?.slice(name.length + 1);
  return raw || undefined;
}

/** Browsers send the `ap_sso` or `passport_key` cookie set at /login. Scripts send `Authorization: Bearer <key>`. */
export function signedIn(request: Request): PrincipalIdentity | undefined {
  if (!loginRequired()) return OWNER;
  const bearer = /^Bearer\s+(.+)$/i.exec(request.headers.get("authorization")?.trim() ?? "")?.[1];
  if (bearer) {
    return identifyHuman(bearer);
  }

  const sso = verifySsoSessionCookie(readCookie(request, SSO_COOKIE));
  if (sso) {
    return {
      principal_id: sso.principal_id,
      principal_type: "human",
      role_ids: sso.role_ids,
      auth_method: "human_session",
    };
  }

  const keyCookie = readCookie(request, COOKIE);
  return identifyHuman(keyCookie);
}

function checkHumanCapability(
  person: PrincipalIdentity,
  capability: AuthorityCapability
): { allowed: boolean; reasons: string[] } {
  if (getHuman(person.principal_id)) {
    const decision = authorizeCapability({ caller: person, capability });
    return { allowed: decision.allowed, reasons: decision.reasons };
  }

  // Dynamic SSO human principal (e.g. human:<github_login>) authorized via HMAC-verified role_ids.
  const effective = composeRolePermissions({
    principalId: person.principal_id,
    principalType: "human",
    roleIds: person.role_ids ?? [],
    rolesRegistry: getRolesMap(),
  });
  const allowed =
    hasAuthorityCapability(effective, capability) ||
    (capability === "passport:revoke:self" &&
      hasAuthorityCapability(effective, "passport:revoke:any"));
  return {
    allowed,
    reasons: allowed
      ? [`Authorized '${capability}' via active roles [${effective.active_roles.join(", ")}]`]
      : [
          `Principal '${person.principal_id}' (roles: [${effective.active_roles.join(", ") || "none"}]) lacks capability '${capability}'`,
        ],
  };
}

function log(event: Omit<TraceEvent, "trace_id" | "timestamp" | "agent_id" | "passport_id">) {
  appendTrace({ trace_id: `tr_${randomUUID()}`, timestamp: Date.now(), agent_id: "authority", passport_id: "none", ...event });
}

/**
 * Put this first in any route that reads or changes protected control-plane data.
 * Returns the person, or the response to send back:
 *   const person = requireHuman(request, "vault:manage");
 *   if (person instanceof NextResponse) return person;
 */
export function requireHuman(request: Request, ...capabilities: AuthorityCapability[]): PrincipalIdentity | NextResponse {
  const person = signedIn(request);
  const refused = person
    ? capabilities.map((capability) => checkHumanCapability(person, capability)).find((d) => !d.allowed)
    : undefined;
  if (person && !refused) return person;

  const error = refused ? refused.reasons.join("; ") : "Only a signed-in person can do this. Sign in at /login";
  log({
    event_type: "AUTH_DENIED",
    action: capabilities.join(" "),
    resource: new URL(request.url).pathname,
    status: "BLOCKED",
    deterministic: { verdict: "DENY", reasons: [error], latency_ms: 0 },
    ...(person && asPerson(person.principal_id)),
  });
  // OAuth callers read error_description, everyone else reads error.
  return NextResponse.json({ error, error_description: error }, { status: person ? 403 : 401 });
}

/** Records a settings change and who made it. Never pass a secret in `what`. */
export function logChange(person: PrincipalIdentity, action: string, resource: string, what: string) {
  log({
    event_type: "CONFIG_CHANGE",
    action,
    resource,
    status: "APPROVED",
    deterministic: { verdict: "ALLOW", reasons: [what], latency_ms: 0 },
    result_preview: what,
    ...asPerson(person.principal_id),
  });
}
