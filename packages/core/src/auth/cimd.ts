import crypto from "node:crypto";
import dns from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import {
  CimdMetadataSchema,
  type AgentProfile,
  type CimdMetadata,
} from "@agent-passport/contracts";
import { consumeNonce, getOAuthStore } from "../store";

// ============================================================================
// Headless CIMD (OAuth Client ID Metadata Documents) Resolver & Verifier
// Spec: draft-ietf-oauth-client-id-metadata-document + MCP Auth OAuth 2.1
// Zero UI / Next.js dependencies!
// ============================================================================

const CIMD_TIMEOUT_MS = 3_000;
const CIMD_MAX_BYTES = 64 * 1024;
const MIN_CACHE_TTL_MS = 60_000;
const MAX_CACHE_TTL_MS = 3_600_000;
const DEFAULT_CACHE_TTL_MS = 300_000;

export interface CimdResolveOptions {
  /** Allow http://localhost or http://127.0.0.1 for local development & tests. */
  allowLocalhost?: boolean;
  /** Bypass in-memory CIMD cache. */
  bypassCache?: boolean;
  /** Custom fetch implementation for unit tests. */
  fetchImpl?: typeof fetch;
  /** Skip DNS lookup (only for deterministic unit tests with custom fetch). */
  skipDnsLookup?: boolean;
}

export interface ResolvedIp {
  address: string;
  family: 4 | 6;
}

export interface ResolvedCimd {
  metadata: CimdMetadata;
  jwks?: { keys: Record<string, unknown>[] };
  domain: string;
  cached: boolean;
}

function isLocalhostHostname(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  return (
    lower === "localhost" ||
    lower === "127.0.0.1" ||
    lower === "::1" ||
    lower === "[::1]"
  );
}

function parseIpv6Words(ip: string): number[] | null {
  const clean = ip.trim().toLowerCase().replace(/^\[|\]$/g, "");
  // Strip IPv6 zone identifier if present (e.g. fe80::1%en0)
  const zoneIdx = clean.indexOf("%");
  const addr = zoneIdx >= 0 ? clean.slice(0, zoneIdx) : clean;
  if (!net.isIPv6(addr)) return null;

  const doubleColonParts = addr.split("::");
  if (doubleColonParts.length > 2) return null;

  const parseSegmentList = (part: string): number[] | null => {
    if (!part) return [];
    const tokens = part.split(":");
    const words: number[] = [];
    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i];
      if (tok.includes(".")) {
        // Embedded IPv4 dotted-quad only valid as the final token
        if (i !== tokens.length - 1 || !net.isIPv4(tok)) return null;
        const octets = tok.split(".").map((n) => Number(n));
        if (octets.length !== 4 || octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
          return null;
        }
        words.push((octets[0] << 8) | octets[1], (octets[2] << 8) | octets[3]);
      } else {
        if (!/^[0-9a-f]{1,4}$/.test(tok)) return null;
        words.push(parseInt(tok, 16));
      }
    }
    return words;
  };

  if (doubleColonParts.length === 1) {
    const words = parseSegmentList(doubleColonParts[0]);
    return words && words.length === 8 ? words : null;
  }

  const left = parseSegmentList(doubleColonParts[0]);
  const right = parseSegmentList(doubleColonParts[1]);
  if (!left || !right) return null;
  const missing = 8 - (left.length + right.length);
  if (missing < 1) return null;
  return [...left, ...new Array<number>(missing).fill(0), ...right];
}

function wordsToIpv4(hi: number, lo: number): string {
  return `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
}

/**
 * Checks whether an IPv4 or IPv6 address belongs to a loopback, private,
 * link-local, cloud metadata, or otherwise non-public address range (SSRF defense).
 */
export function isPrivateOrReservedIp(ip: string): boolean {
  const trimmed = ip.trim().toLowerCase().replace(/^\[|\]$/g, "");

  if (net.isIPv4(trimmed)) {
    const parts = trimmed.split(".").map((n) => Number(n));
    if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n))) {
      return true;
    }
    const [a, b] = parts;
    if (a === 0) return true; // 0.0.0.0/8
    if (a === 10) return true; // 10.0.0.0/8
    if (a === 127) return true; // 127.0.0.0/8 loopback
    if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local & cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
    if (a === 192 && b === 168) return true; // 192.168.0.0/16
    if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
    if (a >= 224) return true; // multicast + reserved
    return false;
  }

  const words = parseIpv6Words(trimmed);
  if (words) {
    const allFirst5Zero =
      words[0] === 0 &&
      words[1] === 0 &&
      words[2] === 0 &&
      words[3] === 0 &&
      words[4] === 0;

    // Unspecified (::) and loopback (::1)
    if (allFirst5Zero && words[5] === 0 && words[6] === 0 && (words[7] === 0 || words[7] === 1)) {
      return true;
    }

    // IPv4-mapped IPv6 (::ffff:0:0/96) — handles BOTH dotted-quad and hex-normalized forms
    // such as ::ffff:169.254.169.254 and ::ffff:a9fe:a9fe
    if (allFirst5Zero && words[5] === 0xffff) {
      return isPrivateOrReservedIp(wordsToIpv4(words[6], words[7]));
    }

    // IPv4-translated (::ffff:0:0:0/96) & deprecated IPv4-compatible (::/96)
    if (
      (words[0] === 0 && words[1] === 0 && words[2] === 0 && words[3] === 0 && words[4] === 0xffff && words[5] === 0) ||
      (allFirst5Zero && words[5] === 0)
    ) {
      return isPrivateOrReservedIp(wordsToIpv4(words[6], words[7]));
    }

    // NAT64 well-known & local-use prefixes (64:ff9b::/96, 64:ff9b:1::/48)
    if (
      words[0] === 0x0064 &&
      words[1] === 0xff9b &&
      ((words[2] === 0 && words[3] === 0 && words[4] === 0 && words[5] === 0) ||
        words[2] === 0x0001)
    ) {
      return isPrivateOrReservedIp(wordsToIpv4(words[6], words[7]));
    }

    // 6to4 (2002::/16) — inspect embedded IPv4 address
    if (words[0] === 0x2002) {
      return isPrivateOrReservedIp(wordsToIpv4(words[1], words[2]));
    }

    // ULA fc00::/7
    if ((words[0] & 0xfe00) === 0xfc00) return true;
    // Link-local fe80::/10 & deprecated site-local fec0::/10
    if ((words[0] & 0xffc0) === 0xfe80 || (words[0] & 0xffc0) === 0xfec0) return true;
    // Multicast ff00::/8
    if ((words[0] & 0xff00) === 0xff00) return true;
    // Discard-only 100::/64
    if (words[0] === 0x0100 && words[1] === 0 && words[2] === 0 && words[3] === 0) return true;
    // Documentation 2001:db8::/32 & Teredo 2001::/32
    if (words[0] === 0x2001 && (words[1] === 0x0db8 || words[1] === 0x0000)) return true;

    return false;
  }

  // Anything unparseable is treated as unsafe
  return true;
}

/**
 * Validates a CIMD URL (or JWKS URL) against OAuth CIMD rules and SSRF rules.
 * Returns pre-validated `resolvedIps` so callers can pin outbound sockets via `pinnedFetch`
 * and eliminate DNS-rebinding TOCTOU vulnerabilities.
 */
export async function validateCimdUrl(
  rawUrl: string,
  options: CimdResolveOptions = {},
  requireNonRootPath = true
): Promise<
  | { ok: true; url: URL; domain: string; resolvedIps?: ResolvedIp[] }
  | { ok: false; error: string }
> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { ok: false, error: `Invalid CIMD URL '${rawUrl}'` };
  }

  if (parsed.username || parsed.password) {
    return { ok: false, error: "CIMD URL must not contain credentials" };
  }
  if (parsed.hash) {
    return { ok: false, error: "CIMD URL must not contain a fragment" };
  }
  if (requireNonRootPath && (!parsed.pathname || parsed.pathname === "/")) {
    return {
      ok: false,
      error:
        "CIMD client_id URL must include a non-root path (e.g. /.well-known/oauth-client-metadata.json)",
    };
  }

  const envAllowLocal = process.env.CIMD_ALLOW_LOCALHOST;
  const allowLocal =
    options.allowLocalhost ??
    (envAllowLocal !== undefined
      ? envAllowLocal === "true"
      : process.env.NODE_ENV !== "production");
  const isLocal = isLocalhostHostname(parsed.hostname);

  if (parsed.protocol !== "https:") {
    if (!(allowLocal && isLocal && parsed.protocol === "http:")) {
      return {
        ok: false,
        error: `CIMD URL must use https:// (got '${parsed.protocol}')`,
      };
    }
  }

  let resolvedIps: ResolvedIp[] | undefined;
  const bareHost = parsed.hostname.replace(/^\[|\]$/g, "");
  const ipFamily = net.isIP(bareHost);
  if (ipFamily === 4 || ipFamily === 6) {
    if (!(allowLocal && isLocal) && isPrivateOrReservedIp(bareHost)) {
      return {
        ok: false,
        error: `SSRF blocked: CIMD URL targets private/reserved IP '${bareHost}'`,
      };
    }
    resolvedIps = [{ address: bareHost, family: ipFamily }];
  } else if (!options.skipDnsLookup && !(allowLocal && isLocal)) {
    try {
      const addresses = await dns.lookup(bareHost, { all: true });
      if (addresses.length === 0) {
        return {
          ok: false,
          error: `DNS lookup returned no addresses for '${bareHost}'`,
        };
      }
      const validated: ResolvedIp[] = [];
      for (const addr of addresses) {
        if (isPrivateOrReservedIp(addr.address)) {
          return {
            ok: false,
            error: `SSRF blocked: '${bareHost}' resolved to private/reserved IP '${addr.address}'`,
          };
        }
        const fam = addr.family === 6 ? 6 : 4;
        validated.push({ address: addr.address, family: fam });
      }
      resolvedIps = validated;
    } catch (err) {
      const msg = err instanceof Error ? err.message : "DNS resolution failed";
      return {
        ok: false,
        error: `Failed to resolve CIMD host '${bareHost}': ${msg}`,
      };
    }
  }

  return {
    ok: true,
    url: parsed,
    domain: parsed.host,
    ...(resolvedIps ? { resolvedIps } : {}),
  };
}

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

function isAbortErrorReason(reason: unknown): Error {
  if (reason instanceof Error) return reason;
  return new DOMException(
    typeof reason === "string" && reason ? reason : "The operation was aborted.",
    "AbortError"
  );
}

/**
 * DNS-pinning `fetch`-compatible helper built directly on Node's `node:http` & `node:https`.
 * Forces the underlying socket `lookup` callback to return ONLY pre-validated IP addresses,
 * sets TLS SNI `servername` and HTTP `Host` header, refuses redirects when `redirect: "error"`,
 * and enforces cancellation/timeouts via `AbortSignal` across both connection and body streaming.
 */
export async function pinnedFetch(
  url: string,
  init: RequestInit & { signal?: AbortSignal } = {},
  resolvedIps?: ResolvedIp[]
): Promise<Response> {
  if (!resolvedIps || resolvedIps.length === 0) {
    return fetch(url, init);
  }

  const parsed = new URL(url);
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new TypeError(`Unsupported protocol '${parsed.protocol}' in pinnedFetch`);
  }

  const signal = init.signal ?? undefined;
  if (signal?.aborted) {
    throw isAbortErrorReason(signal.reason);
  }

  const reqHeaders = new Headers(init.headers);
  const nodeHeaders: Record<string, string> = {};
  reqHeaders.forEach((value, key) => {
    nodeHeaders[key] = value;
  });
  if (!reqHeaders.has("host")) {
    nodeHeaders["host"] = parsed.host;
  }

  let bodyBuf: Buffer | undefined;
  if (init.body !== undefined && init.body !== null) {
    if (typeof init.body === "string") {
      bodyBuf = Buffer.from(init.body, "utf8");
    } else if (Buffer.isBuffer(init.body)) {
      bodyBuf = init.body;
    } else if (init.body instanceof Uint8Array) {
      bodyBuf = Buffer.from(
        init.body.buffer,
        init.body.byteOffset,
        init.body.byteLength
      );
    } else if (init.body instanceof ArrayBuffer) {
      bodyBuf = Buffer.from(init.body);
    } else if (init.body instanceof URLSearchParams) {
      bodyBuf = Buffer.from(init.body.toString(), "utf8");
    } else {
      throw new TypeError("pinnedFetch does not support this RequestInit.body type");
    }
    if (bodyBuf && !reqHeaders.has("content-length")) {
      nodeHeaders["content-length"] = String(bodyBuf.byteLength);
    }
  }

  const pinnedList = resolvedIps.map((ip) => ({
    address: ip.address,
    family: ip.family,
  }));
  const primary = pinnedList[0];

  const customLookup: NonNullable<http.RequestOptions["lookup"]> = (
    _hostname,
    lookupOpts,
    cb
  ) => {
    const callback = typeof lookupOpts === "function" ? lookupOpts : cb;
    const opts =
      typeof lookupOpts === "object" && lookupOpts !== null ? lookupOpts : {};
    if (opts.all) {
      (
        callback as (
          err: NodeJS.ErrnoException | null,
          addresses: Array<{ address: string; family: number }>
        ) => void
      )(null, pinnedList);
    } else {
      (
        callback as (
          err: NodeJS.ErrnoException | null,
          address: string,
          family: number
        ) => void
      )(null, primary.address, primary.family);
    }
  };

  const bareHostname = parsed.hostname.replace(/^\[|\]$/g, "");
  const isHttps = parsed.protocol === "https:";
  const port = parsed.port ? Number(parsed.port) : isHttps ? 443 : 80;
  const path = `${parsed.pathname || "/"}${parsed.search}`;

  return new Promise<Response>((resolve, reject) => {
    let settled = false;
    const fail = (err: unknown) => {
      if (settled) return;
      settled = true;
      cleanupReqAbort();
      reject(err);
    };

    const baseOpts: http.RequestOptions = {
      protocol: parsed.protocol,
      hostname: bareHostname,
      port,
      path,
      method: (init.method ?? "GET").toUpperCase(),
      headers: nodeHeaders,
      lookup: customLookup,
      agent: false,
    };

    const req = isHttps
      ? https.request({
          ...baseOpts,
          ...(net.isIP(bareHostname) ? {} : { servername: bareHostname }),
        })
      : http.request(baseOpts);

    const onReqAbort = () => {
      const reason = isAbortErrorReason(signal?.reason);
      req.destroy(reason);
      fail(reason);
    };

    const cleanupReqAbort = () => {
      signal?.removeEventListener("abort", onReqAbort);
    };

    if (signal) {
      signal.addEventListener("abort", onReqAbort, { once: true });
    }

    req.on("error", (err) => {
      fail(err);
    });

    req.on("response", (res) => {
      if (settled) {
        res.destroy();
        return;
      }

      const status = res.statusCode ?? 500;
      if (init.redirect === "error" && REDIRECT_STATUSES.has(status)) {
        res.destroy();
        fail(
          new TypeError(
            `Redirect blocked (HTTP ${status}) while fetching '${url}'`
          )
        );
        return;
      }

      const resHeaders = new Headers();
      for (const [k, v] of Object.entries(res.headers)) {
        if (v === undefined) continue;
        if (Array.isArray(v)) {
          for (const item of v) resHeaders.append(k, item);
        } else {
          resHeaders.set(k, v);
        }
      }

      settled = true;
      cleanupReqAbort();

      if (status === 204 || status === 205 || status === 304) {
        res.resume();
        resolve(
          new Response(null, {
            status,
            statusText: res.statusMessage ?? "",
            headers: resHeaders,
          })
        );
        return;
      }

      let bodyCleanup = () => {};
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          const onData = (chunk: Buffer | string) => {
            const buf = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
            controller.enqueue(
              new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength)
            );
          };
          const onEnd = () => {
            bodyCleanup();
            try {
              controller.close();
            } catch {
              // stream already closed or errored
            }
          };
          const onError = (err: Error) => {
            bodyCleanup();
            try {
              controller.error(err);
            } catch {
              // stream already closed or errored
            }
          };
          const onBodyAbort = () => {
            const reason = isAbortErrorReason(signal?.reason);
            res.destroy(reason);
            try {
              controller.error(reason);
            } catch {
              // stream already closed or errored
            }
          };

          bodyCleanup = () => {
            signal?.removeEventListener("abort", onBodyAbort);
            res.off("data", onData);
            res.off("end", onEnd);
            res.off("error", onError);
          };

          if (signal) {
            if (signal.aborted) {
              onBodyAbort();
              return;
            }
            signal.addEventListener("abort", onBodyAbort, { once: true });
          }

          res.on("data", onData);
          res.once("end", onEnd);
          res.once("error", onError);
        },
        cancel() {
          bodyCleanup();
          res.destroy();
        },
      });

      resolve(
        new Response(stream, {
          status,
          statusText: res.statusMessage ?? "",
          headers: resHeaders,
        })
      );
    });

    if (bodyBuf && bodyBuf.byteLength > 0) {
      req.end(bodyBuf);
    } else {
      req.end();
    }
  });
}

function parseCacheTtlMs(cacheControl: string | null): number {
  if (!cacheControl) return DEFAULT_CACHE_TTL_MS;
  const match = /max-age=(\d+)/i.exec(cacheControl);
  if (!match) return DEFAULT_CACHE_TTL_MS;
  const seconds = Number(match[1]);
  if (!Number.isFinite(seconds)) return DEFAULT_CACHE_TTL_MS;
  return Math.min(MAX_CACHE_TTL_MS, Math.max(MIN_CACHE_TTL_MS, seconds * 1000));
}

async function readBoundedText(res: Response, maxBytes: number): Promise<string> {
  const contentLength = res.headers.get("content-length");
  if (contentLength && Number(contentLength) > maxBytes) {
    throw new Error(`Response exceeds maximum size of ${maxBytes} bytes`);
  }

  if (!res.body) {
    const text = await res.text();
    if (Buffer.byteLength(text, "utf8") > maxBytes) {
      throw new Error(`Response exceeds maximum size of ${maxBytes} bytes`);
    }
    return text;
  }

  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new Error(`Response exceeds maximum size of ${maxBytes} bytes`);
      }
      chunks.push(value);
    }
  }

  return Buffer.concat(chunks.map((c) => Buffer.from(c))).toString("utf8");
}

async function safeFetchJson(
  url: string,
  options: CimdResolveOptions,
  resolvedIps?: ResolvedIp[]
): Promise<{ data: unknown; ttlMs: number }> {
  const reqInit: RequestInit & { signal?: AbortSignal } = {
    method: "GET",
    headers: {
      Accept: "application/json",
      "User-Agent": "agent-passport-authority/1.0 (CIMD)",
    },
    redirect: "error",
    signal: AbortSignal.timeout(CIMD_TIMEOUT_MS),
  };

  const res = options.fetchImpl
    ? await options.fetchImpl(url, reqInit)
    : resolvedIps && resolvedIps.length > 0
      ? await pinnedFetch(url, reqInit, resolvedIps)
      : await fetch(url, reqInit);

  if (!res.ok) {
    throw new Error(`HTTP ${res.status} fetching '${url}'`);
  }

  const contentType = (res.headers.get("content-type") ?? "").toLowerCase();
  if (
    !contentType.includes("application/json") &&
    !contentType.includes("+json")
  ) {
    throw new Error(
      `Invalid Content-Type '${contentType || "missing"}' (expected application/json)`
    );
  }

  const text = await readBoundedText(res, CIMD_MAX_BYTES);
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error("CIMD document is not valid JSON");
  }

  return { data, ttlMs: parseCacheTtlMs(res.headers.get("cache-control")) };
}

function isAllowedRedirectUri(uri: string): boolean {
  try {
    const u = new URL(uri);
    if (u.hash) return false;
    if (u.protocol === "https:") return true;
    if (u.protocol === "http:" && isLocalhostHostname(u.hostname)) return true;
    return false;
  } catch {
    return false;
  }
}

/**
 * Resolves, validates, and caches an OAuth Client ID Metadata Document (CIMD).
 * Enforces HTTPS/SSRF protection, exact `doc.client_id === clientId` binding,
 * redirect URI safety, and optional JWKS resolution for `private_key_jwt`.
 */
export async function resolveCimdDocument(
  clientId: string,
  options: CimdResolveOptions = {}
): Promise<ResolvedCimd> {
  const check = await validateCimdUrl(clientId, options, true);
  if (!check.ok) {
    throw new Error(check.error);
  }

  const cache = getOAuthStore().cimdCache;
  const now = Date.now();
  if (!options.bypassCache) {
    const cached = cache.get(clientId);
    if (cached && now < cached.expires_at) {
      return {
        metadata: cached.metadata,
        jwks: cached.jwks,
        domain: check.domain,
        cached: true,
      };
    }
  }

  const { data, ttlMs } = await safeFetchJson(
    clientId,
    options,
    check.resolvedIps
  );
  const parsed = CimdMetadataSchema.safeParse(data);
  if (!parsed.success) {
    throw new Error(
      `Invalid CIMD metadata schema: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`
    );
  }

  const metadata = parsed.data;

  // Core CIMD binding invariant: document's client_id MUST match its exact HTTPS URL
  if (metadata.client_id !== clientId) {
    throw new Error(
      `CIMD binding mismatch: document client_id '${metadata.client_id}' !== fetched URL '${clientId}'`
    );
  }

  for (const uri of metadata.redirect_uris) {
    if (!isAllowedRedirectUri(uri)) {
      throw new Error(
        `Unsafe redirect_uri '${uri}' in CIMD (must be https:// or http://localhost)`
      );
    }
  }

  let jwks: { keys: Record<string, unknown>[] } | undefined = metadata.jwks;
  if (metadata.jwks_uri) {
    const jwksCheck = await validateCimdUrl(metadata.jwks_uri, options, false);
    if (!jwksCheck.ok) {
      throw new Error(`Invalid CIMD jwks_uri: ${jwksCheck.error}`);
    }
    const { data: jwksData } = await safeFetchJson(
      metadata.jwks_uri,
      options,
      jwksCheck.resolvedIps
    );
    if (
      !jwksData ||
      typeof jwksData !== "object" ||
      !Array.isArray((jwksData as { keys?: unknown }).keys)
    ) {
      throw new Error("CIMD jwks_uri did not return a valid JWKS { keys: [] }");
    }
    jwks = {
      keys: (jwksData as { keys: Record<string, unknown>[] }).keys,
    };
  }

  if (
    metadata.token_endpoint_auth_method === "private_key_jwt" &&
    (!jwks || jwks.keys.length === 0)
  ) {
    throw new Error(
      "CIMD declares token_endpoint_auth_method='private_key_jwt' but provides no public keys (jwks or jwks_uri)"
    );
  }

  cache.set(clientId, {
    metadata,
    jwks,
    fetched_at: now,
    expires_at: now + ttlMs,
  });

  return {
    metadata,
    jwks,
    domain: check.domain,
    cached: false,
  };
}

/**
 * Exports a registered agent's base64 SPKI Ed25519 pubkey as a standard RFC 8037 JWK.
 */
export function exportAgentPublicJwk(
  agent: Pick<AgentProfile, "agent_id" | "pubkey">
): Record<string, unknown> {
  const keyObj = agent.pubkey.includes("BEGIN PUBLIC KEY")
    ? crypto.createPublicKey({ key: agent.pubkey, format: "pem" })
    : crypto.createPublicKey({
        key: Buffer.from(agent.pubkey, "base64"),
        format: "der",
        type: "spki",
      });

  const jwk = keyObj.export({ format: "jwk" }) as Record<string, unknown>;
  return {
    ...jwk,
    kid: `agent-${agent.agent_id}-ed25519`,
    use: "sig",
    alg: "EdDSA",
  };
}

/**
 * Extracts a base64 DER SPKI Ed25519 public key from a CIMD JWKS if an Ed25519 key is present.
 */
export function extractEd25519PubkeyFromJwks(jwks?: {
  keys: Record<string, unknown>[];
}): string | undefined {
  if (!jwks) return undefined;
  for (const key of jwks.keys) {
    if (key.kty === "OKP" && key.crv === "Ed25519" && typeof key.x === "string") {
      try {
        const keyObj = crypto.createPublicKey({
          key: key as crypto.JsonWebKey,
          format: "jwk",
        });
        const spki = keyObj.export({ type: "spki", format: "der" }) as Buffer;
        return spki.toString("base64");
      } catch {
        continue;
      }
    }
  }
  return undefined;
}

/**
 * Builds a spec-compliant CIMD JSON document for a registered local agent
 * so local agents can authenticate via standard MCP OAuth 2.1 + CIMD.
 */
export function buildAgentCimdDocument(
  agent: AgentProfile,
  baseUrl: string
): CimdMetadata {
  const origin = baseUrl.replace(/\/$/, "");
  const clientId = `${origin}/api/agents/${encodeURIComponent(agent.agent_id)}/client-metadata.json`;
  return {
    client_id: clientId,
    client_name: agent.display_name,
    client_uri: origin,
    redirect_uris: [
      `${origin}/oauth/callback`,
      "http://localhost:3000/oauth/callback",
      "http://127.0.0.1:3000/oauth/callback",
    ],
    grant_types: ["authorization_code"],
    response_types: ["code"],
    token_endpoint_auth_method: "private_key_jwt",
    jwks_uri: `${origin}/api/agents/${encodeURIComponent(agent.agent_id)}/jwks.json`,
    scope: agent.ceiling_scope.actions.join(" "),
    x_agent_passport: {
      requested_role: agent.role_id,
      requested_scope: agent.ceiling_scope,
    },
  };
}

function decodeBase64UrlJson(segment: string): Record<string, unknown> {
  const raw = Buffer.from(segment, "base64url").toString("utf8");
  const parsed = JSON.parse(raw);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("JWT segment is not a JSON object");
  }
  return parsed as Record<string, unknown>;
}

/**
 * Verifies an RFC 7523 `private_key_jwt` client assertion against a CIMD's JWKS.
 * Supports EdDSA (Ed25519), ES256, and RS256 using Node's built-in crypto.
 */
export function verifyClientAssertionJwt(input: {
  assertion: string;
  expectedClientId: string;
  expectedAudience: string;
  jwks?: { keys: Record<string, unknown>[] };
}): { ok: boolean; reason?: string } {
  const parts = input.assertion.split(".");
  if (parts.length !== 3) {
    return { ok: false, reason: "Malformed client_assertion JWT" };
  }

  const [headerB64, payloadB64, sigB64] = parts;
  let header: Record<string, unknown>;
  let payload: Record<string, unknown>;
  try {
    header = decodeBase64UrlJson(headerB64);
    payload = decodeBase64UrlJson(payloadB64);
  } catch {
    return { ok: false, reason: "Failed to decode client_assertion JWT" };
  }

  if (payload.iss !== input.expectedClientId) {
    return { ok: false, reason: "client_assertion 'iss' does not match client_id" };
  }
  if (payload.sub !== input.expectedClientId) {
    return { ok: false, reason: "client_assertion 'sub' does not match client_id" };
  }

  const aud = payload.aud;
  const audMatches =
    typeof aud === "string"
      ? aud === input.expectedAudience
      : Array.isArray(aud) && aud.includes(input.expectedAudience);
  if (!audMatches) {
    return {
      ok: false,
      reason: `client_assertion 'aud' does not match token endpoint '${input.expectedAudience}'`,
    };
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (typeof payload.exp !== "number" || payload.exp <= nowSec) {
    return { ok: false, reason: "client_assertion is expired" };
  }
  if (typeof payload.jti !== "string" || !payload.jti.trim()) {
    return { ok: false, reason: "client_assertion requires a unique 'jti' claim" };
  }

  const keys = input.jwks?.keys ?? [];
  if (keys.length === 0) {
    return { ok: false, reason: "No public keys available in CIMD JWKS" };
  }

  const kid = typeof header.kid === "string" ? header.kid : undefined;
  const candidateKeys = kid
    ? keys.filter((k) => k.kid === kid)
    : keys;
  const keysToTry = candidateKeys.length > 0 ? candidateKeys : keys;

  const signingInput = Buffer.from(`${headerB64}.${payloadB64}`, "utf8");
  const signature = Buffer.from(sigB64, "base64url");
  const alg = typeof header.alg === "string" ? header.alg : "EdDSA";

  let verified = false;
  for (const jwk of keysToTry) {
    try {
      const pubKey = crypto.createPublicKey({
        key: jwk as crypto.JsonWebKey,
        format: "jwk",
      });
      if (alg === "EdDSA") {
        if (crypto.verify(null, signingInput, pubKey, signature)) {
          verified = true;
          break;
        }
      } else if (alg === "ES256") {
        if (
          crypto.verify(
            "sha256",
            signingInput,
            { key: pubKey, dsaEncoding: "ieee-p1363" },
            signature
          )
        ) {
          verified = true;
          break;
        }
      } else if (alg === "RS256") {
        if (crypto.verify("sha256", signingInput, pubKey, signature)) {
          verified = true;
          break;
        }
      }
    } catch {
      continue;
    }
  }

  if (!verified) {
    return { ok: false, reason: "Invalid client_assertion cryptographic signature" };
  }

  // Consume JTI to prevent assertion replay
  const nonceCheck = consumeNonce(`jwt_jti:${payload.jti}`);
  if (!nonceCheck.ok) {
    return { ok: false, reason: nonceCheck.reason };
  }

  return { ok: true };
}

/**
 * Helper to create a signed EdDSA `private_key_jwt` assertion using a base64 PKCS8 Ed25519 privkey.
 */
export function signClientAssertionJwt(input: {
  clientId: string;
  audience: string;
  privkey: string;
  kid?: string;
  ttlSeconds?: number;
}): string {
  const nowSec = Math.floor(Date.now() / 1000);
  const header: Record<string, unknown> = {
    alg: "EdDSA",
    typ: "JWT",
    ...(input.kid ? { kid: input.kid } : {}),
  };
  const payload = {
    iss: input.clientId,
    sub: input.clientId,
    aud: input.audience,
    iat: nowSec,
    exp: nowSec + (input.ttlSeconds ?? 120),
    jti: crypto.randomUUID(),
  };

  const headerB64 = Buffer.from(JSON.stringify(header)).toString("base64url");
  const payloadB64 = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const signingInput = Buffer.from(`${headerB64}.${payloadB64}`, "utf8");

  const keyObj = input.privkey.includes("BEGIN PRIVATE KEY")
    ? crypto.createPrivateKey({ key: input.privkey, format: "pem" })
    : crypto.createPrivateKey({
        key: Buffer.from(input.privkey, "base64"),
        format: "der",
        type: "pkcs8",
      });

  const sig = crypto.sign(null, signingInput, keyObj);
  return `${headerB64}.${payloadB64}.${sig.toString("base64url")}`;
}
