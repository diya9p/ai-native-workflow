import type { NodeExecutor } from "./types";
import { toJson } from "./types";

/** Field values were already resolved from {{ templates }} by the executor. */
export const transform: NodeExecutor = async ({ params }) => ({
  output: toJson(params.fields ?? {}),
});
