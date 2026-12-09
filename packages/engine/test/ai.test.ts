import { afterEach, describe, expect, it, vi } from "vitest";
import { addUsage, autoLayout, estimateCostUsd, executeWorkflow, generateWorkflow, parseModelRef } from "../src";
import type { StepRecord } from "../src";
import { fakeLlm } from "./fake-llm";
import { edge, node, wf } from "./helpers";

afterEach(() => vi.restoreAllMocks());

describe("models and cost", () => {
  it("parses model refs and estimates cost", () => {
    expect(parseModelRef("openai:gpt-6.2-sol")).toEqual({ provider: "openai", id: "gpt-6.2-sol" });
    expect(() => parseModelRef("gpt-4")).toThrow();
    // 1M in at $4 + 1M out at $20
    expect(estimateCostUsd("anthropic:claude-opus-5-5", 1_000_000, 1_000_000)).toBe(24);
    expect(estimateCostUsd("anthropic:unknown", 10, 10)).toBeNull();
    const u = { model: "m", inputTokens: 1, outputTokens: 2, costUsd: 0.5, calls: 1 };
    expect(addUsage(u, u)).toMatchObject({ inputTokens: 2, outputTokens: 4, costUsd: 1, calls: 2 });
  });
});

describe("LLM node", () => {
  it("fills templates into the prompt and records usage", async () => {
    const { client, requests } = fakeLlm([{ text: "Positive" }]);
    const def = wf(
      [node("t", "trigger.manual"), node("ai", "ai.llm", { model: "anthropic:claude-haiku-5-5", prompt: "Sentiment of: {{ input.text }}" })],
      [edge("t", "ai")],
    );
    const result = await executeWorkflow(def, { triggerPayload: { text: "love it" }, services: { llm: client } });
    expect(requests[0]!.messages[0]).toEqual({ role: "user", text: "Sentiment of: love it" });
    expect(result.output).toEqual({ text: "Positive" });
    const step = result.steps.find((s) => s.nodeId === "ai")!;
    expect(step.usage).toMatchObject({ inputTokens: 100, outputTokens: 50, calls: 1 });
    expect(step.usage?.costUsd).toBeCloseTo((100 * 0.1 + 50 * 0.5) / 1e6, 9);
  });

  it("parses JSON replies, even inside code fences", async () => {
    const { client } = fakeLlm([{ text: 'Sure!\n```json\n{"category": "refund", "urgent": true}\n```' }]);
    const def = wf([node("t", "trigger.manual"), node("ai", "ai.llm", { prompt: "x", outputFormat: "json" })], [edge("t", "ai")]);
    const result = await executeWorkflow(def, { triggerPayload: {}, services: { llm: client } });
    expect(result.output).toEqual({ category: "refund", urgent: true });
  });

  it("fails the step clearly when JSON is expected but not returned", async () => {
    const { client } = fakeLlm([{ text: "I cannot do that" }]);
    const def = wf([node("t", "trigger.manual"), node("ai", "ai.llm", { prompt: "x", outputFormat: "json" })], [edge("t", "ai")]);
    const result = await executeWorkflow(def, { triggerPayload: {}, services: { llm: client } });
    expect(result.status).toBe("failed");
    expect(result.error).toMatch(/valid JSON/);
  });

  it("explains a missing API key", async () => {
    const def = wf([node("t", "trigger.manual"), node("ai", "ai.llm", { prompt: "x" })], [edge("t", "ai")]);
    const result = await executeWorkflow(def, { triggerPayload: {} });
    expect(result.error).toMatch(/ANTHROPIC_API_KEY or OPENAI_API_KEY/);
  });
});

describe("agent node", () => {
  it("calls tools, feeds results back and returns the answer", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(JSON.stringify({ status: "shipped" }), { status: 200 }));
    const { client, requests } = fakeLlm([
      { text: "Let me check.", toolCalls: [{ id: "c1", name: "track", args: { orderId: "A 12" } }], providerContent: ["raw"] },
      { text: "Your order A 12 has shipped." },
    ]);
    const def = wf(
      [
        node("t", "trigger.manual"),
        node("ag", "ai.agent", {
          task: "Where is order {{ input.order }}?",
          tools: [
            {
              name: "track",
              description: "Order status",
              method: "GET",
              url: "https://shop.test/orders/{{ args.orderId }}?src={{ trigger.src }}",
              parameters: { type: "object", properties: { orderId: { type: "string" } } },
            },
          ],
        }),
      ],
      [edge("t", "ag")],
    );
    const result = await executeWorkflow(def, { triggerPayload: { order: "A 12", src: "wa" }, services: { llm: client } });

    expect(result.status).toBe("success");
    expect(fetchMock.mock.calls[0]![0]).toBe("https://shop.test/orders/A%2012?src=wa");
    expect(result.output).toMatchObject({ answer: "Your order A 12 has shipped.", rounds: 2, toolCalls: [{ tool: "track", status: 200, ok: true }] });
    // Second request carries the assistant turn (raw content echoed back) and the tool result.
    const second = requests[1]!.messages;
    expect(second[1]).toMatchObject({ role: "assistant", providerContent: ["raw"] });
    expect(second[2]).toMatchObject({ role: "tool", results: [{ callId: "c1", isError: false }] });
    // Usage is summed over both calls.
    expect(result.steps.find((s) => s.nodeId === "ag")?.usage).toMatchObject({ calls: 2, inputTokens: 200 });
  });

  it("stops after the round limit", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response("{}", { status: 200 }));
    const call = { text: "", toolCalls: [{ id: "c", name: "t1", args: {} }] };
    const { client } = fakeLlm([call, call, { text: "best guess" }]);
    const def = wf(
      [
        node("t", "trigger.manual"),
        node("ag", "ai.agent", { task: "x", maxIterations: 2, tools: [{ name: "t1", description: "d", url: "https://x.test" }] }),
      ],
      [edge("t", "ag")],
    );
    const result = await executeWorkflow(def, { triggerPayload: {}, services: { llm: client } });
    expect(result.output).toMatchObject({ answer: "best guess", rounds: 3 });
  });
});

describe("human approval", () => {
  const def = () =>
    wf(
      [
        node("t", "trigger.manual"),
        node("ok", "human.approval", { title: "Refund ₹{{ input.amount }}?" }),
        node("pay", "data.transform", { fields: { paid: "{{ trigger.amount }}" } }),
        node("no", "data.transform", { fields: { paid: 0 } }),
      ],
      [edge("t", "ok"), edge("ok", "pay", "approved"), edge("ok", "no", "rejected")],
    );

  it("pauses the run at the approval step", async () => {
    const result = await executeWorkflow(def(), { triggerPayload: { amount: 7500 } });
    expect(result.status).toBe("waiting");
    const step = result.steps.find((s) => s.nodeId === "ok")!;
    expect(step.status).toBe("waiting");
    expect(step.output).toMatchObject({ title: "Refund ₹7500?" });
    expect(result.steps.find((s) => s.nodeId === "pay")).toBeUndefined();
  });

  it("resumes down the chosen branch once decided", async () => {
    const first = await executeWorkflow(def(), { triggerPayload: { amount: 7500 } });
    // What the API does on "Approve": mark the step decided.
    const decided: StepRecord[] = first.steps.map((s) =>
      s.nodeId === "ok" ? { ...s, status: "success", handle: "approved", output: { approved: true } } : s,
    );
    const resumed = await executeWorkflow(def(), { triggerPayload: { amount: 7500 }, completedSteps: decided });
    expect(resumed.status).toBe("success");
    expect(resumed.output).toEqual({ paid: 7500 });
    expect(resumed.steps.find((s) => s.nodeId === "no")?.status).toBe("skipped");
  });
});

describe("text to workflow", () => {
  const good = {
    name: "Big payments",
    nodes: [
      { id: "w", type: "trigger.webhook", name: "Payment webhook", params: { method: "POST", responseMode: "async" } },
      { id: "c", type: "logic.condition", name: "Over 5000?", params: { left: "{{ input.body.amount }}", operator: "greaterThan", right: "5000" } },
      { id: "a", type: "human.approval", name: "Manager OK", params: { title: "Approve?" } },
    ],
    edges: [
      { source: "w", target: "c" },
      { source: "c", target: "a", sourceHandle: "true" },
    ],
  };

  it("builds a valid, laid-out graph", async () => {
    const { client, requests } = fakeLlm([{ text: JSON.stringify(good) }]);
    const out = await generateWorkflow(client, "When a payment over 5000 arrives, ask a manager");
    expect(out.issues).toEqual([]);
    expect(out.attempts).toBe(1);
    expect(out.name).toBe("Big payments");
    expect(out.definition.nodes.map((n) => n.position.x)).toEqual([80, 380, 680]);
    expect(requests[0]!.system).toMatch(/human\.approval/);
  });

  it("sends validation problems back and uses the repaired graph", async () => {
    const broken = { ...good, edges: [{ source: "w", target: "c" }, { source: "c", target: "a", sourceHandle: "yes" }] };
    const { client, requests } = fakeLlm([{ text: JSON.stringify(broken) }, { text: JSON.stringify(good) }]);
    const out = await generateWorkflow(client, "same");
    expect(out.attempts).toBe(2);
    expect(out.issues).toEqual([]);
    expect(requests[1]!.messages.at(-1)).toMatchObject({ role: "user", text: expect.stringContaining('unknown output "yes"') });
    expect(out.usage?.calls).toBe(2);
  });

  it("gives back the best attempt with its issues if it never becomes valid", async () => {
    const bad = JSON.stringify({ nodes: [{ id: "x", type: "data.transform", name: "Only" }], edges: [] });
    const { client } = fakeLlm([{ text: bad }, { text: "not json" }, { text: bad }]);
    const out = await generateWorkflow(client, "?");
    expect(out.issues).toContain("Add a trigger node");
  });

  it("lays out columns by depth", () => {
    const laid = autoLayout(wf([node("a", "trigger.manual"), node("b", "x"), node("c", "x")], [edge("a", "b"), edge("a", "c")]));
    expect(laid.nodes.map((n) => [n.position.x, n.position.y])).toEqual([[80, 80], [380, 80], [380, 220]]);
  });
});
