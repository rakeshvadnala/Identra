import { useState } from "react";
import { api } from "../api";
import { Badge, Confirm, ErrorNote, Id, useAsync, when } from "../ui";

const SCOPES: [string, string][] = [
  ["read", "Read"],
  ["write", "Read and write"],
  ["admin", "Admin (also manages credentials and resets data)"],
];

function ScopePicker({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <fieldset>
      <legend>Access</legend>
      {SCOPES.map(([v, l]) => (
        <label key={v} className="check">
          <input type="radio" name="scope" checked={value === v} onChange={() => onChange(v)} /> {l}
        </label>
      ))}
    </fieldset>
  );
}

function Secret({ label, value, onDone }: { label: string; value: string; onDone: () => void }) {
  return (
    <div className="secret" role="status">
      <strong>{label}</strong>
      <span className="small">Copy it now. Identra stores only a hash and cannot show it again.</span>
      <code>{value}</code>
      <button type="button" onClick={onDone}>
        I've copied it
      </button>
    </div>
  );
}

const access = (scopes: string[]) => (scopes.includes("admin") ? "Admin" : scopes.includes("write") ? "Read and write" : "Read");

/** API clients (HTTP Basic and OAuth2 client credentials) and static API tokens. */
export function Credentials({ methods }: { methods: string[] }) {
  const clients = useAsync(() => api<any>("/api/v1/credentials/clients"), []);
  const tokens = useAsync(() => api<any>("/api/v1/credentials/tokens"), []);
  const [shown, setShown] = useState<{ label: string; value: string } | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [clientForm, setClientForm] = useState({ name: "", scope: "write" });
  const [tokenForm, setTokenForm] = useState({ name: "", scope: "read", days: "" });
  const origin = window.location.origin;
  const run = (p: Promise<unknown>, reload: () => void) => {
    setError(null);
    p.then(reload, setError);
  };

  return (
    <>
      <section className="panel" aria-labelledby="clients-h">
        <h2 id="clients-h">API clients</h2>
        <p className="muted small">
          A client's ID and secret work as the user name and password for HTTP Basic, and for the OAuth 2.0 client credentials grant at <Id>{`${origin}/oauth/token`}</Id>.
          {!methods.includes("basic") && !methods.includes("oauth2") && " Neither method is enabled in AUTH_METHODS, so clients can't sign in yet."}
        </p>
        <ErrorNote error={error ?? clients.error} />
        {shown && <Secret {...shown} onDone={() => setShown(null)} />}
        {clients.data?.items.length ? (
          <ul className="ent-list">
            {clients.data.items.map((c: any) => (
              <li key={c.id}>
                <span>
                  <strong>{c.name}</strong> {!c.enabled && <Badge>disabled</Badge>}
                  <br />
                  <span className="small">
                    Client ID <Id>{c.id}</Id>
                  </span>
                  <br />
                  <span className="muted small">
                    {access(c.scopes)}, {c.lastUsedAt ? `last used ${when(c.lastUsedAt)}` : "never used"}
                  </span>
                </span>
                <span className="row-actions">
                  <button type="button" className="ghost small" onClick={() => run(api(`/api/v1/credentials/clients/${c.id}`, { method: "PATCH", body: { enabled: !c.enabled } }), clients.reload)}>
                    {c.enabled ? "Disable" : "Enable"}
                  </button>
                  <button
                    type="button"
                    className="ghost small"
                    onClick={() =>
                      run(
                        api<any>(`/api/v1/credentials/clients/${c.id}/secret`, { method: "POST" }).then((r) => setShown({ label: `New secret for ${c.name}`, value: r.clientSecret })),
                        clients.reload,
                      )
                    }
                  >
                    New secret
                  </button>
                  <Confirm label="Delete" question={`Delete ${c.name}?`} onConfirm={() => api(`/api/v1/credentials/clients/${c.id}`, { method: "DELETE" }).then(clients.reload)} />
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted">No clients yet. Add one for each IGA connector you configure.</p>
        )}
        <form
          className="form"
          onSubmit={(e) => {
            e.preventDefault();
            run(
              api<any>("/api/v1/credentials/clients", { body: { name: clientForm.name, scopes: [clientForm.scope] } }).then((r) => {
                setShown({ label: `Secret for ${r.client.name} (client ID ${r.client.id})`, value: r.clientSecret });
                setClientForm({ name: "", scope: "write" });
              }),
              clients.reload,
            );
          }}
        >
          <div className="field">
            <label htmlFor="cl-name">New client name</label>
            <input id="cl-name" value={clientForm.name} onChange={(e) => setClientForm({ ...clientForm, name: e.target.value })} placeholder="For example sailpoint-isc" />
          </div>
          <ScopePicker value={clientForm.scope} onChange={(scope) => setClientForm({ ...clientForm, scope })} />
          <div className="form-actions">
            <button type="submit" className="primary" disabled={!clientForm.name.trim()}>
              Add client
            </button>
          </div>
        </form>
      </section>

      <section className="panel" aria-labelledby="tokens-h">
        <h2 id="tokens-h">API tokens</h2>
        <p className="muted small">
          Static bearer tokens: send <Id>Authorization: Bearer &lt;token&gt;</Id>.{!methods.includes("token") && " Token authentication is not enabled in AUTH_METHODS."}
        </p>
        <ErrorNote error={tokens.error} />
        {tokens.data?.items.length ? (
          <ul className="ent-list">
            {tokens.data.items.map((t: any) => (
              <li key={t.id}>
                <span>
                  <strong>{t.name}</strong>
                  <br />
                  <span className="muted small">
                    {access(t.scopes)}, {t.expiresAt ? `expires ${when(t.expiresAt)}` : "no expiry"}, {t.lastUsedAt ? `last used ${when(t.lastUsedAt)}` : "never used"}
                  </span>
                </span>
                <Confirm label="Revoke" question={`Revoke ${t.name}?`} onConfirm={() => api(`/api/v1/credentials/tokens/${t.id}`, { method: "DELETE" }).then(tokens.reload)} />
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted">No tokens yet.</p>
        )}
        <form
          className="form"
          onSubmit={(e) => {
            e.preventDefault();
            run(
              api<any>("/api/v1/credentials/tokens", { body: { name: tokenForm.name, scopes: [tokenForm.scope], ...(tokenForm.days && { expiresInDays: Number(tokenForm.days) }) } }).then((r) => {
                setShown({ label: `Token ${r.token.name}`, value: r.value });
                setTokenForm({ name: "", scope: "read", days: "" });
              }),
              tokens.reload,
            );
          }}
        >
          <div className="field">
            <label htmlFor="tk-name">New token name</label>
            <input id="tk-name" value={tokenForm.name} onChange={(e) => setTokenForm({ ...tokenForm, name: e.target.value })} placeholder="For example saviynt-test" />
          </div>
          <ScopePicker value={tokenForm.scope} onChange={(scope) => setTokenForm({ ...tokenForm, scope })} />
          <div className="field">
            <label htmlFor="tk-days">Expires after (days)</label>
            <input id="tk-days" type="number" min={1} max={3650} value={tokenForm.days} onChange={(e) => setTokenForm({ ...tokenForm, days: e.target.value })} placeholder="Never" />
          </div>
          <div className="form-actions">
            <button type="submit" className="primary" disabled={!tokenForm.name.trim()}>
              Create token
            </button>
          </div>
        </form>
      </section>
    </>
  );
}
