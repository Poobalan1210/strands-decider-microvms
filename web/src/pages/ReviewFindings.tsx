import { useMemo, useState } from "react";
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { ChevronDown, ExternalLink } from "lucide-react";
import { Badge, Card, Empty, PageHeader, Stat, cx, sevTone, statusTone } from "../components/ui";
import { STATUS_LABEL, repoFile, review, type Finding, type Severity } from "../lib/data";

const SEV: Severity[] = ["Critical", "High", "Medium", "Low"];

const ROUNDS = {
  2: { label: "Review 2 (current)", date: review.rerun.date, report: "review/after.md", list: review.findings2,
       blurb: "The re-run after the first fixes. It also looked at the AWS account, so some findings are new. This is the list that matters now." },
  1: { label: "Review 1", date: review.date, report: "review/before.md", list: review.findings1,
       blurb: "The first review, and what has happened to each finding since." },
} as const;

export default function ReviewFindings() {
  const [round, setRound] = useState<1 | 2>(2);
  const [sev, setSev] = useState("");
  const [pillar, setPillar] = useState("");
  const [status, setStatus] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const r = ROUNDS[round];
  const all: Finding[] = r.list;
  const pillars = useMemo(() => [...new Set(all.map((f) => f.pillar))], [all]);
  const list = all.filter((f) => (!sev || f.severity === sev) && (!pillar || f.pillar === pillar) && (!status || f.status === status));
  const chart = SEV.map((s) => ({ severity: s, "Review 1": review.severity.before[s], "Review 2": review.severity.after?.[s] ?? null }));
  const count = (st: string) => all.filter((f) => f.status === st).length;
  const t = review.totals, t2 = review.rerun.totals!;

  const pick = (n: 1 | 2) => { setRound(n); setPillar(""); setOpen(null); };

  return (
    <div>
      <PageHeader eyebrow="Well-Architected Review" title="Every finding, and where it stands">
        The review read each best practice from the live AWS documentation and judged it against this project's code and account, citing file and line evidence.
        Every finding from both runs is listed here, Low ones included, with its status as of {review.statusDate}.
      </PageHeader>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Best practices read" value={review.bpsRead} hint="6 pillars + Cloud Foundations, each run" />
        <Stat label="Fully in place" value={`${t.implemented} → ${t2.implemented}`} hint="workload practices, review 1 → review 2" />
        <Stat label="High findings" value={`${review.severity.before.High} → ${review.severity.after?.High}`} hint="review 1 → review 2" />
        <Stat label="Overall maturity" value={`${review.maturity} → ${review.rerun.maturity}`} hint="out of 5, review 1 → review 2" />
      </div>

      <Card className="mt-6" title="Findings by severity" subtitle="Review 1 (review/before.md) vs review 2 after the first fixes (review/after.md).">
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
      </Card>

      <Card className="mt-6"
            title={
              <div className="flex flex-wrap gap-1 rounded-xl border border-slate-200 bg-slate-50 p-1 dark:border-ink-700 dark:bg-ink-900">
                {([2, 1] as const).map((n) => (
                  <button key={n} onClick={() => pick(n)} aria-pressed={round === n}
                    className={cx("rounded-lg px-3 py-1.5 text-sm font-semibold transition", round === n ? "bg-amber-400 text-ink-950 shadow-sm" : "muted hover:text-slate-900 dark:hover:text-white")}>
                    {ROUNDS[n].label} · {ROUNDS[n].list.length}
                  </button>
                ))}
              </div>
            }
            subtitle={
              <>
                {r.blurb} {count("fixed")} fixed · {count("in-progress")} partly fixed · {count("open")} open.{" "}
                <a className="inline-flex items-center gap-1 underline" href={repoFile(r.report)} target="_blank" rel="noreferrer">Full report ({r.date}) <ExternalLink size={12} /></a>
              </>
            }
            action={
              <div className="flex flex-wrap justify-end gap-2">
                <select className="input w-auto py-1.5" value={sev} onChange={(e) => setSev(e.target.value)} aria-label="Severity"><option value="">All severities</option><option>High</option><option>Medium</option><option>Low</option></select>
                <select className="input w-auto py-1.5" value={pillar} onChange={(e) => setPillar(e.target.value)} aria-label="Pillar"><option value="">All pillars</option>{pillars.map((p) => <option key={p}>{p}</option>)}</select>
                <select className="input w-auto py-1.5" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status"><option value="">Any status</option><option value="fixed">Fixed</option><option value="in-progress">Partly fixed</option><option value="open">Open</option></select>
              </div>
            }>
        {list.length === 0 ? <Empty>No findings match these filters.</Empty> : (
          <div className="divide-y divide-slate-100 dark:divide-ink-800">
            {list.map((f) => {
              const key = `${round}-${f.id}`;
              const isOpen = open === key;
              return (
                <div key={key}>
                  <button className="flex w-full items-center gap-3 py-3 text-left" onClick={() => setOpen(isOpen ? null : key)} aria-expanded={isOpen}>
                    <Badge tone={sevTone(f.severity)}>{f.id}</Badge>
                    <span className={cx("flex-1 text-sm font-medium", f.status === "fixed" && "text-slate-500 line-through decoration-emerald-500/60 dark:text-slate-400")}>{f.title}</span>
                    <span className="hidden text-xs muted lg:inline">{f.pillar}</span>
                    <Badge tone={statusTone(f.status)}>{STATUS_LABEL[f.status]}</Badge>
                    <ChevronDown size={16} className={cx("shrink-0 transition", isOpen && "rotate-180")} />
                  </button>
                  {isOpen && (
                    <div className="mb-4 space-y-2 rounded-xl bg-slate-50 p-4 text-sm dark:bg-ink-800/60">
                      {f.what && <p><b>What it means.</b> <span className="muted">{f.what}</span></p>}
                      <p><b>Recommended fix.</b> <span className="muted">{f.fix}</span></p>
                      {f.note && <p><b>{f.status === "fixed" ? "What we did." : f.status === "in-progress" ? "Done so far." : "Status."}</b> <span className="muted">{f.note}</span></p>}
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
