import type { DocPage } from "./types";

export const OVERVIEW_PAGE: DocPage = {
  slug: "",
  title: "Agent Passport",
  description:
    "Scoped credentials, runtime policy enforcement, and one-tap revocation for your team and its AI agents.",
  hero: {
    title: "Least-privilege passports for AI agents",
    badge: "Headless",
    description:
      "Scoped credentials, runtime policy enforcement, and one-tap revocation for your team and its AI agents.",
    primaryCta: { label: "Get started", href: "#get-started" },
    secondaryCta: { label: "Read the concepts", href: "/docs/concepts" },
    tabs: [
      {
        id: "request",
        label: "Request & execute",
        filename: "scripts/agent.ts",
        lang: "ts",
        code: `import { createPassportAuthority } from "@agent-passport/sdk";

const authority = createPassportAuthority({
  url: "http://localhost:3000",
  agentId: "muse",
  privkey: process.env.MUSE_PRIVKEY,
});

// Mint a task-scoped Ed25519 passport
const { passport } = await authority.requestPassport({
  task: "Triage bug reports on acme/app",
});

// Vault injects real credentials server-side
await authority.execute(passport, {
  provider: "github",
  action: "github:create_issue",
  resource: "acme/app",
  params: { title: "Fix timeout in worker" },
});`,
      },
      {
        id: "delegate",
        label: "Sub-delegate",
        filename: "scripts/delegate.ts",
        lang: "ts",
        code: `// Narrow parent passport into a child sub-passport
const { passport: child } = await authority.delegate(parent, {
  subAgentId: "github-worker-b",
  task: "Create one bug report issue on acme/app",
  ttlSeconds: 300,
});

// Child gets github:create_issue only ($0 spend).
// Revoking the parent instantly kills the child too.`,
      },
      {
        id: "vercel-ai",
        label: "Vercel AI SDK",
        filename: "scripts/ai-agent.ts",
        lang: "ts",
        code: `import { generateText } from "ai";
import { createPassportTools } from "@agent-passport/sdk/vercel-ai";

// One tool per action the passport allows—zero raw keys
const tools = createPassportTools(authority, passport);

await generateText({
  model,
  tools,
  prompt: "File a bug report for the flaky CI test.",
});`,
      },
    ],
  },
  leadBlocks: [
    {
      type: "notice",
      text: "Agent Passport is open source and 100% headless across @agent-passport/contracts, @agent-passport/core, and @agent-passport/sdk.",
      linkLabel: "Browse SDK reference",
      linkHref: "/docs/sdk",
    },
    {
      type: "paragraph",
      segments: [
        "Agent Passport is the least-privilege credential authority and runtime firewall for AI agents. Put your GitHub, Slack, Linear, Vercel, MCP, and payment credentials in ",
        { bold: "one" },
        " central Vault. Your agents never touch raw API keys: the Authority mints cryptographically attenuated Ed25519 passports scoped to a single task, executes actions through the Vault proxy, and auto-quarantines hijacked agents in real time.",
      ],
    },
    {
      type: "paragraph",
      segments: ["Agent Passport solves two problems:"],
    },
    {
      type: "list",
      items: [
        [
          { bold: "Agents running with raw API keys." },
          " Instead of handing an agent a personal access token or billing key, you grant a short-lived, signed passport scoped to exact actions, resources, spend limits, and call quotas. See ",
          { link: "Passports", href: "/docs/concepts/passports" },
          ".",
        ],
        [
          { bold: "Prompt injection and runaway sub-agents." },
          " Every call passes a sub-millisecond deterministic check before a semantic judge evaluates untrusted content and house rules. Revoking a parent passport cascades instantly across every delegated child. See ",
          { link: "The Chief", href: "/docs/concepts/chief" },
          ".",
        ],
      ],
    },
    {
      type: "paragraph",
      segments: ["You connect agents from three places:"],
    },
    {
      type: "list",
      items: [
        [
          { link: "@agent-passport/sdk", href: "/docs/sdk", code: true },
          ": request passports, sub-delegate attenuated child passes, and execute signed Vault actions from Node, Bun, Deno, or scripts.",
        ],
        [
          { link: "@agent-passport/sdk/vercel-ai", href: "/docs/guides/vercel-ai-sdk", code: true },
          ": drop passport-gated tools straight into any Vercel AI SDK ",
          { code: "generateText" },
          " or ",
          { code: "streamText" },
          " loop.",
        ],
        [
          { link: "MCP OAuth 2.1 + CIMD & HTTP API", href: "/docs/guides/mcp-oauth-cimd" },
          ": connect Claude, Cursor, Python, Go, or Rust agents over Streamable HTTP MCP or plain signed JSON.",
        ],
      ],
    },
  ],
  sections: [
    {
      id: "use-with-coding-agents",
      title: "Use Agent Passport with coding agents",
      blocks: [
        {
          type: "paragraph",
          segments: [
            "Start the headless authority locally or point your agent at a deployed instance, then connect via the SDK or MCP endpoint:",
          ],
        },
        {
          type: "code",
          filename: "terminal",
          lang: "bash",
          code: `npm install
cp .env.example apps/web/.env.local
npm run dev`,
        },
        {
          type: "paragraph",
          segments: [
            "Or paste this prompt into your coding agent to integrate ",
            { code: "@agent-passport/sdk" },
            " into a project:",
          ],
        },
        {
          type: "prompt",
          title: "Agent Prompt",
          prompt: `Integrate Agent Passport into this codebase so our AI agents never hold raw API keys. 1. Install or link @agent-passport/sdk and point PASSPORT_AUTHORITY_URL at http://localhost:3000. 2. Replace direct GitHub, Slack, Linear, Vercel, or payment API tokens in agent code with createPassportAuthority({ url, agentId, privkey }). 3. Request a task-scoped passport with authority.requestPassport({ task }) and, for sub-agents, narrow permissions via authority.delegate(parent, { subAgentId, task, ttlSeconds }). 4. If this project uses the Vercel AI SDK, pass createPassportTools(authority, passport) into generateText/streamText instead of hand-rolled credentialed tools. 5. Verify with a dry-run or test issue creation and summarize every scope granted.`,
        },
        {
          type: "paragraph",
          segments: [
            "Every agent signs its requests with an Ed25519 keypair—or authenticates via ",
            { link: "MCP OAuth 2.1 + CIMD", href: "/docs/guides/mcp-oauth-cimd" },
            " using PKCE S256 or ",
            { code: "private_key_jwt" },
            ". Raw upstream tokens stay sealed inside the Vault and are injected only after every policy check passes.",
          ],
        },
      ],
    },
    {
      id: "data-model",
      title: "Data model",
      blocks: [
        {
          type: "paragraph",
          segments: [
            "An Authority organizes credentials, policies, and runtime traces in a small, explicit hierarchy:",
          ],
        },
        {
          type: "diagram",
          code: `Authority
├── Vault                    Sealed upstream tokens (GitHub, Slack, Linear, Vercel, Pagos, MCP)
│   └── Outbound DLP         Blocks tokens, keys, JWTs, and SSNs from leaking in action params
├── Roles                    Composable grant & restrict ceilings (L1–L4 autonomy, max TTL, spend)
├── Agents                   Registered principals with Ed25519 pubkeys or CIMD client_id URLs
│   └── Passport             Ed25519-signed capability token bound to a task & scope
│       └── Sub-passport     Monotonically attenuated child pass embedded with parent chain
├── The Chief                Layer 1 Deterministic (<1ms) + Layer 2 Semantic Judge & taint guard
└── Travel Log               Hash-chained audit ledger with provenance & cryptographic verification`,
        },
        {
          type: "list",
          items: [
            [
              { link: "Passports", href: "/docs/concepts/passports" },
              ": Ed25519-signed capability tokens scoped to exact providers, actions, resources, spend caps, call quotas, and TTL.",
            ],
            [
              { link: "Attenuation", href: "/docs/concepts/attenuation" },
              ": Pure set-intersection math guaranteeing a child sub-passport can never exceed its parent's scope, spend, TTL, or delegation depth.",
            ],
            [
              { link: "The Chief", href: "/docs/concepts/chief" },
              ": Monotone two-layer runtime firewall (",
              { code: "ALLOW < ESCALATE < DENY" },
              "). Layer 1 verifies crypto, quotas, and rules in <1ms; Layer 2 inspects prompt injection and house rules.",
            ],
            [
              { link: "The Vault", href: "/docs/concepts/vault" },
              ": Central execution proxy holding upstream credentials, validating parameters against ",
              { code: "CATALOG" },
              ", and scanning outbound payloads with DLP.",
            ],
            [
              { link: "Roles & Guardrails", href: "/docs/concepts/roles" },
              ": Stackable ",
              { code: "grant" },
              " and ",
              { code: "restrict" },
              " roles with versioned kill switches that work identically across HTTP, SDK, and MCP.",
            ],
            [
              { link: "Travel Log", href: "/docs/concepts/travel-log" },
              ": Append-only SHA-256 hash-chained audit trail recording every issuance, delegation, execution, approval, and quarantine.",
            ],
            [
              { link: "Kill Switch", href: "/docs/concepts/kill-switch" },
              ": One-tap revocation on a passport, role, or agent immediately invalidates every active descendant passport and MCP Bearer token.",
            ],
          ],
        },
        {
          type: "paragraph",
          segments: [
            "Roles and house rules decide what an agent can ever request; see ",
            { link: "Concepts", href: "/docs/concepts" },
            " for how the layers compose.",
          ],
        },
      ],
    },
    {
      id: "get-started",
      title: "Get started",
      blocks: [
        {
          type: "paragraph",
          segments: ["Mint a scoped passport and execute a Vault-proxied action in three steps:"],
        },
        {
          type: "steps",
          steps: [
            {
              lead: [
                "Start the Authority locally. Mission Control runs at ",
                { code: "http://localhost:3000" },
                " and the headless API lives at ",
                { code: "/api" },
                ":",
              ],
              code: {
                filename: "terminal",
                lang: "bash",
                code: `npm install
cp .env.example apps/web/.env.local
npm run dev`,
              },
            },
            {
              lead: [
                "Run the standalone zero-dependency headless agent example to mint a passport and file a GitHub issue without exposing ",
                { code: "GITHUB_TOKEN" },
                ":",
              ],
              code: {
                filename: "terminal",
                lang: "bash",
                code: `MUSE_PRIVKEY=<base64-pkcs8-ed25519-key> node examples/headless-agent.mjs`,
              },
            },
            {
              lead: [
                "Export or diff your policy manifest as zero-secret YAML so permission changes are reviewed in Git pull requests:",
              ],
              code: {
                filename: "terminal",
                lang: "bash",
                code: `node examples/passport-cli.mjs export agent.passport
HUMAN_KEY=<key> node examples/passport-cli.mjs diff examples/agent.passport`,
              },
            },
          ],
        },
        {
          type: "paragraph",
          segments: [
            "From TypeScript, import ",
            { code: "@agent-passport/sdk" },
            " and call ",
            { code: "createPassportAuthority()" },
            ":",
          ],
        },
        {
          type: "code",
          filename: "scripts/triage.ts",
          lang: "ts",
          code: `import { createPassportAuthority } from "@agent-passport/sdk";

const authority = createPassportAuthority({
  url: process.env.PASSPORT_AUTHORITY_URL ?? "http://localhost:3000",
  agentId: "muse",
  privkey: process.env.MUSE_PRIVKEY,
});

// Requests with spend capability pause for human approval in Checkpoint
const { passport: parent } = await authority.requestPassport({
  task: "Triage bug on acme/app and cover burst CI up to $200",
});

// Delegate a narrow $0 sub-passport to a worker agent
const { passport: worker } = await authority.delegate(parent, {
  subAgentId: "github-worker-b",
  task: "Create one bug report issue on acme/app",
  ttlSeconds: 300,
});

const { trace, execution } = await authority.execute(worker, {
  provider: "github",
  action: "github:create_issue",
  resource: "acme/app",
  params: { title: "Fix timeout", body: "Filed via attenuated sub-passport." },
});`,
        },
        {
          type: "paragraph",
          segments: [
            "Every call attaches a fresh ",
            { code: "nonce" },
            ", ",
            { code: "request_timestamp" },
            ", and Ed25519 ",
            { code: "request_signature" },
            " automatically. See the ",
            { link: "JS SDK reference", href: "/docs/sdk" },
            ".",
          ],
        },
      ],
    },
    {
      id: "inspect-in-mission-control",
      title: "Inspect passports in Mission Control",
      blocks: [
        {
          type: "paragraph",
          segments: [
            "Mission Control runs alongside the headless API in the same Next.js app. Open ",
            { link: "Mission Control", href: "/" },
            " to inspect active passport booklets, approve pending spending checkpoints, connect external MCP/OAuth agents, manage sealed Vault connectors, and inspect the hash-chained Travel Log.",
          ],
        },
        {
          type: "code",
          filename: "terminal",
          lang: "bash",
          code: `# Mission Control UI
open http://localhost:3000

# Headless HTTP API & MCP Gateway
curl -s http://localhost:3000/.well-known/oauth-protected-resource | jq`,
        },
      ],
    },
    {
      id: "who-can-hold-a-passport",
      title: "Who can hold a passport",
      blocks: [
        {
          type: "list",
          items: [
            [
              { bold: "Headless SDK agents" },
              " sign every request with their registered Ed25519 private key via ",
              { code: "@agent-passport/sdk" },
              " or plain JSON over HTTP.",
            ],
            [
              { bold: "Delegated sub-agents" },
              " receive an attenuated child passport carrying its full signed ancestor chain. Their scope is always a strict subset of the parent's scope.",
            ],
            [
              { bold: "Vercel AI SDK agents" },
              " receive one dynamically generated tool per allowed catalog action via ",
              { code: "createPassportTools(authority, passport)" },
              ".",
            ],
            [
              { bold: "MCP + OAuth 2.1 CIMD agents" },
              " discover ",
              { code: "/.well-known/oauth-protected-resource" },
              ", present a Client ID Metadata Document URL, complete PKCE S256 (and optional ",
              { code: "private_key_jwt" },
              "), and call ",
              { code: "/api/mcp" },
              " with a Passport-backed Bearer token.",
            ],
            [
              { bold: "Human principals" },
              " sign in with ",
              { code: "HUMAN_KEYS" },
              " to approve spending checkpoints, edit house rules, sync ",
              { code: ".passport" },
              " files, and trigger kill switches.",
            ],
          ],
        },
        {
          type: "paragraph",
          segments: [
            "To configure human keys, approval thresholds, and role guardrails, see ",
            { link: "Access Control", href: "/docs/access-control" },
            ".",
          ],
        },
      ],
    },
    {
      id: "what-to-know",
      title: "What to know before you use Agent Passport",
      blocks: [
        {
          type: "paragraph",
          segments: [
            "Agent Passport is designed to fail closed. Keep these operational boundaries in mind when deploying:",
          ],
        },
        {
          type: "list",
          items: [
            [
              { bold: "Raw credentials never leave the Vault." },
              " Agents receive signed capability passports—never GitHub PATs, Slack tokens, or billing keys. Vault connectors inject secrets only on the server after both Chief layers approve.",
            ],
            [
              { bold: "Attenuation is strictly monotonic." },
              " A child passport cannot widen providers, actions, resources, spend caps, call quotas, UTC windows, or delegation depth. Every hop decrements ",
              { code: "max_delegation_depth" },
              " by at least 1.",
            ],
            [
              { bold: "Layer 1 blocks out-of-scope calls in under 1ms with zero LLM cost." },
              " Signature verification, replay nonce checks, expiration, spend/call quotas, catalog schema validation, and ",
              { code: "param_rules" },
              " run deterministically before any LLM is invoked.",
            ],
            [
              { bold: "Layer 2 can only tighten verdicts, never loosen them." },
              " The semantic judge combines with Layer 1 using ",
              { code: "strictest(ALLOW < ESCALATE < DENY)" },
              ". Suspected prompt injection from ",
              { code: "untrusted_context" },
              " or remembered read taint triggers automatic passport quarantine.",
            ],
            [
              { bold: "Outbound DLP scans every Vault call." },
              " Action parameters are scanned for GitHub tokens, API keys, AWS keys, PEM private keys, JWTs, SSNs, and verbatim Vault secrets before leaving the proxy.",
            ],
            [
              { bold: "Every signed request is single-use." },
              " Requests carry a UUID ",
              { code: "nonce" },
              " and ",
              { code: "request_timestamp" },
              " so captured HTTP payloads cannot be replayed.",
            ],
            [
              { bold: "Local dev disables human login by default." },
              " When ",
              { code: "HUMAN_KEYS" },
              " is unset in development, Mission Control runs without a sign-in gate. In production (or whenever ",
              { code: "HUMAN_KEYS" },
              " is set), human actions require a valid session cookie or ",
              { code: "Authorization: Bearer <HUMAN_KEY>" },
              " header.",
            ],
          ],
        },
      ],
    },
    {
      id: "open-source-and-backend",
      title: "Open source and your own backend",
      blocks: [
        {
          type: "paragraph",
          segments: [
            "The core engine is split into three zero-UI packages—",
            { code: "@agent-passport/contracts" },
            ", ",
            { code: "@agent-passport/core" },
            ", and ",
            { code: "@agent-passport/sdk" },
            "—so you can embed the Authority inside Next.js, Hono, Express, or a standalone Node worker.",
          ],
        },
        {
          type: "paragraph",
          segments: [
            "State persistence uses a two-method ",
            { code: "PassportStorage" },
            " contract (",
            { code: "get" },
            " / ",
            { code: "set" },
            "). Use ",
            { code: "memoryStorage()" },
            " for ephemeral tests, ",
            { code: "fileStorage(dir)" },
            " for single-machine installs, or ",
            { code: "postgresStorage(pool)" },
            " wrapped with ",
            { code: "encryptedStorage(inner, secret)" },
            " (AES-256-GCM) so your database never stores plaintext Vault keys or signing keys. See ",
            { link: "Bring Your Own Postgres", href: "/docs/guides/bring-your-own-postgres" },
            ".",
          ],
        },
      ],
    },
    {
      id: "next-steps",
      title: "Next steps",
      blocks: [
        {
          type: "list",
          items: [
            [
              { link: "Concepts", href: "/docs/concepts" },
              ": Passports, attenuation, The Chief, The Vault, roles & guardrails, Travel Log, and Kill Switch.",
            ],
            [
              { link: "Guides", href: "/docs/guides" },
              ": Integrate with Vercel AI SDK, connect MCP OAuth 2.1 + CIMD agents, ship ",
              { code: ".passport" },
              " files in Git, and configure Postgres storage.",
            ],
            [
              { link: "Access Control", href: "/docs/access-control" },
              ": Human sign-in keys, spending checkpoints, multi-approver rules, and house rules.",
            ],
            [
              { link: "CLI Reference", href: "/docs/cli-reference" },
              ": Export, diff, sync, and verify ",
              { code: ".passport" },
              " manifests and signed artifacts.",
            ],
            [
              { link: "JS SDK Reference", href: "/docs/sdk" },
              ": API reference for ",
              { code: "@agent-passport/sdk" },
              ", ",
              { code: "vercel-ai" },
              ", ",
              { code: "mcp-cimd" },
              ", and core storage adapters.",
            ],
            [
              { link: "HTTP API Reference", href: "/docs/api-reference" },
              ": Every headless endpoint for non-JS agents and custom integrations.",
            ],
          ],
        },
      ],
    },
  ],
  prev: { label: "Mission Control", href: "/" },
  next: { label: "Concepts", href: "/docs/concepts" },
};
