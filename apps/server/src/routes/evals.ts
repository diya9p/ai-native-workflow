import type { EvalCaseInput, EvalCheck, Json, WorkflowNode } from "@anw/engine";
import { EVAL_NODE_TYPES, evalCaseSchema, runEvalSuite } from "@anw/engine";
import { and, asc, desc, eq } from "drizzle-orm";
import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import type { AiAccess } from "../ai-access";
import { currentUser } from "../auth";
import type { Db } from "../db/client";
import type { EvalCaseRow } from "../db/schema";
import { evalCases, evalRuns, runSteps, runs, workflows } from "../db/schema";
import { idParams } from "./schemas";

/** A suite runs inside one API request, so it is capped to keep requests short. */
export const MAX_CASES_PER_STEP = 50;

const nodeQuery = z.object({ nodeId: z.string().min(1) });
const createBody = evalCaseSchema.extend({ nodeId: z.string().min(1) });
const fromStepBody = z.object({ runId: z.uuid(), nodeId: z.string().min(1), name: z.string().trim().min(1).max(200).optional() });

const toCase = (row: EvalCaseRow): EvalCaseInput => ({
  name: row.name,
  input: row.input,
  trigger: row.trigger ?? undefined,
  nodes: row.nodes ?? undefined,
  checks: row.checks,
});

/**
 * Starting checks for a case captured from a real run, so it can be saved
 * at once and refined later: JSON output -> the top-level fields must stay
 * the same; text output -> an AI judge compares meaning with the known reply.
 */
export function defaultChecksFor(output: unknown): EvalCheck[] {
  if (output && typeof output === "object" && !Array.isArray(output)) {
    const entries = Object.entries(output as Record<string, unknown>);
    const text = (output as { text?: unknown }).text;
    if (typeof text === "string") {
      return [{ type: "judge", rubric: `Means the same as this known-good reply (wording may differ):\n${text.slice(0, 2000)}` }];
    }
    const fields = entries.filter(([, v]) => v === null || ["string", "number", "boolean"].includes(typeof v)).slice(0, 5);
    if (fields.length > 0) return fields.map(([path, value]) => ({ type: "equals", path, value }));
  }
  return [{ type: "judge", rubric: `Means the same as this known-good output:\n${JSON.stringify(output).slice(0, 2000)}` }];
}

export async function evalRoutes(app: FastifyInstance, { db, ai }: { db: Db; ai: AiAccess }) {
  /** Loads the workflow and checks that nodeId is an AI step in its saved definition. */
  async function aiNode(workflowId: string, nodeId: string, reply: FastifyReply) {
    const [wf] = await db.select().from(workflows).where(eq(workflows.id, workflowId));
    if (!wf) {
      reply.code(404).send({ error: "Workflow not found" });
      return null;
    }
    const node = wf.definition.nodes.find((n) => n.id === nodeId);
    if (!node) {
      reply.code(404).send({ error: "That step is not in the saved workflow. Save first." });
      return null;
    }
    if (!EVAL_NODE_TYPES.includes(node.type)) {
      reply.code(400).send({ error: "Evals are for AI steps (LLM and AI agent)" });
      return null;
    }
    return { wf, node };
  }

  /** Cases and recent eval runs (summaries) for one step. */
  app.get("/api/workflows/:id/evals", async (req) => {
    const { id } = idParams.parse(req.params);
    const { nodeId } = nodeQuery.parse(req.query);
    const where = and(eq(evalCases.workflowId, id), eq(evalCases.nodeId, nodeId));
    const cases = await db.select().from(evalCases).where(where).orderBy(asc(evalCases.createdAt));
    const history = await db
      .select({
        id: evalRuns.id,
        passed: evalRuns.passed,
        total: evalRuns.total,
        costUsd: evalRuns.costUsd,
        judgeCostUsd: evalRuns.judgeCostUsd,
        durationMs: evalRuns.durationMs,
        workflowVersion: evalRuns.workflowVersion,
        node: evalRuns.node,
        createdAt: evalRuns.createdAt,
      })
      .from(evalRuns)
      .where(and(eq(evalRuns.workflowId, id), eq(evalRuns.nodeId, nodeId)))
      .orderBy(desc(evalRuns.createdAt))
      .limit(10);
    return { cases, runs: history };
  });

  app.post("/api/workflows/:id/evals", async (req, reply) => {
    const { id } = idParams.parse(req.params);
    const body = createBody.parse(req.body);
    if (!(await aiNode(id, body.nodeId, reply))) return;
    const count = await db.$count(evalCases, and(eq(evalCases.workflowId, id), eq(evalCases.nodeId, body.nodeId)));
    if (count >= MAX_CASES_PER_STEP) return reply.code(409).send({ error: `A step can have at most ${MAX_CASES_PER_STEP} eval cases` });
    const [row] = await db
      .insert(evalCases)
      .values({ workflowId: id, nodeId: body.nodeId, name: body.name, input: body.input as Json, trigger: (body.trigger ?? null) as Json, nodes: (body.nodes ?? null) as Record<string, Json> | null, checks: body.checks })
      .returning();
    return reply.code(201).send(row);
  });

  /**
   * Turns a real run step into an eval case: the step's input, the run's
   * trigger payload and earlier outputs become the case, and its output
   * becomes the starting checks. The fastest way to build a test set from
   * production traffic.
   */
  app.post("/api/workflows/:id/evals/from-step", async (req, reply) => {
    const { id } = idParams.parse(req.params);
    const body = fromStepBody.parse(req.body);
    if (!(await aiNode(id, body.nodeId, reply))) return;
    const [run] = await db.select().from(runs).where(and(eq(runs.id, body.runId), eq(runs.workflowId, id)));
    if (!run) return reply.code(404).send({ error: "Run not found for this workflow" });
    const steps = await db.select().from(runSteps).where(eq(runSteps.runId, run.id));
    const step = steps.find((s) => s.nodeId === body.nodeId);
    if (!step || step.status !== "success") return reply.code(400).send({ error: "Only a step that succeeded can become an eval case" });
    const nodes = Object.fromEntries(steps.filter((s) => s.status === "success" && s.seq < step.seq).map((s) => [s.nodeName, s.output ?? null]));
    const [row] = await db
      .insert(evalCases)
      .values({
        workflowId: id,
        nodeId: body.nodeId,
        name: body.name ?? `From run ${run.id.slice(0, 8)}`,
        input: step.input,
        trigger: run.triggerPayload,
        nodes,
        checks: defaultChecksFor(step.output),
        sourceRunId: run.id,
      })
      .returning();
    return reply.code(201).send(row);
  });

  app.put("/api/evals/:id", async (req, reply) => {
    const { id } = idParams.parse(req.params);
    const body = evalCaseSchema.parse(req.body);
    const [row] = await db
      .update(evalCases)
      .set({ name: body.name, input: body.input as Json, trigger: (body.trigger ?? null) as Json, nodes: (body.nodes ?? null) as Record<string, Json> | null, checks: body.checks, updatedAt: new Date() })
      .where(eq(evalCases.id, id))
      .returning();
    if (!row) return reply.code(404).send({ error: "Eval case not found" });
    return row;
  });

  app.delete("/api/evals/:id", async (req, reply) => {
    const { id } = idParams.parse(req.params);
    await db.delete(evalCases).where(eq(evalCases.id, id));
    return reply.code(204).send();
  });

  /**
   * Runs every case of one step against the step as currently saved and
   * stores the result with a snapshot of the step's settings.
   */
  app.post("/api/workflows/:id/evals/run", async (req, reply) => {
    const { id } = idParams.parse(req.params);
    const { nodeId } = nodeQuery.parse(req.body);
    const found = await aiNode(id, nodeId, reply);
    if (!found) return;
    const cases = await db
      .select()
      .from(evalCases)
      .where(and(eq(evalCases.workflowId, id), eq(evalCases.nodeId, nodeId)))
      .orderBy(asc(evalCases.createdAt));
    if (cases.length === 0) return reply.code(400).send({ error: "Add an eval case first" });

    const node: WorkflowNode = found.node;
    const t0 = Date.now();
    const llm = await ai.clientFor(currentUser(req).id);
    const suite = await runEvalSuite(node, cases.map(toCase), { services: { llm }, signal: AbortSignal.timeout(5 * 60_000) });
    const [row] = await db
      .insert(evalRuns)
      .values({
        workflowId: id,
        nodeId,
        workflowVersion: found.wf.version,
        node,
        passed: suite.passed,
        total: suite.total,
        costUsd: Math.round(suite.costUsd * 1e6) / 1e6,
        judgeCostUsd: Math.round(suite.judgeCostUsd * 1e6) / 1e6,
        durationMs: Date.now() - t0,
        results: suite.results.map((r, i) => ({ ...r, caseId: cases[i]!.id })),
      })
      .returning();
    return row;
  });

  app.get("/api/eval-runs/:id", async (req, reply) => {
    const { id } = idParams.parse(req.params);
    const [row] = await db.select().from(evalRuns).where(eq(evalRuns.id, id));
    if (!row) return reply.code(404).send({ error: "Eval run not found" });
    return row;
  });
}
