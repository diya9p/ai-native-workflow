"use client";

import type { Json } from "@anw/engine";
import type { FieldSpec } from "@anw/engine/catalog";
import { getNodeSpec } from "@anw/engine/catalog";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import type { StepNode } from "@/lib/flow";

interface Props {
  node: StepNode;
  workflowId: string;
  onChange: (patch: { name?: string; params?: Record<string, Json> }) => void;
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

      <button className="btn danger" onClick={onDelete}>Delete node</button>
    </div>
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
