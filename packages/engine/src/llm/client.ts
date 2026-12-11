import { anthropicChat } from "./anthropic";
import { parseModelRef, PROVIDER_INFO, PROVIDERS, type Provider } from "./models";
import { openaiChat } from "./openai";
import type { ChatRequest, ChatResponse, LlmClient } from "./types";

/** API key per provider; a provider without one is unavailable. */
export type LlmKeys = Partial<Record<Provider, string>>;

type Adapter = (modelRef: string, modelId: string, req: ChatRequest) => Promise<ChatResponse>;

/**
 * Builds the LLM client from API keys (read from environment variables by the
 * caller). A provider without a key is simply unavailable; using one of its
 * models fails the step with a clear message instead of crashing the worker.
 */
export function createLlmClient(keys: LlmKeys): LlmClient {
  const adapters: Partial<Record<Provider, Adapter>> = {};
  for (const provider of PROVIDERS) {
    const key = keys[provider];
    if (!key) continue;
    const info = PROVIDER_INFO[provider];
    adapters[provider] =
      provider === "anthropic"
        ? anthropicChat(key)
        : openaiChat(key, {
            baseURL: info.baseURL,
            maxTokensParam: info.maxTokensParam,
            // OpenRouter uses these to show which app made the call.
            headers: provider === "openrouter" ? { "X-Title": "FlowForge" } : undefined,
          });
  }

  return {
    available: () => Object.fromEntries(PROVIDERS.map((p) => [p, !!adapters[p]])),
    async chat(req) {
      const { provider, id } = parseModelRef(req.model);
      const adapter = adapters[provider];
      if (!adapter) throw new Error(`No API key for ${PROVIDER_INFO[provider].label}. Set ${PROVIDER_INFO[provider].envVar} in the server environment.`);
      return adapter(req.model, id, req);
    },
  };
}

/** Reads every provider's key from environment variables (see PROVIDER_INFO.envVar). */
export function llmKeysFromEnv(env: Record<string, string | undefined>): LlmKeys {
  return Object.fromEntries(PROVIDERS.map((p) => [p, env[PROVIDER_INFO[p].envVar] || undefined])) as LlmKeys;
}

/** Used when no LLM is configured at all (e.g. tests or a bare install). */
export const noLlm: LlmClient = {
  available: () => ({ anthropic: false, openai: false }),
  chat: async () => {
    throw new Error("No AI provider is configured. Set a key such as GEMINI_API_KEY or ANTHROPIC_API_KEY.");
  },
};
