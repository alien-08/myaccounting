import { FormEvent, useCallback, useEffect, useState } from "react";
import { supabase } from "./supabase";
import { button, field } from "./Auth";
import { all } from "./Banking";
import { strToU8, zipSync } from "fflate";

type Row = Record<string, any>;
const ROLES = ["Administrator", "Accountant", "Staff", "Viewer"];
const TABLES = ["organizations", "organization_members", "chart_of_accounts", "journal_entries", "journal_entry_lines", "transactions", "attachments",
  "recurring_expenses", "tax_rates", "transfers", "bank_reconciliations", "cleared_lines", "contacts", "documents", "payments", "budgets", "audit_logs"];

export default function Team({ userId, email }: { userId: string; email: string }) {
  const [d, setData] = useState<{ team: Row[]; invites: Row[]; logs: Row[] }>();
  const [message, setMessage] = useState("");
  const load = useCallback(async () => {
    const [team, invites, logs] = await Promise.all([
      supabase!.rpc("team"), supabase!.from("invitations").select("*"),
      supabase!.from("audit_logs").select("*").order("created_at", { ascending: false }).limit(100),
    ]);
    const error = team.error || invites.error || logs.error;
    if (error) setMessage(error.message); else setData({ team: team.data, invites: invites.data!, logs: logs.data! });
  }, []);
  useEffect(() => { load(); }, [load]);
  if (!d) return <p>{message || "Loading…"}</p>;
  const me = d.team.find((m) => m.user_id === userId);
  const owner = me?.role === "Owner";

  async function run(action: PromiseLike<{ error: { message: string } | null }>, done: string) {
    const { error } = await action;
    setMessage(error?.message ?? done);
    if (!error) load();
  }
  async function invite(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const v = new FormData(e.currentTarget);
    const org = await supabase!.from("organizations").select("id").single();
    run(supabase!.from("invitations").insert({ organization_id: org.data?.id, email: String(v.get("email")).trim().toLowerCase(), role: v.get("role") }),
      "Invitation saved. Ask them to register with that email, then open Settings. No email is sent for the invitation itself.");
  }
  async function backup() {
    try {
      const out: Row = {};
      for (const t of TABLES) out[t] = await all(t, "*", t === "cleared_lines" ? "line_id" : t === "organization_members" ? "user_id" : "id");
      const files: Record<string, Uint8Array> = { "data.json": strToU8(JSON.stringify(out, null, 2)) };
      const missing: string[] = [];
      for (const [i, r] of (out.attachments as Row[]).entries()) {
        setMessage(`Downloading receipt ${i + 1} of ${out.attachments.length}…`);
        const { data } = await supabase!.storage.from("receipts").download(r.path);
        if (data) files[`receipts/${r.path.split("/")[1]}/${r.path.split("/")[2]}`] = new Uint8Array(await data.arrayBuffer());
        else missing.push(r.file_name);
      }
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([zipSync(files)], { type: "application/zip" }));
      a.download = `myaccounting-backup-${new Date().toISOString().slice(0, 10)}.zip`;
      a.click();
      URL.revokeObjectURL(a.href);
      setMessage(missing.length ? `Backup downloaded, but these receipts failed: ${missing.join(", ")}` : "Backup downloaded, including receipts.");
    } catch (e) { setMessage((e as Error).message); }
  }

  return (
    <div className="mt-8 max-w-2xl space-y-3">
      {message && <p role="status" className="panel">{message}</p>}
      <h2 className="text-xl font-semibold">Team</h2>
      {d.team.map((m) => (
        <p key={m.user_id} className="flex flex-wrap items-center gap-3">
          {m.email}
          {owner && m.role !== "Owner" ? <>
            <select aria-label="Role" className="rounded border bg-transparent p-1" value={m.role} onChange={(e) => run(supabase!.rpc("set_member", { member: m.user_id, new_role: e.target.value }), "Role changed.")}>
              {ROLES.map((r) => <option key={r} className="text-black">{r}</option>)}
            </select>
            <button className="underline" onClick={() => confirm(`Remove ${m.email}?`) && run(supabase!.rpc("set_member", { member: m.user_id, new_role: null }), "Member removed.")}>Remove</button>
          </> : <span>({m.role})</span>}
        </p>
      ))}
      {d.invites.map((i) => (
        <p key={i.organization_id + i.email} className="flex flex-wrap gap-3">
          Pending: {i.email} as {i.role}
          {i.email === email.toLowerCase() && <button className="underline" onClick={async () => {
            if (!confirm("Join this company? You will leave your own empty company.")) return;
            const { error } = await supabase!.rpc("accept_invitation", { org: i.organization_id });
            if (error) setMessage(error.message); else location.reload();
          }}>Accept</button>}
          <button className="underline" onClick={() => run(supabase!.from("invitations").delete().eq("organization_id", i.organization_id).eq("email", i.email), "Invitation removed.")}>Remove</button>
        </p>
      ))}
      {owner && (
        <form onSubmit={invite} className="grid items-end gap-3 md:grid-cols-3">
          <label>Email<input name="email" type="email" required className={field} /></label>
          <label>Role<select name="role" className={field}>{ROLES.map((r) => <option key={r}>{r}</option>)}</select></label>
          <button className={button}>Invite</button>
        </form>
      )}
      <h2 className="text-xl font-semibold">Backup</h2>
      <button className={button} onClick={backup}>Download backup</button>
      <h2 className="text-xl font-semibold">Audit trail (latest 100)</h2>
      {d.logs.length === 0 && <p>Nothing to show for your role yet.</p>}
      {d.logs.map((l) => (
        <details key={l.id} className="text-sm">
          <summary>{new Date(l.created_at).toLocaleString("en-PH", { timeZone: "Asia/Manila" })}: {d.team.find((m) => m.user_id === l.actor)?.email ?? "Former member"}, {l.action} {l.table_name}</summary>
          <pre className="overflow-x-auto">{JSON.stringify({ before: l.old_data, after: l.new_data }, null, 2)}</pre>
        </details>
      ))}
    </div>
  );
}
