import { generateObject } from "ai";
import { google } from "@ai-sdk/google";
import { openai } from "@ai-sdk/openai";
import type { z } from "zod";
import { getVaultSecrets } from "../store";

export async function llmObject<S extends z.ZodTypeAny>(opts: {
  schema: S;
  system: string;
  prompt: string;
  fallback: () => z.infer<S>;
}): Promise<{
  object: z.infer<S>;
  source: "llm" | "heuristic";
  fallback_reason?: string;
}> {
  const isOpenAI = process.env.LLM_PROVIDER === "openai";
  const keyVar = isOpenAI ? "OPENAI_API_KEY" : "GOOGLE_GENERATIVE_AI_API_KEY";
  const heuristic = (fallback_reason: string) => ({
    object: opts.fallback(),
    source: "heuristic" as const,
    fallback_reason,
  });

  if (getVaultSecrets().mock_mode) return heuristic("mock mode is on");
  if (!process.env[keyVar]) return heuristic(`${keyVar} is not set`);

  try {
    const { object } = await generateObject({
      model: isOpenAI ? openai("gpt-4o-mini") : google("gemini-2.5-flash"),
      schema: opts.schema,
      system: opts.system,
      prompt: opts.prompt,
      abortSignal: AbortSignal.timeout(4000),
      maxRetries: 0,
      providerOptions: isOpenAI
        ? undefined
        : { google: { thinkingConfig: { thinkingBudget: 0 } } },
    });
    return { object, source: "llm" };
  } catch (e) {
    return heuristic(`LLM call failed: ${e instanceof Error ? e.message : String(e)}`);
  }
}
