/**
 * {{ template }} resolution for node settings.
 *
 * A template is a plain path lookup, never evaluated JavaScript:
 *   {{ input.body.items[0].id }}
 *   {{ nodes["Fetch user"].body.email }}
 *   {{ trigger.query.page }}
 *
 * Keeping templates as data lookups means a settings field can never run code.
 * The Code node is the one explicit place where user JavaScript runs.
 */

const WHOLE = /^\s*\{\{\s*([^{}]+?)\s*\}\}\s*$/;
const ANY = /\{\{\s*([^{}]+?)\s*\}\}/g;

export type TemplateScope = Record<string, unknown>;

/** Splits `a.b[0]["c d"]` into ["a", "b", "0", "c d"]. */
export function parsePath(expr: string): string[] {
  const parts: string[] = [];
  let i = 0;
  const s = expr.trim();
  while (i < s.length) {
    const ch = s[i];
    if (ch === ".") {
      i++;
    } else if (ch === "[") {
      const close = s.indexOf("]", i);
      if (close === -1) throw new Error(`Unclosed [ in template "${expr}"`);
      let key = s.slice(i + 1, close).trim();
      if ((key.startsWith('"') && key.endsWith('"')) || (key.startsWith("'") && key.endsWith("'"))) {
        key = key.slice(1, -1);
      }
      parts.push(key);
      i = close + 1;
    } else {
      let j = i;
      while (j < s.length && s[j] !== "." && s[j] !== "[") j++;
      parts.push(s.slice(i, j).trim());
      i = j;
    }
  }
  if (parts.length === 0 || parts.some((p) => p === "")) {
    throw new Error(`Invalid template path "${expr}"`);
  }
  return parts;
}

export function lookup(scope: TemplateScope, expr: string): unknown {
  let current: unknown = scope;
  for (const key of parsePath(expr)) {
    if (current === null || current === undefined) return undefined;
    if (typeof current !== "object") return undefined;
    // Own properties only, so templates cannot reach prototypes.
    if (!Object.prototype.hasOwnProperty.call(current, key)) return undefined;
    current = (current as Record<string, unknown>)[key];
  }
  return current;
}

function stringify(value: unknown): string {
  if (value === undefined || value === null) return "";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

/**
 * Resolves templates in any JSON-like value, recursively.
 * A string that is exactly one template keeps the looked-up value's type
 * (so "{{ input.items }}" gives an array, not "[...]").
 */
export function resolveTemplates(value: unknown, scope: TemplateScope): unknown {
  if (typeof value === "string") {
    const whole = WHOLE.exec(value);
    if (whole?.[1]) return lookup(scope, whole[1]);
    return value.replace(ANY, (_m, expr: string) => stringify(lookup(scope, expr)));
  }
  if (Array.isArray(value)) return value.map((v) => resolveTemplates(v, scope));
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = resolveTemplates(v, scope);
    return out;
  }
  return value;
}
