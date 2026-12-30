import type { IncomingMessage, ServerResponse } from "node:http";
import type { User } from "./auth.ts";

export class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}
export const fail = (status: number, message: string): never => { throw new HttpError(status, message); };

export interface Ctx {
  user: User;
  params: Record<string, string>;
  query: URLSearchParams;
  body: Record<string, unknown>;
  req: IncomingMessage;
  res: ServerResponse;
}
type Handler = (ctx: Ctx) => Promise<unknown>;
interface Route { method: string; pattern: RegExp; handler: Handler; public: boolean }

export const routes: Route[] = [];
export function route(method: string, path: string, handler: Handler, isPublic = false) {
  const pattern = new RegExp("^" + path.replace(/:(\w+)/g, "(?<$1>\\d+)") + "$");
  routes.push({ method, pattern, handler, public: isPublic });
}

// Input validation: each helper returns a typed value or rejects the request.
type Body = Record<string, unknown>;
export function str(body: Body, key: string, { max = 200, optional = false } = {}): string {
  const value = body[key] ?? "";
  if (typeof value !== "string") fail(400, `${key} must be text`);
  const text = (value as string).trim();
  if (!text && !optional) fail(400, `${key} is required`);
  if (text.length > max) fail(400, `${key} is too long (max ${max} characters)`);
  return text;
}
export function int(body: Body, key: string, min = 1, max = 2_000_000_000): number {
  const value = Number(body[key]);
  if (!Number.isInteger(value) || value < min || value > max) fail(400, `${key} must be a whole number from ${min} to ${max}`);
  return value;
}
export function oneOf<T extends string>(body: Body, key: string, allowed: readonly T[]): T {
  if (!allowed.includes(body[key] as T)) fail(400, `${key} must be one of: ${allowed.join(", ")}`);
  return body[key] as T;
}
export function email(body: Body, key = "email"): string {
  const value = str(body, key).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) fail(400, "Enter a valid email address");
  return value;
}
export function password(body: Body, key = "password"): string {
  const value = body[key];
  if (typeof value !== "string" || value.length < 10 || value.length > 200) fail(400, "Password must be at least 10 characters");
  return value as string;
}
export function date(body: Body, key: string): string {
  const value = str(body, key);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value)
    fail(400, `${key} must be a date`);
  return value;
}
