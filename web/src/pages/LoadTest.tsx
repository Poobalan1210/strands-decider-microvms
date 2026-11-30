import { useRef, useState } from "react";
import { CartesianGrid, ResponsiveContainer, Scatter, ScatterChart, Tooltip, XAxis, YAxis } from "recharts";
import { Clock, Gauge, Play, Timer, Users } from "lucide-react";
import { Callout, Card, Empty, Stat } from "../components/ui";
import { ApiError, DEFAULT_QUESTIONS, decide } from "../lib/api";
import { examples } from "../lib/data";

type Point = { t: number; ms: number; ok: boolean };
type Run = { label: string; clients: number; reqs: number; total: number; ok: number; p50: number; p90: number; max: number; wall: number; errors: string };

const pctl = (s: number[], p: number) => (s.length ? s[Math.min(s.length - 1, Math.floor(s.length * p))] : 0);

export default function LoadTest() {
  const [clients, setClients] = useState(2);
  const [reqs, setReqs] = useState(3);
  const [label, setLabel] = useState("");
  const [points, setPoints] = useState<Point[]>([]);
  const [done, setDone] = useState(0);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [runs, setRuns] = useState<Run[]>([]);
  const live = useRef<Point[]>([]);

  const start = async () => {
    setErr(""); setBusy(true); setDone(0); live.current = []; setPoints([]);
    const c = Math.max(1, Math.min(20, clients)), r = Math.max(1, Math.min(20, reqs));
    const codes: Record<string, number> = {};
    const t0 = performance.now();
    let first = true;
    try {
      await Promise.all(Array.from({ length: c }, async (_, ci) => {
        for (let i = 0; i < r; i++) {
          try {
            const { ms } = await decide(examples[(ci + i) % examples.length], DEFAULT_QUESTIONS);
            live.current.push({ t: (performance.now() - t0) / 1000, ms, ok: true }); codes["200"] = (codes["200"] ?? 0) + 1;
          } catch (e) {
            const ae = e as ApiError;
            if (!ae.status && first) { first = false; throw ae; }
            live.current.push({ t: (performance.now() - t0) / 1000, ms: ae.ms ?? 0, ok: false });
            const k = String(ae.status ?? "network"); codes[k] = (codes[k] ?? 0) + 1;
          }
          setDone((d) => d + 1);
          setPoints([...live.current]);
        }
      }));
    } catch (e) { setErr((e as Error).message); setBusy(false); return; }
    const wall = (performance.now() - t0) / 1000;
    const s = live.current.filter((p) => p.ok).map((p) => p.ms).sort((a, b) => a - b);
    const errors = Object.entries(codes).filter(([k]) => k !== "200").map(([k, v]) => `${k}×${v}`).join(", ");
    setRuns((rs) => [...rs, { label: label.trim() || `Run ${rs.length + 1}`, clients: c, reqs: r, total: c * r, ok: s.length,
      p50: Math.round(pctl(s, 0.5)), p90: Math.round(pctl(s, 0.9)), max: Math.round(s[s.length - 1] ?? 0), wall: +wall.toFixed(1), errors }]);
    setBusy(false);
  };

  const last = runs[runs.length - 1];
  const total = Math.max(1, Math.min(20, clients)) * Math.max(1, Math.min(20, reqs));

  return (
    <div>
      <div className="mb-6"><Callout tone="warn">Sends many requests at once from your browser, like a workshop where everyone presses “run” together. It uses real capacity on the shared endpoint, so keep runs short. One key may run 2 requests at once: with more users than that, the extra requests get 429 by design.</Callout></div>

      <div className="grid gap-6 lg:grid-cols-[360px_1fr]">
        <Card title="Run settings">
          <div className="grid grid-cols-2 gap-3">
            <div><label className="label" htmlFor="c">Users</label><input id="c" type="number" min={1} max={20} className="input" value={clients} onChange={(e) => setClients(+e.target.value)} /></div>
            <div><label className="label" htmlFor="r">Requests each</label><input id="r" type="number" min={1} max={20} className="input" value={reqs} onChange={(e) => setReqs(+e.target.value)} /></div>
          </div>
          <label className="label mt-4" htmlFor="l">Label (to compare runs)</label>
          <input id="l" className="input" placeholder="e.g. fp32 or bf16" value={label} onChange={(e) => setLabel(e.target.value)} />
          <button className="btn-primary mt-5 w-full" onClick={start} disabled={busy}><Play size={15} />{busy ? `Running… ${done}/${total}` : "Start load test"}</button>
          {busy && <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-slate-100 dark:bg-ink-700"><div className="h-full bg-brand-500 transition-all" style={{ width: `${(done / total) * 100}%` }} /></div>}
          {err && <div className="mt-4"><Callout tone="bad">{err}</Callout></div>}
          <p className="mt-5 text-xs muted">Each request asks the three standard questions about one of the example texts.</p>
        </Card>

        <Card title="Live latency" subtitle="Each dot is one request: when it finished and how long it took. Red dots were rejected.">
          {points.length === 0 ? <Empty>Start a run to see results arrive live.</Empty> : (
            <div className="h-[300px]">
              <ResponsiveContainer>
                <ScatterChart margin={{ top: 8, right: 16, bottom: 8, left: 8 }}>
                  <CartesianGrid strokeDasharray="3 4" stroke="currentColor" className="text-slate-200 dark:text-ink-700" />
                  <XAxis type="number" dataKey="t" name="finished" unit=" s" tick={{ fontSize: 12 }} stroke="currentColor" className="text-slate-400" />
                  <YAxis type="number" dataKey="ms" name="latency" tickFormatter={(v) => v >= 1000 ? `${(v / 1000).toFixed(0)}s` : `${v}`} tick={{ fontSize: 12 }} stroke="currentColor" className="text-slate-400" />
                  <Tooltip cursor={{ strokeDasharray: "3 3" }} formatter={(v: number, n: string) => n === "latency" ? `${Math.round(v)} ms` : `${v.toFixed(1)} s`} />
                  <Scatter data={points.filter((p) => p.ok)} fill="#6366f1" fillOpacity={0.8} />
                  <Scatter data={points.filter((p) => !p.ok)} fill="#e11d48" />
                </ScatterChart>
              </ResponsiveContainer>
            </div>
          )}
        </Card>
      </div>

      {last && (
        <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Stat label="Answered" value={`${last.ok}/${last.total}`} hint={last.errors ? `rejected: ${last.errors}` : "no errors"} icon={<Users size={18} />} />
          <Stat label="p50 (median)" value={`${last.p50.toLocaleString()} ms`} hint="half of the requests were faster" icon={<Gauge size={18} />} />
          <Stat label="p90" value={`${last.p90.toLocaleString()} ms`} hint="9 in 10 were faster" icon={<Timer size={18} />} />
          <Stat label="Total time" value={`${last.wall} s`} hint={`${last.clients} users × ${last.reqs} requests`} icon={<Clock size={18} />} />
        </div>
      )}

      <Card className="mt-6" title="Runs this session" subtitle="Run once before a change and once after, with the same settings, to compare.">
        {runs.length === 0 ? <Empty>No runs yet.</Empty> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="text-left text-xs uppercase tracking-wide muted">{["Run", "Answered", "p50", "p90", "Max", "Wall", "Errors"].map((h) => <th key={h} className="border-b border-slate-200 px-3 py-2 dark:border-ink-700">{h}</th>)}</tr></thead>
              <tbody>
                {runs.map((r, i) => (
                  <tr key={i} className="border-b border-slate-100 dark:border-ink-800">
                    <td className="px-3 py-2"><div className="font-semibold">{r.label}</div><div className="text-xs muted">{r.clients} users × {r.reqs}</div></td>
                    <td className="px-3 py-2">{r.ok}/{r.total}</td><td className="px-3 py-2">{r.p50.toLocaleString()} ms</td><td className="px-3 py-2">{r.p90.toLocaleString()} ms</td>
                    <td className="px-3 py-2">{r.max.toLocaleString()} ms</td><td className="px-3 py-2">{r.wall} s</td><td className="px-3 py-2">{r.errors || "–"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
