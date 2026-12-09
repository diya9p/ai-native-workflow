import type { Json, WorkflowDefinition } from "@anw/engine";
import { NODE_SPECS, WorkflowValidationError, findTrigger, findWorkflowIssues } from "@anw/engine";
import { asc, desc, eq, sql } from "drizzle-orm";
import { currentUser } from "../auth";
import type { FastifyInstance } from "fastify";
import type { Db } from "../db/client";
import { runSteps, runs, workflows } from "../db/schema";
import { getWorkflow, startRun } from "../runs";
import { removeSchedule, syncSchedule } from "../scheduler";
import { activateBody, createWorkflowBody, idParams, listRunsQuery, runBody, updateWorkflowBody } from "./schemas";

/** A new workflow starts with just a manual trigger on the canvas. */
function starterDefinition(): WorkflowDefinition {
  return {
    nodes: [
      {
        id: "trigger",
        type: "trigger.manual",
        name: "Manual trigger",
        position: { x: 80, y: 120 },
        params: { samplePayload: { hello: "world" } },
      },
    ],
    edges: [],
  };
}

export async function workflowRoutes(app: FastifyInstance, { db }: { db: Db }) {
  app.get("/api/health", async () => {
    await db.execute(sql`select 1`);
    return { ok: true };
  });

  // The node catalog, minus the zod schemas (those don't serialise).
  app.get("/api/nodes", async () => NODE_SPECS.map(({ params: _params, ...rest }) => rest));

  app.get("/api/workflows", async (req) =>
    db
      .select({
        id: workflows.id,
        name: workflows.name,
        description: workflows.description,
        active: workflows.active,
        version: workflows.version,
        updatedAt: workflows.updatedAt,
      })
      .from(workflows)
      .where(eq(workflows.ownerId, currentUser(req).id))
      .orderBy(desc(workflows.updatedAt)),
  );

  app.post("/api/workflows", async (req, reply) => {
    const body = createWorkflowBody.parse(req.body);
    const [row] = await db
      .insert(workflows)
      .values({
        ownerId: currentUser(req).id,
        name: body.name,
        description: body.description ?? "",
        definition: (body.definition as WorkflowDefinition | undefined) ?? starterDefinition(),
      })
      .returning();
    return reply.code(201).send({ ...row, issues: findWorkflowIssues(row!.definition) });
  });

  app.get("/api/workflows/:id", async (req, reply) => {
    const { id } = idParams.parse(req.params);
    const row = await getWorkflow(db, id);
    if (!row) return reply.code(404).send({ error: "Workflow not found" });
    return { ...row, issues: findWorkflowIssues(row.definition) };
  });

  // Saving a draft with problems is allowed (so work is never lost), but an
  // active workflow must stay runnable because webhooks/schedules depend on it.
  app.put("/api/workflows/:id", async (req, reply) => {
    const { id } = idParams.parse(req.params);
    const body = updateWorkflowBody.parse(req.body);
    const existing = await getWorkflow(db, id);
    if (!existing) return reply.code(404).send({ error: "Workflow not found" });

    const definition = (body.definition as WorkflowDefinition | undefined) ?? existing.definition;
    const issues = findWorkflowIssues(definition);
    if (existing.active && issues.length > 0) {
      throw new WorkflowValidationError(["Deactivate the workflow before saving a broken version", ...issues]);
    }
    const [row] = await db
      .update(workflows)
      .set({
        name: body.name ?? existing.name,
        description: body.description ?? existing.description,
        definition,
        version: existing.version + 1,
        updatedAt: new Date(),
      })
      .where(eq(workflows.id, id))
      .returning();
    await syncSchedule(row!);
    return { ...row, issues };
  });

  app.post("/api/workflows/:id/activate", async (req, reply) => {
    const { id } = idParams.parse(req.params);
    const { active } = activateBody.parse(req.body);
    const existing = await getWorkflow(db, id);
    if (!existing) return reply.code(404).send({ error: "Workflow not found" });
    if (active) {
      const issues = findWorkflowIssues(existing.definition);
      if (issues.length > 0) throw new WorkflowValidationError(issues);
    }
    const [row] = await db.update(workflows).set({ active, updatedAt: new Date() }).where(eq(workflows.id, id)).returning();
    await syncSchedule(row!);
    return { ...row, issues: [] };
  });

  app.delete("/api/workflows/:id", async (req, reply) => {
    const { id } = idParams.parse(req.params);
    await removeSchedule(id);
    const deleted = await db.delete(workflows).where(eq(workflows.id, id)).returning({ id: workflows.id });
    if (deleted.length === 0) return reply.code(404).send({ error: "Workflow not found" });
    return reply.code(204).send();
  });

  // Manual run from the editor's Run button. Uses the trigger's test payload
  // unless the caller sends one.
  app.post("/api/workflows/:id/run", async (req, reply) => {
    const { id } = idParams.parse(req.params);
    const body = runBody.parse(req.body ?? {});
    const workflow = await getWorkflow(db, id);
    if (!workflow) return reply.code(404).send({ error: "Workflow not found" });
    const trigger = findTrigger(workflow.definition);
    const payload = (body.payload ?? trigger?.params.samplePayload ?? {}) as Json;
    const { run } = await startRun(db, workflow, "manual", payload);
    return reply.code(202).send({ runId: run.id, status: run.status });
  });

  app.get("/api/workflows/:id/runs", async (req) => {
    const { id } = idParams.parse(req.params);
    const { limit } = listRunsQuery.parse(req.query);
    return db
      .select({
        id: runs.id,
        status: runs.status,
        triggerType: runs.triggerType,
        workflowVersion: runs.workflowVersion,
        error: runs.error,
        attempts: runs.attempts,
        costUsd: runs.costUsd,
        llmTokens: runs.llmTokens,
        replayOf: runs.replayOf,
        replayFromNodeId: runs.replayFromNodeId,
        createdAt: runs.createdAt,
        startedAt: runs.startedAt,
        finishedAt: runs.finishedAt,
      })
      .from(runs)
      .where(eq(runs.workflowId, id))
      .orderBy(desc(runs.createdAt))
      .limit(limit);
  });

  app.get("/api/runs/:id", async (req, reply) => {
    const { id } = idParams.parse(req.params);
    const [run] = await db.select().from(runs).where(eq(runs.id, id));
    if (!run) return reply.code(404).send({ error: "Run not found" });
    const steps = await db.select().from(runSteps).where(eq(runSteps.runId, id)).orderBy(asc(runSteps.seq));
    return { ...run, steps };
  });
}
