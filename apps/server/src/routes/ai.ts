import { generateWorkflow, MODELS } from "@anw/engine";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { PROVIDERS, QuotaExceededError, type AiAccess } from "../ai-access";
import { currentUser } from "../auth";
import type { Db } from "../db/client";
import { runSteps, runs, workflows } from "../db/schema";
import { publishRunEvent } from "../events";
import { requeueRun } from "../runs";

const generateBody = z.object({
  description: z.string().trim().min(10, "describe the workflow in a sentence or two").max(4000),
  model: z.string().optional(),
});

const providerParams = z.object({ provider: z.enum(PROVIDERS) });
const keyBody = z.object({
  key: z
    .string()
    .trim()
    .min(20, "that doesn't look like a full API key")
    .max(500)
    .regex(/^\S+$/, "API keys have no spaces"),
});

const decisionParams = z.object({ id: z.uuid(), nodeId: z.string().min(1) });
const decisionBody = z.object({
  decision: z.enum(["approve", "reject"]),
  comment: z.string().max(2000).optional(),
  decidedBy: z.string().max(200).optional(),
});

export async function aiRoutes(app: FastifyInstance, { db, ai }: { db: Db; ai: AiAccess }) {
  /** Which providers this user can call (own key or free quota), so the editor can mark unusable models. */
  app.get("/api/ai/providers", async (req) => {
    const status = await ai.status(currentUser(req).id);
    return { providers: status.available, models: MODELS, free: status.free, ownKeys: status.ownKeys };
  });

  /** The signed-in user's AI setup: own keys (last four characters only) and today's free quota. */
  app.get("/api/me/ai", async (req) => ai.status(currentUser(req).id));

  /** Saves the user's own key for a provider. Their calls to it then skip the free quota. */
  app.put("/api/me/ai-keys/:provider", async (req) => {
    const { provider } = providerParams.parse(req.params);
    const { key } = keyBody.parse(req.body);
    const user = currentUser(req);
    await ai.saveKey(user.id, provider, key);
    return ai.status(user.id);
  });

  app.delete("/api/me/ai-keys/:provider", async (req) => {
    const { provider } = providerParams.parse(req.params);
    const user = currentUser(req);
    await ai.removeKey(user.id, provider);
    return ai.status(user.id);
  });

  /** Text to workflow. Returns a draft graph; nothing is saved until the user saves it. */
  app.post("/api/ai/generate-workflow", async (req, reply) => {
    const body = generateBody.parse(req.body);
    const llm = await ai.clientFor(currentUser(req).id);
    const available = llm.available();
    if (!available.anthropic && !available.openai) {
      const status = await ai.status(currentUser(req).id);
      if ((status.platform.anthropic || status.platform.openai) && status.free.remaining === 0) {
        return reply.code(429).send({ error: new QuotaExceededError(status.free.limit).message, code: "quota" });
      }
      return reply.code(400).send({ error: "No AI key is set up yet. Add your own OpenAI or Anthropic key in Settings.", code: "no_key" });
    }
    // Prefer a provider the user has their own key for, so generating doesn't use up free calls.
    const own = (await ai.status(currentUser(req).id)).ownKeys;
    const useOpenai = own.openai && !own.anthropic ? true : !available.anthropic;
    const model = body.model ?? (useOpenai ? "openai:gpt-6.2-sol" : undefined);
    try {
      return await generateWorkflow(llm, body.description, { model });
    } catch (err) {
      if (err instanceof QuotaExceededError) return reply.code(429).send({ error: err.message, code: "quota" });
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
