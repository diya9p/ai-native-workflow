"use client";

import { useState } from "react";
import type { RunDetail, RunStep, RunSummary } from "@/lib/api";
import { formatCost } from "@/lib/api";

interface Props {
  runs: RunSummary[];
  selectedRun: RunDetail | null;
  onSelectRun: (id: string) => void;
  onFocusNode: (nodeId: string) => void;
  onDecide: (nodeId: string, decision: "approve" | "reject", comment: string) => Promise<void>;
}

const fmtTime = (iso: string | null) => (iso ? new Date(iso).toLocaleTimeString() : "");
const duration = (r: { startedAt: string | null; finishedAt: string | null }) =>
  r.startedAt && r.finishedAt ? `${new Date(r.finishedAt).getTime() - new Date(r.startedAt).getTime()} ms` : "";

/** Run history plus the step-by-step log of the selected run. */
export function RunPanel({ runs, selectedRun, onSelectRun, onFocusNode, onDecide }: Props) {
  return (
    <div className="runs">
      <ul className="run-list">
        {runs.length === 0 && <li className="muted small">No runs yet. Press Run to test the workflow.</li>}
        {runs.map((r) => (
          <li key={r.id}>
            <button className={`run-row ${selectedRun?.id === r.id ? "active" : ""}`} onClick={() => onSelectRun(r.id)}>
              <span className={`dot ${r.status}`} />
              <span>{r.status}</span>
              <span className="muted small">
                {r.triggerType} · v{r.workflowVersion}
                {r.costUsd != null ? ` · ${formatCost(r.costUsd)}` : ""}
              </span>
              <span className="muted small right">{fmtTime(r.createdAt)}</span>
            </button>
          </li>
        ))}
      </ul>

      {selectedRun && (
        <div className="run-detail">
          <div className="run-head">
            <strong>Run {selectedRun.id.slice(0, 8)}</strong>
            <span className={`pill ${selectedRun.status}`}>{selectedRun.status}</span>
            <span className="muted small">{duration(selectedRun)}</span>
            {selectedRun.attempts > 1 && <span className="pill">resumed ×{selectedRun.attempts - 1}</span>}
          </div>
          {selectedRun.costUsd != null && (
            <p className="muted small">
              AI cost {formatCost(selectedRun.costUsd)} · {selectedRun.llmTokens?.toLocaleString()} tokens (estimated from list prices)
            </p>
          )}
          {selectedRun.steps
            .filter((s) => s.status === "waiting")
            .map((s) => (
              <ApprovalCard key={s.id} step={s} onDecide={onDecide} />
            ))}
          {selectedRun.error && <p className="error small">{selectedRun.error}</p>}
          {selectedRun.steps.map((s) => (
            <StepLog key={s.id} step={s} onFocus={() => onFocusNode(s.nodeId)} />
          ))}
          {selectedRun.status === "success" && (
            <details>
              <summary>Run output</summary>
              <pre>{JSON.stringify(selectedRun.output, null, 2)}</pre>
            </details>
          )}
        </div>
      )}
    </div>
  );
}

function StepLog({ step, onFocus }: { step: RunDetail["steps"][number]; onFocus: () => void }) {
  const [open, setOpen] = useState(step.status === "failed");
  return (
    <div className={`step-log ${step.status}`}>
      <button className="step-log-head" onClick={() => { setOpen(!open); onFocus(); }}>
        <span className={`dot ${step.status}`} />
        <span>{step.nodeName}</span>
        {step.handle && step.handle !== "main" && <span className="pill">→ {step.handle}</span>}
        {step.usage && <span className="pill">{formatCost(step.usage.costUsd)} · {step.usage.inputTokens + step.usage.outputTokens} tok</span>}
        <span className="muted small right">
          {step.status === "skipped" || step.status === "waiting" ? step.status : `${step.durationMs ?? "…"} ms`}
        </span>
      </button>
      {open && step.status !== "skipped" && (
        <div className="step-log-body">
          {step.error && <p className="error small">{step.error}</p>}
          {step.usage && (
            <p className="muted small">
              {step.usage.model} · {step.usage.calls} call{step.usage.calls > 1 ? "s" : ""} · {step.usage.inputTokens} in / {step.usage.outputTokens} out tokens
            </p>
          )}
          <h4>Input</h4>
          <pre>{JSON.stringify(step.input, null, 2)}</pre>
          <h4>Output</h4>
          <pre>{JSON.stringify(step.output, null, 2)}</pre>
        </div>
      )}
    </div>
  );
}

/** Shown while a run is paused on a Human approval step. */
function ApprovalCard({ step, onDecide }: { step: RunStep; onDecide: Props["onDecide"] }) {
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const request = (step.output ?? {}) as { title?: string; details?: unknown };
  const decide = async (d: "approve" | "reject") => {
    setBusy(true);
    try {
      await onDecide(step.nodeId, d, comment);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="approval">
      <strong>✋ {request.title ?? step.nodeName}</strong>
      {request.details != null && request.details !== "" && (
        <pre>{typeof request.details === "string" ? request.details : JSON.stringify(request.details, null, 2)}</pre>
      )}
      <input placeholder="Comment (optional)" value={comment} onChange={(e) => setComment(e.target.value)} />
      <div className="approval-actions">
        <button className="btn primary" disabled={busy} onClick={() => decide("approve")}>Approve</button>
        <button className="btn" disabled={busy} onClick={() => decide("reject")}>Reject</button>
      </div>
    </div>
  );
}
