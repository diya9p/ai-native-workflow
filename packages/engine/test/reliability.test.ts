import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { descendantsOf, executeWorkflow, findWorkflowIssues, NodeExecutionError, retryDelay } from "../src";
import type { NodeExecutor, StepRecord } from "../src";
import { edge, node, wf } from "./helpers";

const noSleep = async () => {};

/** An executor that fails `failures` times, then succeeds. */
function flaky(failures: number, opts: { retryable?: boolean } = {}) {
  let calls = 0;
  const fn: NodeExecutor = async () => {
    calls++;
    if (calls <= failures) throw new NodeExecutionError(`boom ${calls}`, undefined, opts);
    return { output: { calls } };
  };
  return { fn, calls: () => calls };
}

describe("retries", () => {
  it("retries a failing node and succeeds", async () => {
    const f = flaky(2);
    const sleeps: number[] = [];
    const n = { ...node("h", "http.request", { url: "https://x.test" }), settings: { retries: 3, retryDelayMs: 100, backoffFactor: 3 } };
    const result = await executeWorkflow(wf([node("t", "trigger.manual"), n], [edge("t", "h")]), {
      triggerPayload: {},
      executors: { "trigger.manual": async ({ input }) => ({ output: input }), "http.request": f.fn },
      sleep: async (ms) => void sleeps.push(ms),
    });
    expect(result.status).toBe("success");
    expect(f.calls()).toBe(3);
    expect(sleeps).toEqual([100, 300]);
    const step = result.steps.find((s) => s.nodeId === "h")!;
    expect(step.attempts).toBe(3);
    expect(step.error).toBeUndefined();
  });

  it("gives up after the last retry and says how many attempts it made", async () => {
    const f = flaky(10);
    const n = { ...node("h", "http.request", { url: "https://x.test" }), settings: { retries: 2 } };
    const result = await executeWorkflow(wf([node("t", "trigger.manual"), n], [edge("t", "h")]), {
      triggerPayload: {},
      executors: { "trigger.manual": async () => ({ output: null }), "http.request": f.fn },
      sleep: noSleep,
    });
    expect(result.status).toBe("failed");
    expect(f.calls()).toBe(3);
    expect(result.error).toBe('Step "h" failed after 3 attempts: boom 3');
  });

  it("does not retry errors marked as not retryable", async () => {
    const f = flaky(10, { retryable: false });
    const n = { ...node("h", "http.request", { url: "https://x.test" }), settings: { retries: 5 } };
    const result = await executeWorkflow(wf([node("t", "trigger.manual"), n], [edge("t", "h")]), {
      triggerPayload: {},
      executors: { "trigger.manual": async () => ({ output: null }), "http.request": f.fn },
      sleep: noSleep,
    });
    expect(result.status).toBe("failed");
    expect(f.calls()).toBe(1);
  });

  it("grows the delay exponentially and caps it at 5 minutes", () => {
    const s = { retryDelayMs: 1000, backoffFactor: 2 };
    expect([1, 2, 3, 4].map((r) => retryDelay(s, r))).toEqual([1000, 2000, 4000, 8000]);
    expect(retryDelay({ retryDelayMs: 60_000, backoffFactor: 10 }, 3)).toBe(300_000);
  });
});

describe("error branches", () => {
  const def = () =>
    wf(
      [
        node("t", "trigger.manual"),
        { ...node("pay", "data.code", { code: "throw new Error('card declined')" }, "Charge"), settings: { onError: "branch" } },
        node("ok", "data.transform", { fields: { sent: "yes" } }, "Receipt"),
        node("alert", "data.transform", { fields: { why: "{{ input.error }}" } }, "Alert"),
      ],
      [edge("t", "pay"), edge("pay", "ok"), edge("pay", "alert", "error")],
    );

  it("continues down the error output with the error as input", async () => {
    const result = await executeWorkflow(def(), { triggerPayload: {} });
    const byId = Object.fromEntries(result.steps.map((s) => [s.nodeId, s]));
    expect(result.status).toBe("success");
    expect(byId.pay?.status).toBe("failed");
    expect(byId.pay?.handle).toBe("error");
    expect(byId.ok?.status).toBe("skipped");
    expect(byId.alert?.output).toEqual({ why: "Code error: card declined" });
  });

  it("reuses a handled failure when resuming", async () => {
    const first = await executeWorkflow(def(), { triggerPayload: {} });
    const kept = first.steps.filter((s) => s.nodeId !== "alert");
    const second = await executeWorkflow(def(), { triggerPayload: {}, completedSteps: kept });
    expect(second.steps.find((s) => s.nodeId === "alert")?.output).toEqual({ why: "Code error: card declined" });
  });

  it("rejects an error edge when the node does not branch on error", () => {
    const d = def();
    d.nodes[1]!.settings = { onError: "stop" };
    expect(findWorkflowIssues(d)).toContain('"Charge" has an error output connected, but its On error setting is not "branch"');
  });

  it("validates settings", () => {
    const d = def();
    d.nodes[1]!.settings = { retries: 99 } as never;
    expect(findWorkflowIssues(d).join()).toMatch(/settings\.retries/);
    d.nodes[1]!.settings = undefined;
    d.nodes[0]!.settings = { retries: 1 };
    expect(findWorkflowIssues(d).join()).toMatch(/Trigger "t" cannot have retry/);
  });
});

describe("cancel and timeout", () => {
  const def = () =>
    wf(
      [
        node("t", "trigger.manual"),
        { ...node("slow", "data.transform", {}), settings: { retries: 3, retryDelayMs: 60_000 } },
        node("after", "data.transform", {}),
      ],
      [edge("t", "slow"), edge("slow", "after")],
    );

  it("cancels while a step waits to retry", async () => {
    const ctrl = new AbortController();
    const steps: StepRecord[] = [];
    const result = await executeWorkflow(def(), {
      triggerPayload: {},
      signal: ctrl.signal,
      executors: {
        "trigger.manual": async () => ({ output: null }),
        "data.transform": async () => {
          setTimeout(() => ctrl.abort(), 10);
          throw new Error("flaky");
        },
      },
      hooks: { onStepFinish: (s) => void steps.push(s) },
    });
    expect(result.status).toBe("cancelled");
    expect(result.steps.find((s) => s.nodeId === "slow")?.error).toBe("Run was cancelled");
    expect(result.steps.some((s) => s.nodeId === "after")).toBe(false);
  });

  it("reports a timeout as a failure, not a cancel", async () => {
    const result = await executeWorkflow(def(), {
      triggerPayload: {},
      signal: AbortSignal.timeout(20),
      executors: {
        "trigger.manual": async () => ({ output: null }),
        "data.transform": async () => {
          throw new Error("flaky");
        },
      },
    });
    expect(result.status).toBe("failed");
    expect(result.error).toBe("Run timed out");
  });
});

describe("replay helpers", () => {
  it("finds a node and everything below it", () => {
    const d = wf(
      [node("t", "trigger.manual"), node("a", "data.transform"), node("b", "data.transform"), node("c", "data.transform")],
      [edge("t", "a"), edge("a", "b"), edge("t", "c")],
    );
    expect([...descendantsOf(d, "a")].sort()).toEqual(["a", "b"]);
  });
});

describe("idempotency keys", () => {
  const seen: Array<{ method: string; key: string | undefined }> = [];
  let calls = 0;
  const server = createServer((req, res) => {
    seen.push({ method: req.method!, key: req.headers["idempotency-key"] as string | undefined });
    calls++;
    // First POST fails with a 503, the retry succeeds.
    res.statusCode = req.method === "POST" && calls === 1 ? 503 : req.url === "/missing" ? 404 : 200;
    res.end("{}");
  });
  let base = "";
  beforeAll(async () => {
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => new Promise<void>((r) => server.close(() => r())));

  it("sends the same key on every attempt of a write, and none on GET", async () => {
    const def = wf(
      [
        node("t", "trigger.manual"),
        { ...node("post", "http.request", { method: "POST", url: `${base}/orders`, body: { a: 1 } }), settings: { retries: 2 } },
        node("get", "http.request", { url: `${base}/orders` }),
      ],
      [edge("t", "post"), edge("post", "get")],
    );
    const result = await executeWorkflow(def, { triggerPayload: {}, runId: "run-1", sleep: noSleep });
    expect(result.status).toBe("success");
    expect(seen).toEqual([
      { method: "POST", key: "run-1:post" },
      { method: "POST", key: "run-1:post" },
      { method: "GET", key: undefined },
    ]);
  });

  it("does not retry a 404", async () => {
    const before = seen.length;
    const def = wf(
      [node("t", "trigger.manual"), { ...node("get", "http.request", { url: `${base}/missing` }), settings: { retries: 3 } }],
      [edge("t", "get")],
    );
    const result = await executeWorkflow(def, { triggerPayload: {}, sleep: noSleep });
    expect(result.status).toBe("failed");
    expect(seen.length - before).toBe(1);
  });
});
