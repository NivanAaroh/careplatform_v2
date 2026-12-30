// End-to-end API test of the core workflow. Uses a throwaway database that is wiped on every run.
// The AI provider is a local stub so no key is needed; it verifies the integration, not model quality.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || "postgres://care:care@localhost:5432/care_test";
process.env.PORT = "0";
delete process.env.ANTHROPIC_API_KEY;

const seen: any[] = [];
const stub = createServer(async (req, res) => {
  let raw = "";
  for await (const c of req) raw += c;
  seen.push(JSON.parse(raw));
  res.end(JSON.stringify({ content: [{ type: "text", text: "stub reply" }], usage: { input_tokens: 5, output_tokens: 2 } }));
});

const db = await import("../server/db.ts");
const { hashPassword } = await import("../server/auth.ts");
let base = "";
let server: import("node:http").Server;

before(async () => {
  await db.pool.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public");
  await db.migrate();
  const hash = await hashPassword("owner-password-1");
  await db.tx(async (q) => {
    const org = await db.createOrganization(q, "Test Clinic");
    const [u] = await q("INSERT INTO users (org_id,email,name,password_hash) VALUES ($1,'owner@test.io','Owner',$2) RETURNING id", [org, hash]);
    await q("INSERT INTO user_roles VALUES ($1,'super_admin')", [u.id]);
  });
  await new Promise<void>((r) => stub.listen(0, () => r()));
  process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${(stub.address() as any).port}`;
  server = (await import("../server/index.ts")).server;
  if (!server.listening) await new Promise((r) => server.once("listening", r));
  base = `http://127.0.0.1:${(server.address() as any).port}`;
});
after(async () => { server.close(); stub.close(); await db.pool.end(); });

function client() {
  let cookie = "";
  return async (method: string, path: string, body?: unknown, expected = 200) => {
    const res = await fetch(base + "/api" + path, {
      method, headers: { "content-type": "application/json", cookie }, body: body ? JSON.stringify(body) : undefined,
    });
    cookie = res.headers.get("set-cookie")?.split(";")[0] ?? cookie;
    const data = await res.json();
    assert.equal(res.status, expected, `${method} ${path}: ${JSON.stringify(data)}`);
    return data;
  };
}
const login = async (email: string, password: string) => {
  const c = client();
  await c("POST", "/login", { email, password });
  return c;
};

test("core patient-care workflow and access control", async () => {
  const owner = await login("owner@test.io", "owner-password-1");
  const newUser = (name: string, email: string, roles: string[]) => owner("POST", "/users", { name, email, roles, password: "password-123" });
  await newUser("Admin", "admin@test.io", ["admin"]);
  const admin = await login("admin@test.io", "password-123");

  // 1-3: admin creates a doctor; doctor registers a patient.
  await admin("POST", "/users", { name: "Dr One", email: "doc@test.io", roles: ["doctor"], password: "password-123" });
  await admin("POST", "/users", { name: "Dr Two", email: "doc2@test.io", roles: ["doctor"], password: "password-123" });
  await admin("POST", "/users", { name: "X", email: "x@test.io", roles: ["super_admin"], password: "password-123" }, 403);
  const doctor = await login("doc@test.io", "password-123");
  const other = await login("doc2@test.io", "password-123");
  const person = { dob: "1990-04-02", sex: "female", password: "password-123" };
  const { id } = await doctor("POST", "/patients", { ...person, name: "Pat Synthetic", email: "pat@test.io" });
  const second = await doctor("POST", "/patients", { ...person, name: "Sam Synthetic", email: "sam@test.io" });

  // 4-5: open profile, assign a care module.
  await doctor("GET", `/patients/${id}`);
  const modules = await doctor("GET", "/modules");
  const nutrition = modules.find((m: any) => m.name === "Nutrition Care");
  await doctor("POST", `/patients/${id}/assignments`, { module_id: nutrition.id, settings: { diet_goal: "More fibre", review_weeks: "2" } });
  await doctor("POST", `/patients/${id}/assignments`, { module_id: nutrition.id }, 409);
  await doctor("POST", `/patients/${id}/notes`, { body: "PRIVATE-NOTE" });
  await doctor("POST", `/patients/${id}/plans`, { title: "Plan", goals: "Eat well" });
  await doctor("POST", `/patients/${id}/records`, { title: "Hidden", details: "x" });

  // 6: admin creates, tests and publishes an agent.
  const agent = await admin("POST", "/agents", { name: "Nutrition Assistant", system_prompt: "Help with diet.", model: "anthropic/claude-sonnet-5-6", module_id: nutrition.id, share_care_context: true });
  await doctor("POST", `/patients/${id}/agents`, { agent_id: agent.id }, 409);
  await admin("POST", `/agents/${agent.id}/status`, { status: "published" }, 409);
  await admin("POST", `/agents/${agent.id}/status`, { status: "testing" });
  await admin("POST", `/agents/${agent.id}/test`, { message: "hi" }, 503); // no key: no invented reply
  assert.equal((await admin("GET", `/agents/${agent.id}/test`)).length, 0);
  process.env.ANTHROPIC_API_KEY = "test-key";
  await admin("POST", `/agents/${agent.id}/status`, { status: "published" }, 409); // must test first
  await admin("POST", `/agents/${agent.id}/test`, { message: "hi" });
  await admin("POST", `/agents/${agent.id}/status`, { status: "published" });
  await admin("PUT", `/agents/${agent.id}`, {}, 409);

  // 7-10: assign, patient signs in, sees it and chats.
  await doctor("POST", `/patients/${id}/agents`, { agent_id: agent.id });
  const patient = await login("pat@test.io", "password-123");
  const me = await patient("GET", "/me");
  assert.equal(me.patientId, id);
  const chart = await patient("GET", `/patients/${id}`);
  assert.equal(chart.assignments[0].name, "Nutrition Care");
  assert.equal(chart.agents[0].name, "Nutrition Assistant");
  assert.equal(chart.notes.length, 0);
  assert.equal(chart.records.length, 0);
  assert.ok((await patient("GET", "/notifications")).length >= 3);
  assert.equal((await patient("POST", `/patients/${id}/agents/${agent.id}/messages`, { message: "What should I eat?" })).reply, "stub reply");
  assert.match(seen.at(-1).system, /Do not diagnose/);
  assert.match(seen.at(-1).system, /More fibre/);
  assert.doesNotMatch(JSON.stringify(seen.at(-1)), /PRIVATE-NOTE|Pat Synthetic|pat@test/);
  await patient("POST", `/patients/${id}/check-ins`, { wellbeing: 4, note: "Doing fine" });

  // 11: the doctor reviews activity.
  const review = await doctor("GET", `/patients/${id}`);
  assert.equal(review.activity[0].messages, 1);
  assert.equal(review.checkIns[0].wellbeing, 4);
  assert.equal((await doctor("GET", `/patients/${id}/agents/${agent.id}/messages`)).messages.length, 2);
  await doctor("POST", `/patients/${id}/agents/${agent.id}/messages`, { message: "x" }, 403);

  // Isolation.
  await other("GET", `/patients/${id}`, undefined, 404);
  await patient("GET", `/patients/${second.id}`, undefined, 404);
  await patient("GET", "/users", undefined, 403);
  await patient("POST", `/patients/${id}/notes`, { body: "x" }, 403);
  const adminChart = await admin("GET", `/patients/${id}`);
  assert.equal(adminChart.notes.length, 0, "admins do not read clinical notes by default");
  await admin("GET", `/patients/${id}/agents/${agent.id}/messages`, undefined, 403);
  // Adding a doctor role must not extend record access to unassigned patients.
  await newUser("Both", "both@test.io", ["admin", "doctor"]);
  const both = await login("both@test.io", "password-123");
  assert.equal((await both("GET", `/patients/${id}`)).notes.length, 0);

  // Care team sees only patients they were added to, and no more than their role allows.
  await newUser("Nurse", "nurse@test.io", ["care_team"]);
  const nurse = await login("nurse@test.io", "password-123");
  await nurse("GET", `/patients/${id}`, undefined, 404);
  const nurseId = (await admin("GET", "/staff")).find((s: any) => s.name === "Nurse").id;
  await doctor("POST", `/patients/${id}/team`, { user_id: nurseId });
  await nurse("GET", `/patients/${id}`);
  await nurse("GET", `/patients/${second.id}`, undefined, 404);
  await nurse("POST", `/patients/${id}/plans`, { title: "x", goals: "y" }, 403);
  assert.equal((await nurse("GET", "/patients")).length, 1);

  // Appointments.
  const at = new Date(Date.now() + 86_400_000).toISOString();
  const appt = await patient("POST", "/appointments", { patient_id: id, starts_at: at, reason: "Review" });
  await patient("PUT", `/appointments/${appt.id}`, { status: "completed" }, 403);
  await doctor("PUT", `/appointments/${appt.id}`, { status: "scheduled" });
  await doctor("POST", "/appointments", { patient_id: second.id, doctor_id: review.profile.doctor_id, starts_at: at, type: "consultation" }, 409);

  // Billing: partial payment, no overpayment.
  await admin("POST", "/invoices", { patient_id: id, description: "Consultation", amount_cents: 1000, due_date: "2030-01-01" });
  const [invoice] = (await patient("GET", "/invoices")).invoices;
  await patient("POST", `/invoices/${invoice.id}/payments`, { amount_cents: 1000, method: "cash" }, 403);
  await admin("POST", `/invoices/${invoice.id}/payments`, { amount_cents: 400, method: "cash" });
  await admin("POST", `/invoices/${invoice.id}/payments`, { amount_cents: 700, method: "cash" }, 400);
  await admin("POST", `/invoices/${invoice.id}/void`, {}, 409);

  const day = new Date().toISOString().slice(0, 10);
  const stats = await admin("GET", `/analytics?from=${day}&to=2031-01-01`);
  assert.equal(stats.totals.patients, 2);
  assert.equal(stats.billing.outstanding, 600);
  assert.equal(stats.agents[0].value, 1);

  // Deactivation ends sessions.
  const users = await admin("GET", "/users");
  const doc = users.find((u: any) => u.email === "doc@test.io");
  await admin("PUT", `/users/${doc.id}`, { name: doc.name, email: doc.email, roles: ["doctor"], active: false });
  await doctor("GET", "/me", undefined, 401);
});
