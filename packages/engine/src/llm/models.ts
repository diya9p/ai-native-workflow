/**
 * Models the AI nodes can use, with list prices in USD per 1M tokens.
 *
 * Pure data, safe to import in the browser (the editor's model picker reads it).
 * Prices are standard-tier list prices checked in December 2026; they are used
 * to *estimate* cost per step, so update them when providers change pricing.
 */
export const PROVIDERS = ["anthropic", "openai", "gemini", "groq", "kimi", "openrouter"] as const;
export type Provider = (typeof PROVIDERS)[number];

export interface ProviderInfo {
  label: string;
  /** Environment variable that holds the server's key for this provider. */
  envVar: string;
  /** Where a user creates a key. */
  keysUrl: string;
  /** Has a free API tier (rate-limited), so it suits the free quota. */
  freeTier: boolean;
  /** Model used for workflow generation and as the default for new AI steps. */
  defaultModel: string;
  /**
   * OpenAI-compatible endpoint. Every provider except Anthropic speaks the
   * Chat Completions format, so one adapter covers them (see openai.ts).
   */
  baseURL?: string;
  /** Some compatible endpoints only accept the older max_tokens name. */
  maxTokensParam?: "max_tokens" | "max_completion_tokens";
}

export const PROVIDER_INFO: Record<Provider, ProviderInfo> = {
  anthropic: {
    label: "Anthropic",
    envVar: "ANTHROPIC_API_KEY",
    keysUrl: "https://console.anthropic.com/settings/keys",
    freeTier: false,
    defaultModel: "anthropic:claude-opus-5-5",
  },
  openai: {
    label: "OpenAI",
    envVar: "OPENAI_API_KEY",
    keysUrl: "https://platform.openai.com/api-keys",
    freeTier: false,
    defaultModel: "openai:gpt-6.2-sol",
  },
  gemini: {
    label: "Google Gemini",
    envVar: "GEMINI_API_KEY",
    keysUrl: "https://aistudio.google.com/apikey",
    freeTier: true,
    defaultModel: "gemini:gemini-3.8-flash",
    baseURL: "https://generativelanguage.googleapis.com/v1beta/openai/",
    maxTokensParam: "max_tokens",
  },
  groq: {
    label: "Groq",
    envVar: "GROQ_API_KEY",
    keysUrl: "https://console.groq.com/keys",
    freeTier: true,
    defaultModel: "groq:openai/gpt-oss-120b",
    baseURL: "https://api.groq.com/openai/v1",
    maxTokensParam: "max_tokens",
  },
  kimi: {
    label: "Kimi (Moonshot)",
    envVar: "MOONSHOT_API_KEY",
    keysUrl: "https://platform.kimi.ai/console/api-keys",
    freeTier: false,
    defaultModel: "kimi:kimi-k3",
    baseURL: "https://api.moonshot.ai/v1",
  },
  openrouter: {
    label: "OpenRouter",
    envVar: "OPENROUTER_API_KEY",
    keysUrl: "https://openrouter.ai/keys",
    freeTier: true,
    defaultModel: "openrouter:openrouter/free",
    baseURL: "https://openrouter.ai/api/v1",
    maxTokensParam: "max_tokens",
  },
};

export function isProvider(value: string): value is Provider {
  return (PROVIDERS as readonly string[]).includes(value);
}

export interface ModelInfo {
  /** "<provider>:<model id>", the value stored in node settings. */
  ref: string;
  provider: Provider;
  id: string;
  label: string;
  /** USD per 1M tokens; null when the price varies or isn't published as a list price. */
  inputPerMTok: number | null;
  outputPerMTok: number | null;
}

/**
 * The models offered in the picker. Any other "<provider>:<model id>" can be
 * typed in as a custom model; it just has no cost estimate.
 */
export const MODELS: ModelInfo[] = [
  { ref: "anthropic:claude-opus-5-5", provider: "anthropic", id: "claude-opus-5-5", label: "Claude Opus 5.5", inputPerMTok: 4, outputPerMTok: 20 },
  { ref: "anthropic:claude-sonnet-5-5", provider: "anthropic", id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5", inputPerMTok: 2, outputPerMTok: 10 },
  { ref: "anthropic:claude-haiku-5-5", provider: "anthropic", id: "claude-haiku-5-5", label: "Claude Haiku 5.5", inputPerMTok: 0.1, outputPerMTok: 0.5 },
  { ref: "openai:gpt-6.2-sol", provider: "openai", id: "gpt-6.2-sol", label: "GPT-6.2 Sol", inputPerMTok: 2, outputPerMTok: 10 },
  { ref: "openai:gpt-6.1-terra", provider: "openai", id: "gpt-6.1-terra", label: "GPT-6.1 Terra", inputPerMTok: 1, outputPerMTok: 5 },
  { ref: "openai:gpt-6-luna", provider: "openai", id: "gpt-6-luna", label: "GPT-6 Luna", inputPerMTok: 0.1, outputPerMTok: 0.5 },
  { ref: "gemini:gemini-3.8-flash", provider: "gemini", id: "gemini-3.8-flash", label: "Gemini 3.8 Flash", inputPerMTok: null, outputPerMTok: null },
  { ref: "groq:openai/gpt-oss-120b", provider: "groq", id: "openai/gpt-oss-120b", label: "GPT-OSS 120B on Groq", inputPerMTok: 0.33, outputPerMTok: 0.71 },
  { ref: "groq:openai/gpt-oss-20b", provider: "groq", id: "openai/gpt-oss-20b", label: "GPT-OSS 20B on Groq", inputPerMTok: 0.17, outputPerMTok: 0.36 },
  { ref: "groq:llama-3.3-70b-versatile", provider: "groq", id: "llama-3.3-70b-versatile", label: "Llama 3.3 70B on Groq", inputPerMTok: null, outputPerMTok: null },
  { ref: "kimi:kimi-k3", provider: "kimi", id: "kimi-k3", label: "Kimi K3", inputPerMTok: null, outputPerMTok: null },
  { ref: "openrouter:openrouter/free", provider: "openrouter", id: "openrouter/free", label: "OpenRouter free (auto-picked model)", inputPerMTok: 0, outputPerMTok: 0 },
];

/** "$2 / $10 per 1M tokens", "free" or "price varies", for model pickers. */
export function priceLabel(m: Pick<ModelInfo, "inputPerMTok" | "outputPerMTok">): string {
  if (m.inputPerMTok === null || m.outputPerMTok === null) return "price varies";
  if (m.inputPerMTok === 0 && m.outputPerMTok === 0) return "free";
  return `$${m.inputPerMTok} / $${m.outputPerMTok} per 1M tokens`;
}

export const DEFAULT_MODEL = "anthropic:claude-opus-5-5";

/** Splits "openai:gpt-6.2-sol" into provider and model id. Unknown models are allowed (no price). */
export function parseModelRef(ref: string): { provider: Provider; id: string } {
  const i = ref.indexOf(":");
  const provider = ref.slice(0, i);
  if (i <= 0 || !isProvider(provider) || i === ref.length - 1) {
    throw new Error(`Model "${ref}" must look like "<provider>:<model>", with provider one of ${PROVIDERS.join(", ")}`);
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
  if (!m || m.inputPerMTok === null || m.outputPerMTok === null) return null;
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
