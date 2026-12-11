# ai-native-workflow

AI-native visual workflow automation with durable runs. Think n8n or Zapier, built around three ideas:

1. **Reliability first.** Every run and every step is stored. Steps retry with backoff, failures can branch, writes carry idempotency keys, runs resume after a worker crash instead of starting over, and any run can be replayed from any step.
2. **AI-native.** Describe a workflow in English, LLM and agent nodes with cost per step, human approval steps, evals for every AI step, and any workflow callable by AI apps as an MCP tool.
3. **India-first integrations.** WhatsApp via Twilio, Razorpay payment links and refunds, and Google Sheets, with signed webhooks and duplicate protection built in.

**Deploy your own:** [render.yaml](render.yaml) sets up the whole stack on Render's free plan ([guide](docs/deploy.md)). **Demo script:** [docs/demo.md](docs/demo.md).

![Editor with a run log](docs/editor.png)

## Status

| Phase | Scope | State |
| --- | --- | --- |
| 1. Core | Canvas editor, workflow engine, manual / webhook / schedule triggers, HTTP / transform / code / condition nodes, run logs | Done |
| 2. AI-native | Describe a workflow in English, LLM and AI agent nodes, human approval steps, token and cost tracking per step | Done, including evals per AI step and MCP export |
| 3. Reliability | Retries with backoff, error branches, idempotency keys, replay from any step, cancel, crash recovery, live run streaming | Done |
| 4. Integrations and launch | WhatsApp (Twilio), Razorpay, Google Sheets, signed webhooks, templates, Render deploy, editor password | **This release** |

## Quick start (Docker)

Needs Docker with Compose v2.

```bash
cp .env.example .env        # optional, defaults work
docker compose up --build
```

Then open http://localhost:3000, start from a template or create a workflow, drag nodes from the left, connect them and press **Run**.

| Service | URL / port | What it is |
| --- | --- | --- |
| web | http://localhost:3000 | Next.js editor |
| api | http://localhost:4000 | Fastify REST API and webhook receiver |
| worker | n/a | BullMQ worker that executes runs (scale with `--scale worker=3`) |
| postgres | 5432 | Workflows, runs and the step log |
| redis | 6379 | Job queue and cron schedules |

## Local development (without building images)

Needs Node 22+ and pnpm 10 (`corepack enable`).

```bash
pnpm install
docker compose up -d postgres redis     # just the databases
cp .env.example .env
pnpm --filter @anw/server migrate       # create tables
pnpm dev                                # web on :3000, api on :4000, worker
```

## Try it

**Manual run:** a new workflow starts with a Manual trigger. Its test payload is in the node settings. Press Run, then open the Runs tab to see each step's input, output and timing. The canvas colours each node by its result.

**Templates:** the home page offers three ready-made workflows: *Order → Razorpay payment link → WhatsApp*, *Razorpay payment → WhatsApp receipt + Sheets log* and *WhatsApp support with AI triage and approval*. Each shows which integrations it needs and whether the server has keys for them.

![Workflow templates](docs/templates.png)

**WhatsApp, Razorpay and Google Sheets:** set the keys as described in [docs/integrations.md](docs/integrations.md) (Twilio Sandbox, Razorpay test mode and a Google service account are all free). Keys live only in env vars; the editor only learns whether each integration is set up (`GET /api/integrations`). The Webhook trigger's **Verify sender** setting checks Twilio's or Razorpay's signature and refuses anything unsigned, and repeated deliveries of the same event start only one run.

![Razorpay receipt workflow with WhatsApp and Sheets steps](docs/integrations.png)

**Webhook / HTTP trigger:** use a Webhook trigger, turn the workflow **Active**, then:

```bash
curl -X POST http://localhost:4000/webhooks/<workflowId> \
  -H 'content-type: application/json' -d '{"amount": 499}'
```

`async` mode answers `202 {"runId": ...}` at once (good for payment or messaging webhooks). `sync` mode waits and answers with the last node's output, so a workflow can act as a small API.

**Schedule:** use a Schedule trigger with a cron expression (time zone defaults to `Asia/Kolkata`) and turn the workflow Active.

**Describe it in English:** press **✨ Generate** in the editor and write something like *"When a payment over ₹5,000 arrives by webhook, ask a manager to approve, then post it to Slack."* The AI drafts the graph, the same validator used for hand-drawn workflows checks it (and sends problems back to the model to fix, up to 3 tries), and you review it before saving.

![Generated workflow](docs/generate.png)

**Human approval:** add a *Human approval* node. When a run reaches it, the run pauses. Approve or reject it in the Runs tab (or `POST /api/runs/:runId/approvals/:nodeId`), and the run continues down the `approved` or `rejected` branch. `GET /api/approvals` lists everything waiting.

![Run waiting for approval](docs/approval.png)

**AI nodes and cost:** set any of `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY`, `GROQ_API_KEY`, `MOONSHOT_API_KEY` (Kimi) or `OPENROUTER_API_KEY` in `.env`. Gemini, Groq and OpenRouter have free tiers. Models are written `provider:model`, for example `groq:openai/gpt-oss-120b`; the picker lists common ones and accepts any other model id. The *LLM* node sends a templated prompt (text or JSON output). The *AI agent* node works towards a task by calling HTTP tools you define on the node. Every AI step records tokens and an estimated cost, and each run shows its total.

**Whose AI key pays:** each user gets a small number of free AI calls a day on the server's keys (`AI_FREE_DAILY_CALLS`, default 20). Under *AI keys and usage* (user menu), users can add their own key for any of the six providers; calls to that provider then use their key with no daily limit. Keys are encrypted with AES-256-GCM using `KEY_ENCRYPTION_SECRET`.

**Retries and error branches:** every action node has a *When this step fails* section. Set retries (waits grow by the backoff factor, capped at 5 minutes), and choose whether a final failure stops the run or continues on the node's red `error` output, which receives `{ error, details, attempts }`. Errors that cannot succeed on a retry (bad settings, HTTP 400/401/404) fail at once.

**Idempotency keys:** HTTP `POST/PUT/PATCH/DELETE` requests send `Idempotency-Key: <runId>:<nodeId>`. The key is the same on every retry and after a crash, so an API that supports it (most payment APIs do) applies the write once.

**Replay, retry and cancel:** in the Runs tab, open a step of a finished run and press **Replay from here**. That starts a new run that reuses every step before it (no API calls, no LLM spend) and runs that step and everything after it again. **Retry from where it stopped** does the same from the failed or cancelled step. **Cancel run** stops a run that is queued, waiting or running. Old runs are never changed. API: `POST /api/runs/:id/replay {fromNodeId?}`, `POST /api/runs/:id/cancel`.

![Replay from a step](docs/replay.png)

**Evals for AI steps:** select an LLM or AI agent step and open the **Evals** tab. Add test cases (an input plus checks: contains, does not contain, regex, field equals, max cost, max time, or an AI judge with a plain-English rubric), or press **Save as eval case** on that step in any run to capture real traffic. **Run evals** runs the step against every case and shows the pass rate, the cost and what failed. Each eval run keeps a snapshot of the step's model and prompt, so the history shows which change helped. The judge uses the step's own model unless the check names another.

![Evals for an AI step](docs/evals.png)

**Use a workflow as an MCP tool:** press **🔌 MCP** in the editor, give the tool a name, a description and a JSON Schema for its arguments, and turn the workflow Active. AI apps that speak MCP (Claude, ChatGPT, IDE agents) connected to `http://localhost:4000/mcp` (Streamable HTTP) then see it as a tool. A call starts a normal run with the arguments as the trigger payload (under `body` for a Webhook trigger) and returns the run's output. Set `MCP_TOKEN` and clients must send `Authorization: Bearer <token>`.

```json
{ "mcpServers": { "workflows": { "type": "http", "url": "http://localhost:4000/mcp", "headers": { "Authorization": "Bearer <MCP_TOKEN>" } } } }
```

![Workflow exported as an MCP tool](docs/mcp.png)

**Live updates:** the run panel follows the selected run over server-sent events (`GET /api/runs/:id/events`), so steps and retries appear as they happen.

**Templates:** any text setting can pull data from earlier steps:

```
{{ input.body.amount }}              output of the node connected to this one
{{ trigger.query.page }}             what started the run
{{ nodes["Fetch user"].body.email }} output of any earlier node, by name
```

## Nodes

| Node | What it does |
| --- | --- |
| Manual trigger | Starts a run from the editor or `POST /api/workflows/:id/run` |
| Webhook / HTTP trigger | Starts a run from `ANY /webhooks/:id`, async or sync |
| Schedule | Starts a run on a cron schedule |
| HTTP request | Calls any API; parses JSON; can fail or continue on 4xx/5xx; sends an idempotency key on writes |
| Transform | Builds a new object from templates, no code |
| Code | Short synchronous JavaScript with a 1 second limit |
| Condition | Sends data down a `true` or `false` branch; the other branch is skipped |
| LLM | One prompt to Claude or GPT models; text or JSON output; tokens and cost recorded |
| AI agent | Model + your HTTP tools in a loop (max rounds configurable); returns the answer and a tool-call trace |
| Human approval | Pauses the run until someone approves or rejects; continues on `approved` / `rejected` |
| WhatsApp (Twilio) | Sends a WhatsApp message (text, media or an approved template); retries when Twilio is busy |
| Razorpay | Creates a payment link (never twice for the same step), refunds or fetches a payment; amounts in rupees |
| Google Sheets | Adds a row or reads rows (as objects when the first row is a header) via a service account |

## Repository layout

```
packages/engine   Graph model, validation, templates, node implementations, executor. No DB or queue code.
apps/server       Fastify API, webhook route, BullMQ worker, Drizzle schema and migrations.
apps/web          Next.js + React Flow editor and run log.
docs/             Architecture, integrations setup, deploy guide, demo script.
render.yaml       Render Blueprint (one-click deploy).
```

## Tests

```bash
pnpm test                    # engine unit tests (integration tests skip without RUN_INTEGRATION=1)
pnpm typecheck

# API + worker against real Postgres and Redis:
docker compose up -d postgres redis
pnpm --filter @anw/server migrate
RUN_INTEGRATION=1 pnpm --filter @anw/server test
```

## How it works

See [docs/architecture.md](docs/architecture.md) for the design and the reasoning behind it.

## Security notes

- Secrets live in environment variables only (`.env` is git-ignored; see `.env.example`). Nothing secret is committed.
- Webhook payloads drop `Authorization` and `Cookie` headers before they are stored.
- The Code node uses `node:vm` with a time limit. That isolates variables but is not a hard security boundary, which is fine for a self-hosted, single-team tool. A multi-tenant version should move it to a separate sandboxed process.
- The AI agent can only call the HTTP tools listed on its node; tool responses are truncated before going back to the model.
- LLM costs are estimates from the list prices in `packages/engine/src/llm/models.ts`; check your provider's billing for exact numbers.
- Replay re-sends the stored trigger payload. Payloads are kept in Postgres, so treat the database as sensitive.
- `/mcp` is open when `MCP_TOKEN` is empty (the API logs a warning). Set a long random token before exposing it beyond your machine: every exported workflow becomes callable by whoever holds it.
- Eval runs call real models and cost money; the cost is shown on every eval run.
- The editor needs an account (email and password). Each user sees only their own workflows, runs and evals. Passwords are hashed with scrypt; sessions last 30 days and only a hash of the session token is stored. Set `ALLOW_SIGNUPS=false` to close sign ups once your own account exists.
- Webhooks can require a Twilio or Razorpay signature (HMAC, checked in constant time). Signature headers are not stored with the payload.
- Integration keys are read through an allowlist (`packages/engine/src/secrets.ts`), so a node can never read other env vars such as `DATABASE_URL`.

## License

[MIT](LICENSE)
