import { code } from "./code";
import { condition } from "./condition";
import { httpRequest } from "./http";
import { transform } from "./transform";
import { passThroughTrigger } from "./triggers";
import type { NodeExecutor } from "./types";

/** Runtime half of the catalog: node type -> function that does the work. */
export const EXECUTORS: Record<string, NodeExecutor> = {
  "trigger.manual": passThroughTrigger,
  "trigger.webhook": passThroughTrigger,
  "trigger.schedule": passThroughTrigger,
  "http.request": httpRequest,
  "data.transform": transform,
  "data.code": code,
  "logic.condition": condition,
};

export type { NodeExecutor, NodeExecutionContext, NodeResult } from "./types";
