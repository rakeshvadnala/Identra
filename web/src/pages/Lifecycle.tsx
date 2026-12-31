import { useState } from "react";
import { ApiError, api } from "../api";
import { AccessDiff, Badge, ErrorNote, type FieldSpec, Form, PageHead, fullName, go, statusTone, useAppNames, useAsync, when } from "../ui";
import { identityFields } from "./Identities";

type EventType = "joiner" | "mover" | "leaver" | "rehire";
const who: FieldSpec = { name: "employeeId", label: "Employee ID", required: true };
const changeFields: FieldSpec[] = [
  { name: "department", label: "New department" },
  { name: "title", label: "New job title" },
  { name: "location", label: "New location" },
  { name: "managerId", label: "New manager ID", hint: "The manager's Identra ID (a UUID)." },
];

const TYPES: Record<EventType, { label: string; what: string; fields: FieldSpec[]; body: (v: Record<string, unknown>) => unknown }> = {
  joiner: {
    label: "Joiner",
    what: "A new hire. Creates the identity, then accounts and access wherever a birthright rule matches.",
    fields: identityFields,
    body: (v) => v,
  },
  mover: {
    label: "Mover",
    what: "A change of department, title, location or manager. Grants newly matching birthright access, removes birthright access that no longer matches, and keeps access granted by hand.",
    fields: [who, ...changeFields],
    body: ({ employeeId, ...changes }) => ({ employeeId, changes }),
  },
  leaver: {
    label: "Leaver",
    what: "A termination. Removes privileged access first, then disables or deletes each account as its application specifies.",
    fields: [who, { name: "terminationDate", label: "Termination date", type: "date", hint: "Defaults to today." }],
    body: (v) => v,
  },
  rehire: {
    label: "Rehire",
    what: "A returning employee. Reactivates a terminated identity, re-enables its accounts and re-grants birthright access. Privileged access is not restored.",
    fields: [who, { name: "hireDate", label: "Rehire date", type: "date", hint: "Defaults to today." }, ...changeFields.slice(0, 3)],
    body: ({ employeeId, hireDate, ...changes }) => ({ employeeId, hireDate, ...(Object.keys(changes).length && { changes }) }),
  },
};

export function Lifecycle({ params }: { params: Record<string, string> }) {
  const [type, setType] = useState<EventType>((params.type as EventType) in TYPES ? (params.type as EventType) : "joiner");
  const [preview, setPreview] = useState<{ body: unknown; event: any } | null>(null);
  const [result, setResult] = useState<any>(null);
  const [error, setError] = useState<Error | null>(null);
  const appNames = useAppNames();
  const recent = useAsync(() => api<any>("/api/v1/lifecycle/events?dryRun=false&limit=6"), [result?.id]);
  const spec = TYPES[type];

  const send = async (body: unknown, dryRun: boolean) => {
    try {
      return await api<any>(`/api/v1/lifecycle/${type}${dryRun ? "?dryRun=true" : ""}`, { body });
    } catch (err) {
      if (err instanceof ApiError && err.status === 422) return err.body; // failed event, still recorded
      throw err;
    }
  };
  const pick = (t: EventType) => {
    setType(t);
    setPreview(null);
    setResult(null);
    setError(null);
  };

  return (
    <>
      <PageHead title="Lifecycle" intro="Simulate HR events and see exactly which accounts and access change. Preview first: nothing is saved until you run it." />
      <div className="segmented" role="radiogroup" aria-label="Event">
        {(Object.keys(TYPES) as EventType[]).map((t) => (
          <button key={t} type="button" role="radio" aria-checked={t === type} onClick={() => pick(t)}>
            {TYPES[t].label}
          </button>
        ))}
      </div>
      <div className="lifecycle">
        <section className="panel" aria-labelledby="lc-form">
          <h2 id="lc-form">{spec.label}</h2>
          <p className="muted">{spec.what}</p>
          <Form
            key={type + (result?.id ?? "")}
            fields={spec.fields}
            initial={{ employeeId: params.employeeId ?? "" }}
            submitLabel="Preview changes"
            onSubmit={async (v) => {
              setResult(null);
              const body = spec.body(v);
              setPreview({ body, event: await send(body, true) });
            }}
          />
        </section>
        <section className="panel" aria-labelledby="lc-diff" aria-live="polite">
          <h2 id="lc-diff">{result ? (result.status === "success" ? "Applied" : "Failed, nothing changed") : preview ? "Preview" : "Changes"}</h2>
          {!preview && !result && <p className="muted">The changes this event makes appear here, grouped by application.</p>}
          {preview && !result && (
            <>
              {preview.event.status === "failed" ? <p className="note note-bad">{preview.event.error}</p> : <p className="muted">These changes have not been made yet.</p>}
              <AccessDiff steps={preview.event.steps} appNames={appNames} />
              {preview.event.status !== "failed" && (
                <div className="form-actions">
                  <button
                    type="button"
                    className="primary"
                    onClick={() => {
                      setError(null);
                      send(preview.body, false).then(setResult, setError);
                    }}
                  >
                    Run {spec.label.toLowerCase()}
                  </button>
                  <button type="button" className="ghost" onClick={() => setPreview(null)}>
                    Discard preview
                  </button>
                </div>
              )}
            </>
          )}
          <ErrorNote error={error} />
          {result && (
            <>
              <AccessDiff steps={result.steps} appNames={appNames} />
              <p className="small">
                {result.identity && (
                  <>
                    <a href={`#/identities?id=${result.identity.id}`}>Open {fullName(result.identity)}</a> or{" "}
                  </>
                )}
                <a href={`#/activity?event=${result.id}`}>see the recorded event</a>.
              </p>
            </>
          )}
        </section>
      </div>
      <section className="panel" aria-labelledby="lc-recent">
        <h2 id="lc-recent">Recent events</h2>
        {recent.data?.items.length ? (
          <ul className="event-list">
            {recent.data.items.map((e: any) => (
              <li key={e.id}>
                <a href={`#/activity?event=${e.id}`}>
                  <span className="cap">{e.type}</span> {e.identity ? `${fullName(e.identity)} (${e.identity.employeeId})` : "Unknown identity"}
                </a>
                <span className="muted small">{when(e.createdAt)}</span>
                {e.status !== "success" && <Badge tone={statusTone(e.status)}>{e.status}</Badge>}
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted">No events run yet.</p>
        )}
        <button type="button" className="ghost" onClick={() => go("activity")}>
          All events and the audit log
        </button>
      </section>
    </>
  );
}
