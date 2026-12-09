import { timingSafeEqual } from "node:crypto";
import { and, eq, ne } from "drizzle-orm";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { config } from "../config";
import type { Db } from "../db/client";
import { workflows } from "../db/schema";
import { handleMcpRequest, isExported, mcpConfigSchema } from "../mcp";
import { idParams } from "./schemas";

function authorized(req: FastifyRequest): boolean {
  if (!config.mcpToken) return true;
  const given = Buffer.from(String(req.headers.authorization ?? ""));
  const want = Buffer.from(`Bearer ${config.mcpToken}`);
  return given.length === want.length && timingSafeEqual(given, want);
}

export async function mcpRoutes(app: FastifyInstance, { db }: { db: Db }) {
  if (!config.mcpToken) app.log.warn("MCP_TOKEN is not set: the /mcp endpoint accepts calls without a token");

  /** The MCP endpoint (Streamable HTTP). AI clients POST JSON-RPC messages here. */
  app.post("/mcp", async (req, reply) => {
    if (!authorized(req)) return reply.code(401).send({ error: "Missing or wrong bearer token" });
    reply.hijack();
    await handleMcpRequest(db, req.raw, reply.raw, req.body);
  });
  // Stateless server: no server-to-client stream and no sessions to delete.
  app.get("/mcp", async (_req, reply) => reply.code(405).header("allow", "POST").send({ error: "Use POST" }));
  app.delete("/mcp", async (_req, reply) => reply.code(405).header("allow", "POST").send({ error: "Use POST" }));

  /** Saves how a workflow is exported. Tool names must be unique among exported workflows. */
  app.put("/api/workflows/:id/mcp", async (req, reply) => {
    const { id } = idParams.parse(req.params);
    const body = mcpConfigSchema.parse(req.body);
    if (body.enabled) {
      const clash = await db
        .select({ id: workflows.id, name: workflows.name, mcp: workflows.mcp })
        .from(workflows)
        .where(and(ne(workflows.id, id)));
      const other = clash.find((w) => w.mcp?.enabled && w.mcp.toolName === body.toolName);
      if (other) return reply.code(409).send({ error: `"${other.name}" already uses the tool name ${body.toolName}` });
    }
    const [row] = await db.update(workflows).set({ mcp: body, updatedAt: new Date() }).where(eq(workflows.id, id)).returning();
    if (!row) return reply.code(404).send({ error: "Workflow not found" });
    return { mcp: row.mcp, exported: isExported(row) };
  });

  /** What AI clients currently see, for the editor. */
  app.get("/api/mcp", async () => {
    const rows = await db.select().from(workflows);
    return {
      endpoint: "/mcp",
      tokenRequired: Boolean(config.mcpToken),
      tools: rows.filter(isExported).map((w) => ({ workflowId: w.id, workflowName: w.name, toolName: w.mcp.toolName })),
    };
  });
}
