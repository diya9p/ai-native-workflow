import type { ConnectionOptions } from "bullmq";
import { Queue, QueueEvents } from "bullmq";
import { config } from "./config";

/**
 * Two queues:
 *  - workflow-runs: one job per run. The job only carries the runId; the
 *    database is the source of truth for everything else.
 *  - workflow-schedules: cron "ticks" from BullMQ job schedulers. A tick
 *    creates a run row and then enqueues a normal run job.
 */
export const RUNS_QUEUE = "workflow-runs";
export const SCHEDULES_QUEUE = "workflow-schedules";

export const RUN_JOB_ATTEMPTS = 3;

export interface RunJobData {
  runId: string;
}
export interface ScheduleJobData {
  workflowId: string;
}

// maxRetriesPerRequest: null is required by BullMQ workers (blocking commands).
export const connection: ConnectionOptions = { url: config.redisUrl, maxRetriesPerRequest: null };

let runsQueue: Queue<RunJobData> | undefined;
let schedulesQueue: Queue<ScheduleJobData> | undefined;
let runEvents: QueueEvents | undefined;

export function getRunsQueue(): Queue<RunJobData> {
  runsQueue ??= new Queue<RunJobData>(RUNS_QUEUE, {
    connection,
    defaultJobOptions: {
      // Job-level retries are for infrastructure failures only (database
      // blip, worker crash). Node failures are retried inside the engine per
      // node settings and never reach here. Each attempt resumes the run.
      attempts: RUN_JOB_ATTEMPTS,
      backoff: { type: "exponential", delay: 2000 },
      removeOnComplete: { age: 24 * 3600, count: 1000 },
      removeOnFail: { age: 7 * 24 * 3600 },
    },
  });
  return runsQueue;
}

export function getSchedulesQueue(): Queue<ScheduleJobData> {
  schedulesQueue ??= new Queue<ScheduleJobData>(SCHEDULES_QUEUE, { connection });
  return schedulesQueue;
}

/** Used by sync webhooks to wait for a run to finish. */
export function getRunEvents(): QueueEvents {
  runEvents ??= new QueueEvents(RUNS_QUEUE, { connection });
  return runEvents;
}

export async function closeQueues(): Promise<void> {
  await Promise.all([runsQueue?.close(), schedulesQueue?.close(), runEvents?.close()]);
}
