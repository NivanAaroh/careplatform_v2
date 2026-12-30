import { useEffect, useRef, useState, type ReactNode, type FormEvent } from "react";
import { useSession } from "./api.ts";

export function Page({ title, sub, action, children }: { title: string; sub?: ReactNode; action?: ReactNode; children: ReactNode }) {
  return (<><div className="head"><div><h1>{title}</h1>{sub && <p>{sub}</p>}</div>{action}</div>{children}</>);
}

/** Renders loading, error and ready states for a useData result. */
export function Load<T>({ of, children }: { of: { data?: T; error?: string; reload: () => void }; children: (data: T) => ReactNode }) {
  if (of.error) return <div className="error" role="alert">{of.error} <button className="quiet small" onClick={of.reload}>Retry</button></div>;
  if (of.data === undefined) return <div className="state">Loading…</div>;
  return <>{children(of.data)}</>;
}

export const Empty = ({ children }: { children: ReactNode }) => <div className="state">{children}</div>;

const TONES: Record<string, string> = {
  active: "good", published: "good", completed: "good", scheduled: "good", paid: "good",
  requested: "warn", testing: "warn", paused: "warn", partial: "warn", open: "warn",
  cancelled: "bad", no_show: "bad", overdue: "bad", inactive: "bad",
};
export const Tag = ({ value }: { value: string }) => <span className={`tag ${TONES[value] ?? ""}`}>{value.replace("_", " ")}</span>;

export interface Column<T> { head: string; cell: (row: T) => ReactNode }
export function Table<T extends { id?: number }>({ rows, columns, search, empty, filter }: {
  rows: T[]; columns: Column<T>[]; empty: string; search?: (row: T) => string;
  filter?: { label: string; options: string[]; value: (row: T) => string[] };
}) {
  const [text, setText] = useState("");
  const [chosen, setChosen] = useState("");
  const shown = rows.filter((r) =>
    (!search || search(r).toLowerCase().includes(text.toLowerCase())) && (!chosen || filter!.value(r).includes(chosen)));
  return (
    <>
      {(search || filter) && (
        <div className="tools">
          {search && <input type="search" placeholder="Search" aria-label="Search" value={text} onChange={(e) => setText(e.target.value)} />}
          {filter && (
            <select aria-label={filter.label} value={chosen} onChange={(e) => setChosen(e.target.value)}>
              <option value="">{filter.label}: all</option>
              {filter.options.map((o) => <option key={o} value={o}>{o.replace("_", " ")}</option>)}
            </select>
          )}
        </div>
      )}
      {shown.length === 0 ? <Empty>{rows.length ? "Nothing matches your search." : empty}</Empty> : (
        <div className="scroll">
          <table>
            <thead><tr>{columns.map((c) => <th key={c.head}>{c.head}</th>)}</tr></thead>
            <tbody>{shown.map((row, i) => <tr key={row.id ?? i}>{columns.map((c) => <td key={c.head}>{c.cell(row)}</td>)}</tr>)}</tbody>
          </table>
        </div>
      )}
    </>
  );
}

export interface Field {
  name: string; label: string;
  type?: "text" | "email" | "password" | "number" | "date" | "datetime-local" | "textarea" | "select" | "checkbox" | "checkboxes";
  options?: { value: string | number; label: string }[];
  value?: unknown; optional?: boolean; hint?: string; step?: string;
}

function FieldInput({ f, value, set }: { f: Field; value: any; set: (v: any) => void }) {
  const common = { required: !f.optional, value: value ?? "", onChange: (e: any) => set(e.target.value) };
  const hint = f.hint && <small>{f.hint}</small>;
  if (f.type === "checkbox")
    return <label className="check"><input type="checkbox" checked={Boolean(value)} onChange={(e) => set(e.target.checked)} />{f.label}</label>;
  if (f.type === "checkboxes")
    return (
      <fieldset><legend>{f.label}</legend>
        {f.options!.map((o) => (
          <label className="check" key={o.value}>
            <input type="checkbox" checked={value.includes(o.value)}
              onChange={(e) => set(e.target.checked ? [...value, o.value] : value.filter((v: unknown) => v !== o.value))} />{o.label}
          </label>
        ))}
        {hint}
      </fieldset>
    );
  return (
    <label>{f.label}
      {f.type === "textarea" ? <textarea {...common} />
        : f.type === "select" ? (
          <select {...common}><option value="">{f.optional ? "None" : "Choose…"}</option>
            {f.options!.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        ) : <input type={f.type ?? "text"} step={f.step} {...common} />}
      {hint}
    </label>
  );
}

const initial = (fields: Field[]) =>
  Object.fromEntries(fields.map((f) => [f.name, f.value ?? (f.type === "checkboxes" ? [] : f.type === "checkbox" ? false : "")]));

export function Form({ fields, submit, onSubmit, onCancel }: {
  fields: Field[]; submit: string; onSubmit: (values: Record<string, any>) => Promise<unknown>; onCancel?: () => void;
}) {
  const [values, setValues] = useState<Record<string, any>>(() => initial(fields));
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function send(e: FormEvent) {
    e.preventDefault();
    setBusy(true); setError("");
    try {
      await onSubmit(values);
      if (!onCancel) setValues(initial(fields));
    } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  }
  return (
    <form onSubmit={send}>
      {error && <div className="error" role="alert">{error}</div>}
      {fields.map((f) => <FieldInput key={f.name} f={f} value={values[f.name] ?? initial([f])[f.name]} set={(v) => setValues((s) => ({ ...s, [f.name]: v }))} />)}
      <div className="actions">
        <button disabled={busy}>{busy ? "Saving…" : submit}</button>
        {onCancel && <button type="button" className="quiet" onClick={onCancel}>Cancel</button>}
      </div>
    </form>
  );
}

/** A button that opens a form in a dialog, saves, then confirms. */
export function Action({ label, title, fields, submit = "Save", done = "Saved", run, after, quiet, small }: {
  label: string; title?: string; fields: Field[]; submit?: string; done?: string; quiet?: boolean; small?: boolean;
  run: (values: Record<string, any>) => Promise<unknown>; after: () => void;
}) {
  const { toast } = useSession();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { if (open) ref.current?.showModal(); }, [open]);
  return (
    <>
      <button type="button" className={`${quiet ? "quiet" : ""} ${small ? "small" : ""}`} onClick={() => setOpen(true)}>{label}</button>
      {open && (
        <dialog ref={ref} onClose={() => setOpen(false)}>
          <h2>{title ?? label}</h2>
          <Form fields={fields} submit={submit} onCancel={() => setOpen(false)}
            onSubmit={async (v) => { await run(v); setOpen(false); toast(done); after(); }} />
        </dialog>
      )}
    </>
  );
}

/** One-click server action with a success or error message. */
export function Do({ label, run, after, done = "Saved", confirm, quiet = true }: {
  label: string; run: () => Promise<unknown>; after: () => void; done?: string; confirm?: string; quiet?: boolean;
}) {
  const { toast } = useSession();
  const [busy, setBusy] = useState(false);
  return (
    <button type="button" className={`small ${quiet ? "quiet" : ""}`} disabled={busy} onClick={async () => {
      if (confirm && !window.confirm(confirm)) return;
      setBusy(true);
      try { await run(); toast(done); after(); } catch (e) { toast((e as Error).message); } finally { setBusy(false); }
    }}>{label}</button>
  );
}

export function Bars({ data, empty, format = String }: { data: { label: string; value: number }[]; empty: string; format?: (v: number) => string }) {
  const max = Math.max(...data.map((d) => d.value), 0);
  if (!max) return <Empty>{empty}</Empty>;
  return <>{data.map((d) => (
    <div className="bar" key={d.label} title={`${d.label}: ${format(d.value)}`}>
      <span>{d.label.replace("_", " ")}</span><span><i style={{ width: `${(d.value / max) * 100}%` }} /></span><span>{format(d.value)}</span>
    </div>
  ))}</>;
}
