/**
 * Evals for AI steps and the MCP export, end to end against real Postgres
 * and Redis. The LLM is a scripted fake, so no API key or money is needed.
 * Runs only when RUN_INTEGRATION=1, like the other integration tests.
 */
import type { ChatRequest, LlmClient } from "@anw/engine";
import { estimateCostUsd } from "@anw/engine";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { signInAs } from "./helpers";

const enabled = process.env.RUN_INTEGRATION === "1";

/** Answers like a support classifier; the judge says pass when the reply mentions a refund. */
const fakeLlm: LlmClient = {
  available: () => ({ anthropic: true, openai: true }),
  async chat(req: ChatRequest) {
    const prompt = req.messages[0] && "text" in req.messages[0] ? req.messages[0].text : "";
    const judging = req.system?.includes("grade the output");
    const text = judging
      ? JSON.stringify({ pass: /refund/i.test(prompt.split("Step output:")[1] ?? ""), reason: "checked for a refund" })
      : /broken|damaged/i.test(prompt)
        ? "Category: refund"
        : "Category: question";
    return {
      text,
      toolCalls: [],
      stopReason: "end_turn",
      usage: { model: req.model, inputTokens: 200, outputTokens: 20, costUsd: estimateCostUsd(req.model, 200, 20), calls: 1 },
    };
  },
};

describe.skipIf(!enabled)("evals and MCP export (integration)", async () => {
  const { buildApp } = await import("../src/app");
  const { db, pool } = await import("../src/db/client");
  const { closeQueues } = await import("../src/queue");
  const { closeEvents } = await import("../src/events");
  const { createRunWorker } = await import("../src/run-worker");

  let app: Awaited<ReturnType<typeof buildApp>>;
  let runWorker: ReturnType<typeof createRunWorker>;
  let address = "";

  beforeAll(async () => {
    app = await buildApp({ db, logger: false, llm: fakeLlm });
    await signInAs(app);
    address = await app.listen({ port: 0, host: "127.0.0.1" });
    runWorker = createRunWorker(db, 5, { llm: fakeLlm });
  });

  afterAll(async () => {
    await runWorker.close();
    await app.close();
    await closeQueues();
    await closeEvents();
    await pool.end();
  });

  const classifier = {
    nodes: [
      { id: "t", type: "trigger.manual", name: "Ticket", position: { x: 0, y: 0 }, params: { samplePayload: { message: "hi" } } },
      {
        id: "c",
        type: "ai.llm",
        name: "Classify",
        position: { x: 0, y: 100 },
        params: { model: "anthropic:claude-haiku-5-5", prompt: "Classify this ticket: {{ input.message }}", outputFormat: "text", maxTokens: 200 },
      },
    ],
    edges: [{ id: "e1", source: "t", target: "c" }],
  };

  async function createWorkflow(name: string) {
    const res = await app.inject({ method: "POST", url: "/api/workflows", payload: { name, definition: classifier } });
    expect(res.json().issues).toEqual([]);
    return res.json().id as string;
  }

  it("stores eval cases, runs them and keeps the history", async () => {
    const id = await createWorkflow("Ticket classifier");
    const add = (payload: Record<string, unknown>) => app.inject({ method: "POST", url: `/api/workflows/${id}/evals`, payload });

    expect((await add({ nodeId: "c", name: "damaged", input: { message: "parcel arrived damaged" }, checks: [{ type: "contains", value: "refund" }] })).statusCode).toBe(201);
    expect((await add({ nodeId: "c", name: "question", input: { message: "where is my order" }, checks: [{ type: "contains", value: "refund" }] })).statusCode).toBe(201);
    expect((await add({ nodeId: "t", name: "x", checks: [{ type: "contains", value: "a" }] })).statusCode).toBe(400); // not an AI step
    expect((await add({ nodeId: "c", name: "x", checks: [] })).statusCode).toBe(400);

    const run = await app.inject({ method: "POST", url: `/api/workflows/${id}/evals/run`, payload: { nodeId: "c" } });
    expect(run.statusCode).toBe(200);
    const result = run.json();
    expect(result).toMatchObject({ passed: 1, total: 2, workflowVersion: 1 });
    expect(result.costUsd).toBeGreaterThan(0);
    expect(result.node.params.prompt).toBe("Classify this ticket: {{ input.message }}");
    expect(result.results.map((r: { name: string; pass: boolean }) => `${r.name}:${r.pass}`)).toEqual(["damaged:true", "question:false"]);

    const listed = (await app.inject({ method: "GET", url: `/api/workflows/${id}/evals?nodeId=c` })).json();
    expect(listed.cases).toHaveLength(2);
    expect(listed.runs).toHaveLength(1);
    expect((await app.inject({ method: "GET", url: `/api/eval-runs/${result.id}` })).json().results).toHaveLength(2);

    // Edit a case, delete another, run again.
    const [first, second] = listed.cases;
    const put = await app.inject({ method: "PUT", url: `/api/evals/${first.id}`, payload: { name: "damaged", input: first.input, checks: [{ type: "judge", rubric: "Mentions a refund" }] } });
    expect(put.json().checks[0].type).toBe("judge");
    expect((await app.inject({ method: "DELETE", url: `/api/evals/${second.id}` })).statusCode).toBe(204);
    const again = (await app.inject({ method: "POST", url: `/api/workflows/${id}/evals/run`, payload: { nodeId: "c" } })).json();
    expect(again).toMatchObject({ passed: 1, total: 1 });
    expect(again.judgeCostUsd).toBeGreaterThan(0);
  });

  it("turns a real run step into an eval case", async () => {
    const id = await createWorkflow("From production");
    const started = await app.inject({ method: "POST", url: `/api/workflows/${id}/run`, payload: { payload: { message: "screen is broken" } } });
    const runId = started.json().runId;
    for (let i = 0; i < 50; i++) {
      if ((await app.inject({ method: "GET", url: `/api/runs/${runId}` })).json().status === "success") break;
      await new Promise((r) => setTimeout(r, 100));
    }
    const res = await app.inject({ method: "POST", url: `/api/workflows/${id}/evals/from-step`, payload: { runId, nodeId: "c" } });
    expect(res.statusCode).toBe(201);
    const evalCase = res.json();
    expect(evalCase.input).toEqual({ message: "screen is broken" });
    expect(evalCase.trigger).toEqual({ message: "screen is broken" });
    expect(evalCase.nodes).toEqual({ Ticket: { message: "screen is broken" } });
    expect(evalCase.checks[0].type).toBe("judge");
    expect(evalCase.checks[0].rubric).toContain("Category: refund");
    expect(evalCase.sourceRunId).toBe(runId);
  });

  it("exports an active workflow as an MCP tool and runs it when called", async () => {
    const id = await createWorkflow("Classify ticket tool");
    // Unique per test run, since the database outlives a run.
    const toolName = `classify_ticket_${Date.now().toString(36)}`;
    const inputSchema = { type: "object", properties: { message: { type: "string", description: "The ticket text" } }, required: ["message"] };
    const mcpConfig = { enabled: true, toolName, description: "Classifies a support ticket as refund or question.", inputSchema };
    const saved = await app.inject({ method: "PUT", url: `/api/workflows/${id}/mcp`, payload: mcpConfig });
    expect(saved.json()).toMatchObject({ exported: false }); // not active yet

    const other = await createWorkflow("Same name");
    expect((await app.inject({ method: "PUT", url: `/api/workflows/${other}/mcp`, payload: mcpConfig })).statusCode).toBe(409);
    expect((await app.inject({ method: "PUT", url: `/api/workflows/${other}/mcp`, payload: { ...mcpConfig, toolName: "Bad Name" } })).statusCode).toBe(400);

    await app.inject({ method: "POST", url: `/api/workflows/${id}/activate`, payload: { active: true } });
    const summary = (await app.inject({ method: "GET", url: "/api/mcp" })).json();
    expect(summary.tools).toContainEqual({ workflowId: id, workflowName: "Classify ticket tool", toolName });

    // A real MCP client, over HTTP.
    const client = new Client({ name: "test-client", version: "1.0.0" });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${address}/mcp`)));
    const { tools } = await client.listTools();
    const tool = tools.find((t) => t.name === toolName);
    expect(tool).toMatchObject({ title: "Classify ticket tool", inputSchema: { required: ["message"] } });

    const result = await client.callTool({ name: toolName, arguments: { message: "my parcel arrived damaged" } });
    expect(result.isError).toBe(false);
    const content = result.content as Array<{ type: string; text: string }>;
    expect(JSON.parse(content[0]!.text)).toEqual({ text: "Category: refund" });

    const bad = await client.callTool({ name: toolName, arguments: { message: 42 } });
    expect(bad.isError).toBe(true);
    expect((bad.content as Array<{ text: string }>)[0]!.text).toBe('Invalid arguments: "message" should be string, got number');

    const runsList = (await app.inject({ method: "GET", url: `/api/workflows/${id}/runs` })).json();
    expect(runsList[0].triggerType).toBe("mcp");
    await client.close();

    // Turned off: the tool disappears.
    await app.inject({ method: "PUT", url: `/api/workflows/${id}/mcp`, payload: { ...mcpConfig, enabled: false } });
    const client2 = new Client({ name: "test-client", version: "1.0.0" });
    await client2.connect(new StreamableHTTPClientTransport(new URL(`${address}/mcp`)));
    expect((await client2.listTools()).tools.some((t) => t.name === toolName)).toBe(false);
    await client2.close();
  });
});
