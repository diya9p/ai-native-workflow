/**
 * Phase 3 reliability, end to end against real Postgres and Redis:
 * retries + idempotency keys, error branches, replay, retry, cancel,
 * live events and resume after a worker error.
 * Runs only when RUN_INTEGRATION=1, like api.integration.test.ts.
 */
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { signInAs } from "./helpers";

const enabled = process.env.RUN_INTEGRATION === "1";

describe.skipIf(!enabled)("reliability (integration)", async () => {
  const { buildApp } = await import("../src/app");
  const { db, pool } = await import("../src/db/client");
  const { runs, runSteps } = await import("../src/db/schema");
  const { closeQueues } = await import("../src/queue");
  const { closeEvents } = await import("../src/events");
  const { createRunWorker } = await import("../src/run-worker");
  const { processRun } = await import("../src/run-processor");
  const { eq } = await import("drizzle-orm");

  let token = "";
  let app: Awaited<ReturnType<typeof buildApp>>;
  let runWorker: ReturnType<typeof createRunWorker>;

  // A fake outside API. /flaky fails while `flakyFailures` > 0; /slow answers after 3 s.
  const seenKeys: string[] = [];
  let flakyFailures = 0;
  const api = createServer((req, res) => {
    if (req.url === "/slow") {
      const t = setTimeout(() => res.end("{}"), 3000);
      req.on("close", () => clearTimeout(t));
      return;
    }
    seenKeys.push(String(req.headers["idempotency-key"] ?? ""));
    res.setHeader("content-type", "application/json");
    if (req.url === "/flaky" && flakyFailures > 0) {
      flakyFailures--;
      res.statusCode = 503;
      return res.end('{"error":"try later"}');
    }
    res.end('{"ok":true}');
  });
  let base = "";

  beforeAll(async () => {
    await new Promise<void>((r) => api.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(api.address() as AddressInfo).port}`;
    app = await buildApp({ db, logger: false });
    token = (await signInAs(app)).token;
    runWorker = createRunWorker(db, 5);
  });

  afterAll(async () => {
    await runWorker.close();
    await app.close();
    await closeQueues();
    await closeEvents();
    await pool.end();
    api.close();
  });

  async function waitForRun(runId: string, done = ["success", "failed", "cancelled", "waiting"]) {
    for (let i = 0; i < 100; i++) {
      const run = (await app.inject({ method: "GET", url: `/api/runs/${runId}` })).json();
      if (done.includes(run.status)) return run;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error("run did not finish");
  }

  async function createAndRun(name: string, nodes: unknown[], edges: unknown[]) {
    const created = await app.inject({ method: "POST", url: "/api/workflows", payload: { name, definition: { nodes, edges } } });
    expect(created.json().issues).toEqual([]);
    const started = await app.inject({ method: "POST", url: `/api/workflows/${created.json().id}/run`, payload: {} });
    expect(started.statusCode).toBe(202);
    return started.json().runId as string;
  }

  const trigger = { id: "t", type: "trigger.manual", name: "Start", position: { x: 0, y: 0 }, params: { samplePayload: { order: 42 } } };
  const step = (id: string, name: string, y: number, type: string, params: unknown, settings?: unknown) => ({
    id, type, name, position: { x: 0, y }, params, ...(settings ? { settings } : {}),
  });

  it("retries a flaky POST with the same idempotency key, then replays from a step", async () => {
    flakyFailures = 2;
    seenKeys.length = 0;
    const runId = await createAndRun(
      "Flaky charge",
      [
        trigger,
        step("charge", "Charge", 100, "http.request", { method: "POST", url: `${base}/flaky`, body: { amount: 10 } }, { retries: 3, retryDelayMs: 50 }),
        step("note", "Note", 200, "data.transform", { fields: { order: "{{ trigger.order }}" } }),
      ],
      [{ id: "e1", source: "t", target: "charge" }, { id: "e2", source: "charge", target: "note" }],
    );
    const run = await waitForRun(runId);
    expect(run.status).toBe("success");
    const charge = run.steps.find((s: { nodeId: string }) => s.nodeId === "charge");
    expect(charge.attempts).toBe(3);
    expect(seenKeys).toEqual([`${runId}:charge`, `${runId}:charge`, `${runId}:charge`]);

    // Replay from "Note": Start and Charge are copied, not executed again.
    const replay = await app.inject({ method: "POST", url: `/api/runs/${runId}/replay`, payload: { fromNodeId: "note" } });
    expect(replay.statusCode).toBe(202);
    const second = await waitForRun(replay.json().runId);
    expect(second.status).toBe("success");
    expect(second.replayOf).toBe(runId);
    expect(second.triggerType).toBe("replay");
    const reused = Object.fromEntries(second.steps.map((s: { nodeId: string; reused: boolean }) => [s.nodeId, s.reused]));
    expect(reused).toEqual({ t: true, charge: true, note: false });
    expect(seenKeys).toHaveLength(3); // the charge was not sent again
    expect(second.output).toEqual({ order: 42 });
  });

  it("retries a failed run from the step that failed", async () => {
    flakyFailures = 1;
    const runId = await createAndRun(
      "No retries",
      [trigger, step("call", "Call", 100, "http.request", { method: "POST", url: `${base}/flaky` })],
      [{ id: "e1", source: "t", target: "call" }],
    );
    const failed = await waitForRun(runId);
    expect(failed.status).toBe("failed");

    const retry = await app.inject({ method: "POST", url: `/api/runs/${runId}/replay`, payload: {} });
    expect(retry.json().fromNodeId).toBe("call");
    const second = await waitForRun(retry.json().runId);
    expect(second.status).toBe("success");

    const again = await app.inject({ method: "POST", url: `/api/runs/${second.id}/replay`, payload: {} });
    expect(again.statusCode).toBe(400); // nothing failed, so a step must be chosen
  });

  it("follows the error branch and finishes the run", async () => {
    const runId = await createAndRun(
      "Error branch",
      [
        trigger,
        step("bad", "Bad call", 100, "http.request", { url: "http://127.0.0.1:1/nothing" }, { onError: "branch" }),
        step("ok", "Happy", 200, "data.transform", { fields: { path: "happy" } }),
        step("alert", "Alert", 300, "data.transform", { fields: { why: "{{ input.error }}" } }),
      ],
      [
        { id: "e1", source: "t", target: "bad" },
        { id: "e2", source: "bad", target: "ok" },
        { id: "e3", source: "bad", target: "alert", sourceHandle: "error" },
      ],
    );
    const run = await waitForRun(runId);
    expect(run.status).toBe("success");
    const statuses = Object.fromEntries(run.steps.map((s: { nodeId: string; status: string }) => [s.nodeId, s.status]));
    expect(statuses).toEqual({ t: "success", bad: "failed", ok: "skipped", alert: "success" });
    expect(run.output.why).toMatch(/Request failed/);
  });

  it("cancels a running run and streams the updates", async () => {
    const runId = await createAndRun(
      "Slow",
      [trigger, step("slow", "Slow call", 100, "http.request", { url: `${base}/slow` })],
      [{ id: "e1", source: "t", target: "slow" }],
    );

    // Listen on the SSE stream through a real socket.
    const address = await app.listen({ port: 0, host: "127.0.0.1" });
    const ctrl = new AbortController();
    const res = await fetch(`${address}/api/runs/${runId}/events?access_token=${token}`, { signal: ctrl.signal });
    expect(res.headers.get("content-type")).toBe("text/event-stream");
    const events: Array<{ kind: string; status: string }> = [];
    const reading = (async () => {
      const decoder = new TextDecoder();
      for await (const chunk of res.body!) {
        for (const line of decoder.decode(chunk).split("\n")) {
          if (line.startsWith("data: ")) events.push(JSON.parse(line.slice(6)));
        }
        if (events.some((e) => e.kind === "run" && e.status === "cancelled")) break;
      }
    })();

    // Cancel only once the slow step has really started; a fixed sleep raced
    // the worker on slow machines and cancelled before the step began.
    for (let i = 0; i < 100; i++) {
      const current = (await app.inject({ method: "GET", url: `/api/runs/${runId}` })).json();
      if (current.steps?.some((s: { nodeId: string; status: string }) => s.nodeId === "slow" && s.status === "running")) break;
      await new Promise((r) => setTimeout(r, 50));
    }
    const cancel = await app.inject({ method: "POST", url: `/api/runs/${runId}/cancel` });
    expect(cancel.statusCode).toBe(202);
    const run = await waitForRun(runId, ["cancelled", "success", "failed"]);
    expect(run.status).toBe("cancelled");
    expect(run.steps.find((s: { nodeId: string }) => s.nodeId === "slow").error).toBe("Run was cancelled");

    await Promise.race([reading, new Promise((r) => setTimeout(r, 3000))]);
    ctrl.abort();
    expect(events.some((e) => e.kind === "step" && e.status === "running")).toBe(true);
    expect(events.at(-1)).toMatchObject({ kind: "run", status: "cancelled" });

    const again = await app.inject({ method: "POST", url: `/api/runs/${runId}/cancel` });
    expect(again.statusCode).toBe(409);
  });

  it("cancels a run waiting for approval and removes it from the inbox", async () => {
    const runId = await createAndRun(
      "Approval",
      [trigger, step("ask", "Ask", 100, "human.approval", { title: "Ship?" })],
      [{ id: "e1", source: "t", target: "ask" }],
    );
    expect((await waitForRun(runId)).status).toBe("waiting");
    const cancel = await app.inject({ method: "POST", url: `/api/runs/${runId}/cancel` });
    expect(cancel.json().status).toBe("cancelled");
    const inbox = (await app.inject({ method: "GET", url: "/api/approvals" })).json();
    expect(inbox.some((a: { runId: string }) => a.runId === runId)).toBe(false);
  });

  it("puts a run back in the queue on a worker error, and resumes from settled steps", async () => {
    const created = await app.inject({
      method: "POST",
      url: "/api/workflows",
      payload: {
        name: "Resume",
        definition: {
          nodes: [trigger, step("n", "Echo", 100, "data.transform", { fields: { got: "{{ input.order }}" } })],
          edges: [{ id: "e1", source: "t", target: "n" }],
        },
      },
    });
    const wf = created.json();
    // Insert the run directly (no job) so this test drives processRun by hand.
    const [run] = await db
      .insert(runs)
      .values({ workflowId: wf.id, workflowVersion: 1, definition: { nodes: [], edges: [] }, triggerType: "manual", triggerPayload: {} })
      .returning();

    // An empty graph fails validation, which stands in for any worker-side error.
    await expect(processRun(db, run!.id, { finalAttempt: false })).rejects.toThrow();
    let [row] = await db.select().from(runs).where(eq(runs.id, run!.id));
    expect(row!.status).toBe("queued");

    // Fix the snapshot and pretend an earlier attempt already ran the trigger.
    await db.update(runs).set({ definition: wf.definition }).where(eq(runs.id, run!.id));
    const t = new Date();
    await db.insert(runSteps).values({
      runId: run!.id, nodeId: "t", nodeName: "Start", nodeType: "trigger.manual", seq: 0,
      status: "success", output: { order: "from-earlier-attempt" }, handle: "main", startedAt: t, finishedAt: t,
    });
    await processRun(db, run!.id, { finalAttempt: true });
    [row] = await db.select().from(runs).where(eq(runs.id, run!.id));
    expect(row!.status).toBe("success");
    expect(row!.output).toEqual({ got: "from-earlier-attempt" });
    expect(row!.attempts).toBe(2);
  });
});
