import { getNodeSpec } from "@anw/engine";
import type { WorkflowRow } from "./db/schema";
import { getSchedulesQueue } from "./queue";

const schedulerId = (workflowId: string) => `schedule:${workflowId}`;

/**
 * Keeps BullMQ's job scheduler in step with the workflow: one scheduler per
 * active workflow that starts with a Schedule trigger, none otherwise.
 * BullMQ stores schedules in Redis, so they survive API restarts and only
 * one tick fires even with several workers.
 */
export async function syncSchedule(workflow: WorkflowRow): Promise<void> {
  const queue = getSchedulesQueue();
  const trigger = workflow.definition.nodes.find((n) => getNodeSpec(n.type)?.kind === "trigger");

  if (!workflow.active || trigger?.type !== "trigger.schedule") {
    await queue.removeJobScheduler(schedulerId(workflow.id));
    return;
  }
  const cron = String(trigger.params.cron ?? "");
  const tz = String(trigger.params.timezone || "Asia/Kolkata");
  await queue.upsertJobScheduler(
    schedulerId(workflow.id),
    { pattern: cron, tz },
    { name: "tick", data: { workflowId: workflow.id } },
  );
}

export async function removeSchedule(workflowId: string): Promise<void> {
  await getSchedulesQueue().removeJobScheduler(schedulerId(workflowId));
}
