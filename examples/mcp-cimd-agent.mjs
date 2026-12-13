/**
 * End-to-end headless MCP + OAuth 2.1 + CIMD example client.
 *
 * Run with:
 *   CIMD_ALLOW_LOCALHOST=true npm run dev
 *   HUMAN_KEY=<your key> node examples/mcp-cimd-agent.mjs
 */

import crypto from "node:crypto";
import http from "node:http";

const AUTHORITY_URL = (
  process.env.PASSPORT_AUTHORITY_URL || "http://localhost:3000"
).replace(/\/$/, "");
const MCP_URL = `${AUTHORITY_URL}/api/mcp`;

// Approving and revoking need a person. Their key is in HUMAN_KEYS on the server.
const HUMAN = { Authorization: `Bearer ${process.env.HUMAN_KEY ?? ""}` };

// 1. Spin up a tiny local CIMD host for an external AI agent with its own Ed25519 keypair
const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
const publicJwk = {
  ...publicKey.export({ format: "jwk" }),
  kid: "external-agent-key-1",
  use: "sig",
  alg: "EdDSA",
};

function signClientAssertion(clientId, audience) {
  const now = Math.floor(Date.now() / 1000);
  const header = Buffer.from(
    JSON.stringify({ alg: "EdDSA", typ: "JWT", kid: publicJwk.kid })
  ).toString("base64url");
  const payload = Buffer.from(
    JSON.stringify({
      iss: clientId,
      sub: clientId,
      aud: audience,
      iat: now,
      exp: now + 120,
      jti: crypto.randomUUID(),
    })
  ).toString("base64url");
  const sig = crypto
    .sign(null, Buffer.from(`${header}.${payload}`), privateKey)
    .toString("base64url");
  return `${header}.${payload}.${sig}`;
}

const cimdServer = http.createServer((req, res) => {
  const addr = cimdServer.address();
  const base = `http://127.0.0.1:${addr.port}`;
  const clientId = `${base}/.well-known/oauth-client-metadata.json`;

  if (req.url === "/.well-known/oauth-client-metadata.json") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        client_id: clientId,
        client_name: "External CI Bug-Triager Agent",
        client_uri: base,
        redirect_uris: [`${base}/oauth/callback`],
        grant_types: ["authorization_code"],
        response_types: ["code"],
        token_endpoint_auth_method: "private_key_jwt",
        jwks_uri: `${base}/.well-known/jwks.json`,
        scope: "github:read_repo github:create_issue",
        x_agent_passport: {
          requested_role: "bug_triager",
        },
      })
    );
    return;
  }

  if (req.url === "/.well-known/jwks.json") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ keys: [publicJwk] }));
    return;
  }

  res.writeHead(404);
  res.end("Not found");
});

async function main() {
  await new Promise((resolve) => cimdServer.listen(0, "127.0.0.1", resolve));
  const { port } = cimdServer.address();
  const cimdBase = `http://127.0.0.1:${port}`;
  const cimdClientId = `${cimdBase}/.well-known/oauth-client-metadata.json`;
  const redirectUri = `${cimdBase}/oauth/callback`;

  try {
    console.log(`\n[1] Probing MCP Gateway (${MCP_URL}) without a token...`);
    const probe = await fetch(MCP_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }),
    });
    const wwwAuth = probe.headers.get("www-authenticate") || "";
    console.log(`    HTTP ${probe.status} | WWW-Authenticate: ${wwwAuth}`);

    const prmUrl = /resource_metadata="([^"]+)"/i.exec(wwwAuth)?.[1];
    if (!prmUrl) throw new Error("Missing RFC 9728 resource_metadata URL");

    console.log(`\n[2] Discovering RFC 9728 PRM & RFC 8414 Authorization Server...`);
    const prm = await (await fetch(prmUrl)).json();
    const asMeta = await (
      await fetch(`${prm.authorization_servers[0]}/.well-known/oauth-authorization-server`)
    ).json();
    console.log(
      `    Resource: ${prm.resource} | CIMD Supported: ${asMeta.client_id_metadata_document_supported}`
    );

    console.log(`\n[3] Creating PKCE S256 + CIMD authorization request (${cimdClientId})...`);
    const verifier = crypto.randomBytes(32).toString("base64url");
    const challenge = crypto
      .createHash("sha256")
      .update(verifier)
      .digest("base64url");

    const createRes = await fetch(`${AUTHORITY_URL}/api/oauth/authorize`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "create",
        client_id: cimdClientId,
        redirect_uri: redirectUri,
        response_type: "code",
        code_challenge: challenge,
        code_challenge_method: "S256",
        resource: prm.resource,
        scope: "github:read_repo github:create_issue",
        state: "demo-state-123",
      }),
    });
    const pending = await createRes.json();
    if (!createRes.ok) throw new Error(pending.error_description || "create failed");
    console.log(
      `    Verified CIMD client '${pending.client_name}' (auth: ${pending.auth_method})`
    );

    console.log(`\n[4] Simulating Principal Consent approval (role: bug_triager)...`);
    const approveRes = await fetch(`${AUTHORITY_URL}/api/oauth/authorize`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...HUMAN },
      body: JSON.stringify({
        action: "approve",
        request_id: pending.request_id,
        role_id: "bug_triager",
        mandate_intent: "File bug reports on TobiasPerry/agent_passport",
      }),
    });
    const approved = await approveRes.json();
    if (!approveRes.ok) throw new Error(approved.error_description || "approve failed");

    console.log(`\n[5] Exchanging code + PKCE + EdDSA private_key_jwt for MCP Bearer token...`);
    const assertion = signClientAssertion(cimdClientId, asMeta.token_endpoint);
    const tokenForm = new URLSearchParams({
      grant_type: "authorization_code",
      code: approved.code,
      client_id: cimdClientId,
      redirect_uri: redirectUri,
      resource: prm.resource,
      code_verifier: verifier,
      client_assertion_type:
        "urn:ietf:params:oauth:client-assertion-type:jwt-bearer",
      client_assertion: assertion,
    });
    const tokenRes = await fetch(asMeta.token_endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: tokenForm.toString(),
    });
    const tokenData = await tokenRes.json();
    if (!tokenRes.ok) throw new Error(tokenData.error_description || "token failed");
    console.log(
      `    Minted Passport ${tokenData.passport_id} | Agent: ${tokenData.agent_id} | Role: ${tokenData.role_id}`
    );

    const mcpCall = async (method, params) => {
      const res = await fetch(MCP_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${tokenData.access_token}`,
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: Date.now(), method, params }),
      });
      return { status: res.status, body: await res.json() };
    };

    console.log(`\n[6] Calling MCP tools/list (least-privilege filtered)...`);
    const listed = await mcpCall("tools/list", {});
    console.log(
      `    Visible tools: ${listed.body.result.tools.map((t) => t.name).join(", ")}`
    );

    console.log(`\n[7] Calling allowed tool github_create_issue...`);
    const issueRes = await mcpCall("tools/call", {
      name: "github_create_issue",
      arguments: {
        repo: "TobiasPerry/agent_passport",
        title: "Verified CIMD + MCP OAuth 2.1 issue",
        body: "Created via private_key_jwt + PKCE S256 + Ed25519 AgentPassport",
      },
    });
    console.log(`    Result:`, issueRes.body.result.content[0].text);

    console.log(`\n[8] Attempting out-of-role escalation pagos_pay ($50)...`);
    const payRes = await mcpCall("tools/call", {
      name: "pagos_pay",
      arguments: { merchant: "vercel.com", amount_cents: 5000, memo: "Escalation test" },
    });
    console.log(
      `    Blocked (${payRes.body.result._meta.status} in ${payRes.body.result._meta.deterministic_latency_ms}ms):`,
      payRes.body.result.content[0].text
    );

    console.log(`\n[9] Pulling Kill Switch on Passport ${tokenData.passport_id}...`);
    await fetch(`${AUTHORITY_URL}/api/passports/${tokenData.passport_id}/revoke`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...HUMAN },
      body: JSON.stringify({ reason: "CIMD kill-switch test" }),
    });
    const afterRevoke = await mcpCall("tools/list", {});
    console.log(
      `    After Revoke -> HTTP ${afterRevoke.status}:`,
      afterRevoke.body.error?.message
    );
  } finally {
    cimdServer.close();
  }
}

main().catch((err) => {
  console.error("MCP CIMD demo failed:", err);
  process.exit(1);
});
