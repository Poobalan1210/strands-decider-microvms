import { useEffect, useState, type ReactNode } from "react";
import { NavLink, useLocation } from "react-router-dom";
import { AppWindow, Menu, Moon, ShieldCheck, Sun, X } from "lucide-react";
import { useConnection } from "../lib/api";
import { project } from "../lib/data";
import Logo from "./Logo";
import { cx } from "./ui";

// The site has two parts: the app itself, and the Well-Architected review of it.
const PARTS = {
  app: {
    label: "App", icon: AppWindow, home: "/",
    links: [{ to: "/", label: "Home", end: true }, { to: "/docs", label: "Docs" }, { to: "/playground", label: "Playground" }],
  },
  review: {
    label: "Well-Architected Review", icon: ShieldCheck, home: "/review",
    links: [{ to: "/review", label: "Before & after", end: true }, { to: "/review/findings", label: "Findings" }, { to: "/review/fix", label: "The fix" }],
  },
} as const;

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
    <NavLink to="/docs" title={c.note} className="hidden items-center gap-2 rounded-full border border-slate-200 px-3 py-1.5 text-xs font-medium muted hover:border-brand-400 dark:border-ink-600 lg:inline-flex">
      <span className={cx("h-2 w-2 rounded-full", dot)} />{c.note}
    </NavLink>
  );
}

export default function Layout({ children }: { children: ReactNode }) {
  const [dark, setDark] = useTheme();
  const [open, setOpen] = useState(false);
  const loc = useLocation();
  const part = loc.pathname.startsWith("/review") ? "review" : "app";
  useEffect(() => { setOpen(false); window.scrollTo(0, 0); }, [loc.pathname]);

  const sub = ({ isActive }: { isActive: boolean }) =>
    cx("-mb-px border-b-2 px-1 py-3 text-sm font-medium transition",
      isActive ? (part === "review" ? "border-amber-400 text-slate-900 dark:text-white" : "border-brand-500 text-slate-900 dark:text-white")
               : "border-transparent text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white");

  return (
    <div className="flex min-h-screen flex-col">
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/90 backdrop-blur dark:border-ink-800 dark:bg-ink-950/90">
        <div className="mx-auto flex max-w-6xl items-center gap-4 px-5 pt-3 sm:px-8">
          <NavLink to="/" className="flex items-center gap-2.5">
            <Logo size={34} />
            <div className="leading-tight">
              <div className="font-bold">{project.name}</div>
              <div className="hidden text-[11px] muted sm:block">Shared decision model on Lambda MicroVMs</div>
            </div>
          </NavLink>

          {/* part switch */}
          <div className="ml-auto hidden rounded-xl border border-slate-200 bg-slate-50 p-1 dark:border-ink-700 dark:bg-ink-900 md:flex">
            {(Object.keys(PARTS) as (keyof typeof PARTS)[]).map((k) => {
              const p = PARTS[k];
              return (
                <NavLink key={k} to={p.home}
                  className={cx("flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-semibold transition",
                    part === k ? (k === "review" ? "bg-amber-400 text-ink-950 shadow-sm" : "bg-brand-600 text-white shadow-sm") : "muted hover:text-slate-900 dark:hover:text-white")}>
                  <p.icon size={15} />{p.label}
                </NavLink>
              );
            })}
          </div>

          <div className="ml-auto flex items-center gap-2 md:ml-0">
            <ConnectionDot />
            <button className="btn-ghost px-2.5" onClick={() => setDark(!dark)} aria-label="Toggle theme">{dark ? <Sun size={16} /> : <Moon size={16} />}</button>
            <button className="btn-ghost px-2.5 md:hidden" onClick={() => setOpen(!open)} aria-label="Menu">{open ? <X size={16} /> : <Menu size={16} />}</button>
          </div>
        </div>

        {/* sub navigation of the current part */}
        <div className="mx-auto hidden max-w-6xl gap-6 px-5 sm:px-8 md:flex">
          {PARTS[part].links.map((l) => <NavLink key={l.to} to={l.to} end={"end" in l ? l.end : false} className={sub}>{l.label}</NavLink>)}
        </div>

        {open && (
          <nav className="border-t border-slate-200 px-5 py-3 dark:border-ink-800 md:hidden">
            {(Object.keys(PARTS) as (keyof typeof PARTS)[]).map((k) => (
              <div key={k} className="mb-3">
                <div className="mb-1 text-xs font-semibold uppercase tracking-wide muted">{PARTS[k].label}</div>
                <div className="flex flex-col">
                  {PARTS[k].links.map((l) => (
                    <NavLink key={l.to} to={l.to} end={"end" in l ? l.end : false}
                      className={({ isActive }) => cx("rounded-lg px-2 py-1.5 text-sm", isActive ? "bg-slate-100 font-semibold dark:bg-ink-800" : "muted")}>{l.label}</NavLink>
                  ))}
                </div>
              </div>
            ))}
          </nav>
        )}
      </header>

      <main className="mx-auto w-full max-w-6xl flex-1 px-5 py-10 sm:px-8">{children}</main>

      <footer className="border-t border-slate-200 dark:border-ink-800">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-5 py-6 text-xs muted sm:px-8">
          <span className="flex items-center gap-2"><Logo size={18} />{project.name} · {project.audience} · {project.region}</span>
          <span>Community project on AWS Lambda MicroVMs, not an official AWS service.</span>
        </div>
      </footer>
    </div>
  );
}
