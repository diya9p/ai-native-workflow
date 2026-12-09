/**
 * Ready-made workflows for the "Start from a template" list on the home page.
 *
 * Each one is a normal WorkflowDefinition, so it is saved and run exactly like
 * a workflow drawn by hand. They double as the demo script (docs/demo.md).
 * Browser-safe: no Node.js imports.
 */
import { DEFAULT_MODEL } from "./llm/models";
import type { WorkflowDefinition } from "./types";

export interface WorkflowTemplate {
  id: string;
  name: string;
  description: string;
  /** Integrations the template needs, so the home page can say what to set up first. */
  needs: Array<"whatsapp" | "razorpay" | "sheets" | "llm">;
  definition: WorkflowDefinition;
}

const SHEET_PLACEHOLDER = "https://docs.google.com/spreadsheets/d/YOUR_SHEET_ID/edit";

const paymentLinkOnWhatsApp: WorkflowTemplate = {
  id: "payment-link-whatsapp",
  name: "Order → Razorpay payment link → WhatsApp",
  description: "Creates a Razorpay payment link for an order and sends it to the customer on WhatsApp. Safe to retry: the same run never creates two links.",
  needs: ["razorpay", "whatsapp"],
  definition: {
    nodes: [
      {
        id: "trigger",
        type: "trigger.manual",
        name: "New order",
        position: { x: 60, y: 160 },
        params: { samplePayload: { orderId: "A-1001", amount: 499, name: "Asha", phone: "+919876543210" } },
      },
      {
        id: "link",
        type: "razorpay.payments",
        name: "Create payment link",
        position: { x: 340, y: 160 },
        params: {
          operation: "createPaymentLink",
          amount: "{{ trigger.amount }}",
          description: "Order {{ trigger.orderId }}",
          customerName: "{{ trigger.name }}",
          customerPhone: "{{ trigger.phone }}",
          customerEmail: "",
          callbackUrl: "",
          paymentId: "",
          notes: { orderId: "{{ trigger.orderId }}" },
        },
        settings: { retries: 2, retryDelayMs: 1000, backoffFactor: 2 },
      },
      {
        id: "send",
        type: "whatsapp.send",
        name: "Send link on WhatsApp",
        position: { x: 620, y: 160 },
        params: {
          to: "{{ trigger.phone }}",
          body: "Hi {{ trigger.name }}, here is your payment link for order {{ trigger.orderId }} (₹{{ input.amount }}): {{ input.url }}",
          mediaUrl: "",
          contentSid: "",
          contentVariables: {},
        },
        settings: { retries: 2, retryDelayMs: 2000, backoffFactor: 2 },
      },
    ],
    edges: [
      { id: "e1", source: "trigger", target: "link", sourceHandle: "main" },
      { id: "e2", source: "link", target: "send", sourceHandle: "main" },
    ],
  },
};

const paymentReceipt: WorkflowTemplate = {
  id: "razorpay-receipt",
  name: "Razorpay payment → WhatsApp receipt + Sheets log",
  description:
    "Listens for Razorpay payment webhooks (signature checked, duplicates ignored), sends the customer a WhatsApp receipt and adds a row to a Google Sheet.",
  needs: ["razorpay", "whatsapp", "sheets"],
  definition: {
    nodes: [
      {
        id: "trigger",
        type: "trigger.webhook",
        name: "Razorpay webhook",
        position: { x: 40, y: 180 },
        params: { method: "POST", responseMode: "async", verify: "razorpay" },
      },
      {
        id: "captured",
        type: "logic.condition",
        name: "Payment captured?",
        position: { x: 300, y: 180 },
        params: { left: "{{ trigger.body.event }}", operator: "equals", right: "payment.captured" },
      },
      {
        id: "format",
        type: "data.code",
        name: "Format payment",
        position: { x: 560, y: 120 },
        params: {
          code: [
            "// Razorpay sends amounts in paise; show rupees.",
            "const p = trigger.body.payload.payment.entity;",
            "return {",
            "  paymentId: p.id,",
            "  amount: (p.amount / 100).toFixed(2),",
            "  phone: p.contact,",
            "  email: p.email,",
            "  method: p.method,",
            "  paidAt: new Date(p.created_at * 1000).toISOString(),",
            "};",
          ].join("\n"),
        },
      },
      {
        id: "receipt",
        type: "whatsapp.send",
        name: "WhatsApp receipt",
        position: { x: 840, y: 40 },
        params: {
          to: "{{ input.phone }}",
          body: "Payment received: ₹{{ input.amount }} (ref {{ input.paymentId }}). Thank you!",
          mediaUrl: "",
          contentSid: "",
          contentVariables: {},
        },
        settings: { retries: 3, retryDelayMs: 2000, backoffFactor: 2 },
      },
      {
        id: "log",
        type: "sheets.rows",
        name: "Log to sheet",
        position: { x: 840, y: 220 },
        params: {
          operation: "appendRow",
          spreadsheet: SHEET_PLACEHOLDER,
          range: "Sheet1!A:E",
          row: ["{{ input.paidAt }}", "{{ input.paymentId }}", "{{ input.amount }}", "{{ input.phone }}", "{{ input.method }}"],
          firstRowIsHeader: "true",
        },
        settings: { retries: 3, retryDelayMs: 2000, backoffFactor: 2 },
      },
    ],
    edges: [
      { id: "e1", source: "trigger", target: "captured", sourceHandle: "main" },
      { id: "e2", source: "captured", target: "format", sourceHandle: "true" },
      { id: "e3", source: "format", target: "receipt", sourceHandle: "main" },
      { id: "e4", source: "format", target: "log", sourceHandle: "main" },
    ],
  },
};

const whatsappSupport: WorkflowTemplate = {
  id: "whatsapp-ai-support",
  name: "WhatsApp support with AI triage and approval",
  description:
    "An incoming WhatsApp message is classified by an LLM. Routine questions get the AI's reply at once; urgent or refund requests wait for a person to approve the reply.",
  needs: ["whatsapp", "llm"],
  definition: {
    nodes: [
      {
        id: "trigger",
        type: "trigger.webhook",
        name: "Incoming WhatsApp",
        position: { x: 40, y: 200 },
        params: { method: "POST", responseMode: "async", verify: "twilio" },
      },
      {
        id: "triage",
        type: "ai.llm",
        name: "Triage message",
        position: { x: 300, y: 200 },
        params: {
          model: DEFAULT_MODEL,
          system:
            "You are the support assistant for a small Indian online store. Reply in the customer's language, in at most 3 short sentences. Never promise a refund.",
          prompt:
            'Customer message: "{{ trigger.body.Body }}"\n\nReturn JSON: {"category": "order_status" | "refund" | "complaint" | "other", "urgent": true or false, "reply": "your reply to the customer"}. Set urgent to true for refunds, complaints or anything angry.',
          outputFormat: "json",
          maxTokens: 400,
        },
        settings: { retries: 2, retryDelayMs: 1000, backoffFactor: 2 },
      },
      {
        id: "urgent",
        type: "logic.condition",
        name: "Needs a person?",
        position: { x: 560, y: 200 },
        params: { left: "{{ input.urgent }}", operator: "equals", right: "true" },
      },
      {
        id: "approve",
        type: "human.approval",
        name: "Approve reply",
        position: { x: 820, y: 80 },
        params: {
          title: "Send this reply to {{ trigger.body.From }}?",
          details: '{{ nodes["Triage message"] }}',
        },
      },
      {
        id: "send-approved",
        type: "whatsapp.send",
        name: "Send approved reply",
        position: { x: 1080, y: 80 },
        params: { to: "{{ trigger.body.From }}", body: '{{ nodes["Triage message"].reply }}', mediaUrl: "", contentSid: "", contentVariables: {} },
        settings: { retries: 2, retryDelayMs: 2000, backoffFactor: 2 },
      },
      {
        id: "send-auto",
        type: "whatsapp.send",
        name: "Send AI reply",
        position: { x: 820, y: 320 },
        params: { to: "{{ trigger.body.From }}", body: '{{ nodes["Triage message"].reply }}', mediaUrl: "", contentSid: "", contentVariables: {} },
        settings: { retries: 2, retryDelayMs: 2000, backoffFactor: 2 },
      },
    ],
    edges: [
      { id: "e1", source: "trigger", target: "triage", sourceHandle: "main" },
      { id: "e2", source: "triage", target: "urgent", sourceHandle: "main" },
      { id: "e3", source: "urgent", target: "approve", sourceHandle: "true" },
      { id: "e4", source: "approve", target: "send-approved", sourceHandle: "approved" },
      { id: "e5", source: "urgent", target: "send-auto", sourceHandle: "false" },
    ],
  },
};

export const WORKFLOW_TEMPLATES: WorkflowTemplate[] = [paymentLinkOnWhatsApp, paymentReceipt, whatsappSupport];
