import { NODE_SPECS } from "../catalog";
import { findWorkflowIssues } from "../graph";
import { autoLayout } from "../layout";
import type { LlmUsage } from "../llm/models";
import { addUsage, DEFAULT_MODEL } from "../llm/models";
import type { ChatItem, LlmClient } from "../llm/types";
import { extractJson } from "../nodes/llm";
import type { Json, WorkflowDefinition } from "../types";

/**
 * Text-to-workflow: turn "when a Razorpay payment over ₹5,000 arrives, ask a
 * manager to approve, then post to Slack" into a graph.
 *
 * The model only ever sees our node catalog and returns JSON. We never trust
 * that JSON: it goes through the same validator as a hand-drawn workflow, and
 * if it has problems we send them back and ask for a fix (up to MAX_ATTEMPTS).
 * Positions are computed by autoLayout, not by the model.
 */
const MAX_ATTEMPTS = 3;

export function catalogForPrompt(): string {
  return NODE_SPECS.map((s) => {
    const fields = s.fields.map((f) => `    - ${f.key} (${f.type}${f.options ? `: ${f.options.join(" | ")}` : ""}): ${f.label}`).join("\n");
    return [
      `- type: ${s.type} (${s.kind})`,
      `  ${s.description}`,
      `  outputs: ${s.outputs.join(", ")}`,
      `  params:`,
      fields || "    (none)",
      `  example params: ${JSON.stringify(s.defaults)}`,
    ].join("\n");
  }).join("\n");
}

export function generationSystemPrompt(model: string = DEFAULT_MODEL): string {
  return `You design workflows for a visual automation tool. A workflow is a directed acyclic graph of nodes.

Available node types:
${catalogForPrompt()}

Rules:
- Exactly one trigger node (a type starting with "trigger."). Pick the one that matches how the workflow starts: webhook for incoming events (payments, messages, forms), schedule for "every day/hour", manual otherwise.
- Use only the node types above. For services with no dedicated node, use http.request against their public API, and put secrets in headers as placeholders like "Bearer <YOUR_API_KEY>".
- Settings can reference data with templates: {{ input.x }} is the previous node's output, {{ trigger.body.x }} is the webhook body, {{ nodes["Node name"].x }} is any earlier node's output.
- A webhook trigger's output looks like { method, headers, query, body }.
- logic.condition and human.approval have two outputs; set sourceHandle on their outgoing edges ("true"/"false" or "approved"/"rejected"). Other nodes use "main".
- Node names must be unique and short (they appear on the canvas).
- AI nodes (ai.llm, ai.agent) use model "${model}" unless the user names another.

Reply with JSON only, in this shape:
{"name": "short workflow name", "nodes": [{"id": "n1", "type": "...", "name": "...", "params": {...}}], "edges": [{"source": "n1", "target": "n2", "sourceHandle": "main"}]}`;
}

export interface GeneratedWorkflow {
  name: string;
  definition: WorkflowDefinition;
  /** Problems left after the last attempt ([] when the graph is runnable). */
  issues: string[];
  attempts: number;
  usage: LlmUsage | undefined;
}

/** Turns the model's loose JSON into a WorkflowDefinition with ids and layout. */
export function toDefinition(raw: unknown): { name: string; definition: WorkflowDefinition } {
  const obj = (raw ?? {}) as { name?: unknown; nodes?: unknown; edges?: unknown };
  const nodes = (Array.isArray(obj.nodes) ? obj.nodes : []).map((n: Record<string, unknown>, i: number) => ({
    id: String(n.id ?? `n${i + 1}`),
    type: String(n.type ?? ""),
    name: String(n.name ?? n.type ?? `Step ${i + 1}`),
    position: { x: 0, y: 0 },
    params: (n.params && typeof n.params === "object" ? n.params : {}) as Record<string, Json>,
  }));
  const edges = (Array.isArray(obj.edges) ? obj.edges : []).map((e: Record<string, unknown>, i: number) => ({
    id: `e${i + 1}`,
    source: String(e.source ?? ""),
    target: String(e.target ?? ""),
    sourceHandle: e.sourceHandle ? String(e.sourceHandle) : "main",
  }));
  return { name: String(obj.name ?? "Generated workflow"), definition: autoLayout({ nodes, edges }) };
}

export async function generateWorkflow(
  llm: LlmClient,
  description: string,
  options: { model?: string } = {},
): Promise<GeneratedWorkflow> {
  const model = options.model ?? DEFAULT_MODEL;
  const messages: ChatItem[] = [{ role: "user", text: description }];
  let usage: LlmUsage | undefined;
  let best: GeneratedWorkflow | undefined;

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const res = await llm.chat({ model, system: generationSystemPrompt(model), messages, maxTokens: 8_000 });
    usage = addUsage(usage, res.usage);

    let issues: string[];
    let parsed: { name: string; definition: WorkflowDefinition } | undefined;
    try {
      parsed = toDefinition(extractJson(res.text));
      issues = findWorkflowIssues(parsed.definition);
    } catch (err) {
      issues = [`Reply was not valid JSON: ${(err as Error).message}`];
    }

    if (parsed && (!best || issues.length < best.issues.length)) {
      best = { ...parsed, issues, attempts: attempt, usage };
    }
    if (parsed && issues.length === 0) break;

    // Self-repair: show the model exactly what the validator rejected.
    messages.push({ role: "assistant", text: res.text, toolCalls: [], providerContent: res.providerContent });
    messages.push({
      role: "user",
      text: `That workflow has problems:\n- ${issues.join("\n- ")}\nReturn the complete corrected workflow JSON.`,
    });
  }

  if (!best) throw new Error("The model did not produce a workflow. Try describing it differently.");
  return { ...best, usage };
}
