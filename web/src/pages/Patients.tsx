import { useEffect, useState } from "react";
import { api, useData, useSession, day, dateTime } from "../api.ts";
import { Page, Load, Table, Action, Do, Tag, Empty, type Field } from "../ui.tsx";
import { Chat } from "./Chat.tsx";
import { AppointmentTable, bookFields, book } from "./Appointments.tsx";

const sexes = ["female", "male", "other", "unspecified"].map((v) => ({ value: v, label: v[0].toUpperCase() + v.slice(1) }));
export const demographicFields = (p: any = {}): Field[] => [
  { name: "name", label: "Full name", value: p.name },
  { name: "dob", label: "Date of birth", type: "date", value: p.dob },
  { name: "sex", label: "Sex", type: "select", options: sexes, value: p.sex },
  { name: "phone", label: "Phone", optional: true, value: p.phone },
  { name: "address", label: "Address", type: "textarea", optional: true, value: p.address },
  { name: "allergies", label: "Allergies", optional: true, value: p.allergies },
];
export const options = (rows: { id: number; name: string }[] = []) => rows.map((r) => ({ value: r.id, label: r.name }));
export const staffWith = (staff: any[] | undefined, role: string) => options(staff?.filter((s) => s.roles.includes(role)));

export function PatientList() {
  const { me } = useSession();
  const patients = useData<any[]>("/patients");
  const staff = useData<any[]>("/staff");
  const isAdmin = me.roles.includes("admin") || me.roles.includes("super_admin");
  return (
    <Page title="Patients" action={me.permissions.includes("patients.create") && (
      <Action label="Register patient" submit="Register" done="Patient registered" after={patients.reload}
        run={async (v) => { const { id } = await api("/patients", "POST", v); location.hash = `/patients/${id}`; }}
        fields={[
          ...demographicFields(),
          { name: "email", label: "Sign-in email", type: "email" },
          { name: "password", label: "Temporary password", type: "password", hint: "At least 10 characters. Share it with the patient securely." },
          ...(isAdmin ? [{ name: "doctor_id", label: "Doctor", type: "select", optional: true, options: staffWith(staff.data, "doctor") } as Field] : []),
        ]} />
    )}>
      <div className="panel">
        <Load of={patients}>{(rows) => (
          <Table rows={rows} empty="No patients yet. Register one to start their care." search={(p: any) => `${p.name} ${p.email} ${p.phone}`}
            columns={[
              { head: "Name", cell: (p: any) => <a href={`#/patients/${p.id}`}>{p.name}</a> },
              { head: "Born", cell: (p) => day(p.dob) },
              { head: "Email", cell: (p) => p.email },
              { head: "Doctor", cell: (p) => p.doctor ?? "Not assigned" },
              { head: "Active services", cell: (p) => p.modules },
            ]} />
        )}</Load>
      </div>
    </Page>
  );
}

export function PatientProfile({ id }: { id: number }) {
  const chart = useData(`/patients/${id}`);
  return <Load of={chart}>{(c: any) => <Profile c={c} reload={chart.reload} />}</Load>;
}

function Profile({ c, reload }: { c: any; reload: () => void }) {
  const { me } = useSession();
  const p = c.profile;
  const may = (permission: string) => c.can.includes(permission);
  const staff = useData<any[]>("/staff");
  const modules = useData<any[]>(may("modules.assign") ? "/modules" : null);
  const agents = useData<any[]>(may("agents.assign") ? "/agents" : null);
  const clinical = may("records.view");
  const tabs = ["Overview", "Services", "Appointments", ...(clinical ? ["Records", "Notes", "Care plans", "Activity"] : [])];
  const [tab, setTab] = useState("Overview");
  const [transcript, setTranscript] = useState<number | null>(null);
  // Agents can be published while this chart is open, so refresh the pickers with the tab.
  useEffect(() => { if (tab === "Services") { agents.reload(); modules.reload(); } }, [tab, agents.reload, modules.reload]);
  const activeModules = c.assignments.filter((a: any) => a.status === "active");
  const assignable = (modules.data ?? []).filter((m) => m.active && !activeModules.some((a: any) => a.module_id === m.id));
  const freeAgents = (agents.data ?? []).filter((a) => a.status === "published" && !c.agents.some((x: any) => x.id === a.id));
  const url = `/patients/${p.id}`;

  return (
    <Page title={p.name} sub={`Born ${day(p.dob)}, ${p.sex}. ${p.doctor ? `Doctor: ${p.doctor}` : "No doctor assigned"}`}
      action={may("patients.edit") && (
        <Action label="Edit details" quiet after={reload} run={(v) => api(url, "PUT", v)}
          fields={[...demographicFields(p), ...(me.roles.some((r) => r === "admin" || r === "super_admin")
            ? [{ name: "doctor_id", label: "Doctor", type: "select", optional: true, value: p.doctor_id, options: staffWith(staff.data, "doctor") } as Field] : [])]} />
      )}>
      <div className="ribbon" aria-label="Current care">
        {activeModules.map((a: any) => <span key={a.id}>{a.name}</span>)}
        {c.agents.map((a: any) => <span className="ai" key={a.id}>{a.name}</span>)}
      </div>
      <div className="tabs" role="tablist">
        {tabs.map((t) => <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)}>{t}</button>)}
      </div>

      {tab === "Overview" && (
        <div className="grid">
          <div className="panel">
            <h2>Contact and safety</h2>
            <p>{p.email}</p><p>{p.phone || "No phone recorded"}</p><p className="pre">{p.address || "No address recorded"}</p>
            <p><b>Allergies:</b> {p.allergies || "None recorded"}</p>
          </div>
          <div className="panel">
            <h2>Care team</h2>
            {!c.team.length && <Empty>No care team members yet.</Empty>}
            {c.team.map((m: any) => (
              <div className="entry actions" key={m.id}>
                <span>{m.name}</span>
                {may("patients.edit") && <Do label="Remove" after={reload} run={() => api(`${url}/team/${m.id}`, "DELETE")} />}
              </div>
            ))}
            {may("patients.edit") && (
              <Action label="Add member" quiet after={reload} run={(v) => api(`${url}/team`, "POST", v)}
                fields={[{ name: "user_id", label: "Care team member", type: "select", options: staffWith(staff.data, "care_team") }]} />
            )}
          </div>
        </div>
      )}

      {tab === "Services" && (
        <>
          <div className="panel">
            <div className="head">
              <h2>Care services</h2>
              {may("modules.assign") && (
                <div className="actions">
                  {assignable.map((m) => (
                    <Action key={m.id} label={`Add ${m.name}`} quiet submit="Assign" done={`${m.name} assigned`} after={reload}
                      fields={m.fields.map((f: any) => ({ name: f.key, label: f.label, type: f.type, optional: true }))}
                      run={(settings) => api(`${url}/assignments`, "POST", { module_id: m.id, settings })} />
                  ))}
                </div>
              )}
            </div>
            <Table rows={c.assignments} empty="No care services assigned." columns={[
              { head: "Service", cell: (a: any) => a.name },
              { head: "Details", cell: (a) => a.fields.filter((f: any) => a.settings[f.key] !== undefined).map((f: any) => <div key={f.key}>{f.label}: {a.settings[f.key]}</div>) },
              { head: "Assigned by", cell: (a) => `${a.assigned_by}, ${day(a.created_at)}` },
              { head: "Status", cell: (a) => <Tag value={a.status} /> },
              { head: "", cell: (a) => may("modules.assign") && a.status === "active" && (
                <div className="actions">
                  <Do label="Complete" after={reload} run={() => api(`/assignments/${a.id}`, "PUT", { status: "completed" })} />
                  <Do label="Cancel" confirm={`Cancel ${a.name}?`} after={reload} run={() => api(`/assignments/${a.id}`, "PUT", { status: "cancelled" })} />
                </div>) },
            ]} />
          </div>
          <div className="panel">
            <div className="head">
              <h2>AI assistants</h2>
              {may("agents.assign") && (
                <Action label="Assign assistant" quiet submit="Assign" done="Assistant assigned" after={reload}
                  run={(v) => api(`${url}/agents`, "POST", v)}
                  fields={[{ name: "agent_id", label: "Published assistant", type: "select", options: options(freeAgents),
                    hint: "Assistants linked to a care service need that service assigned first." }]} />
              )}
            </div>
            <Table rows={c.agents} empty="No assistants assigned." columns={[
              { head: "Assistant", cell: (a: any) => <><b>{a.name}</b><small>{a.description}</small></> },
              { head: "Status", cell: (a) => <Tag value={a.status} /> },
              { head: "", cell: (a) => may("agents.assign") && <Do label="Remove" confirm={`Remove ${a.name} from this patient?`} after={reload} run={() => api(`${url}/agents/${a.id}`, "DELETE")} /> },
            ]} />
          </div>
        </>
      )}

      {tab === "Appointments" && (
        <div className="panel">
          <div className="head">
            <h2>Appointments and consultations</h2>
            {may("appointments.manage") && (
              <Action label="Schedule" title="Schedule a visit" done="Scheduled" after={reload}
                fields={bookFields(staffWith(staff.data, "doctor"), p.doctor_id)} run={(v) => book(p.id, v)} />
            )}
          </div>
          <AppointmentTable rows={c.appointments} manage={may("appointments.manage")} reload={reload} />
        </div>
      )}

      {tab === "Records" && (
        <div className="panel">
          <div className="head">
            <h2>Medical history</h2>
            {may("records.edit") && (
              <Action label="Add record" after={reload} run={(v) => api(`${url}/records`, "POST", v)} fields={[
                { name: "title", label: "Title" }, { name: "details", label: "Details", type: "textarea" },
                { name: "visible_to_patient", label: "Share with the patient", type: "checkbox" }]} />
            )}
          </div>
          <Entries rows={c.records} empty="No medical records yet." render={(r) => (
            <><b>{r.title}</b> {r.visible_to_patient && <Tag value="shared" />}<div className="pre">{r.details}</div>
              <div className="meta">{r.author}, {dateTime(r.created_at)}</div></>)} />
        </div>
      )}

      {tab === "Notes" && (
        <div className="panel">
          <div className="head">
            <h2>Clinical notes</h2>
            {may("notes.write") && (
              <Action label="Add note" after={reload} run={(v) => api(`${url}/notes`, "POST", v)}
                fields={[{ name: "body", label: "Note", type: "textarea", hint: "Not visible to the patient." }]} />
            )}
          </div>
          <Entries rows={c.notes} empty="No clinical notes yet." render={(n) => (
            <><div className="pre">{n.body}</div><div className="meta">{n.author}, {dateTime(n.created_at)}</div></>)} />
        </div>
      )}

      {tab === "Care plans" && (
        <div className="panel">
          <div className="head">
            <h2>Care plans</h2>
            {may("careplans.manage") && (
              <Action label="Create care plan" after={reload} run={(v) => api(`${url}/plans`, "POST", v)} fields={[
                { name: "title", label: "Title" }, { name: "goals", label: "Goals", type: "textarea" },
                { name: "instructions", label: "Instructions for the patient", type: "textarea", optional: true }]} />
            )}
          </div>
          <Entries rows={c.plans} empty="No care plans yet." render={(pl) => (
            <><b>{pl.title}</b> <Tag value={pl.status} /><div className="pre">{pl.goals}</div><div className="pre">{pl.instructions}</div>
              <div className="meta">{pl.author}, {day(pl.created_at)}</div>
              {may("careplans.manage") && pl.status === "active" && <Do label="Mark complete" after={reload} run={() => api(`/plans/${pl.id}`, "PUT", { status: "completed" })} />}</>)} />
        </div>
      )}

      {tab === "Activity" && (
        <>
          <div className="grid">
            <div className="panel">
              <h2>Check-ins</h2>
              <Entries rows={c.checkIns} empty="The patient has not checked in yet." render={(x) => (
                <><b>Wellbeing {x.wellbeing} of 5</b><div className="pre">{x.note}</div><div className="meta">{dateTime(x.created_at)}</div></>)} />
            </div>
            <div className="panel">
              <h2>Assistant use</h2>
              <Entries rows={c.activity.map((a: any) => ({ ...a, id: a.agent_id }))} empty="No conversations yet." render={(a) => (
                <><b>{a.name}</b><div className="meta">{a.messages} {a.messages === 1 ? "message" : "messages"}, last {dateTime(a.last_at)}</div>
                  <button className="quiet small" onClick={() => setTranscript(a.agent_id)}>Review conversation</button></>)} />
            </div>
          </div>
          {transcript && (
            <div className="panel">
              <h2>Conversation (read only)</h2>
              <Chat path={`${url}/agents/${transcript}/messages`} canSend={false} select={(d) => d.messages} />
            </div>
          )}
        </>
      )}
    </Page>
  );
}

export function Entries({ rows, empty, render }: { rows: any[]; empty: string; render: (row: any) => React.ReactNode }) {
  if (!rows.length) return <Empty>{empty}</Empty>;
  return <>{rows.map((r) => <div className="entry" key={r.id}>{render(r)}</div>)}</>;
}
