import { FormEvent, useEffect, useState } from "react";
import { supabase } from "./supabase";
import { button, field } from "./Auth";

type Org = { id: string; name: string; address: string; tin: string; currency: string; timezone: string; fiscal_year_start_month: number };
const MONTHS = Array.from({ length: 12 }, (_, i) => new Date(2026, i).toLocaleString("en-PH", { month: "long" }));

export default function Settings({ userId }: { userId: string }) {
  const [data, setData] = useState<{ org: Org; name: string; role: string }>();
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    (async () => {
      const m = await supabase!.from("organization_members").select("role, organizations(*)").eq("user_id", userId).limit(1).single();
      const p = await supabase!.from("profiles").select("full_name").eq("id", userId).single();
      if (m.error || p.error) return setMessage((m.error || p.error)!.message);
      setData({ org: m.data.organizations as unknown as Org, name: p.data.full_name, role: m.data.role });
    })();
  }, [userId]);

  if (!data) return <p>{message || "Loading…"}</p>;
  const canEdit = ["Owner", "Administrator"].includes(data.role);

  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const { full_name, ...org } = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    setBusy(true); setMessage("");
    const p = await supabase!.from("profiles").update({ full_name }).eq("id", userId).select().single();
    const o = canEdit ? await supabase!.from("organizations").update(org).eq("id", data!.org.id).select().single() : null;
    setBusy(false);
    setMessage(p.error?.message ?? o?.error?.message ?? "Settings saved.");
  }

  const text = (label: string, name: keyof Org, required = true) => (
    <label className="block">{label}<input name={name} required={required} disabled={!canEdit} defaultValue={data.org[name]} className={field} /></label>
  );

  return (
    <form onSubmit={save} className="max-w-lg space-y-3">
      <h1 className="text-2xl font-semibold">Settings</h1>
      <p className="text-sm">Your role: {data.role}</p>
      <label className="block">Your name<input name="full_name" maxLength={120} defaultValue={data.name} className={field} /></label>
      {text("Company name", "name")}
      {text("Address", "address", false)}
      {text("TIN", "tin", false)}
      {text("Currency code", "currency")}
      {text("Timezone", "timezone")}
      <label className="block">Financial year starts in
        <select name="fiscal_year_start_month" disabled={!canEdit} defaultValue={data.org.fiscal_year_start_month} className={field}>
          {MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
        </select>
      </label>
      <button disabled={busy} className={button}>{busy ? "Saving…" : "Save settings"}</button>
      {message && <p role="status">{message}</p>}
    </form>
  );
}
