# `@agent-passport/contracts`

The shared vocabulary of Agent Passport: Zod schemas and the TypeScript types inferred from them. It has no runtime dependencies besides `zod` and no UI code, so the server (`@agent-passport/core`), the web app and the client SDK all import the same definitions and validate the same shapes.

Everything lives in [`src/index.ts`](./src/index.ts).

## Main types

| Type | What it is |
| --- | --- |
| `AgentPassport` | The credential. `passport_id`, `issuer_id`, `subject_agent_id` + `subject_pubkey` (who may use it), `mandate_intent` (the task, signed), `house_rules`, `scope`, `issued_at` / `expires_at`, `status`, `signature` (Ed25519 over the canonical payload). A sub-passport carries its whole chain in `parent_passport`, back to the root. `sub` / `act` follow RFC 8693 (the human on whose behalf, and the acting agent). |
| `CapabilityScope` | What a passport allows: `providers`, `actions` (`github:create_issue`, `pagos:pay`, `mcp:<server>:<tool>`), `allowed_resources` (repos, merchant domains, or `*`), `max_spend_cents`, `max_spend_per_tx_cents`, `human_approval_above_cents`, `max_calls`, `max_delegation_depth`, `valid_hours_utc`, `idle_ttl_seconds`, `param_rules`, `dry_run`, `require_approvals`. |
| `PassportStatus` | `ACTIVE`, `QUARANTINED` (suspended after suspicious behavior), `REVOKED`, `EXPIRED`. |
| `ExecutionRequest` | One action an agent wants to run: the passport, `provider`, `action`, `resource`, `amount_cents`, `params`, optional `untrusted_context`, plus `nonce`, `request_timestamp` and `request_signature` (signed with the agent's private key) for anti-replay. |
| `Verdict` | `ALLOW < ESCALATE < DENY`. Checks are combined by taking the most severe. |
| `TraceEvent` | One entry in the audit log (`MINT`, `DELEGATE`, `EXECUTE`, `REVOKE`, `QUARANTINE`, `APPROVE`, `AUTH_DENIED`, `ROLE_CHANGE`, `CONFIG_CHANGE`) with `status` (`APPROVED`, `PENDING_APPROVAL`, `BLOCKED`), the deterministic and semantic verdicts with reasons, `prev_hash` (hash chain) and `authority_signature` (root signature over the event). |
| `AgentProfile`, `AgentRole`, `AutonomyLevel` | A registered agent, the roles that cap what it can ever be given (`grant` / `restrict` modes), and its autonomy level `L1_OBSERVE` … `L4_ORCHESTRATOR`. |
| `HumanPrincipal`, `PrincipalIdentity`, `AuthorityCapability`, `AuthorizationDecision` | People and what they may do in the Authority (approve, revoke, edit the vault…). |
| `CimdMetadata`, `ConnectedCimdClient` | OAuth 2.1 Client ID Metadata Documents for agents that connect over MCP with OAuth. |
| `UpstreamMcpServerSummary`, `UpstreamMcpTool`, `VaultSummary` | What the vault holds, without secrets. |
| `PassportRequestInput`, `PassportDelegateInput`, `CreateAgentInput`, `VaultUpdateInput` | Request bodies of the HTTP API. |

## Usage

```ts
import { AgentPassportSchema, type CapabilityScope } from "@agent-passport/contracts";

const passport = AgentPassportSchema.parse(json); // throws on a malformed passport
```

Inside this monorepo the package is consumed as TypeScript source (`main: ./src/index.ts`); Next.js transpiles it.
