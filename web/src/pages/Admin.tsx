import { useState } from "react";
import { api, useData, useSession, useMoney, day, dateTime } from "../api.ts";
import { Page, Load, Table, Action, Tag, Bars, Form, Empty, type Field } from "../ui.tsx";
import { ROLES, ROLE_LABELS, PERMISSIONS, type Role } from "../../../shared/permissions.ts";

const iso = (d: Date) => d.toISOString().slice(0, 10);

export function Overview() {
  const money = useMoney();
  const [from, setFrom] = useState(iso(new Date(Date.now() - 30 * 86_400_000)));
  const [to, setTo] = useState(iso(new Date(Date.now() + 30 * 86_400_000)));
  const stats = useData(from && to ? `/analytics?from=${from}&to=${to}` : null);
  return (
    <Page title="Overview" sub="Calculated from your clinic's records. Dates are in UTC." action={
      <div className="tools">
        <label>From<input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label>To<input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
      </div>}>
      <Load of={stats}>{(s: any) => (
        <>
          <div className="stats">
            {[["Patients", s.totals.patients], ["Doctors", s.totals.doctors], ["Appointments in range", s.byStatus.reduce((n: number, x: any) => n + x.value, 0)], ["Active care plans", s.totals.active_plans]]
              .map(([label, value]) => <div className="stat" key={label}><b>{value}</b><span>{label}</span></div>)}
          </div>
          <div className="grid">
            <div className="panel"><h2>Appointments per day</h2><Days data={s.byDay} from={from} to={to} /></div>
            <div className="panel"><h2>Appointments by status</h2><Bars data={s.byStatus} empty="No appointments in this range." /></div>
            <div className="panel"><h2>Care service use (active now)</h2><Bars data={s.modules} empty="No services assigned yet." /></div>
            <div className="panel"><h2>Follow-ups</h2><Bars data={s.followUps} empty="No follow-ups in this range." /></div>
            <div className="panel"><h2>AI assistant use (patient messages)</h2><Bars data={s.agents} empty="No patient messages in this range." /></div>
            <div className="panel"><h2>Billing</h2>
              <p>Invoiced in range: <b>{money(s.billing.invoiced)}</b></p>
              <p>Collected in range: <b>{money(s.billing.collected)}</b></p>
              <p>Outstanding (all time): <b>{money(s.billing.outstanding)}</b></p>
            </div>
          </div>
        </>
      )}</Load>
    </Page>
  );
}

function Days({ data, from, to }: { data: { label: string; value: number }[]; from: string; to: string }) {
  if (!data.length) return <Empty>No appointments in this range.</Empty>;
  const counts = new Map(data.map((d) => [d.label, d.value]));
  const length = Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1;
  if (length > 92) return <Bars data={data} empty="" />;
  const days = Array.from({ length }, (_, i) => iso(new Date(Date.parse(from) + i * 86_400_000)));
  const max = Math.max(...counts.values());
  return (
    <>
      <div className="axis"><span>Peak {max} per day</span></div>
      <div className="columns" role="img" aria-label={data.map((d) => `${d.label}: ${d.value}`).join(", ")}>
        {days.map((d) => <i key={d} title={`${day(d)}: ${counts.get(d) ?? 0}`} style={{ height: `${((counts.get(d) ?? 0) / max) * 100}%` }} />)}
      </div>
      <div className="axis"><span>{day(from)}</span><span>{day(to)}</span></div>
    </>
  );
}

export function Users() {
  const { me } = useSession();
  const users = useData<any[]>("/users");
  const isSuper = me.roles.includes("super_admin");
  const grantable = ROLES.filter((r) => r !== "patient" && (isSuper || (r !== "admin" && r !== "super_admin")));
  const fields = (u?: any): Field[] => [
    { name: "name", label: "Full name", value: u?.name },
    { name: "email", label: "Email", type: "email", value: u?.email },
    { name: "password", label: u ? "New password" : "Temporary password", type: "password", optional: Boolean(u), hint: u ? "Leave blank to keep the current one." : "At least 10 characters." },
    ...(u?.id === me.id ? [] : [
      { name: "roles", label: "Roles", type: "checkboxes", value: u?.roles ?? [],
        options: (u?.roles.includes("patient") ? [...grantable, "patient" as Role] : grantable).map((r) => ({ value: r, label: ROLE_LABELS[r] })) } as Field,
      ...(u ? [{ name: "active", label: "Account is active", type: "checkbox", value: u.active } as Field] : []),
    ]),
  ];
  return (
    <Page title="Users" sub="Patients are registered from the Patients page." action={
      <Action label="Add user" done="User created" after={users.reload} fields={fields()} run={(v) => api("/users", "POST", v)} />}>
      <div className="panel">
        <Load of={users}>{(rows) => (
          <Table rows={rows} empty="No users." search={(u: any) => `${u.name} ${u.email}`}
            filter={{ label: "Role", options: [...ROLES], value: (u: any) => u.roles }}
            columns={[
              { head: "Name", cell: (u: any) => u.name }, { head: "Email", cell: (u) => u.email },
              { head: "Roles", cell: (u) => u.roles.map((r: Role) => ROLE_LABELS[r]).join(", ") },
              { head: "Status", cell: (u) => <Tag value={u.active ? "active" : "inactive"} /> },
              { head: "", cell: (u) => (isSuper || u.id === me.id || !u.roles.some((r: string) => r === "admin" || r === "super_admin")) && (
                <Action label="Edit" quiet small title={`Edit ${u.name}`} after={users.reload} fields={fields(u)} run={(v) => api(`/users/${u.id}`, "PUT", v)} />) },
            ]} />
        )}</Load>
      </div>
    </Page>
  );
}

export function RolePermissions() {
  const grants = useData<{ role: string; permission: string }[]>("/role-permissions");
  return (
    <Page title="Roles and permissions" sub="Super Admin always has every permission. Patient access is limited to their own information.">
      <Load of={grants}>{(rows) => (
        <div className="grid">
          {(["admin", "doctor", "care_team"] as const).map((role) => (
            <div className="panel" key={role}>
              <h2>{ROLE_LABELS[role]}</h2>
              <RoleForm role={role} current={rows.filter((g) => g.role === role).map((g) => g.permission)} />
            </div>
          ))}
        </div>
      )}</Load>
    </Page>
  );
}
function RoleForm({ role, current }: { role: string; current: string[] }) {
  const { toast } = useSession();
  return (
    <Form submit="Save permissions" fields={[{ name: "permissions", label: "Allowed", type: "checkboxes", value: current,
      options: Object.entries(PERMISSIONS).map(([value, label]) => ({ value, label })) }]}
      onSubmit={async (v) => { await api("/role-permissions", "PUT", { role, permissions: v.permissions }); toast("Permissions saved"); location.reload(); }} />
  );
}

export function Modules() {
  const modules = useData<any[]>("/modules");
  const fields = (m?: any): Field[] => [
    { name: "name", label: "Service name", value: m?.name },
    { name: "description", label: "Description", type: "textarea", optional: true, value: m?.description },
    { name: "fields", label: "Details doctors fill in when assigning", type: "textarea", optional: true,
      value: m?.fields.map((f: any) => `${f.label}${f.type === "number" ? " (number)" : ""}`).join("\n"),
      hint: "One per line. Add (number) for numeric fields." },
    ...(m ? [{ name: "active", label: "Available to assign", type: "checkbox", value: m.active } as Field] : []),
  ];
  const payload = (v: any, m?: any) => ({
    ...v,
    fields: String(v.fields ?? "").split("\n").map((l) => l.trim()).filter(Boolean).map((line) => {
      const label = line.replace(/\s*\(number\)$/i, "");
      return { label, type: label === line ? "text" : "number", key: m?.fields.find((f: any) => f.label === label)?.key };
    }),
  });
  return (
    <Page title="Care services" sub="Configurable modules that doctors assign to patients one by one." action={
      <Action label="Add service" after={modules.reload} fields={fields()} run={(v) => api("/modules", "POST", payload(v))} />}>
      <div className="panel">
        <Load of={modules}>{(rows) => (
          <Table rows={rows} empty="No services yet." search={(m: any) => m.name} columns={[
            { head: "Service", cell: (m: any) => <><b>{m.name}</b><small>{m.description}</small></> },
            { head: "Assignment details", cell: (m) => m.fields.map((f: any) => f.label).join(", ") || "None" },
            { head: "Active patients", cell: (m) => m.assigned },
            { head: "Status", cell: (m) => <Tag value={m.active ? "active" : "inactive"} /> },
            { head: "", cell: (m) => <Action label="Edit" quiet small title={`Edit ${m.name}`} after={modules.reload} fields={fields(m)} run={(v) => api(`/modules/${m.id}`, "PUT", payload(v, m))} /> },
          ]} />
        )}</Load>
      </div>
    </Page>
  );
}

export function Settings() {
  const { me, reload, toast } = useSession();
  const log = useData<any[]>("/audit");
  return (
    <Page title="Settings">
      <div className="grid">
        <div className="panel">
          <h2>Clinic</h2>
          <Form submit="Save settings" onSubmit={async (v) => { await api("/settings", "PUT", v); toast("Settings saved"); reload(); }} fields={[
            { name: "name", label: "Clinic name", value: me.org.name },
            { name: "currency", label: "Billing currency", value: me.org.currency, hint: "3-letter code. Changing it does not convert existing amounts." },
            { name: "support_email", label: "Support email shown to patients", type: "email", optional: true, value: me.org.support_email }]} />
        </div>
        <div className="panel">
          <h2>Recent activity log</h2>
          <Load of={log}>{(rows) => <Table rows={rows} empty="No activity yet." search={(a: any) => `${a.name} ${a.action}`} columns={[
            { head: "When", cell: (a: any) => dateTime(a.created_at) }, { head: "Who", cell: (a) => a.name },
            { head: "Action", cell: (a) => `${a.action}${a.entity_id ? ` #${a.entity_id}` : ""}` }]} />}</Load>
        </div>
      </div>
    </Page>
  );
}

