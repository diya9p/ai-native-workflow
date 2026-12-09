import { NodeExecutionError } from "../../errors";
import type { NodeExecutor } from "../types";
import { toJson } from "../types";
import { basicAuth, callApi, requireSecret } from "./shared";

/** "+91 98765-43210" or "whatsapp:+919876543210" -> "whatsapp:+919876543210". */
export function toWhatsAppAddress(raw: string): string {
  const s = raw.trim().replace(/^whatsapp:/i, "");
  const digits = s.replace(/[\s()-]/g, "");
  if (!/^\+[1-9]\d{6,14}$/.test(digits)) {
    throw new NodeExecutionError(`"${raw}" is not a phone number in international format, e.g. +919876543210`, undefined, { retryable: false });
  }
  return `whatsapp:${digits}`;
}

/**
 * Sends a WhatsApp message through Twilio's Messages API.
 *
 * Free-form text works inside the 24-hour window after the customer last
 * wrote to you (and in the Twilio Sandbox after they joined it). Outside that
 * window WhatsApp only allows approved templates: pass a Content SID and its
 * variables instead of a body.
 *
 * Retries: Twilio has no idempotency key for sending messages, so this node
 * only ever retries when Twilio says it did not accept the message (429 or
 * 5xx), which keeps duplicate messages unlikely.
 */
export const whatsappSend: NodeExecutor = async ({ params, services, signal }) => {
  const sid = requireSecret(services, "TWILIO_ACCOUNT_SID", "WhatsApp (Twilio)");
  const token = requireSecret(services, "TWILIO_AUTH_TOKEN", "WhatsApp (Twilio)");
  const from = requireSecret(services, "TWILIO_WHATSAPP_FROM", "WhatsApp sender number");
  const base = services.secrets.get("TWILIO_API_BASE") ?? "https://api.twilio.com";

  const form = new URLSearchParams({ From: toWhatsAppAddress(from), To: toWhatsAppAddress(String(params.to)) });
  const contentSid = String(params.contentSid ?? "").trim();
  if (contentSid) {
    form.set("ContentSid", contentSid);
    const vars = params.contentVariables;
    if (vars && typeof vars === "object" && Object.keys(vars).length > 0) form.set("ContentVariables", JSON.stringify(vars));
  } else {
    const body = String(params.body ?? "").trim();
    if (!body) throw new NodeExecutionError("Write a message, or set a Content SID to send a template", undefined, { retryable: false });
    form.set("Body", body.slice(0, 1600));
  }
  const mediaUrl = String(params.mediaUrl ?? "").trim();
  if (mediaUrl) form.set("MediaUrl", mediaUrl);

  const res = await callApi("Twilio", `${base}/2010-04-01/Accounts/${encodeURIComponent(sid)}/Messages.json`, {
    method: "POST",
    headers: { authorization: basicAuth(sid, token), "content-type": "application/x-www-form-urlencoded" },
    body: form.toString(),
    signal,
  });
  const m = res.data as Record<string, unknown>;
  return { output: toJson({ sid: m.sid, status: m.status, to: m.to, from: m.from, body: m.body ?? null }) };
};
