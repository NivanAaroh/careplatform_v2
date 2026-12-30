import { one, q, tx } from "../db.ts";
import { route, str, int, date, oneOf, fail } from "../http.ts";
import { need, can } from "../auth.ts";
import { ownPatientId } from "../access.ts";
import { notify, audit } from "../notify.ts";

const INVOICE_SELECT = `SELECT i.id, i.patient_id, u.name AS patient, i.description, i.amount_cents, i.due_date, i.void, i.created_at,
  coalesce((SELECT sum(amount_cents) FROM payments y WHERE y.invoice_id=i.id), 0)::bigint AS paid_cents
  FROM invoices i JOIN patients p ON p.id=i.patient_id JOIN users u ON u.id=p.user_id`;

// Billing staff see the organization; everyone else sees only their own invoices.
route("GET", "/api/invoices", async ({ user }) => {
  const staff = can(user, "billing.manage");
  const own = await ownPatientId(user);
  if (!staff && !own) fail(403, "Not allowed");
  const invoices = await q(`${INVOICE_SELECT} WHERE p.org_id=$1 AND ($2 OR p.id=$3) ORDER BY i.id DESC`, [user.orgId, staff, own]);
  const payments = await q("SELECT id, invoice_id, amount_cents, method, reference, paid_at FROM payments WHERE invoice_id = ANY($1) ORDER BY id DESC",
    [invoices.map((i) => i.id)]);
  return { invoices, payments };
});

route("POST", "/api/invoices", async ({ user, body }) => {
  need(user, "billing.manage");
  const patient = await one("SELECT id, user_id FROM patients WHERE id=$1 AND org_id=$2", [int(body, "patient_id"), user.orgId]);
  if (!patient) fail(400, "Choose a patient");
  await q("INSERT INTO invoices (patient_id,description,amount_cents,due_date) VALUES ($1,$2,$3,$4)",
    [patient!.id, str(body, "description", { max: 300 }), int(body, "amount_cents", 1, 1_000_000_000), date(body, "due_date")]);
  await notify(patient!.user_id, "You have a new invoice", "/billing");
  await audit(user.id, "invoice.create", patient!.id);
});

// Payments are manual records of money received. No gateway is connected and nothing is charged.
route("POST", "/api/invoices/:id/payments", async ({ user, params, body }) => {
  need(user, "billing.manage");
  const amount = int(body, "amount_cents", 1, 1_000_000_000);
  const method = oneOf(body, "method", ["cash", "card", "bank_transfer", "other"] as const);
  const reference = str(body, "reference", { optional: true });
  const patientUser = await tx(async (query) => {
    const [invoice] = await query(
      "SELECT i.*, p.user_id FROM invoices i JOIN patients p ON p.id=i.patient_id WHERE i.id=$1 AND p.org_id=$2 FOR UPDATE OF i", [params.id, user.orgId]);
    if (!invoice) fail(404, "Invoice not found");
    if (invoice.void) fail(409, "This invoice is void");
    const [{ paid }] = await query("SELECT coalesce(sum(amount_cents),0)::bigint AS paid FROM payments WHERE invoice_id=$1", [invoice.id]);
    if (amount > invoice.amount_cents - paid) fail(400, "Payment is more than the outstanding amount");
    await query("INSERT INTO payments (invoice_id,amount_cents,method,reference,recorded_by) VALUES ($1,$2,$3,$4,$5)",
      [invoice.id, amount, method, reference, user.id]);
    return invoice.user_id as number;
  });
  await notify(patientUser, "A payment was recorded on your invoice", "/billing");
  await audit(user.id, "payment.record", Number(params.id));
});

route("POST", "/api/invoices/:id/void", async ({ user, params }) => {
  need(user, "billing.manage");
  const rows = await q(
    `UPDATE invoices i SET void=true FROM patients p WHERE p.id=i.patient_id AND i.id=$1 AND p.org_id=$2 AND NOT i.void
     AND NOT EXISTS (SELECT 1 FROM payments y WHERE y.invoice_id=i.id) RETURNING i.id`, [params.id, user.orgId]);
  if (!rows.length) fail(409, "Only invoices without payments can be voided");
  await audit(user.id, "invoice.void", Number(params.id));
});

// Aggregates only, computed from stored records. Date range is inclusive (UTC).
route("GET", "/api/analytics", async ({ user, query }) => {
  need(user, "analytics.view");
  const params = Object.fromEntries(query);
  const [from, to] = [date(params, "from"), date(params, "to")];
  if (from > to) fail(400, "Start date must be before end date");
  const org = [user.orgId];
  const range = [user.orgId, from, to];
  const inRange = (column: string) => `${column} >= $2::date AND ${column} < $3::date + 1`;
  const appts = `FROM appointments a JOIN patients p ON p.id=a.patient_id WHERE p.org_id=$1 AND ${inRange("a.starts_at")}`;
  const [totals, byStatus, byDay, followUps, modules, agents, billing] = await Promise.all([
    one(`SELECT (SELECT count(*) FROM patients WHERE org_id=$1) AS patients,
          (SELECT count(*) FROM users u JOIN user_roles r ON r.user_id=u.id AND r.role='doctor' WHERE u.org_id=$1 AND u.active) AS doctors,
          (SELECT count(*) FROM care_plans c JOIN patients p ON p.id=c.patient_id WHERE p.org_id=$1 AND c.status='active') AS active_plans`, org),
    q(`SELECT a.status AS label, count(*) AS value ${appts} GROUP BY 1 ORDER BY 1`, range),
    q(`SELECT to_char(a.starts_at AT TIME ZONE 'UTC','YYYY-MM-DD') AS label, count(*) AS value ${appts} GROUP BY 1 ORDER BY 1`, range),
    q(`SELECT a.status AS label, count(*) AS value ${appts} AND a.type='follow_up' GROUP BY 1 ORDER BY 1`, range),
    q(`SELECT m.name AS label, count(a.id) AS value FROM modules m LEFT JOIN assignments a ON a.module_id=m.id AND a.status='active'
       WHERE m.org_id=$1 GROUP BY m.id ORDER BY 2 DESC, 1`, org),
    q(`SELECT g.name AS label, count(m.id) AS value FROM agents g JOIN messages m ON m.agent_id=g.id AND m.role='user' AND m.patient_id IS NOT NULL
       WHERE g.org_id=$1 AND ${inRange("m.created_at")} GROUP BY g.id ORDER BY 2 DESC`, range),
    one(`WITH inv AS (SELECT i.* FROM invoices i JOIN patients p ON p.id=i.patient_id WHERE p.org_id=$1 AND NOT i.void)
         SELECT (SELECT coalesce(sum(amount_cents),0) FROM inv WHERE ${inRange("created_at")})::bigint AS invoiced,
           (SELECT coalesce(sum(y.amount_cents),0) FROM payments y JOIN inv ON inv.id=y.invoice_id WHERE ${inRange("y.paid_at")})::bigint AS collected,
           ((SELECT coalesce(sum(amount_cents),0) FROM inv) -
            (SELECT coalesce(sum(y.amount_cents),0) FROM payments y JOIN inv ON inv.id=y.invoice_id))::bigint AS outstanding`, range),
  ]);
  return { totals, byStatus, byDay, followUps, modules, agents, billing };
});
