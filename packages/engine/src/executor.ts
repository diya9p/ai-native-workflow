import { getNodeSpec } from "./catalog";
import { NodeExecutionError } from "./errors";
import { assertValidWorkflow, topologicalOrder } from "./graph";
import { EXECUTORS } from "./nodes/index";
import type { NodeExecutor, NodeServices } from "./nodes/index";
import { noLlm } from "./llm/client";
import { resolveTemplates } from "./template";
import type { Json, RunResult, StepRecord, WorkflowDefinition, WorkflowEdge } from "./types";

/**
 * Hooks let the caller persist progress without the engine knowing about
 * Postgres or queues. The worker writes each step to the database here.
 */
export interface RunHooks {
  onStepStart?: (step: StepRecord) => void | Promise<void>;
  onStepFinish?: (step: StepRecord) => void | Promise<void>;
}

export interface ExecuteOptions {
  /** Data that started the run: webhook request, schedule tick or test payload. */
  triggerPayload: Json;
  hooks?: RunHooks;
  /**
   * Steps that already finished in an earlier attempt of the same run. They
   * are reused instead of executed again. Phase 1 always passes [], but this
   * is the seam that phase 3 (resume after crash, replay from a step) plugs into.
   */
  completedSteps?: StepRecord[];
  signal?: AbortSignal;
  /** LLM client etc. Defaults to "nothing configured". */
  services?: Partial<NodeServices>;
  /** Override node implementations, used by tests. */
  executors?: Record<string, NodeExecutor>;
}

const now = () => new Date().toISOString();

function handleOf(edge: WorkflowEdge): string {
  return edge.sourceHandle ?? "main";
}

/**
 * Runs a workflow graph once, node by node, in topological order.
 *
 * Each node runs at most once per run, so (runId, nodeId) uniquely names a
 * step. A node runs when at least one incoming edge is "live" (its source
 * succeeded and left through the matching output handle). If none are live,
 * for example because it sits on the untaken side of a condition, it is
 * recorded as skipped and everything below it is skipped too.
 *
 * The run stops at the first failed step. Retries and error branches arrive
 * in phase 3.
 */
export async function executeWorkflow(def: WorkflowDefinition, options: ExecuteOptions): Promise<RunResult> {
  assertValidWorkflow(def);
  const executors = options.executors ?? EXECUTORS;
  const signal = options.signal ?? new AbortController().signal;
  const hooks = options.hooks ?? {};
  const services: NodeServices = { llm: options.services?.llm ?? noLlm };
  const previous = new Map((options.completedSteps ?? []).map((s) => [s.nodeId, s]));

  const order = topologicalOrder(def);
  const nameOf = new Map(def.nodes.map((n) => [n.id, n.name]));
  const steps = new Map<string, StepRecord>();
  const outputsByName: Record<string, Json> = {};
  let triggerOutput: Json = null;
  let lastOutput: Json = null;

  for (const node of order) {
    const spec = getNodeSpec(node.type)!;
    const done = previous.get(node.id);
    if (done && (done.status === "success" || done.status === "skipped")) {
      steps.set(node.id, done);
      if (done.status === "success") {
        outputsByName[node.name] = done.output ?? null;
        lastOutput = done.output ?? null;
        if (spec.kind === "trigger") triggerOutput = done.output ?? null;
      }
      continue;
    }

    if (signal.aborted) {
      return finish("failed", "Run was cancelled");
    }

    // Work out this node's input from its live incoming edges.
    let input: Json;
    if (spec.kind === "trigger") {
      input = options.triggerPayload;
    } else {
      const live = def.edges.filter((e) => {
        if (e.target !== node.id) return false;
        const src = steps.get(e.source);
        return src?.status === "success" && (src.handle ?? "main") === handleOf(e);
      });
      if (live.length === 0) {
        const skipped: StepRecord = { nodeId: node.id, status: "skipped", startedAt: now(), finishedAt: now(), durationMs: 0 };
        steps.set(node.id, skipped);
        await hooks.onStepFinish?.(skipped);
        continue;
      }
      if (live.length === 1) {
        input = steps.get(live[0]!.source)?.output ?? null;
      } else {
        // Several branches join here: give the node a map of parent name -> output.
        input = Object.fromEntries(live.map((e) => [nameOf.get(e.source)!, steps.get(e.source)?.output ?? null]));
      }
    }

    const startedAt = now();
    const t0 = performance.now();
    const running: StepRecord = { nodeId: node.id, status: "running", input, startedAt };
    steps.set(node.id, running);
    await hooks.onStepStart?.(running);

    try {
      const scope = { input, trigger: spec.kind === "trigger" ? input : triggerOutput, nodes: outputsByName };
      // Fill in {{ templates }}, except settings the node resolves itself later.
      const deferred = new Set(spec.deferTemplates ?? []);
      const resolved = Object.fromEntries(
        Object.entries(node.params).map(([k, v]) => [k, deferred.has(k) ? v : resolveTemplates(v, scope)]),
      );
      const parsed = spec.params.safeParse(resolved);
      if (!parsed.success) {
        const msg = parsed.error.issues.map((i) => `${i.path.join(".") || "params"}: ${i.message}`).join("; ");
        throw new NodeExecutionError(`Invalid settings after templates were filled in: ${msg}`);
      }
      const executor = executors[node.type];
      if (!executor) throw new NodeExecutionError(`No executor for node type "${node.type}"`);

      const result = await executor({ node, params: parsed.data, input, scope, signal, services });

      if (result.wait) {
        // Pause: store what needs deciding and stop. Resuming re-enters here
        // with this step already decided (see completedSteps).
        const waiting: StepRecord = { ...running, status: "waiting", output: result.output, usage: result.usage };
        steps.set(node.id, waiting);
        await hooks.onStepFinish?.(waiting);
        return finish("waiting");
      }

      const step: StepRecord = {
        ...running,
        status: "success",
        output: result.output,
        handle: result.handle ?? "main",
        finishedAt: now(),
        durationMs: Math.round(performance.now() - t0),
        ...(result.usage ? { usage: result.usage } : {}),
      };
      steps.set(node.id, step);
      outputsByName[node.name] = result.output;
      lastOutput = result.output;
      if (spec.kind === "trigger") triggerOutput = result.output;
      await hooks.onStepFinish?.(step);
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      const details = err instanceof NodeExecutionError ? err.details : undefined;
      const step: StepRecord = {
        ...running,
        status: "failed",
        error,
        output: details === undefined ? undefined : (details as Json),
        finishedAt: now(),
        durationMs: Math.round(performance.now() - t0),
      };
      steps.set(node.id, step);
      await hooks.onStepFinish?.(step);
      return finish("failed", `Step "${node.name}" failed: ${error}`);
    }
  }

  return finish("success");

  function finish(status: RunResult["status"], error?: string): RunResult {
    return { status, output: lastOutput, steps: [...steps.values()], error };
  }
}
