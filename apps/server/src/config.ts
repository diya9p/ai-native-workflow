/**
 * All configuration comes from environment variables (see .env.example).
 * Secrets such as API keys are never hard-coded or committed.
 */
function int(name: string, fallback: number): number {
  const raw = process.env[name];
  const n = raw ? Number(raw) : fallback;
  if (!Number.isFinite(n)) throw new Error(`${name} must be a number`);
  return n;
}

export const config = {
  databaseUrl: process.env.DATABASE_URL ?? "postgres://anw:anw@localhost:5432/anw",
  redisUrl: process.env.REDIS_URL ?? "redis://localhost:6379",
  host: process.env.API_HOST ?? "0.0.0.0",
  port: int("API_PORT", 4000),
  /** Browser origin allowed to call the API (the Next.js app). */
  corsOrigin: process.env.CORS_ORIGIN ?? "http://localhost:3000",
  /** How long a "sync" webhook waits for the run before answering 202. */
  webhookSyncTimeoutMs: int("WEBHOOK_SYNC_TIMEOUT_MS", 30_000),
  workerConcurrency: int("WORKER_CONCURRENCY", 5),
  /** Hard limit for a whole run. */
  runTimeoutMs: int("RUN_TIMEOUT_MS", 5 * 60_000),
  /** How long an MCP tool call waits for its run before answering "still running". */
  mcpToolTimeoutMs: int("MCP_TOOL_TIMEOUT_MS", 60_000),
  /** Bearer token AI clients must send to /mcp. Unset = open (local development only). */
  mcpToken: process.env.MCP_TOKEN || undefined,
  /** LLM provider keys. Either is optional; AI nodes say which one is missing. */
  anthropicApiKey: process.env.ANTHROPIC_API_KEY || undefined,
  openaiApiKey: process.env.OPENAI_API_KEY || undefined,
};
