import { useMemo, useState } from "react";
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { ChevronDown } from "lucide-react";
import { Badge, Card, Empty, PageHeader, Stat, cx, sevTone, statusTone } from "../components/ui";
import { review, type Severity } from "../lib/data";

const SEV: Severity[] = ["Critical", "High", "Medium", "Low"];

export default function ReviewFindings() {
  const [sev, setSev] = useState("");
  const [pillar, setPillar] = useState("");
  const [status, setStatus] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const pillars = useMemo(() => [...new Set(review.findings.map((f) => f.pillar))], []);
  const list = review.findings.filter((f) => (!sev || f.severity === sev) && (!pillar || f.pillar === pillar) && (!status || f.status === status));
  const chart = SEV.map((s) => ({ severity: s, "Review 1": review.severity.before[s], "Review 2": review.severity.after?.[s] ?? null }));
  const count = (st: string) => review.findings.filter((f) => f.status === st).length;
  const t = review.totals;

  return (
    <div>
      <PageHeader eyebrow="Well-Architected Review" title="Every finding, and where it stands">
        The review read each best practice from the live AWS documentation and judged it against this project's code, citing file and line evidence.
        These are its High and Medium findings; the {review.lowCount} Low ones are in review/before.md.
      </PageHeader>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Best practices read" value={review.bpsRead} hint="6 pillars + Cloud Foundations" />
        <Stat label="Already in place" value={t.implemented} hint={`${t.partial} partly · ${t.notImplemented} not yet`} />
        <Stat label="Fixed" value={count("fixed")} hint={`${count("in-progress")} in progress · ${count("open")} open`} />
        <Stat label="Overall maturity" value={review.rerun.maturity == null ? `${review.maturity} / 5` : `${review.maturity} → ${review.rerun.maturity}`}
              hint={review.rerun.maturity == null ? "first review; re-run pending" : "out of 5, before → after"} />
      </div>

      <Card className="mt-6" title="Findings by severity" subtitle="Review 1 (review/before.md) vs review 2 after the fix (review/after.md).">
        <div className="h-[230px]">
          <ResponsiveContainer>
            <BarChart data={chart} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 4" vertical={false} stroke="currentColor" className="text-slate-200 dark:text-ink-700" />
              <XAxis dataKey="severity" tick={{ fontSize: 12 }} stroke="currentColor" className="text-slate-400" />
              <YAxis allowDecimals={false} tick={{ fontSize: 12 }} stroke="currentColor" className="text-slate-400" />
              <Tooltip /><Legend />
              <Bar dataKey="Review 1" fill="#94a3b8" radius={[6, 6, 0, 0]} />
              <Bar dataKey="Review 2" fill="#f59e0b" radius={[6, 6, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
        {!review.severity.after && <p className="text-xs muted">Review 2 not run yet.</p>}
      </Card>

      <Card className="mt-6" title="Findings" subtitle="Click one for what it means and the fix."
            action={
              <div className="flex flex-wrap gap-2">
                <select className="input w-auto py-1.5" value={sev} onChange={(e) => setSev(e.target.value)} aria-label="Severity"><option value="">All severities</option><option>High</option><option>Medium</option></select>
                <select className="input w-auto py-1.5" value={pillar} onChange={(e) => setPillar(e.target.value)} aria-label="Pillar"><option value="">All pillars</option>{pillars.map((p) => <option key={p}>{p}</option>)}</select>
                <select className="input w-auto py-1.5" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status"><option value="">Any status</option><option value="fixed">Fixed</option><option value="in-progress">In progress</option><option value="open">Open</option></select>
              </div>
            }>
        {list.length === 0 ? <Empty>No findings match these filters.</Empty> : (
          <div className="divide-y divide-slate-100 dark:divide-ink-800">
            {list.map((f) => {
              const isOpen = open === f.id;
              return (
                <div key={f.id}>
                  <button className="flex w-full items-center gap-3 py-3 text-left" onClick={() => setOpen(isOpen ? null : f.id)} aria-expanded={isOpen}>
                    <Badge tone={sevTone(f.severity)}>{f.id}</Badge>
                    <span className={cx("flex-1 text-sm font-medium", f.status === "fixed" && "text-slate-500 line-through decoration-emerald-500/60 dark:text-slate-400")}>{f.title}</span>
                    <span className="hidden text-xs muted lg:inline">{f.pillar}</span>
                    <Badge tone={statusTone(f.status)}>{f.status.replace("-", " ")}</Badge>
                    <ChevronDown size={16} className={cx("shrink-0 transition", isOpen && "rotate-180")} />
                  </button>
                  {isOpen && (
                    <div className="mb-4 space-y-2 rounded-xl bg-slate-50 p-4 text-sm dark:bg-ink-800/60">
                      {f.what && <p><b>What it means.</b> <span className="muted">{f.what}</span></p>}
                      <p><b>Fix.</b> <span className="muted">{f.fix}</span></p>
                      <div className="flex flex-wrap gap-1.5 pt-1">{f.bps.map((b) => <code key={b} className="rounded-md bg-white px-1.5 py-0.5 text-xs dark:bg-ink-900">{b}</code>)}</div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </Card>
    </div>
  );
}
