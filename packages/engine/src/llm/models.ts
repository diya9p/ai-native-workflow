/**
 * Models the AI nodes can use, with list prices in USD per 1M tokens.
 *
 * Pure data, safe to import in the browser (the editor's model picker reads it).
 * Prices are standard-tier list prices checked in December 2026; they are used
 * to *estimate* cost per step, so update them when providers change pricing.
 */
export type Provider = "anthropic" | "openai";

export interface ModelInfo {
  /** "<provider>:<model id>", the value stored in node settings. */
  ref: string;
  provider: Provider;
  id: string;
  label: string;
  inputPerMTok: number;
  outputPerMTok: number;
}

export const MODELS: ModelInfo[] = [
  { ref: "anthropic:claude-opus-5-5", provider: "anthropic", id: "claude-opus-5-5", label: "Claude Opus 5.5", inputPerMTok: 4, outputPerMTok: 20 },
  { ref: "anthropic:claude-sonnet-5-5", provider: "anthropic", id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5", inputPerMTok: 2, outputPerMTok: 10 },
  { ref: "anthropic:claude-haiku-5-5", provider: "anthropic", id: "claude-haiku-5-5", label: "Claude Haiku 5.5", inputPerMTok: 0.1, outputPerMTok: 0.5 },
  { ref: "openai:gpt-6.2-sol", provider: "openai", id: "gpt-6.2-sol", label: "GPT-6.2 Sol", inputPerMTok: 2, outputPerMTok: 10 },
  { ref: "openai:gpt-6.1-terra", provider: "openai", id: "gpt-6.1-terra", label: "GPT-6.1 Terra", inputPerMTok: 1, outputPerMTok: 5 },
  { ref: "openai:gpt-6-luna", provider: "openai", id: "gpt-6-luna", label: "GPT-6 Luna", inputPerMTok: 0.1, outputPerMTok: 0.5 },
];

export const DEFAULT_MODEL = "anthropic:claude-opus-5-5";

/** Splits "openai:gpt-6.2-sol" into provider and model id. Unknown models are allowed (no price). */
export function parseModelRef(ref: string): { provider: Provider; id: string } {
  const i = ref.indexOf(":");
  const provider = ref.slice(0, i);
  if (i <= 0 || (provider !== "anthropic" && provider !== "openai")) {
    throw new Error(`Model "${ref}" must look like "anthropic:<model>" or "openai:<model>"`);
  }
  return { provider, id: ref.slice(i + 1) };
}

export interface LlmUsage {
  model: string;
  inputTokens: number;
  outputTokens: number;
  /** Estimated from MODELS; null when the model has no known price. */
  costUsd: number | null;
  /** Number of LLM calls this usage covers (an agent makes several). */
  calls: number;
}

export function estimateCostUsd(modelRef: string, inputTokens: number, outputTokens: number): number | null {
  const m = MODELS.find((x) => x.ref === modelRef);
  if (!m) return null;
  return Math.round(((inputTokens * m.inputPerMTok + outputTokens * m.outputPerMTok) / 1_000_000) * 1e6) / 1e6;
}

export function addUsage(a: LlmUsage | undefined, b: LlmUsage): LlmUsage {
  if (!a) return b;
  return {
    model: a.model === b.model ? a.model : `${a.model}, ${b.model}`,
    inputTokens: a.inputTokens + b.inputTokens,
    outputTokens: a.outputTokens + b.outputTokens,
    costUsd: a.costUsd === null || b.costUsd === null ? null : Math.round((a.costUsd + b.costUsd) * 1e6) / 1e6,
    calls: a.calls + b.calls,
  };
}
