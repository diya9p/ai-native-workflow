"use client";

import { NODE_SPECS } from "@anw/engine/catalog";
import { Search } from "lucide-react";
import { useState } from "react";
import { categoryClass, nodeIcon } from "@/lib/nodeVisuals";

export const DRAG_MIME = "application/x-workflow-node";

/** Node types you can drag onto the canvas. */
export function Palette({ hasTrigger }: { hasTrigger: boolean }) {
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();
  const groups = (["Triggers", "Actions", "AI", "Integrations", "People"] as const)
    .map((title) => ({
      title,
      items: NODE_SPECS.filter((s) => s.category === title && (!q || `${s.label} ${s.description}`.toLowerCase().includes(q))),
    }))
    .filter((g) => g.items.length > 0);
  return (
    <aside className="palette">
      <div className="palette-search input-wrap">
        <Search size={14} className="input-icon" />
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search nodes" aria-label="Search nodes" />
      </div>
      {groups.length === 0 && <p className="muted small pad">No nodes match “{query}”.</p>}
      {groups.map((g) => (
        <section key={g.title} className="palette-group">
          <h3>{g.title}</h3>
          {g.title === "Triggers" && hasTrigger && <p className="muted small palette-note">One trigger per workflow. Delete the current one to swap.</p>}
          {g.items.map((spec) => {
            const disabled = spec.kind === "trigger" && hasTrigger;
            const Icon = nodeIcon(spec.type);
            return (
              <div
                key={spec.type}
                className={`palette-item ${categoryClass(spec.category)} ${disabled ? "disabled" : ""}`}
                draggable={!disabled}
                onDragStart={(e) => {
                  e.dataTransfer.setData(DRAG_MIME, spec.type);
                  e.dataTransfer.effectAllowed = "move";
                }}
                title={spec.description}
              >
                <span className="node-icon"><Icon size={15} /></span>
                <span className="palette-text">
                  <strong>{spec.label}</strong>
                  <span>{spec.description}</span>
                </span>
              </div>
            );
          })}
        </section>
      ))}
      <div className="hint">
        <strong>Tip</strong>
        <p>
          Drag a node onto the canvas, connect outputs to inputs, then click it to edit. Reference data with <code>{"{{ input.field }}"}</code>,{" "}
          <code>{"{{ trigger.body }}"}</code> or <code>{'{{ nodes["Node name"].field }}'}</code>.
        </p>
      </div>
    </aside>
  );
}
