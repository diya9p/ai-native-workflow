import type { WorkflowDefinition } from "./types";

/**
 * Simple left-to-right layered layout: a node's column is its longest
 * distance from a root; rows are assigned in order within each column.
 * Used for AI-generated workflows, whose positions are not trustworthy.
 */
export function autoLayout(def: WorkflowDefinition): WorkflowDefinition {
  const depth = new Map<string, number>();
  const incoming = new Map<string, string[]>();
  for (const e of def.edges) incoming.set(e.target, [...(incoming.get(e.target) ?? []), e.source]);

  const visit = (id: string, seen: Set<string>): number => {
    if (depth.has(id)) return depth.get(id)!;
    if (seen.has(id)) return 0; // cycle guard; validation reports cycles separately
    seen.add(id);
    const parents = incoming.get(id) ?? [];
    const d = parents.length === 0 ? 0 : Math.max(...parents.map((p) => visit(p, seen))) + 1;
    depth.set(id, d);
    return d;
  };
  def.nodes.forEach((n) => visit(n.id, new Set()));

  const rowsUsed = new Map<number, number>();
  return {
    edges: def.edges,
    nodes: def.nodes.map((n) => {
      const col = depth.get(n.id) ?? 0;
      const row = rowsUsed.get(col) ?? 0;
      rowsUsed.set(col, row + 1);
      return { ...n, position: { x: 80 + col * 300, y: 80 + row * 140 } };
    }),
  };
}
