/**
 * Node catalog: what each node type is, which settings it takes, and which
 * outputs it has.
 *
 * This file has no Node.js-only imports, so the browser editor imports it too
 * (via "@anw/engine/catalog") to draw the palette and the settings forms. The
 * zod schemas here are the single source of truth for validation on both sides.
 */
import { z } from "zod";

export type NodeKind = "trigger" | "action";

export type FieldType = "text" | "textarea" | "number" | "select" | "json" | "code" | "keyvalue";

export interface FieldSpec {
  key: string;
  label: string;
  type: FieldType;
  options?: string[];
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
}

const keyValue = z.record(z.string(), z.string());

const manualTrigger = {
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
  ],
  params: z.object({
    method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE"]).default("GET"),
    url: z.string().min(1, "url is required"),
    headers: keyValue.default({}),
    body: z.unknown().optional(),
    timeoutMs: z.coerce.number().int().positive().max(120_000).default(15_000),
    failOnHttpError: z.union([z.boolean(), z.enum(["true", "false"]).transform((v) => v === "true")]).default(true),
  }),
  defaults: { method: "GET", url: "https://httpbin.org/json", headers: {}, timeoutMs: 15000, failOnHttpError: "true" },
} satisfies NodeSpec;

const transform = {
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

export const NODE_SPECS: NodeSpec[] = [
  manualTrigger,
  webhookTrigger,
  scheduleTrigger,
  httpRequest,
  transform,
  code,
  condition,
];

const byType = new Map(NODE_SPECS.map((s) => [s.type, s]));

export function getNodeSpec(type: string): NodeSpec | undefined {
  return byType.get(type);
}

export function isTriggerType(type: string): boolean {
  return byType.get(type)?.kind === "trigger";
}
