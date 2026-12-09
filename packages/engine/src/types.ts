import type { LlmUsage } from "./llm/models";

/**
 * Core data model for a workflow.
 *
 * A workflow is a directed acyclic graph (DAG): nodes are steps, edges carry
 * data from one step's output to the next step's input. This is the exact JSON
 * shape that the editor saves and the worker executes.
 */

export type Json = string | number | boolean | null | Json[] | { [key: string]: Json };

export interface WorkflowNode {
  /** Stable id, never shown to users. Step results are keyed by it. */
  id: string;
  /** Node type from the catalog, e.g. "http.request". */
  type: string;
  /** Human name, unique per workflow. Templates can reference it: {{ nodes["Fetch user"].body }} */
  name: string;
  /** Canvas position. Only the editor cares about this. */
  position: { x: number; y: number };
  /** Node settings. String values may contain {{ templates }}. */
  params: Record<string, Json>;
}

export interface WorkflowEdge {
  id: string;
  source: string;
  target: string;
  /**
   * Which output of the source node this edge leaves from. Most nodes have a
   * single "main" output; the condition node has "true" and "false".
   */
  sourceHandle?: string | null;
}

export interface WorkflowDefinition {
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
}

/**
 * "waiting" means the step paused the run, e.g. a human approval. The run
 * resumes once the step is decided and becomes "success".
 */
export type StepStatus = "running" | "success" | "failed" | "skipped" | "waiting";

/** The persisted outcome of one node in one run. */
export interface StepRecord {
  nodeId: string;
  status: StepStatus;
  input?: Json;
  output?: Json;
  /** Output handle taken, e.g. "true" for a condition. */
  handle?: string;
  error?: string;
  startedAt: string;
  finishedAt?: string;
  durationMs?: number;
  /** Tokens and estimated cost, for AI nodes. */
  usage?: LlmUsage;
}

export interface RunResult {
  status: "success" | "failed" | "waiting";
  /** Output of the last successful node in execution order. */
  output: Json;
  steps: StepRecord[];
  error?: string;
}
