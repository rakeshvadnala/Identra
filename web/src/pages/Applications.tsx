import { useState } from "react";
import { api } from "../api";
import { Badge, Confirm, DataTable, Details, Drawer, ErrorNote, type FieldSpec, Form, Id, PageHead, Pager, useAsync, useList } from "../ui";

const appFields: FieldSpec[] = [
  { name: "name", label: "Name", required: true },
  { name: "description", label: "Description" },
  { name: "type", label: "Role in the estate", type: "select", required: true, options: [["target", "Target (accounts are provisioned into it)"], ["source", "Source (authoritative for identities)"], ["both", "Both"]] },
  { name: "provisioningMode", label: "Who changes accounts", type: "select", required: true, options: [["internal", "Identra, during lifecycle events"], ["external", "Your IGA platform, through SCIM or REST"]] },
  { name: "leaverAction", label: "On leaver", type: "select", required: true, options: [["disable", "Disable the account"], ["delete", "Delete the account"]] },
  { name: "enabled", label: "Enabled", type: "checkbox" },
  { name: "accountSchema", label: "Account schema (JSON)", type: "json", hint: 'For example [{ "name": "costCenter", "required": true }]. Leave [] to accept any attributes.' },
];
const DEFAULTS = { type: "target", provisioningMode: "internal", leaverAction: "disable", enabled: true, accountSchema: [] };

export function Applications({ params }: { params: Record<string, string> }) {
  const list = useList<any>("/api/v1/applications", { sort: "name" });
  const [open, setOpen] = useState<string | null>(params.id ?? null);
  const [creating, setCreating] = useState(false);
  return (
    <>
      <PageHead
        title="Applications"
        intro="Each application is a simulated target system with its own account schema, entitlements and SCIM endpoint."
        actions={
          <button type="button" className="primary" onClick={() => setCreating(true)}>
            Add application
          </button>
        }
      />
      <ErrorNote error={list.error} />
      <DataTable
        caption="Applications"
        loading={list.loading}
        rows={list.data?.items}
        sort={list.params.sort}
        onSort={(s) => list.set("sort", s)}
        onOpen={(r) => setOpen(r.id)}
        empty="No applications yet. Add one to start provisioning accounts into it."
        columns={[
          { label: "Name", sort: "name", render: (r) => r.name },
          { label: "Key", sort: "key", render: (r) => <Id>{r.key}</Id> },
          { label: "Provisioning", render: (r) => (r.provisioningMode === "external" ? <Badge tone="info">by your IGA</Badge> : "by Identra") },
          { label: "On leaver", render: (r) => r.leaverAction },
          { label: "Accounts", render: (r) => r._count.accounts, className: "num" },
          { label: "Entitlements", render: (r) => r._count.entitlements, className: "num" },
          { label: "Rules", render: (r) => r._count.birthrightRules, className: "num" },
          { label: "", render: (r) => !r.enabled && <Badge>disabled</Badge> },
        ]}
      />
      {list.data && <Pager total={list.data.total} limit={list.limit} offset={list.offset} onOffset={list.setOffset} />}
      {creating && (
        <Drawer title="Add application" onClose={() => setCreating(false)}>
          <Form
            fields={[{ name: "key", label: "Key", required: true, hint: "Lowercase letters, digits and -. Used in the SCIM URL." }, ...appFields]}
            initial={DEFAULTS}
            submitLabel="Add application"
            onSubmit={async (v) => {
              const a = await api<any>("/api/v1/applications", { body: v });
              setCreating(false);
              list.reload();
              setOpen(a.id);
            }}
          />
        </Drawer>
      )}
      {open && (
        <AppDrawer
          id={open}
          onClose={() => setOpen(null)}
          onChange={list.reload}
          onDeleted={() => {
            setOpen(null);
            list.reload();
          }}
        />
      )}
    </>
  );
}

function AppDrawer({ id, onClose, onChange, onDeleted }: { id: string; onClose: () => void; onChange: () => void; onDeleted: () => void }) {
  const { data: a, error, reload } = useAsync(() => api<any>(`/api/v1/applications/${id}`), [id]);
  const rules = useAsync(() => api<any>(`/api/v1/birthright-rules?applicationId=${id}&limit=500&sort=name`), [id]);
  const ents = useAsync(() => api<any>(`/api/v1/entitlements?applicationId=${id}&limit=500&sort=value`), [id]);
  const [editing, setEditing] = useState(false);
  const [addingRule, setAddingRule] = useState(false);
  const [ruleError, setRuleError] = useState<Error | null>(null);
  const scim = `${window.location.origin}/scim/v2/${a?.key ?? ""}`;

  return (
    <Drawer title={a?.name ?? "Application"} onClose={onClose}>
      <ErrorNote error={error} />
      {a && !editing && (
        <>
          <div className="drawer-actions">
            <a className="button" href={`#/accounts?applicationId=${a.id}`}>
              View accounts
            </a>
            <a className="button" href={`#/entitlements?applicationId=${a.id}`}>
              View entitlements
            </a>
            <button type="button" className="ghost" onClick={() => setEditing(true)}>
              Edit
            </button>
          </div>
          <Details
            items={[
              ["SCIM base URL", <Id>{scim}</Id>],
              ["Key", <Id>{a.key}</Id>],
              ["Description", a.description],
              ["Role", a.type],
              ["Provisioning", a.provisioningMode === "external" ? "Your IGA platform makes account changes; lifecycle events only record what it should do" : "Identra makes account changes during lifecycle events"],
              ["On leaver", a.leaverAction === "delete" ? "Delete the account" : "Disable the account"],
              ["Status", a.enabled ? "Enabled" : <Badge>disabled</Badge>],
            ]}
          />
          <h3>Account schema</h3>
          {a.accountSchema.length ? (
            <table className="mini">
              <thead>
                <tr>
                  <th>Attribute</th>
                  <th>Type</th>
                  <th>Required</th>
                  <th>Multi-valued</th>
                </tr>
              </thead>
              <tbody>
                {a.accountSchema.map((d: any) => (
                  <tr key={d.name}>
                    <td>
                      <Id>{d.name}</Id>
                    </td>
                    <td>{d.type ?? "string"}</td>
                    <td>{d.required ? "Yes" : ""}</td>
                    <td>{d.multiValued ? "Yes" : ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="muted">No schema: accounts accept any attributes.</p>
          )}

          <h3>Birthright rules</h3>
          <p className="muted small">During lifecycle events, identities matching every criterion get these entitlements (and an account, if they have none).</p>
          <ErrorNote error={ruleError} />
          <ul className="rule-list">
            {rules.data?.items.map((r: any) => (
              <li key={r.id} className={r.enabled ? "" : "is-off"}>
                <div>
                  <strong>{r.name}</strong>
                  {!r.enabled && <Badge>off</Badge>}
                  <div className="small">
                    {Object.keys(r.criteria).length ? Object.entries(r.criteria).map(([k, v]) => `${k} is ${v}`).join(" and ") : "Everyone"} gets {r.entitlements.map((e: any) => e.displayName ?? e.value).join(", ")}
                  </div>
                </div>
                <span className="row-actions">
                  <button type="button" className="ghost small" onClick={() => api(`/api/v1/birthright-rules/${r.id}`, { method: "PATCH", body: { enabled: !r.enabled } }).then(rules.reload, setRuleError)}>
                    {r.enabled ? "Turn off" : "Turn on"}
                  </button>
                  <button type="button" className="ghost small" onClick={() => api(`/api/v1/birthright-rules/${r.id}`, { method: "DELETE" }).then(rules.reload, setRuleError)}>
                    Delete
                  </button>
                </span>
              </li>
            ))}
          </ul>
          {rules.data?.items.length === 0 && <p className="muted">No rules. Accounts here are only created through the API or SCIM.</p>}
          {addingRule ? (
            <RuleForm
              entitlements={ents.data?.items ?? []}
              onSubmit={async (body) => {
                await api("/api/v1/birthright-rules", { body: { ...body, applicationId: a.id } });
                setAddingRule(false);
                rules.reload();
                onChange();
              }}
            />
          ) : (
            <button type="button" onClick={() => setAddingRule(true)} disabled={!ents.data?.items.length} title={ents.data?.items.length ? undefined : "Add an entitlement first"}>
              Add rule
            </button>
          )}
          <div className="danger-zone">
            <Confirm
              label="Delete application"
              question={`Delete ${a.name} with its ${a._count.accounts} accounts and ${a._count.entitlements} entitlements?`}
              onConfirm={async () => {
                await api(`/api/v1/applications/${a.id}`, { method: "DELETE" });
                onDeleted();
              }}
            />
          </div>
        </>
      )}
      {a && editing && (
        <Form
          mode="edit"
          fields={appFields}
          initial={a}
          submitLabel="Save changes"
          onSubmit={async (v) => {
            await api(`/api/v1/applications/${a.id}`, { method: "PATCH", body: v });
            setEditing(false);
            reload();
            onChange();
          }}
        />
      )}
    </Drawer>
  );
}

function RuleForm({ entitlements, onSubmit }: { entitlements: any[]; onSubmit: (body: Record<string, unknown>) => Promise<unknown> }) {
  const [name, setName] = useState("");
  const [criteria, setCriteria] = useState({ department: "", title: "", location: "" });
  const [picked, setPicked] = useState<string[]>([]);
  const [error, setError] = useState<Error | null>(null);
  return (
    <form
      className="form"
      onSubmit={(e) => {
        e.preventDefault();
        setError(null);
        onSubmit({ name, entitlementIds: picked, criteria: Object.fromEntries(Object.entries(criteria).filter(([, v]) => v.trim())) }).catch(setError);
      }}
    >
      <div className="field">
        <label htmlFor="rule-name">Rule name (required)</label>
        <input id="rule-name" value={name} onChange={(e) => setName(e.target.value)} />
      </div>
      <fieldset>
        <legend>Applies to identities whose (leave all empty for everyone)</legend>
        {(["department", "title", "location"] as const).map((k) => (
          <div className="field" key={k}>
            <label htmlFor={`rule-${k}`}>{k === "title" ? "Job title is" : `${k[0]!.toUpperCase()}${k.slice(1)} is`}</label>
            <input id={`rule-${k}`} value={criteria[k]} onChange={(e) => setCriteria((c) => ({ ...c, [k]: e.target.value }))} />
          </div>
        ))}
      </fieldset>
      <fieldset>
        <legend>Grants (required)</legend>
        {entitlements.map((e) => (
          <label key={e.id} className="check">
            <input type="checkbox" checked={picked.includes(e.id)} onChange={(ev) => setPicked((p) => (ev.target.checked ? [...p, e.id] : p.filter((x) => x !== e.id)))} />
            {e.displayName ?? e.value} <span className="muted small">{e.type}</span>
            {e.privileged && <Badge tone="bad">privileged</Badge>}
          </label>
        ))}
      </fieldset>
      <ErrorNote error={error} />
      <div className="form-actions">
        <button type="submit" className="primary">
          Add rule
        </button>
      </div>
    </form>
  );
}
