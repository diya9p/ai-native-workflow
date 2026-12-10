import cors from "@fastify/cors";
import type { LlmClient } from "@anw/engine";
import { createLlmClient, WorkflowValidationError } from "@anw/engine";
import Fastify from "fastify";
import { ZodError } from "zod";
import { AiAccess, type AiAccessOptions } from "./ai-access";
import { registerAuth } from "./auth";
import { config } from "./config";
import type { Db } from "./db/client";
import { aiRoutes } from "./routes/ai";
import { authRoutes } from "./routes/auth";
import { evalRoutes } from "./routes/evals";
import { integrationRoutes } from "./routes/integrations";
import { mcpRoutes } from "./routes/mcp";
import { runRoutes } from "./routes/runs";
import { webhookRoutes } from "./routes/webhooks";
import { workflowRoutes } from "./routes/workflows";

/** Builds the HTTP app. Kept separate from api.ts so tests can call app.inject(). */
/**
 * `llm` (the platform's client) and `ai` options can be replaced in tests; by
 * default the client is built from the API keys in the environment.
 */
export async function buildApp({
  db,
  logger = true,
  llm,
  ai: aiOptions,
}: {
  db: Db;
  logger?: boolean;
  llm?: LlmClient;
  ai?: AiAccessOptions;
}) {
  const llmClient = llm ?? createLlmClient({ anthropicApiKey: config.anthropicApiKey, openaiApiKey: config.openaiApiKey });
  const ai = new AiAccess(db, llmClient, aiOptions);
  const app = Fastify({ logger, bodyLimit: 1024 * 1024 });
  await app.register(cors, {
    origin: config.corsOrigin.split(",").map((o) => o.trim()),
    methods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
  });

  registerAuth(app, db);

  // Webhook senders use all sorts of content types; keep non-JSON bodies as text.
  app.addContentTypeParser("*", { parseAs: "string" }, (_req, body, done) => done(null, body));

  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof ZodError) {
      return reply.code(400).send({ error: "Invalid request", issues: err.issues.map((i) => `${i.path.join(".")}: ${i.message}`) });
    }
    if (err instanceof WorkflowValidationError) {
      return reply.code(422).send({ error: "Workflow is not valid", issues: err.issues });
    }
    const status = (err as { statusCode?: number }).statusCode ?? 500;
    if (status >= 500) app.log.error(err);
    return reply.code(status).send({ error: status >= 500 ? "Internal error" : (err as Error).message });
  });

  await app.register(authRoutes, { db });
  await app.register(workflowRoutes, { db });
  await app.register(webhookRoutes, { db });
  await app.register(aiRoutes, { db, ai });
  await app.register(runRoutes, { db });
  await app.register(evalRoutes, { db, ai });
  await app.register(mcpRoutes, { db });
  await app.register(integrationRoutes);
  return app;
}
