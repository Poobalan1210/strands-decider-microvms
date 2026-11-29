import { Fragment, useState } from "react";
import { Link } from "react-router-dom";
import { Activity, ArrowRight, Cpu, Globe2, MessageSquareText, MoonStar, RefreshCw, Sparkles, Zap } from "lucide-react";
import { Badge, Card, Stat } from "../components/ui";
import { call, ApiError } from "../lib/api";
import { review } from "../lib/data";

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

export default function Home() {
  const [health, setHealth] = useState<{ ok: boolean; text: string; rows?: [string, string][] } | null>(null);
  const [busy, setBusy] = useState(false);
  const s = review.severity.before;

  const check = async () => {
    setBusy(true);
    try {
      const { data, ms } = await call<Record<string, unknown>>("/health");
      setHealth({ ok: true, text: `Healthy · ${Math.round(ms)} ms`, rows: Object.entries(data).slice(0, 6).map(([k, v]) => [k, typeof v === "object" ? JSON.stringify(v) : String(v)]) });
    } catch (e) {
      setHealth({ ok: false, text: (e as ApiError).message });
    } finally { setBusy(false); }
  };

  return (
    <div className="space-y-8">
      {/* hero */}
      <section className="relative overflow-hidden rounded-3xl bg-ink-900 px-7 py-12 text-white sm:px-12">
        <div className="pointer-events-none absolute -right-24 -top-24 h-80 w-80 rounded-full bg-brand-600/40 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-32 left-1/3 h-72 w-72 rounded-full bg-amber-400/20 blur-3xl" />
        <div className="relative max-w-3xl">
          <Badge tone="warn"><Sparkles size={12} /> Free for AWS User Group Madurai builders</Badge>
          <h1 className="mt-5 text-3xl font-extrabold tracking-tight sm:text-5xl">
            Ask typed questions about any text. <span className="text-amber-300">Get calibrated answers.</span>
          </h1>
          <p className="mt-4 text-lg text-slate-300">
            Send a support message, a review or a form answer, and ask yes/no, pick-one or rate-on-a-scale questions.
            One request returns every answer with a probability, so your app can act on it automatically.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Link to="/playground" className="btn bg-amber-400 text-ink-950 hover:bg-amber-300">Try it now <ArrowRight size={16} /></Link>
            <Link to="/start" className="btn border border-white/20 text-white hover:bg-white/10">Read the guide</Link>
          </div>
          <div className="mt-8 rounded-xl border border-white/10 bg-white/5 p-4 font-mono text-[13px] text-slate-200">
            <span className="text-slate-400">"Help! My payouts have been failing for 3 days!"</span><br />
            → urgent: <span className="text-emerald-300">yes</span> · team: <span className="text-amber-300">billing</span> · frustration: <span className="text-rose-300">frustrated</span>
          </div>
        </div>
      </section>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Model" value="2B params" hint="strands-decider-2B" icon={<Cpu size={18} />} />
        <Stat label="Question types" value="3" hint="yes/no · choice · score" icon={<MessageSquareText size={18} />} />
        <Stat label="Region" value="ap-south-1" hint="Mumbai, closest to Madurai" icon={<Globe2 size={18} />} />
        <Stat label="Idle cost" value="Storage only" hint="idle MicroVMs suspend" icon={<MoonStar size={18} />} />
      </div>

      <Card title="How it works" subtitle="Three serverless pieces. Nothing runs, or bills compute, while nobody is asking.">
        <Architecture />
        <ul className="mt-6 grid gap-3 text-sm sm:grid-cols-3">
          <li className="flex gap-2"><Zap size={16} className="mt-0.5 shrink-0 text-amber-500" />MicroVMs resume from a snapshot with the model already loaded.</li>
          <li className="flex gap-2"><MoonStar size={16} className="mt-0.5 shrink-0 text-amber-500" />Idle MicroVMs suspend, so there is no compute bill while quiet.</li>
          <li className="flex gap-2"><RefreshCw size={16} className="mt-0.5 shrink-0 text-amber-500" />Every 5 minutes a check replaces retiring or failed MicroVMs.</li>
        </ul>
      </Card>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="Status" subtitle="Calls GET /health through the router with your key.">
          <button className="btn-ghost" onClick={check} disabled={busy}><Activity size={16} />{busy ? "Checking…" : "Check now"}</button>
          {health && (
            <div className="mt-4 text-sm">
              <div className={health.ok ? "font-semibold text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"}>{health.text}</div>
              {health.rows && (
                <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
                  {health.rows.map(([k, v]) => <Fragment key={k}><dt className="muted">{k}</dt><dd className="truncate font-mono">{v}</dd></Fragment>)}
                </dl>
              )}
            </div>
          )}
        </Card>
        <Card title="The hackathon change" subtitle="The review found the model ran in fp32 (~9 GB). We move it to bf16 and measure the result.">
          <Link to="/results" className="btn-ghost">See before / after <ArrowRight size={16} /></Link>
        </Card>
        <Card title="Review at a glance" subtitle={`${review.bpsRead} best practices read: ${s.High} High, ${s.Medium} Medium, ${s.Low} Low, ${s.Critical} Critical.`}>
          <Link to="/review" className="btn-ghost">Open the review <ArrowRight size={16} /></Link>
        </Card>
      </div>
    </div>
  );
}
