import type { LlmClient } from "@anw/engine";
import type { Job } from "bullmq";
import { Worker } from "bullmq";
import type { Db } from "./db/client";
import { subscribeToCancels } from "./events";
import { connection, RUN_JOB_ATTEMPTS, RUNS_QUEUE } from "./queue";
import type { RunJobData } from "./queue";
import { processRun } from "./run-processor";

/**
 * The BullMQ worker for workflow runs. Separate from worker.ts so the
 * integration tests run exactly the same code.
 *
 * It keeps an AbortController per run it is executing. A cancel request
 * arrives on the run-cancel channel and aborts the matching controller; the
 * engine notices at the next step (or right away while it waits to retry).
 */
export function createRunWorker(db: Db, concurrency: number, options: { llm?: LlmClient } = {}) {
  const active = new Map<string, AbortController>();
  const cancelSubscriber = subscribeToCancels((runId) => active.get(runId)?.abort());

  const worker = new Worker<RunJobData>(
    RUNS_QUEUE,
    async (job: Job<RunJobData>) => {
      const { runId } = job.data;
      const controller = new AbortController();
      active.set(runId, controller);
      try {
        const attempts = job.opts.attempts ?? RUN_JOB_ATTEMPTS;
        return await processRun(db, runId, {
          signal: controller.signal,
          finalAttempt: job.attemptsMade + 1 >= attempts,
          llm: options.llm,
        });
      } finally {
        active.delete(runId);
      }
    },
    { connection, concurrency },
  );

  return {
    worker,
    async close() {
      await worker.close();
      cancelSubscriber.disconnect();
    },
  };
}
