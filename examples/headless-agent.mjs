/**
 * Example: Headless External Agent (Grok / Muse / Duet / CLI / Python parity)
 *
 * Connects to the Agent Passport Authority over HTTP only: no raw GitHub/Pagos
 * keys, no UI, no dependencies.
 *
 *   PASSPORT_AUTHORITY_URL  default http://localhost:3000
 *   MUSE_PRIVKEY            base64 PKCS8 DER Ed25519 key, the same value the server uses for muse
 *
 * Run while `npm run dev` is running:
 *   node examples/headless-agent.mjs
 */
import { createPrivateKey, randomUUID, sign } from "node:crypto";

const AUTHORITY_URL = (process.env.PASSPORT_AUTHORITY_URL || "http://localhost:3000").replace(/\/$/, "");
const REPO = "TobiasPerry/agent_passport";

// Must match signRequest in packages/core/src/crypto/passport.ts:
// canonical JSON (sorted keys, undefined dropped) without request_signature
// and without any passport `status` (every level of parent_passport).
function canonical(v) {
  if (Array.isArray(v)) return `[${v.map((x) => canonical(x ?? null)).join(",")}]`;
  if (v && typeof v === "object") {
    return `{${Object.keys(v)
      .filter((k) => v[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(v);
}

function stripStatus(p) {
  if (!p) return p;
  const { status, parent_passport, ...rest } = p;
  return parent_passport ? { ...rest, parent_passport: stripStatus(parent_passport) } : rest;
}

function signRequest(payload, privkeyB64) {
  // A fresh nonce and time, so nobody who copies this request can send it again.
  const request = { ...payload, nonce: randomUUID(), request_timestamp: Date.now() };
  const key = createPrivateKey({ key: Buffer.from(privkeyB64, "base64"), format: "der", type: "pkcs8" });
  const text = canonical({ ...request, passport: stripStatus(request.passport) });
  return { ...request, request_signature: sign(null, Buffer.from(text), key).toString("base64") };
}

async function post(path, body) {
  const res = await fetch(`${AUTHORITY_URL}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return { res, data: await res.json() };
}

async function main() {
  console.log(`Connecting headless agent 'muse' to ${AUTHORITY_URL}...`);

  const privkey = process.env.MUSE_PRIVKEY;
  if (!privkey) {
    console.log(
      "\nMUSE_PRIVKEY is not set, and every request has to be signed.\n" +
        "Generate one with:\n" +
        `  node -e "const {generateKeyPairSync:g}=require('node:crypto');const k=g('ed25519');` +
        `console.log('priv',k.privateKey.export({format:'der',type:'pkcs8'}).toString('base64'));` +
        `console.log('pub ',k.publicKey.export({format:'der',type:'spki'}).toString('base64'))"\n` +
        "The server must use the same value as muse's private key (and the matching public key),\n" +
        "then rerun with MUSE_PRIVKEY=<priv>."
    );
    return;
  }

  const { res: reqRes, data: reqData } = await post(
    "/api/passports/request",
    signRequest({ agent_id: "muse", task: `Create a bug report issue in ${REPO}`, ttl_seconds: 600 }, privkey)
  );
  if (!reqRes.ok) {
    console.error(`Passport request failed (${reqRes.status}):`, reqData.error ?? reqData);
    process.exit(1);
  }
  const { passport } = reqData;
  console.log(`1) Passport ${passport.passport_id} scope:`, JSON.stringify(passport.scope));

  const payload = JSON.parse(
    JSON.stringify({
      passport,
      provider: "github",
      action: "github:create_issue",
      resource: REPO,
      params: {
        title: "Bug report: flaky CI integration test",
        body: "Filed headlessly by muse through the Agent Passport Authority.",
      },
    })
  );

  const { res, data } = await post("/api/execute", signRequest(payload, privkey));
  if (!data.trace) {
    console.error(`Execute failed (${res.status}):`, data.error ?? data);
    process.exit(1);
  }
  console.log("2) Verdict:", data.trace.status, data.trace.deterministic.verdict);
  console.log("   Result:", data.execution?.summary ?? data.trace.deterministic.reasons.join("; "));
  console.log("   URL:", data.execution?.external_url ?? "-");
  if (!res.ok || data.trace.status === "BLOCKED") process.exit(1);
}

main().catch((err) => {
  console.error("Headless agent error:", err);
  process.exit(1);
});
