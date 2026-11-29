import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { CheckCircle2, FlaskConical, Search, Wrench } from "lucide-react";
import { Badge, Callout, Card, PageHeader, cx, sevTone } from "../components/ui";
import { results, review, type Metric, type Severity } from "../lib/data";

const fmt = (m: Metric, v: number | null) =>
  v == null ? "pending" : (m.prefix ? m.unit : "") + v.toLocaleString(undefined, { minimumFractionDigits: m.digits, maximumFractionDigits: m.digits }) + (m.prefix ? "" : ` ${m.unit}`);

function MetricRow({ m }: { m: Metric }) {
  const max = Math.max(m.before ?? 0, m.after ?? 0) || 1;
  let delta: JSX.Element | null = null;
  if (m.before != null && m.after != null && m.before !== 0) {
    const d = ((m.after - m.before) / m.before) * 100;
    const better = m.lowerIsBetter ? d < 0 : d > 0;
    delta = <span className={cx("text-lg font-bold", better ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400")}>{d > 0 ? "+" : ""}{d.toFixed(0)}%</span>;
  }
  const line = (label: string, v: number | null, cls: string) => (
    <div className="grid grid-cols-[52px_1fr_110px] items-center gap-3 text-sm">
      <span className="muted">{label}</span>
      <div className="h-3 overflow-hidden rounded-full bg-slate-100 dark:bg-ink-700"><div className={cx("h-full rounded-full transition-all duration-700", cls)} style={{ width: `${((v ?? 0) / max) * 100}%` }} /></div>
      <span className={cx("text-right font-mono", v == null && "muted")}>{fmt(m, v)}</span>
    </div>
  );
  return (
    <div className="grid gap-4 border-b border-slate-100 py-5 last:border-0 dark:border-ink-800 md:grid-cols-[240px_1fr]">
      <div><div className="flex items-center gap-3"><span className="font-semibold">{m.label}</span>{delta}</div><p className="mt-1 text-xs muted">{m.help}</p></div>
      <div className="space-y-2">{line(results.beforeLabel, m.before, "bg-slate-400 dark:bg-slate-500")}{line(results.afterLabel, m.after, "bg-brand-500")}</div>
    </div>
  );
}

export default function Results() {
  const measured = results.metrics.some((m) => m.before != null || m.after != null);
  const sev: Severity[] = ["Critical", "High", "Medium", "Low"];
  const chart = sev.map((s) => ({ severity: s, "First review": review.severity.before[s], "After fixes": review.severity.after?.[s] ?? null }));

  return (
    <div>
      <PageHeader eyebrow="Hackathon · Let the Agent Review you" title="One finding, fixed and measured">
        The Agent Toolkit Well-Architected Review skill read 261 best practices against this project. We picked the finding with the biggest effect on
        every user and measured it before and after with the same load test.
      </PageHeader>

      <div className="grid gap-4 md:grid-cols-3">
        <Card title={<span className="flex items-center gap-2"><Search size={18} className="text-rose-500" />Found</span>}>
          <p className="text-sm muted"><b className="text-slate-700 dark:text-slate-200">PERF02-BP03</b>, configure and right-size compute. The 2B model was held in 32-bit floats (fp32), about 9 GB, on a MicroVM whose billed baseline is 4 GB. Memory above the baseline is billed while in use.</p>
        </Card>
        <Card title={<span className="flex items-center gap-2"><Wrench size={18} className="text-brand-500" />Changed</span>}>
          <p className="text-sm muted">Serve the model in bf16, the format its weights ship in. Graviton3 and Graviton4 have native bf16 instructions. One setting in the image: <code className="rounded bg-slate-100 px-1 dark:bg-ink-700">DECIDER_PRECISION=bf16</code>.</p>
        </Card>
        <Card title={<span className="flex items-center gap-2"><FlaskConical size={18} className="text-emerald-500" />Proved</span>}>
          <p className="text-sm muted">Same load test, same settings, three runs each, before and after: latency, memory and estimated cost per 1,000 decisions. Then the review skill runs again.</p>
        </Card>
      </div>

      <Card className="mt-6" title="Measured results" subtitle={results.method}
            action={<Badge tone={measured ? "good" : "warn"}>{measured ? <><CheckCircle2 size={12} />Measured</> : "Measurement in progress"}</Badge>}>
        {!measured && <div className="mb-2"><Callout tone="warn">No numbers yet. Only measured values are shown here; they are added after the fp32 and bf16 load tests run.</Callout></div>}
        {results.metrics.map((m) => <MetricRow key={m.key} m={m} />)}
      </Card>

      <Card className="mt-6" title="Findings before and after" subtitle="From the skill's first run (review/before.md) and its re-run after the fixes (review/after.md).">
        <div className="grid gap-6 lg:grid-cols-[1fr_280px]">
          <div className="h-[260px]">
            <ResponsiveContainer>
              <BarChart data={chart} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 4" vertical={false} stroke="currentColor" className="text-slate-200 dark:text-ink-700" />
                <XAxis dataKey="severity" tick={{ fontSize: 12 }} stroke="currentColor" className="text-slate-400" />
                <YAxis allowDecimals={false} tick={{ fontSize: 12 }} stroke="currentColor" className="text-slate-400" />
                <Tooltip />
                <Legend />
                <Bar dataKey="First review" fill="#94a3b8" radius={[6, 6, 0, 0]} />
                <Bar dataKey="After fixes" fill="#6366f1" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
          <table className="text-sm">
            <thead><tr className="text-left text-xs uppercase tracking-wide muted"><th className="pb-2">Severity</th><th className="pb-2">First</th><th className="pb-2">After</th></tr></thead>
            <tbody>
              {sev.map((s) => (
                <tr key={s} className="border-t border-slate-100 dark:border-ink-800">
                  <td className="py-2"><Badge tone={sevTone(s)}>{s}</Badge></td>
                  <td className="py-2 font-mono">{review.severity.before[s]}</td>
                  <td className="py-2 font-mono">{review.severity.after ? review.severity.after[s] : <span className="font-sans text-xs muted">re-run pending</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
