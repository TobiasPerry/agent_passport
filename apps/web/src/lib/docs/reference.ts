import type { DocPage } from "./types";

export const REFERENCE_PAGES: DocPage[] = [
  {
    slug: "access-control",
    title: "Access Control",
    description:
      "Configure human sign-in keys, spending checkpoints, multi-approver thresholds, house rules, and Authority capabilities.",
    sections: [
      {
        id: "human-keys",
        title: "Human principals & sign-in",
        blocks: [
          {
            type: "paragraph",
            segments: [
              "Human operators authenticate with keys defined in ",
              { code: "HUMAN_KEYS" },
              ". In Mission Control, signing in sets the ",
              { code: "passport_key" },
              " cookie; CLI scripts and automation pass ",
              { code: "Authorization: Bearer <HUMAN_KEY>" },
              ".",
            ],
          },
          {
            type: "paragraph",
            segments: [
              "When ",
              { code: "HUMAN_KEYS" },
              " is unset in local development, Mission Control runs without a login screen for rapid iteration. In production (",
              { code: "NODE_ENV=production" },
              "), sign-in is enforced automatically on all dashboard routes while ",
              { code: "/docs" },
              " remains public.",
            ],
          },
        ],
      },
      {
        id: "checkpoints",
        title: "Spending checkpoints & multi-approver rules",
        blocks: [
          {
            type: "list",
            items: [
              [
                { code: "human_approval_above_cents" },
                ": Any payment exceeding this threshold returns ",
                { code: "ESCALATE" },
                " and pauses in Checkpoint until a human approves.",
              ],
              [
                { code: "require_approvals" },
                ": Require between ",
                { code: "1" },
                " and ",
                { code: "10" },
                " distinct human approver votes before releasing an escalated action.",
              ],
              [
                { code: "house_rules" },
                ": Plain-language constraints signed directly into the passport and evaluated by Layer 2 on every write or spend call.",
              ],
            ],
          },
        ],
      },
      {
        id: "authority-capabilities",
        title: "Authority capability matrix",
        blocks: [
          {
            type: "table",
            headers: ["Capability", "Grants permission to"],
            rows: [
              [[{ code: "passport:mint" }], ["Request new task-scoped passports."]],
              [[{ code: "passport:delegate" }], ["Mint attenuated child passports for sub-agents."]],
              [[{ code: "passport:execute" }], ["Invoke Vault actions within active passport scope."]],
              [[{ code: "passport:revoke:self" }, " / ", { code: "revoke:any" }], ["Revoke own passports or trigger kill switch on any passport."]],
              [[{ code: "approval:decide" }], ["Approve or reject Checkpoint requests."]],
              [[{ code: "role:manage" }, " / ", { code: "agent:manage" }, " / ", { code: "vault:manage" }], ["Modify roles, agent registrations, and sealed Vault connectors."]],
            ],
          },
        ],
      },
    ],
    prev: { label: "Bring Your Own Postgres", href: "/docs/guides/bring-your-own-postgres" },
    next: { label: "CLI Reference", href: "/docs/cli-reference" },
  },
  {
    slug: "cli-reference",
    title: "CLI Reference",
    description:
      "Every command in examples/passport-cli.mjs for exporting, diffing, syncing, and verifying .passport files and signed artifacts.",
    sections: [
      {
        id: "commands",
        title: "Commands",
        blocks: [
          {
            type: "paragraph",
            segments: [
              "Set ",
              { code: "PASSPORT_AUTHORITY_URL" },
              " (defaults to ",
              { code: "http://localhost:3000" },
              ") and ",
              { code: "HUMAN_KEY" },
              " for mutating commands.",
            ],
          },
          {
            type: "table",
            headers: ["Command", "Auth", "Description"],
            rows: [
              [[{ code: "export [out.passport]" }], ["None"], ["Exports the current Authority roles, upstreams, and agent bindings as zero-secret YAML."]],
              [[{ code: "diff <file.passport>" }], [{ code: "HUMAN_KEY" }], ["Runs a dry-run security diff highlighting low, medium, and high-risk policy changes."]],
              [[{ code: "sync <file.passport> [--yes]" }], [{ code: "HUMAN_KEY" }], ["Applies a manifest to the Authority. Requires ", { code: "--yes" }, " if high-risk flags are present."]],
              [[{ code: "verify <artifact.signed.json>" }], ["None"], ["Verifies a ", { code: ".passport.signed" }, " Ed25519 credential artifact against the Authority."]],
            ],
          },
        ],
      },
      {
        id: "examples",
        title: "Usage examples",
        blocks: [
          {
            type: "code",
            filename: "terminal",
            lang: "bash",
            code: `# Export zero-secret manifest to disk
node examples/passport-cli.mjs export agent.passport

# Preview security diff before opening a PR or deploying
HUMAN_KEY=$HUMAN_KEY node examples/passport-cli.mjs diff examples/agent.passport

# Apply changes (explicitly approving high-risk flags)
HUMAN_KEY=$HUMAN_KEY node examples/passport-cli.mjs sync examples/agent.passport --yes

# Verify a signed credential artifact
node examples/passport-cli.mjs verify ./bundle.passport.signed.json`,
          },
        ],
      },
    ],
    prev: { label: "Access Control", href: "/docs/access-control" },
    next: { label: "JS SDK Reference", href: "/docs/sdk" },
  },
  {
    slug: "sdk",
    title: "JS SDK Reference",
    description:
      "API reference for @agent-passport/sdk, @agent-passport/sdk/vercel-ai, @agent-passport/sdk/mcp-cimd, and @agent-passport/core.",
    sections: [
      {
        id: "create-passport-authority",
        title: "createPassportAuthority(config)",
        blocks: [
          {
            type: "paragraph",
            segments: [
              "Creates a headless client bound to an Authority URL and an agent's Ed25519 private key (base64 PKCS8 DER).",
            ],
          },
          {
            type: "code",
            filename: "@agent-passport/sdk",
            lang: "ts",
            code: `export interface PassportAuthorityConfig {
  url: string;                // e.g. "http://localhost:3000"
  agentId: string;            // e.g. "muse" | "grok" | "duet"
  privkey?: string;           // Base64 PKCS8 DER Ed25519 private key
  approvalTimeoutMs?: number; // Default 300_000 (5 minutes)
}`,
          },
          {
            type: "subhead",
            text: "authority.requestPassport({ task, ttlSeconds? })",
          },
          {
            type: "paragraph",
            segments: [
              "Signs and submits a task mandate to ",
              { code: "POST /api/passports/request" },
              ". If the minted passport includes spend authority, polls automatically until a human approves in Checkpoint or ",
              { code: "approvalTimeoutMs" },
              " elapses. Returns ",
              { code: "{ passport, trace, chief_reasoning }" },
              ".",
            ],
          },
          {
            type: "subhead",
            text: "authority.delegate(parentPassport, input)",
          },
          {
            type: "paragraph",
            segments: [
              "Mints a monotonically attenuated child passport via ",
              { code: "POST /api/passports/delegate" },
              ". Accepts ",
              { code: "subAgentId" },
              ", ",
              { code: "task" },
              ", optional ",
              { code: "subAgentPubkey" },
              ", ",
              { code: "requestedScope" },
              ", ",
              { code: "houseRules" },
              ", and ",
              { code: "ttlSeconds" },
              ".",
            ],
          },
          {
            type: "subhead",
            text: "authority.execute(passport, input)",
          },
          {
            type: "paragraph",
            segments: [
              "Attaches a fresh UUID ",
              { code: "nonce" },
              ", ",
              { code: "request_timestamp" },
              ", and Ed25519 ",
              { code: "request_signature" },
              ", then invokes ",
              { code: "POST /api/execute" },
              ". A ",
              { code: "403" },
              " policy block resolves cleanly with ",
              { code: "{ trace }" },
              " so agents can inspect the denial reason.",
            ],
          },
        ],
      },
      {
        id: "vercel-ai-subpath",
        title: "@agent-passport/sdk/vercel-ai",
        blocks: [
          {
            type: "code",
            filename: "@agent-passport/sdk/vercel-ai",
            lang: "ts",
            code: `export function createPassportTools(
  authority: PassportAuthorityClient,
  passport: AgentPassport
): ToolSet`,
          },
          {
            type: "paragraph",
            segments: [
              "Maps every action in ",
              { code: "passport.scope.actions" },
              " to an AI SDK tool named ",
              { code: "action.replace(\":\", \"_\")" },
              " with Zod-validated parameters and automatic ",
              { code: "untrusted_context" },
              " support.",
            ],
          },
        ],
      },
      {
        id: "mcp-cimd-subpath",
        title: "@agent-passport/sdk/mcp-cimd",
        blocks: [
          {
            type: "list",
            items: [
              [{ code: "createPkcePair()" }, ": Generates a 32-byte S256 PKCE verifier and challenge."],
              [{ code: "discoverMcpAuth(mcpUrl)" }, ": Probes ", { code: "/api/mcp" }, " (401) → RFC 9728 PRM → RFC 8414 Authorization Server Metadata."],
              [{ code: "buildCimdAuthorizeUrl(input)" }, ": Builds the OAuth 2.1 + PKCE + RFC 8707 + CIMD user-consent URL."],
              [{ code: "exchangeCodeForMcpToken(input)" }, ": Exchanges the code + verifier (+ optional ", { code: "clientAssertion" }, ") for a Passport-backed MCP Bearer token."],
            ],
          },
        ],
      },
    ],
    prev: { label: "CLI Reference", href: "/docs/cli-reference" },
    next: { label: "HTTP API Reference", href: "/docs/api-reference" },
  },
  {
    slug: "api-reference",
    title: "HTTP API Reference",
    description:
      "Language-agnostic JSON + Ed25519 HTTP endpoints for Python, Go, Rust, curl, and custom agent runtimes.",
    sections: [
      {
        id: "passport-endpoints",
        title: "Passports & execution",
        blocks: [
          {
            type: "table",
            headers: ["Method & Path", "Auth", "Purpose"],
            rows: [
              [[{ code: "POST /api/passports/request" }], ["Ed25519 sig / Human"], ["Mint a task-scoped passport. Returns ", { code: "202" }, " if spending approval is required."]],
              [[{ code: "GET /api/passports/request?trace_id=" }], ["None"], ["Poll status of a pending spending passport request."]],
              [[{ code: "POST /api/passports/delegate" }], ["Ed25519 sig"], ["Mint a strictly attenuated child sub-passport from a parent."]],
              [[{ code: "POST /api/execute" }], ["Ed25519 sig"], ["Run Layer 1 + Layer 2 + Vault execution with outbound DLP."]],
              [[{ code: "POST /api/passports/:id/revoke" }], ["Human / Self"], ["Trigger cascading Kill Switch across passport subtree & MCP tokens."]],
            ],
          },
        ],
      },
      {
        id: "mcp-oauth-endpoints",
        title: "MCP & OAuth 2.1 + CIMD",
        blocks: [
          {
            type: "table",
            headers: ["Method & Path", "Purpose"],
            rows: [
              [[{ code: "POST /api/mcp" }], ["Streamable HTTP MCP Gateway (", { code: "initialize" }, ", ", { code: "tools/list" }, ", ", { code: "tools/call" }, ")."]],
              [[{ code: "GET /.well-known/oauth-protected-resource" }], ["RFC 9728 Protected Resource Metadata pointing to the Authorization Server."]],
              [[{ code: "GET /.well-known/oauth-authorization-server" }], ["RFC 8414 Authorization Server Metadata advertising CIMD support."]],
              [[{ code: "POST /api/oauth/authorize" }], ["Create and approve OAuth 2.1 + PKCE + CIMD authorization requests."]],
              [[{ code: "POST /api/oauth/token" }], ["Exchange authorization code + PKCE (+ optional ", { code: "private_key_jwt" }, ") for an MCP Bearer token."]],
            ],
          },
        ],
      },
      {
        id: "governance-endpoints",
        title: "Policy, Vault & Audit",
        blocks: [
          {
            type: "table",
            headers: ["Method & Path", "Purpose"],
            rows: [
              [[{ code: "GET / POST /api/policy/passport-file" }], ["Export zero-secret ", { code: ".passport" }, " YAML or diff/sync a manifest."]],
              [[{ code: "POST /api/policy/verify-artifact" }], ["Verify a signed ", { code: ".passport.signed.json" }, " credential artifact."]],
              [[{ code: "GET / POST /api/roles" }], ["List, create, update, or toggle kill switch on composable roles."]],
              [[{ code: "GET /api/audit" }], ["Fetch hash-chained Travel Log traces and verify ledger integrity."]],
              [[{ code: "POST /api/approvals/:traceId" }], ["Approve or deny a pending Checkpoint request."]],
            ],
          },
        ],
      },
      {
        id: "signing-rule",
        title: "Canonical Ed25519 request signing",
        blocks: [
          {
            type: "paragraph",
            segments: [
              "Non-JS agents sign canonical sorted-key JSON of the request body (excluding ",
              { code: "request_signature" },
              " and every ",
              { code: "status" },
              " field inside ",
              { code: "passport" },
              " and its ",
              { code: "parent_passport" },
              " chain) using raw Ed25519 and base64-encode the 64-byte signature. See ",
              { code: "examples/headless-agent.mjs" },
              " for a 25-line zero-dependency reference implementation.",
            ],
          },
        ],
      },
    ],
    prev: { label: "JS SDK Reference", href: "/docs/sdk" },
    next: { label: "Overview", href: "/docs" },
  },
];
