import { useState } from "react";
import { api } from "../api";
import { Badge, Confirm, DataTable, Details, Drawer, ErrorNote, type FieldSpec, FilterSelect, Form, Id, PageHead, Pager, SearchBox, day, fullName, go, statusTone, useAsync, useList } from "../ui";

export interface Identity {
  id: string;
  employeeId: string;
  firstName: string;
  lastName: string;
  displayName: string | null;
  email: string;
  department: string | null;
  title: string | null;
  location: string | null;
  managerId: string | null;
  status: string;
  hireDate: string | null;
  terminationDate: string | null;
  attributes: Record<string, unknown>;
}

const STATUSES = ["active", "inactive", "terminated"];
const DEPARTMENTS = ["Executive", "Engineering", "Finance", "Sales", "Human Resources", "IT Operations"];

export const identityFields: FieldSpec[] = [
  { name: "employeeId", label: "Employee ID", required: true },
  { name: "firstName", label: "First name", required: true },
  { name: "lastName", label: "Last name", required: true },
  { name: "email", label: "Email", type: "email", required: true },
  { name: "displayName", label: "Display name" },
  { name: "department", label: "Department" },
  { name: "title", label: "Job title" },
  { name: "location", label: "Location" },
  { name: "managerId", label: "Manager ID", hint: "The manager's Identra ID (a UUID)." },
  { name: "hireDate", label: "Hire date", type: "date" },
];

export function Identities({ params }: { params: Record<string, string> }) {
  const list = useList<Identity & { manager?: unknown }>("/api/v1/identities", { status: params.status ?? "", department: params.department ?? "", sort: "lastName" });
  const [open, setOpen] = useState<string | null>(params.id ?? null);
  const [creating, setCreating] = useState(false);

  return (
    <>
      <PageHead
        title="Identities"
        intro="People from the simulated HR source. Changing them here edits the record directly; to see the access that follows, use Lifecycle."
        actions={
          <>
            <button type="button" onClick={() => go("lifecycle", { type: "joiner" })}>
              Simulate a joiner
            </button>
            <button type="button" className="primary" onClick={() => setCreating(true)}>
              Add identity
            </button>
          </>
        }
      />
      <div className="toolbar">
        <SearchBox label="Search name, email or employee ID" value={list.params.q ?? ""} onChange={(v) => list.set("q", v)} />
        <FilterSelect label="Status" value={list.params.status ?? ""} options={STATUSES} onChange={(v) => list.set("status", v)} />
        <FilterSelect label="Department" value={list.params.department ?? ""} options={DEPARTMENTS} onChange={(v) => list.set("department", v)} />
      </div>
      <ErrorNote error={list.error} />
      <DataTable
        caption="Identities"
        loading={list.loading}
        rows={list.data?.items}
        sort={list.params.sort}
        onSort={(s) => list.set("sort", s)}
        onOpen={(r) => setOpen(r.id)}
        empty={list.params.q || list.params.status || list.params.department ? "No identities match these filters." : "No identities yet. Add one, or load the sample data from System."}
        columns={[
          { label: "Employee ID", sort: "employeeId", render: (r) => <Id>{r.employeeId}</Id> },
          { label: "Name", sort: "lastName", render: (r) => fullName(r) },
          { label: "Email", sort: "email", render: (r) => r.email },
          { label: "Department", sort: "department", render: (r) => r.department },
          { label: "Title", sort: "title", render: (r) => r.title },
          { label: "Status", sort: "status", render: (r) => <Badge tone={statusTone(r.status)}>{r.status}</Badge> },
        ]}
      />
      {list.data && <Pager total={list.data.total} limit={list.limit} offset={list.offset} onOffset={list.setOffset} />}

      {creating && (
        <Drawer title="Add identity" onClose={() => setCreating(false)}>
          <p className="muted">This only creates the record. A joiner event also creates birthright accounts and access.</p>
          <Form
            fields={[...identityFields, { name: "status", label: "Status", type: "select", options: STATUSES }]}
            submitLabel="Add identity"
            onSubmit={async (v) => {
              const p = await api<Identity>("/api/v1/identities", { body: v });
              setCreating(false);
              list.reload();
              setOpen(p.id);
            }}
          />
        </Drawer>
      )}
      {open && (
        <IdentityDrawer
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

function IdentityDrawer({ id, onClose, onChange, onDeleted }: { id: string; onClose: () => void; onChange: () => void; onDeleted: () => void }) {
  const { data: p, error, reload } = useAsync(() => api<any>(`/api/v1/identities/${id}`), [id]);
  const [editing, setEditing] = useState(false);
  const [adding, setAdding] = useState(false);
  const apps = useAsync(() => api<any>("/api/v1/applications?limit=500&sort=name"), []);
  const done = () => {
    reload();
    onChange();
  };

  return (
    <Drawer title={p ? fullName(p) : "Identity"} onClose={onClose}>
      <ErrorNote error={error} />
      {p && !editing && (
        <>
          <div className="drawer-actions">
            {p.status === "terminated" ? (
              <button type="button" onClick={() => go("lifecycle", { type: "rehire", employeeId: p.employeeId })}>
                Simulate rehire
              </button>
            ) : (
              <>
                <button type="button" onClick={() => go("lifecycle", { type: "mover", employeeId: p.employeeId })}>
                  Simulate move
                </button>
                <button type="button" onClick={() => go("lifecycle", { type: "leaver", employeeId: p.employeeId })}>
                  Simulate leaver
                </button>
              </>
            )}
            <button type="button" className="ghost" onClick={() => setEditing(true)}>
              Edit
            </button>
          </div>
          <Details
            items={[
              ["Status", <Badge tone={statusTone(p.status)}>{p.status}</Badge>],
              ["Employee ID", <Id>{p.employeeId}</Id>],
              ["Email", p.email],
              ["Department", p.department],
              ["Title", p.title],
              ["Location", p.location],
              ["Manager", p.manager ? <a href={`#/identities?id=${p.manager.id}`}>{fullName(p.manager)}</a> : ""],
              ["Hired", day(p.hireDate)],
              ["Terminated", day(p.terminationDate)],
              ["Identra ID", <Id>{p.id}</Id>],
            ]}
          />
          <h3>Accounts ({p.accounts.length})</h3>
          {p.accounts.length === 0 && <p className="muted">No accounts. A joiner creates them from birthright rules, or add one here.</p>}
          <ul className="account-cards">
            {p.accounts.map((a: any) => (
              <li key={a.id}>
                <div className="account-head">
                  <a href={`#/accounts?id=${a.id}`}>
                    <strong>{a.application.name}</strong> <Id>{a.nativeId}</Id>
                  </a>
                  <Badge tone={statusTone(a.status)}>{a.status}</Badge>
                </div>
                {a.entitlements.length > 0 && (
                  <ul className="chips">
                    {a.entitlements.map((m: any) => (
                      <li key={m.entitlementId} className={m.entitlement.privileged ? "chip chip-priv" : "chip"} title={m.birthright ? "Granted by a birthright rule" : "Granted directly"}>
                        {m.entitlement.displayName ?? m.entitlement.value}
                        {m.entitlement.privileged && <span className="sr-only"> (privileged)</span>}
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            ))}
          </ul>
          {adding ? (
            <Form
              fields={[
                { name: "applicationId", label: "Application", type: "select", required: true, options: (apps.data?.items ?? []).map((a: any) => [a.id, a.name]) },
                { name: "nativeId", label: "Account name", required: true, hint: "The username in that application." },
                { name: "password", label: "Password", type: "password" },
              ]}
              initial={{ applicationId: apps.data?.items[0]?.id ?? "", nativeId: `${p.firstName}.${p.lastName}`.toLowerCase() }}
              submitLabel="Create account"
              onSubmit={async (v) => {
                await api("/api/v1/accounts", { body: { ...v, identityId: p.id, displayName: fullName(p) } });
                setAdding(false);
                done();
              }}
            />
          ) : (
            <button type="button" onClick={() => setAdding(true)}>
              Add account
            </button>
          )}
          <div className="danger-zone">
            <Confirm
              label="Delete identity"
              question="Delete this identity? Its accounts stay and become orphans."
              onConfirm={async () => {
                await api(`/api/v1/identities/${p.id}`, { method: "DELETE" });
                onDeleted();
              }}
            />
          </div>
        </>
      )}
      {p && editing && (
        <Form
          mode="edit"
          fields={[...identityFields, { name: "status", label: "Status", type: "select", required: true, options: STATUSES }, { name: "terminationDate", label: "Termination date", type: "date" }, { name: "attributes", label: "Extra attributes (JSON)", type: "json" }]}
          initial={p}
          submitLabel="Save changes"
          onSubmit={async (v) => {
            await api(`/api/v1/identities/${p.id}`, { method: "PATCH", body: v });
            setEditing(false);
            done();
          }}
        />
      )}
    </Drawer>
  );
}
