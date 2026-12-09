import { NodeExecutionError } from "../errors";
import type { NodeExecutor } from "./types";
import { toJson } from "./types";

/** Pulls a JSON object out of a model reply, tolerating ```json fences or chatter around it. */
export function extractJson(text: string): unknown {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
  const candidate = fenced?.[1] ?? text;
  const start = candidate.search(/[[{]/);
  const end = Math.max(candidate.lastIndexOf("}"), candidate.lastIndexOf("]"));
  if (start === -1 || end < start) throw new Error("no JSON found in the reply");
  return JSON.parse(candidate.slice(start, end + 1));
}

const asText = (v: unknown) => (typeof v === "string" ? v : JSON.stringify(v, null, 2));

/**
 * One prompt, one reply. Templates in the prompt were already filled in by the
 * executor, so `params.prompt` is the final text sent to the model.
 */
export const llm: NodeExecutor = async ({ params, services }) => {
  const json = params.outputFormat === "json";
  const system = [String(params.system ?? ""), json ? "Reply with one JSON object and nothing else." : ""]
    .filter(Boolean)
    .join("\n\n");

  const res = await services.llm.chat({
    model: String(params.model),
    system: system || undefined,
    messages: [{ role: "user", text: asText(params.prompt) }],
    maxTokens: Number(params.maxTokens ?? 4000),
  });

  if (!json) return { output: { text: res.text }, usage: res.usage };
  try {
    return { output: toJson(extractJson(res.text)), usage: res.usage };
  } catch (err) {
    throw new NodeExecutionError(`The model did not return valid JSON (${(err as Error).message})`, { text: res.text });
  }
};
