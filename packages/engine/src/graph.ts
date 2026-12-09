import { getNodeSpec, nodeOutputs, nodeSettingsSchema } from "./catalog";
import { WorkflowValidationError } from "./errors";
import type { WorkflowDefinition, WorkflowNode } from "./types";

/**
 * Returns the problems with a workflow, or [] if it can run.
 * Rules: exactly one trigger, known node types, unique names, edges point at
 * real nodes and real output handles, no cycles, settings match the schema.
 */
export function findWorkflowIssues(def: WorkflowDefinition): string[] {
  const issues: string[] = [];
  const ids = new Set<string>();
  const names = new Set<string>();

  for (const node of def.nodes) {
    if (ids.has(node.id)) issues.push(`Duplicate node id "${node.id}"`);
    ids.add(node.id);
    if (names.has(node.name)) issues.push(`Two nodes are named "${node.name}"`);
    names.add(node.name);

    const spec = getNodeSpec(node.type);
    if (!spec) {
      issues.push(`Node "${node.name}" has unknown type "${node.type}"`);
      continue;
    }
    const parsed = spec.params.safeParse(node.params);
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        issues.push(`Node "${node.name}": ${issue.path.join(".") || "params"} ${issue.message}`);
      }
    }
    if (node.settings !== undefined) {
      if (spec.kind === "trigger") {
        issues.push(`Trigger "${node.name}" cannot have retry or error settings`);
      } else {
        const settings = nodeSettingsSchema.safeParse(node.settings);
        if (!settings.success) {
          for (const issue of settings.error.issues) {
            issues.push(`Node "${node.name}": settings.${issue.path.join(".")} ${issue.message}`);
          }
        }
      }
    }
  }

  const triggers = def.nodes.filter((n) => getNodeSpec(n.type)?.kind === "trigger");
  if (triggers.length === 0) issues.push("Add a trigger node");
  if (triggers.length > 1) issues.push("A workflow can have only one trigger");

  for (const edge of def.edges) {
    const source = def.nodes.find((n) => n.id === edge.source);
    const target = def.nodes.find((n) => n.id === edge.target);
    if (!source || !target) {
      issues.push(`Edge "${edge.id}" points at a missing node`);
      continue;
    }
    const handle = edge.sourceHandle ?? "main";
    if (getNodeSpec(source.type) && !nodeOutputs(source).includes(handle)) {
      issues.push(
        handle === "error"
          ? `"${source.name}" has an error output connected, but its On error setting is not "branch"`
          : `Edge from "${source.name}" uses unknown output "${handle}"`,
      );
    }
    if (getNodeSpec(target.type)?.kind === "trigger") {
      issues.push(`Trigger "${target.name}" cannot have incoming edges`);
    }
  }

  if (issues.length === 0) {
    try {
      topologicalOrder(def);
    } catch (err) {
      issues.push((err as Error).message);
    }
  }
  return issues;
}

export function assertValidWorkflow(def: WorkflowDefinition): void {
  const issues = findWorkflowIssues(def);
  if (issues.length > 0) throw new WorkflowValidationError(issues);
}

/**
 * Kahn's algorithm. Ties are broken by canvas position (top-to-bottom, then
 * left-to-right) so the run order is deterministic and matches what users see.
 * Determinism matters for phase 3: a resumed run must make the same choices.
 */
export function topologicalOrder(def: WorkflowDefinition): WorkflowNode[] {
  const inDegree = new Map<string, number>(def.nodes.map((n) => [n.id, 0]));
  for (const e of def.edges) inDegree.set(e.target, (inDegree.get(e.target) ?? 0) + 1);

  const byPosition = (a: WorkflowNode, b: WorkflowNode) =>
    a.position.y - b.position.y || a.position.x - b.position.x || a.id.localeCompare(b.id);

  const ready = def.nodes.filter((n) => inDegree.get(n.id) === 0).sort(byPosition);
  const order: WorkflowNode[] = [];

  while (ready.length > 0) {
    const node = ready.shift()!;
    order.push(node);
    for (const e of def.edges.filter((edge) => edge.source === node.id)) {
      const left = (inDegree.get(e.target) ?? 0) - 1;
      inDegree.set(e.target, left);
      if (left === 0) {
        const target = def.nodes.find((n) => n.id === e.target);
        if (target) {
          ready.push(target);
          ready.sort(byPosition);
        }
      }
    }
  }

  if (order.length !== def.nodes.length) {
    throw new Error("The workflow has a loop. Workflows must flow one way (no cycles).");
  }
  return order;
}

/** The node itself and every node reachable from it. Replaying from a node re-runs exactly these. */
export function descendantsOf(def: WorkflowDefinition, nodeId: string): Set<string> {
  const seen = new Set<string>([nodeId]);
  const stack = [nodeId];
  while (stack.length > 0) {
    const id = stack.pop()!;
    for (const e of def.edges) {
      if (e.source === id && !seen.has(e.target)) {
        seen.add(e.target);
        stack.push(e.target);
      }
    }
  }
  return seen;
}

export function findTrigger(def: WorkflowDefinition): WorkflowNode | undefined {
  return def.nodes.find((n) => getNodeSpec(n.type)?.kind === "trigger");
}
