import type { Json } from "@anw/engine";
import { assertValidWorkflow, descendantsOf, isSettledStep, topologicalOrder } from "@anw/engine";
import { and, asc, eq } from "drizzle-orm";
import type { Db } from "./db/client";
import type { RunRow, RunStepRow, WorkflowRow } from "./db/schema";
import { runSteps, runs, workflows } from "./db/schema";
import { getRunsQueue } from "./queue";

export type TriggerType = "manual" | "webhook" | "schedule" | "replay" | "mcp";

/**
 * Creates a run and hands it to the worker.
 *
 * Order matters: the run row is written first, then the job is enqueued with
 * jobId = runId. If enqueueing fails the row stays "queued" and can be retried;
 * if the same run is enqueued twice, BullMQ ignores the duplicate jobId.
 */
export async function startRun(db: Db, workflow: WorkflowRow, triggerType: TriggerType, payload: Json, options: { dedupeKey?: string } = {}) {
  assertValidWorkflow(workflow.definition);
  const [run] = await db
    .insert(runs)
    .values({
      workflowId: workflow.id,
      workflowVersion: workflow.version,
      definition: workflow.definition,
      triggerType,
      triggerPayload: payload,
      dedupeKey: options.dedupeKey ?? null,
    })
    .onConflictDoNothing({ target: [runs.workflowId, runs.dedupeKey] })
    .returning();
  if (!run) {
    // Same delivery seen before: hand back the run it already started.
    const [existing] = await db
      .select()
      .from(runs)
      .where(and(eq(runs.workflowId, workflow.id), eq(runs.dedupeKey, options.dedupeKey!)));
    return { run: existing!, job: undefined, duplicate: true as const };
  }
  const job = await getRunsQueue().add("run", { runId: run.id }, { jobId: run.id });
  return { run, job, duplicate: false as const };
}

/**
 * Puts an existing run back on the queue, e.g. after a human approval.
 * A fresh jobId is needed because BullMQ keeps finished jobs for a while and
 * would silently ignore a second job with the same id.
 */
export async function requeueRun(runId: string, reason: string) {
  return getRunsQueue().add("run", { runId }, { jobId: `${runId}:${reason}:${Date.now()}` });
}

export async function getWorkflow(db: Db, id: string) {
  const [row] = await db.select().from(workflows).where(eq(workflows.id, id));
  return row;
}

const rowSettled = (row: RunStepRow) => isSettledStep({ ...row, handle: row.handle ?? undefined, startedAt: "" } as never);

export class ReplayError extends Error {
  constructor(
    message: string,
    public readonly statusCode: number,
  ) {
    super(message);
  }
}

/**
 * Replays a finished run as a new run.
 *
 * The new run uses the same graph snapshot and trigger payload. Every node
 * that is not `fromNodeId` or below it keeps its result: those steps are
 * copied over (marked reused) and the engine skips them, exactly like a
 * resumed run. So "replay from Send email" re-sends the email without
 * calling the APIs before it again, and without paying for their LLM calls.
 *
 * Without fromNodeId it retries from where the run stopped: the earliest
 * step, in execution order, that did not settle (failed, cancelled, or never
 * started).
 *
 * Old runs are never changed. A replay is a new row with replayOf pointing
 * back, so the history of what actually happened stays intact.
 */
export async function replayRun(db: Db, source: RunRow, fromNodeId?: string) {
  if (!["success", "failed", "cancelled"].includes(source.status)) {
    throw new ReplayError(`Only finished runs can be replayed (this one is ${source.status})`, 409);
  }
  const def = source.definition;
  const sourceSteps = await db.select().from(runSteps).where(eq(runSteps.runId, source.id)).orderBy(asc(runSteps.seq));
  const byNode = new Map(sourceSteps.map((s) => [s.nodeId, s]));

  let from = fromNodeId;
  if (!from) {
    const stoppedAt = topologicalOrder(def).find((n) => {
      const step = byNode.get(n.id);
      return !step || !rowSettled(step);
    });
    if (!stoppedAt) throw new ReplayError("Every step of this run finished. Pick a step to replay from.", 400);
    from = stoppedAt.id;
  }
  if (!def.nodes.some((n) => n.id === from)) throw new ReplayError(`Node "${from}" is not in this run`, 400);

  const rerun = descendantsOf(def, from);
  const keep = sourceSteps.filter((s) => !rerun.has(s.nodeId) && rowSettled(s));

  const run = await db.transaction(async (tx) => {
    const [created] = await tx
      .insert(runs)
      .values({
        workflowId: source.workflowId,
        workflowVersion: source.workflowVersion,
        definition: def,
        triggerType: "replay",
        triggerPayload: source.triggerPayload,
        replayOf: source.id,
        replayFromNodeId: from,
      })
      .returning();
    if (keep.length > 0) {
      await tx.insert(runSteps).values(
        keep.map(({ id: _id, runId: _runId, ...step }) => ({ ...step, runId: created!.id, reused: true })),
      );
    }
    return created!;
  });
  await getRunsQueue().add("run", { runId: run.id }, { jobId: run.id });
  return run;
}
