import { buildApp } from "./app";
import { config } from "./config";
import { db, pool } from "./db/client";
import { closeEvents } from "./events";
import { closeQueues } from "./queue";

const app = await buildApp({ db });
await app.listen({ host: config.host, port: config.port });

// One-service hosting (e.g. a free web service with no separate worker):
// run the queue worker in this process too. Schedules need a running worker
// as well, so they come along.
const embedded = config.embeddedWorker ? await import("./worker-runtime").then((m) => m.startWorkers()) : undefined;
if (embedded) app.log.info("embedded worker started (EMBEDDED_WORKER=true)");

async function shutdown(signal: string) {
  app.log.info(`${signal} received, shutting down`);
  await app.close();
  await embedded?.close();
  await Promise.all([closeQueues(), closeEvents()]);
  await pool.end();
  process.exit(0);
}
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
