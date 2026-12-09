"use client";

import { getNodeSpec } from "@anw/engine/catalog";
import type { NodeProps } from "@xyflow/react";
import { Handle, Position } from "@xyflow/react";
import { memo } from "react";
import { formatCost } from "@/lib/api";
import type { StepNode as StepNodeType } from "@/lib/flow";
import { useStepStatus } from "./RunStatusContext";

const ICONS: Record<string, string> = {
  "trigger.manual": "▶",
  "trigger.webhook": "⇄",
  "trigger.schedule": "⏱",
  "http.request": "🌐",
  "data.transform": "✎",
  "data.code": "{}",
  "logic.condition": "◇",
  "ai.llm": "✦",
  "ai.agent": "🤖",
  "human.approval": "✋",
};

/** One box on the canvas. Output handles come from the catalog, so a condition gets "true" and "false". */
function StepNodeView({ id, data, selected }: NodeProps<StepNodeType>) {
  const spec = getNodeSpec(data.nodeType);
  const step = useStepStatus(id);
  const outputs = spec?.outputs ?? ["main"];
  const isTrigger = spec?.kind === "trigger";

  return (
    <div className={`step-node cat-${spec?.category ?? "Actions"} ${selected ? "selected" : ""} ${step ? `status-${step.status}` : ""} ${isTrigger ? "trigger" : ""}`}>
      {!isTrigger && <Handle type="target" position={Position.Left} />}
      <div className="step-icon">{ICONS[data.nodeType] ?? "•"}</div>
      <div className="step-text">
        <div className="step-name">{data.name}</div>
        {spec && spec.label !== data.name && <div className="step-type">{spec.label}</div>}
      </div>
      {step && (
        <div className="step-badge" title={step.error ?? step.status}>
          {step.status === "success" ? "✓" : step.status === "failed" ? "✕" : step.status === "skipped" ? "–" : step.status === "waiting" ? "waiting" : "…"}
          {step.durationMs != null && step.status !== "skipped" && step.status !== "waiting" ? <span> {step.durationMs}ms</span> : null}
          {step.usage?.costUsd != null ? <span> · {formatCost(step.usage.costUsd)}</span> : null}
        </div>
      )}
      {outputs.length > 1 && (
        <div className="handle-labels">
          {outputs.map((h) => <span key={h}>{h}</span>)}
        </div>
      )}
      {outputs.map((handle, i) => (
        <Handle
          key={handle}
          id={handle}
          type="source"
          position={Position.Right}
          style={{ top: `${((i + 1) / (outputs.length + 1)) * 100}%` }}
          className={outputs.length > 1 ? `handle-${handle}` : undefined}
        />
      ))}
    </div>
  );
}

export const StepNode = memo(StepNodeView);
