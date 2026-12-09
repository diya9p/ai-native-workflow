import { Worker } from "bullmq";
import { config } from "./config";
import { db } from "./db/client";
import { connection, RUNS_QUEUE, SCHEDULES_QUEUE } from "./queue";
import type { ScheduleJobData } from "./queue";
import { createRunWorker } from "./run-worker";
import { getWorkflow, startRun } from "./runs";
import { removeSchedule } from "./scheduler";

/**
 * Starts the run worker and the schedule worker. Used by worker.ts (its own
 * process, the normal setup) and by api.ts when EMBEDDED_WORKER=true.
 */
export function startWorkers() {
  const runs = createRunWorker(db, config.workerConcurrency);

  const scheduleWorker = new Worker<ScheduleJobData>(
    SCHEDULES_QUEUE,
    async (job) => {
      const workflow = await getWorkflow(db, job.data.workflowId);
      if (!workflow || !workflow.active) {
        // The workflow was deleted or turned off: stop ticking.
        await removeSchedule(job.data.workflowId);
        return { skipped: true };
      }
      const { run } = await startRun(db, workflow, "schedule", {
        firedAt: new Date().toISOString(),
        scheduledFor: new Date(job.timestamp).toISOString(),
      });
      return { runId: run.id };
    },
    { connection, concurrency: 5 },
  );

  runs.worker.on("failed", (job, err) => console.error(`[worker] run job ${job?.id} crashed: ${err.message}`));
  scheduleWorker.on("failed", (job, err) => console.error(`[worker] schedule tick ${job?.id} failed: ${err.message}`));
  console.log(`[worker] listening on ${RUNS_QUEUE} and ${SCHEDULES_QUEUE} (concurrency ${config.workerConcurrency})`);

  return {
    async close() {
      await Promise.all([runs.close(), scheduleWorker.close()]);
    },
  };
}
