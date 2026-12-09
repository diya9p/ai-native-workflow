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
}

export interface NodeResult {
  output: Json;
  /** Which output handle to continue on. Defaults to "main". */
  handle?: string;
}

export type NodeExecutor = (ctx: NodeExecutionContext) => Promise<NodeResult>;

/** Makes any value plain JSON (drops functions, Dates become strings, etc). */
export function toJson(value: unknown): Json {
  if (value === undefined) return null;
  return JSON.parse(JSON.stringify(value)) as Json;
}
