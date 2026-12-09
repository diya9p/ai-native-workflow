"use client";

import { NODE_SPECS } from "@anw/engine/catalog";

export const DRAG_MIME = "application/x-workflow-node";

/** Node types you can drag onto the canvas. */
export function Palette({ hasTrigger }: { hasTrigger: boolean }) {
  const groups = [
    { title: "Triggers", items: NODE_SPECS.filter((s) => s.kind === "trigger") },
    { title: "Actions", items: NODE_SPECS.filter((s) => s.kind === "action") },
  ];
  return (
    <aside className="palette">
      {groups.map((g) => (
        <section key={g.title}>
          <h3>{g.title}</h3>
          {g.title === "Triggers" && hasTrigger && <p className="muted small">One trigger per workflow. Delete the current one to swap.</p>}
          {g.items.map((spec) => {
            const disabled = spec.kind === "trigger" && hasTrigger;
            return (
              <div
                key={spec.type}
                className={`palette-item ${disabled ? "disabled" : ""}`}
                draggable={!disabled}
                onDragStart={(e) => {
                  e.dataTransfer.setData(DRAG_MIME, spec.type);
                  e.dataTransfer.effectAllowed = "move";
                }}
                title={spec.description}
              >
                <strong>{spec.label}</strong>
                <span>{spec.description}</span>
              </div>
            );
          })}
        </section>
      ))}
      <p className="muted small hint">
        Drag onto the canvas, connect outputs to inputs, then click a node to edit it. Reference data with
        {" {{ input.field }}"}, {"{{ trigger.body }}"} or {'{{ nodes["Node name"].field }}'}.
      </p>
    </aside>
  );
}
