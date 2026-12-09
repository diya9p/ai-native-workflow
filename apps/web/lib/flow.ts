import type { Json, WorkflowDefinition } from "@anw/engine";
import type { Edge, Node } from "@xyflow/react";

/** What each canvas node carries. Mirrors WorkflowNode minus id/position. */
export type StepNodeData = {
  nodeType: string;
  name: string;
  params: Record<string, Json>;
};

export type StepNode = Node<StepNodeData, "step">;

/** Saved JSON -> React Flow state. */
export function toFlow(def: WorkflowDefinition): { nodes: StepNode[]; edges: Edge[] } {
  return {
    nodes: def.nodes.map((n) => ({
      id: n.id,
      type: "step",
      position: n.position,
      data: { nodeType: n.type, name: n.name, params: n.params },
    })),
    edges: def.edges.map((e) => ({
      id: e.id,
      source: e.source,
      target: e.target,
      sourceHandle: e.sourceHandle ?? "main",
      label: e.sourceHandle && e.sourceHandle !== "main" ? e.sourceHandle : undefined,
    })),
  };
}

/** React Flow state -> saved JSON. The canvas is just a view of this. */
export function toDefinition(nodes: StepNode[], edges: Edge[]): WorkflowDefinition {
  return {
    nodes: nodes.map((n) => ({
      id: n.id,
      type: n.data.nodeType,
      name: n.data.name,
      position: { x: Math.round(n.position.x), y: Math.round(n.position.y) },
      params: n.data.params,
    })),
    edges: edges.map((e) => ({
      id: e.id,
      source: e.source,
      target: e.target,
      sourceHandle: e.sourceHandle ?? "main",
    })),
  };
}

export function newId(prefix: string): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 9)}`;
}
