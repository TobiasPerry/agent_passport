import { experimental_decide as decide, type Experimental_DecisionQuestion } from "ai";
import { getVaultSecrets } from "../store";

// Jev (TypeSafe AI) through Vercel AI Gateway: returns a probability per yes/no question.
const MODEL = "typesafe-ai/jev-1.14.0";
export const JEV_TIMEOUT_MS = 4000;

type BooleanQuestion = Experimental_DecisionQuestion & { type: "boolean" };

export const bool = (criteria: { true: string; false: string }, instructions: string) =>
  ({ type: "boolean", instructions, criteria }) as const;

export async function ask(
  state: string | Record<string, string>,
  questions: Record<string, BooleanQuestion>,
  abortSignal: AbortSignal
): Promise<Record<string, number>> {
  const { answers } = await decide({ model: MODEL, state, questions, abortSignal, maxRetries: 1 });
  return Object.fromEntries(Object.entries(answers).map(([k, a]) => [k, a.probability]));
}

/** Runs `fn`, or explains why Jev could not be used so the caller can fall back. */
export async function tryJev<T>(fn: () => Promise<T>): Promise<{ value: T } | { reason: string }> {
  if (getVaultSecrets().mock_mode) return { reason: "mock mode is on" };
  if (!process.env.AI_GATEWAY_API_KEY) return { reason: "AI_GATEWAY_API_KEY is not set" };
  try {
    return { value: await fn() };
  } catch (e) {
    return { reason: `LLM call failed: ${(e instanceof Error ? e.message : String(e)).split("\n")[0]}` };
  }
}

const normalise = (s: string) =>
  s
    .toLowerCase()
    .replace(/[\u200b-\u200f\u2060\ufeff]/g, "")
    .replace(/\[\.\]|\(\.\)|\s+dot\s+/g, ".");

/** "Vercel" or "vercel.com" both name vercel.com; "vercel-billing.com" does not. */
export function namesPayee(text: string, payee: string): boolean {
  // ponytail: "Vercel" also matches vercel.<other-tld>; the passport's merchant allowlist stops those.
  const name = normalise(payee).trim().replace(/\.[a-z]+$/, "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return name !== "" && new RegExp(`(?<![\\w-])${name}(?![\\w-])`).test(normalise(text));
}

export const containsPayee = (text: string, payee: string) => normalise(text).includes(normalise(payee).trim());
