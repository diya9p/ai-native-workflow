import { EventEmitter } from "node:events";
import { Redis } from "ioredis";
import { config } from "./config";

/**
 * Live run updates over Redis pub/sub.
 *
 * The worker that executes a run is a different process (often a different
 * machine) from the API that the browser is connected to, so the two talk
 * through Redis:
 *
 *   worker --PUBLISH run:<id>--> Redis --> API (one PSUBSCRIBE run:*) --> SSE --> browser
 *
 * Messages are small "something changed" notices, not the data itself. The
 * browser re-reads the run from the API when one arrives, so Postgres stays
 * the single source of truth and a missed message can never leave the UI
 * showing wrong data (the next one, or the polling fallback, fixes it).
 *
 * Cancellation travels the other way on one channel, run-cancel, that every
 * worker listens to; the worker running that run aborts it.
 */
export interface RunEvent {
  runId: string;
  kind: "run" | "step";
  status: string;
  nodeId?: string;
}

const RUN_CHANNEL_PREFIX = "run:";
export const CANCEL_CHANNEL = "run-cancel";

let publisher: Redis | undefined;
function getPublisher(): Redis {
  publisher ??= new Redis(config.redisUrl, { maxRetriesPerRequest: 3 });
  return publisher;
}

/** Fire and forget: a lost notice only delays the UI, it never loses data. */
export async function publishRunEvent(event: RunEvent): Promise<void> {
  try {
    await getPublisher().publish(RUN_CHANNEL_PREFIX + event.runId, JSON.stringify(event));
  } catch (err) {
    console.warn(`[events] could not publish ${event.kind} event for ${event.runId}: ${(err as Error).message}`);
  }
}

export async function publishCancel(runId: string): Promise<void> {
  await getPublisher().publish(CANCEL_CHANNEL, runId);
}

/**
 * One Redis subscriber per API process, shared by every open SSE stream.
 * Redis connections are not cheap, so streams subscribe to this in-process
 * emitter instead of opening their own connection.
 */
let subscriber: Redis | undefined;
const local = new EventEmitter();
local.setMaxListeners(0);

export function onRunEvent(runId: string, listener: (event: RunEvent) => void): () => void {
  if (!subscriber) {
    subscriber = new Redis(config.redisUrl, { maxRetriesPerRequest: null });
    void subscriber.psubscribe(RUN_CHANNEL_PREFIX + "*");
    subscriber.on("pmessage", (_pattern: string, channel: string, message: string) => {
      try {
        local.emit(channel, JSON.parse(message) as RunEvent);
      } catch {
        // Ignore malformed messages.
      }
    });
  }
  const channel = RUN_CHANNEL_PREFIX + runId;
  local.on(channel, listener);
  return () => local.off(channel, listener);
}

/** Workers: call `onCancel` with the run id whenever someone cancels a run. */
export function subscribeToCancels(onCancel: (runId: string) => void): Redis {
  const sub = new Redis(config.redisUrl, { maxRetriesPerRequest: null });
  void sub.subscribe(CANCEL_CHANNEL);
  sub.on("message", (_channel: string, runId: string) => onCancel(runId));
  return sub;
}

export async function closeEvents(): Promise<void> {
  await Promise.all([publisher?.quit(), subscriber?.quit()]);
  publisher = undefined;
  subscriber = undefined;
}
