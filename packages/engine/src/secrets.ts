/**
 * Server-side secrets for integration nodes (Twilio, Razorpay, Google).
 *
 * Secrets never live in a workflow: not in node settings, not in templates,
 * not in the run log. Nodes ask this store by name, and the worker fills it
 * from environment variables. Only the names below can be read, so a
 * workflow can never pull out an unrelated variable like DATABASE_URL.
 */
export const SECRET_NAMES = [
  "TWILIO_ACCOUNT_SID",
  "TWILIO_AUTH_TOKEN",
  "TWILIO_WHATSAPP_FROM",
  "RAZORPAY_KEY_ID",
  "RAZORPAY_KEY_SECRET",
  "GOOGLE_SERVICE_ACCOUNT_JSON",
  // API base URL overrides, used by tests and local mocks.
  "TWILIO_API_BASE",
  "RAZORPAY_API_BASE",
  "GOOGLE_SHEETS_API_BASE",
  "GOOGLE_TOKEN_URL",
] as const;

export type SecretName = (typeof SECRET_NAMES)[number];

export interface SecretStore {
  get(name: SecretName): string | undefined;
}

export const noSecrets: SecretStore = { get: () => undefined };

/** Reads the allowed names from an environment object (process.env on the server). */
export function secretsFromEnv(env: Record<string, string | undefined>): SecretStore {
  const values = new Map<string, string>();
  for (const name of SECRET_NAMES) {
    const v = env[name];
    if (v) values.set(name, v);
  }
  return { get: (name) => values.get(name) };
}

/** Which integrations have their credentials set, for the editor. Never returns values. */
export function configuredIntegrations(secrets: SecretStore): Record<string, boolean> {
  return {
    whatsapp: Boolean(secrets.get("TWILIO_ACCOUNT_SID") && secrets.get("TWILIO_AUTH_TOKEN") && secrets.get("TWILIO_WHATSAPP_FROM")),
    razorpay: Boolean(secrets.get("RAZORPAY_KEY_ID") && secrets.get("RAZORPAY_KEY_SECRET")),
    sheets: Boolean(secrets.get("GOOGLE_SERVICE_ACCOUNT_JSON")),
  };
}
