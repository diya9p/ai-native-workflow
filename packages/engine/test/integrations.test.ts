import { createVerify, generateKeyPairSync } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { configuredIntegrations, executeWorkflow, findWorkflowIssues, secretsFromEnv } from "../src";
import { WORKFLOW_TEMPLATES } from "../src/templates";
import { toWhatsAppAddress } from "../src/nodes/integrations/whatsapp";
import { toPaise } from "../src/nodes/integrations/razorpay";
import { spreadsheetIdFrom } from "../src/nodes/integrations/sheets";
import { edge, node, wf } from "./helpers";

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const SHEET = "1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789";

interface Seen { method: string; path: string; auth?: string; body: string }
const seen: Seen[] = [];
const links = new Map<string, Record<string, unknown>>();
let twilioFails = 0;

/** One fake server playing Twilio, Razorpay, Google OAuth and Google Sheets. */
const server = createServer((req, res) => {
  let body = "";
  req.on("data", (d) => (body += d));
  req.on("end", () => {
    const url = new URL(req.url!, "http://x");
    seen.push({ method: req.method!, path: url.pathname + url.search, auth: req.headers.authorization, body });
    const json = (status: number, data: unknown) => {
      res.statusCode = status;
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify(data));
    };
    if (url.pathname.startsWith("/2010-04-01/Accounts/AC123/Messages.json")) {
      if (twilioFails-- > 0) return json(503, { message: "busy" });
      const f = new URLSearchParams(body);
      if (!f.get("To")?.startsWith("whatsapp:+")) return json(400, { code: 21211, message: "Invalid 'To' Phone Number" });
      return json(201, { sid: "SM1", status: "queued", to: f.get("To"), from: f.get("From"), body: f.get("Body") });
    }
    if (url.pathname === "/v1/payment_links" && req.method === "POST") {
      const r = JSON.parse(body);
      if (links.has(r.reference_id)) return json(400, { error: { code: "BAD_REQUEST_ERROR", description: "reference_id already exists" } });
      const link = { id: `plink_${links.size + 1}`, short_url: "https://rzp.io/i/abc", status: "created", amount: r.amount, currency: r.currency, reference_id: r.reference_id };
      links.set(r.reference_id, link);
      return json(200, link);
    }
    if (url.pathname === "/v1/payment_links" && req.method === "GET") {
      return json(200, { payment_links: [...links.values()].filter((l) => l.reference_id === url.searchParams.get("reference_id")) });
    }
    if (url.pathname === "/v1/payments/pay_9/refund") {
      const r = JSON.parse(body);
      return json(200, { id: "rfnd_1", payment_id: "pay_9", status: "processed", amount: r.amount ?? 49900, currency: "INR" });
    }
    if (url.pathname === "/token") {
      const assertion = new URLSearchParams(body).get("assertion")!;
      const [h, p, sig] = assertion.split(".");
      const ok = createVerify("RSA-SHA256").update(`${h}.${p}`).verify(publicKey, sig!, "base64url");
      const claims = JSON.parse(Buffer.from(p!, "base64url").toString());
      if (!ok || claims.scope !== "https://www.googleapis.com/auth/spreadsheets") return json(401, { error_description: "bad jwt" });
      return json(200, { access_token: "ya29.token", expires_in: 3600 });
    }
    if (url.pathname.startsWith(`/v4/spreadsheets/${SHEET}/values/`)) {
      if (req.headers.authorization !== "Bearer ya29.token") return json(401, { error: { message: "no auth" } });
      if (req.method === "POST") return json(200, { updates: { updatedRange: "Orders!A5:C5", updatedRows: 1 } });
      return json(200, { values: [["order", "amount"], ["ORD-1", "499"], ["ORD-2"]] });
    }
    if (url.pathname.startsWith("/v4/spreadsheets/")) return json(403, { error: { message: "The caller does not have permission" } });
    json(404, { message: "not found" });
  });
});

let base = "";
let secrets: ReturnType<typeof secretsFromEnv>;
beforeAll(async () => {
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  secrets = secretsFromEnv({
    TWILIO_ACCOUNT_SID: "AC123",
    TWILIO_AUTH_TOKEN: "tok",
    TWILIO_WHATSAPP_FROM: "+14155238886",
    TWILIO_API_BASE: base,
    RAZORPAY_KEY_ID: "rzp_test_abc",
    RAZORPAY_KEY_SECRET: "sec",
    RAZORPAY_API_BASE: base,
    GOOGLE_SERVICE_ACCOUNT_JSON: Buffer.from(
      JSON.stringify({ client_email: "bot@proj.iam.gserviceaccount.com", private_key: privateKey.export({ type: "pkcs8", format: "pem" }) }),
    ).toString("base64"),
    GOOGLE_TOKEN_URL: `${base}/token`,
    GOOGLE_SHEETS_API_BASE: base,
    DATABASE_URL: "postgres://must-not-leak",
  });
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

const run = (nodes: ReturnType<typeof node>[], opts: { runId?: string; sleep?: () => Promise<void> } = {}) =>
  executeWorkflow(
    wf([node("t", "trigger.manual"), ...nodes], nodes.map((n, i) => edge(i === 0 ? "t" : nodes[i - 1]!.id, n.id))),
    { triggerPayload: { phone: "+91 98765 43210", name: "Asha", amount: "499.50", orderId: "ORD-1" }, services: { secrets }, runId: opts.runId ?? "run-1", sleep: opts.sleep },
  );

describe("secrets", () => {
  it("only exposes the allowed names", () => {
    expect(secrets.get("DATABASE_URL" as never)).toBeUndefined();
    expect(configuredIntegrations(secrets)).toEqual({ whatsapp: true, razorpay: true, sheets: true });
  });

  it("fails clearly, without retrying, when a key is missing", async () => {
    const result = await executeWorkflow(wf([node("t", "trigger.manual"), node("w", "whatsapp.send", { to: "+919876543210", body: "hi" })], [edge("t", "w")]), {
      triggerPayload: {},
    });
    expect(result.error).toMatch(/Set TWILIO_ACCOUNT_SID in the server environment/);
  });
});

describe("WhatsApp (Twilio)", () => {
  it("normalises numbers", () => {
    expect(toWhatsAppAddress("+91 98765-43210")).toBe("whatsapp:+919876543210");
    expect(toWhatsAppAddress("whatsapp:+14155238886")).toBe("whatsapp:+14155238886");
    expect(() => toWhatsAppAddress("98765")).toThrow(/international format/);
  });

  it("sends a templated message and retries when Twilio is busy", async () => {
    twilioFails = 1;
    const n = { ...node("w", "whatsapp.send", { to: "{{ trigger.phone }}", body: "Hi {{ trigger.name }}, order {{ trigger.orderId }} confirmed" }), settings: { retries: 2 } };
    const result = await run([n], { sleep: async () => {} });
    expect(result.status).toBe("success");
    expect(result.output).toMatchObject({ sid: "SM1", to: "whatsapp:+919876543210", body: "Hi Asha, order ORD-1 confirmed" });
    const call = seen.filter((s) => s.path.includes("Messages.json")).at(-1)!;
    expect(call.auth).toBe(`Basic ${Buffer.from("AC123:tok").toString("base64")}`);
    expect(new URLSearchParams(call.body).get("From")).toBe("whatsapp:+14155238886");
  });

  it("sends a template by Content SID", async () => {
    await run([node("w", "whatsapp.send", { to: "+919876543210", contentSid: "HX123", contentVariables: { "1": "{{ trigger.name }}" } })]);
    const form = new URLSearchParams(seen.filter((s) => s.path.includes("Messages.json")).at(-1)!.body);
    expect(form.get("ContentSid")).toBe("HX123");
    expect(form.get("ContentVariables")).toBe('{"1":"Asha"}');
    expect(form.get("Body")).toBeNull();
  });
});

describe("Razorpay", () => {
  it("converts rupees to paise", () => {
    expect(toPaise("₹1,299.50")).toBe(129950);
    expect(() => toPaise("abc")).toThrow();
  });

  it("creates a payment link once, even when the step runs again", async () => {
    const n = node("p", "razorpay.payments", { operation: "createPaymentLink", amount: "{{ trigger.amount }}", description: "Order {{ trigger.orderId }}", customerPhone: "{{ trigger.phone }}" });
    const first = await run([n], { runId: "run-link" });
    expect(first.output).toMatchObject({ id: "plink_1", url: "https://rzp.io/i/abc", amount: 499.5, reused: false, mode: "test" });
    const sent = JSON.parse(seen.filter((s) => s.path === "/v1/payment_links").at(-1)!.body);
    expect(sent).toMatchObject({ amount: 49950, currency: "INR", description: "Order ORD-1" });
    expect(sent.reference_id.length).toBeLessThanOrEqual(40);

    // Same run and step again (a retry or a resume after a crash): no second link.
    const again = await run([n], { runId: "run-link" });
    expect(again.output).toMatchObject({ id: "plink_1", reused: true });
    expect(links.size).toBe(1);
  });

  it("refunds part of a payment", async () => {
    const result = await run([node("r", "razorpay.payments", { operation: "refundPayment", paymentId: "pay_9", amount: "100" })]);
    expect(result.output).toMatchObject({ id: "rfnd_1", status: "processed", amount: 100 });
  });

  it("rejects a bad payment id without calling Razorpay", async () => {
    const before = seen.length;
    const result = await run([node("r", "razorpay.payments", { operation: "refundPayment", paymentId: "order_1" })]);
    expect(result.error).toMatch(/not a Razorpay payment id/);
    expect(seen.length).toBe(before);
  });
});

describe("Google Sheets", () => {
  it("parses sheet URLs", () => {
    expect(spreadsheetIdFrom(`https://docs.google.com/spreadsheets/d/${SHEET}/edit#gid=0`)).toBe(SHEET);
  });

  it("signs in with the service account and appends a row", async () => {
    const result = await run([node("s", "sheets.rows", { operation: "appendRow", spreadsheet: SHEET, range: "Orders!A:C", row: ["{{ trigger.orderId }}", "{{ trigger.amount }}", { a: 1 }] })]);
    expect(result.status).toBe("success");
    expect(result.output).toMatchObject({ updatedRange: "Orders!A5:C5", updatedRows: 1 });
    const append = seen.filter((s) => s.path.includes(":append")).at(-1)!;
    expect(append.path).toContain("valueInputOption=USER_ENTERED");
    expect(JSON.parse(append.body)).toEqual({ values: [["ORD-1", "499.50", '{"a":1}']] });
  });

  it("reads rows as objects keyed by the header", async () => {
    const result = await run([node("s", "sheets.rows", { operation: "readRows", spreadsheet: SHEET, range: "Orders" })]);
    expect(result.output).toEqual({ rows: [{ order: "ORD-1", amount: "499" }, { order: "ORD-2", amount: "" }], count: 2 });
    expect(seen.filter((s) => s.path === "/token")).toHaveLength(1); // token cached
  });

  it("says which email to share the sheet with on a 403", async () => {
    const result = await run([node("s", "sheets.rows", { operation: "readRows", spreadsheet: "1ZZZZZZZZZZZZZZZZZZZZZZZZZZZZ" })]);
    expect(result.error).toMatch(/Share the sheet with bot@proj.iam.gserviceaccount.com/);
  });
});

describe("templates", () => {
  it("are all valid workflows", () => {
    for (const t of WORKFLOW_TEMPLATES) expect(findWorkflowIssues(t.definition), t.id).toEqual([]);
  });

  it("order → payment link → WhatsApp runs end to end", async () => {
    const t = WORKFLOW_TEMPLATES.find((x) => x.id === "payment-link-whatsapp")!;
    const result = await executeWorkflow(t.definition, {
      triggerPayload: { orderId: "T-42", amount: 250, name: "Ravi", phone: "+919811122233" },
      services: { secrets },
      runId: "tpl-run-1",
    });
    expect(result.status).toBe("success");
    expect(result.output).toMatchObject({ to: "whatsapp:+919811122233", body: expect.stringContaining("https://rzp.io/i/abc") });
    expect(result.output).toMatchObject({ body: expect.stringContaining("₹250") });
  });

  it("Razorpay webhook → receipt + sheet row runs end to end", async () => {
    const t = WORKFLOW_TEMPLATES.find((x) => x.id === "razorpay-receipt")!;
    const def = structuredClone(t.definition);
    def.nodes.find((n) => n.id === "log")!.params.spreadsheet = SHEET;
    const event = {
      event: "payment.captured",
      payload: { payment: { entity: { id: "pay_77", amount: 49950, contact: "+919800011122", email: "a@b.in", method: "upi", created_at: 1_765_000_000 } } },
    };
    const result = await executeWorkflow(def, { triggerPayload: { method: "POST", headers: {}, query: {}, body: event }, services: { secrets }, runId: "tpl-run-2" });
    expect(result.status).toBe("success");
    const receipt = result.steps.find((s) => s.nodeId === "receipt")!;
    expect(receipt.output).toMatchObject({ body: "Payment received: ₹499.50 (ref pay_77). Thank you!" });
    const append = seen.filter((s) => s.method === "POST" && s.path.includes(":append")).at(-1)!;
    expect(JSON.parse(append.body).values[0]).toEqual([new Date(1_765_000_000_000).toISOString(), "pay_77", "499.50", "+919800011122", "upi"]);

    // Other events (e.g. payment.failed) take the false branch: nothing is sent.
    const other = await executeWorkflow(def, { triggerPayload: { body: { ...event, event: "payment.failed" } }, services: { secrets }, runId: "tpl-run-3" });
    expect(other.steps.find((s) => s.nodeId === "receipt")?.status ?? "skipped").toBe("skipped");
  });
});
