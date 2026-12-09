import { code } from "./code";
import { condition } from "./condition";
import { httpRequest } from "./http";
import { transform } from "./transform";
import { llm } from "./llm";
import { agent } from "./agent";
import { approval } from "./approval";
import { razorpay } from "./integrations/razorpay";
import { sheets } from "./integrations/sheets";
import { whatsappSend } from "./integrations/whatsapp";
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
  "ai.llm": llm,
  "ai.agent": agent,
  "human.approval": approval,
  "whatsapp.send": whatsappSend,
  "razorpay.payments": razorpay,
  "sheets.rows": sheets,
};

export type { NodeExecutor, NodeExecutionContext, NodeResult, NodeServices } from "./types";
