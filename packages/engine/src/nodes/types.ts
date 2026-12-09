import type { LlmClient } from "../llm/types";
import type { SecretStore } from "../secrets";
import type { LlmUsage } from "../llm/models";
import type { Json, WorkflowNode } from "../types";

export interface NodeExecutionContext {
  node: WorkflowNode;
  /** Settings after {{ templates }} are resolved and the zod schema is applied. */
  params: Record<string, unknown>;
  /** Output of the upstream node (or a map of outputs when several feed in). */
  input: Json;
  /** Everything templates can see: { input, trigger, nodes }. */
  scope: Record<string, unknown>;
  /** Aborted when the run is cancelled or times out. */
  signal: AbortSignal;
  /** Outside services, injected by whoever runs the engine (worker or tests). */
  services: NodeServices;
  /**
   * `${runId}:${nodeId}`. Stays the same across retries and resumes of this
   * step, so nodes that call outside APIs can pass it along and let the API
   * drop duplicates (at-least-once execution becomes effectively-once).
   */
  idempotencyKey: string;
}

export interface NodeServices {
  llm: LlmClient;
  /** Credentials for integration nodes, from server environment variables. */
  secrets: SecretStore;
}

export interface NodeResult {
  output: Json;
  /** Which output handle to continue on. Defaults to "main". */
  handle?: string;
  /** LLM tokens and cost spent by this step. */
  usage?: LlmUsage;
  /**
   * Pause the run here (human approval). `output` is stored on the waiting
   * step so the UI can show what needs deciding.
   */
  wait?: boolean;
}

export type NodeExecutor = (ctx: NodeExecutionContext) => Promise<NodeResult>;

/** Makes any value plain JSON (drops functions, Dates become strings, etc). */
export function toJson(value: unknown): Json {
  if (value === undefined) return null;
  return JSON.parse(JSON.stringify(value)) as Json;
}
