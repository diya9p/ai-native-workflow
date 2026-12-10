import { and, eq, inArray, isNull } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import type { Db } from "../db/client";
import { runSteps, runs } from "../db/schema";
import { onRunEvent, publishCancel, publishRunEvent } from "../events";
import { ReplayError, replayRun } from "../runs";
import { idParams, replayBody } from "./schemas";

const FINISHED = new Set(["success", "failed", "cancelled"]);

/** Run controls added in phase 3: cancel, replay / retry, and a live event stream. */
export async function runRoutes(app: FastifyInstance, { db }: { db: Db }) {
  /**
   * Cancels a run.
   * - queued or waiting: nothing is executing, so it is cancelled right here.
   * - running: the request is recorded and broadcast; the worker executing
   *   the run aborts it and marks it cancelled (202 Accepted).
   */
  app.post("/api/runs/:id/cancel", async (req, reply) => {
    const { id } = idParams.parse(req.params);
    const [run] = await db.select().from(runs).where(eq(runs.id, id));
    if (!run) return reply.code(404).send({ error: "Run not found" });
    if (FINISHED.has(run.status)) return reply.code(409).send({ error: `Run already ${run.status}` });

    const now = new Date();
    const stopped = await db
      .update(runs)
      .set({ status: "cancelled", error: "Run was cancelled", cancelRequestedAt: now, finishedAt: now })
      .where(and(eq(runs.id, id), inArray(runs.status, ["queued", "waiting"])))
      .returning({ id: runs.id });
    if (stopped.length > 0) {
      // A pending approval on a cancelled run can no longer be decided.
      await db
        .update(runSteps)
        .set({ status: "failed", error: "Run was cancelled", finishedAt: now })
        .where(and(eq(runSteps.runId, id), eq(runSteps.status, "waiting")));
      await publishRunEvent({ runId: id, kind: "run", status: "cancelled" });
      return { runId: id, status: "cancelled" };
    }

    await db.update(runs).set({ cancelRequestedAt: now }).where(and(eq(runs.id, id), isNull(runs.cancelRequestedAt)));
    await publishCancel(id);
    return reply.code(202).send({ runId: id, status: "cancelling" });
  });

  /** Replays a finished run from a step (or retries from where it stopped) as a new run. */
  app.post("/api/runs/:id/replay", async (req, reply) => {
    const { id } = idParams.parse(req.params);
    const { fromNodeId } = replayBody.parse(req.body ?? {});
    const [source] = await db.select().from(runs).where(eq(runs.id, id));
    if (!source) return reply.code(404).send({ error: "Run not found" });
    try {
      const run = await replayRun(db, source, fromNodeId);
      return reply.code(202).send({ runId: run.id, replayOf: id, fromNodeId: run.replayFromNodeId });
    } catch (err) {
      if (err instanceof ReplayError) return reply.code(err.statusCode).send({ error: err.message });
      throw err;
    }
  });

  /**
   * Server-sent events for one run. Each message says that the run or one
   * of its steps changed (starting with a snapshot of the current state);
   * the client then re-reads GET /api/runs/:id. SSE
   * (not WebSockets) because updates only flow server -> browser, it works
   * over plain HTTP, and EventSource reconnects on its own.
   */
  app.get("/api/runs/:id/events", async (req, reply) => {
    const { id } = idParams.parse(req.params);
    const [run] = await db.select({ status: runs.status }).from(runs).where(eq(runs.id, id));
    if (!run) return reply.code(404).send({ error: "Run not found" });

    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, {
      // Headers set by earlier hooks (CORS) are not sent after hijack(), so copy them.
      ...(reply.getHeaders() as Record<string, string>),
      "content-type": "text/event-stream",
      "cache-control": "no-cache, no-transform",
      connection: "keep-alive",
      "x-accel-buffering": "no",
    });
    const send = (data: unknown) => res.write(`data: ${JSON.stringify(data)}\n\n`);
    // Subscribe before reading the snapshot, so no change falls in between.
    const unsubscribe = onRunEvent(id, send);
    send({ runId: id, kind: "run", status: run.status });
    // Also send where each step is now, so a client that connects after a
    // step started still sees it.
    const steps = await db
      .select({ nodeId: runSteps.nodeId, status: runSteps.status })
      .from(runSteps)
      .where(eq(runSteps.runId, id));
    for (const step of steps) send({ runId: id, kind: "step", status: step.status, nodeId: step.nodeId });

    // A comment line every 15 s keeps proxies from closing an idle stream.
    const heartbeat = setInterval(() => res.write(": ping\n\n"), 15_000);
    req.raw.on("close", () => {
      clearInterval(heartbeat);
      unsubscribe();
    });
  });
}
