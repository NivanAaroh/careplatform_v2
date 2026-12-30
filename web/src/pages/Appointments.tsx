import { api, useData, useSession, dateTime } from "../api.ts";
import { Page, Load, Table, Action, Do, Tag, type Field } from "../ui.tsx";

export const bookFields = (doctors: { value: string | number; label: string }[], doctorId?: number): Field[] => [
  { name: "doctor_id", label: "Doctor", type: "select", options: doctors, value: doctorId },
  { name: "type", label: "Type", type: "select", value: "consultation",
    options: [{ value: "consultation", label: "Consultation" }, { value: "follow_up", label: "Follow-up" }] },
  { name: "starts_at", label: "Date and time", type: "datetime-local" },
  { name: "reason", label: "Reason", optional: true },
];
export const book = (patientId: number, v: Record<string, any>) =>
  api("/appointments", "POST", { ...v, patient_id: patientId, starts_at: new Date(v.starts_at).toISOString() });

export function AppointmentTable({ rows, manage, reload, showPatient }: { rows: any[]; manage: boolean; reload: () => void; showPatient?: boolean }) {
  const set = (a: any, status: string) => () => api(`/appointments/${a.id}`, "PUT", { status });
  return (
    <Table rows={rows} empty="No appointments."
      search={(a: any) => `${a.patient ?? ""} ${a.doctor} ${a.reason}`}
      filter={{ label: "Status", options: ["requested", "scheduled", "completed", "cancelled", "no_show"], value: (a: any) => [a.status] }}
      columns={[
        { head: "When", cell: (a: any) => dateTime(a.starts_at) },
        ...(showPatient ? [{ head: "Patient", cell: (a: any) => <a href={`#/patients/${a.patient_id}`}>{a.patient}</a> }] : []),
        { head: "Doctor", cell: (a) => a.doctor },
        { head: "Type", cell: (a) => (a.type === "follow_up" ? "Follow-up" : "Consultation") },
        { head: "Reason", cell: (a) => a.reason },
        { head: "Status", cell: (a) => <Tag value={a.status} /> },
        { head: "", cell: (a) => ["requested", "scheduled"].includes(a.status) && (
          <div className="actions">
            {manage && a.status === "requested" && <Do label="Confirm" quiet={false} after={reload} run={set(a, "scheduled")} />}
            {manage && new Date(a.starts_at) <= new Date() && <>
              <Do label="Complete" after={reload} run={set(a, "completed")} />
              <Do label="No show" after={reload} run={set(a, "no_show")} /></>}
            {manage && (
              <Action label="Reschedule" quiet small after={reload}
                fields={[{ name: "starts_at", label: "New date and time", type: "datetime-local" }]}
                run={(v) => api(`/appointments/${a.id}`, "PUT", { status: a.status, starts_at: new Date(v.starts_at).toISOString() })} />
            )}
            <Do label="Cancel" confirm="Cancel this appointment?" after={reload} run={set(a, "cancelled")} />
          </div>) },
      ]} />
  );
}

/** Staff schedule across their patients. */
export function Schedule() {
  const appts = useData<any[]>("/appointments");
  const { me } = useSession();
  return (
    <Page title="Appointments" sub="To book a new visit, open the patient's profile.">
      <div className="panel">
        <Load of={appts}>{(rows) => (
          <AppointmentTable rows={rows.filter((a) => a.patient_id !== me.patientId)} showPatient manage={me.permissions.includes("appointments.manage")} reload={appts.reload} />
        )}</Load>
      </div>
    </Page>
  );
}

export function Today() {
  const { me } = useSession();
  const appts = useData<any[]>("/appointments");
  const patients = useData<any[]>("/patients");
  const today = new Date().toDateString();
  return (
    <Page title="Today" sub={new Date().toLocaleDateString(undefined, { dateStyle: "full" })}>
      <Load of={appts}>{(all) => {
        // Doctors see their own diary; care team sees visits for their patients.
        const rows = all.filter((a) => a.patient_id !== me.patientId && (!me.roles.includes("doctor") || a.doctor_id === me.id));
        const todays = rows.filter((a) => new Date(a.starts_at).toDateString() === today);
        const requests = rows.filter((a) => a.status === "requested");
        return (
          <>
            <div className="stats">
              <div className="stat"><b>{todays.filter((a) => a.status !== "cancelled").length}</b><span>Visits today</span></div>
              <div className="stat"><b>{requests.length}</b><span>Requests to confirm</span></div>
              <div className="stat"><b>{patients.data?.length ?? "…"}</b><span>Your patients</span></div>
            </div>
            <div className="panel"><h2>Today's appointments</h2><AppointmentTable rows={todays} showPatient manage={me.permissions.includes("appointments.manage")} reload={appts.reload} /></div>
            {requests.length > 0 && <div className="panel"><h2>Waiting for confirmation</h2><AppointmentTable rows={requests} showPatient manage={me.permissions.includes("appointments.manage")} reload={appts.reload} /></div>}
          </>
        );
      }}</Load>
    </Page>
  );
}
