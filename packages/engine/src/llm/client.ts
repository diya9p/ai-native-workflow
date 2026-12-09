import { anthropicChat } from "./anthropic";
import { parseModelRef } from "./models";
import { openaiChat } from "./openai";
import type { ChatRequest, ChatResponse, LlmClient } from "./types";

type Adapter = (modelRef: string, modelId: string, req: ChatRequest) => Promise<ChatResponse>;

/**
 * Builds the LLM client from API keys (read from environment variables by the
 * caller). A provider without a key is simply unavailable; using one of its
 * models fails the step with a clear message instead of crashing the worker.
 */
export function createLlmClient(keys: { anthropicApiKey?: string; openaiApiKey?: string }): LlmClient {
  const adapters: Record<string, Adapter | undefined> = {
    anthropic: keys.anthropicApiKey ? anthropicChat(keys.anthropicApiKey) : undefined,
    openai: keys.openaiApiKey ? openaiChat(keys.openaiApiKey) : undefined,
  };
  const envName = { anthropic: "ANTHROPIC_API_KEY", openai: "OPENAI_API_KEY" } as const;

  return {
    available: () => ({ anthropic: !!adapters.anthropic, openai: !!adapters.openai }),
    async chat(req) {
      const { provider, id } = parseModelRef(req.model);
      const adapter = adapters[provider];
      if (!adapter) throw new Error(`No API key for ${provider}. Set ${envName[provider]} in the server environment.`);
      return adapter(req.model, id, req);
    },
  };
}

/** Used when no LLM is configured at all (e.g. tests or a bare install). */
export const noLlm: LlmClient = {
  available: () => ({ anthropic: false, openai: false }),
  chat: async () => {
    throw new Error("No LLM provider is configured. Set ANTHROPIC_API_KEY or OPENAI_API_KEY.");
  },
};
