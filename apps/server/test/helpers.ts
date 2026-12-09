import { randomUUID } from "node:crypto";
import type { FastifyInstance, InjectOptions } from "fastify";

/**
 * Signs up a fresh test user and makes every later app.inject() call send
 * their session token, so tests can call the API as that user. Calls that
 * pass their own authorization header keep it.
 */
export async function signInAs(app: FastifyInstance, name = "Test user"): Promise<{ token: string; userId: string; email: string }> {
  const email = `test-${randomUUID()}@example.com`;
  const res = await app.inject({ method: "POST", url: "/api/auth/signup", payload: { name, email, password: "correct horse battery" } });
  if (res.statusCode !== 201) throw new Error(`Test sign-up failed: ${res.body}`);
  const { token, user } = res.json() as { token: string; user: { id: string } };
  const inject = app.inject.bind(app) as (opts: InjectOptions | string) => ReturnType<FastifyInstance["inject"]>;
  (app as { inject: unknown }).inject = (opts: InjectOptions | string) => {
    const o: InjectOptions = typeof opts === "string" ? { url: opts } : opts;
    return inject({ ...o, headers: { authorization: `Bearer ${token}`, ...o.headers } });
  };
  return { token, userId: user.id, email };
}
