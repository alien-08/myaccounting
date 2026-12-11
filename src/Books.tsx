import { FormEvent, useCallback, useEffect, useState } from "react";
import { supabase } from "./supabase";
import { button, field } from "./Auth";
import { formatDate, todayIn } from "./period";
import AccountImport from "./AccountImport";

type Account = { id: string; code: string; name: string; type: string; kind: string; is_active: boolean };
type Entry = { id: string; entry_date: string; description: string; reference: string; entry_type: string; reverses: string | null;
  journal_entry_lines: { id: string; account_id: string; debit: number; credit: number }[] };
type Line = { account: string; debit: string; credit: string };
const blank = (): Line => ({ account: "", debit: "", credit: "" });
const cents = (n: number | string) => Math.round(Number(n || 0) * 100);

export default function Books({ view }: { view: "accounts" | "journal" }) {
  const [org, setOrg] = useState({ id: "", currency: "PHP", timezone: "Asia/Manila" });
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [entries, setEntries] = useState<Entry[]>();
  const [tab, setTab] = useState("Journal");
  const [lines, setLines] = useState<Line[]>([blank(), blank()]);
  const [entryId, setEntryId] = useState(() => crypto.randomUUID());
  const [selected, setSelected] = useState("");
  const [asOf, setAsOf] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const o = await supabase!.from("organizations").select("id,currency,timezone").limit(1).single();
    const a = await supabase!.from("chart_of_accounts").select("*").order("code");
    if (o.error || a.error) return setMessage((o.error || a.error)!.message);
    const all: Entry[] = [];
    for (let i = 0; ; i += 1000) {
      const e = await supabase!.from("journal_entries").select("*, journal_entry_lines(*)").eq("status", "posted")
        .order("entry_date").order("created_at").order("id").range(i, i + 999);
      if (e.error) return setMessage(e.error.message);
      all.push(...(e.data as Entry[]));
      if (e.data.length < 1000) break;
    }
    setOrg(o.data); setAccounts(a.data); setEntries(all);
  }, []);
  useEffect(() => { load(); }, [load]);

  async function run(action: PromiseLike<{ error: { message: string } | null }>, done: string) {
    setBusy(true);
    const { error } = await action;
    setMessage(error?.message ?? done);
    if (!error) await load();
    setBusy(false);
    return !error;
  }

  if (!entries) return <p>{message || "Loading…"}</p>;
  const today = todayIn(org.timezone), date = asOf || today;
  const money = (c: number) => new Intl.NumberFormat("en-PH", { style: "currency", currency: org.currency }).format(c / 100);
  const label = (id: string) => { const a = accounts.find((x) => x.id === id); return a ? `${a.code} ${a.name}` : ""; };
  // net debit balance in cents, as of the chosen date
  const net = (id: string) => entries.filter((e) => e.entry_date <= date).flatMap((e) => e.journal_entry_lines)
    .filter((l) => l.account_id === id).reduce((s, l) => s + cents(l.debit) - cents(l.credit), 0);

  const table = (head: string[], rows: (string | JSX.Element)[][]) => (
    <div className="panel overflow-x-auto"><table className="w-full text-left text-sm">
      <thead><tr>{head.map((h) => <th key={h} className="p-2">{h}</th>)}</tr></thead>
      <tbody>{rows.map((r, i) => <tr key={i} className="border-t border-slate-200 dark:border-slate-800">{r.map((c, j) => <td key={j} className="p-2">{c}</td>)}</tr>)}</tbody>
    </table>{rows.length === 0 && <p className="p-2">No records yet.</p>}</div>
  );
  const datePicker = <label className="block max-w-xs">As of<input type="date" className={field} value={date} onChange={(e) => setAsOf(e.target.value)} /></label>;

  async function addAccount(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const v = Object.fromEntries(new FormData(form)) as Record<string, string>;
    const [type, kind] = v.type.split(":");
    if (await run(supabase!.from("chart_of_accounts").insert({ organization_id: org.id, code: v.code, name: v.name, type, kind: kind ?? "other" }), "Account added.")) form.reset();
  }
  const update = (id: string, values: object) => run(supabase!.from("chart_of_accounts").update(values).eq("id", id).select().single(), "Account updated.");

  if (view === "accounts") return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold">Chart of accounts</h1>
      <form onSubmit={addAccount} className="panel no-print grid items-end gap-3 md:grid-cols-4">
        <label>Code<input name="code" required className={field} /></label>
        <label>Name<input name="name" required className={field} /></label>
        <label>Type<select name="type" className={field}>
          {["asset", "asset:cash", "asset:bank", "asset:receivable", "liability", "liability:payable", "equity", "income", "expense"].map((t) => <option key={t} value={t}>{t.replace(":", ", ")}</option>)}
        </select></label>
        <button disabled={busy} className={button}>Add account</button>
      </form>
      <AccountImport orgId={org.id} existing={accounts} onDone={load} />
      {message && <p role="status">{message}</p>}
      {datePicker}
      {table(["Code", "Name", "Type", "Balance", "Status", ""], accounts.map((a) => [
        a.code, a.name, a.type,
        money(["asset", "expense"].includes(a.type) ? net(a.id) : -net(a.id)),
        a.is_active ? "Active" : "Inactive",
        <span className="no-print flex gap-3 underline">
          <button disabled={busy} onClick={() => { const name = prompt("New account name", a.name)?.trim(); if (name) update(a.id, { name }); }}>Rename</button>
          <button disabled={busy} onClick={() => { const code = prompt("New account code", a.code)?.trim(); if (code) update(a.id, { code }); }}>Recode</button>
          <button disabled={busy} onClick={() => confirm(`${a.is_active ? "Deactivate" : "Activate"} ${a.name}?`) && update(a.id, { is_active: !a.is_active })}>{a.is_active ? "Deactivate" : "Activate"}</button>
        </span>,
      ]))}
    </div>
  );

  const debits = lines.reduce((s, l) => s + cents(l.debit), 0), credits = lines.reduce((s, l) => s + cents(l.credit), 0);
  const ready = debits > 0 && debits === credits && lines.every((l) => l.account && (cents(l.debit) > 0) !== (cents(l.credit) > 0));
  async function post(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const v = Object.fromEntries(new FormData(form)) as Record<string, string>;
    if (!confirm("Post this entry? Posted entries cannot be edited or deleted.")) return;
    const ok = await run(supabase!.rpc("post_journal", { entry: entryId, org: org.id, d: v.date, memo: v.memo, ref: v.ref, kind: v.kind,
      lines: lines.map((l) => ({ account: l.account, debit: cents(l.debit) / 100, credit: cents(l.credit) / 100 })) }), "Entry posted.");
    if (ok) { form.reset(); setLines([blank(), blank()]); setEntryId(crypto.randomUUID()); }
  }
  const setLine = (i: number, k: keyof Line, v: string) => setLines(lines.map((l, j) => j === i ? { ...l, [k]: v } : l));

  let running = 0;
  const ledger = entries.flatMap((e) => e.journal_entry_lines.filter((l) => l.account_id === selected).map((l) => {
    running += cents(l.debit) - cents(l.credit);
    return [formatDate(e.entry_date), e.description, money(cents(l.debit)), money(cents(l.credit)), `${money(Math.abs(running))} ${running < 0 ? "Cr" : "Dr"}`];
  }));
  const trial = accounts.map((a) => ({ a, n: net(a.id) })).filter((x) => x.n !== 0);
  const sum = (sign: 1 | -1) => trial.reduce((s, x) => s + Math.max(0, sign * x.n), 0);

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold">Journal and ledger</h1>
      <div className="no-print flex flex-wrap gap-4">
        {["Journal", "General ledger", "Trial balance"].map((t) => <button key={t} className={tab === t ? "font-semibold underline" : ""} onClick={() => setTab(t)}>{t}</button>)}
        <button className="underline" onClick={() => print()}>Print or save PDF</button>
      </div>
      {message && <p role="status">{message}</p>}
      {tab === "Journal" && <>
        <form onSubmit={post} className="panel no-print space-y-3">
          <div className="grid gap-3 md:grid-cols-4">
            <label>Date<input name="date" type="date" required defaultValue={today} className={field} /></label>
            <label>Type<select name="kind" className={field}>{["standard", "adjusting", "closing"].map((k) => <option key={k}>{k}</option>)}</select></label>
            <label>Description<input name="memo" required className={field} /></label>
            <label>Reference<input name="ref" className={field} /></label>
          </div>
          {lines.map((l, i) => (
            <div key={i} className="grid grid-cols-4 gap-2">
              <select aria-label="Account" className={`${field} col-span-2`} value={l.account} onChange={(e) => setLine(i, "account", e.target.value)}>
                <option value="">Choose account</option>{accounts.filter((a) => a.is_active).map((a) => <option key={a.id} value={a.id}>{a.code} {a.name}</option>)}
              </select>
              {(["debit", "credit"] as const).map((k) => <input key={k} type="number" min="0" step="0.01" placeholder={k} aria-label={k} className={field} value={l[k]} onChange={(e) => setLine(i, k, e.target.value)} />)}
            </div>
          ))}
          <p>Debits {money(debits)}, credits {money(credits)}</p>
          <div className="flex gap-4">
            <button type="button" className="underline" onClick={() => setLines([...lines, blank()])}>Add line</button>
            <button disabled={busy || !ready} className={button}>Post entry</button>
          </div>
        </form>
        {table(["Date", "Description", "Account", "Debit", "Credit", ""], [...entries].reverse().flatMap((e) => e.journal_entry_lines.map((l, i) => [
          i ? "" : formatDate(e.entry_date), i ? "" : `${e.description} (${e.entry_type})`, label(l.account_id), money(cents(l.debit)), money(cents(l.credit)),
          !i && !e.reverses && e.entry_type !== "reversing" && !entries.some((x) => x.reverses === e.id)
            ? <button className="no-print underline" disabled={busy} onClick={() => confirm("Post a reversal dated today?") && run(supabase!.rpc("reverse_journal", { entry: e.id, d: today }), "Reversal posted.")}>Reverse</button> : "",
        ])))}
      </>}
      {tab === "General ledger" && <>
        <label className="block max-w-sm">Account<select className={field} value={selected} onChange={(e) => setSelected(e.target.value)}>
          <option value="">Choose account</option>{accounts.map((a) => <option key={a.id} value={a.id}>{a.code} {a.name}</option>)}
        </select></label>
        {table(["Date", "Description", "Debit", "Credit", "Balance"], ledger)}
      </>}
      {tab === "Trial balance" && <>
        {datePicker}
        {table(["Account", "Debit", "Credit"], [
          ...trial.map((x) => [label(x.a.id), x.n > 0 ? money(x.n) : "", x.n < 0 ? money(-x.n) : ""]),
          [<b>Total</b>, <b>{money(sum(1))}</b>, <b>{money(sum(-1))}</b>],
        ])}
      </>}
    </div>
  );
}
