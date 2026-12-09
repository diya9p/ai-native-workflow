/**
 * End-to-end test against real Postgres and Redis.
 * Runs only when RUN_INTEGRATION=1 (docker compose up postgres redis, then
 * `pnpm migrate` and `RUN_INTEGRATION=1 pnpm test`).
 */
import { Worker } from "bullmq";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const enabled = process.env.RUN_INTEGRATION === "1";

describe.skipIf(!enabled)("API + worker (integration)", async () => {
  const { buildApp } = await import("../src/app");
  const { db, pool } = await import("../src/db/client");
  const { closeQueues, connection, RUNS_QUEUE } = await import("../src/queue");
  const { processRun } = await import("../src/run-processor");

  let app: Awaited<ReturnType<typeof buildApp>>;
  let worker: Worker;

  beforeAll(async () => {
    app = await buildApp({ db, logger: false });
    worker = new Worker(RUNS_QUEUE, (job) => processRun(db, job.data.runId), { connection });
  });

  afterAll(async () => {
    await worker.close();
    await app.close();
    await closeQueues();
    await pool.end();
  });

  async function waitForRun(runId: string) {
    for (let i = 0; i < 50; i++) {
      const res = await app.inject({ method: "GET", url: `/api/runs/${runId}` });
      const run = res.json();
      if (run.status === "success" || run.status === "failed") return run;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error("run did not finish");
  }

  const definition = (trigger: { type: string; params: Record<string, unknown> }) => ({
    nodes: [
      { id: "t", type: trigger.type, name: "Trigger", position: { x: 0, y: 0 }, params: trigger.params },
      { id: "if", type: "logic.condition", name: "Big order?", position: { x: 0, y: 100 }, params: { left: "{{ input.body.amount }}", operator: "greaterThan", right: "1000" } },
      { id: "yes", type: "data.transform", name: "Priority", position: { x: -100, y: 200 }, params: { fields: { priority: "high", amount: "{{ input.body.amount }}" } } },
      { id: "no", type: "data.transform", name: "Normal", position: { x: 100, y: 200 }, params: { fields: { priority: "normal" } } },
    ],
    edges: [
      { id: "e1", source: "t", target: "if" },
      { id: "e2", source: "if", target: "yes", sourceHandle: "true" },
      { id: "e3", source: "if", target: "no", sourceHandle: "false" },
    ],
  });

  it("creates, runs manually and records a step log", async () => {
    const created = await app.inject({
      method: "POST",
      url: "/api/workflows",
      payload: { name: "Order router", definition: definition({ type: "trigger.manual", params: { samplePayload: { body: { amount: 5000 } } } }) },
    });
    expect(created.statusCode).toBe(201);
    const wf = created.json();
    expect(wf.issues).toEqual([]);

    const started = await app.inject({ method: "POST", url: `/api/workflows/${wf.id}/run`, payload: {} });
    expect(started.statusCode).toBe(202);
    const run = await waitForRun(started.json().runId);

    expect(run.status).toBe("success");
    expect(run.output).toEqual({ priority: "high", amount: 5000 });
    expect(run.steps.map((s: { nodeName: string; status: string }) => `${s.nodeName}:${s.status}`)).toEqual([
      "Trigger:success",
      "Big order?:success",
      "Priority:success",
      "Normal:skipped",
    ]);
  });

  it("serves a sync webhook only when active", async () => {
    const created = await app.inject({
      method: "POST",
      url: "/api/workflows",
      payload: { name: "Hook", definition: definition({ type: "trigger.webhook", params: { method: "POST", responseMode: "sync" } }) },
    });
    const wf = created.json();

    const inactive = await app.inject({ method: "POST", url: `/webhooks/${wf.id}`, payload: { amount: 10 } });
    expect(inactive.statusCode).toBe(404);

    await app.inject({ method: "POST", url: `/api/workflows/${wf.id}/activate`, payload: { active: true } });
    const res = await app.inject({ method: "POST", url: `/webhooks/${wf.id}`, payload: { amount: 10 } });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ priority: "normal" });

    const wrongMethod = await app.inject({ method: "GET", url: `/webhooks/${wf.id}` });
    expect(wrongMethod.statusCode).toBe(405);
  });

  it("refuses to activate a broken workflow", async () => {
    const created = await app.inject({
      method: "POST",
      url: "/api/workflows",
      payload: { name: "Broken", definition: { nodes: [], edges: [] } },
    });
    const wf = created.json();
    expect(wf.issues).toContain("Add a trigger node");
    const res = await app.inject({ method: "POST", url: `/api/workflows/${wf.id}/activate`, payload: { active: true } });
    expect(res.statusCode).toBe(422);
  });

  it("resumes a run without repeating finished steps", async () => {
    const { runs, runSteps } = await import("../src/db/schema");
    const created = await app.inject({
      method: "POST",
      url: "/api/workflows",
      payload: { name: "Resume", definition: definition({ type: "trigger.manual", params: {} }) },
    });
    const wf = created.json();
    // Simulate a crash: a run whose trigger step finished but nothing else did.
    const [run] = await db
      .insert(runs)
      .values({ workflowId: wf.id, workflowVersion: 1, definition: wf.definition, triggerType: "manual", triggerPayload: { body: { amount: 1 } }, status: "running" })
      .returning();
    await db.insert(runSteps).values({
      runId: run!.id, nodeId: "t", nodeName: "Trigger", nodeType: "trigger.manual", seq: 0, status: "success",
      input: null, output: { body: { amount: 99999 } }, handle: "main", startedAt: new Date(), finishedAt: new Date(), durationMs: 1,
    });
    await processRun(db, run!.id);
    const done = await waitForRun(run!.id);
    // Used the stored trigger output (99999), not the payload (1): the step was not re-run.
    expect(done.output).toEqual({ priority: "high", amount: 99999 });
    expect(done.attempts).toBe(1);
  });
});
