import { useState } from "react";
import { api } from "../api";
import { Badge, Confirm, DataTable, Details, Drawer, ErrorNote, type FieldSpec, FilterSelect, Form, Id, PageHead, Pager, SearchBox, fullName, sensitivityTone, statusTone, useAsync, useList } from "../ui";

const SENSITIVITY = ["low", "medium", "high", "critical"];
const fields: FieldSpec[] = [
  { name: "value", label: "Native value", required: true, hint: "The value in the target, such as a group CN or role code." },
  { name: "displayName", label: "Display name" },
  { name: "description", label: "Description" },
  { name: "privileged", label: "Privileged", type: "checkbox" },
  { name: "sensitivity", label: "Sensitivity", type: "select", required: true, options: SENSITIVITY },
];

export function Entitlements({ params }: { params: Record<string, string> }) {
  const apps = useAsync(() => api<any>("/api/v1/applications?limit=500&sort=name"), []);
  const list = useList<any>("/api/v1/entitlements", { applicationId: params.applicationId ?? "", type: "", privileged: "", sensitivity: "", sort: "value" });
  const [open, setOpen] = useState<string | null>(params.id ?? null);
  const [creating, setCreating] = useState(false);
  const appOptions = (apps.data?.items ?? []).map((a: any) => [a.id, a.name] as [string, string]);

  return (
    <>
      <PageHead
        title="Groups and entitlements"
        intro="Groups, roles and permissions in each application. Groups are also served as SCIM Groups."
        actions={
          <button type="button" className="primary" onClick={() => setCreating(true)} disabled={!appOptions.length}>
            Add entitlement
          </button>
        }
      />
      <div className="toolbar">
        <SearchBox label="Search value or name" value={list.params.q ?? ""} onChange={(v) => list.set("q", v)} />
        <FilterSelect label="Application" value={list.params.applicationId ?? ""} options={appOptions} onChange={(v) => list.set("applicationId", v)} />
        <FilterSelect label="Type" value={list.params.type ?? ""} options={["group", "role", "permission"]} onChange={(v) => list.set("type", v)} />
        <FilterSelect label="Privileged" value={list.params.privileged ?? ""} options={[["true", "Privileged"], ["false", "Not privileged"]]} onChange={(v) => list.set("privileged", v)} />
        <FilterSelect label="Sensitivity" value={list.params.sensitivity ?? ""} options={SENSITIVITY} onChange={(v) => list.set("sensitivity", v)} />
      </div>
      <ErrorNote error={list.error} />
      <DataTable
        caption="Entitlements"
        loading={list.loading}
        rows={list.data?.items}
        sort={list.params.sort}
        onSort={(s) => list.set("sort", s)}
        onOpen={(r) => setOpen(r.id)}
        empty="No entitlements match these filters."
        columns={[
          { label: "Name", sort: "displayName", render: (r) => r.displayName ?? r.value },
          { label: "Value", sort: "value", render: (r) => <Id>{r.value}</Id> },
          { label: "Type", sort: "type", render: (r) => r.type },
          { label: "Application", render: (r) => r.application.name },
          { label: "Sensitivity", sort: "sensitivity", render: (r) => <Badge tone={sensitivityTone(r.sensitivity)}>{r.sensitivity}</Badge> },
          { label: "Privileged", render: (r) => r.privileged && <Badge tone="bad">privileged</Badge> },
          { label: "Members", render: (r) => r._count.members, className: "num" },
        ]}
      />
      {list.data && <Pager total={list.data.total} limit={list.limit} offset={list.offset} onOffset={list.setOffset} />}
      {creating && (
        <Drawer title="Add entitlement" onClose={() => setCreating(false)}>
          <Form
            fields={[{ name: "applicationId", label: "Application", type: "select", required: true, options: appOptions }, { name: "type", label: "Type", required: true, hint: "group, role, permission, or your own." }, ...fields]}
            initial={{ applicationId: list.params.applicationId || appOptions[0]?.[0], type: "group", sensitivity: "low" }}
            submitLabel="Add entitlement"
            onSubmit={async (v) => {
              const e = await api<any>("/api/v1/entitlements", { body: v });
              setCreating(false);
              list.reload();
              setOpen(e.id);
            }}
          />
        </Drawer>
      )}
      {open && (
        <EntitlementDrawer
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

function EntitlementDrawer({ id, onClose, onChange, onDeleted }: { id: string; onClose: () => void; onChange: () => void; onDeleted: () => void }) {
  const { data: e, error, reload } = useAsync(() => api<any>(`/api/v1/entitlements/${id}`), [id]);
  const members = useAsync(() => api<any>(`/api/v1/accounts?entitlementId=${id}&limit=100&sort=nativeId`), [id]);
  const [editing, setEditing] = useState(false);
  return (
    <Drawer title={e ? (e.displayName ?? e.value) : "Entitlement"} onClose={onClose}>
      <ErrorNote error={error} />
      {e && !editing && (
        <>
          <div className="drawer-actions">
            <button type="button" className="ghost" onClick={() => setEditing(true)}>
              Edit
            </button>
          </div>
          <Details
            items={[
              ["Application", <a href={`#/applications?id=${e.application.id}`}>{e.application.name}</a>],
              ["Type", e.type],
              ["Native value", <Id>{e.value}</Id>],
              ["Description", e.description],
              ["Privileged", e.privileged ? <Badge tone="bad">privileged</Badge> : "No"],
              ["Sensitivity", <Badge tone={sensitivityTone(e.sensitivity)}>{e.sensitivity}</Badge>],
              ["Identra ID", <Id>{e.id}</Id>],
            ]}
          />
          <h3>Members ({members.data?.total ?? "…"})</h3>
          {members.data?.items.length === 0 && <p className="muted">No accounts hold this entitlement.</p>}
          <ul className="ent-list">
            {members.data?.items.map((a: any) => (
              <li key={a.id}>
                <a href={`#/accounts?id=${a.id}`}>
                  <Id>{a.nativeId}</Id> {a.identity ? fullName(a.identity) : <Badge tone="bad">No owner</Badge>}
                </a>
                {a.status !== "enabled" && <Badge tone={statusTone(a.status)}>{a.status}</Badge>}
              </li>
            ))}
          </ul>
          {(members.data?.total ?? 0) > 100 && (
            <a href={`#/accounts?entitlementId=${e.id}`}>See all {members.data.total} members</a>
          )}
          <div className="danger-zone">
            <Confirm
              label="Delete entitlement"
              question="Delete this entitlement and remove it from every account?"
              onConfirm={async () => {
                await api(`/api/v1/entitlements/${e.id}`, { method: "DELETE" });
                onDeleted();
              }}
            />
          </div>
        </>
      )}
      {e && editing && (
        <Form
          mode="edit"
          fields={fields}
          initial={e}
          submitLabel="Save changes"
          onSubmit={async (v) => {
            await api(`/api/v1/entitlements/${e.id}`, { method: "PATCH", body: v });
            setEditing(false);
            reload();
            onChange();
          }}
        />
      )}
    </Drawer>
  );
}
