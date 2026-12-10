import type { LlmClient, StepRecord } from "@anw/engine";
import { createLlmClient, executeWorkflow, isSettledStep, secretsFromEnv, topologicalOrder } from "@anw/engine";
import { eq, sql } from "drizzle-orm";
import { AiAccess } from "./ai-access";
import { config } from "./config";
import type { Db } from "./db/client";
import type { RunStepRow } from "./db/schema";
import { runSteps, runs, workflows } from "./db/schema";
import { publishRunEvent } from "./events";

/** Integration credentials, read once from the environment (only the allowed names). */
const secrets = secretsFromEnv(process.env);
const defaultLlm = createLlmClient({ anthropicApiKey: config.anthropicApiKey, openaiApiKey: config.openaiApiKey });

function toStepRecord(row: RunStepRow): StepRecord {
  return {
    nodeId: row.nodeId,
    status: row.status,
    input: row.input ?? undefined,
    output: row.output ?? undefined,
    handle: row.handle ?? undefined,
    error: row.error ?? undefined,
    startedAt: row.startedAt.toISOString(),
    finishedAt: row.finishedAt?.toISOString(),
    durationMs: row.durationMs ?? undefined,
    usage: row.usage ?? undefined,
    attempts: row.attempts,
  };
}

export interface ProcessOptions {
  /** Aborted by the worker when someone cancels this run. */
  signal?: AbortSignal;
  /**
   * False while BullMQ still has job attempts left. An infrastructure error
   * (database down, worker killed) then puts the run back to "queued" so the
   * next attempt resumes it, instead of failing it.
   */
  finalAttempt?: boolean;
  /** The platform's LLM client. Replaced in tests; defaults to one built from the API keys in the environment. */
  llm?: LlmClient;
  /** Picks the workflow owner's own key or free quota for AI steps; built from `llm` when not given. */
  ai?: AiAccess;
}

/**
 * Executes one run and writes the run log to Postgres as it goes.
 *
 * Safe to call more than once for the same run, which is what makes crash
 * recovery work:
 *  - finished and cancelled runs are left alone;
 *  - steps that already settled (succeeded, were skipped, or failed into an
 *    error branch) are loaded and passed to the engine as completedSteps, so
 *    they are not executed again.
 * If a worker dies mid-run, BullMQ's stalled-job check hands the job to
 * another worker; if the worker hits an infrastructure error, BullMQ retries
 * the job with backoff. Either way the next attempt continues from the last
 * settled step. A step that was in flight during the crash runs again
 * (at-least-once), and its idempotency key lets outside APIs drop the duplicate.
 */
export async function processRun(db: Db, runId: string, options: ProcessOptions = {}) {
  const [run] = await db.select().from(runs).where(eq(runs.id, runId));
  if (!run) return { skipped: "run not found" };
  if (run.status === "success" || run.status === "failed" || run.status === "cancelled") {
    return { skipped: "already finished" };
  }
  if (run.status === "waiting") return { skipped: "waiting for a human decision" };
  if (run.cancelRequestedAt) {
    await db.update(runs).set({ status: "cancelled", error: "Run was cancelled", finishedAt: new Date() }).where(eq(runs.id, runId));
    await publishRunEvent({ runId, kind: "run", status: "cancelled" });
    return { status: "cancelled" };
  }

  await db
    .update(runs)
    .set({ status: "running", startedAt: run.startedAt ?? new Date(), attempts: sql`${runs.attempts} + 1` })
    .where(eq(runs.id, runId));
  await publishRunEvent({ runId, kind: "run", status: "running" });

  const settled = (await db.select().from(runSteps).where(eq(runSteps.runId, runId)))
    .map(toStepRecord)
    .filter(isSettledStep);

  const nodes = new Map(run.definition.nodes.map((n) => [n.id, n]));
  const seqOf = new Map(topologicalOrder(run.definition).map((n, i) => [n.id, i]));

  const saveStep = async (step: StepRecord) => {
    const node = nodes.get(step.nodeId)!;
    const values = {
      runId,
      nodeId: step.nodeId,
      nodeName: node.name,
      nodeType: node.type,
      seq: seqOf.get(step.nodeId) ?? 0,
      status: step.status,
      input: step.input ?? null,
      output: step.output ?? null,
      handle: step.handle ?? null,
      error: step.error ?? null,
      startedAt: new Date(step.startedAt),
      finishedAt: step.finishedAt ? new Date(step.finishedAt) : null,
      durationMs: step.durationMs ?? null,
      usage: step.usage ?? null,
      attempts: step.attempts ?? 1,
    };
    await db
      .insert(runSteps)
      .values(values)
      .onConflictDoUpdate({ target: [runSteps.runId, runSteps.nodeId], set: values });
    await publishRunEvent({ runId, kind: "step", status: step.status, nodeId: step.nodeId });
  };

  // AI steps run on the workflow owner's own key, or on the free daily quota.
  const ai = options.ai ?? new AiAccess(db, options.llm ?? defaultLlm);
  const [owner] = await db.select({ id: workflows.ownerId }).from(workflows).where(eq(workflows.id, run.workflowId));
  const llm = await ai.clientFor(owner?.id ?? null);

  const timeout = AbortSignal.timeout(config.runTimeoutMs);
  try {
    const result = await executeWorkflow(run.definition, {
      runId,
      triggerPayload: run.triggerPayload ?? null,
      completedSteps: settled,
      hooks: { onStepStart: saveStep, onStepFinish: saveStep },
      // Cancel wins over timeout when both fire, so it goes first.
      signal: options.signal ? AbortSignal.any([options.signal, timeout]) : timeout,
      services: { llm, secrets },
    });
    // Roll up AI spend across every step, including ones from earlier attempts.
    const usages = result.steps.flatMap((s) => (s.usage ? [s.usage] : []));
    const costUsd = usages.length ? usages.reduce((sum, u) => sum + (u.costUsd ?? 0), 0) : null;
    const llmTokens = usages.length ? usages.reduce((sum, u) => sum + u.inputTokens + u.outputTokens, 0) : null;
    await db
      .update(runs)
      .set({
        status: result.status,
        output: result.output,
        error: result.error ?? null,
        costUsd: costUsd === null ? null : Math.round(costUsd * 1e6) / 1e6,
        llmTokens,
        // A waiting run is not finished: it continues after the decision.
        finishedAt: result.status === "waiting" ? null : new Date(),
      })
      .where(eq(runs.id, runId));
    await publishRunEvent({ runId, kind: "run", status: result.status });
    return { status: result.status };
  } catch (err) {
    // Infrastructure or validation errors, not a node failing (those are in result.status).
    const message = err instanceof Error ? err.message : String(err);
    const willRetry = options.finalAttempt === false;
    await db
      .update(runs)
      .set(
        willRetry
          ? { status: "queued", error: `Worker error, retrying: ${message}` }
          : { status: "failed", error: message, finishedAt: new Date() },
      )
      .where(eq(runs.id, runId))
      .catch(() => {
        // The database may be what failed. The next attempt sees "running" and resumes anyway.
      });
    await publishRunEvent({ runId, kind: "run", status: willRetry ? "queued" : "failed" });
    throw err;
  }
}
