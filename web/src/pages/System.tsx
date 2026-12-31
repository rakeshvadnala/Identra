import { useState } from "react";
import { api } from "../api";
import { Confirm, Details, ErrorNote, Id, PageHead, useAsync } from "../ui";
import { Credentials } from "./Credentials";

const METHODS: Record<string, string> = { basic: "HTTP Basic", token: "API tokens", oauth2: "OAuth 2.0 client credentials" };

export function System() {
  const { data, error } = useAsync(() => api<any>("/api/v1/system"), []);
  const [reset, setReset] = useState<Record<string, number> | null>(null);
  const origin = window.location.origin;
  return (
    <>
      <PageHead title="System" intro="How this Identra instance is set up, and the URLs to give your IGA platform." />
      <ErrorNote error={error} />
      {data && (
        <div className="grid-2">
          <section className="panel" aria-labelledby="sys-h">
            <h2 id="sys-h">Instance</h2>
            <Details
              items={[
                ["Version", data.version],
                ["Environment", data.environment],
                ["API authentication", data.authMethods.includes("none") ? "None. The server only accepts connections from this machine." : data.authMethods.map((m: string) => METHODS[m] ?? m).join(", ")],
                ["REST base URL", <Id>{`${origin}/api/v1`}</Id>],
                ...(data.authMethods.includes("oauth2") ? ([["OAuth 2.0 token URL", <Id>{`${origin}/oauth/token`}</Id>]] as [string, React.ReactNode][]) : []),
                ["API reference", <a href="/api/docs">{`${origin}/api/docs`}</a>],
                ["Health check", <Id>{`${origin}/health`}</Id>],
              ]}
            />
          </section>
          <section className="panel" aria-labelledby="scim-h">
            <h2 id="scim-h">SCIM endpoints</h2>
            <p className="muted small">One SCIM service per application. Configure each as a separate SCIM connector or source.</p>
            <Details items={data.scim.map((s: any) => [s.name, <Id>{`${origin}${s.path}`}</Id>] as [string, React.ReactNode])} />
          </section>
          <section className="panel" aria-labelledby="reset-h">
            <h2 id="reset-h">Sample data</h2>
            <p>Replace everything with the sample company: 26 identities, 4 applications, birthright rules and two orphaned accounts. Use it to start a test run from a known state.</p>
            {reset ? (
              <p className="note note-good">
                Sample data loaded: {reset.identities} identities, {reset.applications} applications, {reset.accounts} accounts and {reset.entitlements} entitlements.
              </p>
            ) : (
              <Confirm label="Reset to sample data" question="Delete all identities, accounts, applications, events and audit entries, then load the sample data?" onConfirm={async () => setReset(await api("/api/v1/system/reset", { method: "POST" }))} />
            )}
          </section>
        </div>
      )}
      {data && <Credentials methods={data.authMethods} />}
    </>
  );
}
