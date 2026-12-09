# Setting up the integrations

WhatsApp (Twilio), Razorpay and Google Sheets each need keys. This page shows where to get them and where to put them.

**The one rule:** keys go only in environment variables, either your local `.env` file (git-ignored) or your host's secret settings (Render: *Environment*). Never paste them into chat, issues, commits or screenshots. If a key does leak, rotate it in the provider's dashboard right away.

Each integration is optional. A node whose keys are missing fails with a message naming the variable to set, and the editor shows "not set up on the server yet" on that node. After you change env vars, restart the API (`docker compose up -d` or redeploy).

| Integration | Variables | Costs money? |
| --- | --- | --- |
| WhatsApp | `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_WHATSAPP_FROM` | Sandbox is free on a trial account |
| Razorpay | `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` | Test mode moves no real money |
| Google Sheets | `GOOGLE_SERVICE_ACCOUNT_JSON` | Free |

## Receiving webhooks on your laptop

Twilio and Razorpay must reach your API over the internet. Locally, open a tunnel to port 4000, for example `cloudflared tunnel --url http://localhost:4000` or `ngrok http 4000`. Put the https address it prints in `PUBLIC_API_URL` (Twilio signs the exact URL it calls, so the API has to know its public address), then restart the API. On Render, `PUBLIC_API_URL` is your API service's URL.

The webhook URL for a workflow is `<PUBLIC_API_URL>/webhooks/<workflowId>`; the Webhook trigger node shows it. The workflow must be **Active**.

## WhatsApp via Twilio (Sandbox)

1. Sign up at twilio.com (a trial account is enough).
2. In the Console go to **Messaging → Try it out → Send a WhatsApp message**. That is the WhatsApp Sandbox.
3. From your own phone, send the `join <two-words>` code shown there to the sandbox number (+1 415 523 8886). Only phones that joined can send and receive sandbox messages, and a join lasts 3 days, so send the code again before a demo.
4. On the Console home page, copy the **Account SID** and **Auth Token** into your environment:
   ```
   TWILIO_ACCOUNT_SID=AC...
   TWILIO_AUTH_TOKEN=...
   TWILIO_WHATSAPP_FROM=+14155238886
   ```
   If you shared a Twilio token anywhere before, rotate it first (Console → Account → API keys & tokens) and use only the new one.
5. To receive messages: in **Sandbox settings**, set **When a message comes in** to your workflow's webhook URL, method POST. In the editor, set the Webhook trigger's **Verify sender** to *Twilio signature*. The message text arrives as `{{ trigger.body.Body }}` and the sender as `{{ trigger.body.From }}`.

Free-form messages work in the sandbox and, in production, within 24 hours of the customer's last message. Outside that window WhatsApp needs an approved template: put its Content SID (`HX...`) in the node's *Template Content SID* field and fill the variables.

## Razorpay (test mode)

1. Sign up at razorpay.com and stay in **Test Mode** (toggle at the top of the dashboard). Test mode needs no KYC and moves no money.
2. **Account & Settings → API Keys → Generate Test Key.** Copy both values into your environment. The secret is shown once.
   ```
   RAZORPAY_KEY_ID=rzp_test_...
   RAZORPAY_KEY_SECRET=...
   ```
   The node reports `mode: "test"` for `rzp_test_` keys. Don't use `rzp_live_` keys for the demo.
3. To receive payment events: **Account & Settings → Webhooks → Add New Webhook**. URL: your workflow's webhook URL. **Secret:** make up a long random string, type it there and put the same value in `RAZORPAY_WEBHOOK_SECRET`. Tick `payment.captured` (and any other events you want).
4. In the editor, set the Webhook trigger's **Verify sender** to *Razorpay signature*. Razorpay retries deliveries, so the API ignores repeats of the same `x-razorpay-event-id` and returns the first run.

To pay a test payment link, open it and use Razorpay's test card or test UPI details from their docs ("Test card details").

## Google Sheets (service account)

A service account is a robot Google user. The server signs in as it, and you share a sheet with it like you would with a colleague.

1. In console.cloud.google.com, create a project (or pick one).
2. **APIs & Services → Library →** enable **Google Sheets API**.
3. **IAM & Admin → Service Accounts → Create service account.** No roles are needed.
4. Open it, **Keys → Add key → Create new key → JSON.** A `.json` file downloads. Keep it out of the repo.
5. Put the file's contents in `GOOGLE_SERVICE_ACCOUNT_JSON`, either as one line of JSON or base64 (easier in `.env` files):
   ```bash
   base64 -w0 key.json      # macOS: base64 -i key.json
   ```
6. Open your Google Sheet, press **Share** and add the service account's email (`...@...iam.gserviceaccount.com`, it is in the JSON file as `client_email`) as **Editor**. Without this the node fails with "Share the sheet with ...".
7. In the node, paste the sheet's URL and a range such as `Sheet1!A:E`.

## Checking it worked

`GET /api/integrations` (or the coloured pills on the home page templates) shows which integrations have keys. It returns only true/false, never the values.
