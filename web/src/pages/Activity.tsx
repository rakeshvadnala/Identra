import { useState } from "react";
import { api } from "../api";
import { AccessDiff, Badge, DataTable, Details, Drawer, ErrorNote, FilterSelect, Id, JsonBlock, PageHead, Pager, SearchBox, fullName, statusTone, useAppNames, useAsync, useList, when } from "../ui";

export function Activity({ params }: { params: Record<string, string> }) {
  const [tab, setTab] = useState<"events" | "audit">(params.tab === "audit" ? "audit" : "events");
  return (
    <>
      <PageHead title="Events and audit" intro="Lifecycle events record every step they took. The audit log records every change from the API, SCIM and lifecycle events." />
      <div className="segmented" role="tablist" aria-label="View">
        <button type="button" role="tab" aria-selected={tab === "events"} onClick={() => setTab("events")}>
          Lifecycle events
        </button>
        <button type="button" role="tab" aria-selected={tab === "audit"} onClick={() => setTab("audit")}>
          Audit log
        </button>
      </div>
      {tab === "events" ? <Events openId={params.event} /> : <Audit />}
    </>
  );
}

function Events({ openId }: { openId?: string }) {
  const list = useList<any>("/api/v1/lifecycle/events", { type: "", status: "", dryRun: "", sort: "-createdAt" });
  const [open, setOpen] = useState<string | null>(openId ?? null);
  return (
    <div role="tabpanel">
      <div className="toolbar">
        <FilterSelect label="Event" value={list.params.type ?? ""} options={["joiner", "mover", "leaver", "rehire"]} onChange={(v) => list.set("type", v)} />
        <FilterSelect label="Result" value={list.params.status ?? ""} options={["success", "failed"]} onChange={(v) => list.set("status", v)} />
        <FilterSelect label="Previews" value={list.params.dryRun ?? ""} options={[["false", "Hide previews"], ["true", "Only previews"]]} onChange={(v) => list.set("dryRun", v)} />
      </div>
      <ErrorNote error={list.error} />
      <DataTable
        caption="Lifecycle events"
        loading={list.loading}
        rows={list.data?.items}
        sort={list.params.sort}
        onSort={(s) => list.set("sort", s)}
        onOpen={(r) => setOpen(r.id)}
        empty={<>No events yet. <a href="#/lifecycle">Simulate one</a>.</>}
        columns={[
          { label: "When", sort: "createdAt", render: (r) => when(r.createdAt) },
          { label: "Event", sort: "type", render: (r) => <span className="cap">{r.type}</span> },
          { label: "Identity", render: (r) => (r.identity ? `${fullName(r.identity)} (${r.identity.employeeId})` : r.input?.employeeId ?? "") },
          { label: "Steps", render: (r) => r._count.steps, className: "num" },
          { label: "Result", sort: "status", render: (r) => <Badge tone={statusTone(r.status)}>{r.status}</Badge> },
          { label: "", render: (r) => r.dryRun && <Badge tone="info">preview</Badge> },
          { label: "By", render: (r) => r.actor },
        ]}
      />
      {list.data && <Pager total={list.data.total} limit={list.limit} offset={list.offset} onOffset={list.setOffset} />}
      {open && <EventDrawer id={open} onClose={() => setOpen(null)} />}
    </div>
  );
}

function EventDrawer({ id, onClose }: { id: string; onClose: () => void }) {
  const { data: e, error } = useAsync(() => api<any>(`/api/v1/lifecycle/events/${id}`), [id]);
  const appNames = useAppNames();
  return (
    <Drawer title={e ? `${e.type[0].toUpperCase()}${e.type.slice(1)} event` : "Event"} onClose={onClose}>
      <ErrorNote error={error} />
      {e && (
        <>
          <Details
            items={[
              ["Result", <Badge tone={statusTone(e.status)}>{e.status}</Badge>],
              ["Identity", e.identity ? <a href={`#/identities?id=${e.identity.id}`}>{fullName(e.identity)} ({e.identity.employeeId})</a> : ""],
              ["Preview only", e.dryRun ? "Yes, nothing was saved" : "No"],
              ["When", when(e.createdAt)],
              ["By", e.actor],
              ["Error", e.error],
              ["Event ID", <Id>{e.id}</Id>],
            ]}
          />
          <h3>Changes</h3>
          <AccessDiff steps={e.steps} appNames={appNames} />
          <h3>Request</h3>
          <JsonBlock value={e.input} />
          {e.before && (
            <>
              <h3>Identity before</h3>
              <JsonBlock value={e.before} />
            </>
          )}
          {e.after && (
            <>
              <h3>Identity after</h3>
              <JsonBlock value={e.after} />
            </>
          )}
        </>
      )}
    </Drawer>
  );
}

function Audit() {
  const list = useList<any>("/api/v1/audit", { source: "", targetType: "", success: "", sort: "-at" });
  const [open, setOpen] = useState<any>(null);
  return (
    <div role="tabpanel">
      <div className="toolbar">
        <SearchBox label="Search message or actor" value={list.params.q ?? ""} onChange={(v) => list.set("q", v)} />
        <FilterSelect label="Source" value={list.params.source ?? ""} options={[["rest", "REST API"], ["scim", "SCIM"], ["lifecycle", "Lifecycle"], ["ui", "Admin UI"]]} onChange={(v) => list.set("source", v)} />
        <FilterSelect label="Target" value={list.params.targetType ?? ""} options={["identity", "account", "application", "entitlement", "birthright-rule", "api-client", "api-token", "system"]} onChange={(v) => list.set("targetType", v)} />
      </div>
      <ErrorNote error={list.error} />
      <DataTable
        caption="Audit log"
        loading={list.loading}
        rows={list.data?.items}
        sort={list.params.sort}
        onSort={(s) => list.set("sort", s)}
        onOpen={setOpen}
        empty="No audit entries match."
        columns={[
          { label: "When", sort: "at", render: (r) => when(r.at) },
          { label: "Source", render: (r) => r.source },
          { label: "Action", sort: "action", render: (r) => r.action },
          { label: "Target", sort: "targetType", render: (r) => r.targetType },
          { label: "By", render: (r) => r.actor },
          { label: "Message", render: (r) => <span className="truncate">{r.message}</span> },
          { label: "", render: (r) => !r.success && <Badge tone="bad">failed</Badge> },
        ]}
      />
      {list.data && <Pager total={list.data.total} limit={list.limit} offset={list.offset} onOffset={list.setOffset} />}
      {open && (
        <Drawer title={`${open.action} ${open.targetType}`} onClose={() => setOpen(null)}>
          <Details
            items={[
              ["When", when(open.at)],
              ["By", open.actor],
              ["Source", open.source],
              ["Target ID", open.targetId && <Id>{open.targetId}</Id>],
              ["Request ID", open.requestId && <Id>{open.requestId}</Id>],
              ["Message", open.message],
            ]}
          />
          {open.before && (
            <>
              <h3>Before</h3>
              <JsonBlock value={open.before} />
            </>
          )}
          {open.after && (
            <>
              <h3>After</h3>
              <JsonBlock value={open.after} />
            </>
          )}
        </Drawer>
      )}
    </div>
  );
}
