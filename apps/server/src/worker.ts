import { pool } from "./db/client";
import { closeEvents } from "./events";
import { closeQueues } from "./queue";
import { startWorkers } from "./worker-runtime";

/**
 * The worker process. It runs separately from the API so a slow or crashing
 * workflow never blocks HTTP requests, and so workers can be scaled on their own.
 */
const workers = startWorkers();

async function shutdown(signal: string) {
  console.log(`[worker] ${signal} received: finishing active jobs, then exiting`);
  await workers.close();
  await Promise.all([closeQueues(), closeEvents()]);
  await pool.end();
  process.exit(0);
}
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
