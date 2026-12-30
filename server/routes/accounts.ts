import { one, q, tx } from "../db.ts";
import { route, str, email, password, oneOf, fail } from "../http.ts";
import { startSession, endSession, verifyPassword, hashPassword, need, can, type User } from "../auth.ts";
import { ownPatientId } from "../access.ts";
import { audit } from "../notify.ts";
import { ROLES, PERMISSIONS, type Role } from "../../shared/permissions.ts";

const attempts = new Map<string, { count: number; until: number }>();

route("POST", "/api/login", async ({ body, req, res }) => {
  const address = email(body);
  const key = `${req.socket.remoteAddress}|${address}`;
  const entry = attempts.get(key);
  if (entry && entry.count >= 8 && entry.until > Date.now()) fail(429, "Too many attempts. Wait 15 minutes.");
  const user = await one("SELECT id, password_hash, active FROM users WHERE email=$1", [address]);
  const valid = user && typeof body.password === "string" && (await verifyPassword(body.password, user.password_hash));
  if (!valid || !user.active) {
    attempts.set(key, { count: entry && entry.until > Date.now() ? entry.count + 1 : 1, until: Date.now() + 15 * 60_000 });
    fail(401, "Email or password is incorrect");
  }
  attempts.delete(key);
  await startSession(res, user!.id);
  await audit(user!.id, "login");
}, true);

route("POST", "/api/logout", async ({ req, res }) => endSession(req, res), true);

route("GET", "/api/me", async ({ user }) => {
  const org = await one("SELECT name, currency, support_email FROM organizations WHERE id=$1", [user.orgId]);
  const { grants: _, ...publicUser } = user;
  return { ...publicUser, org, patientId: await ownPatientId(user) };
});

route("POST", "/api/me/password", async ({ user, body, res }) => {
  const next = password(body, "next");
  const row = await one("SELECT password_hash FROM users WHERE id=$1", [user.id]);
  if (!(await verifyPassword(String(body.current ?? ""), row!.password_hash))) fail(400, "Current password is incorrect");
  await q("UPDATE users SET password_hash=$1 WHERE id=$2", [await hashPassword(next), user.id]);
  await q("DELETE FROM sessions WHERE user_id=$1", [user.id]);
  await startSession(res, user.id);
});

function parseRoles(actor: User, value: unknown): Role[] {
  if (!Array.isArray(value) || !value.length || !value.every((r) => ROLES.includes(r))) fail(400, "Choose at least one role");
  const roles = [...new Set(value as Role[])];
  if (!actor.roles.includes("super_admin") && roles.some((r) => r === "super_admin" || r === "admin"))
    fail(403, "Only a Super Admin can grant administrator roles");
  return roles;
}

route("GET", "/api/users", async ({ user }) => {
  need(user, "users.manage");
  return q(
    `SELECT u.id, u.name, u.email, u.active, array_agg(r.role ORDER BY r.role) AS roles
     FROM users u JOIN user_roles r ON r.user_id=u.id WHERE u.org_id=$1 GROUP BY u.id ORDER BY u.name`, [user.orgId]);
});

// Names of active doctors and care team members, for assignment pickers.
route("GET", "/api/staff", async ({ user }) => {
  if (!can(user, "patients.view")) fail(403, "Not allowed");
  return q(
    `SELECT u.id, u.name, array_agg(r.role) AS roles FROM users u JOIN user_roles r ON r.user_id=u.id
     WHERE u.org_id=$1 AND u.active AND r.role IN ('doctor','care_team') GROUP BY u.id ORDER BY u.name`, [user.orgId]);
});

route("POST", "/api/users", async ({ user, body }) => {
  need(user, "users.manage");
  const roles = parseRoles(user, body.roles);
  if (roles.includes("patient")) fail(400, "Register patients from the Patients page so their profile is created");
  const [name, address, hash] = [str(body, "name"), email(body), await hashPassword(password(body))];
  const id = await tx(async (query) => {
    const [row] = await query("INSERT INTO users (org_id,email,name,password_hash) VALUES ($1,$2,$3,$4) RETURNING id", [user.orgId, address, name, hash]);
    for (const role of roles) await query("INSERT INTO user_roles VALUES ($1,$2)", [row.id, role]);
    return row.id;
  });
  await audit(user.id, "user.create", id);
  return { id };
});

route("PUT", "/api/users/:id", async ({ user, params, body }) => {
  need(user, "users.manage");
  const id = Number(params.id);
  const current = await q("SELECT r.role FROM users u JOIN user_roles r ON r.user_id=u.id WHERE u.id=$1 AND u.org_id=$2", [id, user.orgId]);
  if (!current.length) fail(404, "User not found");
  const had = current.map((r) => r.role as Role);
  if (!user.roles.includes("super_admin") && id !== user.id && had.some((r) => r === "super_admin" || r === "admin"))
    fail(403, "Only a Super Admin can change administrators");
  // Own roles and status are locked so nobody can lock out or elevate themselves.
  const self = id === user.id;
  const roles = self ? had : parseRoles(user, body.roles);
  const active = self ? true : body.active !== false;
  const isPatient = Boolean(await ownPatientId({ ...user, id }));
  if (isPatient !== roles.includes("patient")) fail(400, "The Patient role is tied to a patient profile and cannot be added or removed here");
  const newPassword = body.password ? await hashPassword(password(body)) : null;
  const [name, address] = [str(body, "name"), email(body)];
  await tx(async (query) => {
    await query("UPDATE users SET name=$1, email=$2, active=$3, password_hash=coalesce($4,password_hash) WHERE id=$5", [name, address, active, newPassword, id]);
    await query("DELETE FROM user_roles WHERE user_id=$1", [id]);
    for (const role of roles) await query("INSERT INTO user_roles VALUES ($1,$2)", [id, role]);
    if (!active || newPassword) await query("DELETE FROM sessions WHERE user_id=$1", [id]);
  });
  await audit(user.id, "user.update", id);
});

route("GET", "/api/role-permissions", async ({ user }) => {
  need(user, "roles.manage");
  return q("SELECT role, permission FROM role_permissions WHERE org_id=$1", [user.orgId]);
});

route("PUT", "/api/role-permissions", async ({ user, body }) => {
  need(user, "roles.manage");
  const role = oneOf(body, "role", ["admin", "doctor", "care_team"] as const);
  const permissions = body.permissions;
  if (!Array.isArray(permissions) || !permissions.every((p) => Object.hasOwn(PERMISSIONS, p))) fail(400, "Unknown permission");
  await tx(async (query) => {
    await query("DELETE FROM role_permissions WHERE org_id=$1 AND role=$2", [user.orgId, role]);
    for (const p of new Set(permissions as string[])) await query("INSERT INTO role_permissions VALUES ($1,$2,$3)", [user.orgId, role, p]);
  });
  await audit(user.id, `roles.update.${role}`);
});

route("PUT", "/api/settings", async ({ user, body }) => {
  need(user, "settings.manage");
  const currency = str(body, "currency").toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) fail(400, "Currency must be a 3-letter code, such as INR or USD");
  await q("UPDATE organizations SET name=$1, currency=$2, support_email=$3 WHERE id=$4",
    [str(body, "name"), currency, str(body, "support_email", { optional: true }), user.orgId]);
  await audit(user.id, "settings.update");
});

route("GET", "/api/audit", async ({ user }) => {
  need(user, "settings.manage");
  return q(
    `SELECT a.id, a.action, a.entity_id, a.created_at, u.name FROM audit_log a JOIN users u ON u.id=a.user_id
     WHERE u.org_id=$1 ORDER BY a.id DESC LIMIT 100`, [user.orgId]);
});

route("GET", "/api/notifications", async ({ user }) =>
  q("SELECT id, title, link, read, created_at FROM notifications WHERE user_id=$1 ORDER BY id DESC LIMIT 50", [user.id]));
route("POST", "/api/notifications/read", async ({ user }) => { await q("UPDATE notifications SET read=true WHERE user_id=$1", [user.id]); });

