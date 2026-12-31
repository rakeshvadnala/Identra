import { api } from "../api";
import { Badge, Bars, ErrorNote, PageHead, StatusStrip, fullName, statusTone, useAsync, when } from "../ui";

interface Stats {
  identities: Record<string, number>;
  accounts: Record<string, number>;
  departments: { department: string; count: number }[];
  applications: { id: string; key: string; name: string; provisioningMode: string; enabled: number; disabled: number }[];
  findings: { orphanedAccounts: number; terminatedWithEnabledAccounts: number; inactiveWithEnabledAccounts: number; privilegedAssignments: number; privilegedOnOrphanedAccounts: number };
  recentEvents: { id: string; type: string; status: string; createdAt: string; identity: { employeeId: string; firstName: string; lastName: string } | null; _count: { steps: number } }[];
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function Dashboard() {
  const { data, error } = useAsync(() => api<Stats>("/api/v1/stats"), []);
  if (error) return <ErrorNote error={error} />;
  if (!data) return <p className="muted">Loading…</p>;
  const f = data.findings;
  const findings = [
    { n: f.terminatedWithEnabledAccounts, text: `${plural(f.terminatedWithEnabledAccounts, "enabled account belongs", "enabled accounts belong")} to terminated identities`, href: "#/accounts?status=enabled&identityStatus=terminated", tone: "bad" as const },
    { n: f.orphanedAccounts, text: `${plural(f.orphanedAccounts, "account has", "accounts have")} no owner`, href: "#/accounts?identityId=null", tone: "bad" as const },
    { n: f.privilegedOnOrphanedAccounts, text: `${plural(f.privilegedOnOrphanedAccounts, "privileged assignment sits", "privileged assignments sit")} on orphaned accounts`, href: "#/accounts?identityId=null", tone: "bad" as const },
    { n: f.inactiveWithEnabledAccounts, text: `${plural(f.inactiveWithEnabledAccounts, "enabled account belongs", "enabled accounts belong")} to inactive identities`, href: "#/accounts?status=enabled&identityStatus=inactive", tone: "warn" as const },
  ];
  const open = findings.filter((x) => x.n > 0);

  return (
    <>
      <PageHead title="Dashboard" intro="What an access review or a leaver audit would find in the simulated estate right now." />
      <section className="panel findings" aria-labelledby="findings-h">
        <h2 id="findings-h">{open.length ? `${plural(open.length, "finding", "findings")} to test your controls against` : "No findings"}</h2>
        {open.length ? (
          <ul>
            {open.map((x) => (
              <li key={x.text} className={`finding finding-${x.tone}`}>
                <a href={x.href}>{x.text}</a>
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted">Every enabled account has an active owner. Run a leaver without its accounts, or create an account with no identity, to give your IGA platform something to find.</p>
        )}
        <p className="muted small">{plural(f.privilegedAssignments, "privileged entitlement assignment", "privileged entitlement assignments")} in total.</p>
      </section>

      <div className="grid-2">
        <section className="panel" aria-labelledby="status-h">
          <h2 id="status-h">Status</h2>
          <StatusStrip label="Identities" counts={data.identities} order={["active", "inactive", "terminated"]} />
          <StatusStrip label="Accounts" counts={data.accounts} order={["enabled", "disabled"]} />
        </section>
        <section className="panel" aria-labelledby="apps-h">
          <h2 id="apps-h">Accounts by application</h2>
          <Bars data={data.applications.map((a) => ({ label: a.name, value: a.enabled, split: a.disabled }))} unit="enabled" splitLabel="disabled" />
          <p className="muted small">Bar shows enabled accounts; the lighter segment shows disabled ones.</p>
        </section>
        <section className="panel" aria-labelledby="dept-h">
          <h2 id="dept-h">Identities by department</h2>
          <Bars data={data.departments.map((d) => ({ label: d.department, value: d.count }))} unit="identities" />
        </section>
        <section className="panel" aria-labelledby="events-h">
          <h2 id="events-h">Recent lifecycle events</h2>
          {data.recentEvents.length ? (
            <ul className="event-list">
              {data.recentEvents.map((e) => (
                <li key={e.id}>
                  <a href={`#/activity?event=${e.id}`}>
                    <span className="cap">{e.type}</span> {e.identity ? `${fullName(e.identity)} (${e.identity.employeeId})` : "Unknown identity"}
                  </a>
                  <span className="muted small">
                    {when(e.createdAt)}, {plural(e._count.steps, "step", "steps")}
                  </span>
                  {e.status !== "success" && <Badge tone={statusTone(e.status)}>{e.status}</Badge>}
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">
              No events yet. <a href="#/lifecycle">Simulate a joiner</a> to see accounts and access created from birthright rules.
            </p>
          )}
        </section>
      </div>
    </>
  );
}
