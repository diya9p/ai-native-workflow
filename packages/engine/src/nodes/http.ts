import { NodeExecutionError } from "../errors";
import type { NodeExecutor } from "./types";
import { toJson } from "./types";

/** Status codes where the same request may work later: timeouts, rate limits, server errors. */
export function isRetryableStatus(status: number): boolean {
  return status === 408 || status === 425 || status === 429 || status >= 500;
}

const UNSAFE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

export const httpRequest: NodeExecutor = async ({ params, signal, idempotencyKey }) => {
  const method = String(params.method ?? "GET");
  const url = String(params.url ?? "");
  const headers: Record<string, string> = { ...(params.headers as Record<string, string>) };
  const timeoutMs = Number(params.timeoutMs ?? 15_000);

  try {
    new URL(url);
  } catch {
    throw new NodeExecutionError(`"${url}" is not a valid URL`, undefined, { retryable: false });
  }

  // Writes may run twice (retry, or resume after a worker crash). Sending the
  // same Idempotency-Key both times lets APIs that support it (Stripe,
  // Razorpay-style APIs and many others) apply the write only once.
  if (
    UNSAFE_METHODS.has(method) &&
    params.sendIdempotencyKey !== false &&
    !Object.keys(headers).some((h) => h.toLowerCase() === "idempotency-key")
  ) {
    headers["Idempotency-Key"] = idempotencyKey;
  }

  let body: string | undefined;
  if (params.body !== undefined && params.body !== null && params.body !== "" && method !== "GET") {
    if (typeof params.body === "string") {
      body = params.body;
    } else {
      body = JSON.stringify(params.body);
      if (!Object.keys(headers).some((h) => h.toLowerCase() === "content-type")) {
        headers["content-type"] = "application/json";
      }
    }
  }

  const timeout = AbortSignal.timeout(timeoutMs);
  let res: Response;
  try {
    res = await fetch(url, { method, headers, body, signal: AbortSignal.any([signal, timeout]) });
  } catch (err) {
    if (timeout.aborted) throw new NodeExecutionError(`Request timed out after ${timeoutMs} ms`);
    throw new NodeExecutionError(`Request failed: ${(err as Error).message}`);
  }

  const text = await res.text();
  let parsed: unknown = text;
  if ((res.headers.get("content-type") ?? "").includes("json")) {
    try {
      parsed = JSON.parse(text);
    } catch {
      // Keep raw text when the server lies about JSON.
    }
  }

  const output = toJson({
    status: res.status,
    ok: res.ok,
    headers: Object.fromEntries(res.headers.entries()),
    body: parsed,
  });

  if (!res.ok && params.failOnHttpError !== false) {
    throw new NodeExecutionError(`HTTP ${res.status} from ${method} ${url}`, output, {
      retryable: isRetryableStatus(res.status),
    });
  }
  return { output };
};
