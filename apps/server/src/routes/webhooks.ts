import type { Json } from "@anw/engine";
import { findTrigger } from "@anw/engine";
import { eq } from "drizzle-orm";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { config } from "../config";
import type { Db } from "../db/client";
import { runs } from "../db/schema";
import { getRunEvents } from "../queue";
import { getWorkflow, startRun } from "../runs";
import { deliveryId, verifyRazorpay, verifyTwilio } from "../webhook-security";
import { idParams } from "./schemas";

// Never pass these on to workflow data: they can carry credentials.
const DROP_HEADERS = new Set(["authorization", "cookie", "proxy-authorization", "x-twilio-signature", "x-razorpay-signature"]);

/** JSON and form bodies become objects; anything else stays text. Signatures are checked on the raw text. */
function parseBody(raw: string, contentType: string): unknown {
  if (raw === "") return null;
  if (contentType.includes("json")) {
    try {
      return JSON.parse(raw);
    } catch {
      return raw;
    }
  }
  if (contentType.includes("application/x-www-form-urlencoded")) return Object.fromEntries(new URLSearchParams(raw));
  return raw;
}

function payloadFrom(req: FastifyRequest, body: unknown): Json {
  const headers = Object.fromEntries(
    Object.entries(req.headers)
      .filter(([k]) => !DROP_HEADERS.has(k))
      .map(([k, v]) => [k, Array.isArray(v) ? v.join(", ") : (v ?? "")]),
  );
  return JSON.parse(
    JSON.stringify({ method: req.method, headers, query: req.query ?? {}, body: body ?? null, receivedAt: new Date().toISOString() }),
  ) as Json;
}

/** The URL the caller used, as Twilio signed it. PUBLIC_API_URL wins over proxy headers. */
function publicUrl(req: FastifyRequest): string {
  if (config.publicApiUrl) return config.publicApiUrl + req.url;
  const proto = String(req.headers["x-forwarded-proto"] ?? req.protocol).split(",")[0]!.trim();
  const host = String(req.headers["x-forwarded-host"] ?? req.headers.host);
  return `${proto}://${host}${req.url}`;
}

/**
 * Public entry point: /webhooks/<workflowId>.
 *
 * async mode ("webhook"): store the run, answer 202 with the runId at once.
 *   The caller (e.g. Razorpay, Twilio) gets a fast reply and the work happens
 *   in the worker.
 * sync mode ("HTTP trigger"): wait for the run and answer with its output, so
 *   a workflow can act as a small API endpoint. If it takes longer than
 *   WEBHOOK_SYNC_TIMEOUT_MS we fall back to 202 + runId.
 *
 * Phase 4 adds, per trigger:
 *  - verify: "twilio" | "razorpay" checks the provider's signature over the
 *    raw body and rejects anything unsigned (401);
 *  - delivery ids (x-razorpay-event-id, i-twilio-idempotency-token,
 *    idempotency-key) make redelivered events start only one run.
 */
export async function webhookRoutes(app: FastifyInstance, { db }: { db: Db }) {
  // In this plugin only: keep every body as raw text, so signatures can be
  // checked on exactly the bytes the provider signed.
  app.removeAllContentTypeParsers();
  app.addContentTypeParser("*", { parseAs: "string" }, (_req, body, done) => done(null, body));

  app.all("/webhooks/:id", async (req, reply) => {
    const parsed = idParams.safeParse(req.params);
    if (!parsed.success) return reply.code(404).send({ error: "Unknown webhook" });

    const workflow = await getWorkflow(db, parsed.data.id);
    const trigger = workflow && findTrigger(workflow.definition);
    if (!workflow || !workflow.active || trigger?.type !== "trigger.webhook") {
      return reply.code(404).send({ error: "Unknown or inactive webhook" });
    }

    const method = String(trigger.params.method ?? "POST");
    if (method !== "ANY" && method !== req.method) {
      return reply.code(405).send({ error: `This webhook accepts ${method}` });
    }

    const raw = typeof req.body === "string" ? req.body : "";
    const contentType = String(req.headers["content-type"] ?? "");
    const verify = String(trigger.params.verify ?? "none");
    if (verify === "twilio") {
      if (!config.twilioAuthToken) return reply.code(500).send({ error: "Set TWILIO_AUTH_TOKEN on the server to verify Twilio webhooks" });
      if (!verifyTwilio(config.twilioAuthToken, publicUrl(req), raw, contentType, req.headers["x-twilio-signature"] as string | undefined)) {
        return reply.code(401).send({ error: "Invalid Twilio signature" });
      }
    }
    if (verify === "razorpay") {
      if (!config.razorpayWebhookSecret) return reply.code(500).send({ error: "Set RAZORPAY_WEBHOOK_SECRET on the server to verify Razorpay webhooks" });
      if (!verifyRazorpay(config.razorpayWebhookSecret, raw, req.headers["x-razorpay-signature"] as string | undefined)) {
        return reply.code(401).send({ error: "Invalid Razorpay signature" });
      }
    }

    const { run, job, duplicate } = await startRun(db, workflow, "webhook", payloadFrom(req, parseBody(raw, contentType)), {
      dedupeKey: deliveryId(req.headers),
    });

    // Twilio expects TwiML. An empty <Response/> means "no automatic reply";
    // the workflow answers with a WhatsApp node instead.
    if (verify === "twilio") return reply.code(200).type("text/xml").send("<Response></Response>");
    if (duplicate) return reply.code(200).send({ runId: run.id, status: run.status, duplicate: true });
    if (trigger.params.responseMode !== "sync" || !job) {
      return reply.code(202).send({ runId: run.id, status: "queued" });
    }

    try {
      await job.waitUntilFinished(getRunEvents(), config.webhookSyncTimeoutMs);
    } catch {
      // Either the run failed or we timed out waiting; the run row says which.
    }
    const [done] = await db.select().from(runs).where(eq(runs.id, run.id));
    if (done?.status === "success") return reply.code(200).send(done.output);
    if (done?.status === "failed" || done?.status === "cancelled") return reply.code(500).send({ runId: run.id, error: done.error });
    // Still running, or paused on a human approval.
    return reply.code(202).send({ runId: run.id, status: done?.status ?? "queued" });
  });
}
