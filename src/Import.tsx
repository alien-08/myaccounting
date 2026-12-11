import { ChangeEvent, useState } from "react";
import { supabase } from "./supabase";
import { field } from "./Auth";
import { all } from "./Banking";

type Row = Record<string, any>;
const COLUMNS = ["date", "party", "category", "account", "description", "reference", "method", "amount", "vat", "ewt"];

export function parse(text: string) {
  const rows: string[][] = [[""]];
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i], row = rows[rows.length - 1];
    if (quoted) {
      if (ch !== '"') row[row.length - 1] += ch;
      else if (text[i + 1] === '"') { row[row.length - 1] += '"'; i++; }
      else quoted = false;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") row.push("");
    else if (ch === "\n") rows.push([""]);
    else if (ch !== "\r") row[row.length - 1] += ch;
  }
  return rows.filter((r) => r.some((c) => c.trim()));
}
// accepts 2026-12-31 or 12/31/2026
function isoDate(s: string) {
  const us = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  const v = us ? `${us[3]}-${us[1].padStart(2, "0")}-${us[2].padStart(2, "0")}` : s;
  const d = new Date(v + "T00:00:00Z");
  return /^\d{4}-\d{2}-\d{2}$/.test(v) && !isNaN(+d) && d.toISOString().startsWith(v) ? v : "";
}
const key = (t: Row) => [t.txn_date, t.party, Number(t.amount).toFixed(2), t.reference, t.description].join("|").toLowerCase();

export default function Import({ kind, orgId, accounts, onDone }: { kind: string; orgId: string; accounts: Row[]; onDone: () => void }) {
  const [message, setMessage] = useState("");

  async function upload(e: ChangeEvent<HTMLInputElement>) {
    const input = e.target, file = input.files?.[0];
    if (!file) return;
    try {
      const [head, ...lines] = parse((await file.text()).replace(/^\ufeff/, ""));
      if (head?.map((h) => h.trim().toLowerCase()).join() !== COLUMNS.join()) throw new Error(`The first row must be: ${COLUMNS.join(",")}`);
      const seen = new Set((await all("transactions", "*", "id")).filter((t) => t.kind === kind && t.status !== "void").map(key));
      const errors: string[] = [], rows: Row[] = [];
      let skipped = 0;
      lines.forEach((cells, i) => {
        const v = Object.fromEntries(COLUMNS.map((c, j) => [c, (cells[j] ?? "").trim()]));
        const find = (name: string, ok: (a: Row) => boolean) => accounts.find((a) => ok(a) && a.name.toLowerCase() === name.toLowerCase())?.id;
        const num = (s: string) => Number(s.replace(/,/g, "") || 0);
        const row = { organization_id: orgId, kind, txn_date: isoDate(v.date), party: v.party, description: v.description, reference: v.reference,
          method: v.method || "Cash", amount: num(v.amount), vat: num(v.vat), ewt: num(v.ewt),
          category_id: find(v.category, (a) => a.type === kind), payment_account_id: find(v.account, (a) => a.kind === "cash" || a.kind === "bank") };
        if (!row.txn_date || !row.party || !row.description || !row.category_id || !row.payment_account_id || !(row.amount > 0) || !(row.vat >= 0 && row.vat < row.amount) || !(row.ewt >= 0 && row.ewt <= row.amount - row.vat))
          errors.push(`row ${i + 2}`);
        else if (seen.has(key(row))) skipped++;
        else { seen.add(key(row)); rows.push(row); }
      });
      if (errors.length) throw new Error(`Nothing imported. Check ${errors.slice(0, 10).join(", ")}.`);
      if (rows.length) {
        const { error } = await supabase!.from("transactions").insert(rows);
        if (error) throw error;
      }
      setMessage(`${rows.length} draft(s) imported, ${skipped} duplicate(s) skipped.`);
      onDone();
    } catch (err) { setMessage((err as Error).message); }
    input.value = "";
  }

  return (
    <details className="panel no-print">
      <summary>Import from CSV</summary>
      <p className="my-2 text-sm">First row: <code>{COLUMNS.join(",")}</code>. Category and account must match names in your chart of accounts. Dates: YYYY-MM-DD or MM/DD/YYYY.</p>
      <input type="file" accept=".csv" aria-label="CSV file" onChange={upload} className={field} />
      {message && <p role="status">{message}</p>}
    </details>
  );
}
