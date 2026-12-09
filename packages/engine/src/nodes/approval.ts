import type { NodeExecutor } from "./types";
import { toJson } from "./types";

/**
 * First time through, the approval node pauses the run (wait: true) and
 * stores the question. The API records the decision on this step later
 * (status success, handle "approved" or "rejected") and re-queues the run;
 * the executor then reuses that decided step instead of calling this again.
 */
export const approval: NodeExecutor = async ({ params }) => ({
  wait: true,
  output: toJson({ title: params.title, details: params.details ?? null, requestedAt: new Date().toISOString() }),
});
