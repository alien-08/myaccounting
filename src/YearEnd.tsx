import { FormEvent, useCallback, useEffect, useState } from "react";
import { supabase } from "./supabase";
import { button, field } from "./Auth";
import { formatDate } from "./period";

type Entry = { id: string; closes: string | null; reverses: string | null };

export default function YearEnd() {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [message, setMessage] = useState("");
  const load = useCallback(async () => {
    const { data, error } = await supabase!.from("journal_entries").select("id,closes,reverses").eq("entry_type", "closing");
    if (error) setMessage(error.message); else setEntries(data);
  }, []);
  useEffect(() => { load(); }, [load]);
  const closed = entries.filter((e) => e.closes && !entries.some((r) => r.reverses === e.id)).sort((a, b) => b.closes!.localeCompare(a.closes!));

  async function run(action: PromiseLike<{ error: { message: string } | null }>, done: string) {
    const { error } = await action;
    setMessage(error?.message ?? done);
    if (!error) load();
  }
  async function close(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const year_end = String(new FormData(e.currentTarget).get("year_end"));
    if (!confirm(`Close the books up to ${formatDate(year_end)}? Nothing can be posted on or before that date afterwards.`)) return;
    const org = await supabase!.from("organizations").select("id").single();
    run(supabase!.rpc("close_year", { org: org.data?.id, year_end }), "Year closed.");
  }
  return (
    <form onSubmit={close} className="mt-8 max-w-lg space-y-3">
      <h2 className="text-xl font-semibold">Year-end closing</h2>
      <label className="block">Last day of the financial year<input name="year_end" type="date" required className={field} /></label>
      <button className={button}>Close year</button>
      {closed.map((c, i) => (
        <p key={c.id}>Closed: {formatDate(c.closes!)} {i === 0 && <button type="button" className="underline" onClick={() => confirm("Reopen this year?") && run(supabase!.rpc("reverse_journal", { entry: c.id, d: c.closes }), "Year reopened.")}>Reopen</button>}</p>
      ))}
      {message && <p role="status">{message}</p>}
    </form>
  );
}
