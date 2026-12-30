// The patient's own, deliberately simple, side of the platform.
import { api, useData, useSession, day, dateTime } from "../api.ts";
import { Page, Load, Action, Tag, Form, Empty } from "../ui.tsx";
import { AppointmentTable } from "./Appointments.tsx";
import { Entries } from "./Patients.tsx";
import { Chat } from "./Chat.tsx";

function useChart() {
  const { me } = useSession();
  return useData(`/patients/${me.patientId}`);
}

export function MyCare() {
  const chart = useChart();
  const { me, toast } = useSession();
  return (
    <Load of={chart}>{(c: any) => {
      const next = c.appointments.filter((a: any) => ["scheduled", "requested"].includes(a.status) && new Date(a.starts_at) > new Date()).at(-1);
      const services = c.assignments.filter((a: any) => a.status === "active");
      return (
        <Page title={`Hello, ${c.profile.name.split(" ")[0]}`} sub={c.profile.doctor ? `Your doctor is ${c.profile.doctor}.` : "A doctor has not been assigned yet."}>
          <div className="ribbon" aria-label="Your care">
            {services.map((a: any) => <span key={a.id}>{a.name}</span>)}
            {c.agents.map((a: any) => <a className="ai" key={a.id} href={`#/assistants/${a.id}`}>Chat with {a.name}</a>)}
          </div>
          <div className="grid">
            <div className="panel">
              <h2>Your care services</h2>
              <Entries rows={services} empty="No services assigned yet." render={(a) => (
                <><b>{a.name}</b><div>{a.description}</div>
                  {a.fields.filter((f: any) => a.settings[f.key] !== undefined).map((f: any) => <div className="meta" key={f.key}>{f.label}: {a.settings[f.key]}</div>)}</>)} />
            </div>
            <div className="panel">
              <h2>Care plans</h2>
              <Entries rows={c.plans} empty="No care plan yet." render={(p) => (
                <><b>{p.title}</b> <Tag value={p.status} /><div className="pre">{p.goals}</div><div className="pre">{p.instructions}</div><div className="meta">{p.author}, {day(p.created_at)}</div></>)} />
            </div>
            <div className="panel">
              <h2>Next appointment</h2>
              {next ? <p>{dateTime(next.starts_at)} with {next.doctor} <Tag value={next.status} /></p> : <p>Nothing booked.</p>}
              <a href="#/appointments">Book or view appointments</a>
            </div>
            <div className="panel">
              <h2>How are you today?</h2>
              <Form submit="Send check-in" fields={[
                { name: "wellbeing", label: "Wellbeing", type: "select", options: ["Very poor", "Poor", "Okay", "Good", "Very good"].map((label, i) => ({ value: i + 1, label })) },
                { name: "note", label: "Anything your care team should know?", type: "textarea", optional: true,
                  hint: "Not monitored for emergencies. In an emergency, contact local emergency services." }]}
                onSubmit={async (v) => { await api(`/patients/${me.patientId}/check-ins`, "POST", v); toast("Check-in sent"); chart.reload(); }} />
            </div>
          </div>
        </Page>
      );
    }}</Load>
  );
}

export function MyAppointments() {
  const chart = useChart();
  const { me } = useSession();
  return (
    <Load of={chart}>{(c: any) => (
      <Page title="Appointments" action={c.profile.doctor_id && (
        <Action label="Request appointment" submit="Send request" done="Request sent" after={chart.reload}
          fields={[{ name: "starts_at", label: "Preferred date and time", type: "datetime-local" }, { name: "reason", label: "Reason", optional: true }]}
          run={(v) => api("/appointments", "POST", { ...v, patient_id: me.patientId, starts_at: new Date(v.starts_at).toISOString() })} />)}>
        <div className="panel"><AppointmentTable rows={c.appointments} manage={false} reload={chart.reload} /></div>
      </Page>
    )}</Load>
  );
}

export function MyRecords() {
  const chart = useChart();
  return (
    <Page title="Medical records" sub="Records your care team has shared with you.">
      <Load of={chart}>{(c: any) => (
        <div className="panel"><Entries rows={c.records} empty="Nothing has been shared yet." render={(r) => (
          <><b>{r.title}</b><div className="pre">{r.details}</div><div className="meta">{r.author}, {day(r.created_at)}</div></>)} /></div>
      )}</Load>
    </Page>
  );
}

export function MyProfile() {
  const chart = useChart();
  return (
    <Page title="My profile" sub="Ask the clinic to correct anything that is wrong.">
      <Load of={chart}>{(c: any) => (
        <div className="panel">
          {[["Name", c.profile.name], ["Email", c.profile.email], ["Date of birth", day(c.profile.dob)], ["Sex", c.profile.sex], ["Phone", c.profile.phone],
            ["Address", c.profile.address], ["Allergies", c.profile.allergies], ["Doctor", c.profile.doctor]].map(([k, v]) => <p key={k}><b>{k}:</b> {v || "Not recorded"}</p>)}
        </div>
      )}</Load>
    </Page>
  );
}

export function Assistants({ agentId }: { agentId?: number }) {
  const chart = useChart();
  const { me } = useSession();
  return (
    <Load of={chart}>{(c: any) => {
      const agent = c.agents.find((a: any) => a.id === agentId);
      if (agent) return <Conversation key={agent.id} path={`/patients/${me.patientId}/agents/${agent.id}/messages`} />;
      return (
        <Page title="Assistants" sub="AI helpers your doctor chose for you.">
          {!c.agents.length && <div className="panel"><Empty>No assistants assigned yet.</Empty></div>}
          <div className="ribbon">{c.agents.map((a: any) => <a className="ai" key={a.id} href={`#/assistants/${a.id}`}>{a.name}<small>{a.description}</small></a>)}</div>
        </Page>
      );
    }}</Load>
  );
}

function Conversation({ path }: { path: string }) {
  const info = useData(path);
  return (
    <Load of={info}>{(d: any) => (
      <Page title={d.agent.name} sub={d.agent.description} action={<a href="#/assistants">All assistants</a>}>
        <div className="note">This is an AI assistant, not a doctor. It cannot diagnose or prescribe. Your care team can read this conversation. In an emergency, contact local emergency services.</div>
        <div className="panel">
          <Chat path={path} canSend select={(x) => x.messages} blocked={d.agent.configured ? undefined : "Chat is not available yet because the clinic has not finished setting up AI."} />
        </div>
      </Page>
    )}</Load>
  );
}
