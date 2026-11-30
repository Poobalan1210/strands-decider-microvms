import { useState } from "react";
import { Braces, LayoutGrid, Plus, RotateCcw, Send, Sparkles, Trash2 } from "lucide-react";
import { Badge, Bar, Callout, Card, Empty, PageHeader, cx } from "../components/ui";
import { ApiError, DEMO, connection, decide, hasDemo, useConnection, usingDemo, type Answer, type DecideResponse, type Question } from "../lib/api";
import { examples } from "../lib/data";
import LoadTest from "./LoadTest";

type Draft = { name: string; type: Question["type"]; instructions: string; criteria: string };

const DEFAULTS: Draft[] = [
  { name: "is_urgent", type: "noul", instructions: "Does this convey urgency?", criteria: "" },
  { name: "team", type: "choice", instructions: "Which team should handle this?", criteria: "billing, sales, retail" },
  { name: "frustration", type: "score", instructions: "How frustrated is the writer?", criteria: "calm, frustrated, depressed" },
];

function build(drafts: Draft[]): Record<string, Question> {
  const out: Record<string, Question> = {};
  for (const d of drafts) {
    const name = d.name.trim();
    if (!name) throw new Error("Every question needs a name.");
    if (out[name]) throw new Error(`Two questions are called "${name}".`);
    if (!d.instructions.trim()) throw new Error(`Question "${name}" needs its question text.`);
    const list = d.criteria.split(",").map((s) => s.trim()).filter(Boolean);
    if (d.type === "noul") out[name] = { type: "noul", instructions: d.instructions };
    else if (list.length < 2) throw new Error(`"${name}" needs at least 2 ${d.type === "choice" ? "options" : "levels"}.`);
    else if (d.type === "choice") out[name] = { type: "choice", instructions: d.instructions, criteria: Object.fromEntries(list.map((o) => [o, null])) };
    else out[name] = { type: "score", instructions: d.instructions, criteria: list };
  }
  if (!Object.keys(out).length) throw new Error("Add at least one question.");
  return out;
}

const pct = (v: number) => `${Math.round(v * 100)}%`;

function AnswerCard({ name, a, q }: { name: string; a: Answer; q?: Question }) {
  const head = (
    <div className="flex items-center justify-between gap-2">
      <div className="font-semibold">{name}</div>
      <Badge tone="brand">{a.type === "noul" ? "yes / no" : a.type}</Badge>
    </div>
  );
  const sub = q && <div className="mt-0.5 text-xs muted">{q.instructions}</div>;
  if (a.type === "noul") {
    const yes = a.noul >= 0.5;
    return (
      <div className="rounded-xl border border-slate-200 p-4 dark:border-ink-700">
        {head}{sub}
        <div className="mt-3 flex items-baseline gap-2"><span className={cx("text-2xl font-bold", yes ? "text-emerald-600 dark:text-emerald-400" : "text-slate-500")}>{yes ? "Yes" : "No"}</span><span className="text-sm muted">{pct(a.noul)} probability of yes</span></div>
        <div className="mt-2"><Bar value={a.noul} tone={yes ? "good" : "muted"} /></div>
      </div>
    );
  }
  if (a.type === "choice") {
    const opts = Object.entries(a.probabilities ?? {}).sort((x, y) => y[1] - x[1]);
    return (
      <div className="rounded-xl border border-slate-200 p-4 dark:border-ink-700">
        {head}{sub}
        <div className="mt-3 flex items-baseline gap-2"><span className="text-2xl font-bold">{a.choice}</span><span className="text-sm muted">{pct(a.confidence)} confident</span></div>
        <div className="mt-3 space-y-1.5">
          {opts.map(([o, p]) => (
            <div key={o} className="grid grid-cols-[100px_1fr_44px] items-center gap-2 text-xs"><span className="truncate">{o}</span><Bar value={p} tone={o === a.choice ? "brand" : "muted"} /><span className="text-right muted">{pct(p)}</span></div>
          ))}
        </div>
      </div>
    );
  }
  const levels = q && q.type === "score" ? q.criteria : Object.values(a.legend ?? {});
  const top = Math.max(1, levels.length - 1);
  const nearest = levels[Math.max(0, Math.min(levels.length - 1, Math.round(a.score)))] ?? a.score.toFixed(2);
  return (
    <div className="rounded-xl border border-slate-200 p-4 dark:border-ink-700">
      {head}{sub}
      <div className="mt-3 flex items-baseline gap-2"><span className="text-2xl font-bold capitalize">{nearest}</span><span className="text-sm muted">level {a.score.toFixed(2)} of {top} · {pct(a.confidence)} confident</span></div>
      <div className="mt-2"><Bar value={a.score / top} /></div>
      <div className="mt-1 flex justify-between text-xs muted">{levels.map((l) => <span key={l}>{l}</span>)}</div>
    </div>
  );
}

export default function Playground() {
  const [tab, setTab] = useState<"try" | "burst">("try");
  return (
    <div>
      <PageHeader eyebrow="Playground" title="Try the model">
        Ask questions about any text, or see how the shared endpoint behaves when many people call it at once. Nothing you type here is stored.
      </PageHeader>
      <div className="mb-6 inline-flex rounded-xl border border-slate-200 bg-white p-1 dark:border-ink-700 dark:bg-ink-900">
        {([["try", "Ask a question"], ["burst", "Burst test"]] as const).map(([k, l]) => (
          <button key={k} onClick={() => setTab(k)} className={cx("rounded-lg px-4 py-1.5 text-sm font-medium", tab === k ? "bg-brand-600 text-white" : "muted hover:text-slate-900 dark:hover:text-white")}>{l}</button>
        ))}
      </div>
      <DemoKey />
      {tab === "try" ? <Ask /> : <LoadTest />}
    </div>
  );
}

// One click to try the live endpoint without asking for a key (for judges and visitors).
function DemoKey() {
  const c = useConnection();
  if (!hasDemo()) return null;
  if (usingDemo()) {
    return (
      <div className="mb-6"><Callout tone="good" icon={<Sparkles size={16} />}>
        Using the public demo key on the live endpoint. It allows 2 requests at a time and expires on 2026-12-19.
        Press <b>Ask the model</b> below. The first answer after a quiet spell can take up to 25 s while a MicroVM wakes; then about 2 s.
      </Callout></div>
    );
  }
  return (
    <div className="mb-6 flex flex-wrap items-center gap-3 rounded-2xl border border-amber-300/60 bg-amber-50 px-5 py-4 dark:border-amber-400/30 dark:bg-amber-400/10">
      <Sparkles className="text-amber-500" size={20} />
      <div className="flex-1 text-sm"><b>No key? Try the live model now.</b> <span className="muted">Uses a public demo key: 2 requests at a time, valid until 2026-12-19.</span></div>
      <button className="btn bg-amber-400 text-ink-950 hover:bg-amber-300" onClick={() => connection.save(DEMO.url, DEMO.key)}>
        Use the demo key{c.state !== "none" ? " instead of mine" : ""}
      </button>
    </div>
  );
}

function Ask() {
  const [state, setState] = useState(examples[0]);
  const [drafts, setDrafts] = useState<Draft[]>(DEFAULTS);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [res, setRes] = useState<{ data: DecideResponse; ms: number; qs: Record<string, Question> } | null>(null);
  const [view, setView] = useState<"cards" | "json">("cards");

  const update = (i: number, patch: Partial<Draft>) => setDrafts(drafts.map((d, j) => (j === i ? { ...d, ...patch } : d)));
  const add = (type: Draft["type"]) =>
    setDrafts([...drafts, { name: `q${drafts.length + 1}`, type, instructions: "", criteria: type === "choice" ? "yes, no, maybe" : type === "score" ? "low, medium, high" : "" }]);

  const ask = async () => {
    setErr("");
    let qs: Record<string, Question>;
    try { qs = build(drafts); } catch (e) { setErr((e as Error).message); return; }
    setBusy(true);
    try { const r = await decide(state, qs); setRes({ ...r, qs }); }
    catch (e) { setErr((e as ApiError).message); }
    finally { setBusy(false); }
  };

  return (
    <div>
      <div className="grid gap-6 lg:grid-cols-[1.15fr_1fr]">
        <Card title="Input">
          <label className="label" htmlFor="state">Text to judge</label>
          <textarea id="state" className="input min-h-[110px] resize-y" value={state} onChange={(e) => setState(e.target.value)} />
          <div className="mt-2 flex flex-wrap gap-1.5">
            {examples.map((t) => (
              <button key={t} title={t} onClick={() => setState(t)} className="max-w-[220px] truncate rounded-full border border-slate-200 px-3 py-1 text-xs hover:border-brand-400 dark:border-ink-600">{t}</button>
            ))}
          </div>

          <div className="mt-6 flex flex-wrap items-center gap-2">
            <div className="mr-auto text-sm font-semibold">Questions</div>
            <button className="btn-ghost px-2.5 py-1.5 text-xs" onClick={() => add("noul")}><Plus size={14} />Yes/no</button>
            <button className="btn-ghost px-2.5 py-1.5 text-xs" onClick={() => add("choice")}><Plus size={14} />Choice</button>
            <button className="btn-ghost px-2.5 py-1.5 text-xs" onClick={() => add("score")}><Plus size={14} />Score</button>
          </div>
          <div className="mt-3 space-y-3">
            {drafts.map((d, i) => (
              <div key={i} className="rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-ink-700 dark:bg-ink-800/60">
                <div className="grid grid-cols-[1fr_130px_auto] gap-2">
                  <input className="input bg-white dark:bg-ink-900" aria-label="Answer name" value={d.name} onChange={(e) => update(i, { name: e.target.value })} />
                  <select className="input bg-white dark:bg-ink-900" aria-label="Question type" value={d.type} onChange={(e) => update(i, { type: e.target.value as Draft["type"] })}>
                    <option value="noul">Yes / no</option><option value="choice">Choice</option><option value="score">Score</option>
                  </select>
                  <button className="btn-ghost px-2.5" aria-label="Remove question" onClick={() => setDrafts(drafts.filter((_, j) => j !== i))}><Trash2 size={15} /></button>
                </div>
                <input className="input mt-2 bg-white dark:bg-ink-900" placeholder="The question, e.g. Is this urgent?" aria-label="Question" value={d.instructions} onChange={(e) => update(i, { instructions: e.target.value })} />
                {d.type !== "noul" && (
                  <input className="input mt-2 bg-white dark:bg-ink-900" aria-label="Options" value={d.criteria} onChange={(e) => update(i, { criteria: e.target.value })}
                    placeholder={d.type === "choice" ? "Options, comma separated" : "Levels lowest first, comma separated"} />
                )}
              </div>
            ))}
          </div>
          <div className="mt-5 flex flex-wrap items-center gap-2">
            <button className="btn-primary" onClick={ask} disabled={busy}><Send size={15} />{busy ? "Thinking…" : "Ask the model"}</button>
            <button className="btn-ghost" onClick={() => setDrafts(DEFAULTS)}><RotateCcw size={15} />Reset</button>
          </div>
          {err && <div className="mt-4"><Callout tone="bad">{err}</Callout></div>}
        </Card>

        <Card title="Answers"
              subtitle={res ? `${Math.round(res.ms)} ms round trip${res.data.latency_ms ? ` · ${Math.round(res.data.latency_ms)} ms in the model` : ""}` : undefined}
              action={
                <div className="flex rounded-lg border border-slate-200 p-0.5 dark:border-ink-600">
                  <button onClick={() => setView("cards")} className={cx("rounded-md px-2 py-1", view === "cards" && "bg-slate-100 dark:bg-ink-700")} aria-label="Visual"><LayoutGrid size={15} /></button>
                  <button onClick={() => setView("json")} className={cx("rounded-md px-2 py-1", view === "json" && "bg-slate-100 dark:bg-ink-700")} aria-label="JSON"><Braces size={15} /></button>
                </div>
              }>
          {!res ? <Empty>Answers appear here. Connect on the Docs page first, then press “Ask the model”.</Empty>
            : view === "json" ? <pre className="code max-h-[560px]">{JSON.stringify(res.data, null, 2)}</pre>
            : <div className="space-y-3">{Object.entries(res.data.answers).map(([n, a]) => <AnswerCard key={n} name={n} a={a} q={res.qs[n]} />)}</div>}
        </Card>
      </div>
    </div>
  );
}
