import { LayoutDashboard, TrendingUp, Receipt, BookOpen, NotebookPen, Landmark, FileText, FileMinus, PiggyBank, BarChart3, Settings } from "lucide-react";

export const NAV = [
  { path: "/", label: "Dashboard", icon: LayoutDashboard, phase: 3 },
  { path: "/income", label: "Income", icon: TrendingUp, phase: 4 },
  { path: "/expenses", label: "Expenses", icon: Receipt, phase: 4 },
  { path: "/accounts", label: "Chart of accounts", icon: BookOpen, phase: 5 },
  { path: "/journal", label: "Journal and ledger", icon: NotebookPen, phase: 5 },
  { path: "/register", label: "Transaction register", icon: NotebookPen, phase: 5 },
  { path: "/banking", label: "Cash and bank", icon: Landmark, phase: 6 },
  { path: "/receivables", label: "Receivables", icon: FileText, phase: 7 },
  { path: "/payables", label: "Payables", icon: FileMinus, phase: 7 },
  { path: "/budgets", label: "Budgets", icon: PiggyBank, phase: 8 },
  { path: "/reports", label: "Reports", icon: BarChart3, phase: 8 },
  { path: "/settings", label: "Settings", icon: Settings, phase: 2 },
];
