import { one, q } from "../db.ts";
import { route, str, int, oneOf, fail } from "../http.ts";
import { need, can } from "../auth.ts";
import { patientAccess, requirePatient } from "../access.ts";
import { notify, audit } from "../notify.ts";

const PLAN_STATUS = ["active", "completed", "cancelled"] as const;

route("POST", "/api/patients/:id/records", async ({ user, params, body }) => {
  const id = Number(params.id);
  const { patient } = await requirePatient(user, id, "records.edit");
  const visible = body.visible_to_patient === true;
  await q("INSERT INTO medical_records (patient_id,author_id,title,details,visible_to_patient) VALUES ($1,$2,$3,$4,$5)",
    [id, user.id, str(body, "title"), str(body, "details", { max: 5000 }), visible]);
  if (visible) await notify(patient.user_id, "A medical record was shared with you", "/records");
  await audit(user.id, "record.create", id);
});

route("POST", "/api/patients/:id/notes", async ({ user, params, body }) => {
  const id = Number(params.id);
  await requirePatient(user, id, "notes.write");
  await q("INSERT INTO clinical_notes (patient_id,author_id,body) VALUES ($1,$2,$3)", [id, user.id, str(body, "body", { max: 5000 })]);
  await audit(user.id, "note.create", id);
});

route("POST", "/api/patients/:id/plans", async ({ user, params, body }) => {
  const id = Number(params.id);
  const { patient } = await requirePatient(user, id, "careplans.manage");
  await q("INSERT INTO care_plans (patient_id,author_id,title,goals,instructions) VALUES ($1,$2,$3,$4,$5)",
    [id, user.id, str(body, "title"), str(body, "goals", { max: 2000 }), str(body, "instructions", { max: 5000, optional: true })]);
  await notify(patient.user_id, "You have a new care plan", "/care");
  await audit(user.id, "plan.create", id);
});

route("PUT", "/api/plans/:id", async ({ user, params, body }) => {
  const plan = await one("SELECT patient_id FROM care_plans WHERE id=$1", [params.id]);
  if (!plan) fail(404, "Care plan not found");
  const { patient } = await requirePatient(user, plan!.patient_id, "careplans.manage");
  await q("UPDATE care_plans SET status=$1 WHERE id=$2", [oneOf(body, "status", PLAN_STATUS), params.id]);
  await notify(patient.user_id, "A care plan was updated", "/care");
  await audit(user.id, "plan.update", Number(params.id));
});

route("POST", "/api/patients/:id/check-ins", async ({ user, params, body }) => {
  const id = Number(params.id);
  const { self, patient } = await patientAccess(user, id);
  if (!self) fail(403, "Only the patient can submit a check-in");
  await q("INSERT INTO check_ins (patient_id,wellbeing,note) VALUES ($1,$2,$3)",
    [id, int(body, "wellbeing", 1, 5), str(body, "note", { optional: true, max: 1000 })]);
  if (patient.doctor_id) await notify(patient.doctor_id, `${patient.name} submitted a check-in`, `/patients/${id}`);
});

interface Field { key: string; label: string; type: "text" | "number" }

function moduleFields(value: unknown): Field[] {
  if (!Array.isArray(value) || value.length > 10) fail(400, "Modules support up to 10 fields");
  const fields = (value as any[]).map((f) => {
    const label = str(f ?? {}, "label", { max: 60 });
    const key = label.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
    if (!key) fail(400, "Field names need letters or numbers");
    return { key: typeof f.key === "string" && /^[a-z0-9_]+$/.test(f.key) ? f.key : key, label, type: oneOf(f, "type", ["text", "number"] as const) };
  });
  if (new Set(fields.map((f) => f.key)).size !== fields.length) fail(400, "Field names must be different");
  return fields;
}

route("GET", "/api/modules", async ({ user }) => {
  if (!["modules.manage", "modules.assign", "agents.create"].some((p) => can(user, p as any))) fail(403, "Not allowed");
  return q(
    `SELECT m.id, m.name, m.description, m.fields, m.active,
       (SELECT count(*) FROM assignments a WHERE a.module_id=m.id AND a.status='active') AS assigned
     FROM modules m WHERE org_id=$1 ORDER BY name`, [user.orgId]);
});
route("POST", "/api/modules", async ({ user, body }) => {
  need(user, "modules.manage");
  await q("INSERT INTO modules (org_id,name,description,fields) VALUES ($1,$2,$3,$4)",
    [user.orgId, str(body, "name", { max: 80 }), str(body, "description", { optional: true, max: 500 }), JSON.stringify(moduleFields(body.fields ?? []))]);
  await audit(user.id, "module.create");
});
route("PUT", "/api/modules/:id", async ({ user, params, body }) => {
  need(user, "modules.manage");
  const rows = await q("UPDATE modules SET name=$1, description=$2, fields=$3, active=$4 WHERE id=$5 AND org_id=$6 RETURNING id",
    [str(body, "name", { max: 80 }), str(body, "description", { optional: true, max: 500 }), JSON.stringify(moduleFields(body.fields ?? [])),
      body.active !== false, params.id, user.orgId]);
  if (!rows.length) fail(404, "Module not found");
  await audit(user.id, "module.update", Number(params.id));
});

route("POST", "/api/patients/:id/assignments", async ({ user, params, body }) => {
  const id = Number(params.id);
  const { patient } = await requirePatient(user, id, "modules.assign");
  const module = await one("SELECT id, name, fields FROM modules WHERE id=$1 AND org_id=$2 AND active", [int(body, "module_id"), user.orgId]);
  if (!module) fail(400, "Choose an active care module");
  const input = (body.settings ?? {}) as Record<string, unknown>;
  const settings: Record<string, string | number> = {};
  for (const field of module!.fields as Field[]) {
    if (input[field.key] === undefined || input[field.key] === "") continue;
    settings[field.key] = field.type === "number" ? int(input, field.key, 0, 100_000) : str(input, field.key, { max: 300 });
  }
  await q("INSERT INTO assignments (patient_id,module_id,assigned_by,settings) VALUES ($1,$2,$3,$4)", [id, module!.id, user.id, JSON.stringify(settings)]);
  await notify(patient.user_id, `${module!.name} was added to your care`, "/care");
  await audit(user.id, "module.assign", id);
});

route("PUT", "/api/assignments/:id", async ({ user, params, body }) => {
  const row = await one("SELECT patient_id FROM assignments WHERE id=$1", [params.id]);
  if (!row) fail(404, "Assignment not found");
  const { patient } = await requirePatient(user, row!.patient_id, "modules.assign");
  await q("UPDATE assignments SET status=$1 WHERE id=$2", [oneOf(body, "status", PLAN_STATUS), params.id]);
  await notify(patient.user_id, "Your care services were updated", "/care");
  await audit(user.id, "module.update_assignment", Number(params.id));
});
