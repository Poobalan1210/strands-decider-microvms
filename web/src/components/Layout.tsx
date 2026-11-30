import { useEffect, useState, type ReactNode } from "react";
import { NavLink, useLocation } from "react-router-dom";
import { Menu, Moon, Sun, Trophy, X } from "lucide-react";
import { useConnection } from "../lib/api";
import { project } from "../lib/data";
import { cx } from "./ui";

const NAV = [
  { to: "/", label: "Home", end: true },
  { to: "/docs", label: "Docs" },
  { to: "/playground", label: "Playground" },
];

function useTheme() {
  const [dark, setDark] = useState(() => {
    try {
      const saved = localStorage.getItem("decider.theme");
      if (saved) return saved === "dark";
    } catch { /* ignore */ }
    return window.matchMedia("(prefers-color-scheme: dark)").matches;
  });
  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
    try { localStorage.setItem("decider.theme", dark ? "dark" : "light"); } catch { /* ignore */ }
  }, [dark]);
  return [dark, setDark] as const;
}

function ConnectionDot() {
  const c = useConnection();
  const dot = c.state === "ok" ? "bg-emerald-500" : c.state === "bad" ? "bg-rose-500" : c.state === "saved" ? "bg-amber-400" : "bg-slate-400";
  return (
    <NavLink to="/docs" title={c.note} className="hidden items-center gap-2 rounded-full border border-slate-200 px-3 py-1.5 text-xs font-medium muted hover:border-brand-400 dark:border-ink-600 sm:inline-flex">
      <span className={cx("h-2 w-2 rounded-full", dot)} />{c.note}
    </NavLink>
  );
}

const link = ({ isActive }: { isActive: boolean }) =>
  cx("rounded-lg px-3 py-2 text-sm font-medium transition", isActive ? "text-brand-600 dark:text-brand-300" : "text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white");

export default function Layout({ children }: { children: ReactNode }) {
  const [dark, setDark] = useTheme();
  const [open, setOpen] = useState(false);
  const loc = useLocation();
  useEffect(() => { setOpen(false); window.scrollTo(0, 0); }, [loc.pathname]);

  return (
    <div className="flex min-h-screen flex-col">
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/85 backdrop-blur dark:border-ink-800 dark:bg-ink-950/85">
        <div className="mx-auto flex max-w-6xl items-center gap-6 px-5 py-3 sm:px-8">
          <NavLink to="/" className="flex items-center gap-2.5">
            <div className="grid h-8 w-8 place-items-center rounded-lg bg-gradient-to-br from-brand-500 to-amber-400 text-sm font-extrabold text-white">D</div>
            <span className="font-bold">{project.name}</span>
          </NavLink>
          <nav className="hidden items-center gap-1 md:flex">
            {NAV.map((n) => <NavLink key={n.to} to={n.to} end={n.end} className={link}>{n.label}</NavLink>)}
          </nav>
          <div className="ml-auto flex items-center gap-2">
            <ConnectionDot />
            <NavLink to="/hackathon" className={({ isActive }) => cx("hidden items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-semibold md:inline-flex",
              isActive ? "bg-amber-400 text-ink-950" : "bg-amber-400/15 text-amber-700 hover:bg-amber-400/25 dark:text-amber-300")}>
              <Trophy size={15} />Hackathon
            </NavLink>
            <button className="btn-ghost px-2.5" onClick={() => setDark(!dark)} aria-label="Toggle theme">{dark ? <Sun size={16} /> : <Moon size={16} />}</button>
            <button className="btn-ghost px-2.5 md:hidden" onClick={() => setOpen(!open)} aria-label="Menu">{open ? <X size={16} /> : <Menu size={16} />}</button>
          </div>
        </div>
        {open && (
          <nav className="flex flex-col gap-1 border-t border-slate-200 px-5 py-3 dark:border-ink-800 md:hidden">
            {[...NAV, { to: "/hackathon", label: "Hackathon", end: false }].map((n) => <NavLink key={n.to} to={n.to} end={n.end} className={link}>{n.label}</NavLink>)}
          </nav>
        )}
      </header>

      <main className="mx-auto w-full max-w-6xl flex-1 px-5 py-10 sm:px-8">{children}</main>

      <footer className="border-t border-slate-200 dark:border-ink-800">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2 px-5 py-6 text-xs muted sm:px-8">
          <span>{project.name} · {project.audience} · {project.region}</span>
          <span>Runs on AWS Lambda MicroVMs. Community project, not an official AWS service.</span>
        </div>
      </footer>
    </div>
  );
}
