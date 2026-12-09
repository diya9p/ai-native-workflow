import vm from "node:vm";
import { NodeExecutionError } from "../errors";
import type { NodeExecutor } from "./types";
import { toJson } from "./types";

const TIMEOUT_MS = 1_000;

/**
 * Runs user JavaScript in a fresh V8 context with a CPU time limit.
 *
 * Note: node:vm keeps user code away from our variables (no require, no
 * process), but it is NOT a hard security boundary. That is acceptable for a
 * single-tenant self-hosted tool; a multi-tenant version should move this to
 * isolated-vm or a separate sandboxed process (planned for later phases).
 */
export const code: NodeExecutor = async ({ params, scope }) => {
  const source = String(params.code ?? "");
  // Pass copies so user code cannot mutate engine state.
  const sandbox = {
    input: structuredClone(scope.input),
    trigger: structuredClone(scope.trigger),
    nodes: structuredClone(scope.nodes),
    console: { log: () => undefined },
  };
  let result: unknown;
  try {
    result = vm.runInNewContext(`"use strict"; (function () {\n${source}\n})()`, sandbox, {
      timeout: TIMEOUT_MS,
      filename: "code-node.js",
    });
  } catch (err) {
    const message = (err as Error).message ?? String(err);
    if (message.includes("Script execution timed out")) {
      throw new NodeExecutionError(`Code ran longer than ${TIMEOUT_MS} ms`);
    }
    throw new NodeExecutionError(`Code error: ${message}`);
  }
  if (result instanceof Promise || (result && typeof (result as { then?: unknown }).then === "function")) {
    throw new NodeExecutionError("Code must be synchronous (async support comes in a later phase)");
  }
  try {
    return { output: toJson(result) };
  } catch {
    throw new NodeExecutionError("Code must return JSON-serialisable data");
  }
};
