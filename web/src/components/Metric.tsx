import type { ReactNode } from "react";
import { results, type Metric } from "../lib/data";
import { cx } from "./ui";

export const fmtMetric = (m: Metric, v: number | null) =>
  v == null ? "pending" : (m.prefix ? m.unit : "") + v.toLocaleString(undefined, { minimumFractionDigits: m.digits, maximumFractionDigits: m.digits }) + (m.prefix ? "" : ` ${m.unit}`);

export function delta(m: Metric): { pct: number; better: boolean } | null {
  if (m.before == null || m.after == null || m.before === 0) return null;
  const pct = ((m.after - m.before) / m.before) * 100;
  return { pct, better: m.lowerIsBetter ? pct < 0 : pct > 0 };
}

export function MetricRow({ m }: { m: Metric }) {
  const max = Math.max(m.before ?? 0, m.after ?? 0) || 1;
  const d = delta(m);
  const line = (label: string, v: number | null, cls: string): ReactNode => (
    <div className="grid grid-cols-[52px_1fr_110px] items-center gap-3 text-sm">
      <span className="muted">{label}</span>
      <div className="h-3 overflow-hidden rounded-full bg-slate-100 dark:bg-ink-700"><div className={cx("h-full rounded-full transition-all duration-700", cls)} style={{ width: `${((v ?? 0) / max) * 100}%` }} /></div>
      <span className={cx("text-right font-mono", v == null && "muted")}>{fmtMetric(m, v)}</span>
    </div>
  );
  return (
    <div className="grid gap-4 border-b border-slate-100 py-5 last:border-0 dark:border-ink-800 md:grid-cols-[240px_1fr]">
      <div>
        <div className="flex items-center gap-3"><span className="font-semibold">{m.label}</span>
          {d && <span className={cx("text-lg font-bold", d.better ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400")}>{d.pct > 0 ? "+" : ""}{d.pct.toFixed(0)}%</span>}
        </div>
        <p className="mt-1 text-xs muted">{m.help}</p>
      </div>
      <div className="space-y-2">{line(results.beforeLabel, m.before, "bg-slate-400 dark:bg-slate-500")}{line(results.afterLabel, m.after, "bg-brand-500")}</div>
    </div>
  );
}
