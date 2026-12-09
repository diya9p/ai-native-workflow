import { buildApp } from "./app";
import { config } from "./config";
import { db, pool } from "./db/client";
import { closeQueues } from "./queue";

const app = await buildApp({ db });
await app.listen({ host: config.host, port: config.port });

async function shutdown(signal: string) {
  app.log.info(`${signal} received, shutting down`);
  await app.close();
  await closeQueues();
  await pool.end();
  process.exit(0);
}
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
