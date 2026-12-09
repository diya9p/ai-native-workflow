import path from "node:path";
import { fileURLToPath } from "node:url";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { db, pool } from "./db/client";

/** Applies SQL migrations from ./drizzle. Safe to run on every deploy. */
const here = path.dirname(fileURLToPath(import.meta.url));
const migrationsFolder = process.env.MIGRATIONS_DIR ?? path.resolve(here, "../drizzle");

await migrate(db, { migrationsFolder });
console.log(`[migrate] database is up to date (${migrationsFolder})`);
await pool.end();
