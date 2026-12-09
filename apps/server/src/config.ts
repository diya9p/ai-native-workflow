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
  // API_PORT locally; hosts such as Render tell the app its port through PORT.
  port: int("API_PORT", int("PORT", 4000)),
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
  /**
   * The API's public address (e.g. https://anw-api.onrender.com). Twilio signs
   * the exact URL it called, so signature checks need it behind a proxy.
   */
  publicApiUrl: process.env.PUBLIC_API_URL?.replace(/\/$/, "") || undefined,
  /** Verifies Razorpay webhooks (Dashboard > Webhooks > Secret). */
  razorpayWebhookSecret: process.env.RAZORPAY_WEBHOOK_SECRET || undefined,
  /** Verifies Twilio webhooks. Also used by the WhatsApp node. */
  twilioAuthToken: process.env.TWILIO_AUTH_TOKEN || undefined,
  /** Shared password for the editor API (/api/*). Unset = open (local development). See src/auth.ts. */
  editorPassword: process.env.EDITOR_PASSWORD || undefined,
  /** Run the queue worker inside the API process (one-service hosting, e.g. a free plan). */
  embeddedWorker: process.env.EMBEDDED_WORKER === "true",
  /** LLM provider keys. Either is optional; AI nodes say which one is missing. */
  anthropicApiKey: process.env.ANTHROPIC_API_KEY || undefined,
  openaiApiKey: process.env.OPENAI_API_KEY || undefined,
};
