import type { StepRecord } from "@anw/engine";
import { createLlmClient, executeWorkflow, topologicalOrder } from "@anw/engine";
import { and, eq, inArray, sql } from "drizzle-orm";
import { config } from "./config";
import type { Db } from "./db/client";
import type { RunStepRow } from "./db/schema";
import { runSteps, runs } from "./db/schema";

const llm = createLlmClient({ anthropicApiKey: config.anthropicApiKey, openaiApiKey: config.openaiApiKey });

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
  };
}

/**
 * Executes one run and writes the run log to Postgres as it goes.
 *
 * Safe to call more than once for the same run:
 *  - finished runs are left alone;
 *  - steps that already succeeded (or were skipped) are loaded and passed to
 *    the engine as completedSteps, so they are not executed again.
 * So if a worker dies mid-run, BullMQ's stalled-job check hands the job to
 * another worker, which continues from the last finished step. A step that
 * was in flight during the crash runs again (at-least-once); phase 3 adds
 * idempotency keys and retries on top of this.
 */
export async function processRun(db: Db, runId: string) {
  const [run] = await db.select().from(runs).where(eq(runs.id, runId));
  if (!run) return { skipped: "run not found" };
  if (run.status === "success" || run.status === "failed") return { skipped: "already finished" };
  if (run.status === "waiting") return { skipped: "waiting for a human decision" };

  await db
    .update(runs)
    .set({ status: "running", startedAt: run.startedAt ?? new Date(), attempts: sql`${runs.attempts} + 1` })
    .where(eq(runs.id, runId));

  const finishedRows = await db
    .select()
    .from(runSteps)
    .where(and(eq(runSteps.runId, runId), inArray(runSteps.status, ["success", "skipped"])));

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
    };
    await db
      .insert(runSteps)
      .values(values)
      .onConflictDoUpdate({ target: [runSteps.runId, runSteps.nodeId], set: values });
  };

  try {
    const result = await executeWorkflow(run.definition, {
      triggerPayload: run.triggerPayload ?? null,
      completedSteps: finishedRows.map(toStepRecord),
      hooks: { onStepStart: saveStep, onStepFinish: saveStep },
      signal: AbortSignal.timeout(config.runTimeoutMs),
      services: { llm },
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
    return { status: result.status };
  } catch (err) {
    // Infrastructure or validation errors (not a node failing): record them too.
    const message = err instanceof Error ? err.message : String(err);
    await db.update(runs).set({ status: "failed", error: message, finishedAt: new Date() }).where(eq(runs.id, runId));
    throw err;
  }
}
