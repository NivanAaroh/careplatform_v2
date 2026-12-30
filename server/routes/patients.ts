import { one, q, tx } from "../db.ts";
import { route, str, int, email, password, oneOf, date, fail } from "../http.ts";
import { hashPassword, need, type User } from "../auth.ts";
import { patientAccess, requirePatient, visiblePatientIds, ownPatientId } from "../access.ts";
import { notify, audit } from "../notify.ts";

const SEXES = ["female", "male", "other", "unspecified"] as const;
const STATUSES = ["requested", "scheduled", "completed", "cancelled", "no_show"] as const;

async function activeDoctor(user: User, id: number) {
  const row = await one(
    "SELECT u.id FROM users u JOIN user_roles r ON r.user_id=u.id AND r.role='doctor' WHERE u.id=$1 AND u.org_id=$2 AND u.active", [id, user.orgId]);
  if (!row) fail(400, "Choose an active doctor");
  return id;
}

function demographics(body: Record<string, unknown>) {
  const dob = date(body, "dob");
  if (dob > new Date().toISOString().slice(0, 10) || dob < "1900-01-01") fail(400, "Check the date of birth");
  return [dob, oneOf(body, "sex", SEXES), str(body, "phone", { optional: true, max: 30 }),
    str(body, "address", { optional: true, max: 500 }), str(body, "allergies", { optional: true, max: 500 })];
}

route("GET", "/api/patients", async ({ user }) => {
  need(user, "patients.view");
  return q(
    `SELECT p.id, u.name, u.email, p.dob, p.sex, p.phone, p.doctor_id, d.name AS doctor,
       (SELECT count(*) FROM assignments a WHERE a.patient_id=p.id AND a.status='active') AS modules
     FROM patients p JOIN users u ON u.id=p.user_id LEFT JOIN users d ON d.id=p.doctor_id
     WHERE p.id = ANY($1) ORDER BY u.name`, [await visiblePatientIds(user)]);
});

route("POST", "/api/patients", async ({ user, body }) => {
  need(user, "patients.create");
  const isAdmin = user.roles.some((r) => r === "admin" || r === "super_admin");
  // A doctor registering a patient becomes their doctor; admins may pick one.
  let doctorId: number | null = user.roles.includes("doctor") ? user.id : null;
  if (isAdmin && body.doctor_id) doctorId = await activeDoctor(user, int(body, "doctor_id"));
  const fields = demographics(body);
  const [name, address, hash] = [str(body, "name"), email(body), await hashPassword(password(body))];
  const id = await tx(async (query) => {
    const [account] = await query("INSERT INTO users (org_id,email,name,password_hash) VALUES ($1,$2,$3,$4) RETURNING id", [user.orgId, address, name, hash]);
    await query("INSERT INTO user_roles VALUES ($1,'patient')", [account.id]);
    const [patient] = await query(
      "INSERT INTO patients (org_id,user_id,doctor_id,dob,sex,phone,address,allergies) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id",
      [user.orgId, account.id, doctorId, ...fields]);
    return patient.id;
  });
  await audit(user.id, "patient.register", id);
  return { id };
});

// The whole chart in one call. What is included depends on the viewer's access.
route("GET", "/api/patients/:id", async ({ user, params }) => {
  const id = Number(params.id);
  const { self, permissions } = await patientAccess(user, id);
  const clinical = !self && permissions.has("records.view");
  const profile = await one(
    `SELECT p.id, u.name, u.email, p.dob, p.sex, p.phone, p.address, p.allergies, p.doctor_id, d.name AS doctor
     FROM patients p JOIN users u ON u.id=p.user_id LEFT JOIN users d ON d.id=p.doctor_id WHERE p.id=$1`, [id]);
  const [team, appointments, records, notes, plans, assignments, agents, checkIns, activity] = await Promise.all([
    q("SELECT u.id, u.name FROM care_team c JOIN users u ON u.id=c.user_id WHERE c.patient_id=$1 ORDER BY u.name", [id]),
    q(`SELECT a.id, a.starts_at, a.minutes, a.type, a.status, a.reason, a.doctor_id, d.name AS doctor
       FROM appointments a JOIN users d ON d.id=a.doctor_id WHERE a.patient_id=$1 ORDER BY a.starts_at DESC`, [id]),
    self || clinical
      ? q(`SELECT r.id, r.title, r.details, r.visible_to_patient, r.created_at, u.name AS author FROM medical_records r
           JOIN users u ON u.id=r.author_id WHERE r.patient_id=$1 AND (r.visible_to_patient OR $2) ORDER BY r.id DESC`, [id, clinical])
      : [],
    clinical
      ? q(`SELECT n.id, n.body, n.created_at, u.name AS author FROM clinical_notes n JOIN users u ON u.id=n.author_id
           WHERE n.patient_id=$1 ORDER BY n.id DESC`, [id])
      : [],
    self || clinical
      ? q(`SELECT c.id, c.title, c.goals, c.instructions, c.status, c.created_at, u.name AS author FROM care_plans c
           JOIN users u ON u.id=c.author_id WHERE c.patient_id=$1 ORDER BY c.id DESC`, [id])
      : [],
    q(`SELECT a.id, a.module_id, a.settings, a.status, a.created_at, m.name, m.description, m.fields, u.name AS assigned_by
       FROM assignments a JOIN modules m ON m.id=a.module_id JOIN users u ON u.id=a.assigned_by
       WHERE a.patient_id=$1 ORDER BY a.status, m.name`, [id]),
    q(`SELECT g.id, g.name, g.description, g.status, g.module_id FROM agent_assignments a JOIN agents g ON g.id=a.agent_id
       WHERE a.patient_id=$1 AND ($2 = false OR g.status='published') ORDER BY g.name`, [id, self]),
    self || clinical ? q("SELECT id, wellbeing, note, created_at FROM check_ins WHERE patient_id=$1 ORDER BY id DESC LIMIT 30", [id]) : [],
    clinical
      ? q(`SELECT g.id AS agent_id, g.name, count(*) FILTER (WHERE m.role='user') AS messages, max(m.created_at) AS last_at
           FROM messages m JOIN agents g ON g.id=m.agent_id WHERE m.patient_id=$1 GROUP BY g.id ORDER BY last_at DESC`, [id])
      : [],
  ]);
  if (!self) await audit(user.id, "patient.view", id);
  return { profile, self, can: [...permissions], team, appointments, records, notes, plans, assignments, agents, checkIns, activity };
});

route("PUT", "/api/patients/:id", async ({ user, params, body }) => {
  const id = Number(params.id);
  const { patient } = await requirePatient(user, id, "patients.edit");
  const isAdmin = user.roles.some((r) => r === "admin" || r === "super_admin");
  let doctorId = patient.doctor_id;
  if (isAdmin && "doctor_id" in body) doctorId = body.doctor_id ? await activeDoctor(user, int(body, "doctor_id")) : null;
  const fields = demographics(body);
  await q("UPDATE patients SET dob=$1, sex=$2, phone=$3, address=$4, allergies=$5, doctor_id=$6 WHERE id=$7", [...fields, doctorId, id]);
  await q("UPDATE users SET name=$1 WHERE id=$2", [str(body, "name"), patient.user_id]);
  await audit(user.id, "patient.update", id);
});

route("POST", "/api/patients/:id/team", async ({ user, params, body }) => {
  const id = Number(params.id);
  const { patient } = await requirePatient(user, id, "patients.edit");
  const member = int(body, "user_id");
  if (!(await one("SELECT 1 FROM users u JOIN user_roles r ON r.user_id=u.id AND r.role='care_team' WHERE u.id=$1 AND u.org_id=$2 AND u.active", [member, user.orgId])))
    fail(400, "Choose an active care team member");
  await q("INSERT INTO care_team VALUES ($1,$2)", [id, member]);
  await notify(member, `You joined ${patient.name}'s care team`, `/patients/${id}`);
  await audit(user.id, "care_team.add", id);
});
route("DELETE", "/api/patients/:id/team/:member", async ({ user, params }) => {
  await requirePatient(user, Number(params.id), "patients.edit");
  await q("DELETE FROM care_team WHERE patient_id=$1 AND user_id=$2", [params.id, params.member]);
  await audit(user.id, "care_team.remove", Number(params.id));
});

route("GET", "/api/appointments", async ({ user }) => {
  const own = await ownPatientId(user);
  const staffIds = await visiblePatientIds(user, "appointments.manage");
  return q(
    `SELECT a.id, a.starts_at, a.minutes, a.type, a.status, a.reason, a.patient_id, a.doctor_id, u.name AS patient, d.name AS doctor
     FROM appointments a JOIN patients p ON p.id=a.patient_id JOIN users u ON u.id=p.user_id JOIN users d ON d.id=a.doctor_id
     WHERE a.patient_id = ANY($1) ORDER BY a.starts_at`, [own ? [...staffIds, own] : staffIds]);
});

function startTime(value: unknown) {
  const time = new Date(String(value));
  if (Number.isNaN(time.getTime())) fail(400, "Choose a date and time");
  if (time.getTime() < Date.now()) fail(400, "Appointment time must be in the future");
  return time.toISOString();
}

// Staff schedule directly; patients request, and staff confirm.
route("POST", "/api/appointments", async ({ user, body }) => {
  const patientId = int(body, "patient_id");
  const access = await patientAccess(user, patientId);
  if (!access.self && !access.permissions.has("appointments.manage")) fail(403, "You cannot book for this patient");
  const doctorId = access.self ? access.patient.doctor_id : int(body, "doctor_id");
  if (!doctorId) fail(400, "No doctor is assigned yet. Contact the clinic.");
  await activeDoctor(user, doctorId!);
  const type = access.self ? "consultation" : oneOf(body, "type", ["consultation", "follow_up"] as const);
  const starts = startTime(body.starts_at);
  const [row] = await q(
    "INSERT INTO appointments (patient_id,doctor_id,starts_at,type,status,reason) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id",
    [patientId, doctorId, starts, type, access.self ? "requested" : "scheduled", str(body, "reason", { optional: true, max: 500 })]);
  const label = type === "follow_up" ? "Follow-up" : "Appointment";
  if (access.self) await notify(doctorId!, `${access.patient.name} requested an appointment`, "/appointments");
  else await notify(access.patient.user_id, `${label} scheduled`, "/appointments");
  await audit(user.id, "appointment.create", row.id);
  return { id: row.id };
});

route("PUT", "/api/appointments/:id", async ({ user, params, body }) => {
  const appt = await one("SELECT * FROM appointments WHERE id=$1", [params.id]);
  if (!appt) fail(404, "Appointment not found");
  const access = await patientAccess(user, appt!.patient_id);
  const status = oneOf(body, "status", STATUSES);
  if (!["requested", "scheduled"].includes(appt!.status)) fail(409, "This appointment is already closed");
  if (access.self) {
    if (status !== "cancelled") fail(403, "Patients can only cancel appointments");
  } else if (!access.permissions.has("appointments.manage")) fail(403, "You cannot manage this appointment");
  if (status === "requested" && appt!.status !== "requested") fail(400, "Invalid status change");
  if ((status === "completed" || status === "no_show") && appt!.starts_at > new Date()) fail(400, "That appointment has not happened yet");
  const starts = !access.self && body.starts_at ? startTime(body.starts_at) : appt!.starts_at;
  await q("UPDATE appointments SET status=$1, starts_at=$2 WHERE id=$3", [status, starts, appt!.id]);
  await notify(access.self ? appt!.doctor_id : access.patient.user_id,
    access.self ? `${access.patient.name} cancelled an appointment` : `Appointment ${status.replace("_", " ")}`, "/appointments");
  await audit(user.id, `appointment.${status}`, appt!.id);
});
