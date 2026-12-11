// Type-only import: nothing from the engine's runtime (e.g. node:vm) reaches the browser.
import type { EvalCaseResult, EvalCheck, Json, LlmUsage, ModelInfo, Provider, StepStatus, WorkflowDefinition, WorkflowNode } from "@anw/engine";

declare global {
  interface Window {
    /** Set by app/layout.tsx from the API_URL env var when the page is served. */
    __ANW_API_URL__?: string;
  }
}

/**
 * The API address as the browser sees it. Read at runtime (layout.tsx injects it),
 * so one built image works on any host; NEXT_PUBLIC_API_URL is the build-time fallback.
 */
export function apiUrl(): string {
  const runtime = typeof window !== "undefined" ? window.__ANW_API_URL__ : undefined;
  return (runtime || process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000").replace(/\/$/, "");
}

const SESSION_KEY = "ff-session";

/** The signed-in session token, kept in this browser. */
export const session = {
  get: () => (typeof window !== "undefined" ? window.localStorage.getItem(SESSION_KEY) ?? "" : ""),
  set: (token: string) => window.localStorage.setItem(SESSION_KEY, token),
  clear: () => window.localStorage.removeItem(SESSION_KEY),
};

export interface User {
  id: string;
  email: string;
  name: string;
}

/** Sends the person to the log in page, then back to where they were. */
export function redirectToLogin() {
  if (typeof window === "undefined") return;
  const here = window.location.pathname + window.location.search;
  if (window.location.pathname.startsWith("/login") || window.location.pathname.startsWith("/signup")) return;
  window.location.assign(`/login?next=${encodeURIComponent(here)}`);
}

export interface IntegrationStatus {
  whatsapp: boolean;
  razorpay: boolean;
  sheets: boolean;
  verifyTwilio: boolean;
  verifyRazorpay: boolean;
  razorpayMode: "test" | "live" | null;
  publicApiUrl: string | null;
}

export interface WorkflowSummary {
  id: string;
  name: string;
  description: string;
  active: boolean;
  version: number;
  updatedAt: string;
}

export interface McpConfig {
  enabled: boolean;
  toolName: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface Workflow extends WorkflowSummary {
  definition: WorkflowDefinition;
  issues: string[];
  mcp: McpConfig | null;
}

export interface EvalCase {
  id: string;
  nodeId: string;
  name: string;
  input: Json | null;
  trigger: Json | null;
  nodes: Record<string, Json> | null;
  checks: EvalCheck[];
  sourceRunId: string | null;
  createdAt: string;
}

export interface EvalRunSummary {
  id: string;
  passed: number;
  total: number;
  costUsd: number;
  judgeCostUsd: number;
  durationMs: number;
  workflowVersion: number;
  node: WorkflowNode;
  createdAt: string;
}

export interface EvalRun extends EvalRunSummary {
  results: Array<EvalCaseResult & { caseId: string }>;
}

export type NewEvalCase = Pick<EvalCase, "name" | "checks"> & { input: Json | null; trigger?: Json; nodes?: Record<string, Json> };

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
  const token = session.get();
  const res = await fetch(`${apiUrl()}${path}`, {
    ...init,
    headers: {
      ...(init?.body ? { "content-type": "application/json" } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...init?.headers,
    },
    cache: "no-store",
  });
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && data.loginRequired) {
    session.clear();
    redirectToLogin();
  }
  if (!res.ok) throw new ApiError(data.error ?? `Request failed (${res.status})`, res.status, data.issues ?? []);
  return data as T;
}

export const api = {
  signup: (body: { name: string; email: string; password: string }) =>
    request<{ token: string; user: User }>("/api/auth/signup", { method: "POST", body: JSON.stringify(body) }),
  login: (body: { email: string; password: string }) =>
    request<{ token: string; user: User }>("/api/auth/login", { method: "POST", body: JSON.stringify(body) }),
  logout: () => request<void>("/api/auth/logout", { method: "POST", body: "{}" }),
  me: () => request<{ user: User }>("/api/auth/me"),
  authConfig: () => request<{ signupsOpen: boolean }>("/api/auth/config"),
  listWorkflows: () => request<WorkflowSummary[]>("/api/workflows"),
  createWorkflow: (name: string, extra?: { description?: string; definition?: WorkflowDefinition }) =>
    request<Workflow>("/api/workflows", { method: "POST", body: JSON.stringify({ name, ...extra }) }),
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
  // EventSource can't send headers, so the session token goes in the query string.
  runEventsUrl: (runId: string) => `${apiUrl()}/api/runs/${runId}/events?access_token=${encodeURIComponent(session.get())}`,
  listEvals: (workflowId: string, nodeId: string) =>
    request<{ cases: EvalCase[]; runs: EvalRunSummary[] }>(`/api/workflows/${workflowId}/evals?nodeId=${encodeURIComponent(nodeId)}`),
  addEval: (workflowId: string, nodeId: string, c: NewEvalCase) =>
    request<EvalCase>(`/api/workflows/${workflowId}/evals`, { method: "POST", body: JSON.stringify({ nodeId, ...c }) }),
  updateEval: (id: string, c: NewEvalCase) => request<EvalCase>(`/api/evals/${id}`, { method: "PUT", body: JSON.stringify(c) }),
  deleteEval: (id: string) => request<void>(`/api/evals/${id}`, { method: "DELETE" }),
  evalFromStep: (workflowId: string, runId: string, nodeId: string) =>
    request<EvalCase>(`/api/workflows/${workflowId}/evals/from-step`, { method: "POST", body: JSON.stringify({ runId, nodeId }) }),
  runEvals: (workflowId: string, nodeId: string) =>
    request<EvalRun>(`/api/workflows/${workflowId}/evals/run`, { method: "POST", body: JSON.stringify({ nodeId }) }),
  getEvalRun: (id: string) => request<EvalRun>(`/api/eval-runs/${id}`),
  saveMcp: (workflowId: string, config: McpConfig) =>
    request<{ mcp: McpConfig; exported: boolean }>(`/api/workflows/${workflowId}/mcp`, { method: "PUT", body: JSON.stringify(config) }),
  mcpSummary: () => request<{ endpoint: string; tokenRequired: boolean; tools: { workflowId: string; toolName: string }[] }>("/api/mcp"),
  mcpUrl: () => `${apiUrl()}/mcp`,
  generateWorkflow: (description: string) =>
    request<GeneratedWorkflow>("/api/ai/generate-workflow", { method: "POST", body: JSON.stringify({ description }) }),
  providers: () => request<AiProviders>("/api/ai/providers"),
  aiStatus: () => request<AiStatus>("/api/me/ai"),
  saveAiKey: (provider: AiProvider, key: string) =>
    request<AiStatus>(`/api/me/ai-keys/${provider}`, { method: "PUT", body: JSON.stringify({ key }) }),
  removeAiKey: (provider: AiProvider) => request<AiStatus>(`/api/me/ai-keys/${provider}`, { method: "DELETE" }),
  integrations: () => request<IntegrationStatus>("/api/integrations"),
  webhookUrl: (id: string) => `${apiUrl()}/webhooks/${id}`,
};

export type AiProvider = Provider;

/** What /api/ai/providers reports for the signed-in user. */
export interface AiProviders {
  providers: Record<AiProvider, boolean>;
  models: ModelInfo[];
  free: AiStatus["free"];
  ownKeys: AiStatus["ownKeys"];
  /** Model to use when none is picked, or null when no provider is usable. */
  defaultModel: string | null;
}

/** Whose key pays for AI calls: the user's own, or the free daily quota on the platform's keys. */
export interface AiStatus {
  available: Record<AiProvider, boolean>;
  ownKeys: Partial<Record<AiProvider, { last4: string; updatedAt: string }>>;
  platform: Record<AiProvider, boolean>;
  free: { limit: number; used: number; remaining: number; resetsAt: string };
  canSaveKeys: boolean;
}

export function formatCost(usd: number | null | undefined): string {
  if (usd === null || usd === undefined) return "";
  if (usd === 0) return "$0";
  return usd < 0.01 ? `$${usd.toFixed(4)}` : `$${usd.toFixed(2)}`;
}
