import type { ChatRequest, ChatResponse, LlmClient } from "../src";
import { estimateCostUsd } from "../src";

/** Scripted LLM: returns the queued replies in order and records every request. */
export function fakeLlm(replies: Partial<ChatResponse>[]) {
  const requests: ChatRequest[] = [];
  const client: LlmClient = {
    available: () => ({ anthropic: true, openai: true }),
    async chat(req) {
      requests.push(structuredClone(req));
      const next = replies.shift();
      if (!next) throw new Error("fake LLM ran out of replies");
      return {
        text: "",
        toolCalls: [],
        stopReason: "end_turn",
        usage: { model: req.model, inputTokens: 100, outputTokens: 50, costUsd: estimateCostUsd(req.model, 100, 50), calls: 1 },
        ...next,
      };
    },
  };
  return { client, requests };
}
