import { Link } from "react-router-dom";
import { ArrowRight, Braces, Gauge, Lock, MoonStar, PlayCircle, RefreshCw, Server, ShieldCheck, Zap } from "lucide-react";
import { Badge, Card } from "../components/ui";
import { project, review } from "../lib/data";

function Architecture() {
  const box = "rounded-xl border px-4 py-3 text-center text-sm";
  return (
    <div className="grid items-center gap-3 md:grid-cols-[1fr_auto_1fr_auto_1.4fr]">
      <div className={`${box} border-slate-200 bg-slate-50 dark:border-ink-600 dark:bg-ink-800`}>
        <div className="font-semibold">Your app</div><div className="text-xs muted">HTTPS + API key</div>
      </div>
      <ArrowRight className="mx-auto rotate-90 text-slate-400 md:rotate-0" size={18} />
      <div className={`${box} border-brand-300 bg-brand-50 dark:border-brand-500/40 dark:bg-brand-500/10`}>
        <div className="font-semibold">Router Lambda</div><div className="text-xs muted">checks key · picks a VM</div>
        <div className="mt-2 rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs dark:border-ink-600 dark:bg-ink-900">DynamoDB: keys, pool, leases</div>
      </div>
      <ArrowRight className="mx-auto rotate-90 text-slate-400 md:rotate-0" size={18} />
      <div className={`${box} border-slate-200 bg-slate-50 dark:border-ink-600 dark:bg-ink-800`}>
        <div className="font-semibold">MicroVM pool · Graviton</div>
        <div className="mt-2 grid grid-cols-2 gap-2 text-xs">
          <div className="rounded-lg border border-brand-400 bg-white px-2 py-2 dark:bg-ink-900">base VM<br /><span className="muted">model in memory</span></div>
          <div className="rounded-lg border border-dashed border-slate-300 bg-white px-2 py-2 dark:border-ink-600 dark:bg-ink-900">burst VM<br /><span className="muted">on demand</span></div>
        </div>
      </div>
    </div>
  );
}

const FEATURES = [
  { icon: Braces, title: "Typed answers", text: "Yes/no, pick one, or rate on a scale. Every answer comes with a probability or confidence." },
  { icon: Zap, title: "Many questions, one call", text: "Ask everything about a text in a single request; the model reads it once." },
  { icon: Lock, title: "Your text isn't stored", text: "Requests are processed in memory. Only status, timing and your key's label are logged." },
  { icon: Gauge, title: "Fair, shared capacity", text: "Each key may run 2 requests at once, so one busy app cannot starve the others. The pool scales on demand and suspends when idle." },
];

export default function Home() {
  const s = review.severity.before, s2 = review.severity.after;
  return (
    <div className="space-y-10">
      <section className="relative overflow-hidden rounded-3xl bg-ink-900 px-7 py-14 text-white sm:px-12">
        <div className="pointer-events-none absolute -right-24 -top-24 h-80 w-80 rounded-full bg-brand-600/40 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-32 left-1/3 h-72 w-72 rounded-full bg-amber-400/20 blur-3xl" />
        <div className="relative max-w-3xl">
          <Badge tone="warn"><Server size={12} /> A hosted provider for Strands Decider models</Badge>
          <h1 className="mt-5 text-3xl font-extrabold tracking-tight sm:text-5xl">
            Ask typed questions about any text. <span className="text-amber-300">Get calibrated answers.</span>
          </h1>
          <p className="mt-4 text-lg text-slate-300">
            Strands Decider models had no hosted provider: to use one, you had to run the model yourself. So we built one.{" "}
            {project.name} is a shared endpoint your apps can call. Send a support message, a review or a form answer,
            ask what you need to know, and act on the answers automatically.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Link to="/playground" className="btn bg-amber-400 text-ink-950 hover:bg-amber-300">Try it now <ArrowRight size={16} /></Link>
            <Link to="/docs" className="btn border border-white/20 text-white hover:bg-white/10">Read the docs</Link>
            <a href={project.video} target="_blank" rel="noreferrer" className="btn border border-white/20 text-white hover:bg-white/10"><PlayCircle size={16} />Watch the video</a>
          </div>
          <div className="mt-8 rounded-xl border border-white/10 bg-white/5 p-4 font-mono text-[13px] text-slate-200">
            <span className="text-slate-400">"Help! My payouts have been failing for 3 days!"</span><br />
            → urgent: <span className="text-emerald-300">yes</span> · team: <span className="text-amber-300">billing</span> · frustration: <span className="text-rose-300">frustrated</span>
          </div>
        </div>
      </section>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {FEATURES.map((f) => (
          <div key={f.title} className="card p-5">
            <f.icon size={20} className="text-brand-500 dark:text-brand-300" />
            <div className="mt-3 font-semibold">{f.title}</div>
            <p className="mt-1 text-sm muted">{f.text}</p>
          </div>
        ))}
      </div>

      <Card title="How it works" subtitle="Three serverless pieces. Nothing runs, or bills compute, while nobody is asking.">
        <Architecture />
        <ul className="mt-6 grid gap-3 text-sm sm:grid-cols-3">
          <li className="flex gap-2"><Zap size={16} className="mt-0.5 shrink-0 text-amber-500" />MicroVMs resume from a snapshot with the model already loaded.</li>
          <li className="flex gap-2"><MoonStar size={16} className="mt-0.5 shrink-0 text-amber-500" />Idle MicroVMs suspend, so there is no compute bill while quiet.</li>
          <li className="flex gap-2"><RefreshCw size={16} className="mt-0.5 shrink-0 text-amber-500" />Every 5 minutes a check replaces retiring or failed MicroVMs.</li>
        </ul>
      </Card>

      <Link to="/review" className="group flex flex-wrap items-center gap-4 rounded-2xl border border-amber-300/60 bg-amber-50 px-6 py-5 transition hover:border-amber-400 dark:border-amber-400/30 dark:bg-amber-400/10">
        <ShieldCheck className="text-amber-500" size={26} />
        <div className="flex-1">
          <div className="font-semibold">Reviewed by an AI agent, then improved</div>
          <div className="text-sm muted">The AWS Agent Toolkit Well-Architected Review skill read {review.bpsRead} best practices, twice. High findings went from {s.High} to {s2?.High}. See every finding, what we fixed, the measured before and after, and what is still open.</div>
        </div>
        <span className="inline-flex items-center gap-1 text-sm font-semibold text-amber-700 dark:text-amber-300">See the review <ArrowRight size={16} className="transition group-hover:translate-x-0.5" /></span>
      </Link>
    </div>
  );
}
