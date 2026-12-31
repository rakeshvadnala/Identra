// Shared building blocks: data loading, tables, paging, drawer, forms, charts and the access diff.
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { ApiError, type Page, api, qs } from "./api";

// ---------- routing (hash based: #/identities?department=Finance)

export function useRoute() {
  const read = () => {
    const [path, query = ""] = window.location.hash.replace(/^#/, "").split("?");
    return { page: (path || "/").split("/")[1] || "dashboard", params: Object.fromEntries(new URLSearchParams(query)) };
  };
  const [route, setRoute] = useState(read);
  useEffect(() => {
    const on = () => setRoute(read());
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  return route;
}
export const go = (page: string, params: Record<string, unknown> = {}) => {
  const q = qs(params);
  window.location.hash = `/${page}${q ? `?${q}` : ""}`;
};

// ---------- data

export function useAsync<T>(load: () => Promise<T>, deps: unknown[]) {
  const [state, setState] = useState<{ data?: T; error?: Error; loading: boolean }>({ loading: true });
  const run = useCallback(() => {
    setState((s) => ({ ...s, loading: true }));
    load().then(
      (data) => setState({ data, loading: false }),
      (error) => setState({ error, loading: false }),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(run, [run]);
  return { ...state, reload: run };
}

/** List state (search, filters, sort, paging) plus the loaded page. */
export function useList<T>(path: string, initial: Record<string, string> = {}, limit = 25) {
  const [params, setParams] = useState<Record<string, string>>({ sort: "", q: "", ...initial });
  const [offset, setOffset] = useState(0);
  const result = useAsync(() => api<Page<T>>(`${path}?${qs({ ...params, limit, offset })}`), [path, JSON.stringify(params), offset]);
  const set = (k: string, v: string) => {
    setOffset(0);
    setParams((p) => ({ ...p, [k]: v }));
  };
  return { ...result, params, set, offset, setOffset, limit };
}

// ---------- small pieces

export type Tone = "neutral" | "good" | "bad" | "warn" | "info";
export const Badge = ({ tone = "neutral", children, title }: { tone?: Tone; children: ReactNode; title?: string }) => (
  <span className={`badge badge-${tone}`} title={title}>
    {children}
  </span>
);

export const statusTone = (s: string): Tone =>
  ({ active: "good", enabled: "good", success: "good", inactive: "warn", disabled: "neutral", partial: "warn", terminated: "bad", failed: "bad" })[s] as Tone ?? "neutral";
export const sensitivityTone = (s: string): Tone => ({ low: "neutral", medium: "info", high: "warn", critical: "bad" })[s] as Tone ?? "neutral";

export const Id = ({ children }: { children: ReactNode }) => <code className="id">{children}</code>;

export function ErrorNote({ error }: { error?: Error | null }) {
  if (!error) return null;
  const e = error as ApiError;
  return (
    <div className="note note-bad" role="alert">
      <strong>{e.message}</strong>
      {e.detail && <div>{e.detail}</div>}
    </div>
  );
}

export const when = (d?: string | null) => (d ? new Date(d).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "");
export const day = (d?: string | null) => (d ? new Date(d).toLocaleDateString(undefined, { dateStyle: "medium", timeZone: "UTC" }) : "");
export const fullName = (p?: { firstName: string; lastName: string; displayName?: string | null } | null) =>
  p ? (p.displayName ?? `${p.firstName} ${p.lastName}`) : "";

export function PageHead({ title, intro, actions }: { title: string; intro?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="page-head">
      <div>
        <h1>{title}</h1>
        {intro && <p className="intro">{intro}</p>}
      </div>
      {actions && <div className="actions">{actions}</div>}
    </header>
  );
}

// ---------- table

export interface Column<T> {
  label: string;
  render: (row: T) => ReactNode;
  sort?: string;
  className?: string;
}

export function DataTable<T extends { id: string }>(props: {
  columns: Column<T>[];
  rows?: T[];
  loading?: boolean;
  sort?: string;
  onSort?: (sort: string) => void;
  onOpen?: (row: T) => void;
  rowClass?: (row: T) => string;
  empty: ReactNode;
  caption: string;
}) {
  const { columns, rows, sort = "", onSort, onOpen } = props;
  const sortFor = (c: Column<T>) => (sort === c.sort ? "ascending" : sort === `-${c.sort}` ? "descending" : undefined);
  return (
    <div className="table-wrap">
      <table aria-busy={props.loading}>
        <caption className="sr-only">{props.caption}</caption>
        <thead>
          <tr>
            {columns.map((c) => (
              <th key={c.label} aria-sort={c.sort ? (sortFor(c) ?? "none") : undefined} className={c.className}>
                {c.sort && onSort ? (
                  <button type="button" className="th-sort" onClick={() => onSort(sort === c.sort ? `-${c.sort}` : c.sort!)}>
                    {c.label}
                    <span aria-hidden="true">{sortFor(c) === "ascending" ? " ▲" : sortFor(c) === "descending" ? " ▼" : ""}</span>
                  </button>
                ) : (
                  c.label
                )}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows?.map((row) => (
            <tr
              key={row.id}
              className={`${onOpen ? "clickable" : ""} ${props.rowClass?.(row) ?? ""}`}
              onClick={onOpen ? () => onOpen(row) : undefined}
              tabIndex={onOpen ? 0 : undefined}
              onKeyDown={onOpen ? (e) => e.key === "Enter" && onOpen(row) : undefined}
            >
              {columns.map((c) => (
                <td key={c.label} className={c.className}>
                  {c.render(row)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {rows && rows.length === 0 && <div className="empty">{props.empty}</div>}
      {!rows && props.loading && <div className="empty">Loading…</div>}
    </div>
  );
}

export function Pager({ total, limit, offset, onOffset }: { total: number; limit: number; offset: number; onOffset: (n: number) => void }) {
  if (total <= limit) return <p className="pager">{total} {total === 1 ? "record" : "records"}</p>;
  return (
    <nav className="pager" aria-label="Pages">
      <span>
        {offset + 1}–{Math.min(offset + limit, total)} of {total}
      </span>
      <button type="button" disabled={offset === 0} onClick={() => onOffset(Math.max(0, offset - limit))}>
        Previous
      </button>
      <button type="button" disabled={offset + limit >= total} onClick={() => onOffset(offset + limit)}>
        Next
      </button>
    </nav>
  );
}

export function SearchBox({ value, onChange, label }: { value: string; onChange: (v: string) => void; label: string }) {
  const [text, setText] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => text !== value && onChange(text), 300);
    return () => clearTimeout(t);
  }, [text]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <label className="search">
      <span className="sr-only">{label}</span>
      <input type="search" placeholder={label} value={text} onChange={(e) => setText(e.target.value)} />
    </label>
  );
}

export function FilterSelect({ label, value, options, onChange }: { label: string; value: string; options: (string | [string, string])[]; onChange: (v: string) => void }) {
  return (
    <label className="filter">
      <span>{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">Any</option>
        {options.map((o) => {
          const [v, l] = Array.isArray(o) ? o : [o, o];
          return (
            <option key={v} value={v}>
              {l}
            </option>
          );
        })}
      </select>
    </label>
  );
}

// ---------- drawer

export function Drawer({ title, onClose, children }: { title: ReactNode; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    ref.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      previous?.focus();
    };
  }, [onClose]);
  return (
    <div className="drawer-backdrop" onClick={onClose}>
      <div className="drawer" role="dialog" aria-modal="true" aria-label={typeof title === "string" ? title : undefined} tabIndex={-1} ref={ref} onClick={(e) => e.stopPropagation()}>
        <div className="drawer-head">
          <h2>{title}</h2>
          <button type="button" className="ghost" onClick={onClose}>
            Close
          </button>
        </div>
        <div className="drawer-body">{children}</div>
      </div>
    </div>
  );
}

export const Details = ({ items }: { items: [string, ReactNode][] }) => (
  <dl className="details">
    {items.map(([k, v]) => (
      <div key={k}>
        <dt>{k}</dt>
        <dd>{v === "" || v === null || v === undefined ? <span className="muted">Not set</span> : v}</dd>
      </div>
    ))}
  </dl>
);

// ---------- forms

export interface FieldSpec {
  name: string;
  label: string;
  type?: "text" | "email" | "date" | "select" | "checkbox" | "json" | "password";
  options?: (string | [string, string])[];
  required?: boolean;
  hint?: string;
}

/** A form from field specs. Empty optional fields are sent as null (edit) or left out (create). */
export function Form({ fields, initial = {}, submitLabel, onSubmit, mode = "create" }: { fields: FieldSpec[]; initial?: Record<string, any>; submitLabel: string; onSubmit: (values: Record<string, unknown>) => Promise<unknown>; mode?: "create" | "edit" }) {
  const [values, setValues] = useState<Record<string, any>>(() =>
    Object.fromEntries(fields.map((f) => [f.name, f.type === "json" ? JSON.stringify(initial[f.name] ?? (f.name.endsWith("Schema") ? [] : {}), null, 2) : f.type === "date" ? (initial[f.name] ?? "").slice(0, 10) : (initial[f.name] ?? (f.type === "checkbox" ? false : ""))])),
  );
  const [error, setError] = useState<Error | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const out: Record<string, unknown> = {};
    try {
      for (const f of fields) {
        const v = values[f.name];
        if (f.type === "json") out[f.name] = JSON.parse(v || "null");
        else if (f.type === "checkbox") out[f.name] = Boolean(v);
        else if (v === "") {
          if (mode === "edit" && initial[f.name] != null && !f.required) out[f.name] = null;
        } else out[f.name] = v;
      }
    } catch {
      setError(new Error("One of the JSON fields isn't valid JSON."));
      return;
    }
    setBusy(true);
    try {
      await onSubmit(out);
    } catch (err) {
      setError(err as Error);
    } finally {
      setBusy(false);
    }
  }

  const fieldError = (name: string) => (error as ApiError)?.errors?.find((x) => x.path === name || x.path.startsWith(`${name}.`))?.message;
  return (
    <form className="form" onSubmit={submit} noValidate>
      {fields.map((f) => {
        const id = `f-${f.name}`;
        const set = (v: unknown) => setValues((s) => ({ ...s, [f.name]: v }));
        const err = fieldError(f.name);
        return (
          <div key={f.name} className={`field ${f.type === "checkbox" ? "field-check" : ""}`}>
            <label htmlFor={id}>
              {f.label}
              {f.required && <span className="req"> (required)</span>}
            </label>
            {f.type === "select" ? (
              <select id={id} value={values[f.name]} onChange={(e) => set(e.target.value)}>
                {!f.required && <option value="">Not set</option>}
                {f.options?.map((o) => {
                  const [v, l] = Array.isArray(o) ? o : [o, o];
                  return (
                    <option key={v} value={v}>
                      {l}
                    </option>
                  );
                })}
              </select>
            ) : f.type === "checkbox" ? (
              <input id={id} type="checkbox" checked={values[f.name]} onChange={(e) => set(e.target.checked)} />
            ) : f.type === "json" ? (
              <textarea id={id} rows={6} spellCheck={false} value={values[f.name]} onChange={(e) => set(e.target.value)} />
            ) : (
              <input id={id} type={f.type ?? "text"} value={values[f.name]} onChange={(e) => set(e.target.value)} aria-invalid={Boolean(err)} />
            )}
            {f.hint && <small className="hint">{f.hint}</small>}
            {err && <small className="field-error">{err}</small>}
          </div>
        );
      })}
      <ErrorNote error={error} />
      <div className="form-actions">
        <button type="submit" className="primary" disabled={busy}>
          {busy ? "Working…" : submitLabel}
        </button>
      </div>
    </form>
  );
}

// ---------- charts

/** Horizontal bars; `split` draws a second segment (e.g. disabled accounts). */
export function Bars({ data, unit, splitLabel }: { data: { label: string; value: number; split?: number }[]; unit: string; splitLabel?: string }) {
  const max = Math.max(1, ...data.map((d) => d.value + (d.split ?? 0)));
  return (
    <ul className="bars">
      {data.map((d) => (
        <li key={d.label}>
          <span className="bar-label">{d.label}</span>
          <span className="bar-track" role="img" aria-label={`${d.label}: ${d.value} ${unit}${d.split ? `, ${d.split} ${splitLabel}` : ""}`}>
            <span className="bar" style={{ width: `${(d.value / max) * 100}%` }} />
            {Boolean(d.split) && <span className="bar bar-split" style={{ width: `${((d.split ?? 0) / max) * 100}%` }} />}
          </span>
          <span className="bar-value">
            {d.value}
            {Boolean(d.split) && <span className="muted"> + {d.split}</span>}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** One stacked bar for a set of statuses. */
export function StatusStrip({ label, counts, order }: { label: string; counts: Record<string, number>; order: string[] }) {
  const total = order.reduce((n, k) => n + (counts[k] ?? 0), 0);
  return (
    <div className="strip">
      <div className="strip-head">
        <span>{label}</span>
        <strong>{total}</strong>
      </div>
      <div className="strip-bar" role="img" aria-label={`${label}: ${order.map((k) => `${counts[k] ?? 0} ${k}`).join(", ")}`}>
        {order.map((k) => (counts[k] ? <span key={k} className={`seg seg-${statusTone(k)}`} style={{ flexGrow: counts[k] }} /> : null))}
      </div>
      <ul className="strip-legend">
        {order.map((k) => (
          <li key={k}>
            <span className={`dot seg-${statusTone(k)}`} aria-hidden="true" /> {counts[k] ?? 0} {k}
          </li>
        ))}
      </ul>
    </div>
  );
}

// ---------- access diff: lifecycle steps rendered like a code diff

const SIGN: Record<string, [string, string]> = {
  "entitlement.grant": ["+", "add"],
  "account.create": ["+", "add"],
  "account.enable": ["+", "add"],
  "identity.create": ["+", "add"],
  "identity.rehire": ["+", "add"],
  "entitlement.revoke": ["−", "del"],
  "account.disable": ["−", "del"],
  "account.delete": ["−", "del"],
  "identity.terminate": ["−", "del"],
  "account.update": ["~", "mod"],
  "identity.update": ["~", "mod"],
  "application.skip": ["·", "skip"],
  error: ["!", "err"],
};

export function AccessDiff({ steps, appNames }: { steps: { id?: string; seq: number; action: string; result: string; message: string; applicationId?: string | null }[]; appNames: Record<string, string> }) {
  if (!steps.length) return <p className="muted">No changes.</p>;
  let lastApp: string | null | undefined;
  return (
    <ol className="diff" aria-label="Changes">
      {steps.map((s) => {
        const [sign, kind] = SIGN[s.action] ?? ["·", "skip"];
        const header = s.applicationId !== lastApp ? (s.applicationId ? (appNames[s.applicationId] ?? "Application") : "Identity") : null;
        lastApp = s.applicationId;
        const rolledBack = s.result === "skipped" && s.action !== "application.skip";
        return (
          <li key={s.seq} className={`diff-line diff-${rolledBack ? "skip" : kind}`}>
            {header && <div className="diff-file">{header}</div>}
            <span className="diff-sign" aria-hidden="true">
              {rolledBack ? "·" : sign}
            </span>
            <span className="diff-text">{s.message}</span>
            {s.result !== "success" && <Badge tone={s.result === "failure" ? "bad" : "neutral"}>{rolledBack ? "rolled back" : s.result}</Badge>}
          </li>
        );
      })}
    </ol>
  );
}

export function JsonBlock({ value }: { value: unknown }) {
  return <pre className="json">{JSON.stringify(value, null, 2)}</pre>;
}

export function useAppNames() {
  const { data } = useAsync(() => api<Page<{ id: string; name: string }>>("/api/v1/applications?limit=500"), []);
  return Object.fromEntries((data?.items ?? []).map((a) => [a.id, a.name]));
}

export function Confirm({ label, question, onConfirm, tone = "danger" }: { label: string; question: string; onConfirm: () => Promise<unknown>; tone?: "danger" | "plain" }) {
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  if (!asking) {
    return (
      <button type="button" className={tone} onClick={() => setAsking(true)}>
        {label}
      </button>
    );
  }
  return (
    <div className="confirm" role="group" aria-label={question}>
      <span>{question}</span>
      <button type="button" className={tone} onClick={() => onConfirm().catch(setError)}>
        Yes, {label.toLowerCase()}
      </button>
      <button type="button" className="ghost" onClick={() => setAsking(false)}>
        Cancel
      </button>
      <ErrorNote error={error} />
    </div>
  );
}
