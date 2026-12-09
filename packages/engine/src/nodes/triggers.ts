import type { NodeExecutor } from "./types";

/**
 * Trigger nodes do no work at run time: the payload that started the run
 * (webhook request, schedule tick, manual test data) is passed in as input,
 * and the trigger simply hands it on.
 */
export const passThroughTrigger: NodeExecutor = async ({ input }) => ({ output: input });
