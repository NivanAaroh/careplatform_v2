import { randomBytes, scrypt, timingSafeEqual, createHash } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { promisify } from "node:util";
import { q, one } from "./db.ts";
import { PERMISSIONS, type Permission, type Role } from "../shared/permissions.ts";
import { fail } from "./http.ts";

const derive = promisify(scrypt) as (pw: string, salt: Buffer, len: number) => Promise<Buffer>;
const SESSION_HOURS = 12;

export interface User {
  id: number;
  orgId: number;
  name: string;
  email: string;
  roles: Role[];
  /** Permissions granted by each role the user holds. */
  grants: Partial<Record<Role, Permission[]>>;
  permissions: Permission[];
}

export async function hashPassword(password: string) {
  const salt = randomBytes(16);
  return `${salt.toString("hex")}:${(await derive(password, salt, 64)).toString("hex")}`;
}
export async function verifyPassword(password: string, stored: string) {
  const [salt, hash] = stored.split(":");
  return timingSafeEqual(await derive(password, Buffer.from(salt, "hex"), 64), Buffer.from(hash, "hex"));
}

const digest = (token: string) => createHash("sha256").update(token).digest("hex");
const readToken = (req: IncomingMessage) => /(?:^|;\s*)session=([a-f0-9]{64})/.exec(req.headers.cookie ?? "")?.[1];

function setCookie(res: ServerResponse, value: string, maxAge: number) {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  res.setHeader("Set-Cookie", `session=${value}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}${secure}`);
}

export async function startSession(res: ServerResponse, userId: number) {
  const token = randomBytes(32).toString("hex");
  await q(`INSERT INTO sessions VALUES ($1,$2, now() + interval '${SESSION_HOURS} hours')`, [digest(token), userId]);
  setCookie(res, token, SESSION_HOURS * 3600);
}
export async function endSession(req: IncomingMessage, res: ServerResponse) {
  const token = readToken(req);
  if (token) await q("DELETE FROM sessions WHERE token_hash=$1", [digest(token)]);
  setCookie(res, "", 0);
}

export async function loadUser(req: IncomingMessage): Promise<User | null> {
  const token = readToken(req);
  if (!token) return null;
  const row = await one(
    `SELECT u.id, u.org_id, u.name, u.email FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash=$1 AND s.expires_at > now() AND u.active`, [digest(token)]);
  if (!row) return null;
  const roles = (await q("SELECT role FROM user_roles WHERE user_id=$1", [row.id])).map((r) => r.role as Role);
  const granted = await q("SELECT role, permission FROM role_permissions WHERE org_id=$1 AND role = ANY($2)", [row.org_id, roles]);
  const grants: User["grants"] = {};
  for (const role of roles)
    grants[role] = role === "super_admin"
      ? (Object.keys(PERMISSIONS) as Permission[])
      : granted.filter((g) => g.role === role).map((g) => g.permission as Permission);
  return { id: row.id, orgId: row.org_id, name: row.name, email: row.email, roles, grants, permissions: [...new Set(Object.values(grants).flat())] };
}

export const can = (user: User, permission: Permission) => user.permissions.includes(permission);
export function need(user: User, permission: Permission) {
  if (!can(user, permission)) fail(403, `You need the "${PERMISSIONS[permission]}" permission`);
}
