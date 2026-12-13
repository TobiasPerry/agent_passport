import type { DocPage } from "./types";

export const CONCEPT_PAGES: DocPage[] = [
  {
    slug: "concepts",
    title: "Concepts",
    description:
      "The primitives behind Agent Passport: cryptographically signed passes, monotonic attenuation, two-layer runtime judgment, and a zero-exposure Vault.",
    sections: [
      {
        id: "core-primitives",
        title: "Core primitives",
        blocks: [
          {
            type: "paragraph",
            segments: [
              "Agent Passport separates ",
              { bold: "who an agent is" },
              " (its keypair or CIMD identity), ",
              { bold: "what it is allowed to do right now" },
              " (an attenuated passport), and ",
              { bold: "how upstream APIs are authenticated" },
              " (sealed tokens in the Vault).",
            ],
          },
          {
            type: "list",
            items: [
              [
                { link: "Passports", href: "/docs/concepts/passports" },
                ": Short-lived Ed25519-signed capability tokens minted per task.",
              ],
              [
                { link: "Attenuation", href: "/docs/concepts/attenuation" },
                ": Deterministic scope intersection ensuring child delegations can only shrink.",
              ],
              [
                { link: "The Chief", href: "/docs/concepts/chief" },
                ": Two-layer runtime firewall combining <1ms deterministic rules with a semantic prompt-injection judge.",
              ],
              [
                { link: "The Vault", href: "/docs/concepts/vault" },
                ": Execution proxy that holds upstream credentials, validates schemas, and enforces outbound DLP.",
              ],
              [
                { link: "Roles & Guardrails", href: "/docs/concepts/roles" },
                ": Composable ",
                { code: "grant" },
                " and ",
                { code: "restrict" },
                " roles with L1–L4 autonomy ceilings.",
              ],
              [
                { link: "Travel Log", href: "/docs/concepts/travel-log" },
                ": Hash-chained audit log proving what was signed, judged, and executed.",
              ],
              [
                { link: "Kill Switch", href: "/docs/concepts/kill-switch" },
                ": Cascading revocation across parent/child passport trees and MCP Bearer tokens.",
              ],
            ],
          },
        ],
      },
      {
        id: "request-lifecycle",
        title: "Execution lifecycle",
        blocks: [
          {
            type: "diagram",
            code: `Agent (holds passport + Ed25519 privkey, 0 raw API keys)
  │
  │  POST /api/execute  (passport + params + nonce + Ed25519 signature)
  ▼
Layer 1 · Deterministic Policy (<1ms, 0 LLM calls)
  ├── Verify Ed25519 request signature & anti-replay nonce
  ├── Verify passport chain signatures & active status (no revoked ancestor)
  ├── Enforce strict subset attenuation at every hop
  └── Validate catalog action, resource, spend cap, call quota, UTC hours & param_rules
  │
  ▼  (only if Layer 1 passes)
Layer 2 · Semantic Judge
  ├── Inspect untrusted_context + remembered read taint + house_rules
  └── Combine via strictest(Layer1, Layer2) → ALLOW | ESCALATE | DENY
  │
  ▼  (only if ALLOW, or approved in Checkpoint)
Vault Execution Proxy
  ├── Run outbound DLP scanner over params (block leaked keys/tokens/SSNs)
  ├── Inject sealed upstream credential server-side & execute action
  └── Append hash-chained trace to Travel Log`,
          },
        ],
      },
    ],
    prev: { label: "Overview", href: "/docs" },
    next: { label: "Passports", href: "/docs/concepts/passports" },
  },
  {
    slug: "concepts/passports",
    title: "Passports",
    description:
      "Ed25519-signed capability tokens that bind an agent, a task mandate, an attenuated scope, and an embedded ancestor chain.",
    sections: [
      {
        id: "structure",
        title: "What a passport contains",
        blocks: [
          {
            type: "paragraph",
            segments: [
              "A passport is an immutable JSON document signed by the Authority's Ed25519 root key (or parent issuer) using canonical sorted-key JSON serialization. Mutable ",
              { code: "status" },
              " is excluded from the signed payload so revoking or quarantining a passport never invalidates historical cryptographic verification.",
            ],
          },
          {
            type: "code",
            filename: "passport.json",
            lang: "json",
            code: `{
  "passport_id": "psp_9f2a8c4e",
  "subject_agent_id": "muse",
  "issuer_id": "authority:root",
  "task": "Fix bug on acme/app and cover CI up to $200",
  "scope": {
    "providers": ["github", "pagos"],
    "actions": ["github:read_repo", "github:create_issue", "pagos:pay"],
    "allowed_resources": ["acme/app", "vercel.com"],
    "max_spend_cents": 20000,
    "human_approval_above_cents": 10000,
    "max_calls": 15,
    "max_delegation_depth": 1
  },
  "house_rules": ["Never open issues containing customer emails"],
  "issued_at": 1765645200000,
  "expires_at": 1765647000000,
  "status": "ACTIVE",
  "signature": "base64-64-byte-ed25519-signature"
}`,
          },
        ],
      },
      {
        id: "statuses",
        title: "Passport lifecycle states",
        blocks: [
          {
            type: "table",
            headers: ["Status", "Meaning", "Effect on descendants"],
            rows: [
              [[{ code: "ACTIVE" }], ["Valid until ", { code: "expires_at" }, " or quota exhaustion."], ["Child passports evaluate normally."]],
              [[{ code: "QUARANTINED" }], ["Auto-frozen by Layer 2 after prompt-injection or intent hijack detection."], ["All descendants immediately fail Layer 1."]],
              [[{ code: "REVOKED" }], ["Manually killed by a human operator or self-revoked."], ["All descendants and MCP tokens immediately fail."]],
              [[{ code: "EXPIRED" }], ["Past ", { code: "expires_at" }, " or idle past ", { code: "idle_ttl_seconds" }, "."], ["Children are clamped to parent expiration."]],
            ],
          },
        ],
      },
      {
        id: "spending-approval",
        title: "Human checkpoint on mint",
        blocks: [
          {
            type: "paragraph",
            segments: [
              "When an agent requests a passport whose resolved scope includes spend capability (",
              { code: "max_spend_cents > 0" },
              "), ",
              { code: "POST /api/passports/request" },
              " returns HTTP ",
              { code: "202" },
              " with ",
              { code: "status: \"PENDING_APPROVAL\"" },
              ". The TypeScript SDK automatically polls until a human approves or refuses the request in Mission Control's Checkpoint queue.",
            ],
          },
        ],
      },
    ],
    prev: { label: "Concepts", href: "/docs/concepts" },
    next: { label: "Attenuation", href: "/docs/concepts/attenuation" },
  },
  {
    slug: "concepts/attenuation",
    title: "Attenuation",
    description:
      "Pure deterministic scope intersection that mathematically prevents privilege escalation across every sub-agent delegation hop.",
    sections: [
      {
        id: "monotonic-shrinking",
        title: "Strictly monotonic delegation",
        blocks: [
          {
            type: "paragraph",
            segments: [
              "When an orchestrator agent delegates work to a sub-agent via ",
              { code: "authority.delegate(parent, ...)" },
              ", ",
              { code: "@agent-passport/core" },
              " computes ",
              { code: "intersectScope(proposed, parent.scope, { isDelegationHop: true })" },
              " and verifies ",
              { code: "isStrictSubset(child.scope, parent.scope)" },
              " at both issuance time and execution time.",
            ],
          },
          {
            type: "table",
            headers: ["Scope field", "Intersection rule on delegation"],
            rows: [
              [[{ code: "providers" }, ", ", { code: "actions" }], ["Set intersection; child cannot add providers or actions absent from parent."]],
              [[{ code: "allowed_resources" }], ["Wildcard ", { code: "*" }, " narrows to explicit targets; explicit lists intersect."]],
              [[{ code: "max_spend_cents" }, ", ", { code: "max_spend_per_tx_cents" }], [{ code: "Math.min(parent, child)" }, " — budgets can only shrink."]],
              [[{ code: "max_calls" }, ", ", { code: "idle_ttl_seconds" }], [{ code: "Math.min(parent, child)" }, " — quotas and idle timeouts only tighten."]],
              [[{ code: "max_delegation_depth" }], ["Must decrement by at least 1 per hop; depth ", { code: "0" }, " forbids further delegation."]],
              [[{ code: "valid_hours_utc" }], ["Time-of-day window must be a subset of the parent's UTC hours."]],
              [[{ code: "dry_run" }], ["Logical OR — once a parent is dry-run, all descendants remain dry-run."]],
              [[{ code: "param_rules" }], ["Required labels and blocked patterns union; branch prefixes and recipient domains intersect."]],
            ],
          },
        ],
      },
      {
        id: "chain-verification",
        title: "Recursive chain verification",
        blocks: [
          {
            type: "paragraph",
            segments: [
              "Every delegated passport embeds its ",
              { code: "parent_passport" },
              " up to ",
              { code: "MAX_CHAIN_DEPTH = 16" },
              ". Before executing any action, Layer 1 walks the full chain from leaf to root, checking every Ed25519 signature, expiration, active status, and strict subset invariant.",
            ],
          },
        ],
      },
    ],
    prev: { label: "Passports", href: "/docs/concepts/passports" },
    next: { label: "The Chief", href: "/docs/concepts/chief" },
  },
  {
    slug: "concepts/chief",
    title: "The Chief",
    description:
      "Monotone two-layer runtime firewall: deterministic policy enforcement in <1ms followed by a semantic prompt-injection judge.",
    sections: [
      {
        id: "monotone-verdict",
        title: "Monotone verdict composition",
        blocks: [
          {
            type: "paragraph",
            segments: [
              "The Chief combines Layer 1 (deterministic code) and Layer 2 (LLM semantic judge) using a strict lattice: ",
              { code: "strictest(ALLOW < ESCALATE < DENY)" },
              ". An LLM can never override a deterministic denial or downgrade an escalation.",
            ],
          },
          {
            type: "code",
            filename: "packages/core/src/chief/runtime.ts",
            lang: "ts",
            code: `const RANK: Record<Verdict, number> = { ALLOW: 0, ESCALATE: 1, DENY: 2 };
const strictest = (a: Verdict, b: Verdict): Verdict =>
  RANK[a] >= RANK[b] ? a : b;`,
          },
        ],
      },
      {
        id: "layer-1",
        title: "Layer 1 — Deterministic policy (<1ms)",
        blocks: [
          {
            type: "list",
            items: [
              [{ bold: "Identity & replay:" }, " Verifies Ed25519 request signature (or verified MCP OAuth Bearer token), single-use nonce, and fresh timestamp."],
              [{ bold: "Chain integrity:" }, " Verifies every passport signature, active status across ancestors, TTL, and monotonic subset attenuation."],
              [{ bold: "Catalog & quotas:" }, " Checks ", { code: "CATALOG" }, " action schema, provider/resource match, sensitive path rules (such as ", { code: ".env" }, " or ", { code: ".github/" }, "), spend caps, call counts, and UTC hours."],
            ],
          },
        ],
      },
      {
        id: "layer-2",
        title: "Layer 2 — Semantic judge & taint memory",
        blocks: [
          {
            type: "paragraph",
            segments: [
              "Whenever an agent performs a read action (like ",
              { code: "github:read_file" },
              ", ",
              { code: "slack:read_channel" },
              ", or an upstream MCP tool call), the Authority automatically records a bounded excerpt of that external data as ",
              { bold: "passport taint" },
              ". On subsequent publish, change, or spend calls—or whenever ",
              { code: "untrusted_context" },
              " or ",
              { code: "house_rules" },
              " are present—Layer 2 checks whether the action matches the original task mandate or was hijacked by prompt injection.",
            ],
          },
          {
            type: "paragraph",
            segments: [
              "If Layer 2 detects an intent hijack above the role's ",
              { code: "semantic_risk_threshold" },
              ", it blocks the call and ",
              { bold: "auto-quarantines" },
              " the passport—cutting off the compromised agent and every child passport immediately.",
            ],
          },
        ],
      },
    ],
    prev: { label: "Attenuation", href: "/docs/concepts/attenuation" },
    next: { label: "The Vault", href: "/docs/concepts/vault" },
  },
  {
    slug: "concepts/vault",
    title: "The Vault",
    description:
      "Server-side credential store, typed action catalog, upstream MCP proxy, and outbound DLP secret scanner.",
    sections: [
      {
        id: "action-catalog",
        title: "Typed action catalog",
        blocks: [
          {
            type: "paragraph",
            segments: [
              "Every built-in action an agent can invoke is declared once in ",
              { code: "packages/core/src/catalog.ts" },
              " with its Zod parameter schema, risk kind (",
              { code: "read" },
              ", ",
              { code: "publish" },
              ", ",
              { code: "change" },
              ", ",
              { code: "spend" },
              "), and fixed guard rules. Any action absent from ",
              { code: "CATALOG" },
              " (or an explicitly configured upstream MCP server) is denied.",
            ],
          },
          {
            type: "table",
            headers: ["Provider", "Built-in actions", "Special guardrails"],
            rows: [
              [[{ code: "github" }], [{ code: "read_repo" }, ", ", { code: "list_repos" }, ", ", { code: "list_files" }, ", ", { code: "read_file" }, ", ", { code: "list_issues" }, ", ", { code: "create_issue" }, ", ", { code: "comment_issue" }, ", ", { code: "open_pr" }], ["Reading key files (", { code: ".env" }, ", ", { code: "*.pem" }, ") or editing ", { code: ".github/" }, " escalates to a human."]],
              [[{ code: "slack" }], [{ code: "read_channel" }, ", ", { code: "post_message" }], ["Resources prefixed with ", { code: "slack:#channel" }, "."]],
              [[{ code: "linear" }], [{ code: "list_tickets" }, ", ", { code: "create_ticket" }, ", ", { code: "comment_ticket" }], ["Ticket IDs must match the scoped Linear team prefix."]],
              [[{ code: "vercel" }], [{ code: "list_deploys" }, ", ", { code: "redeploy" }], ["Deployment IDs validated against ", { code: "dpl_*" }, "."]],
              [[{ code: "pagos" }], [{ code: "pay" }], ["Requires positive ", { code: "amount_cents" }, "; respects spend caps & human checkpoint."]],
              [[{ code: "mcp" }], [{ code: "mcp:<server>:<tool>" }], ["Proxies upstream MCP servers registered in the Vault."]],
            ],
          },
        ],
      },
      {
        id: "outbound-dlp",
        title: "Outbound DLP secret scanner",
        blocks: [
          {
            type: "paragraph",
            segments: [
              "Before any Vault connector dispatches an HTTP call, ",
              { code: "scanOutboundParams()" },
              " recursively inspects every parameter string for GitHub tokens (",
              { code: "ghp_*" },
              ", ",
              { code: "github_pat_*" },
              "), API keys (",
              { code: "sk-*" },
              ", ",
              { code: "xoxb-*" },
              "), AWS access keys (",
              { code: "AKIA*" },
              "), PEM private key blocks, JWTs, US SSNs, and verbatim Vault secrets. Findings report only the category and field path—never the secret value.",
            ],
          },
        ],
      },
    ],
    prev: { label: "The Chief", href: "/docs/concepts/chief" },
    next: { label: "Roles & Guardrails", href: "/docs/concepts/roles" },
  },
  {
    slug: "concepts/roles",
    title: "Roles & Guardrails",
    description:
      "Composable grant and restrict role algebra with L1–L4 autonomy levels, versioned revocation, and zero transport coupling.",
    sections: [
      {
        id: "role-algebra",
        title: "Composable grant + restrict algebra",
        blocks: [
          {
            type: "paragraph",
            segments: [
              "Agents can hold one role (",
              { code: "role_id" },
              ") or stack multiple roles (",
              { code: "role_ids" },
              "). Roles operate in two modes:",
            ],
          },
          {
            type: "list",
            items: [
              [
                { code: "mode: \"grant\"" },
                " (default): unions capabilities and expands the agent's ceiling across assigned grant roles.",
              ],
              [
                { code: "mode: \"restrict\"" },
                ": acts as a monotonic guardrail—intersecting the effective ceiling with ",
                { code: "scope_restrictions" },
                " and removing any ",
                { code: "denied_capabilities" },
                ".",
              ],
            ],
          },
        ],
      },
      {
        id: "autonomy-levels",
        title: "Autonomy levels & kill switches",
        blocks: [
          {
            type: "table",
            headers: ["Level", "Typical usage"],
            rows: [
              [[{ code: "L1_OBSERVE" }], ["Read-only inspection and triage; zero writes or spend."]],
              [[{ code: "L2_ASSISTED" }], ["Drafting issues or PRs with human checkpoint on sensitive changes."]],
              [[{ code: "L3_AUTONOMOUS" }], ["Bounded autonomous execution with tight TTL, call quotas, and spend caps."]],
              [[{ code: "L4_ORCHESTRATOR" }], ["Lead agents allowed to delegate attenuated sub-passports to worker roles."]],
            ],
          },
          {
            type: "paragraph",
            segments: [
              "Setting ",
              { code: "active: false" },
              " on a role acts as an instant role-wide kill switch. Every role customization increments ",
              { code: "version" },
              ", and raising ",
              { code: "revoked_before_version" },
              " invalidates passports minted under older role versions.",
            ],
          },
        ],
      },
    ],
    prev: { label: "The Vault", href: "/docs/concepts/vault" },
    next: { label: "Travel Log", href: "/docs/concepts/travel-log" },
  },
  {
    slug: "concepts/travel-log",
    title: "Travel Log",
    description:
      "Tamper-evident SHA-256 hash-chained audit ledger capturing every passport issuance, delegation, execution, approval, and quarantine.",
    sections: [
      {
        id: "hash-chain",
        title: "Hash-chained audit trail",
        blocks: [
          {
            type: "paragraph",
            segments: [
              "Every event recorded by the Authority—issuance, delegation, deterministic block, semantic quarantine, human approval, or Vault execution—is appended to the Travel Log with ",
              { code: "prev_hash" },
              " and ",
              { code: "entry_hash" },
              " computed over the canonical trace and signed request text.",
            ],
          },
          {
            type: "code",
            filename: "terminal",
            lang: "bash",
            code: `# Inspect the latest audit events & verify hash-chain integrity
curl -s http://localhost:3000/api/audit | jq '{ valid: .chain_valid, count: (.traces | length) }'`,
          },
        ],
      },
      {
        id: "provenance",
        title: "End-to-end provenance",
        blocks: [
          {
            type: "paragraph",
            segments: [
              "Every Vault execution carries a structured provenance payload (",
              { code: "passport_id" },
              ", ",
              { code: "agent_id" },
              ", full ancestor ",
              { code: "chain" },
              ", and ",
              { code: "root_principal" },
              "), so downstream systems and auditors can trace any external issue, PR, or payment back to the exact human mandate and delegation chain.",
            ],
          },
        ],
      },
    ],
    prev: { label: "Roles & Guardrails", href: "/docs/concepts/roles" },
    next: { label: "Kill Switch", href: "/docs/concepts/kill-switch" },
  },
  {
    slug: "concepts/kill-switch",
    title: "Kill Switch",
    description:
      "Instant cascading revocation across parent passports, delegated sub-passports, and active MCP Bearer tokens.",
    sections: [
      {
        id: "cascading-revocation",
        title: "How cascading revocation works",
        blocks: [
          {
            type: "paragraph",
            segments: [
              "Revoking a parent passport marks it ",
              { code: "REVOKED" },
              " in the Authority store and revokes any linked MCP OAuth access tokens. Because Layer 1 checks ",
              { code: "isChainActive()" },
              " across every ancestor embedded in ",
              { code: "parent_passport" },
              ", every child and grandchild sub-passport is invalidated on the very next call—with zero propagation delay.",
            ],
          },
          {
            type: "code",
            filename: "terminal",
            lang: "bash",
            code: `curl -X POST http://localhost:3000/api/passports/psp_9f2a8c4e/revoke \\
  -H "Content-Type: application/json" \\
  -H "Authorization: Bearer $HUMAN_KEY" \\
  -d '{ "reason": "Suspected prompt injection on worker thread" }'`,
          },
        ],
      },
      {
        id: "revocation-scopes",
        title: "Levels of emergency stop",
        blocks: [
          {
            type: "list",
            items: [
              [{ bold: "Single passport (+ subtree):" }, " Revoke one ", { code: "passport_id" }, " to stop a task and all its delegated sub-agents."],
              [{ bold: "Agent suspension:" }, " Set an agent's status to ", { code: "SUSPENDED" }, " or ", { code: "REVOKED" }, " to block new mints and executions."],
              [{ bold: "Role kill switch:" }, " Set ", { code: "active: false" }, " on a role to freeze every agent bound to that role immediately."],
            ],
          },
        ],
      },
    ],
    prev: { label: "Travel Log", href: "/docs/concepts/travel-log" },
    next: { label: "How it works internally", href: "/docs/internals" },
  },
];
