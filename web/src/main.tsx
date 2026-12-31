import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { api } from "./api";
import { Accounts } from "./pages/Accounts";
import { Activity } from "./pages/Activity";
import { Applications } from "./pages/Applications";
import { Dashboard } from "./pages/Dashboard";
import { Entitlements } from "./pages/Entitlements";
import { Explorer } from "./pages/Explorer";
import { Identities } from "./pages/Identities";
import { Lifecycle } from "./pages/Lifecycle";
import { System } from "./pages/System";
import "./styles.css";
import { ErrorNote, useAsync, useRoute } from "./ui";

const PAGES: { key: string; label: string; group: string; Page: (p: { params: Record<string, string> }) => React.ReactNode }[] = [
  { key: "dashboard", label: "Dashboard", group: "Overview", Page: Dashboard },
  { key: "identities", label: "Identities", group: "Directory", Page: Identities },
  { key: "accounts", label: "Accounts", group: "Directory", Page: Accounts },
  { key: "applications", label: "Applications", group: "Directory", Page: Applications },
  { key: "entitlements", label: "Groups and entitlements", group: "Directory", Page: Entitlements },
  { key: "lifecycle", label: "Lifecycle", group: "Simulate", Page: Lifecycle },
  { key: "activity", label: "Events and audit", group: "Simulate", Page: Activity },
  { key: "explorer", label: "API explorer", group: "Integrate", Page: Explorer },
  { key: "system", label: "System", group: "Integrate", Page: System },
];

interface Session {
  authRequired: boolean;
  user: { name: string; scopes: string[] } | null;
}

/** Shows the sign-in screen when the server requires authentication and nobody is signed in. */
function Gate() {
  const [session, setSession] = useState<Session | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const load = () => api<Session>("/api/v1/session").then(setSession, setError);
  useEffect(() => {
    load();
    const out = () => setSession((s) => (s ? { ...s, user: null } : s));
    window.addEventListener("identra:signed-out", out);
    return () => window.removeEventListener("identra:signed-out", out);
  }, []);
  if (error) return <ErrorNote error={error} />;
  if (!session) return null;
  if (!session.user) return <SignIn onDone={setSession} />;
  const signOut = session.authRequired ? () => api("/api/v1/session", { method: "DELETE" }).then(load) : undefined;
  return <App user={session.user.name} onSignOut={signOut} />;
}

function SignIn({ onDone }: { onDone: (s: Session) => void }) {
  const [username, setUsername] = useState("admin");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<Error | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <main className="signin">
      <form
        className="panel form"
        onSubmit={(e) => {
          e.preventDefault();
          setBusy(true);
          setError(null);
          api<Session>("/api/v1/session", { body: { username, password } })
            .then(onDone, setError)
            .finally(() => setBusy(false));
        }}
      >
        <h1>Sign in to Identra</h1>
        <p className="muted">Use the admin user name and password set on the server (ADMIN_USERNAME and ADMIN_PASSWORD).</p>
        <div className="field">
          <label htmlFor="si-user">User name</label>
          <input id="si-user" autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="si-pass">Password</label>
          <input id="si-pass" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} autoFocus />
        </div>
        <ErrorNote error={error} />
        <button type="submit" className="primary" disabled={busy || !password}>
          {busy ? "Signing in…" : "Sign in"}
        </button>
      </form>
    </main>
  );
}

function App({ user, onSignOut }: { user: string; onSignOut?: () => void }) {
  const { page, params } = useRoute();
  const current = PAGES.find((p) => p.key === page) ?? PAGES[0]!;
  const health = useAsync(() => api<{ version: string; database: string }>("/health").catch(() => ({ version: "", database: "down" })), []);
  const groups = [...new Set(PAGES.map((p) => p.group))];

  return (
    <div className="shell">
      <a className="skip" href="#main">
        Skip to content
      </a>
      <nav className="rail" aria-label="Main">
        <a className="brand" href="#/">
          <svg viewBox="0 0 32 32" width="26" height="26" aria-hidden="true">
            <rect x="4" y="2" width="24" height="28" rx="4" fill="#2A5BD7" />
            <rect x="11" y="0" width="10" height="6" rx="2" fill="#0E1621" />
            <circle cx="16" cy="14" r="4.5" fill="#fff" />
            <rect x="9" y="21" width="14" height="3" rx="1.5" fill="#fff" />
          </svg>
          Identra
        </a>
        {groups.map((g) => (
          <div key={g} className="rail-group">
            <span className="rail-label">{g}</span>
            {PAGES.filter((p) => p.group === g).map((p) => (
              <a key={p.key} href={`#/${p.key}`} aria-current={p === current ? "page" : undefined}>
                {p.label}
              </a>
            ))}
          </div>
        ))}
        <p className="rail-foot">
          <span className={`dot ${health.data?.database === "up" ? "seg-good" : "seg-bad"}`} aria-hidden="true" />
          {health.data ? (health.data.database === "up" ? `Database connected` : "Database unreachable") : "Checking…"}
          {health.data?.version && <span className="muted">, version {health.data.version}</span>}
          {onSignOut && (
            <>
              <br />
              Signed in as {user}{" "}
              <button type="button" className="link rail-link" onClick={onSignOut}>
                Sign out
              </button>
            </>
          )}
        </p>
      </nav>
      <main id="main" tabIndex={-1}>
        <current.Page key={`${current.key}?${JSON.stringify(params)}`} params={params} />
      </main>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Gate />
  </StrictMode>,
);
