import { describe, expect, it } from "vitest";
import { evalCaseSchema, outputText, runEvalCase, runEvalSuite } from "../src";
import type { WorkflowNode } from "../src";
import { fakeLlm } from "./fake-llm";

const llmNode = (outputFormat = "text"): WorkflowNode => ({
  id: "l",
  type: "ai.llm",
  name: "Classify",
  position: { x: 0, y: 0 },
  params: { model: "anthropic:claude-haiku-5-5", prompt: "Classify: {{ input.message }} for {{ trigger.customer }}", outputFormat, maxTokens: 200 },
});

describe("eval checks", () => {
  it("grades text checks against the reply and fills templates from the case", async () => {
    const { client, requests } = fakeLlm([{ text: "Category: Refund. Sorry about the damaged parcel." }]);
    const evalCase = evalCaseSchema.parse({
      name: "damaged parcel",
      input: { message: "parcel arrived broken" },
      trigger: { customer: "Asha" },
      checks: [
        { type: "contains", value: "refund" },
        { type: "notContains", value: "as an AI" },
        { type: "regex", pattern: "category:\\s*(refund|replace)" },
        { type: "maxCostUsd", value: 0.01 },
        { type: "maxLatencyMs", value: 5000 },
      ],
    });
    const result = await runEvalCase(llmNode(), evalCase, { services: { llm: client } });
    expect(requests[0]!.messages[0]).toEqual({ role: "user", text: "Classify: parcel arrived broken for Asha" });
    expect(result.checks.map((c) => c.pass)).toEqual([true, true, true, true, true]);
    expect(result.pass).toBe(true);
    expect(result.usage?.costUsd).toBeGreaterThan(0);
  });

  it("checks JSON fields and explains a mismatch", async () => {
    const { client } = fakeLlm([{ text: '{"category": "refund", "priority": 2, "items": [{"sku": "A1"}]}' }]);
    const result = await runEvalCase(
      llmNode("json"),
      evalCaseSchema.parse({
        name: "json",
        input: {},
        checks: [
          { type: "equals", path: "category", value: "refund" },
          { type: "equals", path: "items[0].sku", value: "A1" },
          { type: "equals", path: "priority", value: "1" },
        ],
      }),
      { services: { llm: client } },
    );
    expect(result.checks.map((c) => c.pass)).toEqual([true, true, false]);
    expect(result.checks[2]!.detail).toBe('Expected "1", got 2');
    expect(result.pass).toBe(false);
  });

  it("asks a judge model and keeps its cost apart", async () => {
    const { client, requests } = fakeLlm([
      { text: "We'll refund ₹2,499 today." },
      { text: '```json\n{"pass": false, "reason": "Promises a date."}\n```' },
    ]);
    const result = await runEvalCase(
      llmNode(),
      evalCaseSchema.parse({ name: "judge", input: {}, checks: [{ type: "judge", rubric: "No promises about dates.", model: "openai:gpt-6-luna" }] }),
      { services: { llm: client } },
    );
    expect(requests[1]!.model).toBe("openai:gpt-6-luna");
    expect(requests[1]!.messages[0]).toMatchObject({ text: expect.stringContaining("No promises about dates.") });
    expect(result.checks[0]).toMatchObject({ pass: false, detail: "Promises a date." });
    expect(result.judgeUsage?.model).toBe("openai:gpt-6-luna");
  });

  it("uses the step's own model for a judge that names none", async () => {
    const { client, requests } = fakeLlm([{ text: "refund" }, { text: '{"pass": true, "reason": "ok"}' }]);
    await runEvalCase(llmNode(), evalCaseSchema.parse({ name: "j", checks: [{ type: "judge", rubric: "Mentions a refund" }] }), {
      services: { llm: client },
    });
    expect(requests[1]!.model).toBe("anthropic:claude-haiku-5-5");
  });

  it("turns a failing step into a failed case", async () => {
    const { client } = fakeLlm([{ text: "not json at all" }]);
    const result = await runEvalCase(llmNode("json"), evalCaseSchema.parse({ name: "x", checks: [{ type: "contains", value: "a" }] }), {
      services: { llm: client },
    });
    expect(result.pass).toBe(false);
    expect(result.error).toMatch(/valid JSON/);
  });

  it("rejects a case without checks", () => {
    expect(evalCaseSchema.safeParse({ name: "x", checks: [] }).success).toBe(false);
  });

  it("reads text from an agent answer", () => {
    expect(outputText({ answer: "done", rounds: 2 })).toBe("done");
    expect(outputText({ a: 1 })).toBe('{"a":1}');
  });
});

describe("runEvalSuite", () => {
  it("runs every case and reports the pass rate and cost", async () => {
    const { client } = fakeLlm([{ text: "refund" }, { text: "replace" }, { text: "refund" }]);
    const cases = ["a", "b", "c"].map((name) => evalCaseSchema.parse({ name, checks: [{ type: "contains", value: "refund" }] }));
    const suite = await runEvalSuite(llmNode(), cases, { services: { llm: client }, concurrency: 1 });
    expect(suite.passed).toBe(2);
    expect(suite.total).toBe(3);
    expect(suite.passRate).toBeCloseTo(2 / 3);
    expect(suite.results.map((r) => r.name)).toEqual(["a", "b", "c"]);
    expect(suite.costUsd).toBeGreaterThan(0);
    expect(suite.judgeCostUsd).toBe(0);
  });
});
