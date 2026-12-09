# Demo script (about 5 minutes)

A walkthrough for showing the project live, for example in an interview. Each part shows one of the three ideas: reliability, AI-native, India-first integrations.

## Before you start

- Keys set as described in [integrations.md](integrations.md): Twilio Sandbox, Razorpay test keys, a Google service account, and one LLM key.
- Your phone has joined the Twilio Sandbox in the last 3 days (send the `join` code again to be safe).
- A Google Sheet shared with the service account, with headers `Paid at | Payment id | Amount | Phone | Method`.
- On Render's free plan: open the editor and `<API URL>/api/health` 5 minutes early so the services are awake.

## 1. Payment link on WhatsApp (1 minute)

1. Home page → **Order → Razorpay payment link → WhatsApp**. The pills show which integrations are set up.
2. Open **New order** and put your own phone number in the test payload. Press **Run**.
3. Your phone gets a WhatsApp message with a Razorpay link. In the Runs tab, open each step: the request, the response and the time it took are all logged.

Talking point: the payment link uses `reference_id` derived from the run and step, so a retry or a worker crash can never create a second link for the same order. The step output says `reused: true` when that happened.

## 2. Payment webhook → receipt + sheet (1.5 minutes)

1. Home → **Razorpay payment → WhatsApp receipt + Sheets log**. Paste your sheet URL into **Log to sheet**, turn the workflow **Active**, and copy the webhook URL from the trigger.
2. In Razorpay (Test Mode) that URL is already set as the webhook with `payment.captured` (see integrations.md).
3. Pay the link from part 1 with Razorpay's test card or UPI. Within seconds: a WhatsApp receipt arrives and a row appears in the sheet.

Talking points:
- The trigger checks Razorpay's HMAC signature on the raw body, so a forged request gets 401.
- Razorpay retries webhooks; the API stores the event id and a repeat returns the first run instead of sending a second receipt.
- The WhatsApp and Sheets steps have 3 retries with backoff. Show the *When this step fails* section.

## 3. AI triage with a human in the loop (1.5 minutes)

1. Home → **WhatsApp support with AI triage and approval**. Turn it **Active** and set its webhook URL as the Sandbox's *When a message comes in*.
2. From your phone send "Where is my order 1042?". An AI reply comes back on its own.
3. Send "I want a refund, the product is broken". The run pauses at **Approve reply**. Show it in the Runs tab, approve it, and the reply arrives.
4. Point at the LLM step's tokens and cost, and the run total.

Talking points: the LLM returns JSON, a plain Condition node routes it, and anything risky waits for a person. Open the **Evals** tab on the triage step to show how prompt changes are tested before they ship.

## 4. Reliability under failure (1 minute)

1. In the receipt workflow, break the sheet URL and run it again (or replay the last run). The step retries, then fails.
2. Fix the URL, open the failed run and press **Retry from where it stopped**. The new run reuses the steps that already worked (no second WhatsApp message) and only re-runs the sheet step.

## Wrap-up lines

- "Every step is persisted, so runs survive crashes, can be replayed from any step and are debuggable after the fact."
- "Integrations are built for the Indian market: WhatsApp, UPI-ready Razorpay links, Sheets, all safe to retry."
- "Any workflow can be exposed as an MCP tool, so an AI assistant can call it" (🔌 MCP button).
