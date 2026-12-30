import { q, type Query } from "./db.ts";

/** In-app notifications. External channels (email, SMS) can be added here later. */
export async function notify(userId: number, title: string, link = "", query: Query = q) {
  await query("INSERT INTO notifications (user_id,title,link) VALUES ($1,$2,$3)", [userId, title, link]);
}
export async function audit(userId: number, action: string, entityId: number | null = null) {
  await q("INSERT INTO audit_log (user_id,action,entity_id) VALUES ($1,$2,$3)", [userId, action, entityId]);
}
