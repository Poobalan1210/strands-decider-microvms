import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { AlertTriangle, ArrowRight, CheckCircle2, CircleDashed, ExternalLink, FileText, Github, PlayCircle, ShieldCheck, Sparkles } from "lucide-react";
import { Badge, Card, cx, sevTone, statusTone } from "../components/ui";
import { delta } from "../components/Metric";
import { STATUS_LABEL, chosen, project, repoFile, results, review, reviewRun, type Change, type Severity } from "../lib/data";

const SEV: Severity[] = ["Critical", "High", "Medium", "Low"];

function LinkButton({ href, icon, children }: { href: string; icon: ReactNode; children: ReactNode }) {
  return <a href={href} target="_blank" rel="noreferrer" className="btn-ghost">{icon}{children}<ExternalLink size={13} /></a>;
}

function Arrow() {
  return <ArrowRight size={18} className="shrink-0 text-slate-300 dark:text-ink-600" />;
}

function ChangeList({ items }: { items: Change[] }) {
  const findings = (round: 1 | 2) => (round === 1 ? review.findings1 : review.findings2);
  return (
    <ol className="space-y-4">
      {items.map((c) => (
        <li key={`${c.round}-${c.finding}`} className="flex gap-3">
          {c.status === "fixed" ? <CheckCircle2 size={20} className="mt-0.5 shrink-0 text-emerald-500" /> : <CircleDashed size={20} className="mt-0.5 shrink-0 text-brand-500" />}
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={sevTone(findings(c.round).find((f) => f.id === c.finding)?.severity ?? "Low")}>{c.finding}</Badge>
              <span className="font-semibold">{c.title}</span>
              {c.status !== "fixed" && <Badge tone={statusTone(c.status)}>{STATUS_LABEL[c.status]}</Badge>}
            </div>
            <p className="mt-1 text-sm muted">{c.detail}</p>
            <p className="mt-1 font-mono text-[11px] muted">{c.evidence}</p>
          </div>
        </li>
      ))}
    </ol>
  );
}

export default function ReviewOverview() {
  const before = review.severity.before, after = review.severity.after!;
  const totalBefore = SEV.reduce((n, s) => n + before[s], 0);
  const totalAfter = SEV.reduce((n, s) => n + after[s], 0);
  const round1 = review.changes.filter((c) => c.round === 1);
  const round2 = review.changes.filter((c) => c.round === 2);
  const open2 = review.findings2.filter((f) => f.status !== "fixed" && f.severity !== "Low");
  const lowOpen = review.findings2.filter((f) => f.status !== "fixed" && f.severity === "Low").length;

  return (
    <div className="space-y-8">
      {/* hero */}
      <section className="relative overflow-hidden rounded-3xl bg-ink-900 px-7 py-10 text-white sm:px-10">
        <div className="pointer-events-none absolute -right-20 -top-24 h-72 w-72 rounded-full bg-amber-400/25 blur-3xl" />
        <div className="relative">
          <Badge tone="brand"><ShieldCheck size={12} />{review.skill}</Badge>
          <h1 className="mt-5 max-w-3xl text-3xl font-extrabold tracking-tight sm:text-4xl">
            An AI agent reviewed {project.name} against <span className="text-amber-300">{review.bpsRead} best practices</span>, twice. Here is what changed, and what is still open.
          </h1>
          <p className="mt-4 max-w-3xl text-slate-300">
            Review 1 found {before.High} High findings. After the fixes, review 2 found {after.High}. Every fix below was checked in the AWS account, and the evidence is in the repository.
          </p>
          <div className="mt-6 max-w-3xl rounded-xl border border-white/10 bg-white/5 p-4">
            <div className="text-xs font-semibold uppercase tracking-wide text-slate-400">Prompt in {reviewRun.agent}</div>
            <p className="mt-1 font-mono text-[13px] text-slate-200">{reviewRun.prompt}</p>
          </div>
          <div className="mt-6 flex flex-wrap gap-2 [&_.btn-ghost]:border-white/15 [&_.btn-ghost]:bg-white/5 [&_.btn-ghost]:text-white">
            <Link to="/playground" className="btn bg-amber-400 text-ink-950 hover:bg-amber-300"><Sparkles size={16} />Try it live (no key needed)</Link>
            <LinkButton href={project.video} icon={<PlayCircle size={16} />}>Watch the video (2:46)</LinkButton>
            <LinkButton href={project.repo} icon={<Github size={16} />}>Code on GitHub</LinkButton>
            {reviewRun.reports.map((r) => <LinkButton key={r.path} href={repoFile(r.path)} icon={<FileText size={16} />}>{r.label}</LinkButton>)}
          </div>
        </div>
      </section>

      {/* findings before -> after */}
      <Card title="Findings: review 1 → review 2" subtitle={`Review 1 on ${review.date}, review 2 on ${review.rerun.date} after the first fixes. Review 2 also looked at the AWS account itself, so a few findings are new.`}>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
          {SEV.map((s) => (
            <div key={s} className="rounded-2xl border border-slate-200 p-4 dark:border-ink-700">
              <Badge tone={sevTone(s)}>{s}</Badge>
              <div className="mt-3 flex items-center gap-3">
                <div><div className="text-3xl font-bold">{before[s]}</div><div className="text-[11px] uppercase tracking-wide muted">review 1</div></div>
                <Arrow />
                <div><div className="text-3xl font-bold">{after[s]}</div><div className="text-[11px] uppercase tracking-wide muted">review 2</div></div>
              </div>
            </div>
          ))}
          <div className="rounded-2xl border border-amber-300/60 bg-amber-50 p-4 dark:border-amber-400/30 dark:bg-amber-400/10">
            <Badge tone="warn">Total</Badge>
            <div className="mt-3 flex items-center gap-3">
              <div><div className="text-3xl font-bold">{totalBefore}</div><div className="text-[11px] uppercase tracking-wide muted">review 1</div></div>
              <Arrow />
              <div><div className="text-3xl font-bold">{totalAfter}</div><div className="text-[11px] uppercase tracking-wide muted">review 2</div></div>
            </div>
          </div>
        </div>
        <p className="mt-4 text-sm muted">
          Across the six workload pillars (216 best practices), High-risk gaps went from 9 to 1 and practices fully in place from {review.totals.implemented} to {review.rerun.totals?.implemented}.
        </p>
      </Card>

      <div className="grid gap-6 lg:grid-cols-[1.25fr_1fr]">
        <div className="space-y-6">
          <Card title="Fixed after review 1" subtitle="High findings first; each one was checked in the account.">
            <ChangeList items={round1} />
          </Card>
          <Card title="Fixed after review 2" subtitle="Review 2's own numbering. Partly fixed items say what is left.">
            <ChangeList items={round2} />
            <Link to="/review/findings" className="btn-ghost mt-6">All {review.findings1.length + review.findings2.length} findings and their status <ArrowRight size={15} /></Link>
          </Card>
        </div>

        <div className="space-y-6">
          {/* headline numbers of the fix */}
          <Card title="The headline fix, measured" subtitle={`${chosen.recommendation.finding} · ${chosen.recommendation.id}: fp32 → bf16`}>
            <div className="grid grid-cols-2 gap-3">
              {results.metrics.map((m) => {
                const d = delta(m);
                return (
                  <div key={m.key} className="rounded-xl bg-slate-50 p-4 dark:bg-ink-800/60">
                    <div className="text-xs font-semibold uppercase tracking-wide muted">{m.label}</div>
                    <div className={cx("mt-1 text-3xl font-extrabold", d ? (d.better ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600") : "text-slate-300")}>
                      {d ? `${d.pct > 0 ? "+" : ""}${d.pct.toFixed(0)}%` : "–"}
                    </div>
                  </div>
                );
              })}
            </div>
            <p className="mt-3 text-xs muted">Median of 3 load-test runs each; answers unchanged. The fix page has the caveats and what the change uncovered.</p>
            <Link to="/review/fix" className="btn-ghost mt-4">How we did it <ArrowRight size={15} /></Link>
          </Card>

          {/* still open */}
          <Card title={<span className="flex items-center gap-2"><AlertTriangle size={18} className="text-amber-500" />Still open</span>}
                subtitle={`From review 2, as of ${review.statusDate}. Plus ${lowOpen} Low findings not yet fully fixed.`}>
            <ul className="space-y-2.5">
              {open2.map((f) => (
                <li key={f.id} className="flex gap-2 text-sm">
                  <Badge tone={sevTone(f.severity)}>{f.id}</Badge>
                  <span className="flex-1">{f.title}{f.status === "in-progress" && <span className="muted"> (partly fixed)</span>}</span>
                </li>
              ))}
            </ul>
            <p className="mt-4 text-xs muted">The one High (H1) is about the AWS account, not the code: the administrator signs in without MFA. Only the account owner can fix it.</p>
          </Card>
        </div>
      </div>

      {/* pillar scores before -> after */}
      <Card title="Pillar scores" subtitle="Scored 1-5 by the review: review 1 in grey, the gain in review 2 in green.">
        <div className="space-y-3">
          {review.pillars.map((p) => (
            <div key={p.name} className="grid grid-cols-[1fr_auto] items-center gap-4 sm:grid-cols-[200px_1fr_120px]">
              <span className="text-sm font-medium">{p.name}</span>
              <div className="hidden gap-1 sm:flex">{[1, 2, 3, 4, 5].map((i) => (
                <span key={i} className={cx("h-2.5 flex-1 rounded-full",
                  i <= p.score ? "bg-slate-400 dark:bg-slate-500" : p.scoreAfter != null && i <= p.scoreAfter ? "bg-emerald-500" : "bg-slate-100 dark:bg-ink-700")} />
              ))}</div>
              <span className="text-right font-mono text-sm">{p.score} <span className="muted">→</span> {p.scoreAfter}</span>
            </div>
          ))}
        </div>
        <p className="mt-4 text-xs muted">Overall maturity stayed at {review.maturity} of 5. In review 2's words, what remains is the operating layer around the workload: human access, audit and detection, and a deploy path that still runs by hand.</p>
      </Card>
    </div>
  );
}
