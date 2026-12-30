// Single source of truth for who may see which patient.
// A permission applies to a patient only through a role that is related to that patient:
// admins to the whole organization, doctors to their own patients, care team to their members.
import { one, q } from "./db.ts";
import { fail } from "./http.ts";
import type { User } from "./auth.ts";
import type { Permission, Role } from "../shared/permissions.ts";

export interface Access {
  patient: { id: number; user_id: number; doctor_id: number | null; name: string; org_id: number };
  self: boolean;
  permissions: Set<Permission>;
}

export async function patientAccess(user: User, patientId: number): Promise<Access> {
  const patient = await one(
    `SELECT p.id, p.user_id, p.doctor_id, p.org_id, u.name,
            EXISTS (SELECT 1 FROM care_team c WHERE c.patient_id=p.id AND c.user_id=$3) AS on_team
     FROM patients p JOIN users u ON u.id=p.user_id WHERE p.id=$1 AND p.org_id=$2`, [patientId, user.orgId, user.id]);
  // Same response for "missing" and "not yours", so ids cannot be probed.
  if (!patient) return fail(404, "Patient not found");

  // Your own chart is always the patient view, whatever other roles you hold.
  if (patient.user_id === user.id) return { patient: patient as Access["patient"], self: true, permissions: new Set() };

  const related: Role[] = ["super_admin", "admin"];
  if (patient.doctor_id === user.id) related.push("doctor");
  if (patient.on_team) related.push("care_team");
  const permissions = new Set(related.flatMap((role) => user.grants[role] ?? []));
  if (!permissions.has("patients.view")) return fail(404, "Patient not found");
  return { patient: patient as Access["patient"], self: false, permissions };
}

export async function requirePatient(user: User, patientId: number, permission: Permission) {
  const access = await patientAccess(user, patientId);
  if (!access.permissions.has(permission)) fail(403, "You do not have access to do this for this patient");
  return access;
}

/** Ids of patients the user's staff roles can see, and for which the same role grants `permission`. */
export async function visiblePatientIds(user: User, permission: Permission = "patients.view"): Promise<number[]> {
  const sees = (role: Role) => [permission, "patients.view" as const].every((p) => user.grants[role]?.includes(p));
  const rows = await q(
    `SELECT id FROM patients p WHERE org_id=$1 AND user_id<>$2 AND (
       $3 OR ($4 AND doctor_id=$2) OR ($5 AND EXISTS (SELECT 1 FROM care_team c WHERE c.patient_id=p.id AND c.user_id=$2)))`,
    [user.orgId, user.id, sees("admin") || sees("super_admin"), sees("doctor"), sees("care_team")]);
  return rows.map((r) => r.id);
}

export async function ownPatientId(user: User): Promise<number | null> {
  return (await one("SELECT id FROM patients WHERE user_id=$1", [user.id]))?.id ?? null;
}
