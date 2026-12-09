/**
 * Node catalog: what each node type is, which settings it takes, and which
 * outputs it has.
 *
 * This file has no Node.js-only imports, so the browser editor imports it too
 * (via "@anw/engine/catalog") to draw the palette and the settings forms. The
 * zod schemas here are the single source of truth for validation on both sides.
 */
import { z } from "zod";
import { DEFAULT_MODEL, MODELS } from "./llm/models";

export type NodeKind = "trigger" | "action";

export type FieldType = "text" | "textarea" | "number" | "select" | "json" | "code" | "keyvalue";

export interface FieldSpec {
  key: string;
  label: string;
  type: FieldType;
  options?: string[];
  /** Display text for select options, keyed by option value. */
  optionLabels?: Record<string, string>;
  placeholder?: string;
  help?: string;
}

export interface NodeSpec {
  type: string;
  kind: NodeKind;
  label: string;
  description: string;
  /** Output handle ids. Edges leave from one of these. */
  outputs: string[];
  fields: FieldSpec[];
  params: z.ZodType<Record<string, unknown>>;
  defaults: Record<string, unknown>;
  /** Palette section. */
  category: "Triggers" | "Actions" | "AI" | "People";
  /**
   * Settings whose {{ templates }} the node fills in itself, later, with its
   * own data (e.g. agent tools use {{ args.city }}). The executor leaves them as is.
   */
  deferTemplates?: string[];
}

const keyValue = z.record(z.string(), z.string());

const manualTrigger = {
  category: "Triggers",
  type: "trigger.manual",
  kind: "trigger",
  label: "Manual trigger",
  description: "Starts the workflow when you press Run in the editor or call the run API.",
  outputs: ["main"],
  fields: [
    { key: "samplePayload", label: "Test payload (JSON)", type: "json", help: "Used when you press Run in the editor." },
  ],
  params: z.object({ samplePayload: z.unknown().optional() }),
  defaults: { samplePayload: { hello: "world" } },
} satisfies NodeSpec;

const webhookTrigger = {
  category: "Triggers",
  type: "trigger.webhook",
  kind: "trigger",
  label: "Webhook / HTTP trigger",
  description:
    "Starts the workflow on an HTTP request to /webhooks/<workflowId>. 'async' answers 202 at once (webhook); 'sync' waits and returns the last node's output (HTTP endpoint).",
  outputs: ["main"],
  fields: [
    { key: "method", label: "Method", type: "select", options: ["POST", "GET", "PUT", "ANY"] },
    { key: "responseMode", label: "Response", type: "select", options: ["async", "sync"] },
  ],
  params: z.object({
    method: z.enum(["POST", "GET", "PUT", "ANY"]).default("POST"),
    responseMode: z.enum(["async", "sync"]).default("async"),
  }),
  defaults: { method: "POST", responseMode: "async" },
} satisfies NodeSpec;

const scheduleTrigger = {
  category: "Triggers",
  type: "trigger.schedule",
  kind: "trigger",
  label: "Schedule",
  description: "Starts the workflow on a cron schedule while the workflow is active.",
  outputs: ["main"],
  fields: [
    { key: "cron", label: "Cron expression", type: "text", placeholder: "*/5 * * * *", help: "minute hour day month weekday" },
    { key: "timezone", label: "Time zone", type: "text", placeholder: "Asia/Kolkata" },
  ],
  params: z.object({
    cron: z.string().min(1, "cron is required"),
    timezone: z.string().default("Asia/Kolkata"),
  }),
  defaults: { cron: "*/5 * * * *", timezone: "Asia/Kolkata" },
} satisfies NodeSpec;

const httpRequest = {
  category: "Actions",
  type: "http.request",
  kind: "action",
  label: "HTTP request",
  description: "Calls any HTTP API. JSON responses are parsed automatically.",
  outputs: ["main"],
  fields: [
    { key: "method", label: "Method", type: "select", options: ["GET", "POST", "PUT", "PATCH", "DELETE"] },
    { key: "url", label: "URL", type: "text", placeholder: "https://api.example.com/items/{{ input.id }}" },
    { key: "headers", label: "Headers", type: "keyvalue" },
    { key: "body", label: "Body (JSON or text)", type: "json" },
    { key: "timeoutMs", label: "Timeout (ms)", type: "number" },
    { key: "failOnHttpError", label: "Fail on 4xx/5xx", type: "select", options: ["true", "false"] },
    {
      key: "sendIdempotencyKey",
      label: "Send Idempotency-Key",
      type: "select",
      options: ["true", "false"],
      help: "POST/PUT/PATCH/DELETE send the same key on every retry, so the API can ignore duplicates.",
    },
  ],
  params: z.object({
    method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE"]).default("GET"),
    url: z.string().min(1, "url is required"),
    headers: keyValue.default({}),
    body: z.unknown().optional(),
    timeoutMs: z.coerce.number().int().positive().max(120_000).default(15_000),
    failOnHttpError: z.union([z.boolean(), z.enum(["true", "false"]).transform((v) => v === "true")]).default(true),
    sendIdempotencyKey: z.union([z.boolean(), z.enum(["true", "false"]).transform((v) => v === "true")]).default(true),
  }),
  defaults: {
    method: "GET",
    url: "https://httpbin.org/json",
    headers: {},
    timeoutMs: 15000,
    failOnHttpError: "true",
    sendIdempotencyKey: "true",
  },
} satisfies NodeSpec;

const transform = {
  category: "Actions",
  type: "data.transform",
  kind: "action",
  label: "Transform",
  description: "Builds a new object from templates. No code needed: each field is a {{ template }}.",
  outputs: ["main"],
  fields: [
    { key: "fields", label: "Output fields", type: "keyvalue", help: "e.g. name = {{ input.user.name }}" },
  ],
  params: z.object({ fields: z.record(z.string(), z.unknown()).default({}) }),
  defaults: { fields: { message: "Hello {{ input.hello }}" } },
} satisfies NodeSpec;

const code = {
  category: "Actions",
  type: "data.code",
  kind: "action",
  label: "Code (JavaScript)",
  description:
    "Runs a short JavaScript snippet. Variables: input, trigger, nodes. Return the output value. Synchronous only, 1s limit.",
  outputs: ["main"],
  fields: [{ key: "code", label: "JavaScript", type: "code" }],
  params: z.object({ code: z.string().min(1, "code is required") }),
  defaults: { code: "return { count: Array.isArray(input) ? input.length : 1 };" },
} satisfies NodeSpec;

export const CONDITION_OPERATORS = [
  "equals",
  "notEquals",
  "contains",
  "greaterThan",
  "lessThan",
  "exists",
  "isEmpty",
] as const;
export type ConditionOperator = (typeof CONDITION_OPERATORS)[number];

const condition = {
  category: "Actions",
  type: "logic.condition",
  kind: "action",
  label: "Condition (if)",
  description: "Routes the input to the 'true' or 'false' output. Nodes on the branch not taken are skipped.",
  outputs: ["true", "false"],
  fields: [
    { key: "left", label: "Value", type: "text", placeholder: "{{ input.status }}" },
    { key: "operator", label: "Operator", type: "select", options: [...CONDITION_OPERATORS] },
    { key: "right", label: "Compare to", type: "text", placeholder: "200" },
  ],
  params: z.object({
    left: z.unknown(),
    operator: z.enum(CONDITION_OPERATORS).default("equals"),
    right: z.unknown().optional(),
  }),
  defaults: { left: "{{ input.status }}", operator: "equals", right: "200" },
} satisfies NodeSpec;


const modelField: FieldSpec = {
  key: "model",
  label: "Model",
  type: "select",
  options: MODELS.map((m) => m.ref),
  optionLabels: Object.fromEntries(MODELS.map((m) => [m.ref, `${m.label} ($${m.inputPerMTok} / $${m.outputPerMTok} per 1M tokens)`])),
};
const modelParam = z.string().regex(/^(anthropic|openai):.+/, "pick a model").default(DEFAULT_MODEL);
const maxTokensParam = z.coerce.number().int().min(16).max(64_000).default(4_000);

const llm = {
  category: "AI",
  type: "ai.llm",
  kind: "action",
  label: "LLM",
  description: "Sends a prompt to a language model. Use {{ templates }} to put data into the prompt. JSON mode parses the reply.",
  outputs: ["main"],
  fields: [
    modelField,
    { key: "system", label: "Instructions (system prompt)", type: "textarea", placeholder: "You are a support triage assistant…" },
    { key: "prompt", label: "Prompt", type: "textarea", placeholder: "Classify this message: {{ input.body.text }}" },
    { key: "outputFormat", label: "Output", type: "select", options: ["text", "json"], help: "json: reply must be a JSON object" },
    { key: "maxTokens", label: "Max output tokens", type: "number" },
  ],
  params: z.object({
    model: modelParam,
    system: z.string().default(""),
    prompt: z.string().min(1, "prompt is required"),
    outputFormat: z.enum(["text", "json"]).default("text"),
    maxTokens: maxTokensParam,
  }),
  defaults: {
    model: DEFAULT_MODEL,
    system: "",
    prompt: "Summarise this in one sentence: {{ input }}",
    outputFormat: "text",
    maxTokens: 4000,
  },
} satisfies NodeSpec;

export const agentToolSchema = z.object({
  name: z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/, "tool names use letters, digits, _ or -"),
  description: z.string().min(1),
  method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE"]).default("GET"),
  url: z.string().min(1),
  headers: z.record(z.string(), z.string()).optional(),
  body: z.unknown().optional(),
  /** JSON Schema for the arguments the model must supply. */
  parameters: z.record(z.string(), z.unknown()).default({ type: "object", properties: {} }),
});
export type AgentTool = z.infer<typeof agentToolSchema>;

const agent = {
  category: "AI",
  type: "ai.agent",
  kind: "action",
  label: "AI agent",
  description:
    "A model that works towards a goal by calling the HTTP tools you give it, then answers. Tool URLs and bodies can use {{ args.<name> }}.",
  outputs: ["main"],
  fields: [
    modelField,
    { key: "instructions", label: "Instructions", type: "textarea", placeholder: "You help customers track orders. Be brief." },
    { key: "task", label: "Task", type: "textarea", placeholder: "{{ input.body.message }}" },
    { key: "tools", label: "Tools (JSON array)", type: "json", help: "name, description, method, url, parameters" },
    { key: "maxIterations", label: "Max tool rounds", type: "number" },
  ],
  params: z.object({
    model: modelParam,
    instructions: z.string().default(""),
    task: z.string().min(1, "task is required"),
    tools: z.array(agentToolSchema).default([]),
    maxIterations: z.coerce.number().int().min(1).max(20).default(6),
    maxTokens: maxTokensParam,
  }),
  defaults: {
    model: DEFAULT_MODEL,
    instructions: "You are a helpful assistant. Use the tools when you need data. Answer briefly.",
    task: "{{ input }}",
    tools: [
      {
        name: "get_weather",
        description: "Current weather for a city",
        method: "GET",
        url: "https://wttr.in/{{ args.city }}?format=j1",
        parameters: { type: "object", properties: { city: { type: "string" } }, required: ["city"] },
      },
    ],
    maxIterations: 6,
  },
  deferTemplates: ["tools"],
} satisfies NodeSpec;

const approval = {
  category: "People",
  type: "human.approval",
  kind: "action",
  label: "Human approval",
  description:
    "Pauses the run until someone approves or rejects it in the Runs panel (or via the API). Continues on the 'approved' or 'rejected' output.",
  outputs: ["approved", "rejected"],
  fields: [
    { key: "title", label: "Question", type: "text", placeholder: "Send this refund of ₹{{ input.amount }}?" },
    { key: "details", label: "Details shown to the approver", type: "textarea", placeholder: "{{ input }}" },
  ],
  params: z.object({
    title: z.string().min(1, "title is required"),
    details: z.unknown().optional(),
  }),
  defaults: { title: "Approve this step?", details: "{{ input }}" },
} satisfies NodeSpec;

export const NODE_SPECS: NodeSpec[] = [
  manualTrigger,
  webhookTrigger,
  scheduleTrigger,
  httpRequest,
  transform,
  code,
  condition,
  llm,
  agent,
  approval,
];

const byType = new Map(NODE_SPECS.map((s) => [s.type, s]));

export function getNodeSpec(type: string): NodeSpec | undefined {
  return byType.get(type);
}

export function isTriggerType(type: string): boolean {
  return byType.get(type)?.kind === "trigger";
}

/**
 * Reliability settings shared by every action node (see NodeSettings).
 * Limits keep one step from holding a worker for too long: at most 10
 * retries, and no single wait above 5 minutes.
 */
export const MAX_RETRIES = 10;
export const MAX_RETRY_DELAY_MS = 5 * 60_000;

export const nodeSettingsSchema = z
  .object({
    retries: z.coerce.number().int().min(0).max(MAX_RETRIES).default(0),
    retryDelayMs: z.coerce.number().int().min(0).max(MAX_RETRY_DELAY_MS).default(1000),
    backoffFactor: z.coerce.number().min(1).max(10).default(2),
    onError: z.enum(["stop", "branch"]).default("stop"),
  })
  .strict();

export type ResolvedNodeSettings = z.infer<typeof nodeSettingsSchema>;

/** Settings with defaults filled in. Invalid settings fall back to defaults (validation reports them). */
export function resolveNodeSettings(settings: unknown): ResolvedNodeSettings {
  const parsed = nodeSettingsSchema.safeParse(settings ?? {});
  return parsed.success ? parsed.data : nodeSettingsSchema.parse({});
}

/** The output handles a node has: its type's outputs, plus "error" when it branches on failure. */
export function nodeOutputs(node: { type: string; settings?: unknown }): string[] {
  const spec = byType.get(node.type);
  if (!spec) return [];
  if (spec.kind === "action" && resolveNodeSettings(node.settings).onError === "branch") {
    return [...spec.outputs, "error"];
  }
  return spec.outputs;
}
