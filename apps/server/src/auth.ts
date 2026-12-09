import { createHash, timingSafeEqual } from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { config } from "./config";

/**
 * Optional password for the editor API, for a public demo deployment.
 *
 * When EDITOR_PASSWORD is set, every /api/* request must send
 * `Authorization: Bearer <password>` (the editor asks once and keeps it in the
 * browser). Server-sent events can't set headers, so `?access_token=` works too.
 * Webhooks and /mcp are not covered: they have their own checks (signatures,
 * MCP_TOKEN). /api/health stays open for the host's health check.
 *
 * It is one shared password, not user accounts: enough to stop strangers
 * running workflows on your API keys, not a multi-user login.
 */
export function registerEditorAuth(app: FastifyInstance) {
  app.addHook("onRequest", async (req, reply) => {
    const password = config.editorPassword;
    if (!password || req.method === "OPTIONS") return;
    const path = req.url.split("?")[0]!;
    if (!path.startsWith("/api/") || path === "/api/health") return;
    if (!sameSecret(presented(req), password)) {
      return reply.code(401).send({ error: "Password required", passwordRequired: true });
    }
  });
}

function presented(req: FastifyRequest): string {
  const header = req.headers.authorization;
  if (header?.startsWith("Bearer ")) return header.slice(7);
  const query = req.query as Record<string, unknown> | undefined;
  return typeof query?.access_token === "string" ? query.access_token : "";
}

/** Compares hashes so the check takes the same time whatever the input length. */
function sameSecret(a: string, b: string): boolean {
  const ha = createHash("sha256").update(a).digest();
  const hb = createHash("sha256").update(b).digest();
  return timingSafeEqual(ha, hb);
}
