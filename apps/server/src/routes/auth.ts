import { count, eq, isNull } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { createSession, currentUser, endSession, hashPassword, LoginThrottle, presentedToken, verifyPassword } from "../auth";
import { config } from "../config";
import type { Db } from "../db/client";
import { users, workflows } from "../db/schema";

const email = z
  .string()
  .trim()
  .toLowerCase()
  .max(254)
  .regex(/^[^\s@]+@[^\s@]+\.[^\s@]+$/, "Enter a valid email address");

const signupBody = z.object({
  name: z.string().trim().min(1, "Enter your name").max(80),
  email,
  password: z.string().min(8, "Use at least 8 characters").max(200),
});

const loginBody = z.object({ email, password: z.string().min(1).max(200) });

export async function authRoutes(app: FastifyInstance, { db }: { db: Db }) {
  const throttle = new LoginThrottle();

  /** Lets the sign-up page say up front when new accounts are switched off. */
  app.get("/api/auth/config", async () => ({ signupsOpen: config.allowSignups }));

  app.post("/api/auth/signup", async (req, reply) => {
    const body = signupBody.parse(req.body);
    const [{ total }] = (await db.select({ total: count() }).from(users)) as [{ total: number }];
    // The first account can always be made, so a fresh deployment is never locked out.
    if (!config.allowSignups && total > 0) return reply.code(403).send({ error: "Sign ups are closed on this server" });

    const [existing] = await db.select({ id: users.id }).from(users).where(eq(users.email, body.email));
    if (existing) return reply.code(409).send({ error: "An account with that email already exists. Log in instead." });

    const [user] = await db
      .insert(users)
      .values({ name: body.name, email: body.email, passwordHash: await hashPassword(body.password) })
      .returning({ id: users.id, email: users.email, name: users.name });
    // Workflows made before accounts existed go to the first account.
    if (total === 0) await db.update(workflows).set({ ownerId: user!.id }).where(isNull(workflows.ownerId));

    const token = await createSession(db, user!.id);
    return reply.code(201).send({ token, user });
  });

  app.post("/api/auth/login", async (req, reply) => {
    const body = loginBody.parse(req.body);
    const keys = [`email:${body.email}`, `ip:${req.ip}`];
    if (throttle.blocked(...keys)) return reply.code(429).send({ error: "Too many attempts. Try again in a few minutes." });

    const [user] = await db.select().from(users).where(eq(users.email, body.email));
    // Same answer for an unknown email and a wrong password, so emails can't be probed.
    if (!user || !(await verifyPassword(body.password, user.passwordHash))) {
      throttle.fail(...keys);
      return reply.code(401).send({ error: "Email or password is incorrect" });
    }
    throttle.clear(`email:${body.email}`);
    const token = await createSession(db, user.id);
    return { token, user: { id: user.id, email: user.email, name: user.name } };
  });

  app.post("/api/auth/logout", async (req, reply) => {
    await endSession(db, presentedToken(req));
    return reply.code(204).send();
  });

  app.get("/api/auth/me", async (req) => ({ user: currentUser(req) }));
}
