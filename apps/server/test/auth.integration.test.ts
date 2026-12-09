/**
 * Accounts, sessions and per-user isolation, against real Postgres.
 * Runs only when RUN_INTEGRATION=1.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const enabled = process.env.RUN_INTEGRATION === "1";

describe.skipIf(!enabled)("accounts (integration)", async () => {
  const { buildApp } = await import("../src/app");
  const { db } = await import("../src/db/client");
  const { config } = await import("../src/config");

  let app: Awaited<ReturnType<typeof buildApp>>;
  beforeAll(async () => {
    app = await buildApp({ db, logger: false });
  });
  afterAll(async () => {
    await app.close();
  });

  const newEmail = () => `user-${randomUUID()}@Example.com`;
  const signup = (email: string, password = "correct horse battery", name = "Asha") =>
    app.inject({ method: "POST", url: "/api/auth/signup", payload: { name, email, password } });
  const as = (token: string) => ({ authorization: `Bearer ${token}` });

  it("signs up, logs in, reads the session and logs out", async () => {
    const email = newEmail();
    const created = await signup(email);
    expect(created.statusCode).toBe(201);
    const { token, user } = created.json();
    expect(user).toMatchObject({ name: "Asha", email: email.toLowerCase() });
    expect(JSON.stringify(created.json())).not.toContain("password");

    expect((await app.inject({ method: "GET", url: "/api/auth/me", headers: as(token) })).json().user.id).toBe(user.id);
    expect((await signup(email.toUpperCase())).statusCode).toBe(409);

    const wrong = await app.inject({ method: "POST", url: "/api/auth/login", payload: { email, password: "nope-nope" } });
    expect(wrong.statusCode).toBe(401);
    const unknown = await app.inject({ method: "POST", url: "/api/auth/login", payload: { email: newEmail(), password: "nope-nope" } });
    expect(unknown.json().error).toBe(wrong.json().error);

    const login = await app.inject({ method: "POST", url: "/api/auth/login", payload: { email: email.toUpperCase(), password: "correct horse battery" } });
    expect(login.statusCode).toBe(200);
    const second = login.json().token as string;
    expect(second).not.toBe(token);

    expect((await app.inject({ method: "POST", url: "/api/auth/logout", headers: as(second) })).statusCode).toBe(204);
    expect((await app.inject({ method: "GET", url: "/api/auth/me", headers: as(second) })).statusCode).toBe(401);
    expect((await app.inject({ method: "GET", url: "/api/auth/me", headers: as(token) })).statusCode).toBe(200);
  });

  it("rejects weak input", async () => {
    expect((await signup(newEmail(), "short")).statusCode).toBe(400);
    expect((await signup("not-an-email")).statusCode).toBe(400);
  });

  it("keeps each user's workflows, runs and evals private", async () => {
    const a = (await signup(newEmail())).json().token as string;
    const b = (await signup(newEmail(), "correct horse battery", "Ravi")).json().token as string;

    const wf = (await app.inject({ method: "POST", url: "/api/workflows", headers: as(a), payload: { name: "Private" } })).json();
    const run = (await app.inject({ method: "POST", url: `/api/workflows/${wf.id}/run`, headers: as(a), payload: {} })).json();

    const listB = (await app.inject({ method: "GET", url: "/api/workflows", headers: as(b) })).json() as Array<{ id: string }>;
    expect(listB.some((w) => w.id === wf.id)).toBe(false);
    const listA = (await app.inject({ method: "GET", url: "/api/workflows", headers: as(a) })).json() as Array<{ id: string }>;
    expect(listA.some((w) => w.id === wf.id)).toBe(true);

    for (const [method, url] of [
      ["GET", `/api/workflows/${wf.id}`],
      ["PUT", `/api/workflows/${wf.id}`],
      ["DELETE", `/api/workflows/${wf.id}`],
      ["POST", `/api/workflows/${wf.id}/run`],
      ["GET", `/api/workflows/${wf.id}/runs`],
      ["GET", `/api/runs/${run.runId}`],
      ["POST", `/api/runs/${run.runId}/cancel`],
    ] as const) {
      const res = await app.inject({ method, url, headers: as(b), payload: method === "GET" || method === "DELETE" ? undefined : {} });
      expect(res.statusCode, `${method} ${url}`).toBe(404);
    }
    expect((await app.inject({ method: "GET", url: `/api/workflows/${wf.id}`, headers: as(a) })).statusCode).toBe(200);
  });

  it("can close sign ups", async () => {
    config.allowSignups = false;
    try {
      const res = await signup(newEmail());
      expect(res.statusCode).toBe(403);
      expect((await app.inject({ method: "GET", url: "/api/auth/config" })).json()).toEqual({ signupsOpen: false });
    } finally {
      config.allowSignups = true;
    }
  });
});
