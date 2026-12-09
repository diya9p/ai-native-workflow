import { createHash, createHmac, timingSafeEqual } from "node:crypto";

/**
 * Checks that a webhook really came from the service it claims to be from.
 * Without this, anyone who learns a webhook URL could fake "payment
 * captured" events or WhatsApp messages.
 */

function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/**
 * Twilio: HMAC-SHA1 with the Auth Token over the full URL Twilio called,
 * followed by every form field name and value, sorted by name; base64.
 * For JSON bodies Twilio instead adds bodySHA256 to the URL and signs the URL alone.
 */
export function twilioSignature(authToken: string, url: string, form: Record<string, string>): string {
  const data = url + Object.keys(form).sort().map((k) => k + form[k]).join("");
  return createHmac("sha1", authToken).update(data, "utf8").digest("base64");
}

export function verifyTwilio(authToken: string, url: string, rawBody: string, contentType: string, signature: string | undefined): boolean {
  if (!signature) return false;
  const u = new URL(url);
  if (u.searchParams.has("bodySHA256")) {
    const hash = createHash("sha256").update(rawBody).digest("hex");
    if (!safeEqual(hash, u.searchParams.get("bodySHA256")!)) return false;
    return safeEqual(twilioSignature(authToken, url, {}), signature);
  }
  const form = contentType.includes("application/x-www-form-urlencoded") ? Object.fromEntries(new URLSearchParams(rawBody)) : {};
  return safeEqual(twilioSignature(authToken, url, form), signature);
}

/** Razorpay: hex HMAC-SHA256 of the raw body with the webhook secret. The body must not be re-serialised first. */
export function razorpaySignature(secret: string, rawBody: string): string {
  return createHmac("sha256", secret).update(rawBody, "utf8").digest("hex");
}

export function verifyRazorpay(secret: string, rawBody: string, signature: string | undefined): boolean {
  return !!signature && safeEqual(razorpaySignature(secret, rawBody), signature);
}

/**
 * Providers retry deliveries, so the same event can arrive twice. These
 * headers identify a delivery; a second request with the same value does not
 * start a second run.
 */
export function deliveryId(headers: Record<string, string | string[] | undefined>): string | undefined {
  for (const name of ["x-razorpay-event-id", "i-twilio-idempotency-token", "idempotency-key"]) {
    const v = headers[name];
    if (typeof v === "string" && v.trim()) return `${name}:${v.trim()}`.slice(0, 200);
  }
  return undefined;
}
