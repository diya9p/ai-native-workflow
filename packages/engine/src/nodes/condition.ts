import type { ConditionOperator } from "../catalog";
import type { NodeExecutor } from "./types";

function asNumber(v: unknown): number | undefined {
  if (typeof v === "number") return v;
  if (typeof v === "string" && v.trim() !== "" && !Number.isNaN(Number(v))) return Number(v);
  return undefined;
}

/** Loose equality that treats 200 and "200" as equal, since form fields are text. */
function looseEquals(a: unknown, b: unknown): boolean {
  const na = asNumber(a);
  const nb = asNumber(b);
  if (na !== undefined && nb !== undefined) return na === nb;
  if (typeof a === "object" || typeof b === "object") return JSON.stringify(a) === JSON.stringify(b);
  return String(a) === String(b);
}

export function evaluateCondition(left: unknown, operator: ConditionOperator, right: unknown): boolean {
  switch (operator) {
    case "equals":
      return looseEquals(left, right);
    case "notEquals":
      return !looseEquals(left, right);
    case "contains":
      if (Array.isArray(left)) return left.some((item) => looseEquals(item, right));
      return String(left ?? "").includes(String(right ?? ""));
    case "greaterThan": {
      const a = asNumber(left);
      const b = asNumber(right);
      return a !== undefined && b !== undefined && a > b;
    }
    case "lessThan": {
      const a = asNumber(left);
      const b = asNumber(right);
      return a !== undefined && b !== undefined && a < b;
    }
    case "exists":
      return left !== undefined && left !== null;
    case "isEmpty":
      return (
        left === undefined ||
        left === null ||
        left === "" ||
        (Array.isArray(left) && left.length === 0) ||
        (typeof left === "object" && Object.keys(left as object).length === 0)
      );
  }
}

/** Passes its input through unchanged, on the "true" or "false" output. */
export const condition: NodeExecutor = async ({ params, input }) => {
  const passed = evaluateCondition(params.left, params.operator as ConditionOperator, params.right);
  return { output: input, handle: passed ? "true" : "false" };
};
