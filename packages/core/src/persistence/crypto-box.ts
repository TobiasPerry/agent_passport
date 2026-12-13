import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// ============================================================================
// AES-256-GCM Authenticated Secret Box
// Format: enc:v1:<iv_b64url>:<tag_b64url>:<ct_b64url>
// Master key derived via HKDF-SHA256 from VAULT_MASTER_KEY or a persistent
// local 0o600 key file (${dataDir}/.master.key) outside production.
// ============================================================================

const ENVELOPE_PREFIX = "enc:v1:";
const IV_BYTES = 12;
const AUTH_TAG_BYTES = 16;
const KEY_BYTES = 32;
const HKDF_SALT = Buffer.from("agent-passport:vault-master-key:v1", "utf8");
const HKDF_INFO = Buffer.from("agent-passport:aes-256-gcm:secret-box:v1", "utf8");

export interface CryptoBoxOptions {
  /** Override directory for local dev `.master.key` fallback. */
  dataDir?: string;
  /**
   * When true (e.g. memory-only / test mode), never create or touch `.master.key`
   * on disk if `VAULT_MASTER_KEY` is unset; use a process-ephemeral key instead.
   */
  ephemeral?: boolean;
}

declare global {
  // eslint-disable-next-line no-var
  var __agentPassportEphemeralKeyMaterial: string | undefined;
}

const derivedKeyCache = new Map<string, Buffer>();

export function resolveDataDir(override?: string): string {
  const configured = override?.trim() || process.env.PASSPORT_DATA_DIR?.trim();
  if (configured) return path.resolve(configured);
  if (process.env.VERCEL) {
    return path.join(os.tmpdir(), "agent-passport-data");
  }
  return path.resolve(".passport-data");
}

function deriveAes256Key(ikm: string, cacheKey: string): Buffer {
  const cached = derivedKeyCache.get(cacheKey);
  if (cached) return cached;

  const derived = Buffer.from(
    crypto.hkdfSync("sha256", Buffer.from(ikm, "utf8"), HKDF_SALT, HKDF_INFO, KEY_BYTES)
  );
  // Keep cache bounded in case tests rotate keys repeatedly
  if (derivedKeyCache.size > 32) {
    derivedKeyCache.clear();
  }
  derivedKeyCache.set(cacheKey, derived);
  return derived;
}

function loadOrCreateLocalKeyFile(dataDir: string): string {
  const keyFile = path.join(dataDir, ".master.key");

  if (fs.existsSync(keyFile)) {
    const existing = fs.readFileSync(keyFile, "utf8").trim();
    if (existing.length >= 16) {
      return existing;
    }
  }

  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const generated = crypto.randomBytes(KEY_BYTES).toString("base64url");

  try {
    // Exclusive create avoids clobbering if two workers race on cold start
    fs.writeFileSync(keyFile, `${generated}\n`, {
      encoding: "utf8",
      mode: 0o600,
      flag: "wx",
    });
    try {
      fs.chmodSync(keyFile, 0o600);
    } catch {
      // Best-effort on platforms/filesystems that ignore chmod
    }
    return generated;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === "EEXIST") {
      const raced = fs.readFileSync(keyFile, "utf8").trim();
      if (raced.length >= 16) {
        return raced;
      }
    }
    throw err;
  }
}

function getMasterKey(options?: CryptoBoxOptions): Buffer {
  const envKey = process.env.VAULT_MASTER_KEY?.trim();
  if (envKey) {
    const envDigest = crypto.createHash("sha256").update(envKey).digest("hex");
    return deriveAes256Key(envKey, `env:${envDigest}`);
  }

  if (options?.ephemeral || process.env.NEXT_PHASE === "phase-production-build") {
    if (!globalThis.__agentPassportEphemeralKeyMaterial) {
      globalThis.__agentPassportEphemeralKeyMaterial = crypto
        .randomBytes(KEY_BYTES)
        .toString("base64url");
    }
    return deriveAes256Key(
      globalThis.__agentPassportEphemeralKeyMaterial,
      "ephemeral:process"
    );
  }

  if (process.env.NODE_ENV === "production") {
    const rootFallback = process.env.ROOT_PRIVKEY?.trim();
    if (rootFallback) {
      const fallbackDigest = crypto
        .createHash("sha256")
        .update(`root-fallback:${rootFallback}`)
        .digest("hex");
      return deriveAes256Key(
        `root-fallback:${rootFallback}`,
        `root-fallback:${fallbackDigest}`
      );
    }
    throw new Error(
      "VAULT_MASTER_KEY environment variable is required in production for AES-256-GCM secret encryption."
    );
  }

  const dataDir = resolveDataDir(options?.dataDir);
  const fileKey = loadOrCreateLocalKeyFile(dataDir);
  const fileDigest = crypto.createHash("sha256").update(fileKey).digest("hex");
  return deriveAes256Key(fileKey, `file:${dataDir}:${fileDigest}`);
}

/**
 * Returns true if `value` matches the `enc:v1:<iv_b64url>:<tag_b64url>:<ct_b64url>` envelope format.
 */
export function isEncryptedEnvelope(value: string | undefined | null): boolean {
  if (typeof value !== "string" || !value.startsWith(ENVELOPE_PREFIX)) {
    return false;
  }
  const parts = value.split(":");
  if (parts.length !== 5) return false;
  const [, version, ivB64, tagB64] = parts;
  if (version !== "v1" || !ivB64 || !tagB64) return false;
  const b64url = /^[A-Za-z0-9_-]+$/;
  return b64url.test(ivB64) && b64url.test(tagB64) && (parts[4] === "" || b64url.test(parts[4]));
}

/**
 * Encrypts `plaintext` using AES-256-GCM into `enc:v1:<iv_b64url>:<tag_b64url>:<ct_b64url>`.
 * Empty strings pass through unchanged; already-encrypted envelopes are returned idempotently.
 */
export function encryptSecret(
  plaintext: string,
  aad?: string,
  options?: CryptoBoxOptions
): string {
  if (!plaintext) return "";
  if (isEncryptedEnvelope(plaintext)) return plaintext;

  const key = getMasterKey(options);
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv, {
    authTagLength: AUTH_TAG_BYTES,
  });

  if (aad) {
    cipher.setAAD(Buffer.from(aad, "utf8"));
  }

  const ciphertext = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();

  return `${ENVELOPE_PREFIX}${iv.toString("base64url")}:${tag.toString("base64url")}:${ciphertext.toString("base64url")}`;
}

/**
 * Decrypts an `enc:v1:...` AES-256-GCM envelope.
 * Gracefully passes through empty strings and legacy unencrypted plaintext values.
 * Throws if an encrypted envelope has been tampered with or cannot be authenticated.
 */
export function decryptSecret(
  value: string,
  aad?: string,
  options?: CryptoBoxOptions
): string {
  if (!value) return "";
  if (!isEncryptedEnvelope(value)) {
    // Graceful passthrough for legacy plaintext values
    return value;
  }

  const parts = value.split(":");
  const iv = Buffer.from(parts[2], "base64url");
  const tag = Buffer.from(parts[3], "base64url");
  const ciphertext = Buffer.from(parts[4], "base64url");

  if (iv.length !== IV_BYTES || tag.length !== AUTH_TAG_BYTES) {
    throw new Error("Invalid AES-256-GCM envelope: malformed IV or authentication tag length");
  }

  const key = getMasterKey(options);
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv, {
    authTagLength: AUTH_TAG_BYTES,
  });
  decipher.setAuthTag(tag);

  if (aad) {
    decipher.setAAD(Buffer.from(aad, "utf8"));
  }

  const plaintext = Buffer.concat([
    decipher.update(ciphertext),
    decipher.final(),
  ]);
  return plaintext.toString("utf8");
}

/**
 * Clears cached derived keys (useful in tests when rotating VAULT_MASTER_KEY).
 */
export function clearDerivedKeyCache(): void {
  derivedKeyCache.clear();
}
