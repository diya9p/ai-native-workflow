"use client";

import type { EvalCheck, EvalCheckType, Json } from "@anw/engine";
import { CHECK_LABELS, EVAL_NODE_TYPES, evalCaseSchema } from "@anw/engine/evals-schema";
import { FlaskConical, Play, Plus } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import type { EvalCase, EvalRun, EvalRunSummary, NewEvalCase } from "@/lib/api";
import { api, formatCost } from "@/lib/api";
import type { StepNode } from "@/lib/flow";

interface Props {
  workflowId: string;
  node: StepNode | null;
  /** Saves the workflow if needed. Evals run against the saved version. Returns false if saving failed. */
  ensureSaved: () => Promise<boolean>;
  onError: (e: unknown) => void;
}

const pct = (r: { passed: number; total: number }) => (r.total ? Math.round((r.passed / r.total) * 100) : 0);
const modelOf = (r: EvalRunSummary) => {
  const ref = String(r.node.params.model ?? "");
  return ref.slice(ref.indexOf(":") + 1);
};

/**
 * Evals for the selected AI step: test cases, a Run button, and the history
 * of pass rates. Change the prompt or model, run again, compare.
 */
export function EvalPanel({ workflowId, node, ensureSaved, onError }: Props) {
  const [cases, setCases] = useState<EvalCase[]>([]);
  const [history, setHistory] = useState<EvalRunSummary[]>([]);
  const [latest, setLatest] = useState<EvalRun | null>(null);
  const [editing, setEditing] = useState<EvalCase | "new" | null>(null);
  const [running, setRunning] = useState(false);
  const nodeId = node?.id;
  const isAi = node ? EVAL_NODE_TYPES.includes(node.data.nodeType) : false;

  const load = useCallback(async () => {
    if (!nodeId) return;
    try {
      const data = await api.listEvals(workflowId, nodeId);
      setCases(data.cases);
      setHistory(data.runs);
      setLatest(data.runs[0] ? await api.getEvalRun(data.runs[0].id) : null);
    } catch (e) {
      // A step that is not saved yet has no evals: show the empty state.
      setCases([]);
      setHistory([]);
      setLatest(null);
      if (!(e instanceof Error && /not in the saved workflow/.test(e.message))) onError(e);
    }
  }, [workflowId, nodeId, onError]);

  useEffect(() => {
    setEditing(null);
    if (isAi) void load();
  }, [isAi, load]);

  if (!node || !isAi) {
    return (
      <div className="panel-empty">
        <div className="empty-icon"><FlaskConical size={20} /></div>
        <h3>Test your AI steps</h3>
        <p className="muted small">
          Select an <strong>LLM</strong> or <strong>AI agent</strong> step. Evals run it against saved test cases and check the output, so you
          can change a prompt or model and see at once if it got better or worse.
        </p>
      </div>
    );
  }

  async function runAll() {
    if (!(await ensureSaved())) return;
    setRunning(true);
    try {
      const result = await api.runEvals(workflowId, node!.id);
      setLatest(result);
      setHistory((h) => [result, ...h].slice(0, 10));
    } catch (e) {
      onError(e);
    } finally {
      setRunning(false);
    }
  }

  async function save(c: NewEvalCase) {
    if (!(await ensureSaved())) return;
    try {
      if (editing && editing !== "new") await api.updateEval(editing.id, c);
      else await api.addEval(workflowId, node!.id, c);
      setEditing(null);
      await load();
    } catch (e) {
      onError(e);
    }
  }

  async function remove(id: string) {
    try {
      await api.deleteEval(id);
      await load();
    } catch (e) {
      onError(e);
    }
  }

  const resultFor = (caseId: string) => latest?.results.find((r) => r.caseId === caseId);

  return (
    <div className="evals">
      <div className="eval-head">
        <strong>{node.data.name}</strong>
        {latest && (
          <span className={`pill ${latest.passed === latest.total ? "success" : "failed"}`}>
            {latest.passed}/{latest.total} passed
          </span>
        )}
        <div className="spacer" />
        <button className="btn small primary" disabled={running || cases.length === 0} onClick={() => void runAll()}>
          {running ? "Running…" : <><Play size={12} fill="currentColor" /> Run {cases.length} eval{cases.length === 1 ? "" : "s"}</>}
        </button>
      </div>
      {latest && (
        <p className="muted small">
          Last run {new Date(latest.createdAt).toLocaleTimeString()} · {modelOf(latest)} · v{latest.workflowVersion} · step cost{" "}
          {formatCost(latest.costUsd - latest.judgeCostUsd)}
          {latest.judgeCostUsd > 0 ? ` + judge ${formatCost(latest.judgeCostUsd)}` : ""} · {latest.durationMs} ms
        </p>
      )}

      {history.length > 1 && (
        <div className="eval-history" title="Pass rate of recent eval runs, newest first">
          {history.map((r) => (
            <div key={r.id} className="eval-bar" title={`${pct(r)}% · ${modelOf(r)} · v${r.workflowVersion}`}>
              <span style={{ height: `${Math.max(pct(r), 4)}%` }} className={pct(r) === 100 ? "ok" : "bad"} />
            </div>
          ))}
        </div>
      )}

      {cases.length === 0 && !editing && (
        <p className="muted small">
          No test cases yet. Add one here, or open a run in the Runs tab and press <em>Save as eval case</em> on this step to capture real traffic.
        </p>
      )}

      {cases.map((c) =>
        editing !== "new" && editing?.id === c.id ? (
          <CaseForm key={c.id} initial={c} onSave={save} onCancel={() => setEditing(null)} />
        ) : (
          <CaseRow key={c.id} evalCase={c} result={resultFor(c.id)} onEdit={() => setEditing(c)} onDelete={() => void remove(c.id)} />
        ),
      )}

      {editing === "new" ? (
        <CaseForm onSave={save} onCancel={() => setEditing(null)} />
      ) : (
        <button className="btn small dashed" onClick={() => setEditing("new")}><Plus size={13} /> Add test case</button>
      )}
    </div>
  );
}

function CaseRow({ evalCase, result, onEdit, onDelete }: { evalCase: EvalCase; result?: EvalRun["results"][number]; onEdit: () => void; onDelete: () => void }) {
  const [open, setOpen] = useState(false);
  const status = result ? (result.pass ? "success" : "failed") : "skipped";
  return (
    <div className={`step-log ${result && !result.pass ? "failed" : ""}`}>
      <button className="step-log-head" onClick={() => setOpen(!open)}>
        <span className={`dot ${status}`} />
        <span>{evalCase.name}</span>
        {evalCase.sourceRunId && <span className="pill" title="Captured from a real run">from run</span>}
        <span className="muted small right">
          {result ? `${result.checks.filter((c) => c.pass).length}/${result.checks.length} checks` : `${evalCase.checks.length} checks`}
        </span>
      </button>
      {open && (
        <div className="step-log-body">
          {result?.error && <p className="error small">{result.error}</p>}
          <ul className="check-list">
            {(result?.checks ?? evalCase.checks.map((check) => ({ check, pass: undefined, detail: "" }))).map((c, i) => (
              <li key={i} className={c.pass === undefined ? "" : c.pass ? "ok" : "bad"}>
                <span>{c.pass === undefined ? "•" : c.pass ? "✓" : "✕"}</span>
                <span>
                  <strong>{CHECK_LABELS[c.check.type]}</strong> {describeCheck(c.check)}
                  {c.detail && <em className="muted"> · {c.detail}</em>}
                </span>
              </li>
            ))}
          </ul>
          <h4>Input</h4>
          <pre>{JSON.stringify(evalCase.input, null, 2)}</pre>
          {result && (
            <>
              <h4>Output</h4>
              <pre>{JSON.stringify(result.output, null, 2)}</pre>
            </>
          )}
          <div className="run-actions">
            <button className="btn small" onClick={onEdit}>Edit</button>
            <button className="btn small danger" onClick={onDelete}>Delete</button>
          </div>
        </div>
      )}
    </div>
  );
}

function describeCheck(c: EvalCheck): string {
  switch (c.type) {
    case "contains":
    case "notContains":
      return `"${c.value}"`;
    case "regex":
      return `/${c.pattern}/${c.flags}`;
    case "equals":
      return `${c.path || "output"} = ${JSON.stringify(c.value)}`;
    case "maxCostUsd":
      return `$${c.value}`;
    case "maxLatencyMs":
      return `${c.value} ms`;
    case "judge":
      return `“${c.rubric.length > 80 ? `${c.rubric.slice(0, 77)}…` : c.rubric}”`;
  }
}

const NEW_CHECK: Record<EvalCheckType, EvalCheck> = {
  contains: { type: "contains", value: "", caseSensitive: false },
  notContains: { type: "notContains", value: "", caseSensitive: false },
  regex: { type: "regex", pattern: "", flags: "i" },
  equals: { type: "equals", path: "", value: "" },
  maxCostUsd: { type: "maxCostUsd", value: 0.01 },
  maxLatencyMs: { type: "maxLatencyMs", value: 10000 },
  judge: { type: "judge", rubric: "" },
};

/** Add or edit a case: a name, the input as JSON, and a list of checks. */
function CaseForm({ initial, onSave, onCancel }: { initial?: EvalCase; onSave: (c: NewEvalCase) => Promise<void>; onCancel: () => void }) {
  const [name, setName] = useState(initial?.name ?? "");
  const [input, setInput] = useState(JSON.stringify(initial?.input ?? { message: "" }, null, 2));
  const [checks, setChecks] = useState<EvalCheck[]>(initial?.checks ?? [{ ...NEW_CHECK.contains }]);
  const [problem, setProblem] = useState("");

  const setCheck = (i: number, c: EvalCheck) => setChecks(checks.map((x, j) => (j === i ? c : x)));

  async function submit() {
    let parsedInput: Json;
    try {
      parsedInput = JSON.parse(input) as Json;
    } catch {
      return setProblem("Input must be valid JSON");
    }
    const candidate = { name, input: parsedInput, trigger: initial?.trigger ?? undefined, nodes: initial?.nodes ?? undefined, checks };
    const parsed = evalCaseSchema.safeParse(candidate);
    if (!parsed.success) return setProblem(parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
    setProblem("");
    await onSave(parsed.data as NewEvalCase);
  }

  return (
    <div className="case-form">
      <label className="field">
        <span>Case name</span>
        <input value={name} placeholder="Damaged parcel asks for refund" onChange={(e) => setName(e.target.value)} />
      </label>
      <label className="field">
        <span>Input (JSON, what the step gets as {"{{ input }}"})</span>
        <textarea className="mono" rows={4} spellCheck={false} value={input} onChange={(e) => setInput(e.target.value)} />
      </label>
      <span className="small"><strong>Checks</strong></span>
      {checks.map((c, i) => (
        <div className="check-row" key={i}>
          <select value={c.type} onChange={(e) => setCheck(i, { ...NEW_CHECK[e.target.value as EvalCheckType] })}>
            {Object.entries(CHECK_LABELS).map(([type, label]) => (
              <option key={type} value={type}>{label}</option>
            ))}
          </select>
          <CheckFields check={c} onChange={(next) => setCheck(i, next)} />
          <button type="button" className="btn ghost" aria-label="Remove check" onClick={() => setChecks(checks.filter((_, j) => j !== i))}>×</button>
        </div>
      ))}
      <button type="button" className="btn ghost small" onClick={() => setChecks([...checks, { ...NEW_CHECK.contains }])}>+ Add check</button>
      {problem && <p className="error small">{problem}</p>}
      <div className="run-actions">
        <button className="btn small primary" onClick={() => void submit()}>Save case</button>
        <button className="btn small" onClick={onCancel}>Cancel</button>
      </div>
    </div>
  );
}

function CheckFields({ check, onChange }: { check: EvalCheck; onChange: (c: EvalCheck) => void }) {
  switch (check.type) {
    case "contains":
    case "notContains":
      return <input placeholder="text" value={check.value} onChange={(e) => onChange({ ...check, value: e.target.value })} />;
    case "regex":
      return <input className="mono" placeholder="refund|replace" value={check.pattern} onChange={(e) => onChange({ ...check, pattern: e.target.value })} />;
    case "equals":
      return (
        <span className="check-pair">
          <input placeholder="field, e.g. category" value={check.path} onChange={(e) => onChange({ ...check, path: e.target.value })} />
          <input
            placeholder="value"
            value={typeof check.value === "string" ? check.value : JSON.stringify(check.value)}
            onChange={(e) => {
              let value: unknown = e.target.value;
              try {
                value = JSON.parse(e.target.value);
              } catch {
                // keep as text
              }
              onChange({ ...check, value });
            }}
          />
        </span>
      );
    case "maxCostUsd":
    case "maxLatencyMs":
      return <input type="number" min={0} step="any" value={check.value} onChange={(e) => onChange({ ...check, value: Number(e.target.value) })} />;
    case "judge":
      return (
        <textarea
          rows={3}
          placeholder="Polite, offers a refund, makes no promise about delivery dates."
          value={check.rubric}
          onChange={(e) => onChange({ ...check, rubric: e.target.value })}
        />
      );
  }
}
