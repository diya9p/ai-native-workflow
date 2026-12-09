import type { AgentTool } from "../catalog";
import { NodeExecutionError } from "../errors";
import type { LlmUsage } from "../llm/models";
import { addUsage } from "../llm/models";
import type { ChatItem, ToolCall } from "../llm/types";
import { resolveTemplates } from "../template";
import type { NodeExecutor } from "./types";
import { toJson } from "./types";

const MAX_TOOL_RESULT_CHARS = 8_000;
const TOOL_TIMEOUT_MS = 15_000;

async function runTool(tool: AgentTool, call: ToolCall, scope: Record<string, unknown>, signal: AbortSignal) {
  // Arguments placed in the URL are URL-encoded; body and headers get raw values.
  const encodedArgs = Object.fromEntries(
    Object.entries(call.args).map(([k, v]) => [k, encodeURIComponent(typeof v === "string" ? v : JSON.stringify(v))]),
  );
  const url = String(resolveTemplates(tool.url, { ...scope, args: encodedArgs }));
  const headers = resolveTemplates(tool.headers ?? {}, { ...scope, args: call.args }) as Record<string, string>;
  const rawBody = tool.body === undefined ? undefined : resolveTemplates(tool.body, { ...scope, args: call.args });
  const body = rawBody === undefined || tool.method === "GET" ? undefined : typeof rawBody === "string" ? rawBody : JSON.stringify(rawBody);
  if (body && typeof rawBody !== "string") headers["content-type"] ??= "application/json";

  const t0 = performance.now();
  try {
    const res = await fetch(url, {
      method: tool.method,
      headers,
      body,
      signal: AbortSignal.any([signal, AbortSignal.timeout(TOOL_TIMEOUT_MS)]),
    });
    const text = await res.text();
    return {
      ok: res.ok,
      status: res.status,
      ms: Math.round(performance.now() - t0),
      content: JSON.stringify({ status: res.status, body: text.slice(0, MAX_TOOL_RESULT_CHARS) }),
    };
  } catch (err) {
    return { ok: false, status: 0, ms: Math.round(performance.now() - t0), content: `Request failed: ${(err as Error).message}` };
  }
}

/**
 * A small tool-using agent loop, written by hand so every step is visible:
 *   1. send the task and the tool list to the model;
 *   2. if it asks for tools, call them (in parallel) and send the results back;
 *   3. repeat until it answers without asking for tools, or the round limit hits.
 * Tools are plain HTTP calls the workflow author defined, so the agent can only
 * reach the endpoints listed on the node.
 */
export const agent: NodeExecutor = async ({ params, scope, signal, services }) => {
  const tools = (params.tools ?? []) as AgentTool[];
  const model = String(params.model);
  const maxIterations = Number(params.maxIterations ?? 6);
  const task = typeof params.task === "string" ? params.task : JSON.stringify(params.task);

  const messages: ChatItem[] = [{ role: "user", text: task }];
  const trace: { round: number; tool: string; args: unknown; status: number; ok: boolean; ms: number }[] = [];
  let usage: LlmUsage | undefined;

  for (let round = 1; round <= maxIterations + 1; round++) {
    const lastRound = round > maxIterations;
    if (lastRound) {
      messages.push({ role: "user", text: "You have used all your tool calls. Give your final answer now, without tools." });
    }
    const res = await services.llm.chat({
      model,
      system: String(params.instructions ?? "") || undefined,
      messages,
      tools: tools.map((t) => ({ name: t.name, description: t.description, parameters: t.parameters })),
      maxTokens: Number(params.maxTokens ?? 4000),
    });
    usage = addUsage(usage, res.usage);

    if (res.toolCalls.length === 0 || lastRound) {
      return { output: toJson({ answer: res.text, rounds: round, toolCalls: trace }), usage };
    }

    messages.push({ role: "assistant", text: res.text, toolCalls: res.toolCalls, providerContent: res.providerContent });
    const results = await Promise.all(
      res.toolCalls.map(async (call) => {
        const tool = tools.find((t) => t.name === call.name);
        if (!tool) return { callId: call.id, content: `Unknown tool "${call.name}"`, isError: true };
        const r = await runTool(tool, call, scope, signal);
        trace.push({ round, tool: call.name, args: call.args, status: r.status, ok: r.ok, ms: r.ms });
        return { callId: call.id, content: r.content, isError: !r.ok };
      }),
    );
    messages.push({ role: "tool", results });
  }
  throw new NodeExecutionError("Agent stopped without an answer");
};
