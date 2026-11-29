import { useEffect, useState, type ReactNode } from "react";
import { NavLink, useLocation } from "react-router-dom";
import { ArrowLeftRight, BookOpen, Gauge, Home, LifeBuoy, Menu, Moon, PlayCircle, ShieldCheck, Sun, X } from "lucide-react";
import { useConnection } from "../lib/api";
import { project } from "../lib/data";
import { cx } from "./ui";

const NAV = [
  { to: "/", label: "Overview", icon: Home, end: true },
  { to: "/start", label: "Get started", icon: BookOpen },
  { to: "/playground", label: "Playground", icon: PlayCircle },
  { to: "/load-test", label: "Load test", icon: Gauge },
  { section: "Hackathon" },
  { to: "/results", label: "Before / After", icon: ArrowLeftRight },
  { to: "/review", label: "Well-Architected review", icon: ShieldCheck },
  { to: "/help", label: "Help & glossary", icon: LifeBuoy },
] as const;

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

function ConnectionPill() {
  const c = useConnection();
  const dot = c.state === "ok" ? "bg-emerald-500" : c.state === "bad" ? "bg-rose-500" : c.state === "saved" ? "bg-amber-400" : "bg-slate-400";
  return (
    <NavLink to="/start" className="inline-flex items-center gap-2 rounded-full border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-600 hover:border-brand-400 dark:border-ink-600 dark:bg-ink-800 dark:text-slate-300">
      <span className={cx("h-2 w-2 rounded-full", dot, c.state === "ok" && "animate-pulse")} />
      {c.note}
    </NavLink>
  );
}

export default function Layout({ children }: { children: ReactNode }) {
  const [dark, setDark] = useTheme();
  const [open, setOpen] = useState(false);
  const loc = useLocation();
  useEffect(() => { setOpen(false); window.scrollTo(0, 0); }, [loc.pathname]);

  return (
    <div className="min-h-screen lg:grid lg:grid-cols-[264px_1fr]">
      {/* sidebar */}
      <aside className={cx(
        "fixed inset-y-0 left-0 z-40 flex w-[264px] flex-col bg-ink-900 text-slate-300 transition-transform lg:sticky lg:top-0 lg:h-screen lg:translate-x-0",
        open ? "translate-x-0" : "-translate-x-full",
      )}>
        <div className="flex items-center gap-3 px-5 py-5">
          <div className="grid h-9 w-9 place-items-center rounded-xl bg-gradient-to-br from-brand-500 to-amber-400 font-extrabold text-white shadow-lg shadow-brand-600/30">D</div>
          <div>
            <div className="text-sm font-bold text-white">{project.name}</div>
            <div className="text-xs text-slate-400">Community endpoint</div>
          </div>
          <button className="ml-auto lg:hidden" onClick={() => setOpen(false)} aria-label="Close menu"><X size={18} /></button>
        </div>
        <nav className="flex-1 space-y-0.5 px-3">
          {NAV.map((n, i) =>
            "section" in n ? (
              <div key={i} className="px-3 pb-1.5 pt-5 text-[11px] font-semibold uppercase tracking-[.14em] text-slate-500">{n.section}</div>
            ) : (
              <NavLink key={n.to} to={n.to} end={"end" in n ? n.end : false}
                className={({ isActive }) => cx(
                  "flex items-center gap-3 rounded-lg px-3 py-2 text-sm transition",
                  isActive ? "bg-ink-700 text-white shadow-[inset_3px_0_0] shadow-amber-400" : "hover:bg-ink-800 hover:text-white",
                )}>
                <n.icon size={17} strokeWidth={1.8} />
                {n.label}
              </NavLink>
            ),
          )}
        </nav>
        <div className="m-3 rounded-xl border border-ink-700 bg-ink-800 p-4 text-xs text-slate-400">
          <div className="font-semibold text-slate-200">{project.audience}</div>
          Built on AWS Lambda MicroVMs · {project.region}
        </div>
      </aside>
      {open && <div className="fixed inset-0 z-30 bg-black/40 lg:hidden" onClick={() => setOpen(false)} />}

      {/* content */}
      <div className="min-w-0">
        <header className="sticky top-0 z-20 flex items-center gap-3 border-b border-slate-200 bg-slate-50/85 px-5 py-3 backdrop-blur dark:border-ink-800 dark:bg-ink-950/85 sm:px-8">
          <button className="btn-ghost px-2.5 lg:hidden" onClick={() => setOpen(true)} aria-label="Open menu"><Menu size={18} /></button>
          <div className="hidden text-sm font-medium muted md:block">{project.tagline}</div>
          <div className="text-sm font-bold md:hidden">{project.name}</div>
          <div className="ml-auto flex items-center gap-2">
            <ConnectionPill />
            <button className="btn-ghost px-2.5" onClick={() => setDark(!dark)} aria-label="Toggle theme">
              {dark ? <Sun size={16} /> : <Moon size={16} />}
            </button>
          </div>
        </header>
        <main className="mx-auto max-w-6xl px-5 py-10 sm:px-8">{children}</main>
        <footer className="mx-auto max-w-6xl px-5 pb-10 text-xs muted sm:px-8">
          {project.name} · reviewed with the Agent Toolkit Well-Architected Review skill · not an official AWS service
        </footer>
      </div>
    </div>
  );
}
