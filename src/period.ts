export const PERIODS = ["Today", "This week", "This month", "This quarter", "This year", "Custom"] as const;
export type Period = (typeof PERIODS)[number];

// Dates are handled as UTC calendar dates, starting from today in the company timezone.
export const todayIn = (timeZone: string) => new Intl.DateTimeFormat("en-CA", { timeZone }).format(new Date());
const iso = (d: Date) => d.toISOString().slice(0, 10);

export function range(period: Exclude<Period, "Custom">, today: string): [string, string] {
  const t = new Date(today + "T00:00:00Z");
  const y = t.getUTCFullYear(), m = t.getUTCMonth(), d = t.getUTCDate();
  const make = (yy: number, mm: number, dd: number) => iso(new Date(Date.UTC(yy, mm, dd)));
  const monday = d - ((t.getUTCDay() + 6) % 7);
  const q = m - (m % 3);
  switch (period) {
    case "Today": return [today, today];
    case "This week": return [make(y, m, monday), make(y, m, monday + 6)];
    case "This month": return [make(y, m, 1), make(y, m + 1, 0)];
    case "This quarter": return [make(y, q, 1), make(y, q + 3, 0)];
    case "This year": return [make(y, 0, 1), make(y, 11, 31)];
  }
}

export const formatDate = (s: string) =>
  new Intl.DateTimeFormat("en-PH", { dateStyle: "long", timeZone: "UTC" }).format(new Date(s + "T00:00:00Z"));
