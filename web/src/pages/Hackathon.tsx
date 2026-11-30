import { useMemo, useState, type ReactNode } from "react";
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { CheckCircle2, ChevronDown, ExternalLink, FileCode2, Github, PlayCircle, Quote, Trophy } from "lucide-react";
import { Badge, Callout, Card, cx, sevTone, statusTone } from "../components/ui";
import { hackathon, project, results, review, type Metric, type Severity } from "../lib/data";

const SECTIONS = [
  ["built", "What we built"],
  ["found", "What the agent found"],
  ["chose", "The recommendation"],
  ["changed", "What we changed"],
  ["result", "Before and after"],
] as const;

function Section({ id, n, title, children }: { id: string; n: number; title: string; children: ReactNode }) {
  return (
    <section id={id} className="scroll-mt-24">
      <div className="mb-4 flex items-center gap-3">
        <span className="grid h-8 w-8 place-items-center rounded-full bg-brand-600 text-sm font-bold text-white">{n}</span>
        <h2 className="text-xl font-bold tracking-tight">{title}</h2>
      </div>
      {children}
    </section>
  );
}

const fmt = (m: Metric, v: number | null) =>
  v == null ? "pending" : (m.prefix ? m.unit : "") + v.toLocaleString(undefined, { minimumFractionDigits: m.digits, maximumFractionDigits: m.digits }) + (m.prefix ? "" : ` ${m.unit}`);

function MetricRow({ m }: { m: Metric }) {
  const max = Math.max(m.before ?? 0, m.after ?? 0) || 1;
  let delta: ReactNode = null;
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

function LinkButton({ href, icon, children }: { href: string; icon: ReactNode; children: ReactNode }) {
  if (!href) return <span className="btn-ghost cursor-default opacity-60">{icon}{children}<span className="text-xs font-normal">(coming soon)</span></span>;
  return <a href={href} target="_blank" rel="noreferrer" className="btn-ghost">{icon}{children}<ExternalLink size={13} /></a>;
}

function Findings() {
  const [open, setOpen] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const list = all ? review.findings : review.findings.filter((f) => f.severity === "High");
  return (
    <div>
      <div className="divide-y divide-slate-100 dark:divide-ink-800">
        {list.map((f) => {
          const isOpen = open === f.id;
          return (
            <div key={f.id}>
              <button className="flex w-full items-center gap-3 py-3 text-left" onClick={() => setOpen(isOpen ? null : f.id)} aria-expanded={isOpen}>
                <Badge tone={sevTone(f.severity)}>{f.id}</Badge>
                <span className="flex-1 text-sm font-medium">{f.title}</span>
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
      <button className="btn-ghost mt-3 text-xs" onClick={() => setAll(!all)}>{all ? "Show High findings only" : `Show all ${review.findings.length} High and Medium findings`}</button>
    </div>
  );
}

export default function Hackathon() {
  const s = review.severity.before;
  const measured = results.metrics.some((m) => m.before != null || m.after != null);
  const sev: Severity[] = ["Critical", "High", "Medium", "Low"];
  const chart = useMemo(() => sev.map((x) => ({ severity: x, "First review": review.severity.before[x], "After the fix": review.severity.after?.[x] ?? null })), []);

  return (
    <div>
      {/* header */}
      <div className="rounded-3xl border border-amber-300/50 bg-gradient-to-br from-amber-50 to-white p-8 dark:border-amber-400/20 dark:from-amber-400/10 dark:to-ink-900">
        <Badge tone="warn"><Trophy size={12} />{hackathon.host} hackathon · {hackathon.name}</Badge>
        <h1 className="mt-4 text-3xl font-extrabold tracking-tight sm:text-4xl">An AI agent reviewed our endpoint. We fixed its top performance finding and measured it.</h1>
        <p className="mt-3 max-w-3xl muted">
          We ran the Agent Toolkit Well-Architected Review skill in {hackathon.agent} on {project.name}, picked one recommendation,
          implemented it, and proved the before and after with the same load test.
        </p>
        <div className="mt-6 flex flex-wrap gap-2">
          <LinkButton href={hackathon.videoUrl} icon={<PlayCircle size={16} />}>Watch the 3-minute video</LinkButton>
          <LinkButton href={hackathon.repoUrl || project.repo} icon={<Github size={16} />}>Code on GitHub</LinkButton>
          <LinkButton href={hackathon.url} icon={<Trophy size={16} />}>Hackathon page</LinkButton>
        </div>
        <dl className="mt-8 grid gap-4 sm:grid-cols-4">
          {[["Best practices read", review.bpsRead], ["High findings", s.High], ["Finding fixed", hackathon.recommendation.id], ["Overall maturity", `${review.maturity} / 5`]].map(([k, v]) => (
            <div key={k as string}><dt className="text-xs font-semibold uppercase tracking-wide muted">{k}</dt><dd className="mt-1 text-2xl font-bold">{v}</dd></div>
          ))}
        </dl>
      </div>

      <div className="mt-10 grid gap-10 lg:grid-cols-[200px_1fr]">
        {/* contents */}
        <nav className="hidden lg:block">
          <div className="sticky top-24 space-y-1 text-sm">
            <div className="mb-2 text-xs font-semibold uppercase tracking-wide muted">On this page</div>
            {SECTIONS.map(([id, t], i) => (
              <a key={id} href={`#/hackathon`} onClick={(e) => { e.preventDefault(); document.getElementById(id)?.scrollIntoView({ behavior: "smooth" }); }}
                 className="block rounded-md px-2 py-1 muted hover:bg-slate-100 hover:text-slate-900 dark:hover:bg-ink-800 dark:hover:text-white">{i + 1}. {t}</a>
            ))}
          </div>
        </nav>

        <div className="min-w-0 space-y-14">
          <Section id="built" n={1} title="What we built">
            <Card>
              <p className="text-sm leading-relaxed">
                A free, shared endpoint for <b>{project.model}</b>, a decision model that answers typed questions (yes/no, pick one, rate on a scale)
                about any text. It serves {project.audience} builders who want a fast model without hosting one. A router Lambda checks API keys
                and spreads requests over a small pool of <b>AWS Lambda MicroVMs</b> on Graviton, which start from a snapshot with the model already
                loaded and suspend when idle. Region {project.region}.
              </p>
            </Card>
          </Section>

          <Section id="found" n={2} title="What the agent found">
            <div className="grid gap-6 lg:grid-cols-[1fr_1.2fr]">
              <Card title="The prompt" subtitle={`In ${hackathon.agent}, naming the skill so it runs the real review, not a lookalike.`}>
                <pre className="code whitespace-pre-wrap">{hackathon.prompt}</pre>
                <div className="mt-4 grid grid-cols-4 gap-2 text-center">
                  {sev.map((x) => (
                    <div key={x} className="rounded-xl border border-slate-200 py-3 dark:border-ink-700">
                      <div className="text-2xl font-bold">{s[x]}</div><div className="mt-1"><Badge tone={sevTone(x)}>{x}</Badge></div>
                    </div>
                  ))}
                </div>
                <p className="mt-3 text-xs muted">{review.bpsRead} best practices across 6 pillars and Cloud Foundations, each read from the live AWS docs, with code evidence for every judgement.</p>
              </Card>
              <Card title="Pillar scores" subtitle="Scored 1-5 by the review.">
                <div className="space-y-3">
                  {review.pillars.map((p) => (
                    <div key={p.name} className="grid grid-cols-[150px_1fr_30px] items-center gap-3 text-sm">
                      <span className="truncate font-medium">{p.name}</span>
                      <div className="flex gap-1">{[1, 2, 3, 4, 5].map((i) => <span key={i} className={cx("h-2 flex-1 rounded-full", i <= p.score ? "bg-brand-500" : "bg-slate-200 dark:bg-ink-700")} />)}</div>
                      <span className="text-right text-xs muted">{p.score}/5</span>
                    </div>
                  ))}
                </div>
              </Card>
            </div>
            <Card className="mt-6" title="Findings" subtitle={`Click one for what it means and the fix. ${review.lowCount} Low findings are in review/before.md.`}>
              <Findings />
            </Card>
          </Section>

          <Section id="chose" n={3} title="The recommendation we chose, and why">
            <div className="grid gap-6 lg:grid-cols-2">
              <Card>
                <div className="flex flex-wrap items-center gap-2"><Badge tone="bad">{hackathon.recommendation.finding}</Badge><code className="text-xs">{hackathon.recommendation.id}</code></div>
                <h3 className="mt-3 text-lg font-semibold">{hackathon.recommendation.title}</h3>
                <p className="mt-2 text-sm muted">The 2B model was held in 32-bit floats (fp32), about 9 GB, on MicroVMs with a 4 GB billed baseline. Memory above the baseline is billed while in use, and Graviton3/4 support bf16 natively.</p>
                <blockquote className="mt-4 flex gap-2 rounded-xl bg-slate-50 p-4 text-sm italic dark:bg-ink-800/60"><Quote size={16} className="shrink-0 text-slate-400" />“{hackathon.recommendation.quote}”</blockquote>
                <p className="mt-1 text-xs muted">Anti-pattern quoted by the review from the {hackathon.recommendation.id} page.</p>
              </Card>
              <Card title="Why this one">
                <ul className="space-y-3 text-sm">
                  {hackathon.why.map((w) => <li key={w} className="flex gap-2"><CheckCircle2 size={17} className="mt-0.5 shrink-0 text-emerald-500" />{w}</li>)}
                </ul>
              </Card>
            </div>
          </Section>

          <Section id="changed" n={4} title="What we changed">
            <Card>
              <div className="space-y-3">
                {hackathon.changes.map((c) => (
                  <div key={c.file} className="flex gap-3 text-sm"><FileCode2 size={17} className="mt-0.5 shrink-0 text-brand-500" /><div><code className="font-semibold">{c.file}</code><div className="muted">{c.what}</div></div></div>
                ))}
              </div>
              <pre className="code mt-5"><span className="text-slate-400"># microvm/Dockerfile</span>{"\n"}<span className="text-rose-300">- ENV DECIDER_PRECISION=fp32</span>{"\n"}<span className="text-emerald-300">+ ENV DECIDER_PRECISION=bf16</span></pre>
              <p className="mt-3 text-xs muted">We added the measurements first (memory, CPU time and cost per 1k decisions) and recorded the fp32 baseline, so the fix itself is one line.</p>
            </Card>
          </Section>

          <Section id="result" n={5} title="Before and after">
            <Card subtitle={results.method} action={<Badge tone={measured ? "good" : "warn"}>{measured ? <><CheckCircle2 size={12} />Measured</> : "Measurement in progress"}</Badge>}>
              {!measured && <div className="mb-2"><Callout tone="warn">Only measured values are shown here; they are added after the fp32 and bf16 load tests run.</Callout></div>}
              {results.metrics.map((m) => <MetricRow key={m.key} m={m} />)}
              {measured && results.caveats.length > 0 && (
                <div className="mt-4 rounded-xl bg-slate-50 p-4 dark:bg-ink-800/60">
                  <div className="mb-2 text-xs font-semibold uppercase tracking-wide muted">Read this before quoting the numbers</div>
                  <ul className="list-disc space-y-1.5 pl-5 text-sm muted">{results.caveats.map((c) => <li key={c}>{c}</li>)}</ul>
                </div>
              )}
            </Card>
            <Card className="mt-6" title="Findings: first review vs re-run" subtitle="From review/before.md and review/after.md.">
              <div className="h-[240px]">
                <ResponsiveContainer>
                  <BarChart data={chart} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 4" vertical={false} stroke="currentColor" className="text-slate-200 dark:text-ink-700" />
                    <XAxis dataKey="severity" tick={{ fontSize: 12 }} stroke="currentColor" className="text-slate-400" />
                    <YAxis allowDecimals={false} tick={{ fontSize: 12 }} stroke="currentColor" className="text-slate-400" />
                    <Tooltip /><Legend />
                    <Bar dataKey="First review" fill="#94a3b8" radius={[6, 6, 0, 0]} />
                    <Bar dataKey="After the fix" fill="#6366f1" radius={[6, 6, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
              {!review.severity.after && <p className="text-xs muted">Re-run pending: the second review fills the blue bars.</p>}
            </Card>
          </Section>
        </div>
      </div>
    </div>
  );
}
