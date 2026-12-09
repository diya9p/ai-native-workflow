import Anthropic from "@anthropic-ai/sdk";
import { estimateCostUsd } from "./models";
import type { ChatRequest, ChatResponse, ToolCall } from "./types";

type Msg = Anthropic.Beta.Messages.BetaMessageParam;

/**
 * Anthropic adapter (official SDK).
 * Uses server-side refusal fallbacks ("default" routing): if the model declines
 * a request on policy grounds, the API retries it on a fallback model in the
 * same call instead of failing the step.
 */
export function anthropicChat(apiKey: string) {
  const client = new Anthropic({ apiKey });

  return async (modelRef: string, modelId: string, req: ChatRequest): Promise<ChatResponse> => {
    const messages: Msg[] = [];
    for (const item of req.messages) {
      if (item.role === "user") messages.push({ role: "user", content: item.text });
      else if (item.role === "assistant") {
        // Echo the raw content back unchanged (keeps thinking and tool_use blocks valid).
        messages.push({ role: "assistant", content: (item.providerContent as Msg["content"]) ?? item.text });
      } else {
        messages.push({
          role: "user",
          content: item.results.map((r) => ({
            type: "tool_result" as const,
            tool_use_id: r.callId,
            content: r.content,
            is_error: r.isError ?? false,
          })),
        });
      }
    }

    const response = await client.beta.messages.create({
      model: modelId,
      max_tokens: req.maxTokens ?? 16_000,
      ...(req.system ? { system: req.system } : {}),
      messages,
      ...(req.tools?.length
        ? {
            tools: req.tools.map((t) => ({
              name: t.name,
              description: t.description,
              input_schema: t.parameters as Anthropic.Beta.Messages.BetaTool["input_schema"],
            })),
          }
        : {}),
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
    });

    if (response.stop_reason === "refusal") {
      throw new Error("The model declined this request");
    }

    let text = "";
    const toolCalls: ToolCall[] = [];
    for (const block of response.content) {
      if (block.type === "text") text += block.text;
      else if (block.type === "tool_use") {
        toolCalls.push({ id: block.id, name: block.name, args: (block.input ?? {}) as Record<string, unknown> });
      }
    }

    const inputTokens = response.usage.input_tokens;
    const outputTokens = response.usage.output_tokens;
    return {
      text,
      toolCalls,
      providerContent: response.content,
      stopReason: response.stop_reason ?? "unknown",
      usage: { model: modelRef, inputTokens, outputTokens, costUsd: estimateCostUsd(modelRef, inputTokens, outputTokens), calls: 1 },
    };
  };
}
