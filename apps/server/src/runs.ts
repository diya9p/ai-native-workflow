import type { Json } from "@anw/engine";
import { assertValidWorkflow } from "@anw/engine";
import { eq } from "drizzle-orm";
import type { Db } from "./db/client";
import type { WorkflowRow } from "./db/schema";
import { runs, workflows } from "./db/schema";
import { getRunsQueue } from "./queue";

export type TriggerType = "manual" | "webhook" | "schedule";

/**
 * Creates a run and hands it to the worker.
 *
 * Order matters: the run row is written first, then the job is enqueued with
 * jobId = runId. If enqueueing fails the row stays "queued" and can be retried;
 * if the same run is enqueued twice, BullMQ ignores the duplicate jobId.
 */
export async function startRun(db: Db, workflow: WorkflowRow, triggerType: TriggerType, payload: Json) {
  assertValidWorkflow(workflow.definition);
  const [run] = await db
    .insert(runs)
    .values({
      workflowId: workflow.id,
      workflowVersion: workflow.version,
      definition: workflow.definition,
      triggerType,
      triggerPayload: payload,
    })
    .returning();
  const job = await getRunsQueue().add("run", { runId: run!.id }, { jobId: run!.id });
  return { run: run!, job };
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
