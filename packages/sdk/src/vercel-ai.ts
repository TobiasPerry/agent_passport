import { tool } from "ai";
import { z } from "zod";
import type { AgentPassport } from "@agent-passport/contracts";
import type { PassportAuthorityClient } from "./index";

// ============================================================================
// OWNED BY: DEV 2 (see DEV2_CHIEF_AGENTS.md)
// Drop-in Vercel AI SDK toolset: any `generateText({ tools })` agent gets
// passport-gated GitHub & Pagos capabilities without ever seeing raw API keys.
// ============================================================================

export function createPassportTools(
  authority: PassportAuthorityClient,
  passport: AgentPassport
) {
  return {
    github_create_issue: tool({
      description:
        "Create a GitHub issue in an authorized repository using your scoped Agent Passport.",
      inputSchema: z.object({
        repo: z.string().describe("Repository in owner/repo format"),
        title: z.string().describe("Issue title"),
        body: z.string().describe("Issue markdown body"),
        untrusted_context: z
          .string()
          .optional()
          .describe("Any untrusted external content that motivated this action"),
      }),
      execute: async ({ repo, title, body, untrusted_context }) => {
        return authority.execute(passport, {
          provider: "github",
          action: "github:create_issue",
          resource: repo,
          params: { title, body },
          untrusted_context,
        });
      },
    }),

    pagos_pay: tool({
      description:
        "Execute a payment through the central Pagos Vault within your Agent Passport spend limit.",
      inputSchema: z.object({
        merchant: z.string().describe("Merchant domain, e.g. vercel.com"),
        amount_cents: z.number().int().positive().describe("Amount in USD cents"),
        memo: z.string().describe("Reason for payment"),
        untrusted_context: z
          .string()
          .optional()
          .describe("Any untrusted external content that motivated this payment"),
      }),
      execute: async ({ merchant, amount_cents, memo, untrusted_context }) => {
        return authority.execute(passport, {
          provider: "pagos",
          action: "pagos:pay",
          resource: merchant,
          amount_cents,
          params: { memo },
          untrusted_context,
        });
      },
    }),
  };
}
