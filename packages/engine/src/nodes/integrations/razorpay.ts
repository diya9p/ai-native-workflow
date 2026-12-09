import { NodeExecutionError } from "../../errors";
import type { NodeExecutor } from "../types";
import { toJson } from "../types";
import type { ApiResponse } from "./shared";
import { basicAuth, callApi, requireSecret, shortKey } from "./shared";

/** Rupees (what people type) to paise (what Razorpay wants). */
export function toPaise(amount: unknown): number {
  const n = typeof amount === "number" ? amount : Number(String(amount).replace(/[₹,\s]/g, ""));
  if (!Number.isFinite(n) || n <= 0) throw new NodeExecutionError(`"${String(amount)}" is not a valid amount`, undefined, { retryable: false });
  return Math.round(n * 100);
}

const clean = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== ""));

/**
 * Razorpay (use test-mode keys while building: rzp_test_...).
 *
 * - createPaymentLink: a hosted payment page to send by WhatsApp or SMS.
 *   reference_id is derived from the step's idempotency key. Razorpay
 *   refuses a second link with the same reference_id, so a retried or
 *   resumed step can never create two links: if the first attempt already
 *   created one, this node looks it up and returns it.
 * - refundPayment: full or partial refund of a captured payment. The receipt
 *   field carries the same key, for matching in the dashboard.
 * - fetchPayment: read a payment's status.
 */
export const razorpay: NodeExecutor = async ({ params, services, signal, idempotencyKey }) => {
  const keyId = requireSecret(services, "RAZORPAY_KEY_ID", "Razorpay");
  const secret = requireSecret(services, "RAZORPAY_KEY_SECRET", "Razorpay");
  const base = services.secrets.get("RAZORPAY_API_BASE") ?? "https://api.razorpay.com";
  const headers = { authorization: basicAuth(keyId, secret), "content-type": "application/json" };
  const call = (method: string, path: string, body?: unknown) =>
    callApi("Razorpay", `${base}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal });
  const mode = keyId.startsWith("rzp_live_") ? "live" : "test";

  switch (params.operation) {
    case "createPaymentLink": {
      const referenceId = shortKey(idempotencyKey, 40);
      const request = clean({
        amount: toPaise(params.amount),
        currency: String(params.currency || "INR"),
        description: String(params.description ?? "").slice(0, 2048) || undefined,
        reference_id: referenceId,
        customer: clean({ name: params.customerName, contact: params.customerPhone, email: params.customerEmail }),
        notify: { sms: false, email: false },
        notes: params.notes && Object.keys(params.notes as object).length ? params.notes : undefined,
        callback_url: params.callbackUrl || undefined,
        callback_method: params.callbackUrl ? "get" : undefined,
      });
      let res: ApiResponse;
      let reused = false;
      try {
        res = await call("POST", "/v1/payment_links", request);
      } catch (err) {
        // Already created by an earlier attempt of this same step: return that link.
        if (!(err instanceof NodeExecutionError && /reference_id/i.test(err.message))) throw err;
        const found = await call("GET", `/v1/payment_links?reference_id=${encodeURIComponent(referenceId)}`);
        const link = (found.data as { payment_links?: unknown[] }).payment_links?.[0];
        if (!link) throw err;
        res = { status: 200, data: link };
        reused = true;
      }
      const l = res.data as Record<string, unknown>;
      return {
        output: toJson({ id: l.id, url: l.short_url, status: l.status, amount: Number(l.amount) / 100, currency: l.currency, referenceId, reused, mode }),
      };
    }
    case "refundPayment": {
      const paymentId = String(params.paymentId ?? "").trim();
      if (!/^pay_\w+$/.test(paymentId)) throw new NodeExecutionError(`"${paymentId}" is not a Razorpay payment id (pay_...)`, undefined, { retryable: false });
      const res = await call(
        "POST",
        `/v1/payments/${paymentId}/refund`,
        clean({ amount: params.amount ? toPaise(params.amount) : undefined, receipt: shortKey(idempotencyKey, 40), notes: params.notes && Object.keys(params.notes as object).length ? params.notes : undefined }),
      );
      const r = res.data as Record<string, unknown>;
      return { output: toJson({ id: r.id, paymentId: r.payment_id, status: r.status, amount: Number(r.amount) / 100, currency: r.currency, mode }) };
    }
    case "fetchPayment": {
      const paymentId = String(params.paymentId ?? "").trim();
      const res = await call("GET", `/v1/payments/${encodeURIComponent(paymentId)}`);
      const p = res.data as Record<string, unknown>;
      return {
        output: toJson({ id: p.id, status: p.status, amount: Number(p.amount) / 100, currency: p.currency, method: p.method, email: p.email, contact: p.contact, mode }),
      };
    }
    default:
      throw new NodeExecutionError(`Unknown Razorpay operation "${String(params.operation)}"`, undefined, { retryable: false });
  }
};
