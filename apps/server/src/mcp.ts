import type { Json } from "@anw/engine";
import { findTrigger } from "@anw/engine";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { config } from "./config";
import type { Db } from "./db/client";
import type { McpToolConfig, WorkflowRow } from "./db/schema";
import { runs, workflows } from "./db/schema";
import { getRunEvents } from "./queue";
import { startRun } from "./runs";

/**
 * Exports workflows as MCP tools.
 *
 * MCP (Model Context Protocol) is how AI apps such as Claude, ChatGPT or an
 * IDE agent discover and call outside tools. Each workflow that is active and
 * has MCP turned on becomes one tool: the AI sees its name, description and
 * argument schema; calling the tool starts a normal run with the arguments as
 * the trigger payload and returns the run's output.
 *
 * So a team builds a workflow once on the canvas (with retries, approvals,
 * cost tracking and a run log) and any AI agent can use it, without anyone
 * writing an MCP server by hand.
 */

export const TOOL_NAME = /^[a-z0-9_-]{1,64}$/;

export const mcpConfigSchema = z.object({
  enabled: z.boolean(),
  toolName: z.string().regex(TOOL_NAME, "use 1-64 lowercase letters, digits, _ or -"),
  description: z.string().trim().min(10, "describe what the tool does in a sentence").max(2000),
  inputSchema: z
    .object({ type: z.literal("object"), properties: z.record(z.string(), z.unknown()).default({}), required: z.array(z.string()).optional() })
    .loose(),
});

/** Triggers that make sense to start from a tool call. */
const CALLABLE_TRIGGERS = new Set(["trigger.manual", "trigger.webhook"]);

export function isExported(wf: WorkflowRow): wf is WorkflowRow & { mcp: McpToolConfig } {
  const trigger = findTrigger(wf.definition);
  return wf.active && wf.mcp?.enabled === true && !!trigger && CALLABLE_TRIGGERS.has(trigger.type);
}

/**
 * Light argument check: required keys present and top-level types right.
 * Enough to give the calling model a useful error; nodes validate the rest.
 */
export function checkArgs(schema: McpToolConfig["inputSchema"], args: Record<string, unknown>): string[] {
  const problems: string[] = [];
  const props = (schema.properties ?? {}) as Record<string, { type?: string }>;
  for (const key of (schema.required as string[] | undefined) ?? []) {
    if (args[key] === undefined) problems.push(`"${key}" is required`);
  }
  for (const [key, value] of Object.entries(args)) {
    const want = props[key]?.type;
    if (!want || value === undefined) continue;
    const got = Array.isArray(value) ? "array" : value === null ? "null" : typeof value;
    const ok = want === got || (want === "integer" && Number.isInteger(value)) || (want === "number" && got === "number");
    if (!ok) problems.push(`"${key}" should be ${want}, got ${got}`);
  }
  return problems;
}

async function exportedWorkflows(db: Db) {
  const rows = await db.select().from(workflows).where(eq(workflows.active, true));
  return rows.filter(isExported);
}

const text = (t: string, isError = false) => ({ content: [{ type: "text" as const, text: t }], isError });

/** One MCP server instance per request (stateless mode): tools are read fresh from Postgres each time. */
export function createMcpServer(db: Db) {
  const server = new Server({ name: "ai-native-workflow", version: "0.1.0" }, { capabilities: { tools: { listChanged: false } } });

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: (await exportedWorkflows(db)).map((wf) => ({
      name: wf.mcp.toolName,
      title: wf.name,
      description: wf.mcp.description,
      inputSchema: wf.mcp.inputSchema as { type: "object"; properties?: Record<string, object> },
    })),
  }));

  server.setRequestHandler(CallToolRequestSchema, async (req) => {
    const wf = (await exportedWorkflows(db)).find((w) => w.mcp.toolName === req.params.name);
    if (!wf) return text(`Unknown tool "${req.params.name}"`, true);
    const args = (req.params.arguments ?? {}) as Record<string, unknown>;
    const problems = checkArgs(wf.mcp.inputSchema, args);
    if (problems.length > 0) return text(`Invalid arguments: ${problems.join("; ")}`, true);

    // A webhook-triggered workflow reads {{ input.body.x }}, so give it the
    // same shape a webhook call would have. A manual trigger gets the args as is.
    const trigger = findTrigger(wf.definition)!;
    const payload = (
      trigger.type === "trigger.webhook"
        ? { method: "POST", headers: {}, query: {}, body: args, receivedAt: new Date().toISOString(), via: "mcp" }
        : args
    ) as Json;

    const { run, job } = await startRun(db, wf, "mcp", payload);
    try {
      await job?.waitUntilFinished(getRunEvents(), config.mcpToolTimeoutMs);
    } catch {
      // Failed or timed out; the run row says which.
    }
    const [done] = await db.select().from(runs).where(eq(runs.id, run.id));
    switch (done?.status) {
      case "success":
        return text(JSON.stringify(done.output ?? null, null, 2));
      case "failed":
      case "cancelled":
        return text(`The workflow ${done.status}: ${done.error ?? "no details"} (run ${run.id})`, true);
      case "waiting":
        return text(`The workflow is waiting for a person to approve a step. Run id: ${run.id}. It continues after the decision.`);
      default:
        return text(`The workflow is still running. Run id: ${run.id}.`);
    }
  });

  return server;
}

/** Handles one HTTP request on /mcp (Streamable HTTP transport, no sessions). */
export async function handleMcpRequest(
  db: Db,
  req: import("node:http").IncomingMessage,
  res: import("node:http").ServerResponse,
  body: unknown,
) {
  const server = createMcpServer(db);
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  res.on("close", () => {
    void transport.close();
    void server.close();
  });
  await server.connect(transport);
  await transport.handleRequest(req, res, body);
}
