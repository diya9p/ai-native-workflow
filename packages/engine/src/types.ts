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
  /** How the engine treats failures of this node (phase 3). Optional. */
  settings?: NodeSettings;
}

/**
 * Reliability settings that every action node shares, kept apart from
 * `params` because they are about how the engine runs the node, not what
 * the node does.
 */
export interface NodeSettings {
  /** Extra attempts after the first failure. 0 = no retries. */
  retries?: number;
  /** Wait before the first retry. Later retries wait longer (backoffFactor). */
  retryDelayMs?: number;
  /** Each retry waits backoffFactor times longer than the one before. */
  backoffFactor?: number;
  /**
   * "stop" (default): a failure fails the run.
   * "branch": the run continues on this node's "error" output instead.
   */
  onError?: "stop" | "branch";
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

/** Output handle a failed step takes when its node has onError: "branch". */
export const ERROR_HANDLE = "error";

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
  /** How many times the node ran (1 + retries used). */
  attempts?: number;
}

export interface RunResult {
  status: "success" | "failed" | "waiting" | "cancelled";
  /** Output of the last successful node in execution order. */
  output: Json;
  steps: StepRecord[];
  error?: string;
}
