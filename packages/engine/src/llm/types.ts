import type { LlmUsage } from "./models";

/**
 * A provider-neutral chat interface. Nodes talk to this, never to a vendor SDK,
 * so swapping or adding a provider touches one adapter file.
 */
export interface ToolSpec {
  name: string;
  description: string;
  /** JSON Schema for the tool's arguments (type: "object"). */
  parameters: Record<string, unknown>;
}

export interface ToolCall {
  id: string;
  name: string;
  args: Record<string, unknown>;
}

export type ChatItem =
  | { role: "user"; text: string }
  /**
   * `providerContent` keeps the provider's raw assistant message so it can be
   * sent back unchanged on the next turn (Anthropic requires thinking blocks
   * to be echoed back as-is in a tool loop).
   */
  | { role: "assistant"; text: string; toolCalls: ToolCall[]; providerContent?: unknown }
  | { role: "tool"; results: { callId: string; content: string; isError?: boolean }[] };

export interface ChatRequest {
  /** "<provider>:<model id>" */
  model: string;
  system?: string;
  messages: ChatItem[];
  tools?: ToolSpec[];
  maxTokens?: number;
}

export interface ChatResponse {
  text: string;
  toolCalls: ToolCall[];
  /** Raw assistant message for the next turn (see ChatItem). */
  providerContent?: unknown;
  usage: LlmUsage;
  stopReason: string;
}

export interface LlmClient {
  chat(req: ChatRequest): Promise<ChatResponse>;
  /** Which providers have an API key configured. */
  available(): Record<string, boolean>;
}
