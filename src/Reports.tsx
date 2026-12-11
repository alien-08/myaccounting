import { FormEvent, useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { supabase } from "./supabase";
import { button, field } from "./Auth";
import { all } from "./Banking";
import { formatDate, range, todayIn } from "./period";
import { Data, REPORTS, Row, budgetUse, build } from "./report";

export function useBooks() {
  const [data, setData] = useState<Data & { org: Row }>();
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    try {
      const [orgs, accounts, entries, docs, budgets, txns] = await Promise.all([
        all("organizations", "*", "id"), all("chart_of_accounts", "*", "code"), all("journal_entries", "*, journal_entry_lines(*)", "id"),
        all("documents", "*, payments(*), contacts(name)", "id"), all("budgets", "*", "id"), all("transactions", "*", "id"),
      ]);
      entries.sort((a, b) => a.entry_date.localeCompare(b.entry_date));
      setData({ org: orgs[0], accounts, entries: entries.filter((e) => e.status === "posted"), docs, budgets,
        txns: txns.filter((t) => t.kind === "expense" && t.status === "approved") });
    } catch (e) { setError((e as Error).message); }
  }, []);
  useEffect(() => { load(); }, [load]);
  return { data, error, load };
}
const format = (n: number, currency: string) => new Intl.NumberFormat("en-PH", { style: "currency", currency }).format(n);

export function BudgetStatus() {
  const { data, error } = useBooks();
  const today = data ? todayIn(data.org.timezone) : "";
  const active = data ? budgetUse(data).filter((b) => b.start_date <= today && b.end > today) : [];
  return (
    <section className="panel">
      <h2 className="font-semibold">Budget use today</h2>
      {!data ? <p className="text-sm">{error || "Loading…"}</p> : active.length === 0 ? <p className="text-sm">No active budgets.</p> :
        active.map((b) => <p key={b.id} className={`flex justify-between py-1 text-sm ${b.used > 100 ? "text-red-600" : ""}`}><span>{b.name} ({b.months === 1 ? "month" : "year"}){b.used > 100 && ", over budget"}</span><span>{b.used}%</span></p>)}
    </section>
  );
}

export function Budgets() {
  const { data, error, load } = useBooks();
  const [message, setMessage] = useState("");
  if (!data) return <p>{error || "Loading…"}</p>;
  const rows = budgetUse(data);
  async function add(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const v = Object.fromEntries(new FormData(form)) as Row;
    const result = await supabase!.from("budgets").insert({ organization_id: data!.org.id, account_id: v.account_id || null,
      department: v.account_id ? "" : v.department.trim(), months: Number(v.months), start_date: `${v.start}-01`, amount: v.amount });
    setMessage(result.error?.message ?? "Budget saved.");
    if (!result.error) { form.reset(); load(); }
  }
  async function remove(id: string) {
    if (!confirm("Delete this budget?")) return;
    const { error } = await supabase!.from("budgets").delete().eq("id", id);
    setMessage(error?.message ?? "Deleted.");
    load();
  }
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold">Budgets</h1>
      <form onSubmit={add} className="panel grid items-end gap-3 md:grid-cols-3">
        <label>Expense category<select name="account_id" className={field}><option value="">None, use department</option>{data.accounts.filter((a) => a.type === "expense").map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></label>
        <label>Department<input name="department" className={field} /></label>
        <label>Length<select name="months" className={field}><option value="1">Monthly</option><option value="12">Annual (12 months)</option></select></label>
        <label>Starting month<input name="start" type="month" required className={field} /></label>
        <label>Amount<input name="amount" type="number" step="0.01" min="0.01" required className={field} /></label>
        <button className={button}>Add budget</button>
      </form>
      {message && <p role="status">{message}</p>}
      {rows.length === 0 && <p>No budgets yet.</p>}
      {rows.map((b) => (
        <div key={b.id} className="panel">
          <p className="font-semibold">{b.name}, {b.months === 1 ? "monthly" : "annual"} from {formatDate(b.start_date)}</p>
          <p className="text-sm">Budget {format(b.amount, data.org.currency)}, actual {format(b.actual, data.org.currency)}, remaining {format(b.remaining, data.org.currency)}, {b.used}% used</p>
          <progress className="w-full" max={100} value={Math.min(100, Math.max(0, b.used))} />
          {b.used > 100 && <p role="alert" className="text-red-600">Over budget</p>}
          <button className="text-sm underline" onClick={() => remove(b.id)}>Delete</button>
        </div>
      ))}
    </div>
  );
}

export default function Reports() {
  const { data, error } = useBooks();
  const [name, setName] = useState(REPORTS[0]);
  const [dates, setDates] = useState<[string, string]>(["", ""]);
  if (!data) return <p>{error || "Loading…"}</p>;
  const year = range("This year", todayIn(data.org.timezone));
  const from = dates[0] || year[0], to = dates[1] || year[1];
  const table = build(name, data, from, to);
  const asOf = /Balance|Aging/.test(name);

  function csv() {
    const safe = (v: string | number) => `"${(typeof v === "number" ? String(v) : v.replace(/^[=+\-@\t\r]/, "'$&")).replace(/"/g, '""')}"`;
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob(["\ufeff" + [table.head, ...table.rows].map((r) => r.map(safe).join(",")).join("\r\n")], { type: "text/csv" }));
    a.download = `${name}.csv`; a.click(); URL.revokeObjectURL(a.href);
  }
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold">Reports</h1>
      <div className="no-print grid items-end gap-3 md:grid-cols-3">
        <label>Report<select className={field} value={name} onChange={(e) => setName(e.target.value)}>{REPORTS.map((r) => <option key={r}>{r}</option>)}</select></label>
        <label>From<input type="date" className={field} value={from} onChange={(e) => setDates([e.target.value, to])} /></label>
        <label>To<input type="date" className={field} value={to} onChange={(e) => setDates([from, e.target.value])} /></label>
      </div>
      <div className="no-print flex flex-wrap gap-4 underline">
        <button onClick={csv}>Export CSV (opens in Excel)</button><button onClick={() => print()}>Print or save PDF</button><Link to="/banking">Bank reconciliation report</Link>
      </div>
      <div className="panel overflow-x-auto">
        <h2 className="font-semibold">{data.org.name}: {name}</h2>
        <p className="text-sm">{asOf ? `As of ${formatDate(to)}` : `${formatDate(from)} to ${formatDate(to)}`}</p>
        {from > to ? <p>Choose a start date on or before the end date.</p> : (
          <table className="w-full text-left text-sm">
            <thead><tr>{table.head.map((h) => <th key={h} className="p-2">{h}</th>)}</tr></thead>
            <tbody>{table.rows.map((r, i) => <tr key={i} className="border-t border-slate-200 dark:border-slate-800">
              {r.map((v, j) => <td key={j} className="p-2">{typeof v === "number" && table.head[j] !== "Days overdue" ? format(v, data.org.currency) : v}</td>)}
            </tr>)}</tbody>
          </table>
        )}
      </div>
    </div>
  );
}
