import { afterEach, describe, expect, it, vi } from "vitest";
import { executeWorkflow } from "../src";
import type { StepRecord } from "../src";
import { edge, node, wf } from "./helpers";

afterEach(() => vi.restoreAllMocks());

describe("executeWorkflow", () => {
  it("passes data down the graph and resolves templates", async () => {
    const def = wf(
      [
        node("t", "trigger.manual"),
        node("x", "data.transform", { fields: { greeting: "Hello {{ input.name }}", n: "{{ trigger.count }}" } }, "Shape"),
        node("c", "data.code", { code: "return { shout: input.greeting.toUpperCase(), from: nodes.Shape.n };" }),
      ],
      [edge("t", "x"), edge("x", "c")],
    );
    const result = await executeWorkflow(def, { triggerPayload: { name: "Dia", count: 3 } });
    expect(result.status).toBe("success");
    expect(result.output).toEqual({ shout: "HELLO DIA", from: 3 });
    expect(result.steps.map((s) => s.status)).toEqual(["success", "success", "success"]);
  });

  it("follows only the taken branch of a condition and skips the rest", async () => {
    const def = wf(
      [
        node("t", "trigger.webhook"),
        node("if", "logic.condition", { left: "{{ input.amount }}", operator: "greaterThan", right: "1000" }),
        node("big", "data.transform", { fields: { tier: "big" } }),
        node("small", "data.transform", { fields: { tier: "small" } }),
        node("after", "data.transform", { fields: { tier: "{{ input.tier }}" } }),
      ],
      [edge("t", "if"), edge("if", "big", "true"), edge("if", "small", "false"), edge("small", "after")],
    );
    const result = await executeWorkflow(def, { triggerPayload: { amount: 5000 } });
    const byId = Object.fromEntries(result.steps.map((s) => [s.nodeId, s]));
    expect(byId.if?.handle).toBe("true");
    expect(byId.big?.status).toBe("success");
    expect(byId.small?.status).toBe("skipped");
    expect(byId.after?.status).toBe("skipped");
    expect(result.output).toEqual({ tier: "big" });
  });

  it("gives a join node a map of its parents' outputs", async () => {
    const def = wf(
      [
        node("t", "trigger.manual"),
        node("a", "data.transform", { fields: { v: 1 } }, "A"),
        node("b", "data.transform", { fields: { v: 2 } }, "B"),
        node("j", "data.code", { code: "return input.A.v + input.B.v;" }),
      ],
      [edge("t", "a"), edge("t", "b"), edge("a", "j"), edge("b", "j")],
    );
    const result = await executeWorkflow(def, { triggerPayload: {} });
    expect(result.output).toBe(3);
  });

  it("stops at the first failed step and reports it", async () => {
    const def = wf(
      [
        node("t", "trigger.manual"),
        node("bad", "data.code", { code: "throw new Error('boom')" }, "Bad code"),
        node("never", "data.transform"),
      ],
      [edge("t", "bad"), edge("bad", "never")],
    );
    const result = await executeWorkflow(def, { triggerPayload: {} });
    expect(result.status).toBe("failed");
    expect(result.error).toMatch(/Bad code.*boom/);
    expect(result.steps.find((s) => s.nodeId === "never")).toBeUndefined();
  });

  it("times out runaway code", async () => {
    const def = wf([node("t", "trigger.manual"), node("loop", "data.code", { code: "while (true) {}" })], [edge("t", "loop")]);
    const result = await executeWorkflow(def, { triggerPayload: {} });
    expect(result.status).toBe("failed");
    expect(result.error).toMatch(/longer than/);
  });

  it("calls the HTTP API and parses JSON", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ id: 7 }), { status: 200, headers: { "content-type": "application/json" } }),
    );
    const def = wf(
      [
        node("t", "trigger.manual"),
        node("h", "http.request", { method: "POST", url: "https://api.test/items/{{ input.id }}", body: { q: "{{ input.q }}" } }),
      ],
      [edge("t", "h")],
    );
    const result = await executeWorkflow(def, { triggerPayload: { id: 42, q: "x" } });
    expect(result.status).toBe("success");
    expect(result.output).toMatchObject({ status: 200, body: { id: 7 } });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("https://api.test/items/42");
    expect(init?.body).toBe(JSON.stringify({ q: "x" }));
  });

  it("fails on HTTP errors unless told not to", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response("nope", { status: 500 }));
    const make = (failOnHttpError: string) =>
      wf([node("t", "trigger.manual"), node("h", "http.request", { url: "https://api.test", failOnHttpError })], [edge("t", "h")]);
    expect((await executeWorkflow(make("true"), { triggerPayload: {} })).status).toBe("failed");
    expect((await executeWorkflow(make("false"), { triggerPayload: {} })).status).toBe("success");
  });

  it("reuses completed steps instead of running them again (resume seam)", async () => {
    const spy = vi.fn(async () => ({ output: "fresh" as const }));
    const def = wf([node("t", "trigger.manual"), node("a", "data.transform"), node("b", "data.transform")], [edge("t", "a"), edge("a", "b")]);
    const done: StepRecord[] = [
      { nodeId: "t", status: "success", output: { x: 1 }, startedAt: "", handle: "main" },
      { nodeId: "a", status: "success", output: "cached", startedAt: "", handle: "main" },
    ];
    const result = await executeWorkflow(def, {
      triggerPayload: {},
      completedSteps: done,
      executors: { "trigger.manual": spy, "data.transform": spy },
    });
    expect(spy).toHaveBeenCalledTimes(1); // only "b" ran
    expect(result.steps.find((s) => s.nodeId === "b")?.input).toBe("cached");
  });

  it("reports progress through hooks", async () => {
    const events: string[] = [];
    const def = wf([node("t", "trigger.manual"), node("a", "data.transform")], [edge("t", "a")]);
    await executeWorkflow(def, {
      triggerPayload: {},
      hooks: {
        onStepStart: (s) => void events.push(`start:${s.nodeId}`),
        onStepFinish: (s) => void events.push(`${s.status}:${s.nodeId}`),
      },
    });
    expect(events).toEqual(["start:t", "success:t", "start:a", "success:a"]);
  });
});
