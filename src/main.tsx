import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import type { Session } from "@supabase/supabase-js";
import Layout from "./Layout";
import Dashboard from "./Dashboard";
import Auth from "./Auth";
import Settings from "./Settings";
import Money from "./Money";
import Books from "./Books";
import Banking from "./Banking";
import Trade from "./Trade";
import Team from "./Team";
import Register from "./Register";
import YearEnd from "./YearEnd";
import Reports, { Budgets } from "./Reports";
import { TaxRates } from "./Extras";
import { supabase } from "./supabase";
import { NAV } from "./nav";
import "./index.css";

function App() {
  const [session, setSession] = useState<Session | null>();
  useEffect(() => {
    if (!supabase) return;
    const { data } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => data.subscription.unsubscribe();
  }, []);

  if (!supabase) return <p className="p-6">Supabase is not configured. Add your URL and key to .env.local, then restart npm run dev.</p>;
  if (session === undefined) return <p className="p-6">Loading…</p>;

  const guest = (mode: "login" | "register" | "forgot") => session ? <Navigate to="/" replace /> : <Auth mode={mode} />;
  return (
    <Routes>
      <Route path="/login" element={guest("login")} />
      <Route path="/register" element={guest("register")} />
      <Route path="/forgot-password" element={guest("forgot")} />
      <Route path="/reset-password" element={<Auth mode="reset" signedIn={!!session} />} />
      <Route element={session ? <Layout /> : <Navigate to="/login" replace />}>
        <Route index element={<Dashboard />} />
        <Route path="/settings" element={session && <><Settings key={session.user.id} userId={session.user.id} /><TaxRates /><YearEnd /><Team userId={session.user.id} email={session.user.email ?? ""} /></>} />
        <Route path="/income" element={<Money key="income" kind="income" />} />
        <Route path="/expenses" element={<Money key="expense" kind="expense" />} />
        <Route path="/accounts" element={<Books key="accounts" view="accounts" />} />
        <Route path="/journal" element={<Books key="journal" view="journal" />} />
        <Route path="/banking" element={<Banking />} />
        <Route path="/register" element={<Register />} />
        <Route path="/budgets" element={<Budgets />} />
        <Route path="/reports" element={<Reports />} />
        <Route path="/receivables" element={<Trade key="invoice" kind="invoice" />} />
        <Route path="/payables" element={<Trade key="bill" kind="bill" />} />
        {NAV.filter((n) => n.phase > 8).map((n) => (
          <Route key={n.path} path={n.path} element={
            <>
              <h1 className="text-2xl font-semibold">{n.label}</h1>
              <p className="panel mt-4">This module is not built yet. It is scheduled for Phase {n.phase}.</p>
            </>
          } />
        ))}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}

createRoot(document.getElementById("root")!).render(<StrictMode><BrowserRouter><App /></BrowserRouter></StrictMode>);
