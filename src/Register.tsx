import { useEffect, useState } from "react";
import { supabase } from "./supabase";
import { field } from "./Auth";
import { all } from "./Banking";

const HEAD = ["Date", "Number", "Type", "Description", "Reference", "Account", "Debit", "Credit", "Amount", "Status", "Created by"];

export default function Register() {
  const [rows, setRows] = useState<(string | number)[][]>();
  const [error, setError] = useState("");
  const [f, setF] = useState({ q: "", type: "", from: "", to: "" });
  const [sort, setSort] = useState({ col: 0, dir: -1 });
  const [page, setPage] = useState(0);

  useEffect(() => {
    (async () => {
      const [entries, accounts, txns, docs, pays, transfers, team] = await Promise.all([
        all("journal_entries", "*, journal_entry_lines(*)", "id"), all("chart_of_accounts", "*", "id"), all("transactions", "id,kind,entry_id", "id"),
        all("documents", "id,kind,entry_id", "id"), all("payments", "id,entry_id", "id"), all("transfers", "id,entry_id", "id"), supabase!.rpc("team"),
      ]);
      const types = new Map<string, string>([...txns.map((x) => [x.entry_id, x.kind]), ...docs.map((x) => [x.entry_id, x.kind]),
        ...pays.map((x) => [x.entry_id, "payment"]), ...transfers.map((x) => [x.entry_id, "transfer"])] as [string, string][]);
      const reversed = new Set(entries.map((e) => e.reverses));
      setRows(entries.flatMap((e) => e.journal_entry_lines.map((l: Record<string, any>) => [
        e.entry_date, e.id.slice(0, 8).toUpperCase(), types.get(e.id) ?? e.entry_type, e.description, e.reference ?? "",
        accounts.find((a) => a.id === l.account_id)?.name ?? "", Number(l.debit), Number(l.credit), Number(l.debit) || Number(l.credit),
        reversed.has(e.id) ? "reversed" : e.status,
        team.data?.find((m: Record<string, any>) => m.user_id === e.created_by)?.email ?? "Former member",
      ])));
    })().catch((e) => setError(e.message));
  }, []);

  if (!rows) return <p>{error || "Loading…"}</p>;
  const shown = rows.filter((r) => r.join(" ").toLowerCase().includes(f.q.toLowerCase()) && (!f.type || r[2] === f.type) &&
    (!f.from || String(r[0]) >= f.from) && (!f.to || String(r[0]) <= f.to))
    .sort((a, b) => sort.dir * (typeof a[sort.col] === "number" ? Number(a[sort.col]) - Number(b[sort.col]) : String(a[sort.col]).localeCompare(String(b[sort.col]))));
  const pages = Math.max(1, Math.ceil(shown.length / 25));
  const current = Math.min(page, pages - 1);

  function csv() {
    const safe = (v: string | number) => `"${(typeof v === "number" ? String(v) : v.replace(/^[=+\-@\t\r]/, "'$&")).replace(/"/g, '""')}"`;
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob(["\ufeff" + [HEAD, ...shown].map((r) => r.map(safe).join(",")).join("\r\n")], { type: "text/csv" }));
    a.download = "transaction-register.csv"; a.click(); URL.revokeObjectURL(a.href);
  }

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold">Transaction register</h1>
      <div className="grid gap-2 md:grid-cols-4">
        <label>Search<input className={field} value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} /></label>
        <label>Type<select className={field} value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })}>
          <option value="">All</option>{[...new Set(rows.map((r) => String(r[2])))].map((t) => <option key={t}>{t}</option>)}
        </select></label>
        {(["from", "to"] as const).map((k) => <label key={k}>{k === "from" ? "From" : "To"}<input type="date" className={field} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></label>)}
      </div>
      <button className="underline" onClick={csv}>Export CSV</button>
      <div className="panel overflow-x-auto"><table className="w-full whitespace-nowrap text-left text-sm">
        <thead><tr>{HEAD.map((h, i) => <th key={h} className="p-2"><button onClick={() => setSort({ col: i, dir: sort.col === i ? -sort.dir : 1 })}>{h}{sort.col === i && (sort.dir === 1 ? " ▲" : " ▼")}</button></th>)}</tr></thead>
        <tbody>{shown.slice(current * 25, current * 25 + 25).map((r, i) => <tr key={i} className="border-t border-slate-200 dark:border-slate-800">
          {r.map((v, j) => <td key={j} className="p-2">{typeof v === "number" ? v.toLocaleString("en-PH", { minimumFractionDigits: 2 }) : v}</td>)}
        </tr>)}</tbody>
      </table>{shown.length === 0 && <p className="p-2">No records found.</p>}</div>
      <p className="flex gap-4"><button className="underline" disabled={current === 0} onClick={() => setPage(current - 1)}>Previous</button>
        Page {current + 1} of {pages}<button className="underline" disabled={current === pages - 1} onClick={() => setPage(current + 1)}>Next</button></p>
    </div>
  );
}
