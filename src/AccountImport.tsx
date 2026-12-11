import { ChangeEvent, useState } from "react";
import { supabase } from "./supabase";
import { field } from "./Auth";
import { parse } from "./Import";

const TYPES: Record<string, [string, string]> = {
  asset: ["asset", "other"], cash: ["asset", "cash"], bank: ["asset", "bank"], receivable: ["asset", "receivable"],
  liability: ["liability", "other"], payable: ["liability", "payable"], equity: ["equity", "other"], income: ["income", "other"], expense: ["expense", "other"],
};

export default function AccountImport({ orgId, existing, onDone }: { orgId: string; existing: { code: string }[]; onDone: () => void }) {
  const [message, setMessage] = useState("");

  async function upload(e: ChangeEvent<HTMLInputElement>) {
    const input = e.target, file = input.files?.[0];
    if (!file) return;
    try {
      const [head, ...lines] = parse((await file.text()).replace(/^\ufeff/, ""));
      if (head?.slice(0, 3).map((h) => h.trim().toLowerCase()).join() !== "code,name,type") throw new Error("The first row must be: code,name,type");
      const seen = new Set(existing.map((a) => a.code.toLowerCase()));
      const rows: object[] = [], errors: number[] = [];
      let skipped = 0;
      lines.forEach((cells, i) => {
        const [code = "", name = "", type = ""] = cells.map((c) => c.trim());
        const match = TYPES[type.toLowerCase()];
        if (!code || !name || !match) errors.push(i + 2);
        else if (seen.has(code.toLowerCase())) skipped++;
        else { seen.add(code.toLowerCase()); rows.push({ organization_id: orgId, code, name, type: match[0], kind: match[1] }); }
      });
      if (errors.length) throw new Error(`Nothing imported. Check row(s) ${errors.slice(0, 10).join(", ")}.`);
      if (rows.length && !confirm(`Add ${rows.length} account(s)? ${skipped} existing code(s) will be skipped.`)) return;
      if (rows.length) {
        const { error } = await supabase!.from("chart_of_accounts").insert(rows);
        if (error) throw error;
      }
      setMessage(`${rows.length} account(s) added, ${skipped} skipped.`);
      onDone();
    } catch (err) { setMessage((err as Error).message); }
    finally { input.value = ""; }
  }

  return (
    <details className="panel no-print">
      <summary>Import accounts</summary>
      <p className="my-2 text-sm"><a className="underline" href="/chart-of-accounts-template.xlsx" download>Download the Excel template</a>, fill it in, save it as CSV UTF-8, then choose that file.</p>
      <input type="file" accept=".csv" aria-label="CSV file" onChange={upload} className={field} />
      {message && <p role="status">{message}</p>}
    </details>
  );
}
