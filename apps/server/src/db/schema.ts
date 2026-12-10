import type { EvalCaseResult, EvalCheck, Json, LlmUsage, StepStatus, WorkflowDefinition, WorkflowNode } from "@anw/engine";
import { sql } from "drizzle-orm";
import { boolean, doublePrecision, index, integer, jsonb, pgEnum, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";

export const runStatus = pgEnum("run_status", ["queued", "running", "success", "failed", "waiting", "cancelled"]);
export const stepStatus = pgEnum("step_status", ["running", "success", "failed", "skipped", "waiting"]);

/** Settings for exporting a workflow as an MCP tool. See src/mcp.ts. */
export interface McpToolConfig {
  enabled: boolean;
  /** Tool name shown to AI clients: lowercase letters, digits, _ and -. */
  toolName: string;
  /** What the tool does, written for the model that will decide to call it. */
  description: string;
  /** JSON Schema (type: "object") for the tool's arguments; they become the trigger payload. */
  inputSchema: Record<string, unknown>;
}

/** A person who signs in to the editor. Email is stored lowercased. */
export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: text("email").notNull().unique(),
  name: text("name").notNull(),
  /** scrypt hash, see src/auth.ts. */
  passwordHash: text("password_hash").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Signed-in sessions. The browser holds a random token; only its SHA-256
 * is stored, so a database leak does not hand out live sessions.
 */
export const sessions = pgTable(
  "sessions",
  {
    tokenHash: text("token_hash").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("sessions_user_idx").on(t.userId)],
);

/**
 * A user's own LLM provider key, so their AI calls are billed to them and
 * have no daily limit. The key is encrypted with AES-256-GCM (see
 * src/ai-access.ts); only the last four characters are kept in clear, for display.
 */
export const userApiKeys = pgTable(
  "user_api_keys",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    provider: text("provider").$type<"anthropic" | "openai">().notNull(),
    keyCipher: text("key_cipher").notNull(),
    last4: text("last4").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("user_api_keys_user_provider_idx").on(t.userId, t.provider)],
);

/** AI calls a user made on the platform's keys, per UTC day, for the free daily quota. */
export const freeAiUsage = pgTable(
  "free_ai_usage",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    day: text("day").notNull(),
    calls: integer("calls").notNull().default(0),
  },
  (t) => [uniqueIndex("free_ai_usage_user_day_idx").on(t.userId, t.day)],
);

/** A saved workflow. `definition` is the whole graph as JSON. */
export const workflows = pgTable("workflows", {
  id: uuid("id").primaryKey().defaultRandom(),
  /** Who owns it. Null only for workflows made before accounts existed; the first account claims them. */
  ownerId: uuid("owner_id").references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  description: text("description").notNull().default(""),
  definition: jsonb("definition").$type<WorkflowDefinition>().notNull().default(sql`'{"nodes":[],"edges":[]}'::jsonb`),
  /** Active workflows accept webhooks and run on schedule. Manual runs work either way. */
  active: boolean("active").notNull().default(false),
  /** Bumped on every save. Each run records the version it ran. */
  version: integer("version").notNull().default(1),
  /** How this workflow appears as a tool on the MCP endpoint (null = not exported). */
  mcp: jsonb("mcp").$type<McpToolConfig>(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * One execution of a workflow. The graph is copied into `definition` when the
 * run is created, so editing the workflow later never changes what an old or
 * in-flight run does. That snapshot is also what replay (phase 3) will use.
 */
export const runs = pgTable(
  "runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workflowId: uuid("workflow_id")
      .notNull()
      .references(() => workflows.id, { onDelete: "cascade" }),
    workflowVersion: integer("workflow_version").notNull(),
    definition: jsonb("definition").$type<WorkflowDefinition>().notNull(),
    status: runStatus("status").notNull().default("queued"),
    triggerType: text("trigger_type").notNull(),
    triggerPayload: jsonb("trigger_payload").$type<Json>(),
    output: jsonb("output").$type<Json>(),
    error: text("error"),
    /** How many times a worker has picked this run up. >1 means it resumed. */
    attempts: integer("attempts").notNull().default(0),
    /** Sum of estimated LLM cost over all steps (null when no AI node ran). */
    costUsd: doublePrecision("cost_usd"),
    llmTokens: integer("llm_tokens"),
    /** Replays: the run this one was copied from, and the node it re-ran from. */
    replayOf: uuid("replay_of"),
    replayFromNodeId: text("replay_from_node_id"),
    /**
     * Set by the cancel API. The worker running the run is also told over
     * Redis pub/sub; this column covers the case where no worker hears it
     * (crashed, or the run is between attempts).
     */
    cancelRequestedAt: timestamp("cancel_requested_at", { withTimezone: true }),
    /**
     * Webhook delivery id (Razorpay event id, Twilio idempotency token).
     * Unique per workflow, so a redelivered event does not start a second run.
     */
    dedupeKey: text("dedupe_key"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (t) => [
    index("runs_workflow_created_idx").on(t.workflowId, t.createdAt),
    uniqueIndex("runs_workflow_dedupe_uq").on(t.workflowId, t.dedupeKey),
  ],
);

/**
 * One node's result within a run: the run log. (run_id, node_id) is unique
 * because each node runs at most once per run, which makes writes idempotent
 * (upserts) and lets a resumed run see exactly which steps already finished.
 */
export const runSteps = pgTable(
  "run_steps",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    runId: uuid("run_id")
      .notNull()
      .references(() => runs.id, { onDelete: "cascade" }),
    nodeId: text("node_id").notNull(),
    nodeName: text("node_name").notNull(),
    nodeType: text("node_type").notNull(),
    /** Position in the run's execution order, for display. */
    seq: integer("seq").notNull(),
    status: stepStatus("status").notNull(),
    input: jsonb("input").$type<Json>(),
    output: jsonb("output").$type<Json>(),
    handle: text("handle"),
    error: text("error"),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    durationMs: integer("duration_ms"),
    /** Tokens and estimated cost for AI steps. */
    usage: jsonb("usage").$type<LlmUsage>(),
    /** 1 + retries used. */
    attempts: integer("attempts").notNull().default(1),
    /** Copied unchanged from the run being replayed, not executed in this run. */
    reused: boolean("reused").notNull().default(false),
  },
  (t) => [uniqueIndex("run_steps_run_node_uq").on(t.runId, t.nodeId)],
);

/**
 * Test cases for one AI step (phase 2 leftovers: evals). A case is an input
 * plus checks the step's output must pass. Cases can be written by hand or
 * captured from a real run step (sourceRunId).
 */
export const evalCases = pgTable(
  "eval_cases",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workflowId: uuid("workflow_id")
      .notNull()
      .references(() => workflows.id, { onDelete: "cascade" }),
    nodeId: text("node_id").notNull(),
    name: text("name").notNull(),
    input: jsonb("input").$type<Json>(),
    trigger: jsonb("trigger").$type<Json>(),
    nodes: jsonb("nodes").$type<Record<string, Json>>(),
    checks: jsonb("checks").$type<EvalCheck[]>().notNull(),
    sourceRunId: uuid("source_run_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("eval_cases_workflow_node_idx").on(t.workflowId, t.nodeId)],
);

/**
 * One run of every case for a step. `node` is a snapshot of the step's
 * settings (model, prompt) at that moment, so the history shows which prompt
 * or model change moved the pass rate.
 */
export const evalRuns = pgTable(
  "eval_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workflowId: uuid("workflow_id")
      .notNull()
      .references(() => workflows.id, { onDelete: "cascade" }),
    nodeId: text("node_id").notNull(),
    workflowVersion: integer("workflow_version").notNull(),
    node: jsonb("node").$type<WorkflowNode>().notNull(),
    passed: integer("passed").notNull(),
    total: integer("total").notNull(),
    costUsd: doublePrecision("cost_usd").notNull().default(0),
    judgeCostUsd: doublePrecision("judge_cost_usd").notNull().default(0),
    durationMs: integer("duration_ms").notNull(),
    results: jsonb("results").$type<Array<EvalCaseResult & { caseId: string }>>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("eval_runs_workflow_node_idx").on(t.workflowId, t.nodeId, t.createdAt)],
);

export type UserRow = typeof users.$inferSelect;
export type WorkflowRow = typeof workflows.$inferSelect;
export type RunRow = typeof runs.$inferSelect;
export type RunStepRow = typeof runSteps.$inferSelect;
export type EvalCaseRow = typeof evalCases.$inferSelect;
export type { StepStatus };
