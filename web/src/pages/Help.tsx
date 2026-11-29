import { useState } from "react";
import { ChevronDown } from "lucide-react";
import { Card, PageHeader, cx } from "../components/ui";
import { project } from "../lib/data";

const GLOSSARY: [string, string][] = [
  ["Decision model", "A model that answers typed questions about a text with probabilities, instead of writing free text."],
  ["Lambda MicroVM", "A small virtual machine run by AWS Lambda. It starts from a snapshot with the model already in memory and suspends when idle."],
  ["Router", "A Lambda function that checks your API key and sends your request to a free MicroVM."],
  ["p50 / p90", "Latency percentiles. p50: half the requests were faster. p90: 9 in 10 were faster."],
  ["fp32 / bf16", "Number formats for model weights. fp32 uses 4 bytes per number, bf16 uses 2, so bf16 needs about half the memory."],
  ["429", "HTTP status for “too many requests”: the shared pool is busy. Retry after the seconds in the retry-after header."],
  ["Well-Architected Framework", "AWS's set of best practices across six pillars: operations, security, reliability, performance, cost and sustainability."],
  ["Agent Toolkit skill", "A free skill for coding agents (here, Claude Code) that reviews a project against the Well-Architected best practices."],
];

const FAQ: [string, string][] = [
  ["Is it free?", "Yes, for community builders with a key. Please keep load tests short; the pool is shared."],
  ["Where do I get a key?", "Ask the AWS User Group Madurai organizers. Keys are issued per person or app, so misuse can be traced and revoked."],
  ["Why was my first request slow?", "The pool stops compute when idle. The first request resumes or launches a MicroVM; later ones are fast."],
  ["What happens to my text?", "It is processed in memory and not stored or logged. Only status, timing and your key's label are logged."],
  ["What did the hackathon change?", "The review found the model ran in fp32. We switched to bf16 and publish the measured before and after on the Before / After page."],
  ["Can I run this myself?", `Yes. The code, the review and this website are in the project repository${project.repo ? `: ${project.repo}` : "."}`],
];

export default function Help() {
  const [open, setOpen] = useState<number | null>(0);
  return (
    <div>
      <PageHeader eyebrow="Help" title="Plain-language help">Short explanations of the terms used across this site, and answers to common questions.</PageHeader>
      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Glossary">
          <dl className="space-y-4">
            {GLOSSARY.map(([t, d]) => (
              <div key={t}><dt className="text-sm font-semibold">{t}</dt><dd className="mt-0.5 text-sm muted">{d}</dd></div>
            ))}
          </dl>
        </Card>
        <Card title="Frequently asked">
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
        </Card>
      </div>
    </div>
  );
}
