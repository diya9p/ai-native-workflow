import type { WorkflowDefinition, WorkflowEdge, WorkflowNode } from "../src";

let y = 0;
export function node(id: string, type: string, params: Record<string, unknown> = {}, name = id): WorkflowNode {
  y += 100;
  return { id, type, name, position: { x: 0, y }, params: params as WorkflowNode["params"] };
}

export function edge(source: string, target: string, sourceHandle?: string): WorkflowEdge {
  return { id: `${source}->${target}`, source, target, sourceHandle };
}

export function wf(nodes: WorkflowNode[], edges: WorkflowEdge[]): WorkflowDefinition {
  return { nodes, edges };
}
