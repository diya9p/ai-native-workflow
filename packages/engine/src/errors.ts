export class WorkflowValidationError extends Error {
  constructor(public readonly issues: string[]) {
    super(`Invalid workflow: ${issues.join("; ")}`);
    this.name = "WorkflowValidationError";
  }
}

/** Thrown by a node to fail its step. The message is shown in the run log. */
export class NodeExecutionError extends Error {
  constructor(message: string, public readonly details?: unknown) {
    super(message);
    this.name = "NodeExecutionError";
  }
}
