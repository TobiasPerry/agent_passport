import crypto from "node:crypto";
import type { AgentPassport, ExecutionRequest } from "@agent-passport/contracts";

// ============================================================================
// Pure `node:crypto` Ed25519 signing & canonical JSON helpers for @agent-passport/sdk.
// Byte-for-byte compatible with @agent-passport/core/crypto/passport with ZERO
// server/core runtime dependencies.
// ============================================================================

const ED25519_SIG_BYTES = 64;

export interface AgentKeypair {
  /** Ed25519 public key (base64 SPKI DER) */
  pubkey: string;
  /** Ed25519 private key (base64 PKCS8 DER) — keep client-side, never send to the Authority */
  privkey: string;
}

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

export function generateAgentKeypair(): AgentKeypair {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519", {
    publicKeyEncoding: { type: "spki", format: "der" },
    privateKeyEncoding: { type: "pkcs8", format: "der" },
  });
  return {
    pubkey: publicKey.toString("base64"),
    privkey: privateKey.toString("base64"),
  };
}

export function signText(text: string, privkey: string): string {
  return crypto
    .sign(null, Buffer.from(text, "utf8"), importPrivateKey(privkey))
    .toString("base64");
}

export function verifyText(
  text: string,
  signature: string,
  pubkey: string
): boolean {
  if (!signature || !pubkey) return false;
  try {
    const sigBuf = Buffer.from(signature, "base64");
    if (sigBuf.length !== ED25519_SIG_BYTES) return false;
    const keyObj = importPublicKey(pubkey);
    if (keyObj.asymmetricKeyType !== "ed25519") return false;
    return crypto.verify(null, Buffer.from(text, "utf8"), keyObj, sigBuf);
  } catch {
    return false;
  }
}

/** Adds single-use replay protection (`nonce`, `request_timestamp`) and the agent's Ed25519 signature. */
export function signRequest<T extends object>(
  input: T,
  agentPrivkey: string
): T & { nonce: string; request_timestamp: number; request_signature: string } {
  const payload = {
    ...input,
    nonce: crypto.randomUUID(),
    request_timestamp: Date.now(),
  };
  return {
    ...payload,
    request_signature: signText(signedText(payload), agentPrivkey),
  };
}

export function signExecutionRequest(
  payload: Omit<ExecutionRequest, "request_signature">,
  agentPrivkey: string
): string {
  return signText(signedText(payload), agentPrivkey);
}
