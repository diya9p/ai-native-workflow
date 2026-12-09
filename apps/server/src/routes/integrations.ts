import { configuredIntegrations, secretsFromEnv } from "@anw/engine";
import type { FastifyInstance } from "fastify";
import { config } from "../config";

/**
 * Which integrations have credentials on the server, so the editor can say
 * "WhatsApp: not set up" next to a node. Only booleans: secret values never
 * leave the server.
 */
export async function integrationRoutes(app: FastifyInstance) {
  app.get("/api/integrations", async () => {
    const configured = configuredIntegrations(secretsFromEnv(process.env));
    return {
      ...configured,
      verifyTwilio: Boolean(config.twilioAuthToken),
      verifyRazorpay: Boolean(config.razorpayWebhookSecret),
      razorpayMode: process.env.RAZORPAY_KEY_ID?.startsWith("rzp_live_") ? "live" : process.env.RAZORPAY_KEY_ID ? "test" : null,
      publicApiUrl: config.publicApiUrl ?? null,
    };
  });
}
