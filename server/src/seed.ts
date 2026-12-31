// Sample data: a small fictional company with four target applications.
// seed() deletes ALL existing Identra data first.
import { randomUUID } from "node:crypto";
import type { Db } from "./db.js";

const FIRST = ["Ava", "Liam", "Maya", "Noah", "Zara", "Ethan", "Priya", "Lucas", "Amara", "Omar", "Sofia", "Daniel", "Hana", "Mateo", "Leila", "Ryan", "Chloe", "Arjun", "Nadia", "Felix", "Ines", "Kenji", "Elena", "Samir", "Grace"];
const LAST = ["Patel", "Okafor", "Lindqvist", "Haddad", "Moreau", "Kowalski", "Tanaka", "Silva", "Mensah", "Novak", "Reyes", "Fischer", "Rahman", "Costa", "Ibrahim", "Larsen", "Chen", "Duarte", "Nair", "Volkov", "Brennan", "Sato", "Mwangi", "Quinn", "Ortega"];
const DEPARTMENTS = [
  { name: "Executive", titles: ["Chief Executive Officer"] },
  { name: "Engineering", titles: ["Engineering Manager", "Software Engineer", "Senior Software Engineer", "QA Engineer", "DevOps Engineer"] },
  { name: "Finance", titles: ["Finance Director", "Accountant", "Payroll Specialist", "Financial Analyst"] },
  { name: "Sales", titles: ["Sales Director", "Account Executive", "Sales Representative", "Sales Operations Analyst"] },
  { name: "Human Resources", titles: ["HR Director", "HR Business Partner", "Recruiter"] },
  { name: "IT Operations", titles: ["IT Manager", "Systems Administrator", "Service Desk Analyst"] },
];
const LOCATIONS = ["London", "New York", "Bangalore", "Dubai"];
const DOMAIN = "identra.example";

type Ent = { key: string; type: string; value: string; displayName: string; privileged?: boolean; sensitivity?: "low" | "medium" | "high" | "critical"; description?: string };

const APPS = [
  {
    key: "ad",
    name: "Corporate Directory",
    description: "Active Directory-style directory with security groups.",
    provisioningMode: "internal" as const,
    leaverAction: "disable" as const,
    accountSchema: [
      { name: "distinguishedName", type: "string" as const, required: false, multiValued: false },
      { name: "department", type: "string" as const, required: false, multiValued: false },
      { name: "title", type: "string" as const, required: false, multiValued: false },
    ],
    entitlements: [
      { key: "all", type: "group", value: "CN=All Employees,OU=Groups,DC=identra,DC=example", displayName: "All Employees" },
      { key: "eng", type: "group", value: "CN=Engineering,OU=Groups,DC=identra,DC=example", displayName: "Engineering" },
      { key: "fin", type: "group", value: "CN=Finance Users,OU=Groups,DC=identra,DC=example", displayName: "Finance Users", sensitivity: "medium" },
      { key: "sales", type: "group", value: "CN=Sales Team,OU=Groups,DC=identra,DC=example", displayName: "Sales Team" },
      { key: "hr", type: "group", value: "CN=HR Staff,OU=Groups,DC=identra,DC=example", displayName: "HR Staff", sensitivity: "medium" },
      { key: "itadmins", type: "group", value: "CN=IT Admins,OU=Groups,DC=identra,DC=example", displayName: "IT Admins", privileged: true, sensitivity: "high" },
      { key: "domainadmins", type: "group", value: "CN=Domain Admins,CN=Users,DC=identra,DC=example", displayName: "Domain Admins", privileged: true, sensitivity: "critical" },
    ] as Ent[],
  },
  {
    key: "crm",
    name: "Sales CRM",
    description: "Cloud CRM. Provisioned by the IGA platform (external mode).",
    provisioningMode: "external" as const,
    leaverAction: "disable" as const,
    accountSchema: [
      { name: "profile", type: "string" as const, required: false, multiValued: false },
      { name: "federationId", type: "string" as const, required: false, multiValued: false },
    ],
    entitlements: [
      { key: "user", type: "role", value: "SALES_USER", displayName: "Sales User" },
      { key: "manager", type: "role", value: "SALES_MANAGER", displayName: "Sales Manager", sensitivity: "medium" },
      { key: "sysadmin", type: "role", value: "SYSTEM_ADMINISTRATOR", displayName: "System Administrator", privileged: true, sensitivity: "critical" },
      { key: "api", type: "permission", value: "API_ENABLED", displayName: "API Enabled", sensitivity: "high" },
    ] as Ent[],
  },
  {
    key: "payroll",
    name: "Payroll",
    description: "Payroll system. Leaver accounts are deleted.",
    provisioningMode: "internal" as const,
    leaverAction: "delete" as const,
    accountSchema: [{ name: "costCenter", type: "string" as const, required: false, multiValued: false }],
    entitlements: [
      { key: "viewer", type: "role", value: "PAYROLL_VIEWER", displayName: "Payroll Viewer", sensitivity: "medium" },
      { key: "processor", type: "role", value: "PAYROLL_PROCESSOR", displayName: "Payroll Processor", sensitivity: "high" },
      { key: "admin", type: "role", value: "PAYROLL_ADMIN", displayName: "Payroll Administrator", privileged: true, sensitivity: "critical" },
    ] as Ent[],
  },
  {
    key: "git",
    name: "Source Control",
    description: "Code hosting organisation with teams.",
    provisioningMode: "internal" as const,
    leaverAction: "disable" as const,
    accountSchema: [],
    entitlements: [
      { key: "developers", type: "group", value: "developers", displayName: "Developers" },
      { key: "maintainers", type: "group", value: "maintainers", displayName: "Maintainers", privileged: true, sensitivity: "high" },
      { key: "owners", type: "group", value: "owners", displayName: "Organisation Owners", privileged: true, sensitivity: "critical" },
    ] as Ent[],
  },
];

// Birthright rules: application key → [criteria, entitlement keys]
const RULES: [string, string, Record<string, string>, string[]][] = [
  ["ad", "Everyone gets All Employees", {}, ["all"]],
  ["ad", "Engineering group", { department: "Engineering" }, ["eng"]],
  ["ad", "Finance group", { department: "Finance" }, ["fin"]],
  ["ad", "Sales group", { department: "Sales" }, ["sales"]],
  ["ad", "HR group", { department: "Human Resources" }, ["hr"]],
  ["crm", "Sales users", { department: "Sales" }, ["user"]],
  ["payroll", "Finance payroll viewers", { department: "Finance" }, ["viewer"]],
  ["git", "Engineering developers", { department: "Engineering" }, ["developers"]],
];

export async function seed(db: Db) {
  await db.$transaction(
    async (tx) => {
      await tx.auditLog.deleteMany();
      await tx.lifecycleEvent.deleteMany();
      await tx.application.deleteMany(); // cascades accounts, entitlements, memberships, rules
      await tx.identity.deleteMany();

      // ---- identities: one head per department, the rest report to their head; heads report to the CEO
      const identities: { id: string; employeeId: string; firstName: string; lastName: string; email: string; department: string; title: string; location: string; status: "active" | "inactive" | "terminated"; managerId: string | null; hireDate: Date; terminationDate: Date | null }[] = [];
      let n = 0;
      for (const [d, dept] of DEPARTMENTS.entries()) {
        const size = d === 0 ? 1 : 5;
        for (let i = 0; i < size; i++, n++) {
          const firstName = FIRST[n % FIRST.length]!;
          const lastName = LAST[(n * 7 + Math.floor(n / LAST.length)) % LAST.length]!;
          identities.push({
            id: randomUUID(),
            employeeId: `E${1000 + n}`,
            firstName,
            lastName,
            email: `${firstName}.${lastName}@${DOMAIN}`.toLowerCase(),
            department: dept.name,
            title: dept.titles[Math.min(i, dept.titles.length - 1)]!,
            location: LOCATIONS[n % LOCATIONS.length]!,
            status: "active",
            managerId: null,
            hireDate: new Date(Date.UTC(2018 + (n % 7), n % 12, 1 + (n % 27))),
            terminationDate: null,
          });
        }
      }
      const ceo = identities[0]!;
      const heads = new Map<string, string>();
      for (const p of identities.slice(1)) {
        const head = heads.get(p.department);
        if (head) p.managerId = head;
        else {
          heads.set(p.department, p.id);
          p.managerId = ceo.id;
        }
      }
      // A few non-active people to make lifecycle and governance scenarios interesting.
      const byId = (e: string) => identities.find((p) => p.employeeId === e)!;
      byId("E1008").status = "inactive"; // on leave
      for (const e of ["E1014", "E1023"]) {
        byId(e).status = "terminated";
        byId(e).terminationDate = new Date(Date.UTC(2026, 9, 31));
      }
      await tx.identity.createMany({ data: identities.map(({ managerId: _m, ...p }) => p) });
      for (const p of identities.filter((x) => x.managerId)) {
        await tx.identity.update({ where: { id: p.id }, data: { managerId: p.managerId } });
      }

      // ---- applications and entitlements
      const entId = new Map<string, string>(); // "app:key" → id
      const appId = new Map<string, string>();
      for (const { entitlements, ...app } of APPS) {
        const created = await tx.application.create({ data: { ...app, type: "target" } });
        appId.set(app.key, created.id);
        for (const { key, ...e } of entitlements) {
          const id = randomUUID();
          entId.set(`${app.key}:${key}`, id);
          await tx.entitlement.create({ data: { id, applicationId: created.id, ...e } });
        }
      }
      for (const [app, name, criteria, ents] of RULES) {
        await tx.birthrightRule.create({
          data: { applicationId: appId.get(app)!, name, criteria, entitlements: { connect: ents.map((k) => ({ id: entId.get(`${app}:${k}`)! })) } },
        });
      }

      // ---- accounts: birthright access for everyone with an account, plus a few manual grants
      const accounts: { id: string; applicationId: string; identityId: string | null; nativeId: string; displayName: string; status: "enabled" | "disabled"; attributes: object }[] = [];
      const memberships: { accountId: string; entitlementId: string; birthright: boolean }[] = [];
      const grant = (accountId: string, app: string, key: string, birthright: boolean) =>
        memberships.push({ accountId, entitlementId: entId.get(`${app}:${key}`)!, birthright });
      const ruleMatches = (criteria: Record<string, string>, p: (typeof identities)[number]) =>
        Object.entries(criteria).every(([k, v]) => (p as Record<string, unknown>)[k] === v);

      for (const p of identities) {
        const user = `${p.firstName}.${p.lastName}`.toLowerCase();
        const enabled = p.status === "active" ? "enabled" : "disabled";
        const add = (app: string, nativeId: string, attributes: object) => {
          const id = randomUUID();
          accounts.push({ id, applicationId: appId.get(app)!, identityId: p.id, nativeId, displayName: `${p.firstName} ${p.lastName}`, status: enabled, attributes });
          for (const [ruleApp, , criteria, ents] of RULES) {
            if (ruleApp === app && ruleMatches(criteria, p)) for (const k of ents) grant(id, app, k, true);
          }
          return id;
        };
        // Payroll deletes leaver accounts, so terminated people have none there.
        const ad = add("ad", user, { distinguishedName: `CN=${p.firstName} ${p.lastName},OU=${p.department},DC=identra,DC=example`, department: p.department, title: p.title });
        if (p.department === "Sales") add("crm", p.email, { profile: "Standard User", federationId: p.employeeId });
        if (p.department === "Finance" && p.status !== "terminated") add("payroll", p.employeeId, { costCenter: "CC-FIN-01" });
        if (p.department === "Engineering") add("git", `${p.firstName}${p.lastName}`.toLowerCase(), {});
        if (p.department === "IT Operations" && p.title !== "Service Desk Analyst") grant(ad, "ad", "itadmins", false);
      }
      const account = (app: string, nativeId: string) => accounts.find((a) => a.applicationId === appId.get(app) && a.nativeId === nativeId)!;
      const head = (dept: string) => identities.find((p) => p.id === heads.get(dept))!;
      const login = (p: (typeof identities)[number]) => `${p.firstName}.${p.lastName}`.toLowerCase();
      grant(account("ad", login(head("IT Operations"))).id, "ad", "domainadmins", false);
      grant(account("crm", head("Sales").email).id, "crm", "manager", false);
      grant(account("payroll", head("Finance").employeeId).id, "payroll", "admin", false);
      grant(account("git", `${head("Engineering").firstName}${head("Engineering").lastName}`.toLowerCase()).id, "git", "owners", false);

      // Orphaned accounts (no identity), a classic governance finding.
      const orphan = (app: string, nativeId: string, displayName: string, ents: string[]) => {
        const id = randomUUID();
        accounts.push({ id, applicationId: appId.get(app)!, identityId: null, nativeId, displayName, status: "enabled", attributes: {} });
        for (const k of ents) grant(id, app, k, false);
      };
      orphan("ad", "svc-backup", "Backup Service", ["domainadmins"]);
      orphan("git", "old-contractor", "Former Contractor", ["maintainers"]);

      await tx.account.createMany({ data: accounts });
      await tx.accountEntitlement.createMany({ data: memberships, skipDuplicates: true });
    },
    { timeout: 60_000 },
  );

  const [identities, applications, accounts, entitlements] = await Promise.all([db.identity.count(), db.application.count(), db.account.count(), db.entitlement.count()]);
  return { identities, applications, accounts, entitlements };
}
