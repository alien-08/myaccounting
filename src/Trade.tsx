import { FormEvent, useCallback, useEffect, useState } from "react";
import { paged, supabase } from "./supabase";
import { button, field } from "./Auth";
import { formatDate, todayIn } from "./period";

type Row = Record<string, any>;
const BUCKETS = ["Current", "1-30 days", "31-60 days", "61-90 days", "Over 90 days"];
const bucket = (due: string, today: string) => {
  const days = (Date.parse(today) - Date.parse(due)) / 86400000;
  return days <= 0 ? 0 : Math.min(4, Math.ceil(days / 30));
};
const blank = () => ({ description: "", qty: "1", price: "" });

export default function Trade({ kind }: { kind: "invoice" | "bill" }) {
  const [d, setData] = useState<{ org: Row; contacts: Row[]; accounts: Row[]; docs: Row[] }>();
  const [items, setItems] = useState([blank()]);
  const [open, setOpen] = useState("");
  const [page, setPage] = useState(0);
  const [ids, setIds] = useState(() => [crypto.randomUUID(), crypto.randomUUID()]);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const who = kind === "invoice" ? "customer" : "supplier";

  const load = useCallback(async () => {
    const r = await Promise.all([
      supabase!.from("organizations").select("*").limit(1),
      paged(() => supabase!.from("contacts").select("*").eq("kind", who).order("name").order("id")),
      supabase!.from("chart_of_accounts").select("*").eq("is_active", true).order("code"),
      paged(() => supabase!.from("documents").select("*, payments(*)").eq("kind", kind).order("doc_date", { ascending: false }).order("id")),
    ]);
    const error = r.find((x) => x.error)?.error;
    if (error) return setMessage(error.message);
    setData({ org: r[0].data![0], contacts: r[1].data!, accounts: r[2].data!, docs: r[3].data! });
  }, [kind, who]);
  useEffect(() => { load(); }, [load]);
  if (!d) return <p>{message || "Loading…"}</p>;

  const today = todayIn(d.org.timezone);
  const money = (n: number) => new Intl.NumberFormat("en-PH", { style: "currency", currency: d.org.currency }).format(n);
  const balance = (x: Row) => Math.round((x.total - x.paid) * 100) / 100;
  const due = d.docs.filter((x) => !x.void && balance(x) > 0);
  const overdue = due.filter((x) => x.due_date < today);
  const contact = (id: string) => d.contacts.find((c) => c.id === id)?.name ?? "";

  const submit = (action: (v: Row) => PromiseLike<{ error: { message: string } | null }>, done: string) => async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    setBusy(true);
    const { error } = await action(Object.fromEntries(new FormData(form)));
    setMessage(error?.message ?? done);
    if (!error) { form.reset(); setItems([blank()]); setIds([crypto.randomUUID(), crypto.randomUUID()]); await load(); }
    setBusy(false);
  };
  async function voidItem(what: string, item: string) {
    if (!confirm(`Void this ${what}? A reversing entry will be posted.`)) return;
    const { error } = await supabase!.rpc("void_trade", { what, item });
    setMessage(error?.message ?? "Voided.");
    load();
  }
  async function editContact(c: Row) {
    const name = prompt("Name", c.name);
    if (name === null) return;
    const email = prompt("Email", c.email);
    if (email === null) return;
    const tin = prompt("TIN", c.tin);
    if (tin === null) return;
    const { error } = await supabase!.from("contacts").update({ name, email, tin }).eq("id", c.id).select().single();
    setMessage(error?.message ?? "Saved.");
    load();
  }
  function printDoc(x: Row) {
    const w = window.open("", "_blank");
    if (!w) return setMessage("Allow pop-ups to print.");
    const c = d!.contacts.find((y) => y.id === x.contact_id)!;
    const add = (text: string, tag = "p") => { const el = w.document.createElement(tag); el.textContent = text; w.document.body.append(el); };
    add(d!.org.name, "h1");
    add(`${d!.org.address}  TIN: ${d!.org.tin}`);
    add(`Billing statement ${x.number}${x.void ? " (VOID)" : ""}`, "h2");
    add(`To: ${c.name}  TIN: ${c.tin}`);
    add(`Date: ${formatDate(x.doc_date)}  Due: ${formatDate(x.due_date)}`);
    x.items.forEach((i: Row) => add(`${i.description}: ${i.qty} × ${money(i.price)} = ${money(Math.round(i.qty * i.price * 100) / 100)}`));
    add(`Total: ${money(x.total)} (VAT included: ${money(x.vat)})`, "h3");
    add(`Paid: ${money(x.paid)}  Balance: ${money(x.void ? 0 : balance(x))}`);
    w.print();
  }
  const input = (label: string, name: string, type = "text", extra: object = {}) => (
    <label>{label}<input name={name} type={type} required className={field} {...extra} /></label>
  );
  const pick = (label: string, name: string, rows: Row[]) => (
    <label>{label}<select name={name} required className={field}>{rows.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></label>
  );
  const money0 = { step: "0.01", min: "0", defaultValue: "0" };
  const form = "panel no-print grid items-end gap-3 md:grid-cols-3";
  const doc = d.docs.find((x) => x.id === open);

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold">{kind === "invoice" ? "Receivables" : "Payables"}</h1>
      {overdue.length > 0 && <p role="alert" className="panel text-red-600">{overdue.length} overdue {kind}(s), totaling {money(overdue.reduce((s, x) => s + balance(x), 0))}</p>}
      {message && <p role="status">{message}</p>}

      <form className={form} onSubmit={submit((v) => supabase!.from("contacts").insert({ ...v, kind: who, organization_id: d.org.id }), "Saved.")}>
        <h2 className="font-semibold md:col-span-3">New {who}</h2>
        {input("Name", "name")}{input("Email", "email", "email", { required: false })}{input("TIN", "tin", "text", { required: false })}
        <button disabled={busy} className={button}>Add {who}</button>
      </form>

      {d.contacts.length > 0 && <details className="panel no-print"><summary>Edit {who}s</summary>
        {d.contacts.map((c) => <p key={c.id} className="py-1">{c.name} <button className="underline" onClick={() => editContact(c)}>Edit</button></p>)}
      </details>}

      <form className={form} onSubmit={submit((v) => supabase!.rpc("create_document", { doc: ids[0], k: kind, num: v.num, contact: v.contact, d: v.d, due: v.due, category: v.category, tax: v.tax,
        lines: items.map((i) => ({ description: i.description, qty: Number(i.qty), price: Number(i.price) })) }), "Posted.")}>
        <h2 className="font-semibold md:col-span-3">New {kind}</h2>
        {input(`${kind === "invoice" ? "Invoice" : "Bill"} number`, "num")}{pick(who, "contact", d.contacts)}
        {pick("Category", "category", d.accounts.filter((a) => a.type === (kind === "invoice" ? "income" : "expense")))}
        {input("Date", "d", "date", { defaultValue: today })}{input("Due date", "due", "date")}{input("VAT included in total", "tax", "number", money0)}
        {items.map((item, i) => (
          <div key={i} className="grid grid-cols-4 gap-2 md:col-span-3">
            {(["description", "qty", "price"] as const).map((k) => <input key={k} required aria-label={k} placeholder={k} type={k === "description" ? "text" : "number"} step="0.01" min="0"
              className={`${field} ${k === "description" ? "col-span-2" : ""}`} value={item[k]} onChange={(e) => setItems(items.map((x, j) => j === i ? { ...x, [k]: e.target.value } : x))} />)}
          </div>
        ))}
        <button type="button" className="underline" onClick={() => setItems([...items, blank()])}>Add line</button>
        <p>Total {money(items.reduce((s, i) => s + Math.round(Number(i.qty) * Number(i.price) * 100) / 100, 0))}</p>
        <button disabled={busy} className={button}>Post {kind}</button>
      </form>

      <div className="panel overflow-x-auto"><table className="w-full text-left text-sm">
        <thead><tr>{["Number", who, "Date", "Due", "Total", "Balance", "Status"].map((h) => <th key={h} className="p-2">{h}</th>)}</tr></thead>
        <tbody>{d.docs.slice(page * 25, page * 25 + 25).map((x) => (
          <tr key={x.id} className="border-t border-slate-200 dark:border-slate-800">
            {[<button className="underline" onClick={() => { setOpen(x.id); setTimeout(() => document.getElementById("doc")?.scrollIntoView({ behavior: "smooth" })); }}>{x.number}</button>, contact(x.contact_id), formatDate(x.doc_date), formatDate(x.due_date), money(x.total), money(x.void ? 0 : balance(x)),
              x.void ? "Void" : balance(x) === 0 ? "Paid" : x.due_date < today ? "Overdue" : x.paid > 0 ? "Partial" : "Open"].map((c, i) => <td key={i} className="p-2">{c}</td>)}
          </tr>
        ))}</tbody>
      </table>{d.docs.length === 0 && <p className="p-2">No {kind}s yet.</p>}</div>
      {d.docs.length > 25 && <p className="no-print flex gap-4">
        <button className="underline" disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</button>
        Page {page + 1} of {Math.ceil(d.docs.length / 25)}
        <button className="underline" disabled={(page + 1) * 25 >= d.docs.length} onClick={() => setPage(page + 1)}>Next</button>
      </p>}

      {doc && (
        <div id="doc" className="panel space-y-2">
          <h2 className="font-semibold">{doc.number}: {contact(doc.contact_id)}</h2>
          {doc.items.map((i: Row, n: number) => <p key={n} className="text-sm">{i.description}: {i.qty} × {money(i.price)}</p>)}
          {doc.payments.map((p: Row) => <p key={p.id} className="text-sm">Payment {formatDate(p.pay_date)}: {money(p.amount)}, withheld {money(p.ewt)} {p.void ? "(void)" : <button className="no-print underline" onClick={() => voidItem("payment", p.id)}>Void</button>}</p>)}
          {!doc.void && balance(doc) > 0 && (
            <form key={doc.id} className="no-print grid items-end gap-3 md:grid-cols-3" onSubmit={submit((v) => supabase!.rpc("pay_document", { payment: ids[1], doc: doc.id, ...v }), "Payment recorded.")}>
              {input("Payment date", "d", "date", { defaultValue: today })}{pick("Account", "account", d.accounts.filter((a) => a.kind === "cash" || a.kind === "bank"))}
              {input("Cash amount", "amt", "number", { ...money0, defaultValue: balance(doc) })}{input("Tax withheld (EWT)", "tax", "number", money0)}
              <button disabled={busy} className={button}>Record payment</button>
            </form>
          )}
          {kind === "invoice" && <button className="no-print mr-4 underline" onClick={() => printDoc(doc)}>Print this invoice</button>}
          {!doc.void && doc.paid === 0 && <button className="no-print underline" onClick={() => voidItem("document", doc.id)}>Void {kind}</button>}
        </div>
      )}

      <div className="panel overflow-x-auto">
        <h2 className="font-semibold">Aging as of {formatDate(today)}</h2>
        <table className="w-full text-left text-sm">
          <thead><tr>{[who, ...BUCKETS].map((h) => <th key={h} className="p-2">{h}</th>)}</tr></thead>
          <tbody>{d.contacts.filter((c) => due.some((x) => x.contact_id === c.id)).map((c) => (
            <tr key={c.id}><td className="p-2">{c.name}</td>{BUCKETS.map((_, i) => <td key={i} className="p-2">{money(due.filter((x) => x.contact_id === c.id && bucket(x.due_date, today) === i).reduce((s, x) => s + balance(x), 0))}</td>)}</tr>
          ))}</tbody>
        </table>
        <button className="no-print underline" onClick={() => print()}>Print or save PDF</button>
      </div>
    </div>
  );
}

export function Outstanding({ money }: { money: (n: number) => string }) {
  const [docs, setDocs] = useState<Row[]>();
  useEffect(() => { paged(() => supabase!.from("documents").select("kind,total,paid").eq("void", false).order("id")).then(({ data, error }) => setDocs(error ? undefined : data)); }, []);
  return (
    <section className="panel">
      <h2 className="font-semibold">Outstanding now</h2>
      {!docs ? <p className="text-sm">Loading…</p> : ["invoice", "bill"].map((k) => {
        const open = docs.filter((x) => x.kind === k && x.total > x.paid);
        return <p key={k} className="flex justify-between py-1 text-sm"><span>{open.length} {k}(s)</span><span>{money(open.reduce((s, x) => s + x.total - x.paid, 0))}</span></p>;
      })}
    </section>
  );
}
