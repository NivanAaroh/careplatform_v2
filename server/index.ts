import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { migrate } from "./db.ts";
import { loadUser, type User } from "./auth.ts";
import { HttpError, routes } from "./http.ts";
import "./routes/accounts.ts";
import "./routes/patients.ts";
import "./routes/care.ts";
import "./routes/agents.ts";
import "./routes/operations.ts";

const DIST = fileURLToPath(new URL("../dist", import.meta.url));
const TYPES: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml" };

async function readBody(req: import("node:http").IncomingMessage) {
  let raw = "";
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 100_000) throw new HttpError(413, "Request is too large");
  }
  if (!raw) return {};
  try {
    const body = JSON.parse(raw);
    if (body && typeof body === "object" && !Array.isArray(body)) return body;
  } catch { /* handled below */ }
  throw new HttpError(400, "Invalid JSON");
}

export const server = createServer(async (req, res) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Content-Security-Policy", "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'");
  try {
    const url = new URL(req.url ?? "/", "http://localhost");
    if (!url.pathname.startsWith("/api/")) {
      const path = normalize(url.pathname).replace(/^\/+/, "");
      const file = extname(path) ? path : "index.html";
      const content = await readFile(join(DIST, file)).catch(() => null);
      res.writeHead(content ? 200 : 404, { "Content-Type": TYPES[extname(file)] ?? "application/octet-stream" });
      return res.end(content ?? "Not found. Run `npm run build` first.");
    }
    res.setHeader("Cache-Control", "no-store");
    const match = routes.map((r) => ({ r, m: r.method === req.method ? r.pattern.exec(url.pathname) : null })).find((x) => x.m);
    if (!match) throw new HttpError(404, "Not found");
    // Requiring a JSON content type blocks cross-site form posts (with SameSite=Strict cookies).
    if (req.method !== "GET" && !req.headers["content-type"]?.startsWith("application/json"))
      throw new HttpError(415, "Content-Type must be application/json");
    const user = await loadUser(req);
    if (!user && !match.r.public) throw new HttpError(401, "Sign in to continue");
    const body = req.method === "GET" ? {} : await readBody(req);
    const result = await match.r.handler({ user: user as User, params: { ...match.m!.groups }, query: url.searchParams, body, req, res });
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify(result ?? { ok: true }));
  } catch (error: any) {
    const known = error instanceof HttpError;
    const conflict = error?.code === "23505";
    if (!known && !conflict) console.error(error);
    res.writeHead(known ? error.status : conflict ? 409 : 500, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: known ? error.message : conflict ? "That already exists (duplicate entry or time slot taken)" : "Something went wrong on the server" }));
  }
});

await migrate();
const port = Number(process.env.PORT || 3000);
server.listen(port, () => console.log(`Care platform on http://localhost:${port}`));
