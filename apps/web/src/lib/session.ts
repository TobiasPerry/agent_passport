import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import type { AuthorityCapability, PrincipalIdentity, TraceEvent } from "@agent-passport/contracts";
import { authorizeCapability } from "@agent-passport/core/auth/authorize";
import { asPerson, identifyHuman } from "@agent-passport/core/auth/identify";
import { appendTrace } from "@agent-passport/core/store";

// OWNED BY: DEV 2. Which person is calling, and whether their role lets them do it.

export const COOKIE = "passport_key";

/**
 * Sign-in is only for a shared or hosted Authority. With HUMAN_KEYS empty on your own machine,
 * whoever opens Mission Control is the owner. Same rule as LOGIN_REQUIRED in middleware.ts.
 */
export const loginRequired = () => Boolean(process.env.HUMAN_KEYS?.trim()) || process.env.NODE_ENV === "production";
const OWNER: PrincipalIdentity = { principal_id: "human:tobias", principal_type: "human", auth_method: "human_session" };

/** Browsers send the cookie set at /login. Scripts send `Authorization: Bearer <key>`. */
export function signedIn(request: Request): PrincipalIdentity | undefined {
  if (!loginRequired()) return OWNER;
  const bearer = /^Bearer\s+(.+)$/i.exec(request.headers.get("authorization")?.trim() ?? "")?.[1];
  const cookie = request.headers
    .get("cookie")
    ?.split(/;\s*/)
    .find((c) => c.startsWith(`${COOKIE}=`))
    ?.slice(COOKIE.length + 1);
  return identifyHuman(bearer ?? cookie);
}

function log(event: Omit<TraceEvent, "trace_id" | "timestamp" | "agent_id" | "passport_id">) {
  appendTrace({ trace_id: `tr_${randomUUID()}`, timestamp: Date.now(), agent_id: "authority", passport_id: "none", ...event });
}

/**
 * Put this first in any route that changes something. Returns the person, or the response to send back:
 *   const person = requireHuman(request, "vault:manage");
 *   if (person instanceof NextResponse) return person;
 */
export function requireHuman(request: Request, ...capabilities: AuthorityCapability[]): PrincipalIdentity | NextResponse {
  const person = signedIn(request);
  const refused = person && capabilities.map((capability) => authorizeCapability({ caller: person, capability })).find((d) => !d.allowed);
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
