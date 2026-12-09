import type { Json } from "@anw/engine";
import { findTrigger } from "@anw/engine";
import { eq } from "drizzle-orm";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { config } from "../config";
import type { Db } from "../db/client";
import { runs } from "../db/schema";
import { getRunEvents } from "../queue";
import { getWorkflow, startRun } from "../runs";
import { idParams } from "./schemas";

// Never pass these on to workflow data: they can carry credentials.
const DROP_HEADERS = new Set(["authorization", "cookie", "proxy-authorization"]);

function payloadFrom(req: FastifyRequest): Json {
  const headers = Object.fromEntries(
    Object.entries(req.headers)
      .filter(([k]) => !DROP_HEADERS.has(k))
      .map(([k, v]) => [k, Array.isArray(v) ? v.join(", ") : (v ?? "")]),
  );
  return JSON.parse(
    JSON.stringify({ method: req.method, headers, query: req.query ?? {}, body: req.body ?? null, receivedAt: new Date().toISOString() }),
  ) as Json;
}

/**
 * Public entry point: /webhooks/<workflowId>.
 *
 * async mode ("webhook"): store the run, answer 202 with the runId at once.
 *   The caller (e.g. Razorpay, Twilio) gets a fast reply and the work happens
 *   in the worker.
 * sync mode ("HTTP trigger"): wait for the run and answer with its output, so
 *   a workflow can act as a small API endpoint. If it takes longer than
 *   WEBHOOK_SYNC_TIMEOUT_MS we fall back to 202 + runId.
 */
export async function webhookRoutes(app: FastifyInstance, { db }: { db: Db }) {
  app.all("/webhooks/:id", async (req, reply) => {
    const parsed = idParams.safeParse(req.params);
    if (!parsed.success) return reply.code(404).send({ error: "Unknown webhook" });

    const workflow = await getWorkflow(db, parsed.data.id);
    const trigger = workflow && findTrigger(workflow.definition);
    if (!workflow || !workflow.active || trigger?.type !== "trigger.webhook") {
      return reply.code(404).send({ error: "Unknown or inactive webhook" });
    }

    const method = String(trigger.params.method ?? "POST");
    if (method !== "ANY" && method !== req.method) {
      return reply.code(405).send({ error: `This webhook accepts ${method}` });
    }

    const { run, job } = await startRun(db, workflow, "webhook", payloadFrom(req));
    if (trigger.params.responseMode !== "sync") {
      return reply.code(202).send({ runId: run.id, status: "queued" });
    }

    try {
      await job.waitUntilFinished(getRunEvents(), config.webhookSyncTimeoutMs);
    } catch {
      // Either the run failed or we timed out waiting; the run row says which.
    }
    const [done] = await db.select().from(runs).where(eq(runs.id, run.id));
    if (done?.status === "success") return reply.code(200).send(done.output);
    if (done?.status === "failed" || done?.status === "cancelled") return reply.code(500).send({ runId: run.id, error: done.error });
    // Still running, or paused on a human approval.
    return reply.code(202).send({ runId: run.id, status: done?.status ?? "queued" });
  });
}
