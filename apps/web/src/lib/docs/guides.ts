import type { DocPage } from "./types";

export const GUIDE_PAGES: DocPage[] = [
  {
    slug: "guides",
    title: "Guides",
    description:
      "End-to-end walkthroughs for connecting Vercel AI SDK loops, MCP OAuth 2.1 + CIMD clients, Git-reviewed .passport manifests, and Postgres storage.",
    sections: [
      {
        id: "available-guides",
        title: "Walkthroughs",
        blocks: [
          {
            type: "list",
            items: [
              [
                { link: "Vercel AI SDK", href: "/docs/guides/vercel-ai-sdk" },
                ": Generate passport-scoped toolsets for ",
                { code: "generateText" },
                " and ",
                { code: "streamText" },
                " with zero raw credentials.",
              ],
              [
                { link: "MCP & OAuth 2.1 CIMD", href: "/docs/guides/mcp-oauth-cimd" },
                ": Connect external MCP clients using RFC 9728 discovery, PKCE S256, and ",
                { code: "private_key_jwt" },
                ".",
              ],
              [
                { link: "Policy as Code (.passport)", href: "/docs/guides/policy-as-code" },
                ": Version roles, spend limits, and agent bindings in Git with security diffs.",
              ],
              [
                { link: "Bring Your Own Postgres", href: "/docs/guides/bring-your-own-postgres" },
                ": Persist authority state in Postgres with AES-256-GCM encryption at rest.",
              ],
            ],
          },
        ],
      },
    ],
    prev: { label: "How it works internally", href: "/docs/internals" },
    next: { label: "Vercel AI SDK", href: "/docs/guides/vercel-ai-sdk" },
  },
  {
    slug: "guides/vercel-ai-sdk",
    title: "Vercel AI SDK",
    description:
      "Drop least-privilege, passport-gated tools directly into any Vercel AI SDK generateText or streamText loop.",
    sections: [
      {
        id: "overview",
        title: "One tool per allowed action",
        blocks: [
          {
            type: "paragraph",
            segments: [
              { code: "createPassportTools(authority, passport)" },
              " inspects ",
              { code: "passport.scope.actions" },
              " and emits one typed AI SDK ",
              { code: "tool()" },
              " per action in the catalog (for example, ",
              { code: "github_create_issue" },
              " or ",
              { code: "pagos_pay" },
              "). Disallowed tools are never even exposed to the model.",
            ],
          },
          {
            type: "code",
            filename: "scripts/ai-triage.ts",
            lang: "ts",
            code: `import { generateText } from "ai";
import { createPassportAuthority } from "@agent-passport/sdk";
import { createPassportTools } from "@agent-passport/sdk/vercel-ai";

const authority = createPassportAuthority({
  url: process.env.PASSPORT_AUTHORITY_URL ?? "http://localhost:3000",
  agentId: "muse",
  privkey: process.env.MUSE_PRIVKEY,
});

const { passport } = await authority.requestPassport({
  task: "Inspect open issues in acme/app and file a concise bug summary",
  ttlSeconds: 600,
});

const tools = createPassportTools(authority, passport);

const result = await generateText({
  model,
  tools,
  prompt:
    "Check open issues in acme/app and file one consolidated timeout report.",
});`,
          },
        ],
      },
      {
        id: "untrusted-context",
        title: "Forwarding untrusted context",
        blocks: [
          {
            type: "paragraph",
            segments: [
              "Every generated tool schema automatically includes an optional ",
              { code: "untrusted_context" },
              " field so the model can pass along external webpages, issue bodies, or Slack threads that motivated a call. Layer 2 evaluates that context alongside remembered read taint before the Vault runs the action.",
            ],
          },
        ],
      },
    ],
    prev: { label: "Guides", href: "/docs/guides" },
    next: { label: "MCP & OAuth 2.1 CIMD", href: "/docs/guides/mcp-oauth-cimd" },
  },
  {
    slug: "guides/mcp-oauth-cimd",
    title: "MCP & OAuth 2.1 CIMD",
    description:
      "Connect external AI agents to the Streamable HTTP MCP Gateway at /api/mcp using RFC 9728 discovery, PKCE S256, and Client ID Metadata Documents.",
    sections: [
      {
        id: "discovery-flow",
        title: "Discovery and handshake",
        blocks: [
          {
            type: "paragraph",
            segments: [
              "Agent Passport ships an OAuth 2.1 + CIMD compliant MCP Gateway at ",
              { code: "/api/mcp" },
              " (protocol ",
              { code: "2025-11-25" },
              "). Clients never pre-register static secrets; instead, their ",
              { code: "client_id" },
              " is an HTTPS metadata URL hosting their public JWKS.",
            ],
          },
          {
            type: "steps",
            steps: [
              {
                lead: [
                  "Discover the Protected Resource Metadata (RFC 9728) and Authorization Server Metadata (RFC 8414) using ",
                  { code: "@agent-passport/sdk/mcp-cimd" },
                  ":",
                ],
                code: {
                  filename: "scripts/mcp-client.ts",
                  lang: "ts",
                  code: `import {
  discoverMcpAuth,
  createPkcePair,
  buildCimdAuthorizeUrl,
  exchangeCodeForMcpToken,
} from "@agent-passport/sdk/mcp-cimd";

const auth = await discoverMcpAuth("http://localhost:3000/api/mcp");
const pkce = createPkcePair();

const consentUrl = buildCimdAuthorizeUrl({
  authorizationEndpoint: auth.authorizationEndpoint,
  cimdClientId: "https://agent.example/.well-known/oauth-client-metadata.json",
  redirectUri: "https://agent.example/oauth/callback",
  resource: auth.resource,
  pkce,
  scope: "github:read_repo github:create_issue",
});`,
                },
              },
              {
                lead: [
                  "After the human principal approves consent (and selects a role), exchange the authorization code + PKCE verifier (plus optional EdDSA ",
                  { code: "private_key_jwt" },
                  ") for a Passport-backed MCP Bearer token:",
                ],
                code: {
                  filename: "scripts/mcp-exchange.ts",
                  lang: "ts",
                  code: `const token = await exchangeCodeForMcpToken({
  tokenEndpoint: auth.tokenEndpoint,
  code: authorizationCode,
  cimdClientId: "https://agent.example/.well-known/oauth-client-metadata.json",
  redirectUri: "https://agent.example/oauth/callback",
  resource: auth.resource,
  codeVerifier: pkce.verifier,
});

// token.access_token is bound to token.passport_id and filtered by role`,
                },
              },
              {
                lead: [
                  "Run the complete end-to-end local CIMD + MCP script included in the repository:",
                ],
                code: {
                  filename: "terminal",
                  lang: "bash",
                  code: `CIMD_ALLOW_LOCALHOST=true npm run dev
HUMAN_KEY=<key> node examples/mcp-cimd-agent.mjs`,
                },
              },
            ],
          },
        ],
      },
      {
        id: "least-privilege-tools",
        title: "Least-privilege tools/list",
        blocks: [
          {
            type: "paragraph",
            segments: [
              "When an MCP client calls ",
              { code: "tools/list" },
              ", the gateway returns only the tools permitted by its bound passport. Attempting to invoke an out-of-scope tool (such as ",
              { code: "pagos_pay" },
              " from a ",
              { code: "bug_triager" },
              " role) is rejected by Layer 1 in under 1ms and logged to the Travel Log.",
            ],
          },
        ],
      },
    ],
    prev: { label: "Vercel AI SDK", href: "/docs/guides/vercel-ai-sdk" },
    next: { label: "Policy as Code (.passport)", href: "/docs/guides/policy-as-code" },
  },
  {
    slug: "guides/policy-as-code",
    title: "Policy as Code (.passport)",
    description:
      "Review agent roles, spend caps, and resource boundaries in Git pull requests with zero-secret .passport YAML manifests.",
    sections: [
      {
        id: "manifest-format",
        title: "Zero-secret manifest format",
        blocks: [
          {
            type: "paragraph",
            segments: [
              "An ",
              { code: "agent.passport" },
              " file declares roles, autonomy ceilings, spend limits, and agent bindings in plain YAML. Raw credentials never appear in the file—they remain sealed in the Vault.",
            ],
          },
          {
            type: "code",
            filename: "examples/agent.passport",
            lang: "yaml",
            code: `version: 1
authority: http://localhost:3000

roles:
  ci_triage_bot:
    display_name: CI Triage Bot
    description: Reads repository state and creates bug issues ($0 spend).
    autonomy: L3_AUTONOMOUS
    can_delegate: [observer]
    max_delegation_depth: 1
    max_ttl: 15m
    semantic_risk_threshold: 50
    scope:
      providers: [github, mcp]
      actions: [github:read_repo, github:create_issue, mcp:linear:*]
      resources: [acme/app, linear]
      max_spend: $0
      max_calls: 10

  cloud_ops_buyer:
    display_name: Cloud Ops Buyer
    description: Covers burst CI compute up to $150 with human approval above $75.
    autonomy: L3_AUTONOMOUS
    can_delegate: []
    max_delegation_depth: 0
    max_ttl: 30m
    scope:
      providers: [pagos]
      actions: [pagos:pay]
      resources: [vercel.com]
      max_spend: $150
      human_approval_above: $75

agents:
  duet:
    role: ci_triage_bot`,
          },
        ],
      },
      {
        id: "diff-and-sync",
        title: "Security diff before syncing",
        blocks: [
          {
            type: "paragraph",
            segments: [
              "Before applying a manifest, ",
              { code: "passport-cli.mjs diff" },
              " classifies every role or spend change by risk level. High-risk escalations (such as raising spend caps or enabling new write actions) return HTTP ",
              { code: "409" },
              " on sync unless explicitly acknowledged with ",
              { code: "--yes" },
              ".",
            ],
          },
          {
            type: "code",
            filename: "terminal",
            lang: "bash",
            code: `HUMAN_KEY=$HUMAN_KEY node examples/passport-cli.mjs diff examples/agent.passport
HUMAN_KEY=$HUMAN_KEY node examples/passport-cli.mjs sync examples/agent.passport --yes`,
          },
        ],
      },
    ],
    prev: { label: "MCP & OAuth 2.1 CIMD", href: "/docs/guides/mcp-oauth-cimd" },
    next: { label: "Bring Your Own Postgres", href: "/docs/guides/bring-your-own-postgres" },
  },
  {
    slug: "guides/bring-your-own-postgres",
    title: "Bring Your Own Postgres",
    description:
      "Persist Authority state in Postgres, Neon, or local files with optional AES-256-GCM encryption at rest.",
    sections: [
      {
        id: "storage-adapters",
        title: "Storage adapters",
        blocks: [
          {
            type: "paragraph",
            segments: [
              { code: "@agent-passport/core/storage" },
              " uses a minimal two-method interface (",
              { code: "get(key)" },
              " and ",
              { code: "set(key, value)" },
              ") so any key-value or SQL backend fits cleanly. The Authority loads collections at startup and flushes modified collections as it runs.",
            ],
          },
          {
            type: "code",
            filename: "server/storage.ts",
            lang: "ts",
            code: `import { Pool } from "pg";
import {
  postgresStorage,
  encryptedStorage,
  attachStorage,
} from "@agent-passport/core";

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

// Wrap Postgres with AES-256-GCM so Vault & signing keys are never plaintext at rest
const store = encryptedStorage(
  postgresStorage(pool, "agent_passport_state"),
  process.env.STORAGE_ENCRYPTION_KEY!
);

await attachStorage(store);`,
          },
        ],
      },
      {
        id: "local-storage",
        title: "Local file & in-memory adapters",
        blocks: [
          {
            type: "code",
            filename: "server/local.ts",
            lang: "ts",
            code: `import { fileStorage, memoryStorage } from "@agent-passport/core";

// Atomic temp-file + rename writes (0600 permissions) for single-machine installs
const local = fileStorage("./.passport-data");

// Ephemeral storage for tests
const ephemeral = memoryStorage();`,
          },
        ],
      },
    ],
    prev: { label: "Policy as Code (.passport)", href: "/docs/guides/policy-as-code" },
    next: { label: "Access Control", href: "/docs/access-control" },
  },
];
