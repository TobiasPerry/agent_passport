import type {
  AgentPassport,
  CapabilityScope,
  ExecutionResult,
  Provider,
  TraceEvent,
} from "@agent-passport/contracts";
import { signExecutionRequest } from "@agent-passport/core/crypto/passport";

// ============================================================================
// OWNED BY: DEV 2 (see DEV2_CHIEF_AGENTS.md)
// Headless client SDK for any external agent (Grok, Muse, Duet, CLI scripts,
// Vercel AI SDK agents) to connect to an Agent Passport Authority over HTTP.
// Zero UI / Next.js dependencies!
// ============================================================================

export interface PassportAuthorityConfig {
  /** Base URL of the Agent Passport Authority, e.g. "http://localhost:3000" */
  url: string;
  /** Registered agent id, e.g. "muse" | "grok" | "duet" | sub-agent id */
  agentId: string;
  /** Optional Ed25519 private key (base64) for client-side request signing */
  privkey?: string;
}

export interface PassportAuthorityClient {
  requestPassport(input: {
    task: string;
    ttlSeconds?: number;
  }): Promise<{
    passport: AgentPassport;
    trace: TraceEvent;
    chief_reasoning: string;
  }>;

  delegate(
    parentPassport: AgentPassport,
    input: {
      subAgentId: string;
      subAgentName?: string;
      subAgentPubkey?: string;
      task: string;
      requestedScope?: Partial<CapabilityScope>;
      houseRules?: string[];
      ttlSeconds?: number;
    }
  ): Promise<{
    passport: AgentPassport;
    trace: TraceEvent;
    chief_reasoning: string;
  }>;

  execute(
    passport: AgentPassport,
    input: {
      provider: Provider;
      action: string;
      resource: string;
      amount_cents?: number;
      params?: Record<string, unknown>;
      untrusted_context?: string;
      request_signature?: string;
    }
  ): Promise<{
    trace: TraceEvent;
    execution?: ExecutionResult;
  }>;
}

export function createPassportAuthority(
  config: PassportAuthorityConfig
): PassportAuthorityClient {
  const baseUrl = config.url.replace(/\/$/, "");

  return {
    async requestPassport(input) {
      const res = await fetch(`${baseUrl}/api/passports/request`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          agent_id: config.agentId,
          task: input.task,
          ttl_seconds: input.ttlSeconds,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || `Passport request failed (${res.status})`);
      }
      return data;
    },

    async delegate(parentPassport, input) {
      const res = await fetch(`${baseUrl}/api/passports/delegate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          parent_passport_id: parentPassport.passport_id,
          sub_agent_id: input.subAgentId,
          sub_agent_name: input.subAgentName,
          sub_agent_pubkey: input.subAgentPubkey,
          task: input.task,
          requested_scope: input.requestedScope,
          house_rules: input.houseRules,
          ttl_seconds: input.ttlSeconds,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || `Delegation failed (${res.status})`);
      }
      return data;
    },

    async execute(passport, input) {
      const payload = JSON.parse(
        JSON.stringify({
          passport,
          provider: input.provider,
          action: input.action,
          resource: input.resource,
          amount_cents: input.amount_cents,
          params: input.params ?? {},
          untrusted_context: input.untrusted_context,
          // Single use, so a captured request can't be sent again. Left out when the caller
          // signed the request, since it would not match their signature.
          ...(!input.request_signature && {
            nonce: crypto.randomUUID(),
            request_timestamp: Date.now(),
          }),
        })
      );
      const request_signature =
        input.request_signature ??
        (config.privkey
          ? signExecutionRequest(payload, config.privkey)
          : undefined);
      if (!request_signature) {
        throw new Error(
          "execute() needs config.privkey or input.request_signature to sign the request"
        );
      }

      const res = await fetch(`${baseUrl}/api/execute`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...payload, request_signature }),
      });
      const data = await res.json();
      // A 403 with a trace is a normal "blocked" result
      if (!data?.trace) {
        throw new Error(data?.error || `Execute failed (${res.status})`);
      }
      return data;
    },
  };
}
