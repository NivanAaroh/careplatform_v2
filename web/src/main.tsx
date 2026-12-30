import { StrictMode, useEffect, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { api, useData, useSession, Session, dateTime, type Me } from "./api.ts";
import { Page, Load, Form, Do, Empty } from "./ui.tsx";
import { PatientList, PatientProfile } from "./pages/Patients.tsx";
import { Schedule, Today } from "./pages/Appointments.tsx";
import { Overview, Users, RolePermissions, Modules, Settings } from "./pages/Admin.tsx";
import { Agents } from "./pages/Agents.tsx";
import { Billing } from "./pages/Billing.tsx";
import { MyCare, MyAppointments, MyRecords, MyProfile, Assistants } from "./pages/Patient.tsx";
import { ROLE_LABELS, type Permission } from "../../shared/permissions.ts";
import "./styles.css";

interface Item { path: string; label: string; needs?: Permission[]; view: (id?: number) => ReactNode }
type Workspace = "admin" | "doctor" | "care_team" | "patient";

const patients: Item = { path: "patients", label: "Patients", needs: ["patients.view"], view: (id) => (id ? <PatientProfile key={id} id={id} /> : <PatientList />) };
const clinical: Item[] = [
  { path: "today", label: "Today", needs: ["appointments.manage"], view: () => <Today /> },
  patients,
  { path: "appointments", label: "Appointments", needs: ["appointments.manage"], view: () => <Schedule /> },
];
const NAV: Record<Workspace, Item[]> = {
  admin: [
    { path: "overview", label: "Overview", needs: ["analytics.view"], view: () => <Overview /> },
    patients,
    { path: "appointments", label: "Appointments", needs: ["appointments.manage"], view: () => <Schedule /> },
    { path: "users", label: "Users", needs: ["users.manage"], view: () => <Users /> },
    { path: "roles", label: "Roles", needs: ["roles.manage"], view: () => <RolePermissions /> },
    { path: "services", label: "Care services", needs: ["modules.manage"], view: () => <Modules /> },
    { path: "agents", label: "AI agents", needs: ["agents.create", "agents.publish"], view: () => <Agents /> },
    { path: "billing", label: "Billing", needs: ["billing.manage"], view: () => <Billing /> },
    { path: "settings", label: "Settings", needs: ["settings.manage"], view: () => <Settings /> },
  ],
  doctor: clinical,
  care_team: clinical,
  patient: [
    { path: "care", label: "My care", view: () => <MyCare /> },
    { path: "appointments", label: "Appointments", view: () => <MyAppointments /> },
    { path: "records", label: "Records", view: () => <MyRecords /> },
    { path: "assistants", label: "Assistants", view: (id) => <Assistants agentId={id} /> },
    { path: "billing", label: "Billing", view: () => <Billing mine /> },
    { path: "profile", label: "Profile", view: () => <MyProfile /> },
  ],
};

function useHash() {
  const [hash, setHash] = useState(location.hash);
  useEffect(() => {
    const on = () => { setHash(location.hash); window.scrollTo(0, 0); };
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  return hash.replace(/^#\//, "").split("/");
}

function Notifications({ rows, reload }: { rows: any[]; reload: () => void }) {
  return (
    <Page title="Notifications" action={<Do label="Mark all read" run={() => api("/notifications/read", "POST")} after={reload} done="Marked as read" />}>
      <div className="panel">
        {!rows.length && <Empty>No notifications yet.</Empty>}
        {rows.map((n) => (
          <div className="entry" key={n.id}>
            {n.read ? <a href={`#${n.link}`}>{n.title}</a> : <b><a href={`#${n.link}`}>{n.title}</a> (new)</b>}
            <div className="meta">{dateTime(n.created_at)}</div>
          </div>
        ))}
      </div>
    </Page>
  );
}

function Account() {
  const { me, toast } = useSession();
  return (
    <Page title="Account" sub={me.email}>
      <div className="panel" style={{ maxWidth: 420 }}>
        <h2>Change password</h2>
        <Form submit="Change password" onSubmit={async (v) => { await api("/me/password", "POST", v); toast("Password changed"); }}
          fields={[{ name: "current", label: "Current password", type: "password" }, { name: "next", label: "New password", type: "password", hint: "At least 10 characters." }]} />
      </div>
    </Page>
  );
}

function Shell({ me }: { me: Me }) {
  const [path, rawId] = useHash();
  const spaces = ([
    ["admin", me.roles.includes("admin") || me.roles.includes("super_admin")],
    ["doctor", me.roles.includes("doctor")],
    ["care_team", me.roles.includes("care_team")],
    ["patient", me.roles.includes("patient") && me.patientId !== null],
  ] as const).filter(([, has]) => has).map(([w]) => w);
  const items = (w: Workspace) => NAV[w].filter((i) => !i.needs || i.needs.some((p) => me.permissions.includes(p)));
  const [chosen, setChosen] = useState<Workspace>(spaces[0]);
  // A link (for example from a notification) may belong to another of the user's workspaces.
  const space = items(chosen).some((i) => i.path === path) ? chosen : spaces.find((w) => items(w).some((i) => i.path === path)) ?? chosen;
  const nav = items(space);
  const current = nav.find((i) => i.path === path);
  const notes = useData<any[]>("/notifications");
  useEffect(() => {
    notes.reload();
    const timer = setInterval(notes.reload, 30_000);
    return () => clearInterval(timer);
  }, [path, rawId, notes.reload]);
  const unread = notes.data?.filter((n) => !n.read).length ?? 0;
  const link = (to: string, label: ReactNode) => <a key={to} href={`#/${to}`} aria-current={path === to ? "page" : undefined}>{label}</a>;
  const view =
    path === "notifications" ? <Load of={notes}>{(rows) => <Notifications rows={rows} reload={notes.reload} />}</Load>
    : path === "account" ? <Account />
    : current ? current.view(Number(rawId) || undefined)
    : nav[0]?.view() ?? <Empty>Your role has no permissions yet. Ask a Super Admin to grant access.</Empty>;

  return (
    <div className="shell">
      <nav className="rail" aria-label="Main">
        <div className="brand">{me.org.name}</div>
        {spaces.length > 1 && (
          <select aria-label="Workspace" value={space} onChange={(e) => { const w = e.target.value as Workspace; setChosen(w); location.hash = `/${items(w)[0]?.path ?? ""}`; }}>
            {spaces.map((w) => <option key={w} value={w}>{ROLE_LABELS[w]} workspace</option>)}
          </select>
        )}
        {nav.map((i) => link(i.path, i.label))}
        {link("notifications", <>Notifications{unread > 0 && <span className="tag warn">{unread}</span>}</>)}
        {link("account", "Account")}
        <div className="who">
          <div>{me.name}</div>
          <button onClick={async () => { await api("/logout", "POST"); location.hash = ""; location.reload(); }}>Sign out</button>
        </div>
      </nav>
      <main key={space}>{view}</main>
    </div>
  );
}

function App() {
  const [me, setMe] = useState<Me | null | undefined>(undefined);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const load = () => api<Me>("/me").then(setMe, (e: Error) => { setMe(null); setError(e.message === "Sign in to continue" ? "" : e.message); });
  useEffect(() => { load(); }, []);
  useEffect(() => {
    if (!message) return;
    const timer = setTimeout(() => setMessage(""), 4000);
    return () => clearTimeout(timer);
  }, [message]);

  if (me === undefined) return <div className="state">Loading…</div>;
  if (!me)
    return (
      <div className="login">
        <h1>Sign in</h1>
        <p>Patient care management</p>
        {error && <div className="error">{error}</div>}
        <div className="panel">
          <Form submit="Sign in" fields={[{ name: "email", label: "Email", type: "email" }, { name: "password", label: "Password", type: "password" }]}
            onSubmit={async (v) => { await api("/login", "POST", v); location.hash = ""; await load(); }} />
        </div>
      </div>
    );
  return (
    <Session.Provider value={{ me, reload: load, toast: setMessage }}>
      <Shell me={me} />
      {message && <div className="toast" role="status">{message}</div>}
    </Session.Provider>
  );
}

createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);
