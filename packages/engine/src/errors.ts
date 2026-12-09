export class WorkflowValidationError extends Error {
  constructor(public readonly issues: string[]) {
    super(`Invalid workflow: ${issues.join("; ")}`);
    this.name = "WorkflowValidationError";
  }
}

/**
 * Thrown by a node to fail its step. The message is shown in the run log.
 *
 * `retryable: false` tells the executor that trying again cannot help (bad
 * settings, HTTP 400/401/404...), so it fails at once instead of retrying.
 */
export class NodeExecutionError extends Error {
  public readonly retryable: boolean;
  constructor(message: string, public readonly details?: unknown, options: { retryable?: boolean } = {}) {
    super(message);
    this.name = "NodeExecutionError";
    this.retryable = options.retryable ?? true;
  }
}
