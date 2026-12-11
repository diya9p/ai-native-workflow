import { afterEach, describe, expect, it, vi } from "vitest";
import { createLlmClient, llmKeysFromEnv } from "../src/llm/client";
import { estimateCostUsd, MODELS, parseModelRef, PROVIDER_INFO, PROVIDERS } from "../src/llm/models";

afterEach(() => vi.restoreAllMocks());

function completion(text: string) {
  return new Response(
    JSON.stringify({
      id: "c1",
      object: "chat.completion",
      created: 0,
      model: "m",
      choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: text } }],
      usage: { prompt_tokens: 12, completion_tokens: 3, total_tokens: 15 },
    }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
}

describe("AI providers", () => {
  it("parses every provider's model refs, including ids with slashes and colons", () => {
    expect(parseModelRef("groq:openai/gpt-oss-120b")).toEqual({ provider: "groq", id: "openai/gpt-oss-120b" });
    expect(parseModelRef("openrouter:meta-llama/some-model:free")).toEqual({ provider: "openrouter", id: "meta-llama/some-model:free" });
    expect(() => parseModelRef("mistral:large")).toThrow(/provider one of/);
    expect(() => parseModelRef("gemini:")).toThrow();
  });

  it("lists a default model for every provider", () => {
    for (const p of PROVIDERS) expect(MODELS.some((m) => m.ref === PROVIDER_INFO[p].defaultModel)).toBe(true);
  });

  it("has no cost estimate when a model's price isn't listed", () => {
    expect(estimateCostUsd("gemini:gemini-3.8-flash", 1000, 1000)).toBeNull();
    expect(estimateCostUsd("openrouter:openrouter/free", 1000, 1000)).toBe(0);
  });

  it("reads keys from the environment", () => {
    const keys = llmKeysFromEnv({ GEMINI_API_KEY: "g", GROQ_API_KEY: "", MOONSHOT_API_KEY: "k" });
    expect(keys).toMatchObject({ gemini: "g", kimi: "k" });
    expect(keys.groq).toBeUndefined();
    expect(createLlmClient(keys).available()).toMatchObject({ gemini: true, kimi: true, groq: false, anthropic: false });
  });

  it.each([
    ["gemini", "gemini:gemini-3.8-flash", "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions", "max_tokens"],
    ["groq", "groq:openai/gpt-oss-120b", "https://api.groq.com/openai/v1/chat/completions", "max_tokens"],
    ["kimi", "kimi:kimi-k3", "https://api.moonshot.ai/v1/chat/completions", "max_completion_tokens"],
    ["openrouter", "openrouter:openrouter/free", "https://openrouter.ai/api/v1/chat/completions", "max_tokens"],
  ] as const)("sends %s calls to its OpenAI-compatible endpoint", async (provider, model, url, tokensParam) => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(completion("hello"));
    const client = createLlmClient({ [provider]: "test-key" });
    const res = await client.chat({ model, messages: [{ role: "user", text: "hi" }], maxTokens: 50 });

    expect(res.text).toBe("hello");
    expect(res.usage).toMatchObject({ model, inputTokens: 12, outputTokens: 3 });
    const [calledUrl, init] = fetchMock.mock.calls[0]!;
    expect(String(calledUrl)).toBe(url);
    const body = JSON.parse(String((init as RequestInit).body));
    expect(body.model).toBe(parseModelRef(model).id);
    expect(body[tokensParam]).toBe(50);
    expect(new Headers((init as RequestInit).headers).get("authorization")).toBe("Bearer test-key");
  });

  it("says which key is missing", async () => {
    await expect(createLlmClient({}).chat({ model: "groq:openai/gpt-oss-20b", messages: [] })).rejects.toThrow(/GROQ_API_KEY/);
  });
});
