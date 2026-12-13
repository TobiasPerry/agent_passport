import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { PrincipalIdentity, TraceEvent } from "@agent-passport/contracts";
import { sha256 } from "../crypto/audit";
import { signedText, verifyText } from "../crypto/passport";
import { consumeNonce, getHuman, getStoredAgent } from "../store";

// ============================================================================
// OWNED BY: DEV 2. Who is really asking: agents prove it with a signature, people with a key.
// What each of them may do is decided in ./authorize.ts.
// ============================================================================

type SignedInput = { nonce?: string; request_timestamp?: number; request_signature?: string };
export type Who = Pick<TraceEvent, "actor_id" | "actor_type" | "auth_method" | "proof">;

/**
 * Checks a signed request against the key registered for that agent, not a key the request brings.
 * `who` goes on the log event.
 */
export function identifyAgent(agentId: string, input: SignedInput): { verified: boolean; who: Who } {
  if (!input.request_signature) return { verified: false, who: {} };
  const agent = getStoredAgent(agentId);
  const text = signedText(input);
  const verified = !!agent && verifyText(text, input.request_signature, agent.pubkey);
  return {
    verified,
    who: {
      ...(verified && {
        actor_id: agentId,
        actor_type: agent.is_sub_agent ? ("sub_agent" as const) : ("agent" as const),
        auth_method: "ed25519" as const,
      }),
      proof: { verified, signature: input.request_signature, pubkey: agent?.pubkey, text_sha256: sha256(text) },
    },
  };
}

/** Why a passport request can't be trusted, if it can't. A valid one can be used once, within a minute. */
export function distrust(agentId: string, input: SignedInput, verified: boolean): string | undefined {
  if (!input.request_signature) return `Not signed: anyone could have sent this as '${agentId}'`;
  if (!verified) return `The signature is not from '${agentId}'`;
  if (!input.nonce || input.request_timestamp === undefined) return "A signed request needs a nonce and a request_timestamp";
  const fresh = consumeNonce(`${agentId}:${input.nonce}`, input.request_timestamp);
  return fresh.ok ? undefined : fresh.reason;
}

/** An agent that came through MCP proved itself when it signed in, so its requests carry no signature. */
export function identifyOAuthAgent(agentId: string, request: object): Who {
  return {
    actor_id: agentId,
    actor_type: "agent",
    auth_method: getStoredAgent(agentId)?.auth_method ?? "cimd_pkce",
    proof: { verified: true, text_sha256: sha256(signedText(request)) },
  };
}

export const asPerson = (principal_id: string): Who => ({
  actor_id: principal_id,
  actor_type: "human",
  auth_method: "human_session",
});

const digest = (key: string) => createHash("sha256").update(key).digest();

function loadHumanKeys(): [id: string, key: Buffer][] {
  const raw = process.env.HUMAN_KEYS?.trim();
  if (raw) {
    return raw.split(",").map((entry) => {
      const at = entry.indexOf("=");
      const key = entry.slice(at + 1).trim();
      if (at < 1 || key.length < 16) {
        throw new Error("HUMAN_KEYS must look like human:tobias=<key>,human:alice=<key>, with keys of 16 characters or more");
      }
      return [entry.slice(0, at).trim(), digest(key)];
    });
  }
  if (process.env.NODE_ENV === "production") {
    console.warn("HUMAN_KEYS is not set, so nobody can sign in to approve, revoke or change settings.");
    return [];
  }
  const key = randomBytes(24).toString("base64url");
  console.log(`\n  Mission Control: sign in at /login with this key (until the server restarts): ${key}\n`);
  return [["human:tobias", digest(key)]];
}

declare global {
  // eslint-disable-next-line no-var
  var __agentPassportHumanKeys: [id: string, key: Buffer][] | undefined;
}

/** The person a key belongs to. Keys outlive a demo reset, so nobody gets signed out on stage. */
export function identifyHuman(key: string | undefined): PrincipalIdentity | undefined {
  const keys = (globalThis.__agentPassportHumanKeys ??= loadHumanKeys());
  const given = digest(key ?? "");
  const id = keys.find(([, k]) => timingSafeEqual(k, given))?.[0];
  return id && getHuman(id) ? { principal_id: id, principal_type: "human", auth_method: "human_session" } : undefined;
}
