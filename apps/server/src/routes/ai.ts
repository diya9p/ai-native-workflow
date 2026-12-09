import type { LlmClient } from "@anw/engine";
import { generateWorkflow, MODELS } from "@anw/engine";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { currentUser } from "../auth";
import type { Db } from "../db/client";
import { runSteps, runs, workflows } from "../db/schema";
import { publishRunEvent } from "../events";
import { requeueRun } from "../runs";

const generateBody = z.object({
  description: z.string().trim().min(10, "describe the workflow in a sentence or two").max(4000),
  model: z.string().optional(),
});

const decisionParams = z.object({ id: z.uuid(), nodeId: z.string().min(1) });
const decisionBody = z.object({
  decision: z.enum(["approve", "reject"]),
  comment: z.string().max(2000).optional(),
  decidedBy: z.string().max(200).optional(),
});

export async function aiRoutes(app: FastifyInstance, { db, llm }: { db: Db; llm: LlmClient }) {
  /** Which providers have keys, so the editor can mark unusable models. */
  app.get("/api/ai/providers", async () => ({ providers: llm.available(), models: MODELS }));

  /** Text to workflow. Returns a draft graph; nothing is saved until the user saves it. */
  app.post("/api/ai/generate-workflow", async (req, reply) => {
    const body = generateBody.parse(req.body);
    const available = llm.available();
    if (!available.anthropic && !available.openai) {
      return reply.code(400).send({ error: "No LLM provider configured. Set ANTHROPIC_API_KEY or OPENAI_API_KEY on the server." });
    }
    const model = body.model ?? (available.anthropic ? undefined : "openai:gpt-6.2-sol");
    try {
      return await generateWorkflow(llm, body.description, { model });
    } catch (err) {
      req.log.warn(err);
      return reply.code(502).send({ error: `Generation failed: ${(err as Error).message}` });
    }
  });

  /**
   * Records a human decision on a waiting approval step and resumes the run.
   * Both updates are conditional on the current state ("waiting"), so a double
   * click or two approvers racing can't decide the same step twice.
   */
  app.post("/api/runs/:id/approvals/:nodeId", async (req, reply) => {
    const { id, nodeId } = decisionParams.parse(req.params);
    const body = decisionBody.parse(req.body);
    const approved = body.decision === "approve";

    const [step] = await db
      .select()
      .from(runSteps)
      .where(and(eq(runSteps.runId, id), eq(runSteps.nodeId, nodeId), eq(runSteps.status, "waiting")));
    if (!step) return reply.code(409).send({ error: "This step is not waiting for a decision (already decided?)" });

    const decidedAt = new Date();
    const output = {
      ...((step.output as Record<string, unknown> | null) ?? {}),
      approved,
      decision: body.decision,
      comment: body.comment ?? null,
      decidedBy: body.decidedBy ?? null,
      decidedAt: decidedAt.toISOString(),
    };
    const updated = await db
      .update(runSteps)
      .set({
        status: "success",
        handle: approved ? "approved" : "rejected",
        output,
        finishedAt: decidedAt,
        durationMs: decidedAt.getTime() - step.startedAt.getTime(),
      })
      .where(and(eq(runSteps.id, step.id), eq(runSteps.status, "waiting")))
      .returning({ id: runSteps.id });
    if (updated.length === 0) return reply.code(409).send({ error: "Someone else decided this step first" });

    await db.update(runs).set({ status: "queued" }).where(and(eq(runs.id, id), eq(runs.status, "waiting")));
    await publishRunEvent({ runId: id, kind: "step", status: "success", nodeId });
    await requeueRun(id, "approval");
    return { runId: id, nodeId, decision: body.decision };
  });

  /** Runs waiting on a person, newest first: a simple approvals inbox. */
  app.get("/api/approvals", async (req) => {
    const rows = await db
      .select({ runId: runSteps.runId, nodeId: runSteps.nodeId, nodeName: runSteps.nodeName, request: runSteps.output, since: runSteps.startedAt, workflowId: runs.workflowId })
      .from(runSteps)
      .innerJoin(runs, eq(runs.id, runSteps.runId))
      .innerJoin(workflows, eq(workflows.id, runs.workflowId))
      .where(and(eq(runSteps.status, "waiting"), eq(runs.status, "waiting"), eq(workflows.ownerId, currentUser(req).id)));
    return rows.sort((a, b) => b.since.getTime() - a.since.getTime());
  });

}
