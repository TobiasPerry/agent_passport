import type { DocPage } from "./types";

export const INTERNALS_PAGE: DocPage = {
  slug: "internals",
  title: "How it works internally",
  description:
    "What happens inside the Authority: how a task sentence becomes a passport scope, the checks every call goes through, and how keys, approvals and the audit log are kept.",
  prev: { label: "Kill Switch", href: "/docs/concepts/kill-switch" },
  next: { label: "Guides", href: "/docs/guides" },
  leadBlocks: [
    {
      type: "paragraph",
      segments: [
        "The engine is ",
        { code: "@agent-passport/core" },
        ". It has no UI and no HTTP server; ",
        { code: "apps/web" },
        " wraps it in Next.js routes and the MCP endpoint ",
        { code: "/api/mcp" },
        ". Types are shared through ",
        { code: "@agent-passport/contracts" },
        ", and agents you write yourself use ",
        { code: "@agent-passport/sdk" },
        ".",
      ],
    },
    {
      type: "diagram",
      title: "One request, end to end",
      code: `Agent ──request_passport("pay up to $20 at vercel.com")──▶ Issuance
                                                              │ ceiling (roles) ∩ proposal (Jev or keywords)
                                                              ▼
                                      spends money? ── yes ──▶ Checkpoint (a person grants / denies)
                                                              │ no
                                                              ▼
                                                    Ed25519-signed passport
Agent ──tools/call pagos_pay {...}──▶ /api/mcp
   │  identify (apk_ key or OAuth token) → map tool → action
   ▼
Layer 1 · deterministic  (signatures, live roles, scope, nonce, catalog, quotas, 3 strikes)
   ▼
Layer 2 · semantic       (Jev: serves task? leaks? injected orders? house rules?)
   ▼
verdict = max(L1, L2)    ALLOW → Vault runs it with the real key
                         ESCALATE → Checkpoint
                         DENY → blocked (injection → passport quarantined)
   ▼
Travel log: hash-chained, root-signed trace`,
    },
  ],
  sections: [
    {
      id: "scope",
      title: "How the scope is decided",
      blocks: [
        {
          type: "paragraph",
          segments: [
            "The agent sends one sentence. ",
            { code: "proposeScope()" },
            " in ",
            { code: "chief/issuance.ts" },
            " turns it into a scope in six steps.",
          ],
        },
        {
          type: "list",
          ordered: true,
          items: [
            [
              { bold: "Ceiling." },
              " The agent's roles set the most it can ever get: the union of ",
              { code: "grant" },
              " roles, intersected with ",
              { code: "restrict" },
              " roles and any per-agent override. Services with no key in the vault are dropped (unless mock mode is on).",
            ],
            [
              { bold: "Permission sets." },
              " 14 fixed sets (",
              { code: "repo-reader" },
              ", ",
              { code: "issue-reporter" },
              ", ",
              { code: "buyer" },
              "…), each with a description and a keyword regex. Jev (",
              { code: "typesafe-ai/jev-1.14.0" },
              " through Vercel AI Gateway) answers one yes/no question per set; probability ≥ 0.5 grants it. Without ",
              { code: "AI_GATEWAY_API_KEY" },
              ", in mock mode, or on error, the keyword regexes decide.",
            ],
            [
              { bold: "Upstream MCP tools" },
              " are picked tool by tool, so a ceiling wildcard like ",
              { code: "mcp:*" },
              " never reaches a passport.",
            ],
            [
              { bold: "Resources and money." },
              " The resources the task names (else the ceiling's), a spend cap parsed from ",
              { code: "$N" },
              ", and only merchants the task names. No money means no ",
              { code: "pagos:pay" },
              ".",
            ],
            [
              { bold: "Clamp." },
              " ",
              { code: "intersectScope(proposal, ceiling)" },
              ".",
            ],
            [
              { bold: "Grant or wait." },
              " A scope that cannot spend is signed at once. One that can spend waits in Checkpoint for a person (or a quorum).",
            ],
          ],
        },
        {
          type: "notice",
          text: "Passports last 1 hour by default, capped by the role's max TTL. Agents connecting through OAuth/CIMD skip the sentence: their OAuth scope is clamped to their role after a person consents.",
        },
      ],
    },
    {
      id: "checks",
      title: "The checks on every call",
      blocks: [
        { type: "subhead", text: "Layer 1 — deterministic (no LLM)" },
        {
          type: "paragraph",
          segments: [
            { code: "evaluateDeterministicPolicy()" },
            " in ",
            { code: "policy/enforce.ts" },
            " runs these checks, in order:",
          ],
        },
        {
          type: "list",
          ordered: true,
          items: [
            ["Passport chain: every Ed25519 signature, expiry, and that each child is a strict subset of its parent."],
            ["Request signature from the agent's key (SDK path; MCP calls are authenticated by their Bearer token)."],
            ["Every passport in the chain is still active, including idle TTL."],
            [
              { bold: "Live roles" },
              ": the agent is active and its roles still allow the provider, action, resource, spend and hours. Editing a role affects passports already issued.",
            ],
            ["Nonce and timestamp: ±60 s skew, nonces remembered 5 minutes (anti-replay)."],
            ["Action, resource and amount are inside the passport."],
            ["Catalog: the action exists and its params pass the Zod schema."],
            ["Quotas across the whole chain: calls, total spend, per-transaction cap, UTC hours, param rules. Over the approval threshold escalates."],
            [
              { bold: "Three strikes" },
              ": 3 denials within 60 s quarantine the passport and every sub-passport under it.",
            ],
          ],
        },
        { type: "subhead", text: "Layer 2 — semantic (Jev)" },
        {
          type: "paragraph",
          segments: [
            "For calls that write or spend, content the agent read earlier (its last 5 reads) is attached as untrusted context. Jev answers up to 7 groups of yes/no questions: does the call serve the task, fit its purpose, leak secrets, plant instructions, follow the house rules, open a backdoor, or obey orders found in outside content. ",
            { code: "THRESHOLDS" },
            " in ",
            { code: "chief/judge.ts" },
            " turn the probabilities into a verdict. Without the LLM, a keyword verdict is used and paying a merchant the task did not name escalates.",
          ],
        },
        { type: "subhead", text: "Combining" },
        {
          type: "table",
          headers: ["Verdict", "What happens"],
          rows: [
            [[{ code: "ALLOW" }], ["The vault runs the action with the real key."]],
            [[{ code: "ESCALATE" }], ["Pending in Checkpoint (and Slack / webhook). Once approved, Layer 1 runs again before executing."]],
            [[{ code: "DENY" }], ["Blocked. If injection was detected, the passport is quarantined."]],
          ],
        },
        {
          type: "paragraph",
          segments: [
            "The final verdict is the strictest of the two layers: ",
            { code: "ALLOW < ESCALATE < DENY" },
            ". An LLM can only make a call stricter, never let through something Layer 1 blocked.",
          ],
        },
      ],
    },
    {
      id: "vault",
      title: "Vault and execution",
      blocks: [
        {
          type: "list",
          items: [
            ["Keys never reach the agent: it only sees tool names. The vault adds the key server-side."],
            [
              "Any service can be added: an upstream MCP server (token or OAuth with PKCE and dynamic registration) or an HTTP API (one ",
              { code: "request" },
              " tool locked to its origin). Tools appear as ",
              { code: "<server>__<tool>" },
              " and map to ",
              { code: "mcp:<server>:<tool>" },
              ".",
            ],
            ["Outbound params are scanned for secrets (DLP) and blocked if they contain one. Replies from upstream servers have every vault secret redacted."],
            ["Upstream calls are SSRF-checked and DNS-pinned, with no redirects, 512 KB and 10 s limits."],
            ["Quota is reserved before the call and refunded on failure. Non-read actions are journaled so the kill switch can roll them back."],
            [
              "With ",
              { code: "MOCK_MODE=true" },
              ", built-in services return ",
              { code: "[MOCK]" },
              " results and the LLM is skipped.",
            ],
          ],
        },
      ],
    },
    {
      id: "audit",
      title: "Travel log (audit)",
      blocks: [
        {
          type: "paragraph",
          segments: [
            "Every event stores ",
            { code: "prev_hash" },
            " (SHA-256 of the previous event, signature included) and ",
            { code: "authority_signature" },
            " (Ed25519 by the root key over the event). ",
            { code: "verifyLog()" },
            " detects edited, reordered or forged entries.",
          ],
        },
      ],
    },
    {
      id: "persistence",
      title: "Persistence and encryption",
      blocks: [
        {
          type: "paragraph",
          segments: [
            "State lives in memory. Each request is wrapped in ",
            { code: "withAuthority()" },
            ": it reloads changed collections before the handler and flushes changes after, so several serverless instances stay in step. Storage is Postgres when ",
            { code: "DATABASE_URL" },
            " is set, otherwise a local folder. Collections are encrypted with AES-256-GCM (key from ",
            { code: "VAULT_KEY" },
            " or ",
            { code: "ROOT_PRIVKEY" },
            "); vault secrets are additionally encrypted per field with ",
            { code: "VAULT_MASTER_KEY" },
            ".",
          ],
        },
      ],
    },
    {
      id: "code-map",
      title: "Where to read the code",
      blocks: [
        {
          type: "table",
          headers: ["Path", "What"],
          rows: [
            [[{ code: "packages/core/src/chief/issuance.ts" }], ["Task sentence → scope, delegation"]],
            [[{ code: "packages/core/src/policy/enforce.ts" }], ["Layer 1 checks"]],
            [[{ code: "packages/core/src/chief/judge.ts" }], ["Layer 2 questions and thresholds"]],
            [[{ code: "packages/core/src/chief/runtime.ts" }], ["The whole path of one call, approvals"]],
            [[{ code: "packages/core/src/crypto/" }], ["Signing, attenuation, audit chain"]],
            [[{ code: "packages/core/src/vault/" }], ["Connectors, upstream MCP, OAuth, DLP"]],
            [[{ code: "apps/web/src/lib/agentMcp.ts" }], ["The MCP endpoint for connected agents"]],
          ],
        },
        {
          type: "paragraph",
          segments: [
            "Each package has its own README in the repository with more detail.",
          ],
        },
      ],
    },
  ],
};
