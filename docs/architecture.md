# Architecture (phase 1)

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

`executeWorkflow(definition, { triggerPayload, hooks, completedSteps })`:

1. Validate, then order nodes topologically (Kahn's algorithm). Ties break by canvas position so the order is **deterministic**: the same graph always runs in the same order.
2. For each node, find its **live** incoming edges: the source succeeded and left through the handle this edge is attached to.
   - No live edges → the node is **skipped** (e.g. the untaken side of a Condition) and so is everything below it.
   - One live edge → `input` is that parent's output.
   - Several → `input` is `{ "<parent name>": output, ... }` (a join).
3. Resolve templates in the settings, check them against the zod schema, run the node.
4. Report progress through `hooks.onStepStart` / `onStepFinish`.
5. Stop at the first failure.

The engine knows nothing about Postgres or BullMQ. The worker passes hooks that write to the database, and tests pass hooks that collect events. This keeps the core logic small and unit-testable (`packages/engine/test`).

### The durability seam

Each node runs at most once per run, so `(runId, nodeId)` uniquely names a step. `executeWorkflow` accepts `completedSteps`: steps that already succeeded in an earlier attempt are **reused, not re-executed**. That one parameter is what phase 3 builds on:

- **Resume after crash:** the worker already loads finished steps from `run_steps` and passes them in. If a worker dies mid-run, BullMQ notices the stalled job and gives it to another worker, which continues from the last finished step. The step that was in flight runs again, so side effects are at-least-once; phase 3 adds idempotency keys for that.
- **Replay from a step:** pass all steps before the chosen node as completed.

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
- `RunPanel.tsx` lists runs and shows each step's input and output. It polls every 600 ms while a run is live; phase 3 replaces that with server-sent events.
- Saving an invalid draft is allowed (you never lose work), but running or activating needs a valid graph, and an active workflow can't be saved in a broken state.

## Known limits in phase 1 (deliberate)

- No retries or per-node error branches yet (phase 3).
- The Code node is synchronous with a 1 second limit, using `node:vm`, which is not a hard sandbox.
- No authentication or multi-tenancy.
- Run log updates poll rather than stream.
