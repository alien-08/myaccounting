import { useEffect, useState } from "react";
import { NavLink, Outlet } from "react-router-dom";
import { LogOut, Menu, Moon, Sun, X } from "lucide-react";
import { NAV } from "./nav";
import { supabase } from "./supabase";

function initialDark() {
  try {
    const saved = localStorage.getItem("theme");
    if (saved) return saved === "dark";
  } catch { /* storage blocked */ }
  return matchMedia("(prefers-color-scheme: dark)").matches;
}

export default function Layout() {
  const [open, setOpen] = useState(false);
  const [dark, setDark] = useState(initialDark);
  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
    document.documentElement.style.colorScheme = dark ? "dark" : "light";
    try { localStorage.setItem("theme", dark ? "dark" : "light"); } catch { /* ignore */ }
  }, [dark]);

  return (
    <div className="min-h-screen md:pl-60">
      {open && <div className="fixed inset-0 z-10 bg-black/50 md:hidden" onClick={() => setOpen(false)} />}
      <aside className={`fixed inset-y-0 left-0 z-20 w-60 overflow-y-auto bg-ink p-3 text-white md:visible md:translate-x-0 ${open ? "" : "invisible -translate-x-full"}`}>
        <div className="mb-4 flex items-center justify-between px-2 py-2 text-lg font-semibold">
          MyAccounting
          <button className="md:hidden" onClick={() => setOpen(false)} aria-label="Close menu"><X size={20} /></button>
        </div>
        <nav>
          {NAV.map(({ path, label, icon: Icon }) => (
            <NavLink key={path} to={path} end={path === "/"} onClick={() => setOpen(false)}
              className={({ isActive }) => `flex items-center gap-3 rounded-md px-3 py-2 text-sm ${isActive ? "bg-white/15 font-medium" : "text-white/75 hover:bg-white/10"}`}>
              <Icon size={18} /> {label}
            </NavLink>
          ))}
        </nav>
      </aside>
      <header className="flex items-center justify-between border-b border-slate-200 px-4 py-3 dark:border-slate-800">
        <button className="md:invisible" onClick={() => setOpen(true)} aria-label="Open menu"><Menu /></button>
        <div className="flex gap-4">
        <button onClick={() => setDark(!dark)} aria-label={dark ? "Use light theme" : "Use dark theme"}>
          {dark ? <Sun size={20} /> : <Moon size={20} />}
        </button>
        <button onClick={() => supabase?.auth.signOut()} aria-label="Log out">
          <LogOut size={20} />
        </button>
        </div>
      </header>
      <main className="mx-auto max-w-6xl p-4 md:p-6"><Outlet /></main>
    </div>
  );
}
