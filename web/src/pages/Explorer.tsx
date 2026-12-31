import { useState } from "react";
import { PageHead } from "../ui";

const EXAMPLES: { label: string; method: string; path: string; body?: unknown }[] = [
  { label: "List active identities", method: "GET", path: "/api/v1/identities?status=active&limit=5" },
  { label: "Find orphaned accounts", method: "GET", path: "/api/v1/accounts?identityId=null" },
  { label: "Preview a leaver", method: "POST", path: "/api/v1/lifecycle/leaver?dryRun=true", body: { employeeId: "E1021" } },
  { label: "SCIM: service provider config", method: "GET", path: "/scim/v2/ad/ServiceProviderConfig" },
  { label: "SCIM: filter users", method: "GET", path: '/scim/v2/ad/Users?filter=userName sw "a"&count=5' },
  { label: "SCIM: list groups", method: "GET", path: "/scim/v2/ad/Groups?excludedAttributes=members" },
  {
    label: "SCIM: disable a user",
    method: "PATCH",
    path: "/scim/v2/ad/Users/{id}",
    body: { schemas: ["urn:ietf:params:scim:api:messages:2.0:PatchOp"], Operations: [{ op: "replace", path: "active", value: false }] },
  },
];

export function Explorer() {
  const [method, setMethod] = useState("GET");
  const [path, setPath] = useState(EXAMPLES[0]!.path);
  const [body, setBody] = useState("");
  const [authorization, setAuthorization] = useState("");
  const [res, setRes] = useState<{ status: number; ms: number; type: string; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function send(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setBusy(true);
    const scim = path.startsWith("/scim/");
    const start = performance.now();
    try {
      // Encode only what people type unencoded in filters; leave existing %XX escapes alone.
      const r = await fetch(path.replace(/ /g, "%20").replace(/"/g, "%22"), {
        method,
        headers: {
          Accept: scim ? "application/scim+json" : "application/json",
          ...(body.trim() && { "Content-Type": scim ? "application/scim+json" : "application/json" }),
          ...(authorization.trim() && { Authorization: authorization.trim() }),
        },
        body: method === "GET" || method === "DELETE" || !body.trim() ? undefined : body,
      });
      const text = await r.text();
      let pretty = text;
      try {
        pretty = JSON.stringify(JSON.parse(text), null, 2);
      } catch {
        /* not JSON: show as is */
      }
      setRes({ status: r.status, ms: Math.round(performance.now() - start), type: r.headers.get("content-type") ?? "", text: pretty });
    } catch (err) {
      setError(`The request did not reach the server: ${(err as Error).message}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHead title="API explorer" intro="Send requests to the REST and SCIM APIs from the browser, the way a connector would. Requests change real data." />
      <div className="explorer">
        <aside className="panel" aria-labelledby="ex-h">
          <h2 id="ex-h">Examples</h2>
          <ul className="examples">
            {EXAMPLES.map((x) => (
              <li key={x.label}>
                <button
                  type="button"
                  className="link"
                  onClick={() => {
                    setMethod(x.method);
                    setPath(x.path);
                    setBody(x.body ? JSON.stringify(x.body, null, 2) : "");
                    setRes(null);
                  }}
                >
                  <span className={`method method-${x.method.toLowerCase()}`}>{x.method}</span> {x.label}
                </button>
              </li>
            ))}
          </ul>
          <p className="muted small">
            Full reference: <a href="https://github.com/rakeshvadnala/Identra/blob/main/docs/api.md">docs/api.md</a>
          </p>
        </aside>
        <section className="panel">
          <form className="request" onSubmit={send}>
            <label className="sr-only" htmlFor="ex-method">
              Method
            </label>
            <select id="ex-method" value={method} onChange={(e) => setMethod(e.target.value)}>
              {["GET", "POST", "PUT", "PATCH", "DELETE"].map((m) => (
                <option key={m}>{m}</option>
              ))}
            </select>
            <label className="sr-only" htmlFor="ex-path">
              Path
            </label>
            <input id="ex-path" className="mono" value={path} onChange={(e) => setPath(e.target.value)} spellCheck={false} />
            <button type="submit" className="primary" disabled={busy}>
              {busy ? "Sending…" : "Send"}
            </button>
          </form>
          <div className="field">
            <label htmlFor="ex-auth">Authorization header (optional)</label>
            <input id="ex-auth" className="mono" value={authorization} onChange={(e) => setAuthorization(e.target.value)} placeholder="Bearer idk_…  or  Basic base64(clientId:secret)" spellCheck={false} autoComplete="off" />
            <small className="hint">Leave empty to send the request as you, the signed-in admin. Fill it in to test a client or token.</small>
          </div>
          {method !== "GET" && method !== "DELETE" && (
            <div className="field">
              <label htmlFor="ex-body">Body (JSON)</label>
              <textarea id="ex-body" className="mono" rows={8} value={body} onChange={(e) => setBody(e.target.value)} spellCheck={false} />
            </div>
          )}
          {error && <p className="note note-bad">{error}</p>}
          {res && (
            <div className="response" aria-live="polite">
              <p>
                <strong className={res.status < 300 ? "ok" : res.status < 500 ? "warn" : "bad"}>{res.status}</strong> <span className="muted small">in {res.ms} ms, {res.type || "no body"}</span>
              </p>
              <pre className="json">{res.text || "(empty body)"}</pre>
            </div>
          )}
        </section>
      </div>
    </>
  );
}
