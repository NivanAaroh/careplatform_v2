import { api, useData, useSession, useMoney, day, dateTime } from "../api.ts";
import { Page, Load, Table, Action, Do, Tag } from "../ui.tsx";
import { options } from "./Patients.tsx";

const status = (i: any) =>
  i.void ? "void" : i.paid_cents >= i.amount_cents ? "paid" : i.due_date < new Date().toISOString().slice(0, 10) ? "overdue" : i.paid_cents ? "partial" : "open";
const cents = (v: string) => Math.round(Number(v) * 100);

export function Billing({ mine }: { mine?: boolean }) {
  const { me } = useSession();
  const money = useMoney();
  const manage = !mine && me.permissions.includes("billing.manage");
  const billing = useData("/invoices");
  const patients = useData<any[]>(manage && me.permissions.includes("patients.view") ? "/patients" : null);
  return (
    <Page title="Billing" sub={mine ? "Contact the clinic to pay. Online payment is not available." : "Record payments you have received. Nothing is charged automatically."}
      action={manage && (
        <Action label="Create invoice" done="Invoice created" after={billing.reload}
          run={(v) => api("/invoices", "POST", { ...v, amount_cents: cents(v.amount) })}
          fields={[{ name: "patient_id", label: "Patient", type: "select", options: options(patients.data) },
            { name: "description", label: "Description" }, { name: "amount", label: `Amount (${me.org.currency})`, type: "number", step: "0.01" },
            { name: "due_date", label: "Due date", type: "date" }]} />)}>
      <Load of={billing}>{(data: any) => {
        const invoices = mine ? data.invoices.filter((i: any) => i.patient_id === me.patientId) : data.invoices;
        const ids = new Set(invoices.map((i: any) => i.id));
        const due = invoices.filter((i: any) => !i.void).reduce((n: number, i: any) => n + i.amount_cents - i.paid_cents, 0);
        return (
          <>
            <div className="stats"><div className="stat"><b>{money(due)}</b><span>Outstanding</span></div></div>
            <div className="panel">
              <h2>Invoices</h2>
              <Table rows={invoices} empty="No invoices yet." search={(i: any) => `${i.patient} ${i.description} ${i.id}`}
                filter={{ label: "Status", options: ["open", "partial", "overdue", "paid", "void"], value: (i: any) => [status(i)] }}
                columns={[
                  { head: "No.", cell: (i: any) => i.id }, ...(mine ? [] : [{ head: "Patient", cell: (i: any) => i.patient }]),
                  { head: "Description", cell: (i) => i.description }, { head: "Amount", cell: (i) => money(i.amount_cents) },
                  { head: "Paid", cell: (i) => money(i.paid_cents) }, { head: "Due", cell: (i) => day(i.due_date) },
                  { head: "Status", cell: (i) => <Tag value={status(i)} /> },
                  { head: "", cell: (i) => manage && !i.void && i.paid_cents < i.amount_cents && (
                    <div className="actions">
                      <Action label="Record payment" quiet small done="Payment recorded" after={billing.reload}
                        run={(v) => api(`/invoices/${i.id}/payments`, "POST", { ...v, amount_cents: cents(v.amount) })}
                        fields={[{ name: "amount", label: "Amount received", type: "number", step: "0.01", value: (i.amount_cents - i.paid_cents) / 100 },
                          { name: "method", label: "Method", type: "select", options: ["cash", "card", "bank_transfer", "other"].map((m) => ({ value: m, label: m.replace("_", " ") })) },
                          { name: "reference", label: "Reference", optional: true }]} />
                      {!i.paid_cents && <Do label="Void" confirm="Void this invoice?" after={billing.reload} run={() => api(`/invoices/${i.id}/void`, "POST")} />}
                    </div>) },
                ]} />
            </div>
            <div className="panel">
              <h2>Payment history</h2>
              <Table rows={data.payments.filter((p: any) => ids.has(p.invoice_id))} empty="No payments recorded." columns={[
                { head: "Date", cell: (p: any) => dateTime(p.paid_at) }, { head: "Invoice", cell: (p) => p.invoice_id },
                { head: "Amount", cell: (p) => money(p.amount_cents) }, { head: "Method", cell: (p) => p.method.replace("_", " ") },
                { head: "Reference", cell: (p) => p.reference }]} />
            </div>
          </>
        );
      }}</Load>
    </Page>
  );
}
