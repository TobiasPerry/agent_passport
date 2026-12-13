import crypto from "node:crypto";
import type { AgentPassport, ExecutionRequest } from "@agent-passport/contracts";
import { isStrictSubset } from "./attenuation";

// ============================================================================
// OWNED BY: DEV 1 (see DEV1_CORE_VAULT.md)
// Real Node `crypto` Ed25519 keygen, canonical signing, and chain verification.
// ============================================================================

const MAX_CHAIN_DEPTH = 16;
const ED25519_SIG_BYTES = 64;

function canonicalizeValue(value: unknown): unknown {
  if (value === null || typeof value !== "object") {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) =>
      item === undefined ? null : canonicalizeValue(item)
    );
  }
  const record = value as Record<string, unknown>;
  const sorted: Record<string, unknown> = {};
  for (const key of Object.keys(record).sort()) {
    const val = record[key];
    if (val !== undefined) {
      sorted[key] = canonicalizeValue(val);
    }
  }
  return sorted;
}

export function canonicalJson(value: unknown): string {
  return JSON.stringify(canonicalizeValue(value));
}

/**
 * Strips mutable `status` across the passport and any embedded `parent_passport`
 * so marking an ancestor or leaf REVOKED/QUARANTINED never breaks historical
 * cryptographic verification, while still binding the child to the parent's
 * signature and immutable fields.
 */
function sanitizePassportForSigning(
  passport: Omit<AgentPassport, "signature"> & { signature?: string },
  excludeTopSignature: boolean
): Record<string, unknown> {
  const sanitized: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(passport)) {
    if (key === "status") continue;
    if (excludeTopSignature && key === "signature") continue;
    if (val === undefined) continue;
    if (key === "parent_passport" && val !== null && typeof val === "object") {
      sanitized[key] = sanitizePassportForSigning(
        val as AgentPassport,
        false
      );
    } else {
      sanitized[key] = val;
    }
  }
  return sanitized;
}

function canonicalPassportBytes(
  payload: Omit<AgentPassport, "signature"> & { signature?: string }
): Buffer {
  const sanitized = sanitizePassportForSigning(payload, true);
  return Buffer.from(canonicalJson(sanitized), "utf8");
}

/** Exactly what gets signed for any request: canonical JSON of every field but the signature. */
export function signedText(payload: object): string {
  const sanitized: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(payload)) {
    if (key === "request_signature") continue;
    if (val === undefined) continue;
    if (key === "passport" && val !== null && typeof val === "object") {
      // Keep passport.signature intact, exclude mutable `status` recursively.
      sanitized[key] = sanitizePassportForSigning(
        val as AgentPassport,
        false
      );
    } else {
      sanitized[key] = val;
    }
  }
  return canonicalJson(sanitized);
}

function importPublicKey(pubkey: string): crypto.KeyObject {
  if (pubkey.includes("BEGIN PUBLIC KEY")) {
    return crypto.createPublicKey({ key: pubkey, format: "pem" });
  }
  return crypto.createPublicKey({
    key: Buffer.from(pubkey, "base64"),
    format: "der",
    type: "spki",
  });
}

function importPrivateKey(privkey: string): crypto.KeyObject {
  if (privkey.includes("BEGIN PRIVATE KEY")) {
    return crypto.createPrivateKey({ key: privkey, format: "pem" });
  }
  return crypto.createPrivateKey({
    key: Buffer.from(privkey, "base64"),
    format: "der",
    type: "pkcs8",
  });
}

function verifyEd25519(
  data: Buffer,
  signatureBase64: string,
  pubkeyBase64: string
): boolean {
  if (!signatureBase64 || !pubkeyBase64) return false;
  try {
    const sigBuf = Buffer.from(signatureBase64, "base64");
    if (sigBuf.length !== ED25519_SIG_BYTES) return false;
    const keyObj = importPublicKey(pubkeyBase64);
    if (keyObj.asymmetricKeyType !== "ed25519") return false;
    return crypto.verify(null, data, keyObj, sigBuf);
  } catch {
    return false;
  }
}

export function generateAgentKeypair(): { pubkey: string; privkey: string } {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519", {
    publicKeyEncoding: { type: "spki", format: "der" },
    privateKeyEncoding: { type: "pkcs8", format: "der" },
  });
  return {
    pubkey: publicKey.toString("base64"),
    privkey: privateKey.toString("base64"),
  };
}

export function signPassport(
  payload: Omit<AgentPassport, "signature">,
  issuerPrivkey: string
): AgentPassport {
  const keyObj = importPrivateKey(issuerPrivkey);
  const data = canonicalPassportBytes(payload);
  const signature = crypto.sign(null, data, keyObj).toString("base64");
  return {
    ...payload,
    signature,
  };
}

export function signText(text: string, privkey: string): string {
  return crypto.sign(null, Buffer.from(text, "utf8"), importPrivateKey(privkey)).toString("base64");
}

export function verifyText(text: string, signature: string, pubkey: string): boolean {
  return verifyEd25519(Buffer.from(text, "utf8"), signature, pubkey);
}

/** Adds what makes a passport or helper request valid once, and the agent's signature. */
export function signRequest<T extends object>(input: T, agentPrivkey: string) {
  const payload = { ...input, nonce: crypto.randomUUID(), request_timestamp: Date.now() };
  return { ...payload, request_signature: signText(signedText(payload), agentPrivkey) };
}

export function signExecutionRequest(
  payload: Omit<ExecutionRequest, "request_signature">,
  agentPrivkey: string
): string {
  return signText(signedText(payload), agentPrivkey);
}

export function verifyPassportChain(
  passport: AgentPassport,
  rootPubkey: string
): {
  valid: boolean;
  depth: number;
  reasons: string[];
} {
  const reasons: string[] = [];
  const visited = new Set<string>();
  const now = Date.now();
  let depth = 0;

  let current: AgentPassport | undefined = passport;

  while (current) {
    depth += 1;

    if (depth > MAX_CHAIN_DEPTH) {
      reasons.push(`Passport chain exceeds maximum depth (${MAX_CHAIN_DEPTH})`);
      break;
    }

    if (!current.passport_id) {
      reasons.push(`Hop ${depth} is missing passport_id`);
      break;
    }

    if (visited.has(current.passport_id)) {
      reasons.push(
        `Cycle detected in passport chain at '${current.passport_id}'`
      );
      break;
    }
    visited.add(current.passport_id);

    // 1. Expiration check at every hop: expires_at MUST be strictly in the future
    if (!Number.isFinite(current.expires_at) || current.expires_at <= now) {
      reasons.push(`Passport '${current.passport_id}' has expired`);
    }

    const parent: AgentPassport | undefined = current.parent_passport;

    if (parent) {
      // 2a. Parent linkage consistency
      if (
        current.parent_passport_id &&
        current.parent_passport_id !== parent.passport_id
      ) {
        reasons.push(
          `Passport '${current.passport_id}' parent_passport_id ('${current.parent_passport_id}') does not match embedded parent ('${parent.passport_id}')`
        );
      }

      // 2b. Verify child signature: either signed directly by parent's subject_pubkey,
      // or Authority-countersigned (`issuer_id: "root:..."`) for client-held parent keys
      // whose Ed25519 delegation request was verified at issuance time.
      const signerPubkey = current.issuer_id.startsWith("root:")
        ? rootPubkey
        : parent.subject_pubkey;
      const sigOk = verifyEd25519(
        canonicalPassportBytes(current),
        current.signature,
        signerPubkey
      );
      if (!sigOk) {
        reasons.push(
          `Invalid Ed25519 signature on '${current.passport_id}' by ${current.issuer_id.startsWith("root:") ? "root authority" : `parent '${parent.passport_id}'`}`
        );
      }

      // 2c. Monotonic expiration: child cannot outlive parent
      if (current.expires_at > parent.expires_at) {
        reasons.push(
          `Passport '${current.passport_id}' expiration (${current.expires_at}) exceeds parent '${parent.passport_id}' expiration (${parent.expires_at})`
        );
      }

      // 2d. Strict scope attenuation (including delegation depth decrement)
      const subset = isStrictSubset(current.scope, parent.scope, {
        isDelegationHop: true,
      });
      if (!subset.ok) {
        for (const r of subset.reasons) {
          reasons.push(
            `Scope escalation on '${current.passport_id}' vs parent '${parent.passport_id}': ${r}`
          );
        }
      }

      // 2e. Monotonic house_rules inheritance: child cannot drop parent's signed house rules
      if (parent.house_rules && parent.house_rules.length > 0) {
        const childRules = new Set(
          (current.house_rules ?? []).map((r) => r.trim().toLowerCase())
        );
        for (const rule of parent.house_rules) {
          if (!childRules.has(rule.trim().toLowerCase())) {
            reasons.push(
              `Passport '${current.passport_id}' drops parent house rule '${rule}'`
            );
          }
        }
      }
    } else {
      // Root hop: cannot claim a parent_passport_id without embedding parent_passport
      if (current.parent_passport_id) {
        reasons.push(
          `Delegated passport '${current.passport_id}' references parent '${current.parent_passport_id}' but is missing embedded parent_passport`
        );
      }

      // Verify root-issued passport signature against rootPubkey
      const sigOk = verifyEd25519(
        canonicalPassportBytes(current),
        current.signature,
        rootPubkey
      );
      if (!sigOk) {
        reasons.push(
          `Invalid root Ed25519 signature on '${current.passport_id}'`
        );
      }
    }

    current = parent;
  }

  if (depth === 0) {
    reasons.push("Missing passport");
  }

  return {
    valid: reasons.length === 0,
    depth,
    reasons,
  };
}

export function verifyRequestSignature(req: ExecutionRequest): boolean {
  if (!req || !req.passport || !req.passport.subject_pubkey || !req.request_signature) {
    return false;
  }
  return verifyText(signedText(req), req.request_signature, req.passport.subject_pubkey);
}
