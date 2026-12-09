// Type-only import: nothing from the engine's runtime (e.g. node:vm) reaches the browser.
import type { Json, StepStatus, WorkflowDefinition } from "@anw/engine";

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

export type RunStatus = "queued" | "running" | "success" | "failed";

export interface RunSummary {
  id: string;
  status: RunStatus;
  triggerType: string;
  workflowVersion: number;
  error: string | null;
  attempts: number;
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
}

export interface RunDetail extends RunSummary {
  triggerPayload: Json | null;
  output: Json | null;
  steps: RunStep[];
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
  webhookUrl: (id: string) => `${API_URL}/webhooks/${id}`,
};
