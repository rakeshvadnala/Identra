import { useState } from "react";
import { api } from "../api";
import { Badge, Confirm, DataTable, Details, Drawer, ErrorNote, FilterSelect, Form, Id, JsonBlock, PageHead, Pager, SearchBox, fullName, statusTone, useAsync, useList, when } from "../ui";

export function Accounts({ params }: { params: Record<string, string> }) {
  const apps = useAsync(() => api<any>("/api/v1/applications?limit=500&sort=name"), []);
  const list = useList<any>("/api/v1/accounts", {
    applicationId: params.applicationId ?? "",
    status: params.status ?? "",
    identityId: params.identityId ?? "",
    identityStatus: params.identityStatus ?? "",
    entitlementId: params.entitlementId ?? "",
    sort: "nativeId",
  });
  const [open, setOpen] = useState<string | null>(params.id ?? null);
  const owner = list.params.identityId === "null" ? "none" : list.params.identityStatus;

  return (
    <>
      <PageHead title="Accounts" intro="Accounts in each application, linked to their owner. Accounts with no owner are what IGA platforms report as orphans." />
      <div className="toolbar">
        <SearchBox label="Search account name" value={list.params.q ?? ""} onChange={(v) => list.set("q", v)} />
        <FilterSelect label="Application" value={list.params.applicationId ?? ""} options={(apps.data?.items ?? []).map((a: any) => [a.id, a.name])} onChange={(v) => list.set("applicationId", v)} />
        <FilterSelect label="Status" value={list.params.status ?? ""} options={["enabled", "disabled"]} onChange={(v) => list.set("status", v)} />
        <FilterSelect
          label="Owner"
          value={owner ?? ""}
          options={[["none", "No owner"], ["active", "Active"], ["inactive", "Inactive"], ["terminated", "Terminated"]]}
          onChange={(v) => {
            list.set("identityId", v === "none" ? "null" : "");
            list.set("identityStatus", v === "none" ? "" : v);
          }}
        />
        {list.params.entitlementId && (
          <button type="button" className="ghost" onClick={() => list.set("entitlementId", "")}>
            Clear entitlement filter
          </button>
        )}
      </div>
      <ErrorNote error={list.error} />
      <DataTable
        caption="Accounts"
        loading={list.loading}
        rows={list.data?.items}
        sort={list.params.sort}
        onSort={(s) => list.set("sort", s)}
        onOpen={(r) => setOpen(r.id)}
        empty="No accounts match these filters."
        columns={[
          { label: "Account", sort: "nativeId", render: (r) => <Id>{r.nativeId}</Id> },
          { label: "Application", render: (r) => r.application.name },
          { label: "Owner", render: (r) => (r.identity ? `${fullName(r.identity)} (${r.identity.employeeId})` : <Badge tone="bad">No owner</Badge>) },
          { label: "Owner status", render: (r) => r.identity && r.identity.status !== "active" && <Badge tone={statusTone(r.identity.status)}>{r.identity.status}</Badge> },
          { label: "Status", sort: "status", render: (r) => <Badge tone={statusTone(r.status)}>{r.status}</Badge> },
          { label: "Updated", sort: "updatedAt", render: (r) => when(r.updatedAt) },
        ]}
      />
      {list.data && <Pager total={list.data.total} limit={list.limit} offset={list.offset} onOffset={list.setOffset} />}
      {open && (
        <AccountDrawer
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

function AccountDrawer({ id, onClose, onChange, onDeleted }: { id: string; onClose: () => void; onChange: () => void; onDeleted: () => void }) {
  const { data: a, error, reload } = useAsync(() => api<any>(`/api/v1/accounts/${id}`), [id]);
  const ents = useAsync(() => (a ? api<any>(`/api/v1/entitlements?applicationId=${a.applicationId}&limit=500&sort=value`) : Promise.resolve(null)), [a?.applicationId]);
  const [actionError, setActionError] = useState<Error | null>(null);
  const [editing, setEditing] = useState(false);
  const act = (fn: () => Promise<unknown>) => () => {
    setActionError(null);
    fn().then(() => {
      reload();
      onChange();
    }, setActionError);
  };
  const held = new Set<string>((a?.entitlements ?? []).map((m: any) => m.entitlementId));
  const grantable = (ents.data?.items ?? []).filter((e: any) => !held.has(e.id));
  const [grant, setGrant] = useState("");

  return (
    <Drawer title={a ? `${a.nativeId} in ${a.application.name}` : "Account"} onClose={onClose}>
      <ErrorNote error={error ?? actionError} />
      {a && !editing && (
        <>
          <div className="drawer-actions">
            {a.status === "enabled" ? (
              <button type="button" onClick={act(() => api(`/api/v1/accounts/${a.id}/disable`, { method: "POST" }))}>
                Disable
              </button>
            ) : (
              <button type="button" onClick={act(() => api(`/api/v1/accounts/${a.id}/enable`, { method: "POST" }))}>
                Enable
              </button>
            )}
            <button type="button" className="ghost" onClick={() => setEditing(true)}>
              Edit
            </button>
          </div>
          <Details
            items={[
              ["Status", <Badge tone={statusTone(a.status)}>{a.status}</Badge>],
              ["Owner", a.identity ? <a href={`#/identities?id=${a.identity.id}`}>{fullName(a.identity)} ({a.identity.employeeId})</a> : <Badge tone="bad">No owner</Badge>],
              ["Display name", a.displayName],
              ["Application", <a href={`#/applications?id=${a.application.id}`}>{a.application.name}</a>],
              ["Created", when(a.createdAt)],
              ["Identra ID", <Id>{a.id}</Id>],
            ]}
          />
          <h3>Attributes</h3>
          {Object.keys(a.attributes).length ? <JsonBlock value={a.attributes} /> : <p className="muted">No attributes.</p>}
          <h3>Entitlements ({a.entitlements.length})</h3>
          {a.entitlements.length === 0 && <p className="muted">This account has no entitlements.</p>}
          <ul className="ent-list">
            {a.entitlements.map((m: any) => (
              <li key={m.entitlementId}>
                <span>
                  {m.entitlement.displayName ?? m.entitlement.value} <span className="muted small">{m.entitlement.type}</span>
                  {m.entitlement.privileged && <Badge tone="bad">privileged</Badge>}
                  {m.birthright && <Badge tone="info">birthright</Badge>}
                </span>
                <button type="button" className="ghost small" onClick={act(() => api(`/api/v1/accounts/${a.id}/entitlements/${m.entitlementId}`, { method: "DELETE" }))}>
                  Revoke
                </button>
              </li>
            ))}
          </ul>
          {grantable.length > 0 && (
            <div className="inline-form">
              <label>
                <span>Grant entitlement</span>
                <select value={grant} onChange={(e) => setGrant(e.target.value)}>
                  <option value="">Choose…</option>
                  {grantable.map((e: any) => (
                    <option key={e.id} value={e.id}>
                      {e.displayName ?? e.value} ({e.type}
                      {e.privileged ? ", privileged" : ""})
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                disabled={!grant}
                onClick={act(async () => {
                  await api(`/api/v1/accounts/${a.id}/entitlements`, { body: { entitlementIds: [grant] } });
                  setGrant("");
                })}
              >
                Grant
              </button>
            </div>
          )}
          <div className="danger-zone">
            <Confirm
              label="Deprovision account"
              question="Delete this account and its entitlement assignments?"
              onConfirm={async () => {
                await api(`/api/v1/accounts/${a.id}`, { method: "DELETE" });
                onDeleted();
              }}
            />
          </div>
        </>
      )}
      {a && editing && (
        <Form
          mode="edit"
          fields={[
            { name: "displayName", label: "Display name" },
            { name: "identityId", label: "Owner ID", hint: "The owner's Identra ID. Clear it to make the account an orphan." },
            { name: "password", label: "New password", type: "password" },
            { name: "attributes", label: "Attributes (JSON, merged; null removes a key)", type: "json" },
          ]}
          initial={{ ...a, attributes: {} }}
          submitLabel="Save changes"
          onSubmit={async (v) => {
            await api(`/api/v1/accounts/${a.id}`, { method: "PATCH", body: v });
            setEditing(false);
            reload();
            onChange();
          }}
        />
      )}
    </Drawer>
  );
}

