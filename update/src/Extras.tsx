import { ChangeEvent, FormEvent, useCallback, useEffect, useState } from "react";
import { supabase } from "./supabase";
import { button, field } from "./Auth";

type Row = Record<string, any>;

function useRows(table: string, column?: string, value?: string) {
  const [rows, setRows] = useState<Row[]>([]);
  const [message, setMessage] = useState("");
  const load = useCallback(async () => {
    let q = supabase!.from(table).select(table === "recurring_expenses" ? "*, transactions(party,description)" : "*");
    if (column) q = q.eq(column, value!);
    const { data, error } = await q;
    if (error) setMessage(error.message); else setRows(data as Row[]);
  }, [table, column, value]);
  useEffect(() => { load(); }, [load]);
  return { rows, message, setMessage, load };
}

export function Receipts({ txn }: { txn: Row }) {
  const { rows, message, setMessage, load } = useRows("attachments", "transaction_id", txn.id);
  const bucket = supabase!.storage.from("receipts");

  async function upload(e: ChangeEvent<HTMLInputElement>) {
    const input = e.target, file = input.files?.[0];
    if (!file) return;
    setMessage("Uploading…");
    const path = `${txn.organization_id}/${txn.id}/${crypto.randomUUID()}.${file.name.split(".").pop()}`;
    let { error }: { error: { message: string } | null } = await bucket.upload(path, file);
    if (!error) ({ error } = await supabase!.from("attachments").insert({ organization_id: txn.organization_id, transaction_id: txn.id, path, file_name: file.name }));
    input.value = "";
    setMessage(error?.message ?? "Receipt saved.");
    load();
  }
  async function open(path: string) {
    const tab = window.open("", "_blank");
    const { data, error } = await bucket.createSignedUrl(path, 60);
    if (error) { tab?.close(); setMessage(error.message); } else if (tab) tab.location.href = data.signedUrl;
  }
  async function remove(r: Row) {
    if (!confirm(`Remove ${r.file_name}?`)) return;
    const { error } = await supabase!.from("attachments").delete().eq("id", r.id).select().single();
    if (error) return setMessage(error.message);
    const result = await bucket.remove([r.path]);
    setMessage(result.error?.message ?? "Receipt removed.");
    load();
  }

  return (
    <div className="panel no-print space-y-2">
      <h2 className="font-semibold">Receipts: {txn.party}, {txn.description}</h2>
      {rows.map((r) => (
        <p key={r.id} className="flex gap-3">
          <button className="underline" onClick={() => open(r.path)}>{r.file_name}</button>
          {txn.status === "draft" && <button className="text-sm underline" onClick={() => remove(r)}>Remove</button>}
        </p>
      ))}
      <label className="block">Add JPG, PNG or PDF, up to 5 MB<input type="file" accept=".jpg,.jpeg,.png,.pdf" onChange={upload} className={field} /></label>
      {message && <p role="status">{message}</p>}
    </div>
  );
}

export function Recurring({ orgId, onChange }: { orgId: string; onChange: () => void }) {
  const { rows, message, setMessage, load } = useRows("recurring_expenses");
  async function generate() {
    const { data, error } = await supabase!.rpc("generate_recurring", { org: orgId });
    setMessage(error?.message ?? `${data} draft(s) created.`);
    load(); onChange();
  }
  async function stop(id: string) {
    if (!confirm("Stop repeating this expense?")) return;
    const { error } = await supabase!.from("recurring_expenses").delete().eq("id", id);
    setMessage(error?.message ?? "Stopped.");
    load();
  }
  return (
    <div className="panel no-print space-y-2">
      <h2 className="font-semibold">Recurring expenses</h2>
      {rows.length === 0 && <p className="text-sm">None yet. Use Repeat on an expense below.</p>}
      {rows.map((r) => <p key={r.id}>{r.transactions?.party}, {r.transactions?.description}, every {r.frequency}. <button className="underline" onClick={() => stop(r.id)}>Stop</button></p>)}
      {rows.length > 0 && <button className={button} onClick={generate}>Create due drafts</button>}
      {message && <p role="status">{message}</p>}
    </div>
  );
}

export function TaxPicker({ amountIncludesVat = true }) {
  const { rows } = useRows("tax_rates");
  function apply(e: ChangeEvent<HTMLSelectElement>, kind: string) {
    const f = e.target.form!;
    const input = (n: string) => f.elements.namedItem(n) as HTMLInputElement;
    const amount = Number(input("amount").value), rate = Number(e.target.value);
    const base = kind === "vat" ? amount : amount - Number(input("vat").value);
    input(kind).value = ((base * rate) / (kind === "vat" && amountIncludesVat ? 100 + rate : 100)).toFixed(2);
  }
  return (
    <>
      {["vat", "ewt"].map((kind) => (
        <label key={kind}>Apply {kind.toUpperCase()} rate (enter amount first)
          <select className={field} defaultValue="" onChange={(e) => apply(e, kind)}>
            <option value="" disabled>Choose</option>
            <option value="0">None</option>
            {rows.filter((r) => r.kind === kind).map((r) => <option key={r.id} value={r.rate}>{r.name} ({r.rate}%)</option>)}
          </select>
        </label>
      ))}
    </>
  );
}

export function TaxRates() {
  const { rows, message, setMessage, load } = useRows("tax_rates");
  async function add(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const org = await supabase!.from("organizations").select("id").limit(1).single();
    const { error } = await supabase!.from("tax_rates").insert({ ...Object.fromEntries(new FormData(form)), organization_id: org.data?.id });
    setMessage(error?.message ?? "Rate added.");
    if (!error) { form.reset(); load(); }
  }
  async function remove(id: string) {
    if (!confirm("Delete this rate? Saved records keep their amounts.")) return;
    const { error } = await supabase!.from("tax_rates").delete().eq("id", id);
    setMessage(error?.message ?? "Rate deleted.");
    load();
  }
  return (
    <form onSubmit={add} className="mt-8 max-w-lg space-y-3">
      <h2 className="text-xl font-semibold">Tax rates</h2>
      {rows.map((r) => <p key={r.id}>{r.name}: {r.kind.toUpperCase()} {r.rate}% <button type="button" className="underline" onClick={() => remove(r.id)}>Delete</button></p>)}
      <label className="block">Name<input name="name" required className={field} /></label>
      <label className="block">Kind<select name="kind" className={field}><option value="vat">VAT</option><option value="ewt">EWT</option></select></label>
      <label className="block">Rate %<input name="rate" type="number" step="0.01" min="0.01" max="99.99" required className={field} /></label>
      <button className={button}>Add rate</button>
      {message && <p role="status">{message}</p>}
    </form>
  );
}
