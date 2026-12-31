// Thin fetch wrapper for the Identra REST API (same origin).

export class ApiError extends Error {
  status: number;
  detail?: string;
  errors?: { path: string; message: string }[];
  body: any;
  constructor(status: number, body: any, fallback: string) {
    super(body?.title ?? fallback);
    this.status = status;
    this.detail = body?.detail;
    this.errors = body?.errors;
    this.body = body;
  }
}

export async function api<T = any>(path: string, opts: { method?: string; body?: unknown } = {}): Promise<T> {
  const res = await fetch(path, {
    method: opts.method ?? (opts.body === undefined ? "GET" : "POST"),
    headers: opts.body === undefined ? { Accept: "application/json" } : { Accept: "application/json", "Content-Type": "application/json" },
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
    credentials: "same-origin",
  });
  // The session expired or was revoked: show the sign-in screen.
  if (res.status === 401 && !path.startsWith("/api/v1/session")) window.dispatchEvent(new Event("identra:signed-out"));
  const text = await res.text();
  let data: any;
  try {
    data = text ? JSON.parse(text) : undefined;
  } catch {
    data = text;
  }
  if (!res.ok) throw new ApiError(res.status, data, res.statusText);
  return data as T;
}

/** Query string from an object, skipping empty values. */
export const qs = (params: Record<string, unknown>) =>
  new URLSearchParams(Object.entries(params).filter(([, v]) => v !== "" && v !== undefined && v !== null).map(([k, v]) => [k, String(v)])).toString();

export interface Page<T> {
  items: T[];
  total: number;
  limit: number;
  offset: number;
}
