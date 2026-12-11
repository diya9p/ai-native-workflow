import { llmKeysFromEnv } from "@anw/engine";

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
  /** Whether anyone can create an account. The first account can always be made. See src/auth.ts. */
  allowSignups: process.env.ALLOW_SIGNUPS !== "false",
  /** Run the queue worker inside the API process (one-service hosting, e.g. a free plan). */
  embeddedWorker: process.env.EMBEDDED_WORKER === "true",
  /**
   * AI provider keys: ANTHROPIC_API_KEY, OPENAI_API_KEY, GEMINI_API_KEY,
   * GROQ_API_KEY, MOONSHOT_API_KEY, OPENROUTER_API_KEY. All optional; AI steps
   * say which one is missing.
   */
  llmKeys: llmKeysFromEnv(process.env),
  /**
   * AI calls each user may make per UTC day on the keys above. Users who add
   * their own key in Settings are not limited for that provider. 0 = no free use.
   */
  aiFreeDailyCalls: int("AI_FREE_DAILY_CALLS", 20),
  /**
   * Encrypts users' own API keys at rest. Required in production to let users
   * save keys; changing it makes saved keys unreadable (users re-enter them).
   */
  keyEncryptionSecret:
    process.env.KEY_ENCRYPTION_SECRET ||
    (process.env.NODE_ENV === "production" ? undefined : "local-development-only-key-encryption-secret"),
};
