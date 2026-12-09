"use client";

import { Check, Hand, History, RotateCcw, Square } from "lucide-react";
import { useState } from "react";
import type { RunDetail, RunStep, RunSummary } from "@/lib/api";
import { EVAL_NODE_TYPES } from "@anw/engine/evals-schema";
import { FINISHED_STATUSES, formatCost } from "@/lib/api";

interface Props {
  runs: RunSummary[];
  selectedRun: RunDetail | null;
  onSelectRun: (id: string) => void;
  onFocusNode: (nodeId: string) => void;
  onDecide: (nodeId: string, decision: "approve" | "reject", comment: string) => Promise<void>;
  onCancel: () => Promise<void>;
  /** Replay as a new run from this node, or (no node) retry from where the run stopped. */
  onReplay: (fromNodeId?: string) => Promise<void>;
  /** Turn this run's step into an eval case (AI steps only). */
  onSaveAsEval: (runId: string, nodeId: string) => Promise<void>;
  /** True while live updates stream in for the selected run. */
  live: boolean;
}

const fmtTime = (iso: string | null) => (iso ? new Date(iso).toLocaleTimeString() : "");
const duration = (r: { startedAt: string | null; finishedAt: string | null }) =>
  r.startedAt && r.finishedAt ? `${new Date(r.finishedAt).getTime() - new Date(r.startedAt).getTime()} ms` : "";

/** Run history plus the step-by-step log of the selected run. */
export function RunPanel({ runs, selectedRun, onSelectRun, onFocusNode, onDecide, onCancel, onReplay, onSaveAsEval, live }: Props) {
  const finished = selectedRun ? FINISHED_STATUSES.includes(selectedRun.status) : false;
  const stepName = (nodeId: string | null) => selectedRun?.steps.find((s) => s.nodeId === nodeId)?.nodeName ?? nodeId;
  return (
    <div className="runs">
      <ul className="run-list">
        {runs.length === 0 && (
          <li className="panel-empty">
            <div className="empty-icon"><History size={20} /></div>
            <h3>No runs yet</h3>
            <p className="muted small">Press Run in the toolbar to test this workflow. Every step is logged here with its input and output.</p>
          </li>
        )}
        {runs.map((r) => (
          <li key={r.id}>
            <button className={`run-row ${selectedRun?.id === r.id ? "active" : ""}`} onClick={() => onSelectRun(r.id)}>
              <span className={`dot ${r.status}`} />
              <span className="run-status">{r.status}</span>
              <span className="muted small">
                {r.replayOf ? "replay" : r.triggerType} · v{r.workflowVersion}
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
            {live && !finished && <span className="live">live</span>}
          </div>
          {selectedRun.replayOf && (
            <p className="muted small">
              Replay of{" "}
              <button className="btn ghost small" onClick={() => onSelectRun(selectedRun.replayOf!)}>run {selectedRun.replayOf.slice(0, 8)}</button>{" "}
              from “{stepName(selectedRun.replayFromNodeId)}”. Steps before it were reused, not run again.
            </p>
          )}
          <div className="run-actions">
            {!finished && <button className="btn small" onClick={() => void onCancel()}><Square size={12} /> Cancel run</button>}
            {(selectedRun.status === "failed" || selectedRun.status === "cancelled") && (
              <button className="btn small primary" onClick={() => void onReplay()}><RotateCcw size={13} /> Retry from where it stopped</button>
            )}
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
            <StepLog
              key={s.id}
              step={s}
              onFocus={() => onFocusNode(s.nodeId)}
              onReplay={finished ? () => void onReplay(s.nodeId) : undefined}
              onSaveAsEval={EVAL_NODE_TYPES.includes(s.nodeType) && s.status === "success" ? () => void onSaveAsEval(selectedRun.id, s.nodeId) : undefined}
            />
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

function StepLog({
  step,
  onFocus,
  onReplay,
  onSaveAsEval,
}: {
  step: RunDetail["steps"][number];
  onFocus: () => void;
  onReplay?: () => void;
  onSaveAsEval?: () => void;
}) {
  const [open, setOpen] = useState(step.status === "failed");
  return (
    <div className={`step-log ${step.status} ${step.reused ? "reused" : ""}`}>
      <button className="step-log-head" onClick={() => { setOpen(!open); onFocus(); }}>
        <span className={`dot ${step.status}`} />
        <span>{step.nodeName}</span>
        {step.handle && step.handle !== "main" && <span className={`pill ${step.handle === "error" ? "failed" : ""}`}>→ {step.handle}</span>}
        {step.attempts > 1 && <span className="pill" title="Attempts (1 + retries)">×{step.attempts}</span>}
        {step.reused && <span className="pill" title="Copied from the replayed run">reused</span>}
        {step.usage && <span className="pill">{formatCost(step.usage.costUsd)} · {step.usage.inputTokens + step.usage.outputTokens} tok</span>}
        <span className="muted small right">
          {step.status === "skipped" || step.status === "waiting" ? step.status : `${step.durationMs ?? "…"} ms`}
        </span>
      </button>
      {open && step.status !== "skipped" && (
        <div className="step-log-body">
          {step.error && <p className={`small ${step.status === "running" ? "muted" : "error"}`}>{step.error}</p>}
          {(onReplay || onSaveAsEval) && (
            <div className="run-actions">
              {onReplay && (
                <button className="btn small" onClick={onReplay} title="Start a new run that reuses every step before this one">
                  <RotateCcw size={12} /> Replay from here
                </button>
              )}
              {onSaveAsEval && (
                <button className="btn small" onClick={onSaveAsEval} title="Keep this input as a test case for this AI step">
                  <Check size={12} /> Save as eval case
                </button>
              )}
            </div>
          )}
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
      <div className="approval-head">
        <span className="node-icon cat-people"><Hand size={15} /></span>
        <span>
          <strong>{request.title ?? step.nodeName}</strong>
          <span className="muted small">Waiting for your decision</span>
        </span>
      </div>
      {request.details != null && request.details !== "" && (
        <pre>{typeof request.details === "string" ? request.details : JSON.stringify(request.details, null, 2)}</pre>
      )}
      <input placeholder="Comment (optional)" value={comment} onChange={(e) => setComment(e.target.value)} />
      <div className="approval-actions">
        <button className="btn success" disabled={busy} onClick={() => decide("approve")}><Check size={14} /> Approve</button>
        <button className="btn danger-outline" disabled={busy} onClick={() => decide("reject")}>Reject</button>
      </div>
    </div>
  );
}
