/**
 * Own API keys and the free daily AI quota, against real Postgres and Redis.
 * Runs only when RUN_INTEGRATION=1.
 */
import type { ChatRequest, LlmClient, LlmKeys } from "@anw/engine";
import { PROVIDERS } from "@anw/engine";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { signInAs } from "./helpers";

const enabled = process.env.RUN_INTEGRATION === "1";

/** Answers with which key paid for the call: "platform" or the user's own key. */
const allProviders = Object.fromEntries(PROVIDERS.map((p) => [p, true]));

function fakeClient(paidBy: string, providers: Record<string, boolean> = allProviders): LlmClient {
  return {
    available: () => providers,
    async chat(req: ChatRequest) {
      return {
        text: paidBy,
        toolCalls: [],
        stopReason: "end_turn",
        usage: { model: req.model, inputTokens: 10, outputTokens: 2, costUsd: 0, calls: 1 },
      };
    },
  };
}

const ask = (model: string): ChatRequest => ({ model, messages: [{ role: "user", text: "hi" }], maxTokens: 10 });

afterAll(async () => {
  if (!enabled) return;
  const { pool } = await import("../src/db/client");
  const { closeQueues } = await import("../src/queue");
  await closeQueues();
  await (await import("../src/events")).closeEvents();
  await pool.end();
});

describe.skipIf(!enabled)("own API keys and free quota (integration)", async () => {
  const { buildApp } = await import("../src/app");
  const { db } = await import("../src/db/client");
  const { AiAccess, QuotaExceededError } = await import("../src/ai-access");
  const { userApiKeys } = await import("../src/db/schema");
  const { eq } = await import("drizzle-orm");

  const platform = fakeClient("platform");
  const makeClient = (keys: LlmKeys) =>
    fakeClient(`own:${Object.values(keys).join(",")}`, Object.fromEntries(PROVIDERS.map((p) => [p, !!keys[p]])));
  const options = { freeDailyCalls: 2, makeClient, encryptionSecret: "test-secret" };

  let app: Awaited<ReturnType<typeof buildApp>>;
  let userId: string;

  beforeAll(async () => {
    app = await buildApp({ db, logger: false, llm: platform, ai: options });
    ({ userId } = await signInAs(app));
  });

  afterAll(async () => {
    await app.close();
  });

  it("counts calls on the platform keys and stops at the daily limit", async () => {
    const before = (await app.inject({ method: "GET", url: "/api/me/ai" })).json();
    expect(before.free).toMatchObject({ limit: 2, used: 0, remaining: 2 });
    expect(before.ownKeys).toEqual({});

    const ai = new AiAccess(db, platform, options);
    const llm = await ai.clientFor(userId);
    expect((await llm.chat(ask("anthropic:claude-haiku-5-5"))).text).toBe("platform");
    expect((await llm.chat(ask("openai:gpt-6-luna"))).text).toBe("platform");
    await expect(llm.chat(ask("anthropic:claude-haiku-5-5"))).rejects.toBeInstanceOf(QuotaExceededError);

    const after = (await app.inject({ method: "GET", url: "/api/me/ai" })).json();
    expect(after.free).toMatchObject({ used: 2, remaining: 0 });
    expect(Object.values(after.available).every((v) => v === false)).toBe(true);

    const gen = await app.inject({ method: "POST", url: "/api/ai/generate-workflow", payload: { description: "Send me a WhatsApp when a payment arrives" } });
    expect(gen.statusCode).toBe(429);
    expect(gen.json().error).toMatch(/free AI calls/);
  });

  it("uses the user's own key with no limit, and stores it encrypted", async () => {
    const key = "sk-test-own-openai-key-1234";
    const short = await app.inject({ method: "PUT", url: "/api/me/ai-keys/openai", payload: { key: "sk-short" } });
    expect(short.statusCode).toBe(400);

    const saved = await app.inject({ method: "PUT", url: "/api/me/ai-keys/openai", payload: { key } });
    expect(saved.statusCode).toBe(200);
    expect(saved.json().ownKeys.openai.last4).toBe("1234");
    expect(saved.json().available).toMatchObject({ anthropic: false, openai: true, gemini: false });
    expect(saved.body).not.toContain(key);

    const [row] = await db.select().from(userApiKeys).where(eq(userApiKeys.userId, userId));
    expect(row!.keyCipher).not.toContain(key);

    // Quota is used up, but OpenAI calls now go to the user's key; Anthropic still has no key.
    const llm = await new AiAccess(db, platform, options).clientFor(userId);
    for (let i = 0; i < 3; i++) expect((await llm.chat(ask("openai:gpt-6-luna"))).text).toBe(`own:${key}`);
    await expect(llm.chat(ask("anthropic:claude-haiku-5-5"))).rejects.toBeInstanceOf(QuotaExceededError);

    // A different encryption secret can't read the key: it is treated as missing.
    const other = await new AiAccess(db, platform, { ...options, encryptionSecret: "another-secret" }).status(userId);
    expect(other.ownKeys).toEqual({});

    const removed = await app.inject({ method: "DELETE", url: "/api/me/ai-keys/openai" });
    expect(removed.json().ownKeys).toEqual({});
    expect(await db.select().from(userApiKeys).where(eq(userApiKeys.userId, userId))).toHaveLength(0);
  });

  it("works the same for the free providers, and prefers the user's own key for new AI steps", async () => {
    const key = "gsk_test_own_groq_key_5678";
    const saved = await app.inject({ method: "PUT", url: "/api/me/ai-keys/groq", payload: { key } });
    expect(saved.json().ownKeys.groq.last4).toBe("5678");

    const providers = (await app.inject({ method: "GET", url: "/api/ai/providers" })).json();
    expect(providers.defaultModel).toBe("groq:openai/gpt-oss-120b");
    expect(providers.providers).toMatchObject({ groq: true, gemini: false });

    const llm = await new AiAccess(db, platform, options).clientFor(userId);
    expect((await llm.chat(ask("groq:llama-3.3-70b-versatile"))).text).toBe(`own:${key}`);
    expect((await app.inject({ method: "PUT", url: "/api/me/ai-keys/mistral", payload: { key } })).statusCode).toBe(400);

    await app.inject({ method: "DELETE", url: "/api/me/ai-keys/groq" });
  });

  it("runs AI steps on the workflow owner's quota", async () => {
    const { processRun } = await import("../src/run-processor");
    const { runs } = await import("../src/db/schema");
    const created = await app.inject({
      method: "POST",
      url: "/api/workflows",
      payload: {
        name: "Quota run",
        definition: {
          nodes: [
            { id: "t", type: "trigger.manual", name: "Start", position: { x: 0, y: 0 }, params: {} },
            { id: "c", type: "ai.llm", name: "Ask", position: { x: 0, y: 100 }, params: { model: "anthropic:claude-haiku-5-5", prompt: "hi", outputFormat: "text", maxTokens: 50 } },
          ],
          edges: [{ id: "e1", source: "t", target: "c" }],
        },
      },
    });
    const [run] = await db
      .insert(runs)
      .values({ workflowId: created.json().id, workflowVersion: 1, definition: created.json().definition, triggerType: "manual", triggerPayload: {} })
      .returning();
    await processRun(db, run!.id, { ai: new AiAccess(db, platform, options) });
    const done = (await app.inject({ method: "GET", url: `/api/runs/${run!.id}` })).json();
    expect(done.status).toBe("failed");
    expect(done.steps.find((s: { nodeId: string }) => s.nodeId === "c").error).toMatch(/free AI calls/);
  });

  it("keeps each user's quota and keys separate", async () => {
    // Last test: signInAs switches every later request to the second user.
    await signInAs(app, "Second user");
    const res = await app.inject({ method: "GET", url: "/api/me/ai" });
    expect(res.json().free).toMatchObject({ used: 0, remaining: 2 });
    expect(res.json().ownKeys).toEqual({});
  });
});
