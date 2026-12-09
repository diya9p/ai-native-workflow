import { getNodeSpec, resolveNodeSettings } from "./catalog";
import { NodeExecutionError } from "./errors";
import { assertValidWorkflow, topologicalOrder } from "./graph";
import { EXECUTORS } from "./nodes/index";
import type { NodeExecutor, NodeServices } from "./nodes/index";
import { noLlm } from "./llm/client";
import { noSecrets } from "./secrets";
import { resolveTemplates } from "./template";
import { ERROR_HANDLE } from "./types";
import type { Json, RunResult, StepRecord, WorkflowDefinition, WorkflowEdge, WorkflowNode } from "./types";

/**
 * Hooks let the caller persist progress without the engine knowing about
 * Postgres or queues. The worker writes each step to the database here.
 */
export interface RunHooks {
  /** Called when a step starts, and again before each retry (with attempts and the last error). */
  onStepStart?: (step: StepRecord) => void | Promise<void>;
  onStepFinish?: (step: StepRecord) => void | Promise<void>;
}

export interface ExecuteOptions {
  /** Data that started the run: webhook request, schedule tick or test payload. */
  triggerPayload: Json;
  hooks?: RunHooks;
  /**
   * Steps that already finished, either in an earlier attempt of the same
   * run (resume after a crash or an approval) or in the run being replayed.
   * They are reused instead of executed again.
   */
  completedSteps?: StepRecord[];
  /**
   * The run's id. Nodes get `${runId}:${nodeId}` as an idempotency key, so
   * a step that runs again (retry, resume after a crash) sends the same key
   * and the receiving API can drop the duplicate.
   */
  runId?: string;
  /**
   * Aborting it stops the run: "cancelled" for a normal abort, "failed" when
   * the reason is a timeout (AbortSignal.timeout).
   */
  signal?: AbortSignal;
  /** Replaced in tests so retries do not really wait. */
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  /** LLM client etc. Defaults to "nothing configured". */
  services?: Partial<NodeServices>;
  /** Override node implementations, used by tests. */
  executors?: Record<string, NodeExecutor>;
}

const now = () => new Date().toISOString();

function handleOf(edge: WorkflowEdge): string {
  return edge.sourceHandle ?? "main";
}

/** A step whose result can be reused as is: it succeeded, was skipped, or failed into its error branch. */
export function isSettledStep(step: StepRecord): boolean {
  return (
    step.status === "success" ||
    step.status === "skipped" ||
    (step.status === "failed" && step.handle === ERROR_HANDLE)
  );
}

/** Wait for ms, but wake up early (and throw) if the run is cancelled. */
export function sleepUnlessAborted(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

/** Delay before retry number `retry` (1-based): delay, delay*f, delay*f^2... capped at 5 minutes. */
export function retryDelay(settings: { retryDelayMs: number; backoffFactor: number }, retry: number): number {
  return Math.min(settings.retryDelayMs * settings.backoffFactor ** (retry - 1), 5 * 60_000);
}

function isTimeout(reason: unknown): boolean {
  return reason instanceof Error && reason.name === "TimeoutError";
}

/**
 * Runs a workflow graph once, node by node, in topological order.
 *
 * Each node runs at most once per run, so (runId, nodeId) uniquely names a
 * step. A node runs when at least one incoming edge is "live": its source
 * succeeded and left through the matching output handle, or its source
 * failed and the edge leaves from the "error" output. If none are live, for
 * example because it sits on the untaken side of a condition, it is recorded
 * as skipped and everything below it is skipped too.
 *
 * Failures (phase 3):
 *  - a node with `settings.retries` is tried again with exponential backoff,
 *    unless the error says retrying cannot help (retryable: false);
 *  - when it still fails, `onError: "branch"` records the step as failed with
 *    handle "error" and the run continues down the error output;
 *    otherwise the run stops and is marked failed.
 */
export async function executeWorkflow(def: WorkflowDefinition, options: ExecuteOptions): Promise<RunResult> {
  assertValidWorkflow(def);
  const executors = options.executors ?? EXECUTORS;
  const signal = options.signal ?? new AbortController().signal;
  const sleep = options.sleep ?? sleepUnlessAborted;
  const hooks = options.hooks ?? {};
  const services: NodeServices = { llm: options.services?.llm ?? noLlm, secrets: options.services?.secrets ?? noSecrets };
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
    if (done && isSettledStep(done)) {
      steps.set(node.id, done);
      if (done.status !== "skipped") outputsByName[node.name] = done.output ?? null;
      if (done.status === "success") {
        lastOutput = done.output ?? null;
        if (spec.kind === "trigger") triggerOutput = done.output ?? null;
      }
      continue;
    }

    if (signal.aborted) return stopped();

    // Work out this node's input from its live incoming edges.
    let input: Json;
    if (spec.kind === "trigger") {
      input = options.triggerPayload;
    } else {
      const live = def.edges.filter((e) => {
        if (e.target !== node.id) return false;
        const src = steps.get(e.source);
        if (!src) return false;
        if (src.status === "success") return (src.handle ?? "main") === handleOf(e);
        return src.status === "failed" && src.handle === ERROR_HANDLE && handleOf(e) === ERROR_HANDLE;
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

    const outcome = await runStep(node, input);
    if (outcome !== "continue") return outcome;
  }

  return finish("success");

  /** Runs one node with retries. Returns "continue" or the final RunResult when the run stops here. */
  async function runStep(node: WorkflowNode, input: Json): Promise<"continue" | RunResult> {
    const spec = getNodeSpec(node.type)!;
    const settings = resolveNodeSettings(node.settings);
    const maxAttempts = spec.kind === "trigger" ? 1 : 1 + settings.retries;
    const startedAt = now();
    const t0 = performance.now();
    let running: StepRecord = { nodeId: node.id, status: "running", input, startedAt, attempts: 1 };
    steps.set(node.id, running);
    await hooks.onStepStart?.(running);

    for (let attempt = 1; ; attempt++) {
      try {
        const result = await attemptNode(node, input);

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
          error: undefined,
          finishedAt: now(),
          durationMs: Math.round(performance.now() - t0),
          ...(result.usage ? { usage: result.usage } : {}),
        };
        steps.set(node.id, step);
        outputsByName[node.name] = result.output;
        lastOutput = result.output;
        if (spec.kind === "trigger") triggerOutput = result.output;
        await hooks.onStepFinish?.(step);
        return "continue";
      } catch (err) {
        const error = err instanceof Error ? err.message : String(err);
        const details = err instanceof NodeExecutionError ? err.details : undefined;
        const retryable = !(err instanceof NodeExecutionError) || err.retryable;

        let waitError: unknown;
        if (!signal.aborted && retryable && attempt < maxAttempts) {
          const delayMs = retryDelay(settings, attempt);
          running = { ...running, attempts: attempt + 1, error: `Attempt ${attempt} failed: ${error}. Retrying in ${delayMs} ms` };
          steps.set(node.id, running);
          await hooks.onStepStart?.(running);
          try {
            await sleep(delayMs, signal);
            continue;
          } catch (e) {
            waitError = e; // cancelled or timed out while waiting
          }
        }

        const aborted = signal.aborted || waitError !== undefined;
        const branch = !aborted && settings.onError === "branch";
        const step: StepRecord = {
          ...running,
          status: "failed",
          error: aborted ? abortMessage() : error,
          // On the error branch, the next node gets the error as its input.
          output: branch
            ? ({ error, details: (details as Json) ?? null, attempts: attempt } as Json)
            : details === undefined
              ? undefined
              : (details as Json),
          ...(branch ? { handle: ERROR_HANDLE } : {}),
          finishedAt: now(),
          durationMs: Math.round(performance.now() - t0),
        };
        steps.set(node.id, step);
        await hooks.onStepFinish?.(step);
        if (aborted) return stopped();
        if (branch) {
          outputsByName[node.name] = step.output ?? null;
          return "continue";
        }
        const tries = attempt > 1 ? ` after ${attempt} attempts` : "";
        return finish("failed", `Step "${node.name}" failed${tries}: ${error}`);
      }
    }
  }

  async function attemptNode(node: WorkflowNode, input: Json) {
    const spec = getNodeSpec(node.type)!;
    const scope = { input, trigger: spec.kind === "trigger" ? input : triggerOutput, nodes: outputsByName };
    return executeNode(node, {
      input,
      scope,
      signal,
      services,
      executors,
      idempotencyKey: `${options.runId ?? "local"}:${node.id}`,
    });
  }

  function abortMessage(): string {
    return isTimeout(signal.reason) ? "Run timed out" : "Run was cancelled";
  }

  function stopped(): RunResult {
    return isTimeout(signal.reason) ? finish("failed", "Run timed out") : finish("cancelled", "Run was cancelled");
  }

  function finish(status: RunResult["status"], error?: string): RunResult {
    return { status, output: lastOutput, steps: [...steps.values()], error };
  }
}

/**
 * Runs one node once, outside of a workflow run: fill in templates from
 * `scope`, check the settings against the node's schema, call the executor.
 * The executor loop uses it for every attempt, and evals use it to run a
 * single AI step against test cases.
 */
export async function executeNode(
  node: WorkflowNode,
  ctx: {
    input: Json;
    scope: { input: Json; trigger: Json; nodes: Record<string, Json> };
    signal: AbortSignal;
    services: NodeServices;
    idempotencyKey: string;
    executors?: Record<string, NodeExecutor>;
  },
) {
  const spec = getNodeSpec(node.type);
  if (!spec) throw new NodeExecutionError(`Unknown node type "${node.type}"`, undefined, { retryable: false });
  // Fill in {{ templates }}, except settings the node resolves itself later.
  const deferred = new Set(spec.deferTemplates ?? []);
  const resolved = Object.fromEntries(
    Object.entries(node.params).map(([k, v]) => [k, deferred.has(k) ? v : resolveTemplates(v, ctx.scope)]),
  );
  const parsed = spec.params.safeParse(resolved);
  if (!parsed.success) {
    const msg = parsed.error.issues.map((i) => `${i.path.join(".") || "params"}: ${i.message}`).join("; ");
    // Same settings will fail the same way next time: do not retry.
    throw new NodeExecutionError(`Invalid settings after templates were filled in: ${msg}`, undefined, { retryable: false });
  }
  const executor = (ctx.executors ?? EXECUTORS)[node.type];
  if (!executor) throw new NodeExecutionError(`No executor for node type "${node.type}"`, undefined, { retryable: false });
  return executor({
    node,
    params: parsed.data,
    input: ctx.input,
    scope: ctx.scope,
    signal: ctx.signal,
    services: ctx.services,
    idempotencyKey: ctx.idempotencyKey,
  });
}
