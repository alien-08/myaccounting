import { FormEvent, useCallback, useEffect, useState } from "react";
import { paged, supabase } from "./supabase";
import { button, field } from "./Auth";
import { formatDate, todayIn } from "./period";
import { Receipts, Recurring, TaxPicker } from "./Extras";
import Import from "./Import";

type Account = { id: string; name: string; type: string; kind: string; organization_id: string };
type Txn = Record<"id" | "department" | "txn_date" | "party" | "category_id" | "payment_account_id" | "description" | "reference" | "method" | "notes" | "status", string>
  & Record<"txn_no" | "amount" | "vat" | "ewt", number>;
const link = "underline mr-3";

export default function Money({ kind }: { kind: "income" | "expense" }) {
  const [list, setList] = useState<Txn[]>();
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [org, setOrg] = useState({ id: "", currency: "PHP", timezone: "Asia/Manila" });
  const [editing, setEditing] = useState<Partial<Txn> | null>(null);
  const [filter, setFilter] = useState({ q: "", category: "", from: "", to: "" });
  const [page, setPage] = useState(0);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [receiptFor, setReceiptFor] = useState("");

  const load = useCallback(async () => {
    const [o, a, t] = await Promise.all([
      supabase!.from("organizations").select("id,currency,timezone").limit(1).single(),
      supabase!.from("chart_of_accounts").select("*").eq("is_active", true).order("code"),
      paged(() => supabase!.from("transactions").select("*").eq("kind", kind).order("txn_date", { ascending: false }).order("txn_no", { ascending: false })),
    ]);
    const error = o.error || a.error || t.error;
    if (error) return setMessage(error.message);
    setOrg(o.data!); setAccounts(a.data!); setList(t.data!);
  }, [kind]);
  useEffect(() => { load(); }, [load]);

  const title = kind === "income" ? "Income" : "Expenses";
  const categories = accounts.filter((a) => a.type === kind);
  const name = (id: string) => accounts.find((a) => a.id === id)?.name ?? "";
  const money = (n: number) => new Intl.NumberFormat("en-PH", { style: "currency", currency: org.currency }).format(n);
  const shown = (list ?? []).filter((t) =>
    `${t.party} ${t.description} ${t.reference}`.toLowerCase().includes(filter.q.toLowerCase()) &&
    (!filter.category || t.category_id === filter.category) &&
    (!filter.from || t.txn_date >= filter.from) && (!filter.to || t.txn_date <= filter.to));
  const total = shown.filter((t) => t.status === "approved").reduce((s, t) => s + Math.round(t.amount * 100), 0) / 100;
  const pages = Math.max(1, Math.ceil(shown.length / 20));
  const current = Math.min(page, pages - 1);

  async function run(action: PromiseLike<{ error: { message: string } | null }>, done: string) {
    setBusy(true);
    const { error } = await action;
    setMessage(error?.message ?? done);
    if (!error) { setEditing(null); await load(); }
    setBusy(false);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }
  // removes receipt files first so none are left behind in storage
  async function removeDraft(id: string) {
    const files = await supabase!.from("attachments").delete().eq("transaction_id", id).select("path");
    if (files.error) return files;
    if (files.data.length) {
      const removed = await supabase!.storage.from("receipts").remove(files.data.map((f) => f.path));
      if (removed.error) return removed;
    }
    return supabase!.from("transactions").delete().eq("id", id).select().single();
  }
  function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const values = Object.fromEntries(new FormData(e.currentTarget));
    const table = supabase!.from("transactions");
    run(editing!.id ? table.update(values).eq("id", editing!.id).select().single()
      : table.insert({ ...values, kind, organization_id: org.id }), "Saved as draft. Approve it to include it in your totals.");
  }
  function csv() {
    const safe = (v: unknown) => `"${String(v).replace(/^[=+\-@\t\r]/, "'$&").replace(/"/g, '""')}"`;
    const rows = [["No", "Date", "Party", "Category", "Account", "Description", "Reference", "Method", "Amount", "VAT", "EWT", "Status", "Notes"],
      ...shown.map((t) => [t.txn_no, t.txn_date, t.party, name(t.category_id), name(t.payment_account_id), t.description, t.reference, t.method, t.amount, t.vat, t.ewt, t.status, t.notes])];
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob(["\ufeff" + rows.map((r) => r.map(safe).join(",")).join("\r\n")], { type: "text/csv" }));
    a.download = `${kind}.csv`; a.click(); URL.revokeObjectURL(a.href);
  }

  const input = (label: string, key: keyof Txn, props: object = {}) => (
    <label>{label}<input name={key} defaultValue={editing?.[key] ?? ""} className={field} {...props} /></label>
  );
  const select = (label: string, key: keyof Txn, options: [string, string][]) => (
    <label>{label}<select name={key} required defaultValue={editing?.[key]} className={field}>
      {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
    </select></label>
  );
  const num = { type: "number", step: "0.01", min: "0", required: true };

  if (!list) return <p>{message || "Loading…"}</p>;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-semibold">{title}</h1>
        <div className="no-print flex gap-3">
          <button className={button} onClick={() => setEditing({ txn_date: todayIn(org.timezone), vat: 0, ewt: 0 })}>Add {kind}</button>
          <button className="underline" onClick={csv}>Export CSV</button>
          <button className="underline" onClick={() => print()}>Print or save PDF</button>
        </div>
      </div>
      {message && <p role="status">{message}</p>}
      {editing && (
        <form key={editing.id ?? "new"} onSubmit={save} className="panel no-print grid gap-3 md:grid-cols-3">
          {input("Date", "txn_date", { type: "date", required: true })}
          {input(kind === "income" ? "Customer or source" : "Supplier or payee", "party", { required: true })}
          {select("Category", "category_id", categories.map((a) => [a.id, a.name]))}
          {select(kind === "income" ? "Received into" : "Paid from", "payment_account_id", accounts.filter((a) => a.kind === "cash" || a.kind === "bank").map((a) => [a.id, a.name]))}
          {select("Payment method", "method", ["Cash", "Bank transfer", "Check", "E-wallet", "Card"].map((m) => [m, m]))}
          {input("Reference number", "reference")}
          {input("Description", "description", { required: true })}
          {input("Total amount, including VAT", "amount", num)}
          {input("VAT in the total (0 if none)", "vat", num)}
          {input("Tax withheld, EWT (0 if none)", "ewt", num)}
          <TaxPicker />
          {kind === "expense" && input("Department (optional)", "department")}
          {input("Notes", "notes")}
          <div className="flex items-end gap-3">
            <button disabled={busy} className={button}>Save draft</button>
            <button type="button" className="underline" onClick={() => setEditing(null)}>Cancel</button>
          </div>
        </form>
      )}
      <Import kind={kind} orgId={org.id} accounts={accounts} onDone={load} />
      {kind === "expense" && <Recurring key={message} orgId={org.id} onChange={load} />}
      {list.filter((t) => t.id === receiptFor).map((t) => <Receipts key={t.id + t.status} txn={t} />)}
      <div className="no-print grid gap-2 md:grid-cols-4">
        <label>Search<input className={field} value={filter.q} onChange={(e) => setFilter({ ...filter, q: e.target.value })} /></label>
        <label>Category<select className={field} value={filter.category} onChange={(e) => setFilter({ ...filter, category: e.target.value })}>
          <option value="">All</option>{categories.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
        </select></label>
        {(["from", "to"] as const).map((k) => (
          <label key={k}>{k === "from" ? "From" : "To"}<input type="date" className={field} value={filter[k]} onChange={(e) => setFilter({ ...filter, [k]: e.target.value })} /></label>
        ))}
      </div>
      <p className="font-medium">Approved total for these filters: {money(total)}</p>
      <div className="panel">
        <h2 className="font-semibold">Approved totals by category</h2>
        {categories.map((c) => ({ c, sum: shown.filter((t) => t.status === "approved" && t.category_id === c.id).reduce((s, t) => s + Math.round(t.amount * 100), 0) / 100 }))
          .filter((x) => x.sum).map((x) => <p key={x.c.id} className="flex justify-between text-sm"><span>{x.c.name}</span><span>{money(x.sum)}</span></p>)}
      </div>
      <div className="panel overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead><tr>{["Date", "Party", "Category", "Description", "Amount", "Status"].map((h) => <th key={h} className="p-2">{h}</th>)}<th className="no-print" /></tr></thead>
          <tbody>
            {shown.map((t, i) => (
              <tr key={t.id} className={`border-t border-slate-200 dark:border-slate-800 ${i >= current * 20 && i < current * 20 + 20 ? "" : "hidden print:table-row"}`}>
                <td className="p-2">{formatDate(t.txn_date)}</td><td className="p-2">{t.party}</td><td className="p-2">{name(t.category_id)}</td>
                <td className="p-2">{t.description}</td><td className="p-2 whitespace-nowrap">{money(t.amount)}</td><td className="p-2">{t.status}</td>
                <td className="no-print p-2 whitespace-nowrap">
                  <button className={link} onClick={() => { setReceiptFor(t.id); window.scrollTo({ top: 0, behavior: "smooth" }); }}>Receipts</button>
                  {kind === "expense" && t.status !== "void" && <button className={link} onClick={() => {
                    const frequency = prompt("Repeat every: 1 week, 1 month, 3 months or 1 year", "1 month");
                    if (frequency) run(supabase!.from("recurring_expenses").insert({ organization_id: org.id, source_id: t.id, frequency }), "Recurring expense set.");
                  }}>Repeat</button>}
                  {t.status === "draft" && <>
                    <button className={link} disabled={busy} onClick={() => { setEditing(t); window.scrollTo({ top: 0, behavior: "smooth" }); }}>Edit</button>
                    <button className={link} disabled={busy} onClick={() => confirm("Approve and post this record? It can no longer be edited.") && run(supabase!.rpc("post_txn", { txn: t.id, action: "approve" }), "Approved and posted.")}>Approve</button>
                    <button className={link} disabled={busy} onClick={() => confirm("Delete this draft?") && run(removeDraft(t.id), "Draft deleted.")}>Delete</button>
                  </>}
                  {t.status === "approved" && <button className={link} disabled={busy} onClick={() => confirm("Void this record? A reversing entry dated today will be posted.") && run(supabase!.rpc("post_txn", { txn: t.id, action: "void" }), "Voided.")}>Void</button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {shown.length === 0 && <p className="p-2">No records found.</p>}
      </div>
      {pages > 1 && <p className="no-print">
        <button className={link} disabled={current === 0} onClick={() => setPage(current - 1)}>Previous</button>
        Page {current + 1} of {pages}
        <button className="ml-3 underline" disabled={current === pages - 1} onClick={() => setPage(current + 1)}>Next</button>
      </p>}
    </div>
  );
}
