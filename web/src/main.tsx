import { StrictMode } from "react";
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
import { useAsync, useRoute } from "./ui";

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

function App() {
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
          {health.data?.version && <span className="muted"> · v{health.data.version}</span>}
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
    <App />
  </StrictMode>,
);
