import { executeNode } from "../executor";
import { addUsage, DEFAULT_MODEL } from "../llm/models";
import type { LlmUsage } from "../llm/models";
import { extractJson } from "../nodes/llm";
import type { NodeServices } from "../nodes/types";
import { noSecrets } from "../secrets";

/** Evals need an LLM; secrets are optional (AI steps do not use them). */
export type EvalServices = Pick<NodeServices, "llm"> & Partial<NodeServices>;
import { lookup } from "../template";
import type { Json, WorkflowNode } from "../types";
import type { EvalCaseInput, EvalCheck } from "./schema";

export interface CheckResult {
  check: EvalCheck;
  pass: boolean;
  /** Why it passed or failed, in words (shown in the UI). */
  detail: string;
}

export interface EvalCaseResult {
  name: string;
  pass: boolean;
  output: Json | null;
  error?: string;
  checks: CheckResult[];
  durationMs: number;
  /** Tokens and cost of the step itself. */
  usage?: LlmUsage;
  /** Tokens and cost of AI-judge checks (kept apart: it is the price of testing, not of the step). */
  judgeUsage?: LlmUsage;
}

export interface EvalSuiteResult {
  passed: number;
  total: number;
  passRate: number;
  /** Step cost across all cases, plus judge cost. */
  costUsd: number;
  judgeCostUsd: number;
  results: EvalCaseResult[];
}

const MAX_TEXT = 20_000;

/** The text that text checks look at: an LLM's `text`, an agent's `answer`, else the output as JSON. */
export function outputText(output: unknown): string {
  let text: string;
  const obj = output && typeof output === "object" ? (output as Record<string, unknown>) : undefined;
  if (typeof output === "string") text = output;
  else if (typeof obj?.text === "string") text = obj.text;
  else if (typeof obj?.answer === "string") text = obj.answer;
  else text = JSON.stringify(output ?? null);
  return text.slice(0, MAX_TEXT);
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  // Loose on numbers written as strings: "42" equals 42, because model JSON is often like that.
  if ((typeof a === "number" && typeof b === "string") || (typeof a === "string" && typeof b === "number")) {
    return String(a) === String(b);
  }
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  return (
    ka.length === kb.length &&
    ka.every((k) => deepEqual((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]))
  );
}

const show = (v: unknown) => {
  const s = JSON.stringify(v);
  return s === undefined ? "nothing" : s.length > 80 ? `${s.slice(0, 77)}...` : s;
};

/** Grades one check. Only "judge" calls a model. */
export async function runCheck(
  check: EvalCheck,
  ctx: {
    output: unknown;
    usage?: LlmUsage;
    durationMs: number;
    services: NodeServices;
    input: unknown;
    /** Used when a judge check names no model: the step's own model, so it works with the same API key. */
    judgeModel?: string;
  },
): Promise<CheckResult & { judgeUsage?: LlmUsage }> {
  const text = outputText(ctx.output);
  switch (check.type) {
    case "contains":
    case "notContains": {
      const hay = check.caseSensitive ? text : text.toLowerCase();
      const needle = check.caseSensitive ? check.value : check.value.toLowerCase();
      const found = hay.includes(needle);
      const pass = check.type === "contains" ? found : !found;
      return { check, pass, detail: `${found ? "Found" : "Did not find"} "${check.value}"` };
    }
    case "regex": {
      let re: RegExp;
      try {
        re = new RegExp(check.pattern, check.flags.replace("g", ""));
      } catch (err) {
        return { check, pass: false, detail: `Invalid regex: ${(err as Error).message}` };
      }
      const m = re.exec(text);
      return { check, pass: m !== null, detail: m ? `Matched "${m[0].slice(0, 60)}"` : "No match" };
    }
    case "equals": {
      const path = check.path.trim();
      const actual = path === "" ? ctx.output : lookup({ output: ctx.output }, path.startsWith("[") ? `output${path}` : `output.${path}`);
      const pass = deepEqual(actual, check.value);
      return { check, pass, detail: pass ? `Is ${show(check.value)}` : `Expected ${show(check.value)}, got ${show(actual)}` };
    }
    case "maxCostUsd": {
      const cost = ctx.usage?.costUsd;
      if (cost == null) return { check, pass: false, detail: "No cost recorded for this step" };
      return { check, pass: cost <= check.value, detail: `Cost $${cost.toFixed(6)}` };
    }
    case "maxLatencyMs":
      return { check, pass: ctx.durationMs <= check.value, detail: `Took ${ctx.durationMs} ms` };
    case "judge":
      return judge(check, text, ctx.input, ctx.services, ctx.judgeModel);
  }
}

/**
 * LLM-as-judge: a second model reads the input, the output and a rubric,
 * and answers pass or fail with a reason. Useful for things string checks
 * can't express ("polite, mentions the refund amount, no promises about dates").
 */
async function judge(
  check: Extract<EvalCheck, { type: "judge" }>,
  output: string,
  input: unknown,
  services: NodeServices,
  fallbackModel?: string,
): Promise<CheckResult & { judgeUsage?: LlmUsage }> {
  try {
    const res = await services.llm.chat({
      model: check.model ?? fallbackModel ?? DEFAULT_MODEL,
      system:
        "You grade the output of one step in an automated workflow against a rubric. Be strict: pass only if every point of the rubric holds. " +
        'Reply with one JSON object and nothing else: {"pass": true or false, "reason": "one sentence"}.',
      messages: [
        {
          role: "user",
          text: `Rubric:\n${check.rubric}\n\nStep input:\n${JSON.stringify(input ?? null, null, 2).slice(0, 8000)}\n\nStep output:\n${output}`,
        },
      ],
      maxTokens: 1000,
    });
    const verdict = extractJson(res.text) as { pass?: unknown; reason?: unknown };
    return {
      check,
      pass: verdict.pass === true,
      detail: typeof verdict.reason === "string" ? verdict.reason : "No reason given",
      judgeUsage: res.usage,
    };
  } catch (err) {
    return { check, pass: false, detail: `Judge failed: ${(err as Error).message}` };
  }
}

/** Runs one AI step against one case and grades every check. The step's error becomes a failed case, not a crash. */
export async function runEvalCase(
  node: WorkflowNode,
  evalCase: EvalCaseInput,
  ctx: { services: EvalServices; signal?: AbortSignal },
): Promise<EvalCaseResult> {
  const services: NodeServices = { secrets: noSecrets, ...ctx.services };
  const signal = ctx.signal ?? new AbortController().signal;
  const input = (evalCase.input ?? null) as Json;
  const t0 = performance.now();
  let output: Json | null = null;
  let usage: LlmUsage | undefined;
  let error: string | undefined;
  try {
    const result = await executeNode(node, {
      input,
      scope: { input, trigger: (evalCase.trigger ?? null) as Json, nodes: (evalCase.nodes ?? {}) as Record<string, Json> },
      signal,
      services,
      idempotencyKey: `eval:${node.id}:${evalCase.name}`,
    });
    output = result.output;
    usage = result.usage;
  } catch (err) {
    error = err instanceof Error ? err.message : String(err);
  }
  const durationMs = Math.round(performance.now() - t0);

  if (error !== undefined) {
    return {
      name: evalCase.name,
      pass: false,
      output: null,
      error,
      durationMs,
      usage,
      checks: evalCase.checks.map((check) => ({ check, pass: false, detail: "The step failed" })),
    };
  }

  const judgeModel = typeof node.params.model === "string" ? node.params.model : undefined;
  const checks: CheckResult[] = [];
  let judgeUsage: LlmUsage | undefined;
  for (const check of evalCase.checks) {
    const { judgeUsage: ju, ...result } = await runCheck(check, { output, usage, durationMs, services, input, judgeModel });
    if (ju) judgeUsage = addUsage(judgeUsage, ju);
    checks.push(result);
  }
  return { name: evalCase.name, pass: checks.every((c) => c.pass), output, checks, durationMs, usage, judgeUsage };
}

/**
 * Runs every case for one step. Cases run a few at a time: fast enough for a
 * suite of dozens, gentle enough on provider rate limits.
 */
export async function runEvalSuite(
  node: WorkflowNode,
  cases: EvalCaseInput[],
  ctx: { services: EvalServices; signal?: AbortSignal; concurrency?: number },
): Promise<EvalSuiteResult> {
  const results: EvalCaseResult[] = new Array(cases.length);
  let next = 0;
  const worker = async () => {
    while (next < cases.length) {
      const i = next++;
      results[i] = await runEvalCase(node, cases[i]!, ctx);
    }
  };
  await Promise.all(Array.from({ length: Math.min(ctx.concurrency ?? 3, cases.length) }, worker));
  const passed = results.filter((r) => r.pass).length;
  const sum = (f: (r: EvalCaseResult) => number | null | undefined) => results.reduce((s, r) => s + (f(r) ?? 0), 0);
  const judgeCostUsd = sum((r) => r.judgeUsage?.costUsd);
  return {
    passed,
    total: results.length,
    passRate: results.length ? passed / results.length : 0,
    costUsd: sum((r) => r.usage?.costUsd) + judgeCostUsd,
    judgeCostUsd,
    results,
  };
}
