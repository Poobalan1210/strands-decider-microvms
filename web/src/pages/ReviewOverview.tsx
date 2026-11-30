import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, CheckCircle2, CircleDashed, ExternalLink, Github, PlayCircle, ShieldCheck, Trophy } from "lucide-react";
import { Badge, Card, cx, sevTone } from "../components/ui";
import { delta } from "../components/Metric";
import { hackathon, project, results, review, type Severity } from "../lib/data";

const SEV: Severity[] = ["Critical", "High", "Medium", "Low"];

function LinkButton({ href, icon, children }: { href: string; icon: ReactNode; children: ReactNode }) {
  if (!href) return <span className="btn-ghost cursor-default opacity-60">{icon}{children}<span className="text-xs font-normal">(coming soon)</span></span>;
  return <a href={href} target="_blank" rel="noreferrer" className="btn-ghost">{icon}{children}<ExternalLink size={13} /></a>;
}

// The "after" side of a count: the number once review 2 has run, otherwise a clear pending label.
function After({ value }: { value: number | null | undefined }) {
  return (
    <div>
      {value == null
        ? <div className="flex h-9 items-center"><span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-500 dark:bg-ink-700 dark:text-slate-400">pending</span></div>
        : <div className="text-3xl font-bold">{value}</div>}
      <div className="text-[11px] uppercase tracking-wide muted">after</div>
    </div>
  );
}

function Arrow() {
  return <ArrowRight size={18} className="shrink-0 text-slate-300 dark:text-ink-600" />;
}

export default function ReviewOverview() {
  const before = review.severity.before, after = review.severity.after;
  const totalBefore = SEV.reduce((n, s) => n + before[s], 0);
  const totalAfter = after ? SEV.reduce((n, s) => n + after[s], 0) : null;
  const fixed = review.changes.filter((c) => c.status === "fixed").length;

  return (
    <div className="space-y-8">
      {/* hero */}
      <section className="relative overflow-hidden rounded-3xl bg-ink-900 px-7 py-10 text-white sm:px-10">
        <div className="pointer-events-none absolute -right-20 -top-24 h-72 w-72 rounded-full bg-amber-400/25 blur-3xl" />
        <div className="relative">
          <div className="flex flex-wrap gap-2">
            <Badge tone="warn"><Trophy size={12} />{hackathon.host} · {hackathon.name}</Badge>
            <Badge tone="brand"><ShieldCheck size={12} />{review.skill}</Badge>
          </div>
          <h1 className="mt-5 max-w-3xl text-3xl font-extrabold tracking-tight sm:text-4xl">
            An AI agent reviewed {project.name} against <span className="text-amber-300">{review.bpsRead} best practices</span>. Here is what changed.
          </h1>
          <div className="mt-6 max-w-3xl rounded-xl border border-white/10 bg-white/5 p-4">
            <div className="text-xs font-semibold uppercase tracking-wide text-slate-400">Prompt in {hackathon.agent}</div>
            <p className="mt-1 font-mono text-[13px] text-slate-200">{hackathon.prompt}</p>
          </div>
          <div className="mt-6 flex flex-wrap gap-2 [&_.btn-ghost]:border-white/15 [&_.btn-ghost]:bg-white/5 [&_.btn-ghost]:text-white">
            <LinkButton href={hackathon.videoUrl} icon={<PlayCircle size={16} />}>3-minute video</LinkButton>
            <LinkButton href={hackathon.repoUrl || project.repo} icon={<Github size={16} />}>Code on GitHub</LinkButton>
            <LinkButton href={hackathon.url} icon={<Trophy size={16} />}>Hackathon page</LinkButton>
          </div>
        </div>
      </section>

      {/* findings before -> after */}
      <Card title="Findings: first review → re-run after the fix"
            subtitle={after ? `Review 1 on ${review.date} · review 2 on ${review.rerun.date}` : `Review 1 on ${review.date}. Review 2 runs after the fix; its numbers appear here when it is done.`}>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
          {SEV.map((s) => {
            const b = before[s], a = after?.[s];
            return (
              <div key={s} className="rounded-2xl border border-slate-200 p-4 dark:border-ink-700">
                <Badge tone={sevTone(s)}>{s}</Badge>
                <div className="mt-3 flex items-center gap-3">
                  <div><div className="text-3xl font-bold">{b}</div><div className="text-[11px] uppercase tracking-wide muted">before</div></div>
                  <Arrow />
                  <After value={a} />
                </div>
              </div>
            );
          })}
          <div className="rounded-2xl border border-amber-300/60 bg-amber-50 p-4 dark:border-amber-400/30 dark:bg-amber-400/10">
            <Badge tone="warn">Total</Badge>
            <div className="mt-3 flex items-center gap-3">
              <div><div className="text-3xl font-bold">{totalBefore}</div><div className="text-[11px] uppercase tracking-wide muted">before</div></div>
              <Arrow />
              <After value={totalAfter} />
            </div>
          </div>
        </div>
      </Card>

      <div className="grid gap-6 lg:grid-cols-[1.25fr_1fr]">
        {/* what changed */}
        <Card title="What changed because of the review" subtitle={`${fixed} finding${fixed === 1 ? "" : "s"} fixed so far, each tied to a review finding.`}>
          <ol className="space-y-4">
            {review.changes.map((c) => (
              <li key={c.finding} className="flex gap-3">
                {c.status === "fixed" ? <CheckCircle2 size={20} className="mt-0.5 shrink-0 text-emerald-500" /> : <CircleDashed size={20} className="mt-0.5 shrink-0 text-brand-500" />}
                <div>
                  <div className="flex flex-wrap items-center gap-2"><Badge tone={sevTone(review.findings.find((f) => f.id === c.finding)?.severity ?? "Low")}>{c.finding}</Badge><span className="font-semibold">{c.title}</span></div>
                  <p className="mt-1 text-sm muted">{c.detail}</p>
                  <p className="mt-1 font-mono text-[11px] muted">{c.evidence}</p>
                </div>
              </li>
            ))}
          </ol>
          <Link to="/review/findings" className="btn-ghost mt-6">All findings and their status <ArrowRight size={15} /></Link>
        </Card>

        {/* headline numbers of the fix */}
        <Card title="The headline fix, measured" subtitle={`${hackathon.recommendation.finding} · ${hackathon.recommendation.id}: fp32 → bf16`}>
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
          <p className="mt-3 text-xs muted">Median of 3 load-test runs each; answers unchanged. Caveats on the fix page.</p>
          <Link to="/review/fix" className="btn-ghost mt-4">How we did it <ArrowRight size={15} /></Link>
        </Card>
      </div>

      {/* pillar scores before -> after */}
      <Card title="Pillar scores" subtitle="Scored 1-5 by the review. The re-run fills the after column.">
        <div className="space-y-3">
          {review.pillars.map((p) => (
            <div key={p.name} className="grid grid-cols-[1fr_auto] items-center gap-4 sm:grid-cols-[200px_1fr_120px]">
              <span className="text-sm font-medium">{p.name}</span>
              <div className="hidden gap-1 sm:flex">{[1, 2, 3, 4, 5].map((i) => (
                <span key={i} className={cx("h-2.5 flex-1 rounded-full",
                  i <= p.score ? "bg-slate-400 dark:bg-slate-500" : p.scoreAfter != null && i <= p.scoreAfter ? "bg-emerald-500" : "bg-slate-100 dark:bg-ink-700")} />
              ))}</div>
              <span className="text-right font-mono text-sm">{p.score} <span className="muted">→</span> {p.scoreAfter ?? <span className="font-sans text-xs muted">pending</span>}</span>
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}
