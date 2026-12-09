// Type-only import: nothing from the engine's runtime (e.g. node:vm) reaches the browser.
import type { Json, LlmUsage, ModelInfo, StepStatus, WorkflowDefinition } from "@anw/engine";

export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";

export interface WorkflowSummary {
  id: string;
  name: string;
  description: string;
  active: boolean;
  version: number;
  updatedAt: string;
}

export interface Workflow extends WorkflowSummary {
  definition: WorkflowDefinition;
  issues: string[];
}

export type RunStatus = "queued" | "running" | "success" | "failed" | "waiting" | "cancelled";

/** A run in one of these states will not change again. */
export const FINISHED_STATUSES: RunStatus[] = ["success", "failed", "cancelled"];

export interface RunSummary {
  id: string;
  status: RunStatus;
  triggerType: string;
  workflowVersion: number;
  error: string | null;
  attempts: number;
  costUsd: number | null;
  llmTokens: number | null;
  /** Set on replays: the original run and the step it re-ran from. */
  replayOf: string | null;
  replayFromNodeId: string | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
}

export interface RunStep {
  id: string;
  nodeId: string;
  nodeName: string;
  nodeType: string;
  seq: number;
  status: StepStatus;
  input: Json | null;
  output: Json | null;
  handle: string | null;
  error: string | null;
  startedAt: string;
  finishedAt: string | null;
  durationMs: number | null;
  usage: LlmUsage | null;
  /** 1 + retries used. */
  attempts: number;
  /** Copied from the run being replayed instead of executed again. */
  reused: boolean;
}

export interface RunDetail extends RunSummary {
  triggerPayload: Json | null;
  output: Json | null;
  steps: RunStep[];
}

export interface GeneratedWorkflow {
  name: string;
  definition: WorkflowDefinition;
  issues: string[];
  attempts: number;
  usage?: LlmUsage;
}

export class ApiError extends Error {
  constructor(message: string, public status: number, public issues: string[] = []) {
    super(message);
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_URL}${path}`, {
    ...init,
    headers: init?.body ? { "content-type": "application/json", ...init.headers } : init?.headers,
    cache: "no-store",
  });
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(data.error ?? `Request failed (${res.status})`, res.status, data.issues ?? []);
  return data as T;
}

export const api = {
  listWorkflows: () => request<WorkflowSummary[]>("/api/workflows"),
  createWorkflow: (name: string) => request<Workflow>("/api/workflows", { method: "POST", body: JSON.stringify({ name }) }),
  getWorkflow: (id: string) => request<Workflow>(`/api/workflows/${id}`),
  saveWorkflow: (id: string, body: { name?: string; definition?: WorkflowDefinition }) =>
    request<Workflow>(`/api/workflows/${id}`, { method: "PUT", body: JSON.stringify(body) }),
  setActive: (id: string, active: boolean) =>
    request<Workflow>(`/api/workflows/${id}/activate`, { method: "POST", body: JSON.stringify({ active }) }),
  deleteWorkflow: (id: string) => request<void>(`/api/workflows/${id}`, { method: "DELETE" }),
  runWorkflow: (id: string) => request<{ runId: string }>(`/api/workflows/${id}/run`, { method: "POST", body: "{}" }),
  listRuns: (id: string) => request<RunSummary[]>(`/api/workflows/${id}/runs?limit=30`),
  getRun: (runId: string) => request<RunDetail>(`/api/runs/${runId}`),
  decide: (runId: string, nodeId: string, decision: "approve" | "reject", comment?: string) =>
    request<{ runId: string }>(`/api/runs/${runId}/approvals/${encodeURIComponent(nodeId)}`, {
      method: "POST",
      body: JSON.stringify({ decision, comment }),
    }),
  cancelRun: (runId: string) => request<{ runId: string; status: string }>(`/api/runs/${runId}/cancel`, { method: "POST", body: "{}" }),
  /** Re-runs fromNodeId and everything after it as a new run. Without it: retry from where the run stopped. */
  replayRun: (runId: string, fromNodeId?: string) =>
    request<{ runId: string }>(`/api/runs/${runId}/replay`, { method: "POST", body: JSON.stringify(fromNodeId ? { fromNodeId } : {}) }),
  runEventsUrl: (runId: string) => `${API_URL}/api/runs/${runId}/events`,
  generateWorkflow: (description: string) =>
    request<GeneratedWorkflow>("/api/ai/generate-workflow", { method: "POST", body: JSON.stringify({ description }) }),
  providers: () => request<{ providers: Record<string, boolean>; models: ModelInfo[] }>("/api/ai/providers"),
  webhookUrl: (id: string) => `${API_URL}/webhooks/${id}`,
};

export function formatCost(usd: number | null | undefined): string {
  if (usd === null || usd === undefined) return "";
  if (usd === 0) return "$0";
  return usd < 0.01 ? `$${usd.toFixed(4)}` : `$${usd.toFixed(2)}`;
}
