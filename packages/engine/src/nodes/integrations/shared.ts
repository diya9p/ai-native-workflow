import { createHash } from "node:crypto";
import { NodeExecutionError } from "../../errors";
import type { SecretName } from "../../secrets";
import { isRetryableStatus } from "../http";
import type { NodeServices } from "../types";

/** Reads a secret or fails the step with a message that says which variable to set. Not retryable. */
export function requireSecret(services: NodeServices, name: SecretName, what: string): string {
  const value = services.secrets.get(name);
  if (!value) {
    throw new NodeExecutionError(`${what} is not configured. Set ${name} in the server environment (see docs/integrations.md).`, undefined, {
      retryable: false,
    });
  }
  return value;
}

/** A short, stable id derived from the step's idempotency key, for APIs with length limits. */
export function shortKey(idempotencyKey: string, length = 32): string {
  return createHash("sha256").update(idempotencyKey).digest("base64url").slice(0, length);
}

export interface ApiResponse {
  status: number;
  data: unknown;
}

/**
 * fetch with a timeout, JSON parsing and the same retry rules as the HTTP
 * node: timeouts, 429 and 5xx can be retried; other 4xx cannot.
 * Error messages name the service and include its own error text, but never
 * the request headers (they carry credentials).
 */
export async function callApi(
  service: string,
  url: string,
  init: { method: string; headers: Record<string, string>; body?: string; signal: AbortSignal; timeoutMs?: number },
): Promise<ApiResponse> {
  const timeout = AbortSignal.timeout(init.timeoutMs ?? 20_000);
  let res: Response;
  try {
    res = await fetch(url, { method: init.method, headers: init.headers, body: init.body, signal: AbortSignal.any([init.signal, timeout]) });
  } catch (err) {
    if (timeout.aborted) throw new NodeExecutionError(`${service} did not answer in time`);
    throw new NodeExecutionError(`Could not reach ${service}: ${(err as Error).message}`);
  }
  const text = await res.text();
  let data: unknown = text;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    // keep text
  }
  if (!res.ok) {
    throw new NodeExecutionError(`${service} returned HTTP ${res.status}: ${errorText(data)}`, { status: res.status, body: data as never }, {
      retryable: isRetryableStatus(res.status),
    });
  }
  return { status: res.status, data };
}

/** Pulls a readable message out of the error formats of Twilio, Razorpay and Google. */
export function errorText(data: unknown): string {
  if (data && typeof data === "object") {
    const d = data as Record<string, any>;
    return String(d.message ?? d.error?.description ?? d.error?.message ?? d.error_description ?? JSON.stringify(d)).slice(0, 300);
  }
  return String(data ?? "").slice(0, 300);
}

export const basicAuth = (user: string, pass: string) => `Basic ${Buffer.from(`${user}:${pass}`).toString("base64")}`;
