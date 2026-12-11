import { useEffect, useState } from "react";
import { Bar, CartesianGrid, ComposedChart, Legend, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { PERIODS, Period, formatDate, todayIn, range } from "./period";
import { supabase } from "./supabase";
import { field } from "./Auth";
import { Outstanding } from "./Trade";
import { BudgetStatus } from "./Reports";

type Org = { id: string; currency: string; timezone: string };
type Data = Record<"income" | "expense" | "prev_income" | "prev_expense" | "cash" | "bank" | "receivable" | "payable", number> & {
  monthly: object[]; categories: { name: string; amount: number }[]; recent: { id: string; d: string; description: string; amount: number }[];
};

export default function Dashboard() {
  const [org, setOrg] = useState<Org>();
  const [period, setPeriod] = useState<Period>("This month");
  const [custom, setCustom] = useState<[string, string]>(["", ""]);
  const [data, setData] = useState<Data>();
  const [error, setError] = useState("");

  useEffect(() => {
    supabase!.from("organizations").select("id,currency,timezone").limit(1).single()
      .then(({ data, error }) => error ? setError(error.message) : setOrg(data));
  }, []);

  const [from, to] = period === "Custom" ? custom : org ? range(period, todayIn(org.timezone)) : ["", ""];
  const valid = !!from && !!to && from <= to;

  useEffect(() => {
    setData(undefined);
    if (!org || !valid) return;
    let stale = false;
    setError("");
    supabase!.rpc("dashboard", { org: org.id, d_from: from, d_to: to }).then(({ data, error }) => {
      if (stale) return;
      if (error) setError(error.message); else setData(data as Data);
    });
    return () => { stale = true; };
  }, [org, from, to, valid]);

  const money = (n: number) => new Intl.NumberFormat("en-PH", { style: "currency", currency: org?.currency ?? "PHP" }).format(n);
  const rows = (title: string, list: [string, string][], empty = "No posted transactions in this period.") => (
    <section className="panel">
      <h2 className="mb-1 font-semibold">{title}</h2>
      {list.length === 0 && <p className="text-sm text-slate-500">{empty}</p>}
      {list.map(([a, b], i) => (
        <div key={i} className="flex justify-between gap-4 border-b border-slate-100 py-2 text-sm last:border-0 dark:border-slate-800">
          <span>{a}</span><span className="whitespace-nowrap">{b}</span>
        </div>
      ))}
    </section>
  );

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold">Dashboard</h1>
      <div className="flex flex-wrap gap-2">
        <label>Period<select className={field} value={period} onChange={(e) => setPeriod(e.target.value as Period)}>
          {PERIODS.map((p) => <option key={p}>{p}</option>)}
        </select></label>
        {period === "Custom" && [0, 1].map((i) => (
          <label key={i}>{i ? "To" : "From"}<input type="date" className={field} value={custom[i]}
            onChange={(e) => setCustom(i ? [custom[0], e.target.value] : [e.target.value, custom[1]])} /></label>
        ))}
      </div>
      {error ? <p role="alert" className="text-red-600">{error}</p>
        : period === "Custom" && !valid ? <p>Choose a start date on or before the end date.</p>
        : !data ? <p>Loading…</p> : (
        <>
          <p className="text-sm text-slate-500">{formatDate(from)} to {formatDate(to)}. Balances are as of the end date.</p>
          <div className="grid gap-4 md:grid-cols-2">
            {rows("Performance", [["Total income", money(data.income)], ["Total expenses", money(data.expense)], ["Net income", money(data.income - data.expense)]])}
            {rows("Balances", [["Cash on hand", money(data.cash)], ["Cash in bank", money(data.bank)], ["Accounts receivable", money(data.receivable)], ["Accounts payable", money(data.payable)]])}
          </div>
          <section className="panel">
            <h2 className="mb-2 font-semibold">Income, expenses and profit, 12 months</h2>
            <ResponsiveContainer width="100%" height={260}>
              <ComposedChart data={data.monthly}>
                <CartesianGrid strokeOpacity={0.2} vertical={false} />
                <XAxis dataKey="month" fontSize={12} />
                <YAxis fontSize={12} tickFormatter={(n) => Intl.NumberFormat("en", { notation: "compact" }).format(n)} />
                <Tooltip formatter={(v) => money(Number(v))} contentStyle={{ color: "#0f172a" }} />
                <Legend />
                <Bar dataKey="Income" fill="#1f9d73" />
                <Bar dataKey="Expenses" fill="#d9822b" />
                <Line dataKey="Profit" stroke="#3b82f6" strokeWidth={2} />
              </ComposedChart>
            </ResponsiveContainer>
          </section>
          <div className="grid gap-4 md:grid-cols-2">
            {rows("Compared with the previous period of equal length", [
              ["Previous income", money(data.prev_income)], ["Previous expenses", money(data.prev_expense)],
              ["Change in net income", money(data.income - data.expense - (data.prev_income - data.prev_expense))]])}
            {rows("Expenses by account", data.categories.map((c) => [c.name, money(c.amount)]))}
            {rows("Recent transactions", data.recent.map((r) => [`${formatDate(r.d)}: ${r.description}`, money(r.amount)]))}
            <Outstanding money={money} />
            <BudgetStatus />
          </div>
        </>
      )}
    </div>
  );
}
