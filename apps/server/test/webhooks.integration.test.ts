/**
 * Signed webhooks (Twilio, Razorpay) and duplicate deliveries, end to end
 * against real Postgres and Redis. Runs only when RUN_INTEGRATION=1.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { razorpaySignature, twilioSignature } from "../src/webhook-security";

const enabled = process.env.RUN_INTEGRATION === "1";

// Test-only values, set before the server's config module is loaded.
process.env.TWILIO_AUTH_TOKEN = "test-twilio-token";
process.env.RAZORPAY_WEBHOOK_SECRET = "test-razorpay-secret";
process.env.PUBLIC_API_URL = "https://anw.example.com";

describe.skipIf(!enabled)("signed webhooks (integration)", async () => {
  const { buildApp } = await import("../src/app");
  const { db, pool } = await import("../src/db/client");
  const { closeQueues } = await import("../src/queue");
  const { closeEvents } = await import("../src/events");
  const { createRunWorker } = await import("../src/run-worker");

  let app: Awaited<ReturnType<typeof buildApp>>;
  let runWorker: ReturnType<typeof createRunWorker>;

  beforeAll(async () => {
    app = await buildApp({ db, logger: false });
    runWorker = createRunWorker(db, 5);
  });
  afterAll(async () => {
    await runWorker.close();
    await app.close();
    await closeQueues();
    await closeEvents();
    await pool.end();
  });

  async function activeWebhook(name: string, verify: string, next: { type: string; params: Record<string, unknown> }) {
    const definition = {
      nodes: [
        { id: "w", type: "trigger.webhook", name: "Incoming", position: { x: 0, y: 0 }, params: { method: "POST", responseMode: "async", verify } },
        { id: "n", type: next.type, name: "Next", position: { x: 0, y: 100 }, params: next.params },
      ],
      edges: [{ id: "e", source: "w", target: "n" }],
    };
    const created = (await app.inject({ method: "POST", url: "/api/workflows", payload: { name, definition } })).json();
    expect(created.issues).toEqual([]);
    await app.inject({ method: "POST", url: `/api/workflows/${created.id}/activate`, payload: { active: true } });
    return created.id as string;
  }

  async function finished(runId: string) {
    for (let i = 0; i < 50; i++) {
      const run = (await app.inject({ method: "GET", url: `/api/runs/${runId}` })).json();
      if (["success", "failed"].includes(run.status)) return run;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error("run did not finish");
  }

  it("accepts a correctly signed Twilio WhatsApp message and answers with TwiML", async () => {
    const id = await activeWebhook("Incoming WhatsApp", "twilio", { type: "data.transform", params: { fields: { from: "{{ input.body.From }}", text: "{{ input.body.Body }}" } } });
    const form = { From: "whatsapp:+919876543210", Body: "Where is my order?", MessageSid: "SM1" };
    const body = new URLSearchParams(form).toString();
    const url = `/webhooks/${id}`;
    const signature = twilioSignature("test-twilio-token", `https://anw.example.com${url}`, form);

    const bad = await app.inject({ method: "POST", url, payload: body, headers: { "content-type": "application/x-www-form-urlencoded", "x-twilio-signature": "nope" } });
    expect(bad.statusCode).toBe(401);
    const tampered = await app.inject({
      method: "POST",
      url,
      payload: body.replace("order", "refund"),
      headers: { "content-type": "application/x-www-form-urlencoded", "x-twilio-signature": signature },
    });
    expect(tampered.statusCode).toBe(401);

    const ok = await app.inject({ method: "POST", url, payload: body, headers: { "content-type": "application/x-www-form-urlencoded", "x-twilio-signature": signature } });
    expect(ok.statusCode).toBe(200);
    expect(ok.headers["content-type"]).toContain("text/xml");
    expect(ok.body).toBe("<Response></Response>");

    const runs = (await app.inject({ method: "GET", url: `/api/workflows/${id}/runs` })).json();
    const run = await finished(runs[0].id);
    expect(run.output).toEqual({ from: "whatsapp:+919876543210", text: "Where is my order?" });
    expect(run.triggerPayload.headers["x-twilio-signature"]).toBeUndefined();
  });

  it("verifies Razorpay events on the raw body and runs each event only once", async () => {
    const id = await activeWebhook("Payment captured", "razorpay", { type: "data.transform", params: { fields: { payment: "{{ input.body.payload.payment.entity.id }}" } } });
    // Key order and spacing matter: the signature covers these exact bytes.
    const body = '{"event":"payment.captured",  "payload":{"payment":{"entity":{"id":"pay_123","amount":49900}}}}';
    const headers = { "content-type": "application/json", "x-razorpay-signature": razorpaySignature("test-razorpay-secret", body), "x-razorpay-event-id": "evt_1" };

    expect((await app.inject({ method: "POST", url: `/webhooks/${id}`, payload: body, headers: { ...headers, "x-razorpay-signature": "0".repeat(64) } })).statusCode).toBe(401);

    const first = await app.inject({ method: "POST", url: `/webhooks/${id}`, payload: body, headers });
    expect(first.statusCode).toBe(202);
    const again = await app.inject({ method: "POST", url: `/webhooks/${id}`, payload: body, headers });
    expect(again.statusCode).toBe(200);
    expect(again.json()).toMatchObject({ runId: first.json().runId, duplicate: true });

    const run = await finished(first.json().runId);
    expect(run.output).toEqual({ payment: "pay_123" });
    const runs = (await app.inject({ method: "GET", url: `/api/workflows/${id}/runs` })).json();
    expect(runs).toHaveLength(1);
  });

  it("keeps plain JSON webhooks working and reports integration status", async () => {
    const id = await activeWebhook("Plain", "none", { type: "data.transform", params: { fields: { n: "{{ input.body.n }}" } } });
    const res = await app.inject({ method: "POST", url: `/webhooks/${id}`, payload: { n: 7 } });
    expect(res.statusCode).toBe(202);
    expect((await finished(res.json().runId)).output).toEqual({ n: 7 });

    const status = (await app.inject({ method: "GET", url: "/api/integrations" })).json();
    expect(status).toMatchObject({ verifyTwilio: true, verifyRazorpay: true, publicApiUrl: "https://anw.example.com" });
    expect(JSON.stringify(status)).not.toContain("test-twilio-token");
  });

  it("guards the editor API with EDITOR_PASSWORD, but not webhooks or health", async () => {
    const { config } = await import("../src/config");
    const id = await activeWebhook("Guarded", "none", { type: "data.transform", params: { fields: { ok: "yes" } } });
    config.editorPassword = "demo-pass";
    try {
      expect((await app.inject({ method: "GET", url: "/api/workflows" })).statusCode).toBe(401);
      expect((await app.inject({ method: "GET", url: "/api/workflows", headers: { authorization: "Bearer wrong" } })).statusCode).toBe(401);
      expect((await app.inject({ method: "GET", url: "/api/workflows", headers: { authorization: "Bearer demo-pass" } })).statusCode).toBe(200);
      expect((await app.inject({ method: "GET", url: "/api/integrations?access_token=demo-pass" })).statusCode).toBe(200);
      expect((await app.inject({ method: "GET", url: "/api/health" })).statusCode).toBe(200);
      expect((await app.inject({ method: "POST", url: `/webhooks/${id}`, payload: {} })).statusCode).toBe(202);
    } finally {
      config.editorPassword = undefined;
    }
  });
});
