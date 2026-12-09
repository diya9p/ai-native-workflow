import type { Json, LlmUsage, StepStatus, WorkflowDefinition } from "@anw/engine";
import { sql } from "drizzle-orm";
import { boolean, doublePrecision, index, integer, jsonb, pgEnum, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";

export const runStatus = pgEnum("run_status", ["queued", "running", "success", "failed", "waiting", "cancelled"]);
export const stepStatus = pgEnum("step_status", ["running", "success", "failed", "skipped", "waiting"]);

/** A saved workflow. `definition` is the whole graph as JSON. */
export const workflows = pgTable("workflows", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  description: text("description").notNull().default(""),
  definition: jsonb("definition").$type<WorkflowDefinition>().notNull().default(sql`'{"nodes":[],"edges":[]}'::jsonb`),
  /** Active workflows accept webhooks and run on schedule. Manual runs work either way. */
  active: boolean("active").notNull().default(false),
  /** Bumped on every save. Each run records the version it ran. */
  version: integer("version").notNull().default(1),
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
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (t) => [index("runs_workflow_created_idx").on(t.workflowId, t.createdAt)],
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

export type WorkflowRow = typeof workflows.$inferSelect;
export type RunRow = typeof runs.$inferSelect;
export type RunStepRow = typeof runSteps.$inferSelect;
export type { StepStatus };
