import { createHash, randomBytes, scrypt as scryptCb, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { and, eq, gt, lt } from "drizzle-orm";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Db } from "./db/client";
import { evalCases, evalRuns, runs, sessions, users, workflows } from "./db/schema";

/**
 * Accounts and sessions for the editor API.
 *
 * - Passwords are hashed with scrypt (node:crypto, no native add-ons).
 * - Signing in returns a random session token. The browser sends it as
 *   `Authorization: Bearer <token>`; server-sent events can't set headers, so
 *   `?access_token=` works too. Only the token's SHA-256 is stored.
 * - Every /api/* route needs a session except health, sign up, log in and the
 *   auth config. Webhooks and /mcp are not covered: they have their own checks
 *   (signatures, MCP_TOKEN).
 * - Each workflow belongs to one user. A guard below maps the route's :id to
 *   its workflow and answers 404 when it belongs to someone else, so a guessed
 *   id reveals nothing.
 */

const scrypt = promisify(scryptCb) as (password: string, salt: Buffer, keylen: number, options: { N: number; r: number; p: number; maxmem: number }) => Promise<Buffer>;
const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 };
export const SESSION_DAYS = 30;

export interface AuthUser {
  id: string;
  email: string;
  name: string;
}

declare module "fastify" {
  interface FastifyRequest {
    user: AuthUser | null;
  }
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const hash = await scrypt(password, salt, SCRYPT.keylen, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p, maxmem: 64 * 1024 * 1024 });
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString("base64url")}$${hash.toString("base64url")}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [scheme, n, r, p, saltText, hashText] = stored.split("$");
  if (scheme !== "scrypt" || !saltText || !hashText) return false;
  const expected = Buffer.from(hashText, "base64url");
  const actual = await scrypt(password, Buffer.from(saltText, "base64url"), expected.length, {
    N: Number(n),
    r: Number(r),
    p: Number(p),
    maxmem: 64 * 1024 * 1024,
  });
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");

/** Starts a session and returns the token to give the browser (shown once, never stored). */
export async function createSession(db: Db, userId: string): Promise<string> {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000);
  await db.insert(sessions).values({ tokenHash: sha256(token), userId, expiresAt });
  // Tidy up this user's expired sessions while we're here.
  await db.delete(sessions).where(and(eq(sessions.userId, userId), lt(sessions.expiresAt, new Date())));
  return token;
}

export async function endSession(db: Db, token: string) {
  await db.delete(sessions).where(eq(sessions.tokenHash, sha256(token)));
}

export function presentedToken(req: FastifyRequest): string {
  const header = req.headers.authorization;
  if (header?.startsWith("Bearer ")) return header.slice(7);
  const query = req.query as Record<string, unknown> | undefined;
  return typeof query?.access_token === "string" ? query.access_token : "";
}

async function userForToken(db: Db, token: string): Promise<AuthUser | null> {
  if (!token) return null;
  const [row] = await db
    .select({ id: users.id, email: users.email, name: users.name })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(and(eq(sessions.tokenHash, sha256(token)), gt(sessions.expiresAt, new Date())));
  return row ?? null;
}

const PUBLIC_PATHS = new Set(["/api/health", "/api/auth/signup", "/api/auth/login", "/api/auth/config"]);

export function registerAuth(app: FastifyInstance, db: Db) {
  app.decorateRequest("user", null);

  app.addHook("onRequest", async (req, reply) => {
    if (req.method === "OPTIONS") return;
    const path = req.url.split("?")[0]!;
    if (!path.startsWith("/api/") || PUBLIC_PATHS.has(path)) return;
    req.user = await userForToken(db, presentedToken(req));
    if (!req.user) return reply.code(401).send({ error: "Please sign in", loginRequired: true });
  });

  // Ownership: find the workflow behind the route's :id and refuse it if it isn't the caller's.
  app.addHook("preHandler", async (req, reply) => {
    if (!req.user) return;
    const route = req.routeOptions.url ?? "";
    const id = (req.params as { id?: string } | undefined)?.id;
    if (!id || !UUID.test(id)) return;
    const workflowId = await workflowIdFor(db, route, id);
    if (workflowId === undefined) return; // route is not about a stored object
    if (workflowId === null || !(await owns(db, req.user.id, workflowId))) return notFound(reply, route);
  });
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The workflow a route's :id points at; undefined if the route has no such id, null if nothing matches. */
async function workflowIdFor(db: Db, route: string, id: string): Promise<string | null | undefined> {
  if (route.startsWith("/api/workflows/:id")) return id;
  if (route.startsWith("/api/runs/:id")) {
    const [row] = await db.select({ w: runs.workflowId }).from(runs).where(eq(runs.id, id));
    return row?.w ?? null;
  }
  if (route.startsWith("/api/evals/:id")) {
    const [row] = await db.select({ w: evalCases.workflowId }).from(evalCases).where(eq(evalCases.id, id));
    return row?.w ?? null;
  }
  if (route.startsWith("/api/eval-runs/:id")) {
    const [row] = await db.select({ w: evalRuns.workflowId }).from(evalRuns).where(eq(evalRuns.id, id));
    return row?.w ?? null;
  }
  return undefined;
}

async function owns(db: Db, userId: string, workflowId: string): Promise<boolean> {
  const [row] = await db.select({ id: workflows.id }).from(workflows).where(and(eq(workflows.id, workflowId), eq(workflows.ownerId, userId)));
  return Boolean(row);
}

function notFound(reply: FastifyReply, route: string) {
  const what = route.startsWith("/api/runs") ? "Run" : route.startsWith("/api/eval") ? "Eval" : "Workflow";
  return reply.code(404).send({ error: `${what} not found` });
}

/** The signed-in user. Only call it in routes the auth hook protects. */
export function currentUser(req: FastifyRequest): AuthUser {
  if (!req.user) throw Object.assign(new Error("Please sign in"), { statusCode: 401 });
  return req.user;
}

/**
 * Counts failed sign-ins per email and per IP in memory, to slow down password
 * guessing. Good enough for one API process; use a shared store if you run several.
 */
export class LoginThrottle {
  private failures = new Map<string, { count: number; until: number }>();
  constructor(private max = 8, private windowMs = 15 * 60 * 1000) {}

  blocked(...keys: string[]): boolean {
    const now = Date.now();
    return keys.some((k) => {
      const f = this.failures.get(k);
      return f !== undefined && f.until > now && f.count >= this.max;
    });
  }

  fail(...keys: string[]) {
    const now = Date.now();
    for (const k of keys) {
      const f = this.failures.get(k);
      this.failures.set(k, f && f.until > now ? { count: f.count + 1, until: f.until } : { count: 1, until: now + this.windowMs });
    }
  }

  clear(...keys: string[]) {
    for (const k of keys) this.failures.delete(k);
  }
}
