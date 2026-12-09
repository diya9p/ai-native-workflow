/**
 * Eval cases for AI steps: the data model. Browser-safe (zod only), so the
 * editor imports it too (via "@anw/engine/evals-schema") to build its forms.
 *
 * An eval case says: "given this input, this AI step's output should pass
 * these checks". Cases belong to one node of one workflow. Running them all
 * gives a pass rate, so you can change a prompt or switch models and see at
 * once whether the step got better or worse, and what it costs.
 */
import { z } from "zod";

const json: z.ZodType<unknown> = z.unknown();

export const evalCheckSchema = z.discriminatedUnion("type", [
  /** The reply text contains this text. */
  z.object({ type: z.literal("contains"), value: z.string().min(1), caseSensitive: z.boolean().default(false) }),
  /** The reply text does not contain this text (e.g. "as an AI"). */
  z.object({ type: z.literal("notContains"), value: z.string().min(1), caseSensitive: z.boolean().default(false) }),
  /** The reply text matches a regular expression. */
  z.object({ type: z.literal("regex"), pattern: z.string().min(1), flags: z.string().regex(/^[gimsuy]*$/).default("i") }),
  /** A field of the output (path like "category" or "items[0].sku") equals a value. */
  z.object({ type: z.literal("equals"), path: z.string().default(""), value: json }),
  /** The step cost no more than this (USD, estimated). */
  z.object({ type: z.literal("maxCostUsd"), value: z.number().nonnegative() }),
  /** The step took no longer than this. */
  z.object({ type: z.literal("maxLatencyMs"), value: z.number().int().positive() }),
  /** Another model grades the output against a rubric written in plain English. Defaults to the step's own model. */
  z.object({ type: z.literal("judge"), rubric: z.string().min(1), model: z.string().optional() }),
]);

export type EvalCheck = z.infer<typeof evalCheckSchema>;
export type EvalCheckType = EvalCheck["type"];

export const evalCaseSchema = z.object({
  name: z.string().trim().min(1).max(200),
  /** What arrives as {{ input }}. */
  input: json.default(null),
  /** What {{ trigger }} and {{ nodes["..."] }} resolve to, when the prompt uses them. */
  trigger: json.optional(),
  nodes: z.record(z.string(), json).optional(),
  checks: z.array(evalCheckSchema).min(1, "add at least one check").max(20),
});

export type EvalCaseInput = z.infer<typeof evalCaseSchema>;

/** Node types that evals are for. */
export const EVAL_NODE_TYPES = ["ai.llm", "ai.agent"];

export const CHECK_LABELS: Record<EvalCheckType, string> = {
  contains: "Contains text",
  notContains: "Does not contain",
  regex: "Matches regex",
  equals: "Field equals",
  maxCostUsd: "Cost at most ($)",
  maxLatencyMs: "Time at most (ms)",
  judge: "AI judge (rubric)",
};
