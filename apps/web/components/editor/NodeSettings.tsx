"use client";

import type { Json, NodeSettings as Reliability } from "@anw/engine";
import type { FieldSpec } from "@anw/engine/catalog";
import { getNodeSpec, MAX_RETRIES, resolveNodeSettings } from "@anw/engine/catalog";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import type { StepNode } from "@/lib/flow";

interface Props {
  node: StepNode;
  workflowId: string;
  onChange: (patch: { name?: string; params?: Record<string, Json>; settings?: Reliability }) => void;
  onDelete: () => void;
}

/** Settings form for the selected node, generated from the catalog's field list. */
export function NodeSettings({ node, workflowId, onChange, onDelete }: Props) {
  const spec = getNodeSpec(node.data.nodeType);
  if (!spec) return <p className="error">Unknown node type {node.data.nodeType}</p>;
  const setParam = (key: string, value: Json) => onChange({ params: { ...node.data.params, [key]: value } });

  return (
    <div className="settings">
      <label className="field">
        <span>Name</span>
        <input value={node.data.name} onChange={(e) => onChange({ name: e.target.value })} />
      </label>
      <p className="muted small">{spec.description}</p>

      {node.data.nodeType === "human.approval" && (
        <div className="callout small">When a run reaches this step it pauses. Approve or reject it in the Runs tab.</div>
      )}

      {node.data.nodeType === "trigger.webhook" && (
        <div className="callout">
          <span className="small">Webhook URL (works while the workflow is active)</span>
          <code>{api.webhookUrl(workflowId)}</code>
        </div>
      )}

      {spec.fields.map((field) => (
        <Field key={`${node.id}:${field.key}`} field={field} value={node.data.params[field.key]} onChange={(v) => setParam(field.key, v)} />
      ))}

      {spec.kind === "action" && (
        <ReliabilitySettings settings={node.data.settings} onChange={(settings) => onChange({ settings })} />
      )}

      <button className="btn danger" onClick={onDelete}>Delete node</button>
    </div>
  );
}

/** Retries and error handling. Lives in node.settings, not params, because the engine (not the node) applies it. */
function ReliabilitySettings({ settings, onChange }: { settings: Reliability | undefined; onChange: (s: Reliability) => void }) {
  const current = resolveNodeSettings(settings);
  const set = (patch: Partial<Reliability>) => onChange({ ...settings, ...patch });
  const num = (v: string, fallback: number) => (v === "" || Number.isNaN(Number(v)) ? fallback : Number(v));
  return (
    <fieldset className="reliability">
      <legend>When this step fails</legend>
      <div className="field-row">
        <label className="field">
          <span>Retries</span>
          <input type="number" min={0} max={MAX_RETRIES} value={current.retries} onChange={(e) => set({ retries: num(e.target.value, 0) })} />
        </label>
        <label className="field">
          <span>First wait (ms)</span>
          <input type="number" min={0} step={500} value={current.retryDelayMs} disabled={current.retries === 0} onChange={(e) => set({ retryDelayMs: num(e.target.value, 1000) })} />
        </label>
        <label className="field">
          <span>Backoff ×</span>
          <input type="number" min={1} max={10} step={0.5} value={current.backoffFactor} disabled={current.retries === 0} onChange={(e) => set({ backoffFactor: num(e.target.value, 2) })} />
        </label>
      </div>
      {current.retries > 0 && (
        <p className="muted small">
          Waits {Array.from({ length: Math.min(current.retries, 4) }, (_, i) => `${Math.round(current.retryDelayMs * current.backoffFactor ** i)} ms`).join(", ")}
          {current.retries > 4 ? ", …" : ""} between attempts. Errors that can&apos;t succeed on a retry (bad settings, HTTP 400/401/404) fail at once.
        </p>
      )}
      <label className="field">
        <span>After the last attempt</span>
        <select value={current.onError} onChange={(e) => set({ onError: e.target.value as "stop" | "branch" })}>
          <option value="stop">Stop the run (run fails)</option>
          <option value="branch">Continue on the &quot;error&quot; output</option>
        </select>
      </label>
    </fieldset>
  );
}

function Field({ field, value, onChange }: { field: FieldSpec; value: Json | undefined; onChange: (v: Json) => void }) {
  const label = (
    <span>
      {field.label}
      {field.help && <em className="muted small"> · {field.help}</em>}
    </span>
  );

  switch (field.type) {
    case "select":
      return (
        <label className="field">
          {label}
          <select value={String(value ?? field.options?.[0] ?? "")} onChange={(e) => onChange(e.target.value)}>
            {field.options?.map((o) => (
              <option key={o} value={o}>
                {field.optionLabels?.[o] ?? o}
              </option>
            ))}
          </select>
        </label>
      );
    case "number":
      return (
        <label className="field">
          {label}
          <input type="number" value={value == null ? "" : String(value)} onChange={(e) => onChange(e.target.value === "" ? null : Number(e.target.value))} />
        </label>
      );
    case "textarea":
    case "code":
      return (
        <label className="field">
          {label}
          <textarea
            className={field.type === "code" ? "mono" : undefined}
            rows={field.type === "code" ? 10 : 4}
            spellCheck={false}
            value={String(value ?? "")}
            onChange={(e) => onChange(e.target.value)}
          />
        </label>
      );
    case "json":
      return <JsonField label={label} value={value} onChange={onChange} />;
    case "keyvalue":
      return <KeyValueField label={label} value={value} onChange={onChange} />;
    default:
      return (
        <label className="field">
          {label}
          <input value={String(value ?? "")} placeholder={field.placeholder} onChange={(e) => onChange(e.target.value)} />
        </label>
      );
  }
}

/** Accepts JSON; anything that doesn't parse is kept as plain text (useful for HTTP bodies). */
function JsonField({ label, value, onChange }: { label: React.ReactNode; value: Json | undefined; onChange: (v: Json) => void }) {
  const [text, setText] = useState(() => (typeof value === "string" ? value : value === undefined ? "" : JSON.stringify(value, null, 2)));
  const [valid, setValid] = useState(true);
  return (
    <label className="field">
      {label}
      <textarea
        className="mono"
        rows={6}
        spellCheck={false}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          if (e.target.value.trim() === "") {
            setValid(true);
            return onChange(null);
          }
          try {
            onChange(JSON.parse(e.target.value) as Json);
            setValid(true);
          } catch {
            onChange(e.target.value);
            setValid(false);
          }
        }}
      />
      {!valid && <em className="muted small">Not valid JSON, so it will be used as plain text.</em>}
    </label>
  );
}

function KeyValueField({ label, value, onChange }: { label: React.ReactNode; value: Json | undefined; onChange: (v: Json) => void }) {
  const toRows = (v: Json | undefined) =>
    v && typeof v === "object" && !Array.isArray(v) ? Object.entries(v).map(([k, val]) => [k, typeof val === "string" ? val : JSON.stringify(val)] as [string, string]) : [];
  const [rows, setRows] = useState<[string, string][]>(() => toRows(value));
  useEffect(() => {
    if (rows.length === 0) setRows([["", ""]]);
  }, [rows.length]);

  const update = (next: [string, string][]) => {
    setRows(next);
    onChange(Object.fromEntries(next.filter(([k]) => k.trim() !== "")));
  };

  return (
    <div className="field">
      {label}
      {rows.map(([k, v], i) => (
        <div className="kv-row" key={i}>
          <input placeholder="key" value={k} onChange={(e) => update(rows.map((r, j) => (j === i ? [e.target.value, r[1]] : r)))} />
          <input placeholder="value or {{ template }}" value={v} onChange={(e) => update(rows.map((r, j) => (j === i ? [r[0], e.target.value] : r)))} />
          <button type="button" className="btn ghost" aria-label="Remove row" onClick={() => update(rows.filter((_, j) => j !== i))}>×</button>
        </div>
      ))}
      <button type="button" className="btn ghost small" onClick={() => setRows([...rows, ["", ""]])}>+ Add field</button>
    </div>
  );
}
