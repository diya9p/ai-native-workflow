import type { LlmClient, LlmKeys, Provider } from "@anw/engine";
import { createLlmClient, parseModelRef, PROVIDER_INFO, PROVIDERS } from "@anw/engine";
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { config } from "./config";
import type { Db } from "./db/client";
import { freeAiUsage, userApiKeys } from "./db/schema";

export { PROVIDERS };

/** Thrown when a user has used up the free daily AI calls on the platform's keys. */
export class QuotaExceededError extends Error {
  statusCode = 429;
  constructor(limit: number) {
    super(
      `You've used today's ${limit} free AI calls. Add your own AI key (Gemini, Groq, OpenRouter and others) in Settings to keep going, or try again after midnight UTC.`,
    );
  }
}

export interface AiStatus {
  /** Which providers this user can call right now (own key, or platform key with quota left). */
  available: Record<Provider, boolean>;
  /** The user's saved keys, shown by their last four characters. */
  ownKeys: Partial<Record<Provider, { last4: string; updatedAt: string }>>;
  /** Providers the platform has keys for. */
  platform: Record<Provider, boolean>;
  free: { limit: number; used: number; remaining: number; resetsAt: string };
  /** Whether the server can store personal keys (needs KEY_ENCRYPTION_SECRET). */
  canSaveKeys: boolean;
}

export interface AiAccessOptions {
  /** Calls per user per UTC day on the platform's keys. */
  freeDailyCalls?: number;
  /** Builds a client from a user's own keys. Replaced in tests. */
  makeClient?: (keys: LlmKeys) => LlmClient;
  encryptionSecret?: string;
}

function today(now = new Date()): string {
  return now.toISOString().slice(0, 10);
}

function nextUtcMidnight(now = new Date()): string {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1)).toISOString();
}

/**
 * Decides whose API key pays for each AI call.
 *
 * A user's own key for a provider always wins, with no limit. Without one,
 * the call goes to the platform's key (ANTHROPIC_API_KEY / OPENAI_API_KEY)
 * and counts against the user's free daily quota. Workflows with no owner
 * (made before the first account existed) use the platform keys without a quota.
 */
export class AiAccess {
  private readonly freeDailyCalls: number;
  private readonly makeClient: NonNullable<AiAccessOptions["makeClient"]>;
  private readonly cipherKey?: Buffer;

  constructor(
    private readonly db: Db,
    private readonly platform: LlmClient,
    options: AiAccessOptions = {},
  ) {
    this.freeDailyCalls = options.freeDailyCalls ?? config.aiFreeDailyCalls;
    this.makeClient = options.makeClient ?? createLlmClient;
    const secret = options.encryptionSecret ?? config.keyEncryptionSecret;
    this.cipherKey = secret ? createHash("sha256").update(secret).digest() : undefined;
  }

  get canSaveKeys(): boolean {
    return !!this.cipherKey;
  }

  // ---- keys -------------------------------------------------------------

  private encrypt(plain: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.cipherKey!, iv);
    const body = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
    return [iv, cipher.getAuthTag(), body].map((b) => b.toString("base64url")).join(".");
  }

  private decrypt(stored: string): string | undefined {
    if (!this.cipherKey) return undefined;
    try {
      const [iv, tag, body] = stored.split(".").map((p) => Buffer.from(p, "base64url"));
      const decipher = createDecipheriv("aes-256-gcm", this.cipherKey, iv!);
      decipher.setAuthTag(tag!);
      return Buffer.concat([decipher.update(body!), decipher.final()]).toString("utf8");
    } catch {
      // Saved with a different secret: treat as missing; the user can save it again.
      return undefined;
    }
  }

  async saveKey(userId: string, provider: Provider, key: string) {
    if (!this.cipherKey) {
      throw Object.assign(new Error("This server can't store personal API keys yet (KEY_ENCRYPTION_SECRET is not set)."), {
        statusCode: 400,
      });
    }
    const values = { userId, provider, keyCipher: this.encrypt(key), last4: key.slice(-4), updatedAt: new Date() };
    await this.db
      .insert(userApiKeys)
      .values(values)
      .onConflictDoUpdate({ target: [userApiKeys.userId, userApiKeys.provider], set: values });
  }

  async removeKey(userId: string, provider: Provider) {
    await this.db.delete(userApiKeys).where(and(eq(userApiKeys.userId, userId), eq(userApiKeys.provider, provider)));
  }

  private async ownKeys(userId: string) {
    const rows = await this.db.select().from(userApiKeys).where(eq(userApiKeys.userId, userId));
    const keys: Partial<Record<Provider, string>> = {};
    for (const row of rows) {
      const key = this.decrypt(row.keyCipher);
      if (key) keys[row.provider] = key;
    }
    return { rows, keys };
  }

  // ---- free quota -------------------------------------------------------

  private async usedToday(userId: string): Promise<number> {
    const [row] = await this.db
      .select({ calls: freeAiUsage.calls })
      .from(freeAiUsage)
      .where(and(eq(freeAiUsage.userId, userId), eq(freeAiUsage.day, today())));
    return row?.calls ?? 0;
  }

  /**
   * Takes one call from today's quota, or throws. A single conditional upsert,
   * so parallel steps can't push a user over the limit.
   */
  private async takeFreeCall(userId: string) {
    const limit = this.freeDailyCalls;
    if (limit <= 0) throw new QuotaExceededError(limit);
    const rows = await this.db
      .insert(freeAiUsage)
      .values({ userId, day: today(), calls: 1 })
      .onConflictDoUpdate({
        target: [freeAiUsage.userId, freeAiUsage.day],
        set: { calls: sql`${freeAiUsage.calls} + 1` },
        setWhere: sql`${freeAiUsage.calls} < ${limit}`,
      })
      .returning({ calls: freeAiUsage.calls });
    if (rows.length === 0) throw new QuotaExceededError(limit);
  }

  // ---- clients ----------------------------------------------------------

  /** The LLM client to use for work done on behalf of `userId` (null = ownerless). */
  async clientFor(userId: string | null): Promise<LlmClient> {
    if (!userId) return this.platform;
    const { keys } = await this.ownKeys(userId);
    const own = Object.keys(keys).length ? this.makeClient(keys) : undefined;
    const platform = this.platform;
    const quotaOpen = this.freeDailyCalls > 0;
    return {
      available: () => {
        const p = platform.available();
        return Object.fromEntries(PROVIDERS.map((name) => [name, !!keys[name] || (!!p[name] && quotaOpen)]));
      },
      chat: async (req) => {
        const { provider } = parseModelRef(req.model);
        if (own && keys[provider]) return own.chat(req);
        if (!platform.available()[provider]) {
          throw new Error(`No ${PROVIDER_INFO[provider].label} key is set up. Add your own key in Settings to use this model.`);
        }
        await this.takeFreeCall(userId);
        return platform.chat(req);
      },
    };
  }

  /**
   * The model to use when nothing is picked (workflow generation, new AI
   * steps): a provider the user has their own key for first, so it doesn't
   * spend free calls, then any provider the server has a key for.
   */
  static preferredModel(status: AiStatus): string | undefined {
    const own = PROVIDERS.find((p) => status.ownKeys[p]);
    const usable = own ?? PROVIDERS.find((p) => status.available[p]);
    return usable ? PROVIDER_INFO[usable].defaultModel : undefined;
  }

  async status(userId: string): Promise<AiStatus> {
    const [{ rows, keys }, used] = await Promise.all([this.ownKeys(userId), this.usedToday(userId)]);
    const p = this.platform.available();
    const limit = this.freeDailyCalls;
    const remaining = Math.max(0, limit - used);
    const platform = Object.fromEntries(PROVIDERS.map((name) => [name, !!p[name]])) as Record<Provider, boolean>;
    return {
      available: Object.fromEntries(
        PROVIDERS.map((name) => [name, !!keys[name] || (platform[name] && remaining > 0)]),
      ) as Record<Provider, boolean>,
      ownKeys: Object.fromEntries(
        rows.filter((r) => keys[r.provider]).map((r) => [r.provider, { last4: r.last4, updatedAt: r.updatedAt.toISOString() }]),
      ),
      platform,
      free: { limit, used: Math.min(used, limit), remaining, resetsAt: nextUtcMidnight() },
      canSaveKeys: this.canSaveKeys,
    };
  }
}
