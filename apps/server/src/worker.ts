import type { Job } from "bullmq";
import { Worker } from "bullmq";
import { config } from "./config";
import { db, pool } from "./db/client";
import { closeQueues, connection, RUNS_QUEUE, SCHEDULES_QUEUE } from "./queue";
import type { RunJobData, ScheduleJobData } from "./queue";
import { processRun } from "./run-processor";
import { getWorkflow, startRun } from "./runs";
import { removeSchedule } from "./scheduler";

/**
 * The worker process. It runs separately from the API so a slow or crashing
 * workflow never blocks HTTP requests, and so workers can be scaled on their own.
 */
const runWorker = new Worker<RunJobData>(RUNS_QUEUE, (job: Job<RunJobData>) => processRun(db, job.data.runId), {
  connection,
  concurrency: config.workerConcurrency,
});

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

runWorker.on("failed", (job, err) => console.error(`[worker] run job ${job?.id} crashed: ${err.message}`));
scheduleWorker.on("failed", (job, err) => console.error(`[worker] schedule tick ${job?.id} failed: ${err.message}`));
console.log(`[worker] listening on ${RUNS_QUEUE} and ${SCHEDULES_QUEUE} (concurrency ${config.workerConcurrency})`);

async function shutdown(signal: string) {
  console.log(`[worker] ${signal} received: finishing active jobs, then exiting`);
  await Promise.all([runWorker.close(), scheduleWorker.close()]);
  await closeQueues();
  await pool.end();
  process.exit(0);
}
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
