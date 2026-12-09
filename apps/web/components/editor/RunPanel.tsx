"use client";

import { useState } from "react";
import type { RunDetail, RunSummary } from "@/lib/api";

interface Props {
  runs: RunSummary[];
  selectedRun: RunDetail | null;
  onSelectRun: (id: string) => void;
  onFocusNode: (nodeId: string) => void;
}

const fmtTime = (iso: string | null) => (iso ? new Date(iso).toLocaleTimeString() : "");
const duration = (r: { startedAt: string | null; finishedAt: string | null }) =>
  r.startedAt && r.finishedAt ? `${new Date(r.finishedAt).getTime() - new Date(r.startedAt).getTime()} ms` : "";

/** Run history plus the step-by-step log of the selected run. */
export function RunPanel({ runs, selectedRun, onSelectRun, onFocusNode }: Props) {
  return (
    <div className="runs">
      <ul className="run-list">
        {runs.length === 0 && <li className="muted small">No runs yet. Press Run to test the workflow.</li>}
        {runs.map((r) => (
          <li key={r.id}>
            <button className={`run-row ${selectedRun?.id === r.id ? "active" : ""}`} onClick={() => onSelectRun(r.id)}>
              <span className={`dot ${r.status}`} />
              <span>{r.status}</span>
              <span className="muted small">{r.triggerType} · v{r.workflowVersion}</span>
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
        <span className="muted small right">{step.status === "skipped" ? "skipped" : `${step.durationMs ?? "…"} ms`}</span>
      </button>
      {open && step.status !== "skipped" && (
        <div className="step-log-body">
          {step.error && <p className="error small">{step.error}</p>}
          <h4>Input</h4>
          <pre>{JSON.stringify(step.input, null, 2)}</pre>
          <h4>Output</h4>
          <pre>{JSON.stringify(step.output, null, 2)}</pre>
        </div>
      )}
    </div>
  );
}
