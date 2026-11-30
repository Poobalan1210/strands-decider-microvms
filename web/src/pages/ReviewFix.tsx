import { CheckCircle2, ExternalLink, FileCode2, FileText, Quote, Search } from "lucide-react";
import { Badge, Card, PageHeader } from "../components/ui";
import { MetricRow } from "../components/Metric";
import { chosen, repoFile, results } from "../lib/data";

const EVIDENCE = [
  { label: "fp32 load tests (before)", path: "review/baseline.txt" },
  { label: "bf16 load tests (after)", path: "review/after.txt" },
  { label: "Noisy-neighbour test", path: "review/fairness.txt" },
  { label: "Every fix, step by step", path: "review/fixes.md" },
  { label: "Review 1 report", path: "review/before.md" },
  { label: "Review 2 report", path: "review/after.md" },
  { label: "Evidence ledger (one row per best practice)", path: "aws-well-architected-review-ledger/index.md" },
];

export default function ReviewFix() {
  const measured = results.metrics.some((m) => m.before != null && m.after != null);
  return (
    <div className="space-y-8">
      <PageHeader eyebrow={`${chosen.recommendation.finding} · ${chosen.recommendation.id}`} title="The fix: serve the model in bf16">
        The review's top performance finding, implemented and measured before and after with the same load test.
      </PageHeader>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="What the review found">
          <div className="flex flex-wrap items-center gap-2"><Badge tone="bad">{chosen.recommendation.finding}</Badge><code className="text-xs">{chosen.recommendation.id}</code></div>
          <h3 className="mt-3 text-lg font-semibold">{chosen.recommendation.title}</h3>
          <p className="mt-2 text-sm muted">The 2B model was held in 32-bit floats (fp32), about 9 GB, on MicroVMs with a 4 GB billed baseline. Memory above the baseline is billed while in use, and Graviton3/4 support bf16 natively.</p>
          <blockquote className="mt-4 flex gap-2 rounded-xl bg-slate-50 p-4 text-sm italic dark:bg-ink-800/60"><Quote size={16} className="shrink-0 text-slate-400" />“{chosen.recommendation.quote}”</blockquote>
          <p className="mt-1 text-xs muted">Anti-pattern quoted by the review from the {chosen.recommendation.id} page.</p>
        </Card>
        <Card title="Why we chose this one">
          <ul className="space-y-3 text-sm">
            {chosen.why.map((w) => <li key={w} className="flex gap-2"><CheckCircle2 size={17} className="mt-0.5 shrink-0 text-emerald-500" />{w}</li>)}
          </ul>
        </Card>
      </div>

      <Card title="What we changed" subtitle="Measurements first, then the one-line fix.">
        <div className="space-y-3">
          {chosen.changes.map((c) => (
            <div key={c.file} className="flex gap-3 text-sm"><FileCode2 size={17} className="mt-0.5 shrink-0 text-brand-500" /><div><code className="font-semibold">{c.file}</code><div className="muted">{c.what}</div></div></div>
          ))}
        </div>
        <pre className="code mt-5"><span className="text-slate-400"># microvm/Dockerfile</span>{"\n"}<span className="text-rose-300">- ENV DECIDER_PRECISION=fp32</span>{"\n"}<span className="text-emerald-300">+ ENV DECIDER_PRECISION=bf16</span></pre>
      </Card>

      <Card title="Before and after" subtitle={results.method}
            action={measured ? <Badge tone="good"><CheckCircle2 size={12} />Measured</Badge> : <Badge tone="warn">Measurement in progress</Badge>}>
        {results.metrics.map((m) => <MetricRow key={m.key} m={m} />)}
        {measured && results.caveats.length > 0 && (
          <div className="mt-4 rounded-xl bg-slate-50 p-4 dark:bg-ink-800/60">
            <div className="mb-2 text-xs font-semibold uppercase tracking-wide muted">Read this before quoting the numbers</div>
            <ul className="list-disc space-y-1.5 pl-5 text-sm muted">{results.caveats.map((c) => <li key={c}>{c}</li>)}</ul>
          </div>
        )}
        <div className="mt-4">
          <div className="mb-2 text-xs font-semibold uppercase tracking-wide muted">Check the numbers yourself: raw output in the repository</div>
          <div className="flex flex-wrap gap-2">
            {EVIDENCE.map((e) => (
              <a key={e.path} href={repoFile(e.path)} target="_blank" rel="noreferrer" className="btn-ghost text-xs"><FileText size={14} />{e.label}<ExternalLink size={12} /></a>
            ))}
          </div>
        </div>
      </Card>

      <Card title={<span className="flex items-center gap-2"><Search size={18} className="text-amber-500" />What the fix uncovered</span>}
            subtitle="bf16 solved the memory problem and exposed a subtler one. Told as it happened; review/fixes.md has every measurement.">
        <ol className="relative ml-2.5 space-y-5 border-l border-slate-200 pl-6 dark:border-ink-700">
          {chosen.aftermath.map((a, i) => (
            <li key={a.title} className="relative">
              <span className="absolute -left-[35px] flex h-5 w-5 items-center justify-center rounded-full bg-amber-400 text-[11px] font-bold text-ink-950">{i + 1}</span>
              <div className="font-semibold">{a.title}</div>
              <p className="mt-1 text-sm muted">{a.text}</p>
            </li>
          ))}
        </ol>
      </Card>
    </div>
  );
}
