import { useMemo, useState } from "react";
import { ChevronDown, ClipboardCheck, Layers, ShieldAlert, Trophy } from "lucide-react";
import { Badge, Card, Empty, PageHeader, Stat, cx, sevTone, statusTone } from "../components/ui";
import { review } from "../lib/data";

function Score({ n }: { n: number }) {
  return (
    <div className="flex items-center gap-2">
      <div className="flex gap-1">{[1, 2, 3, 4, 5].map((i) => <span key={i} className={cx("h-1.5 w-5 rounded-full", i <= n ? "bg-brand-500" : "bg-slate-200 dark:bg-ink-700")} />)}</div>
      <span className="text-xs muted">{n}/5</span>
    </div>
  );
}

export default function Review() {
  const [sev, setSev] = useState("");
  const [pillar, setPillar] = useState("");
  const [status, setStatus] = useState("");
  const [open, setOpen] = useState<string | null>("H4");
  const pillars = useMemo(() => [...new Set(review.findings.map((f) => f.pillar))], []);
  const list = review.findings.filter((f) => (!sev || f.severity === sev) && (!pillar || f.pillar === pillar) && (!status || f.status === status));
  const t = review.totals, s = review.severity.before;

  return (
    <div>
      <PageHeader eyebrow="Well-Architected review" title="What the agent found">
        The {review.skill} checked this project against every best practice in the AWS Well-Architected Framework, reading each one from the live AWS
        documentation and citing code evidence for every judgement.
      </PageHeader>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Best practices read" value={review.bpsRead} hint="6 pillars + Cloud Foundations" icon={<ClipboardCheck size={18} />} />
        <Stat label="High findings" value={s.High} hint={`${s.Critical} Critical · ${s.Medium} Medium · ${s.Low} Low`} icon={<ShieldAlert size={18} />} />
        <Stat label="Already in place" value={t.implemented} hint={`${t.partial} partly · ${t.notImplemented} not yet`} icon={<Layers size={18} />} />
        <Stat label="Overall maturity" value={`${review.maturity} / 5`} hint={`reviewed ${review.date}`} icon={<Trophy size={18} />} />
      </div>

      <Card className="mt-6" title="Pillar scorecard" subtitle="The six pillars of the Well-Architected Framework, scored 1-5 by the review.">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="text-left text-xs uppercase tracking-wide muted">{["Pillar", "Score", "Strength", "Main gap"].map((h) => <th key={h} className="border-b border-slate-200 px-3 py-2 dark:border-ink-700">{h}</th>)}</tr></thead>
            <tbody>
              {review.pillars.map((p) => (
                <tr key={p.name} className="border-b border-slate-100 align-top dark:border-ink-800">
                  <td className="px-3 py-3 font-semibold">{p.name}</td><td className="px-3 py-3"><Score n={p.score} /></td>
                  <td className="px-3 py-3 muted">{p.strength}</td><td className="px-3 py-3 muted">{p.gap}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <Card className="mt-6" title="Findings" subtitle={`Click a finding to see what it means and how it is fixed. ${review.lowCount} Low findings are listed in review/before.md.`}
            action={
              <div className="flex flex-wrap gap-2">
                <select className="input w-auto py-1.5" value={sev} onChange={(e) => setSev(e.target.value)} aria-label="Severity"><option value="">All severities</option><option>High</option><option>Medium</option></select>
                <select className="input w-auto py-1.5" value={pillar} onChange={(e) => setPillar(e.target.value)} aria-label="Pillar"><option value="">All pillars</option>{pillars.map((p) => <option key={p}>{p}</option>)}</select>
                <select className="input w-auto py-1.5" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status"><option value="">Any status</option><option value="open">Open</option><option value="in-progress">In progress</option><option value="fixed">Fixed</option></select>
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
                    <span className="flex-1 text-sm font-medium">{f.title}</span>
                    <span className="hidden text-xs muted sm:inline">{f.pillar}</span>
                    <Badge tone={statusTone(f.status)}>{f.status.replace("-", " ")}</Badge>
                    <ChevronDown size={16} className={cx("shrink-0 transition", isOpen && "rotate-180")} />
                  </button>
                  {isOpen && (
                    <div className="mb-4 ml-1 space-y-2 rounded-xl bg-slate-50 p-4 text-sm dark:bg-ink-800/60">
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
