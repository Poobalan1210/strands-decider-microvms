import { useMemo, useState } from "react";
import { Check, ChevronDown, Clock, Copy, Eye, EyeOff, KeyRound, Lock, ShieldAlert } from "lucide-react";
import { Badge, Card, PageHeader, cx } from "../components/ui";
import { ApiError, call, connection, useConnection } from "../lib/api";

const GLOSSARY: [string, string][] = [
  ["Decision model", "Answers typed questions about a text with probabilities, instead of writing free text."],
  ["Lambda MicroVM", "A small VM run by AWS Lambda. It starts from a snapshot with the model already in memory and suspends when idle."],
  ["p50 / p90", "Latency percentiles. p50: half the requests were faster. p90: 9 in 10 were faster."],
  ["fp32 / bf16", "Number formats for model weights: 4 bytes vs 2 bytes per number, so bf16 needs about half the memory."],
  ["429", "“Too many requests”: your key already has 2 requests running, or the shared pool is busy. Wait the seconds in the retry-after header, then retry."],
];

const FAQ: [string, string][] = [
  ["Is it free?", "Yes, for community builders with a key. Please keep load tests short; the pool is shared."],
  ["Where do I get a key?", "Ask the organizers. Keys are issued per person or app, so misuse can be traced and revoked. A key is valid for 90 days; ask for a new one when it expires."],
  ["How many requests can I send at once?", "Two per key. A third one at the same time gets a 429 with retry-after: 2. Send requests one after another, or in pairs."],
  ["Why was my first request slow?", "The pool stops compute when idle. The first request resumes or launches a MicroVM; later ones are fast."],
  ["What happens to my text?", "It is processed in memory and not stored or logged. Only status, timing and your key's label are logged."],
];

function Faq() {
  const [open, setOpen] = useState<number | null>(0);
  return (
    <div className="divide-y divide-slate-100 dark:divide-ink-800">
      {FAQ.map(([q, a], i) => (
        <div key={q}>
          <button className="flex w-full items-center justify-between gap-3 py-3 text-left text-sm font-semibold" onClick={() => setOpen(open === i ? null : i)} aria-expanded={open === i}>
            {q}<ChevronDown size={16} className={cx("shrink-0 transition", open === i && "rotate-180")} />
          </button>
          {open === i && <p className="pb-4 text-sm muted">{a}</p>}
        </div>
      ))}
    </div>
  );
}

const SAMPLE = {
  state: "Help! My payouts have been failing for 3 days!",
  questions: { is_urgent: { type: "noul", instructions: "Does this convey urgency?" } },
};

function snippet(lang: string, url: string) {
  const body = JSON.stringify(SAMPLE, null, 2);
  if (lang === "curl")
    return `curl -s ${url}/v1/systemone \\\n  -H "content-type: application/json" \\\n  -H "x-api-key: $DECIDER_API_KEY" \\\n  -d '${body}'`;
  if (lang === "python")
    return `import json, os, urllib.request\n\nreq = urllib.request.Request(\n    "${url}/v1/systemone",\n    data=json.dumps(${body.replace(/\n/g, "\n    ")}).encode(),\n    headers={"content-type": "application/json",\n             "x-api-key": os.environ["DECIDER_API_KEY"]},\n)\nanswers = json.load(urllib.request.urlopen(req))["answers"]\nprint(answers["is_urgent"]["noul"])  # probability of "yes"`;
  return `const res = await fetch("${url}/v1/systemone", {\n  method: "POST",\n  headers: { "content-type": "application/json", "x-api-key": API_KEY },\n  body: JSON.stringify(${body.replace(/\n/g, "\n  ")}),\n});\nconst { answers } = await res.json();\nconsole.log(answers.is_urgent.noul); // probability of "yes"`;
}

const TYPES = [
  { type: "noul", title: "Yes / no", answer: <>Returns <code>noul</code>: the probability of "yes", 0 to 1.</>,
    code: `{"type": "noul",\n "instructions": "Is this urgent?"}` },
  { type: "choice", title: "Pick one", answer: <>Returns the <code>choice</code>, its <code>confidence</code> and every option's probability.</>,
    code: `{"type": "choice",\n "instructions": "Which team?",\n "criteria": {"billing": null,\n              "sales": null}}` },
  { type: "score", title: "Rate on a scale", answer: <>Returns <code>score</code>: the expected level (0 = first) and a <code>confidence</code>.</>,
    code: `{"type": "score",\n "instructions": "How frustrated?",\n "criteria": ["calm", "frustrated",\n              "furious"]}` },
];

export default function GetStarted() {
  const conn = useConnection();
  const [url, setUrl] = useState(conn.url);
  const [key, setKey] = useState(conn.key);
  const [show, setShow] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [lang, setLang] = useState("curl");
  const [copied, setCopied] = useState(false);
  const code = useMemo(() => snippet(lang, conn.url || "https://YOUR-ENDPOINT"), [lang, conn.url]);

  const save = async () => {
    connection.save(url, key);
    setMsg({ ok: true, text: "Testing…" });
    try { const { ms } = await call("/health"); setMsg({ ok: true, text: `Connected · ${Math.round(ms)} ms` }); }
    catch (e) { setMsg({ ok: false, text: (e as ApiError).message }); }
  };

  return (
    <div>
      <PageHeader eyebrow="Docs" title="Connect and make your first call">
        You need two things: the endpoint URL and your own API key. Ask the organizers for a key.
      </PageHeader>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card title={<span className="flex items-center gap-2"><KeyRound size={18} className="text-brand-500" />1 · Connect</span>}
              subtitle="Saved only in this browser, sent only to the URL you enter.">
          <label className="label" htmlFor="url">Endpoint URL</label>
          <input id="url" className="input" placeholder="https://xxxxxxxx.lambda-url.ap-south-1.on.aws" value={url} onChange={(e) => setUrl(e.target.value)} />
          <label className="label mt-4" htmlFor="key">API key</label>
          <div className="flex gap-2">
            <input id="key" className="input" type={show ? "text" : "password"} autoComplete="off" placeholder="Paste your key" value={key} onChange={(e) => setKey(e.target.value)} />
            <button className="btn-ghost px-3" onClick={() => setShow(!show)} aria-label={show ? "Hide key" : "Show key"}>{show ? <EyeOff size={16} /> : <Eye size={16} />}</button>
          </div>
          <div className="mt-5 flex flex-wrap gap-2">
            <button className="btn-primary" onClick={save}>Save &amp; test connection</button>
            <button className="btn-ghost" onClick={() => { connection.forget(); setKey(""); setMsg({ ok: true, text: "Key removed from this browser." }); }}>Forget key</button>
          </div>
          {msg && <p className={cx("mt-4 text-sm font-medium", msg.ok ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400")}>{msg.text}</p>}
          <p className="mt-5 flex gap-2 text-xs muted"><Lock size={14} className="shrink-0" />Treat the key like a password: don't commit it to git or show it in screenshots.</p>
        </Card>

        <Card title="2 · Make a request" subtitle="One POST, one text, any number of questions. Answers come back under the same names."
              action={<button className="btn-ghost px-3 py-1.5 text-xs" onClick={async () => { try { await navigator.clipboard.writeText(code); setCopied(true); setTimeout(() => setCopied(false), 1200); } catch { /* ignore */ } }}>{copied ? <Check size={14} /> : <Copy size={14} />}{copied ? "Copied" : "Copy"}</button>}>
          <div className="mb-3 flex gap-1 border-b border-slate-200 dark:border-ink-700">
            {["curl", "python", "javascript"].map((l) => (
              <button key={l} onClick={() => setLang(l)} className={cx("-mb-px border-b-2 px-3 py-2 text-sm capitalize", lang === l ? "border-brand-500 font-semibold" : "border-transparent muted")}>{l === "curl" ? "curl" : l === "python" ? "Python" : "JavaScript"}</button>
            ))}
          </div>
          <pre className="code">{code}</pre>
        </Card>
      </div>

      <h2 className="mb-4 mt-12 text-xl font-bold">The three question types</h2>
      <div className="grid gap-6 md:grid-cols-3">
        {TYPES.map((t) => (
          <Card key={t.type} title={<span className="flex items-center gap-2"><Badge tone="brand">{t.type}</Badge>{t.title}</span>}>
            <p className="mb-3 text-sm muted">{t.answer}</p>
            <pre className="code">{t.code}</pre>
          </Card>
        ))}
      </div>

      <h2 className="mb-4 mt-12 text-xl font-bold">Good to know</h2>
      <div className="grid gap-6 md:grid-cols-3">
        <Card title={<span className="flex items-center gap-2"><ShieldAlert size={18} className="text-amber-500" />Busy? You get 429</span>}>
          <p className="text-sm muted">Each key may run 2 requests at once, and the pool is small and shared. Wait the seconds in the <code>retry-after</code> header, then try again.</p>
        </Card>
        <Card title={<span className="flex items-center gap-2"><Lock size={18} className="text-amber-500" />Your text isn't stored</span>}>
          <p className="text-sm muted">Requests are processed in memory and not logged; only status, timing and your key's label are. Don't send passwords or personal data.</p>
        </Card>
        <Card title={<span className="flex items-center gap-2"><Clock size={18} className="text-amber-500" />First call can be slow</span>}>
          <p className="text-sm muted">If the pool was idle, a MicroVM resumes or launches first. After that, answers come back fast.</p>
        </Card>
      </div>

      <div className="mt-12 grid gap-6 lg:grid-cols-2">
        <Card title="FAQ"><Faq /></Card>
        <Card title="Glossary">
          <dl className="space-y-3">
            {GLOSSARY.map(([t, d]) => <div key={t}><dt className="text-sm font-semibold">{t}</dt><dd className="mt-0.5 text-sm muted">{d}</dd></div>)}
          </dl>
        </Card>
      </div>
    </div>
  );
}
