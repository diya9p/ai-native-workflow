import OpenAI from "openai";
import { estimateCostUsd } from "./models";
import type { ChatRequest, ChatResponse, ToolCall } from "./types";

type Msg = OpenAI.Chat.Completions.ChatCompletionMessageParam;

/**
 * Chat Completions adapter (official OpenAI SDK, function tools). Also used for
 * Gemini, Groq, Kimi and OpenRouter through their OpenAI-compatible endpoints.
 */
export function openaiChat(
  apiKey: string,
  options: { baseURL?: string; maxTokensParam?: "max_tokens" | "max_completion_tokens"; headers?: Record<string, string> } = {},
) {
  const client = new OpenAI({ apiKey, baseURL: options.baseURL, defaultHeaders: options.headers });
  const maxTokensParam = options.maxTokensParam ?? "max_completion_tokens";

  return async (modelRef: string, modelId: string, req: ChatRequest): Promise<ChatResponse> => {
    const messages: Msg[] = [];
    if (req.system) messages.push({ role: "system", content: req.system });
    for (const item of req.messages) {
      if (item.role === "user") messages.push({ role: "user", content: item.text });
      else if (item.role === "assistant") {
        messages.push({
          role: "assistant",
          content: item.text || null,
          ...(item.toolCalls.length
            ? {
                tool_calls: item.toolCalls.map((c) => ({
                  id: c.id,
                  type: "function" as const,
                  function: { name: c.name, arguments: JSON.stringify(c.args) },
                })),
              }
            : {}),
        });
      } else {
        for (const r of item.results) messages.push({ role: "tool", tool_call_id: r.callId, content: r.content });
      }
    }

    const completion = await client.chat.completions.create({
      model: modelId,
      messages,
      [maxTokensParam]: req.maxTokens ?? 16_000,
      ...(req.tools?.length
        ? { tools: req.tools.map((t) => ({ type: "function" as const, function: { name: t.name, description: t.description, parameters: t.parameters } })) }
        : {}),
    });

    const choice = completion.choices[0];
    const msg = choice?.message;
    const toolCalls: ToolCall[] = [];
    for (const call of msg?.tool_calls ?? []) {
      if (call.type !== "function") continue;
      let args: Record<string, unknown> = {};
      try {
        args = JSON.parse(call.function.arguments || "{}");
      } catch {
        args = { _raw: call.function.arguments };
      }
      toolCalls.push({ id: call.id, name: call.function.name, args });
    }
    if (msg?.refusal) throw new Error(`The model declined this request: ${msg.refusal}`);

    const inputTokens = completion.usage?.prompt_tokens ?? 0;
    const outputTokens = completion.usage?.completion_tokens ?? 0;
    return {
      text: msg?.content ?? "",
      toolCalls,
      stopReason: choice?.finish_reason ?? "unknown",
      usage: { model: modelRef, inputTokens, outputTokens, costUsd: estimateCostUsd(modelRef, inputTokens, outputTokens), calls: 1 },
    };
  };
}
