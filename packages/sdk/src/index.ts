import crypto from "node:crypto";
import type {
  AgentPassport,
  CapabilityScope,
  ExecutionResult,
  Provider,
  TraceEvent,
} from "@agent-passport/contracts";
import {
  generateAgentKeypair,
  signExecutionRequest,
  signRequest,
  type AgentKeypair,
} from "./crypto.js";

export {
  canonicalJson,
  generateAgentKeypair,
  signedText,
  signExecutionRequest,
  signRequest,
  signText,
  verifyText,
  type AgentKeypair,
} from "./crypto.js";

// ============================================================================
// OWNED BY: DEV 2 (see DEV2_CHIEF_AGENTS.md)
// Standalone headless client SDK for any external agent (Grok, Muse, Duet,
// CLI scripts, Node services, Vercel AI SDK agents) to connect to an Agent
// Passport Authority over HTTP.
// Zero @agent-passport/core, UI, or Next.js dependencies!
// ============================================================================

export interface PassportAuthorityConfig {
  /** Base URL of the Agent Passport Authority, e.g. "http://localhost:3000" */
  url: string;
  /** Registered agent id, e.g. "muse" | "grok" | "duet" | sub-agent id */
  agentId: string;
  /** The agent's Ed25519 private key (base64 PKCS8 DER). Auto-signs every request when set. */
  privkey?: string;
  /** How long requestPassport waits for a person to approve a passport that can spend. Default 5 minutes */
  approvalTimeoutMs?: number;
  /** Optional custom fetch implementation (defaults to global fetch) */
  fetchImpl?: typeof fetch;
}

export interface WaitForApprovalOptions {
  /** Maximum total time to wait for a human decision in ms. Default: 120_000 (2 minutes). */
  timeoutMs?: number;
  /** Minimum interval between poll requests in ms when server returns immediately. Default: 1_500. */
  pollIntervalMs?: number;
  /** Optional AbortSignal to cancel waiting early. */
  signal?: AbortSignal;
}

export interface WaitForApprovalResult {
  status: "APPROVED" | "BLOCKED" | "PENDING_APPROVAL";
  trace?: TraceEvent;
  execution?: ExecutionResult;
  passport?: AgentPassport;
  error?: string;
  timed_out?: boolean;
}

export interface DelegatePassportInput {
  subAgentId: string;
  subAgentName?: string;
  /** Optional client-held Ed25519 keypair for the sub-agent. Auto-generated client-side when omitted. */
  subAgentKeypair?: AgentKeypair;
  /** Optional pre-existing Ed25519 SPKI base64 public key (if the sub-agent's private key lives remotely). */
  subAgentPubkey?: string;
  task: string;
  requestedScope?: Partial<CapabilityScope>;
  houseRules?: string[];
  ttlSeconds?: number;
}

export interface DelegatePassportResult {
  passport: AgentPassport;
  trace: TraceEvent;
  chief_reasoning: string;
  /** Client-held Ed25519 keypair for the delegated sub-agent (private key never leaves the client). */
  subAgentKeypair: AgentKeypair;
  /** Ready-to-use PassportAuthorityClient pre-configured with `subAgentId` and `subAgentKeypair.privkey`. */
  subAuthority: PassportAuthorityClient;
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
    input: DelegatePassportInput
  ): Promise<DelegatePassportResult>;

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

  /**
   * Waits for a human decision on a `PENDING_APPROVAL` trace by polling
   * `GET /api/approvals/:traceId?wait=...` until resolved or `timeoutMs` elapses.
   */
  waitForApproval(
    traceId: string,
    options?: WaitForApprovalOptions
  ): Promise<WaitForApprovalResult>;
}

const MAX_LONG_POLL_WAIT_MS = 25_000;

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason ?? new Error("Aborted"));
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason ?? new Error("Aborted"));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export function createPassportAuthority(
  config: PassportAuthorityConfig
): PassportAuthorityClient {
  const baseUrl = config.url.replace(/\/$/, "");
  const fetchImpl = config.fetchImpl ?? globalThis.fetch;

  const maybeSign = <T extends object>(input: T): Record<string, unknown> => {
    const cleaned = JSON.parse(JSON.stringify(input)) as T;
    if (!config.privkey) {
      return cleaned as Record<string, unknown>;
    }
    return signRequest(cleaned, config.privkey);
  };

  return {
    async requestPassport(input) {
      const res = await fetchImpl(`${baseUrl}/api/passports/request`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          maybeSign({
            agent_id: config.agentId,
            task: input.task,
            ttl_seconds: input.ttlSeconds,
          })
        ),
      });
      let data = (await res.json()) as {
        passport?: AgentPassport;
        trace?: TraceEvent;
        chief_reasoning?: string;
        status?: string;
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || `Passport request failed (${res.status})`);
      }
      // 202: it can spend, so a person is deciding.
      const asked = data.trace?.trace_id;
      const deadline = Date.now() + (config.approvalTimeoutMs ?? 5 * 60_000);
      while (data.status === "PENDING_APPROVAL") {
        if (!asked) {
          throw new Error("Pending approval response missing trace_id");
        }
        if (Date.now() > deadline) {
          throw new Error(
            `Nobody has approved this passport yet (trace_id=${asked})`
          );
        }
        await sleep(1500);
        const pollRes = await fetchImpl(
          `${baseUrl}/api/passports/request?trace_id=${encodeURIComponent(asked)}`
        );
        data = (await pollRes.json()) as typeof data;
      }
      if (!data.passport || !data.trace) {
        throw new Error(data.error || "The passport was refused");
      }
      return {
        passport: data.passport,
        trace: data.trace,
        chief_reasoning: data.chief_reasoning ?? "",
      };
    },

    async delegate(parentPassport, input) {
      // Generate a fresh client-side Ed25519 keypair by default so the Authority
      // NEVER generates or stores the sub-agent's private key.
      const subAgentKeypair: AgentKeypair =
        input.subAgentKeypair ??
        (input.subAgentPubkey
          ? { pubkey: input.subAgentPubkey, privkey: "" }
          : generateAgentKeypair());

      const res = await fetchImpl(`${baseUrl}/api/passports/delegate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          maybeSign({
            parent_passport_id: parentPassport.passport_id,
            sub_agent_id: input.subAgentId,
            sub_agent_name: input.subAgentName,
            sub_agent_pubkey: subAgentKeypair.pubkey,
            task: input.task,
            requested_scope: input.requestedScope,
            house_rules: input.houseRules,
            ttl_seconds: input.ttlSeconds,
          })
        ),
      });
      const data = (await res.json()) as {
        passport?: AgentPassport;
        trace?: TraceEvent;
        chief_reasoning?: string;
        error?: string;
      };
      if (!res.ok || !data.passport || !data.trace) {
        throw new Error(data.error || `Delegation failed (${res.status})`);
      }

      const subAuthority = createPassportAuthority({
        url: baseUrl,
        agentId: input.subAgentId,
        ...(subAgentKeypair.privkey ? { privkey: subAgentKeypair.privkey } : {}),
        approvalTimeoutMs: config.approvalTimeoutMs,
        fetchImpl: config.fetchImpl,
      });

      return {
        passport: data.passport,
        trace: data.trace,
        chief_reasoning: data.chief_reasoning ?? "",
        subAgentKeypair,
        subAuthority,
      };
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
          // pre-signed the request, since it would not match their signature.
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

      const res = await fetchImpl(`${baseUrl}/api/execute`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...payload, request_signature }),
      });
      const data = (await res.json()) as {
        trace?: TraceEvent;
        execution?: ExecutionResult;
        error?: string;
      };
      // A 403 or 202 with a trace is a normal blocked / pending-approval result
      if (!data?.trace) {
        throw new Error(data?.error || `Execute failed (${res.status})`);
      }
      return {
        trace: data.trace,
        ...(data.execution ? { execution: data.execution } : {}),
      };
    },

    async waitForApproval(traceId, options) {
      const timeoutMs = options?.timeoutMs ?? 120_000;
      const pollIntervalMs = options?.pollIntervalMs ?? 1_500;
      const signal = options?.signal;
      const deadline = Date.now() + Math.max(0, timeoutMs);
      let lastTrace: TraceEvent | undefined;

      while (true) {
        if (signal?.aborted) {
          throw signal.reason ?? new Error("Aborted");
        }
        const remainingMs = Math.max(0, deadline - Date.now());
        const waitMs = Math.min(remainingMs, MAX_LONG_POLL_WAIT_MS);
        const reqStarted = Date.now();

        const res = await fetchImpl(
          `${baseUrl}/api/approvals/${encodeURIComponent(traceId)}?wait=${waitMs}`,
          {
            method: "GET",
            headers: { Accept: "application/json" },
            signal,
          }
        );

        const data = (await res.json().catch(() => ({}))) as {
          status?: "APPROVED" | "BLOCKED" | "PENDING_APPROVAL" | "PENDING" | "RESOLVED";
          trace?: TraceEvent;
          execution?: ExecutionResult;
          passport?: AgentPassport;
          error?: string;
          resolution?: {
            status?: "APPROVED" | "BLOCKED";
            trace?: TraceEvent;
            execution?: ExecutionResult;
            passport?: AgentPassport;
            error?: string;
          };
        };

        if (!res.ok && res.status !== 202) {
          throw new Error(
            data.error || `Approval status check failed (${res.status})`
          );
        }

        const effectiveTrace = data.resolution?.trace ?? data.trace;
        const effectiveExecution = data.resolution?.execution ?? data.execution;
        const effectivePassport = data.resolution?.passport ?? data.passport;
        const effectiveError = data.resolution?.error ?? data.error;

        if (effectiveTrace) {
          lastTrace = effectiveTrace;
        }

        const resolvedStatus =
          data.resolution?.status ??
          (data.status === "APPROVED" || data.status === "BLOCKED"
            ? data.status
            : effectiveTrace?.status);
        if (
          resolvedStatus === "APPROVED" ||
          resolvedStatus === "BLOCKED"
        ) {
          return {
            status: resolvedStatus,
            trace: effectiveTrace,
            execution: effectiveExecution,
            ...(effectivePassport ? { passport: effectivePassport } : {}),
            ...(effectiveError ? { error: effectiveError } : {}),
          };
        }

        const now = Date.now();
        if (now >= deadline) {
          return {
            status: "PENDING_APPROVAL",
            trace: lastTrace,
            timed_out: true,
            error: `Approval wait timed out after ${timeoutMs}ms (trace_id=${traceId})`,
          };
        }

        const elapsed = now - reqStarted;
        const delay = Math.min(
          Math.max(0, pollIntervalMs - elapsed),
          Math.max(0, deadline - now)
        );
        if (delay > 0) {
          await sleep(delay, signal);
        }
      }
    },
  };
}
