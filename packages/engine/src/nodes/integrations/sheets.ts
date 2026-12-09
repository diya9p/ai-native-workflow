import { createSign } from "node:crypto";
import { NodeExecutionError } from "../../errors";
import type { NodeExecutor, NodeServices } from "../types";
import { toJson } from "../types";
import { callApi, requireSecret } from "./shared";

interface ServiceAccount {
  client_email: string;
  private_key: string;
  token_uri?: string;
}

const SCOPE = "https://www.googleapis.com/auth/spreadsheets";
const tokens = new Map<string, { token: string; expiresAt: number }>();

/** Accepts the service-account JSON as is, or base64 encoded (easier to paste into a hosting dashboard). */
export function parseServiceAccount(raw: string): ServiceAccount {
  const text = raw.trim().startsWith("{") ? raw : Buffer.from(raw, "base64").toString("utf8");
  let parsed: Partial<ServiceAccount>;
  try {
    parsed = JSON.parse(text) as Partial<ServiceAccount>;
  } catch {
    throw new NodeExecutionError("GOOGLE_SERVICE_ACCOUNT_JSON is not valid JSON (or base64 of it)", undefined, { retryable: false });
  }
  if (!parsed.client_email || !parsed.private_key) {
    throw new NodeExecutionError("GOOGLE_SERVICE_ACCOUNT_JSON needs client_email and private_key", undefined, { retryable: false });
  }
  return parsed as ServiceAccount;
}

/**
 * OAuth for a Google service account, without the Google SDK: sign a JWT
 * with the account's private key (RS256) and swap it for an access token.
 * Tokens last an hour and are cached until a minute before they expire.
 */
export async function googleAccessToken(services: NodeServices, signal: AbortSignal): Promise<{ token: string; email: string }> {
  const account = parseServiceAccount(requireSecret(services, "GOOGLE_SERVICE_ACCOUNT_JSON", "Google Sheets"));
  const cached = tokens.get(account.client_email);
  if (cached && cached.expiresAt > Date.now() + 60_000) return { token: cached.token, email: account.client_email };

  const tokenUrl = services.secrets.get("GOOGLE_TOKEN_URL") ?? account.token_uri ?? "https://oauth2.googleapis.com/token";
  const now = Math.floor(Date.now() / 1000);
  const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const unsigned = `${b64({ alg: "RS256", typ: "JWT" })}.${b64({ iss: account.client_email, scope: SCOPE, aud: tokenUrl, iat: now, exp: now + 3600 })}`;
  let signature: string;
  try {
    signature = createSign("RSA-SHA256").update(unsigned).sign(account.private_key, "base64url");
  } catch {
    throw new NodeExecutionError("The private key in GOOGLE_SERVICE_ACCOUNT_JSON could not be used", undefined, { retryable: false });
  }
  const res = await callApi("Google sign-in", tokenUrl, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${unsigned}.${signature}` }).toString(),
    signal,
  });
  const data = res.data as { access_token: string; expires_in?: number };
  tokens.set(account.client_email, { token: data.access_token, expiresAt: Date.now() + (data.expires_in ?? 3600) * 1000 });
  return { token: data.access_token, email: account.client_email };
}

/** Accepts the sheet's full URL or just its id. */
export function spreadsheetIdFrom(raw: string): string {
  const m = /\/spreadsheets\/d\/([\w-]+)/.exec(raw);
  const id = (m?.[1] ?? raw).trim();
  if (!/^[\w-]{20,}$/.test(id)) throw new NodeExecutionError(`"${raw}" is not a Google Sheets URL or id`, undefined, { retryable: false });
  return id;
}

const cell = (v: unknown) => (v === null || v === undefined ? "" : typeof v === "object" ? JSON.stringify(v) : (v as string | number | boolean));

/**
 * Google Sheets: append a row or read rows. Share the sheet with the service
 * account's email (Editor) first; a 403 says which email to share it with.
 */
export const sheets: NodeExecutor = async ({ params, services, signal }) => {
  const base = services.secrets.get("GOOGLE_SHEETS_API_BASE") ?? "https://sheets.googleapis.com";
  const id = spreadsheetIdFrom(String(params.spreadsheet ?? ""));
  const range = encodeURIComponent(String(params.range || "Sheet1"));
  const { token, email } = await googleAccessToken(services, signal);
  const headers = { authorization: `Bearer ${token}`, "content-type": "application/json" };

  try {
    if (params.operation === "appendRow") {
      const raw = params.row;
      const row = Array.isArray(raw) ? raw : raw && typeof raw === "object" ? Object.values(raw) : [raw];
      const res = await callApi("Google Sheets", `${base}/v4/spreadsheets/${id}/values/${range}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`, {
        method: "POST",
        headers,
        body: JSON.stringify({ values: [row.map(cell)] }),
        signal,
      });
      const u = (res.data as { updates?: { updatedRange?: string; updatedRows?: number } }).updates ?? {};
      return { output: toJson({ updatedRange: u.updatedRange ?? null, updatedRows: u.updatedRows ?? 0, row: row.map(cell) }) };
    }
    const res = await callApi("Google Sheets", `${base}/v4/spreadsheets/${id}/values/${range}`, { method: "GET", headers, signal });
    const values = ((res.data as { values?: unknown[][] }).values ?? []).map((r) => r.map((c) => String(c ?? "")));
    if (params.firstRowIsHeader === false || values.length === 0) return { output: toJson({ rows: values, count: values.length }) };
    const [header, ...rest] = values;
    const rows = rest.map((r) => Object.fromEntries(header!.map((h, i) => [h || `col${i + 1}`, r[i] ?? ""])));
    return { output: toJson({ rows, count: rows.length }) };
  } catch (err) {
    if (err instanceof NodeExecutionError && /HTTP 40[34]/.test(err.message)) {
      throw new NodeExecutionError(`${err.message}. Share the sheet with ${email} (Editor) and check the id and tab name.`, err.details, {
        retryable: false,
      });
    }
    throw err;
  }
};
