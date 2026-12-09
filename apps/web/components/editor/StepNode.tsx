"use client";

import { getNodeSpec, nodeOutputs } from "@anw/engine/catalog";
import type { NodeProps } from "@xyflow/react";
import { Handle, Position } from "@xyflow/react";
import { Check, Hourglass, Loader, Minus, RotateCcw, X } from "lucide-react";
import { memo } from "react";
import { formatCost } from "@/lib/api";
import type { StepNode as StepNodeType } from "@/lib/flow";
import { categoryClass, nodeIcon } from "@/lib/nodeVisuals";
import { useStepStatus } from "./RunStatusContext";

/** One box on the canvas. Output handles come from the catalog, so a condition gets "true" and "false". */
function StepNodeView({ id, data, selected }: NodeProps<StepNodeType>) {
  const spec = getNodeSpec(data.nodeType);
  const step = useStepStatus(id);
  const outputs = spec ? nodeOutputs({ type: data.nodeType, settings: data.settings }) : ["main"];
  const retries = data.settings?.retries ?? 0;
  const isTrigger = spec?.kind === "trigger";
  const Icon = nodeIcon(data.nodeType);

  return (
    <div className={`step-node ${categoryClass(spec?.category)} ${selected ? "selected" : ""} ${step ? `status-${step.status}` : ""} ${isTrigger ? "trigger" : ""}`}>
      {!isTrigger && <Handle type="target" position={Position.Left} />}
      <div className="node-icon"><Icon size={16} /></div>
      <div className="step-text">
        <div className="step-kicker">{isTrigger ? "Trigger" : spec?.category ?? "Step"}</div>
        <div className="step-name">{data.name}</div>
        {spec && spec.label !== data.name && <div className="step-type">{spec.label}</div>}
        {retries > 0 && (
          <div className="step-type" title="Retries on failure">
            <RotateCcw size={10} /> {retries} retr{retries === 1 ? "y" : "ies"}
          </div>
        )}
      </div>
      {step && (
        <div className="step-badge" title={step.error ?? step.status}>
          <StatusGlyph status={step.status} />
          {(step.attempts ?? 1) > 1 ? <span>×{step.attempts}</span> : null}
          {step.durationMs != null && step.status !== "skipped" && step.status !== "waiting" ? <span>{step.durationMs}ms</span> : null}
          {step.status === "waiting" ? <span>waiting</span> : null}
          {step.usage?.costUsd != null ? <span>· {formatCost(step.usage.costUsd)}</span> : null}
        </div>
      )}
      {outputs.length > 1 && (
        <div className="handle-labels">
          {outputs.map((h) => <span key={h} className={`handle-label-${h}`}>{h}</span>)}
        </div>
      )}
      {outputs.map((handle, i) => (
        <Handle
          key={handle}
          id={handle}
          type="source"
          position={Position.Right}
          style={{ top: `${((i + 1) / (outputs.length + 1)) * 100}%` }}
          className={outputs.length > 1 || handle === "error" ? `handle-${handle}` : undefined}
        />
      ))}
    </div>
  );
}

function StatusGlyph({ status }: { status: string }) {
  if (status === "success") return <Check size={11} strokeWidth={3} />;
  if (status === "failed") return <X size={11} strokeWidth={3} />;
  if (status === "skipped") return <Minus size={11} strokeWidth={3} />;
  if (status === "waiting") return <Hourglass size={11} />;
  return <Loader size={11} className="spin" />;
}

export const StepNode = memo(StepNodeView);
