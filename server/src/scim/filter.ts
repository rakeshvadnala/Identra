// SCIM 2.0 filter expressions (RFC 7644 §3.4.2.2), evaluated against SCIM resource objects.
// Supports eq ne co sw ew gt ge lt le pr, and/or/not and parentheses.
// shortcut: no value-path filters inside filters (emails[type eq "work"]); add if a client needs them.

export class ScimError extends Error {
  readonly status: number;
  readonly scimType: string | undefined;
  constructor(status: number, detail: string, scimType?: string) {
    super(detail);
    this.status = status;
    this.scimType = scimType;
  }
}

type Op = "eq" | "ne" | "co" | "sw" | "ew" | "gt" | "ge" | "lt" | "le";
export type Filter =
  | { kind: "and" | "or"; left: Filter; right: Filter }
  | { kind: "not"; expr: Filter }
  | { kind: "pr"; path: string }
  | { kind: "cmp"; op: Op; path: string; value: unknown };

const OPS = new Set(["eq", "ne", "co", "sw", "ew", "gt", "ge", "lt", "le"]);
const TOKEN = /\s*("(?:[^"\\]|\\.)*"|\(|\)|[^\s()]+)/y;

const invalid = (detail: string) => new ScimError(400, detail, "invalidFilter");

function tokenize(input: string): string[] {
  const tokens: string[] = [];
  TOKEN.lastIndex = 0;
  let m: RegExpExecArray | null;
  while (TOKEN.lastIndex < input.length && (m = TOKEN.exec(input))) tokens.push(m[1]!);
  if (input.slice(TOKEN.lastIndex).trim()) throw invalid("Unreadable filter");
  return tokens;
}

function literal(token: string | undefined): unknown {
  if (token === undefined) throw invalid("Missing comparison value");
  if (token.startsWith('"')) return JSON.parse(token);
  if (token === "true" || token === "false") return token === "true";
  if (token === "null") return null;
  if (/^-?\d+(\.\d+)?$/.test(token)) return Number(token);
  throw invalid(`Comparison value ${token} must be quoted`);
}

export function parseFilter(input: string): Filter {
  const t = tokenize(input);
  let i = 0;
  const peek = () => t[i]?.toLowerCase();

  function or(): Filter {
    let left = and();
    while (peek() === "or") { i++; left = { kind: "or", left, right: and() }; }
    return left;
  }
  function and(): Filter {
    let left = unary();
    while (peek() === "and") { i++; left = { kind: "and", left, right: unary() }; }
    return left;
  }
  function unary(): Filter {
    if (peek() === "not") { i++; return { kind: "not", expr: group() }; }
    if (peek() === "(") return group();
    const path = t[i++];
    const op = t[i++]?.toLowerCase();
    if (!path || !op) throw invalid("Incomplete filter");
    if (op === "pr") return { kind: "pr", path };
    if (!OPS.has(op)) throw invalid(`Unknown operator ${op}`);
    return { kind: "cmp", op: op as Op, path, value: literal(t[i++]) };
  }
  function group(): Filter {
    if (t[i++] !== "(") throw invalid("Expected (");
    const e = or();
    if (t[i++] !== ")") throw invalid("Expected )");
    return e;
  }

  const result = or();
  if (i !== t.length) throw invalid(`Unexpected ${t[i]}`);
  return result;
}

const findKey = (o: object, name: string) => Object.keys(o).find((k) => k.toLowerCase() === name.toLowerCase());

/** Values at an attribute path; multi-valued attributes are flattened and complex values compare by .value. */
export function valuesAt(resource: Record<string, unknown>, path: string): unknown[] {
  const urn = Object.keys(resource).find((k) => k.startsWith("urn:") && path.toLowerCase().startsWith(`${k.toLowerCase()}:`));
  if (urn) return valuesAt((resource[urn] as Record<string, unknown>) ?? {}, path.slice(urn.length + 1));
  let current: unknown[] = [resource];
  for (const part of path.split(".")) {
    current = current
      .flatMap((v) => (Array.isArray(v) ? v : [v]))
      .flatMap((v) => {
        if (!v || typeof v !== "object") return [];
        const k = findKey(v, part);
        return k === undefined ? [] : [(v as Record<string, unknown>)[k]];
      });
  }
  return current
    .flatMap((v) => (Array.isArray(v) ? v : [v]))
    .map((v) => (v && typeof v === "object" && "value" in v ? (v as { value: unknown }).value : v))
    .filter((v) => v !== undefined && v !== null && v !== "");
}

function compare(op: Op, actual: unknown, expected: unknown): boolean {
  if (typeof actual === "string" && typeof expected === "string") {
    const ta = Date.parse(actual);
    const te = Date.parse(expected);
    const dates = /^\d{4}-\d{2}-\d{2}T/.test(actual) && !Number.isNaN(ta) && !Number.isNaN(te);
    const a = actual.toLowerCase();
    const e = expected.toLowerCase();
    switch (op) {
      case "eq": return a === e;
      case "ne": return a !== e;
      case "co": return a.includes(e);
      case "sw": return a.startsWith(e);
      case "ew": return a.endsWith(e);
      default: {
        const [x, y] = dates ? [ta, te] : [a, e];
        return op === "gt" ? x > y : op === "ge" ? x >= y : op === "lt" ? x < y : x <= y;
      }
    }
  }
  if (op === "eq") return actual === expected;
  if (op === "ne") return actual !== expected;
  if (typeof actual === "number" && typeof expected === "number") {
    return op === "gt" ? actual > expected : op === "ge" ? actual >= expected : op === "lt" ? actual < expected : op === "le" ? actual <= expected : false;
  }
  return false;
}

export function matches(f: Filter, resource: Record<string, unknown>): boolean {
  switch (f.kind) {
    case "and": return matches(f.left, resource) && matches(f.right, resource);
    case "or": return matches(f.left, resource) || matches(f.right, resource);
    case "not": return !matches(f.expr, resource);
    case "pr": return valuesAt(resource, f.path).length > 0;
    case "cmp": {
      const values = valuesAt(resource, f.path);
      if (f.op === "ne") return values.every((v) => compare("ne", v, f.value));
      if (f.op === "eq" && f.value === null) return values.length === 0;
      return values.some((v) => compare(f.op, v, f.value));
    }
  }
}
