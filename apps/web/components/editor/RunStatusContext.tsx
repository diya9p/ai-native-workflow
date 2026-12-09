"use client";

import { createContext, useContext } from "react";
import type { RunStep } from "@/lib/api";

/** Step results of the run being inspected, keyed by node id. Nodes read it to colour themselves. */
export const RunStatusContext = createContext<Map<string, RunStep>>(new Map());
export const useStepStatus = (nodeId: string) => useContext(RunStatusContext).get(nodeId);
