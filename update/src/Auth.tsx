import { FormEvent, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { supabase } from "./supabase";

type Mode = "login" | "register" | "forgot" | "reset";
const TITLE = { login: "Log in", register: "Create account", forgot: "Send reset link", reset: "Save new password" };
export const field = "mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900";
export const button = "rounded-md bg-leaf px-4 py-2 font-medium text-white disabled:opacity-60";

export default function Auth({ mode, signedIn }: { mode: Mode; signedIn?: boolean }) {
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const navigate = useNavigate();

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const email = String(f.get("email")), password = String(f.get("password"));
    setBusy(true); setMessage("");
    const auth = supabase!.auth;
    const { data, error } =
      mode === "login" ? await auth.signInWithPassword({ email, password })
      : mode === "register" ? await auth.signUp({ email, password, options: { emailRedirectTo: location.origin, data: { full_name: f.get("name") } } })
      : mode === "forgot" ? await auth.resetPasswordForEmail(email, { redirectTo: `${location.origin}/reset-password` })
      : await auth.updateUser({ password });
    setBusy(false);
    if (error) setMessage(error.message);
    else if (mode === "reset") navigate("/");
    else if (mode === "forgot") setMessage("If that email has an account, a reset link is on its way.");
    else if (mode === "register" && !(data as { session?: unknown }).session) setMessage("Check your email to confirm your account.");
  }

  if (mode === "reset" && !signedIn)
    return <p className="p-6">This reset link is invalid or expired. <Link className="underline" to="/forgot-password">Request a new one</Link>.</p>;

  return (
    <form key={mode} onSubmit={submit} className="panel mx-auto mt-16 max-w-sm space-y-3">
      <h1 className="text-xl font-semibold">MyAccounting</h1>
      {mode === "register" && <label className="block">Full name<input name="name" required maxLength={120} className={field} /></label>}
      {mode !== "reset" && <label className="block">Email<input name="email" type="email" required className={field} /></label>}
      {mode !== "forgot" && <label className="block">Password<input name="password" type="password" required minLength={mode === "login" ? undefined : 8} className={field} /></label>}
      <button disabled={busy} className={`${button} w-full`}>{busy ? "Please wait…" : TITLE[mode]}</button>
      {message && <p role="status" className="text-sm">{message}</p>}
      {mode !== "reset" && (
        <p className="flex justify-between text-sm underline">
          {mode === "login" ? <><Link to="/register">Create account</Link><Link to="/forgot-password">Forgot password?</Link></> : <Link to="/login">Back to log in</Link>}
        </p>
      )}
    </form>
  );
}
