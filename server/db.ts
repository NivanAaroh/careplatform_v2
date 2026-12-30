import pg from "pg";
import { readFile } from "node:fs/promises";
import { DEFAULT_GRANTS } from "../shared/permissions.ts";

pg.types.setTypeParser(1082, (v) => v); // keep DATE as YYYY-MM-DD
pg.types.setTypeParser(20, Number); // COUNT/SUM

export const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });

export type Row = Record<string, any>;
export type Query = (sql: string, params?: unknown[]) => Promise<Row[]>;

export const q: Query = async (sql, params) => (await pool.query(sql, params)).rows;
export const one = async (sql: string, params?: unknown[]): Promise<Row | undefined> => (await q(sql, params))[0];

export async function tx<T>(fn: (query: Query) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await fn(async (sql, params) => (await client.query(sql, params)).rows);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function migrate() {
  await pool.query(await readFile(new URL("./schema.sql", import.meta.url), "utf8"));
}

const MODULES = [
  ["Nutrition Care", "Diet goals and nutrition follow-up.", [
    { key: "diet_goal", label: "Diet goal", type: "text" }, { key: "review_weeks", label: "Review every (weeks)", type: "number" }]],
  ["Therapy Care", "Structured therapy sessions.", [
    { key: "therapy_type", label: "Therapy type", type: "text" }, { key: "sessions_per_week", label: "Sessions per week", type: "number" }]],
  ["Follow-up Care", "Scheduled check-ins after consultations.", [
    { key: "interval_days", label: "Follow up every (days)", type: "number" }]],
] as const;

export async function createOrganization(query: Query, name: string): Promise<number> {
  const [org] = await query("INSERT INTO organizations (name) VALUES ($1) RETURNING id", [name]);
  for (const [role, perms] of Object.entries(DEFAULT_GRANTS))
    for (const perm of perms) await query("INSERT INTO role_permissions VALUES ($1,$2,$3)", [org.id, role, perm]);
  for (const [n, d, fields] of MODULES)
    await query("INSERT INTO modules (org_id,name,description,fields) VALUES ($1,$2,$3,$4)", [org.id, n, d, JSON.stringify(fields)]);
  return org.id;
}
