export type Row = Record<string, any>;
export type Data = { accounts: Row[]; entries: Row[]; docs: Row[]; budgets: Row[]; txns: Row[] };
export type Table = { head: string[]; rows: (string | number)[][] };
export const REPORTS = ["Income Statement", "Balance Sheet", "Cash Flow Statement", "Trial Balance", "General Ledger", "Journal Register",
  "Receivables Aging", "Payables Aging", "Income Summary", "Expense Summary", "Budget versus Actual"];
const c = (n: number | string) => Math.round(Number(n || 0) * 100);

export function budgetUse(d: Data) {
  return d.budgets.map((b): Row => {
    const end = new Date(b.start_date + "T00:00:00Z");
    end.setUTCMonth(end.getUTCMonth() + b.months);
    const to = end.toISOString().slice(0, 10);
    const inside = (day: string) => day >= b.start_date && day < to;
    const actual = b.account_id
      ? d.entries.filter((e) => inside(e.entry_date) && e.entry_type !== "closing").flatMap((e) => e.journal_entry_lines)
          .filter((l: Row) => l.account_id === b.account_id).reduce((s: number, l: Row) => s + c(l.debit) - c(l.credit), 0)
      : d.txns.filter((t) => inside(t.txn_date) && t.department.trim().toLowerCase() === b.department.trim().toLowerCase())
          .reduce((s, t) => s + c(t.amount) - c(t.vat), 0);
    const name: string = b.account_id ? d.accounts.find((a) => a.id === b.account_id)?.name : `Department: ${b.department}`;
    return { ...b, name, end: to, actual: actual / 100, remaining: (c(b.amount) - actual) / 100, used: Math.round((actual / c(b.amount)) * 100) };
  });
}

export function build(name: string, d: Data, from: string, to: string): Table {
  const upTo = d.entries.filter((e) => e.entry_date <= to);
  const period = upTo.filter((e) => e.entry_date >= from);
  const lines = (entries: Row[]) => entries.flatMap((e) => e.journal_entry_lines as Row[]);
  const net = (entries: Row[], id: string) => lines(entries).filter((l) => l.account_id === id).reduce((s, l) => s + c(l.debit) - c(l.credit), 0);
  const section = (title: string, type: string, entries: Row[], sign: number) => {
    const rows = d.accounts.filter((a) => a.type === type).map((a) => [a.name, sign * net(entries, a.id)] as [string, number]).filter((r) => r[1]);
    const total = rows.reduce((s, r) => s + r[1], 0);
    return { total, rows: [...rows.map((r) => [r[0], r[1] / 100]), [`Total ${title}`, total / 100]] };
  };
  const operating = period.filter((e) => e.entry_type !== "closing");
  const head = ["Account", "Amount"];

  if (name === "Income Statement") {
    const i = section("income", "income", operating, -1), x = section("expenses", "expense", operating, 1);
    return { head, rows: [...i.rows, ...x.rows, ["Net income", (i.total - x.total) / 100]] };
  }
  if (name === "Income Summary") return { head, rows: section("income", "income", operating, -1).rows };
  if (name === "Expense Summary") return { head, rows: section("expenses", "expense", operating, 1).rows };
  if (name === "Balance Sheet") {
    const a = section("assets", "asset", upTo, 1), l = section("liabilities", "liability", upTo, -1), q = section("equity accounts", "equity", upTo, -1);
    const earnings = d.accounts.filter((x) => x.type === "income" || x.type === "expense").reduce((s, x) => s - net(upTo, x.id), 0);
    return { head, rows: [...a.rows, ...l.rows, ...q.rows, ["Earnings not yet closed", earnings / 100], ["Total liabilities and equity", (l.total + q.total + earnings) / 100]] };
  }
  if (name === "Cash Flow Statement") {
    const cash = new Set(d.accounts.filter((a) => a.kind === "cash" || a.kind === "bank").map((a) => a.id));
    const balance = (entries: Row[]) => [...cash].reduce((s, id) => s + net(entries, id), 0);
    const flows: Record<string, number> = { Operating: 0, Investing: 0, Financing: 0 };
    for (const e of period) {
      if (!e.journal_entry_lines.some((l: Row) => cash.has(l.account_id))) continue;
      for (const l of e.journal_entry_lines) {
        if (cash.has(l.account_id)) continue;
        const a = d.accounts.find((x) => x.id === l.account_id)!;
        const group = a.type === "asset" && /^1[5-9]/.test(a.code) ? "Investing" : a.type === "equity" || (a.type === "liability" && /^2[5-9]/.test(a.code)) ? "Financing" : "Operating";
        flows[group] += c(l.credit) - c(l.debit);
      }
    }
    const opening = balance(d.entries.filter((e) => e.entry_date < from));
    return { head: ["Item", "Amount"], rows: [["Opening cash", opening / 100], ...Object.entries(flows).map(([k, v]) => [`${k} activities`, v / 100]), ["Closing cash", balance(upTo) / 100]] };
  }
  if (name === "Trial Balance") {
    const rows = d.accounts.map((a) => [a, net(upTo, a.id)] as const).filter((x) => x[1]);
    const total = (sign: number) => rows.reduce((s, x) => s + Math.max(0, sign * x[1]), 0) / 100;
    return { head: ["Account", "Debit", "Credit"], rows: [...rows.map(([a, n]) => [`${a.code} ${a.name}`, Math.max(0, n) / 100, Math.max(0, -n) / 100]), ["Total", total(1), total(-1)]] };
  }
  if (name === "General Ledger") {
    const rows = d.accounts.flatMap((a) => {
      let running = net(d.entries.filter((e) => e.entry_date < from), a.id);
      const moves = period.flatMap((e) => e.journal_entry_lines.filter((l: Row) => l.account_id === a.id).map((l: Row) => {
        running += c(l.debit) - c(l.credit);
        return [a.name, e.entry_date, e.description, Number(l.debit), Number(l.credit), running / 100];
      }));
      const opening = net(d.entries.filter((e) => e.entry_date < from), a.id);
      return moves.length || opening ? [[a.name, from, "Opening balance", "", "", opening / 100], ...moves] : [];
    });
    return { head: ["Account", "Date", "Description", "Debit", "Credit", "Balance (debit positive)"], rows };
  }
  if (name === "Journal Register")
    return { head: ["Date", "Description", "Reference", "Account", "Debit", "Credit"], rows: period.flatMap((e) => e.journal_entry_lines.map((l: Row) =>
      [e.entry_date, e.description, e.reference ?? "", d.accounts.find((a) => a.id === l.account_id)?.name ?? "", Number(l.debit), Number(l.credit)])) };
  if (name.endsWith("Aging")) {
    const kind = name.startsWith("Receivables") ? "invoice" : "bill";
    const rows = d.docs.filter((x) => x.kind === kind && !x.void && x.doc_date <= to).map((x) => {
      const paid = x.payments.filter((p: Row) => !p.void && p.pay_date <= to).reduce((s: number, p: Row) => s + c(p.amount) + c(p.ewt), 0);
      const late = Math.max(0, (Date.parse(to) - Date.parse(x.due_date)) / 86400000);
      return [x.contacts.name, x.number, x.due_date, late, (c(x.total) - paid) / 100];
    }).filter((r) => Number(r[4]) > 0);
    return { head: ["Name", "Number", "Due date", "Days overdue", "Balance"], rows: [...rows, ["Total", "", "", "", rows.reduce((s, r) => s + c(r[4] as number), 0) / 100]] };
  }
  return { head: ["Budget", "From", "Budget amount", "Actual", "Remaining", "Used %"],
    rows: budgetUse(d).filter((b) => b.start_date <= to && b.end > from).map((b) => [b.name, b.start_date, Number(b.amount), b.actual, b.remaining, `${b.used}%`]) };
}
