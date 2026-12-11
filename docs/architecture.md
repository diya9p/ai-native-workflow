# Architecture

This page explains how a workflow goes from boxes on a canvas to a logged run, and why each piece is built the way it is.

## The big picture

```
 Browser (Next.js + React Flow)
   │  REST: save workflow, run, read run log (polls while a run is live)
   ▼
 API (Fastify) ──────────────┐            Webhook caller (Razorpay, Twilio, curl)
   │ 1. insert run row        │  ◀──────── ANY /webhooks/:workflowId
   │ 2. enqueue {runId}       │
   ▼                          ▼
 Postgres                   Redis (BullMQ)
  workflows                  queue "workflow-runs"       one job per run
  runs   (graph snapshot)    queue "workflow-schedules"  cron ticks
  run_steps (the run log)          │
   ▲                               ▼
   └──── writes each step ──── Worker ── executeWorkflow() from packages/engine
```

Three processes (web, api, worker) and two stores. The API never executes workflows; it only records that a run should happen and puts the run id on a queue. Workers pick runs up, execute them, and write the result of every step to Postgres.

## 1. The workflow model (`packages/engine/src/types.ts`)

A workflow is plain JSON: `{ nodes, edges }`.

- A **node** has an `id`, a `type` (e.g. `http.request`), a unique `name`, a canvas `position` and `params` (its settings).
- An **edge** connects a source node to a target node. `sourceHandle` says which output it leaves from: `main` for most nodes, `true` or `false` for a Condition.

The graph must be a DAG with exactly one trigger. `findWorkflowIssues()` checks this, plus unknown node types, duplicate names, bad output handles, loops and settings that fail their schema.

**Why JSON and not code?** The same document is what the editor saves, what the API validates and what the worker runs. No translation step means no drift between "what I drew" and "what ran".

## 2. The node catalog (`catalog.ts`) and executors (`nodes/`)

Each node type is defined twice, on purpose:

- **`catalog.ts`**: label, description, outputs, form fields and a **zod schema** for its settings. It has no Node.js-only imports, so the browser imports it too: the palette, the settings forms and the condition's two output handles all come from here.
- **`nodes/*.ts`**: the function that does the work, e.g. `httpRequest` calls `fetch`. These use Node APIs (`node:vm`), so they never reach the browser.

Adding a node means one catalog entry and one function. Phase 4 integrations (WhatsApp, Razorpay, Sheets) are just more entries.

## 3. Templates (`template.ts`)

Settings can contain `{{ path }}` lookups such as `{{ nodes["Fetch user"].body.email }}`. Templates are **path lookups, not evaluated JavaScript**: a parser splits the path and walks own properties only. So a settings field can never run code or reach prototypes. The Code node is the one explicit place where user code runs.

If a string is exactly one template, the value keeps its type (`"{{ input.items }}"` gives an array). Otherwise values are interpolated as text.

## 4. The executor (`executor.ts`)

`executeWorkflow(definition, { triggerPayload, hooks, completedSteps, runId, signal })`:

1. Validate, then order nodes topologically (Kahn's algorithm). Ties break by canvas position so the order is **deterministic**: the same graph always runs in the same order.
2. For each node, find its **live** incoming edges: the source succeeded and left through the handle this edge is attached to (or the source failed and the edge leaves from its `error` output, see section 9).
   - No live edges → the node is **skipped** (e.g. the untaken side of a Condition) and so is everything below it.
   - One live edge → `input` is that parent's output.
   - Several → `input` is `{ "<parent name>": output, ... }` (a join).
3. Resolve templates in the settings, check them against the zod schema, run the node.
4. Report progress through `hooks.onStepStart` / `onStepFinish`.
5. On failure: retry if the node's settings allow it, then either follow the `error` output or stop the run (section 9).

The engine knows nothing about Postgres or BullMQ. The worker passes hooks that write to the database, and tests pass hooks that collect events. This keeps the core logic small and unit-testable (`packages/engine/test`).

### The durability seam

Each node runs at most once per run, so `(runId, nodeId)` uniquely names a step. `executeWorkflow` accepts `completedSteps`: steps that already settled (succeeded, were skipped, or failed into an error branch) are **reused, not re-executed**. Phase 3 builds resume after a crash, approvals and replay on this one parameter (section 9).

## 5. Persistence (`apps/server/src/db/schema.ts`)

| Table | Purpose |
| --- | --- |
| `workflows` | The saved graph, `active` flag, `version` bumped on every save |
| `runs` | One row per execution. Stores a **snapshot of the graph** plus trigger payload, status, output, error and attempts |
| `run_steps` | The run log: one row per node per run with input, output, handle taken, error and duration. Unique on `(run_id, node_id)` |

Design choices worth knowing:

- **Graph snapshot per run.** Editing a workflow never changes what an in-flight or old run does, and an old run can be inspected or replayed exactly.
- **Step writes are upserts** on `(run_id, node_id)`, so writing the same step twice (start, then finish, or after a retry) is harmless.
- **Postgres is the source of truth; Redis only carries run ids.** Losing a queue job loses at most a pointer, never data.

## 6. Queues and triggers (`queue.ts`, `runs.ts`, `scheduler.ts`, `routes/webhooks.ts`)

All three triggers end in the same `startRun()`: insert the run row, then enqueue a job whose **jobId is the runId** (BullMQ ignores duplicates, so enqueueing twice is safe).

- **Manual:** `POST /api/workflows/:id/run` uses the trigger's test payload.
- **Webhook:** `ANY /webhooks/:id`, only while the workflow is active. `async` answers 202 straight away. `sync` waits for the job with `QueueEvents` and returns the run output, falling back to 202 after `WEBHOOK_SYNC_TIMEOUT_MS`. `Authorization` and `Cookie` headers are dropped before storing.
- **Schedule:** saving or activating a workflow calls `syncSchedule()`, which upserts a BullMQ **job scheduler** (cron and time zone, default `Asia/Kolkata`) or removes it. Schedules live in Redis, so they survive API restarts, and only one tick fires however many workers run. Each tick creates a normal run.

**Why a queue instead of running in the API?** Webhook senders want a fast answer, long runs shouldn't block HTTP, and workers can be scaled or restarted on their own. BullMQ also gives stalled-job detection for free, which is what makes resume possible.

## 7. The editor (`apps/web`)

- `lib/flow.ts` converts between the saved JSON and React Flow's node and edge objects. The canvas is just a view of the definition.
- `StepNode.tsx` draws one node and its output handles from the catalog. It reads the selected run's step results from a React context and colours itself (green ok, red failed, dashed skipped) with its duration.
- `NodeSettings.tsx` generates the form from the catalog's field list.
- `RunPanel.tsx` lists runs and shows each step's input and output, with Cancel, Retry and Replay from here. While a run is live, the editor follows it over server-sent events (section 9).
- Saving an invalid draft is allowed (you never lose work), but running or activating needs a valid graph, and an active workflow can't be saved in a broken state.

## 8. Phase 2: AI-native features

### One LLM interface, two providers (`packages/engine/src/llm/`)

Nodes never import a vendor SDK. They call `services.llm.chat({ model, system, messages, tools })` and get back `{ text, toolCalls, usage }`.

- `anthropic.ts` and `openai.ts` are thin adapters over each official SDK. They translate the neutral message list (`user`, `assistant`, `tool`) to each API's shape and back.
- A model is named `"provider:model-id"` (e.g. `openai:gpt-6.2-sol`), so a node's settings fully say which provider runs it.
- `createLlmClient()` is built from env keys. A provider with no key is simply unavailable, and a step that needs it fails with "set OPENAI_API_KEY".
- The client is **injected** into the executor (`services`), so tests use a scripted fake (`test/fake-llm.ts`) and never call a real API.
- The assistant's raw reply is carried along (`providerContent`) and sent back unchanged in multi-turn loops. Anthropic requires its thinking blocks to come back exactly as they were sent.
- On Anthropic, requests opt into server-side refusal fallbacks, so a policy decline is retried on a fallback model instead of failing the step.

**Cost tracking:** every response's token counts become `usage` on the step: `{ model, inputTokens, outputTokens, costUsd, calls }`. Cost is estimated from list prices in `models.ts`. The worker sums all steps into `runs.cost_usd` and `runs.llm_tokens`, so each run shows what its AI work cost.

### LLM node and AI agent node

- **LLM:** templates are filled into the prompt by the executor as for any node, then one call is made. JSON mode adds an instruction and parses the reply, tolerating code fences. A reply that isn't JSON fails the step and keeps the raw text for debugging.
- **AI agent:** a hand-written tool loop (`nodes/agent.ts`), kept explicit so every step is visible in the run log. Tools are HTTP calls defined on the node (name, description, URL, JSON Schema for arguments). URLs use `{{ args.x }}` (URL-encoded). The loop calls the model, runs any requested tools in parallel, sends the results back and repeats until the model answers or `maxIterations` is reached; then it asks for a final answer without tools. The output includes a trace of every tool call.
  - Because tool URLs contain `{{ args.* }}`, which only exist at tool-call time, the catalog marks `tools` as `deferTemplates`: the executor leaves those templates for the node to fill in.

### Human approval: pausing and resuming a run

This uses the durability seam from phase 1, not a separate mechanism:

1. The approval node returns `{ wait: true, output: { title, details } }`. The executor records the step as **waiting** and returns run status **waiting**. The worker job completes, so no worker is blocked while a person thinks.
2. `POST /api/runs/:id/approvals/:nodeId` marks that step **success** with handle `approved` or `rejected`, sets the run back to `queued` and enqueues it again. Both updates check the current state (`WHERE status = 'waiting'`), so a double click or two approvers racing get a 409 instead of deciding twice.
3. The worker runs the workflow again with `completedSteps` loaded from the database. Every finished step, including the decided approval, is reused, and execution continues down the chosen branch.

The re-queued job needs a new BullMQ job id (`runId:approval:<time>`), because BullMQ keeps finished jobs for a while and silently drops a duplicate id.

### Text to workflow (`ai/generate.ts`)

1. The system prompt is generated from the node catalog (types, outputs, fields, example params, template rules), so new node types are picked up automatically.
2. The model returns JSON `{ name, nodes, edges }`. We never trust it: it is converted to a definition, laid out with `autoLayout()` (layered by depth, left to right), and run through `findWorkflowIssues()`, the same validator as for hand-drawn graphs.
3. If there are issues, they are sent back to the model ("That workflow has problems: …") for up to 3 attempts. The best attempt is returned with any remaining issues, and the editor shows them.
4. The result is a draft on the canvas. Nothing is saved until the user presses Save.

## 9. Phase 3: reliability

The goal: a run should survive flaky APIs, crashed workers and human mistakes, and nobody should ever have to guess what happened. Everything here sits on two ideas from earlier phases: the **run log in Postgres is the source of truth**, and the engine **reuses settled steps** (`completedSteps`).

### Retries and error branches (`executor.ts`, `catalog.ts`)

Action nodes take optional `settings` next to `params`: `{ retries, retryDelayMs, backoffFactor, onError: "stop" | "branch" }`. They are kept apart from `params` because they describe how the engine runs a node, not what the node does, so every node type gets them for free.

- **Retries happen inside the step**, in the executor loop: wait `retryDelayMs × backoffFactor^(n-1)` (capped at 5 minutes) and call the node again. Before each retry the step is saved with its attempt count and the last error, so the UI shows "Attempt 1 failed... retrying in 1500 ms" live. The wait wakes up early if the run is cancelled.
- **Not every error is worth retrying.** `NodeExecutionError` has a `retryable` flag. Bad settings, an invalid URL and HTTP 4xx (except 408, 425 and 429) are not retryable, so the step fails at once instead of hammering an API that already said no.
- **Error branch.** With `onError: "branch"` the node gets an extra `error` output. A final failure records the step as `failed` with handle `error` and output `{ error, details, attempts }`, and the run continues down that output. The run then ends `success`, because the failure was handled. Validation rejects an `error` edge from a node that is not set to branch.

Why retry in the engine and not with BullMQ job retries? A job retry restarts the whole run attempt; a step retry is per node, keeps the other steps' results in memory, and can use per-node settings. Job retries are kept for infrastructure failures (below).

### Idempotency keys (`nodes/http.ts`)

Each node gets `idempotencyKey = <runId>:<nodeId>`. Because a step is named by `(runId, nodeId)`, the key is identical on every retry and on every resume after a crash, and different for a new run or a replay. The HTTP node sends it as `Idempotency-Key` on `POST/PUT/PATCH/DELETE` unless the user set one. This turns the engine's at-least-once execution into effectively-once for any API that honours the header.

### Crash recovery (`run-processor.ts`, `run-worker.ts`, `queue.ts`)

Two failure modes, both end in the same place: `processRun` called again for the same run, which loads settled steps and continues.

1. **Worker process dies** (OOM, deploy, `kill -9`). The BullMQ job lock expires, the stalled-job check hands the job to another worker. Checked by hand: kill the worker mid-step, start a new one, and the run finishes with `attempts: 2`, the trigger reused and only the in-flight step run again.
2. **Worker hits an infrastructure error** (database blip). Run jobs now have 3 attempts with exponential backoff. If attempts remain, `processRun` puts the run back to `queued` instead of `failed`, and the next attempt resumes it.

Node failures never reach BullMQ: they are results, not exceptions.

### Replay and retry (`runs.ts` `replayRun`, `POST /api/runs/:id/replay`)

A replay is a **new run**, linked by `replay_of` and `replay_from_node_id`. It gets the same graph snapshot and trigger payload. Every node that is not the chosen node or below it (`descendantsOf` in `graph.ts`) keeps its result: those step rows are copied with `reused = true`, and the engine skips them like any completed step. So "replay from Send receipt" does not charge the card again or pay for LLM calls again.

"Retry" is the same call without `fromNodeId`: it starts from the first step, in execution order, that did not settle. Runs are never edited after they finish, so the history of what really happened stays intact; that matters for audits and debugging.

### Cancel (`POST /api/runs/:id/cancel`)

- **Queued or waiting:** nothing is executing, so the API marks the run `cancelled` in one conditional update (`WHERE status IN ('queued','waiting')`). A pending approval on it is closed so it leaves the inbox.
- **Running:** the API sets `cancel_requested_at` and publishes the run id on the Redis channel `run-cancel`. Each worker keeps an `AbortController` per run it executes and aborts the matching one. The engine checks the signal between steps and during retry waits, and nodes pass it to `fetch`, so an HTTP call in flight is cut off too. The column covers the case where no worker hears the message: `processRun` checks it before starting.
- The same `AbortSignal` also carries the run timeout. The engine tells them apart by the abort reason: a `TimeoutError` fails the run, anything else cancels it.

### Live updates (`events.ts`, `GET /api/runs/:id/events`)

```
worker --PUBLISH run:<id>--> Redis --PSUBSCRIBE run:*--> API --SSE--> browser
```

The worker publishes a small notice on every step change and run status change. Each API process holds **one** Redis subscriber and fans messages out to its open SSE streams through an in-process `EventEmitter`. The browser re-reads `GET /api/runs/:id` when a notice arrives (debounced), so Postgres stays the only source of truth and a lost message can't show wrong data. A 5 second poll stays on as a safety net.

Why SSE over WebSockets: updates only go server to browser, SSE is plain HTTP (works through proxies and CORS like any request), and `EventSource` reconnects by itself.

### Schema changes (`drizzle/0002_reliability.sql`)

`run_status` gains `cancelled`; `runs` gains `replay_of`, `replay_from_node_id`, `cancel_requested_at`; `run_steps` gains `attempts` and `reused`.

## 10. Evals and MCP export

### Evals for AI steps (`packages/engine/src/evals/`, `routes/evals.ts`)

A prompt or model change can quietly make an AI step worse. Evals make that visible: each AI step has test cases, and running them gives a pass rate and a cost.

- **A case** is an input (plus optional `trigger` and earlier `nodes` outputs, for prompts that use those templates) and a list of **checks**: `contains`, `notContains`, `regex`, `equals` (a field of JSON output, e.g. `items[0].sku`), `maxCostUsd`, `maxLatencyMs`, and `judge` (LLM-as-judge with a rubric in plain English). The schemas are zod in `evals/schema.ts`, shared with the editor.
- **Running** uses `executeNode`, the same function the executor calls for every attempt (templates, schema check, node executor). So an eval tests exactly what a run would do, without a run around it. A step that throws becomes a failed case, not a crash.
- **String checks first, judge when needed.** String checks are free, fast and deterministic. The judge costs a model call, so its cost is reported separately from the step's cost. It defaults to the step's own model, so it works with whichever API key is set.
- **Cases from production.** "Save as eval case" on a run step copies that step's input, the run's trigger payload and earlier outputs, and starts with checks from the real output (equal fields for JSON, a judge comparing meaning for text). Real traffic is the best test set.
- **History.** `eval_runs` stores each run with a snapshot of the step (model, prompt), the workflow version and per-case results, so you can see which change moved the pass rate.
- Suites run inside the API request, 3 cases at a time, capped at 50 cases per step. A bigger suite would move to the worker queue like workflow runs.

### MCP export (`src/mcp.ts`, `routes/mcp.ts`)

MCP (Model Context Protocol) is the standard way AI apps discover and call tools. `POST /mcp` speaks it over Streamable HTTP using the official `@modelcontextprotocol/sdk`.

- **Which workflows are tools:** active, MCP enabled, with a Manual or Webhook trigger. Each has a `toolName` (unique among exported workflows, checked on save), a description written for the calling model, and a JSON Schema for the arguments, stored in `workflows.mcp`.
- **Stateless:** a fresh MCP server per request, using the low-level `Server` with `tools/list` and `tools/call` handlers, because the tools are dynamic (read from Postgres each time) and their schemas are user-written JSON Schema rather than zod. No sessions, so any API instance can answer any request.
- **A call is a normal run** (`triggerType: "mcp"`) through `startRun` and the queue, so it gets retries, approvals, cost tracking and the run log for free. The handler waits up to `MCP_TOOL_TIMEOUT_MS` (like a sync webhook) and returns the output as JSON text. Failed runs return `isError: true` with the reason, and a run paused on an approval returns its run id.
- **Arguments** get a light check (required keys, top-level types) so the calling model gets a useful error. Nodes validate the rest.
- **Auth:** with `MCP_TOKEN` set, requests need `Authorization: Bearer <token>`, compared in constant time.

### Schema changes (`drizzle/0003_evals_and_mcp.sql`)

New tables `eval_cases` and `eval_runs`; `workflows.mcp` (jsonb).

## 11. Phase 4: integrations and launch

### Secrets (`packages/engine/src/secrets.ts`)

Nodes get keys through `services.secrets.get(name)`, never `process.env`. The store only knows an allowlist of names (`SECRET_NAMES`), so a node, or a template someone writes, can't read `DATABASE_URL` or an LLM key. The worker builds it with `secretsFromEnv(process.env)`; tests pass a fake one. A missing key raises a non-retryable error that names the variable to set.

### Integration nodes (`packages/engine/src/nodes/integrations/`)

All three call the providers' REST APIs with `fetch` (no SDKs), through one helper, `callApi` in `shared.ts`. It adds a 20 second timeout and maps HTTP status to retry rules: 408, 425, 429 and 5xx are retryable, other 4xx are not, so the engine's retry settings (phase 3) do the right thing.

- **WhatsApp** (`whatsapp.ts`): `POST /2010-04-01/Accounts/{sid}/Messages.json`, form-encoded with Basic auth. Numbers are normalised to `whatsapp:+E164`. Free text or a template (`ContentSid` + `ContentVariables`).
- **Razorpay** (`razorpay.ts`): rupees are converted to paise. A payment link's `reference_id` is a hash of the step's idempotency key (`runId:nodeId`), and Razorpay rejects a duplicate `reference_id`. So if a retry or a crash re-runs the step, the node gets that error, looks the link up by `reference_id` and returns it with `reused: true`. Exactly one link per step, even though Razorpay has no idempotency header for this call. Refunds send the same hash as `receipt`.
- **Google Sheets** (`sheets.ts`): service-account auth without a Google SDK: build a JWT, sign it with RS256 (`node:crypto`), swap it for an access token at Google's token URL, and cache the token until shortly before it expires. Then `values:append` or `values.get`.

The base URLs are also secrets-store values (`TWILIO_API_BASE` etc.), which is how the tests point all three at one local fake server.

### Signed webhooks and duplicates (`src/webhook-security.ts`, `routes/webhooks.ts`)

The webhook route keeps the raw body (its own content-type parser) because signatures are computed over exact bytes:

- **Razorpay:** hex HMAC-SHA256 of the raw body with `RAZORPAY_WEBHOOK_SECRET`, header `X-Razorpay-Signature`.
- **Twilio:** base64 HMAC-SHA1 with the auth token over the full public URL plus the form fields sorted by name. Because the URL is part of it, the API must know its public address (`PUBLIC_API_URL`) when it runs behind a proxy.

Comparisons use `timingSafeEqual`. A bad signature gets 401; a missing secret gets 500 (a setup error, not the caller's fault). Signature headers are dropped before the payload is stored.

Providers retry deliveries. `deliveryId()` takes the provider's event id (`x-razorpay-event-id`, Twilio's idempotency token, or a generic `Idempotency-Key`), and `runs` has a unique index on `(workflow_id, dedupe_key)`. `startRun` inserts with `ON CONFLICT DO NOTHING`; if nothing was inserted it returns the existing run and enqueues nothing. The database, not a check-then-insert in code, decides, so two simultaneous deliveries can't both win.

### Editor side (`apps/web`)

- `FieldSpec.showIf` hides fields that don't apply (a refund has no customer name). The form is still generated from the catalog.
- `GET /api/integrations` returns booleans only. The editor uses it to say "not set up" on a node and on the home page templates.
- Templates (`packages/engine/src/templates.ts`) are plain `WorkflowDefinition`s, tested end to end against the fake providers.

### Deployment (`render.yaml`, `src/worker-runtime.ts`, `src/auth.ts`)

- `startWorkers()` is shared by `worker.ts` and the API. With `EMBEDDED_WORKER=true` the API starts the workers in its own process, so the stack fits Render's free plan (no background workers there). The queue design is unchanged; this only decides which process consumes it.
- The web app reads the API address at request time: `layout.tsx` is rendered per request and writes `window.__ANW_API_URL__` from `API_URL`. One built image works on any host, and changing the URL needs no rebuild.
- Accounts (`src/auth.ts`, `src/routes/auth.ts`): email and password, hashed with scrypt. Logging in returns a random session token that the browser sends as a bearer token (server-sent events can't set headers, so it may also come as `?access_token=`). Only the token's SHA-256 is stored, in `sessions`, with a 30 day expiry. Every `/api/*` route except health, sign up, log in and auth config needs a session; webhooks and `/mcp` keep their own checks. Failed logins are throttled per email and per IP.
- Isolation: `workflows.owner_id` ties each workflow to a user. A `preHandler` hook maps a route's `:id` (workflow, run, eval case or eval run) to its workflow and answers 404 if the caller doesn't own it, so every existing route is covered without changing it; list routes filter by owner. MCP tool names stay unique per server because `/mcp` is one shared endpoint behind `MCP_TOKEN`.
- Migrations run before the API starts (`apps/server/start.sh`, the container command on Render; Render runs that command without a shell, so it is a single script). Drizzle's migrator is safe to run on every boot.

### Schema changes (`drizzle/0004_webhook_dedupe.sql`)

`runs.dedupe_key` plus a unique index on `(workflow_id, dedupe_key)`. Rows without a key (manual runs, replays) are not affected, since Postgres treats NULLs as distinct.

## 12. Whose AI key pays

`src/ai-access.ts` decides, per AI call, which key is used:

- **The user's own key** for the call's provider (any of the six in section 13), if they saved one under *AI keys and usage*. No limit; billed to them by the provider.
- Otherwise **the server's key** (`ANTHROPIC_API_KEY` / `OPENAI_API_KEY`), counted against the user's free daily quota (`AI_FREE_DAILY_CALLS`, per UTC day).

"The user" is whoever owns the work: the signed-in user for generation and evals, and the workflow's owner for runs (so webhook, schedule and MCP runs are charged to the owner). Workflows without an owner use the server keys without a quota.

- **Quota:** one row per user per day in `free_ai_usage`. Taking a call is a single `INSERT ... ON CONFLICT DO UPDATE ... WHERE calls < limit`, so parallel steps can't push a user past the limit. Every call counts, including a generation retry. Over the limit, the call fails with a 429-style message that points to Settings; inside a run, that becomes the step's error.
- **Keys at rest:** `user_api_keys` holds the key encrypted with AES-256-GCM (key = SHA-256 of `KEY_ENCRYPTION_SECRET`, random IV per key, auth tag checked on read) and its last four characters for display. The API never returns a key. A key saved under a different secret can't be decrypted and is treated as missing.
- Generation prefers a provider the user has their own key for, so it doesn't spend free calls when it doesn't need to.

## 13. AI providers

Six providers: Anthropic, OpenAI, Google Gemini, Groq, Kimi (Moonshot) and OpenRouter. `PROVIDER_INFO` in `packages/engine/src/llm/models.ts` is the single list: label, env var, where to get a key, whether there's a free tier, and the default model.

- Anthropic has its own adapter. The other five all speak OpenAI's Chat Completions format, so `openai.ts` serves them all with a different `baseURL`. Small differences live in `PROVIDER_INFO`, such as which name the max-tokens setting uses.
- A model is stored as `provider:model id`, for example `groq:openai/gpt-oss-120b` or `openrouter:openrouter/free`. The split is at the first colon, so ids with slashes or colons work. The picker lists common models; any other id can be typed in. Models without a published list price show no cost estimate.
- Defaults follow what the user can run. `AiAccess.preferredModel` picks a provider the user has their own key for first, then one the server has a key for. That model is used for generation, for new AI steps added on the canvas, and for templates whose model's provider isn't set up.

## Known limits (deliberate)

- Retry waits hold a worker slot (capped at 5 minutes per wait). Very long backoffs would be better as delayed jobs.
- After a hard worker crash, the run resumes once BullMQ's job lock expires (about 30 to 60 seconds with default settings).
- Idempotency keys only help if the receiving API supports them; otherwise a step that was in flight during a crash may run twice.
- A run waits at the first approval it reaches; other branches continue only after the decision.
- Eval suites run in the API request (max 50 cases per step).
- MCP tool calls that outlast `MCP_TOOL_TIMEOUT_MS` return the run id instead of the result; MCP progress notifications are not sent yet.
- The Code node is synchronous with a 1 second limit, using `node:vm`, which is not a hard sandbox.
- Accounts have no password reset or email verification yet (there is no email provider). No teams or shared workflows.
- The embedded worker (free hosting) shares a process with the API. Run them separately when traffic matters.
- WhatsApp sends outside the 24-hour window need a template approved in Twilio; the node passes the Content SID but doesn't manage templates.
- Integration nodes cover the common actions only (send, payment link, refund, fetch, append, read).
