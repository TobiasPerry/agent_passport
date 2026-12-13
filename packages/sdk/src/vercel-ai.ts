import { tool, type ToolSet } from "ai";
import { z } from "zod";
import type { AgentPassport } from "@agent-passport/contracts";
import { actionDef } from "@agent-passport/core/catalog";
import type { PassportAuthorityClient } from "./index";

// ============================================================================
// OWNED BY: DEV 2 (see DEV2_CHIEF_AGENTS.md)
// Drop-in Vercel AI SDK toolset: any `generateText({ tools })` agent gets one tool per
// action its passport allows, e.g. `github_create_issue`, without ever seeing raw API keys.
// ============================================================================

export function createPassportTools(
  authority: PassportAuthorityClient,
  passport: AgentPassport
): ToolSet {
  const tools: ToolSet = {};
  for (const action of passport.scope.actions) {
    const def = actionDef(action);
    if (!def) continue;
    tools[action.replace(":", "_")] = tool({
      description: def.describe,
      inputSchema: z.object({
        resource: z
          .string()
          .describe(`What to act on. Your passport allows: ${passport.scope.allowed_resources.join(", ")}`),
        ...(def.kind === "spend" && {
          amount_cents: z.number().int().positive().describe("Amount in USD cents"),
        }),
        params: def.params,
        untrusted_context: z
          .string()
          .optional()
          .describe("Any outside content you read that motivated this action, copied in full"),
      }),
      execute: async (input) => {
        const { resource, amount_cents, params, untrusted_context } = input as {
          resource: string;
          amount_cents?: number;
          params: Record<string, unknown>;
          untrusted_context?: string;
        };
        return authority.execute(passport, {
          provider: action.split(":")[0],
          action,
          resource,
          amount_cents,
          params,
          untrusted_context,
        });
      },
    });
  }
  return tools;
}
