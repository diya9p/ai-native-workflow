import { describe, expect, it } from "vitest";
import { lookup, parsePath, resolveTemplates } from "../src";

describe("templates", () => {
  const scope = {
    input: { user: { name: "Asha", tags: ["a", "b"] }, status: 200 },
    nodes: { "Fetch user": { body: { email: "asha@example.com" } } },
  };

  it("parses dotted, indexed and quoted paths", () => {
    expect(parsePath('nodes["Fetch user"].body.items[0]')).toEqual(["nodes", "Fetch user", "body", "items", "0"]);
  });

  it("keeps the value type when the whole string is one template", () => {
    expect(resolveTemplates("{{ input.user.tags }}", scope)).toEqual(["a", "b"]);
    expect(resolveTemplates("{{input.status}}", scope)).toBe(200);
  });

  it("interpolates inside longer strings", () => {
    expect(resolveTemplates("Hi {{ input.user.name }} <{{ nodes['Fetch user'].body.email }}>", scope)).toBe(
      "Hi Asha <asha@example.com>",
    );
  });

  it("resolves nested objects and arrays", () => {
    expect(resolveTemplates({ a: ["{{ input.status }}"], b: { c: "x{{ input.user.tags[1] }}" } }, scope)).toEqual({
      a: [200],
      b: { c: "xb" },
    });
  });

  it("returns undefined / empty for missing paths and never walks prototypes", () => {
    expect(lookup(scope, "input.nope.deeper")).toBeUndefined();
    expect(lookup(scope, "input.constructor")).toBeUndefined();
    expect(resolveTemplates("x{{ input.nope }}y", scope)).toBe("xy");
  });
});
