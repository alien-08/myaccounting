import { FormEvent, useCallback, useEffect, useState } from "react";
import { supabase } from "./supabase";
import { button, field } from "./Auth";
import { formatDate, todayIn } from "./period";

type Row = Record<string, any>;
const cents = (n: number | string) => Math.round(Number(n || 0) * 100);

export async function all(table: string, columns: string, order: string): Promise<Row[]> {
  const out: Row[] = [];
  for (let i = 0; ; i += 1000) {
    const { data, error } = await supabase!.from(table).select(columns).order(order).range(i, i + 999);
    if (error) throw error;
    out.push(...(data as unknown as Row[]));
    if (data.length < 1000) return out;
  }
}

export default function Banking() {
  const [d, setData] = useState<{ org: Row; accounts: Row[]; lines: Row[]; cleared: Row[]; recs: Row[] }>();
  const [selected, setSelected] = useState("");
  const [ticked, setTicked] = useState<string[]>([]);
  const [statement, setStatement] = useState({ date: "", balance: "" });
  const [report, setReport] = useState("");
  const [request, setRequest] = useState(() => crypto.randomUUID());
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const [orgs, accounts, lines, cleared, recs] = await Promise.all([
        all("organizations", "*", "id"), all("chart_of_accounts", "*", "code"),
        all("journal_entry_lines", "id,account_id,debit,credit,journal_entries!inner(entry_date,description)", "id"),
        all("cleared_lines", "*", "line_id"), all("bank_reconciliations", "*", "statement_date"),
      ]);
      lines.sort((a, b) => a.journal_entries.entry_date.localeCompare(b.journal_entries.entry_date));
      setData({ org: orgs[0], accounts: accounts.filter((a) => a.kind === "cash" || a.kind === "bank"), lines, cleared, recs });
    } catch (e) { setMessage((e as Error).message); }
  }, []);
  useEffect(() => { load(); }, [load]);
  if (!d) return <p>{message || "Loading…"}</p>;

  async function run(action: PromiseLike<{ error: { message: string } | null }>, done: string) {
    setBusy(true);
    const { error } = await action;
    setMessage(error?.message ?? done);
    if (!error) await load();
    setBusy(false);
    return !error;
  }
  const today = todayIn(d.org.timezone);
  const money = (c: number) => new Intl.NumberFormat("en-PH", { style: "currency", currency: d.org.currency }).format(c / 100);
  const net = (rows: Row[]) => rows.reduce((s, l) => s + cents(l.debit) - cents(l.credit), 0);
  const account = d.accounts.find((a) => a.id === selected);
  const history = d.lines.filter((l) => l.account_id === selected);
  const isCleared = (l: Row) => d.cleared.some((c) => c.line_id === l.id);
  const date = statement.date || today;
  const difference = cents(statement.balance) - net(history.filter((l) => isCleared(l) || (ticked.includes(l.id) && l.journal_entries.entry_date <= date)));
  const recs = d.recs.filter((r) => r.account_id === selected);
  const chosen = recs.find((r) => r.id === report);
  // items not yet cleared by any statement up to the chosen one
  const outstanding = chosen ? history.filter((l) => l.journal_entries.entry_date <= chosen.statement_date &&
    !d.cleared.some((c) => c.line_id === l.id && recs.some((r) => r.id === c.reconciliation_id && r.statement_date <= chosen.statement_date))) : [];

  const submit = (action: (v: Row) => PromiseLike<{ error: { message: string } | null }>, done: string) => async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    if (await run(action(Object.fromEntries(new FormData(form))), done)) { form.reset(); setRequest(crypto.randomUUID()); }
  };
  const input = (label: string, name: string, type = "text", extra: object = {}) => (
    <label>{label}<input name={name} type={type} required className={field} {...extra} /></label>
  );
  const pick = (label: string, name: string) => (
    <label>{label}<select name={name} required className={field}>{d.accounts.filter((a) => a.is_active).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></label>
  );
  const amount = { step: "0.01", min: "0.01" };
  const form = "panel no-print grid items-end gap-3 md:grid-cols-3";

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold">Cash and bank</h1>
      {message && <p role="status">{message}</p>}
      <div className="panel">{d.accounts.map((a) => <p key={a.id} className="flex justify-between"><span>{a.name} ({a.kind})</span><span>{money(net(d.lines.filter((l) => l.account_id === a.id)))}</span></p>)}</div>

      <form className={form} onSubmit={submit((v) => supabase!.from("chart_of_accounts").insert({ ...v, type: "asset", organization_id: d.org.id }), "Account added.")}>
        <h2 className="font-semibold md:col-span-3">New account</h2>
        {input("Code", "code")}{input("Name", "name")}
        <label>Kind<select name="kind" className={field}><option value="bank">Bank</option><option value="cash">Cash</option></select></label>
        <button disabled={busy} className={button}>Add account</button>
      </form>
      <form className={form} onSubmit={submit((v) => supabase!.rpc("make_transfer", { request, src: v.src, dst: v.dst, d: v.d, amt: v.amt, ref: v.ref }), "Transfer posted.")}>
        <h2 className="font-semibold md:col-span-3">Transfer</h2>
        {pick("From", "src")}{pick("To", "dst")}{input("Amount", "amt", "number", amount)}
        {input("Date", "d", "date", { defaultValue: today })}{input("Reference", "ref", "text", { required: false })}
        <button disabled={busy} className={button}>Transfer</button>
      </form>
      <form className={form} onSubmit={submit((v) => supabase!.rpc("set_opening", v), "Opening balance posted.")}>
        <h2 className="font-semibold md:col-span-3">Opening balance</h2>
        {pick("Account", "acct")}{input("As of", "d", "date")}{input("Amount", "amt", "number", amount)}
        <button disabled={busy} className={button}>Set balance</button>
      </form>

      <label className="no-print block max-w-sm">History and reconciliation for
        <select className={field} value={selected} onChange={(e) => { setSelected(e.target.value); setTicked([]); setReport(""); setStatement({ date: "", balance: "" }); }}>
          <option value="">Choose account</option>{d.accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
        </select>
      </label>
      {account && <>
        {account.kind === "bank" && (
          <div className="panel no-print grid items-end gap-3 md:grid-cols-3">
            <label>Statement date<input type="date" className={field} value={date} onChange={(e) => setStatement({ ...statement, date: e.target.value })} /></label>
            <label>Statement ending balance<input type="number" step="0.01" className={field} value={statement.balance} onChange={(e) => setStatement({ ...statement, balance: e.target.value })} /></label>
            <p>Difference: {money(difference)}. Tick the items on your statement below.</p>
            <button className={button} disabled={busy || statement.balance === "" || difference !== 0}
              onClick={async () => { if (await run(supabase!.rpc("reconcile", { acct: selected, d: date, balance: Number(statement.balance), ids: ticked }), "Reconciliation saved.")) setTicked([]); }}>Save reconciliation</button>
          </div>
        )}
        <div className="panel overflow-x-auto"><table className="w-full text-left text-sm">
          <thead><tr>{["Cleared", "Date", "Description", "In", "Out", "Balance"].map((h) => <th key={h} className="p-2">{h}</th>)}</tr></thead>
          <tbody>{history.map((l, i) => (
            <tr key={l.id} className="border-t border-slate-200 dark:border-slate-800">
              <td className="p-2">{isCleared(l) ? "Yes" : account.kind === "bank" && <input type="checkbox" aria-label="On statement" checked={ticked.includes(l.id)} disabled={l.journal_entries.entry_date > date}
                onChange={(e) => setTicked(e.target.checked ? [...ticked, l.id] : ticked.filter((x) => x !== l.id))} />}</td>
              <td className="p-2">{formatDate(l.journal_entries.entry_date)}</td><td className="p-2">{l.journal_entries.description}</td>
              <td className="p-2">{money(cents(l.debit))}</td><td className="p-2">{money(cents(l.credit))}</td><td className="p-2">{money(net(history.slice(0, i + 1)))}</td>
            </tr>
          ))}</tbody>
        </table></div>
        {recs.length > 0 && (
          <div className="panel space-y-2">
            <h2 className="font-semibold">Reconciliation report: {account.name}</h2>
            <select aria-label="Statement" className={`${field} no-print`} value={report} onChange={(e) => setReport(e.target.value)}>
              <option value="">Choose statement</option>{recs.map((r) => <option key={r.id} value={r.id}>{formatDate(r.statement_date)}</option>)}
            </select>
            {chosen && <>
              <p>Statement balance on {formatDate(chosen.statement_date)}: {money(cents(chosen.statement_balance))}</p>
              {outstanding.map((l) => <p key={l.id} className="text-sm">Outstanding: {formatDate(l.journal_entries.entry_date)}, {l.journal_entries.description}, {money(net([l]))}</p>)}
              <p className="font-semibold">Book balance: {money(cents(chosen.statement_balance) + net(outstanding))}</p>
              <div className="no-print flex gap-4 underline">
                <button onClick={() => print()}>Print or save PDF</button>
                {chosen.id === recs[recs.length - 1].id && <button disabled={busy} onClick={() => confirm("Undo this reconciliation?") && run(supabase!.rpc("undo_reconciliation", { rec: chosen.id }), "Reconciliation undone.")}>Undo</button>}
              </div>
            </>}
          </div>
        )}
      </>}
    </div>
  );
}
