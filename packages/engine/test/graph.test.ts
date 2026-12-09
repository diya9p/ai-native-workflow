import { describe, expect, it } from "vitest";
import { findWorkflowIssues, topologicalOrder } from "../src";
import { edge, node, wf } from "./helpers";

describe("workflow validation", () => {
  it("accepts a simple valid workflow", () => {
    const def = wf([node("t", "trigger.manual"), node("x", "data.transform", { fields: {} })], [edge("t", "x")]);
    expect(findWorkflowIssues(def)).toEqual([]);
  });

  it("needs exactly one trigger", () => {
    expect(findWorkflowIssues(wf([node("x", "data.transform")], []))).toContain("Add a trigger node");
    expect(findWorkflowIssues(wf([node("a", "trigger.manual"), node("b", "trigger.manual")], []))).toContain(
      "A workflow can have only one trigger",
    );
  });

  it("rejects cycles", () => {
    const def = wf(
      [node("t", "trigger.manual"), node("a", "data.transform"), node("b", "data.transform")],
      [edge("t", "a"), edge("a", "b"), edge("b", "a")],
    );
    expect(findWorkflowIssues(def).join()).toMatch(/loop/);
  });

  it("rejects unknown output handles and bad settings", () => {
    const def = wf(
      [node("t", "trigger.manual"), node("h", "http.request", { url: "" }), node("x", "data.transform")],
      [edge("t", "h", "true"), edge("h", "x")],
    );
    const issues = findWorkflowIssues(def).join("\n");
    expect(issues).toMatch(/unknown output "true"/);
    expect(issues).toMatch(/url is required/);
  });

  it("orders nodes topologically", () => {
    const def = wf(
      [node("c", "data.transform"), node("t", "trigger.manual"), node("b", "data.transform")],
      [edge("t", "b"), edge("b", "c")],
    );
    expect(topologicalOrder(def).map((n) => n.id)).toEqual(["t", "b", "c"]);
  });
});
