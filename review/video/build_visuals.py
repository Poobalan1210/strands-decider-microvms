"""Build the video's 1920x1080 frames: evidence slides (real data) and website captures."""
import subprocess
import sys
from pathlib import Path

from PIL import Image

OUT = Path(__file__).parent / "shots"
OUT.mkdir(exist_ok=True)
BRAVE = "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser"
SITE = "http://localhost:5173"

CSS = """
*{box-sizing:border-box;margin:0}
body{width:1920px;height:1080px;background:#0b1020;color:#e2e8f0;font-family:-apple-system,'Inter','Helvetica Neue',sans-serif;
     padding:90px 120px;position:relative;overflow:hidden}
.glow{position:absolute;right:-160px;top:-200px;width:700px;height:700px;border-radius:50%;background:rgba(251,191,36,.16);filter:blur(90px)}
.eyebrow{font-size:26px;font-weight:700;letter-spacing:.14em;text-transform:uppercase;color:#fbbf24;margin-bottom:22px}
h1{font-size:64px;line-height:1.12;font-weight:800;letter-spacing:-.02em;margin-bottom:34px}
h1 em{font-style:normal;color:#fbbf24}
.card{background:#111a2e;border:1px solid #23304d;border-radius:22px;padding:30px 36px}
.card.mono{white-space:pre-wrap}
.mono{font-family:'SF Mono',Menlo,monospace}
.grid{display:grid;gap:26px}
.small{font-size:22px;color:#94a3b8}
.src{position:absolute;left:120px;bottom:54px;font-size:21px;color:#64748b}
.big{font-size:84px;font-weight:800}
.ok{color:#34d399}.bad{color:#fb7185}.warn{color:#fbbf24}
table{border-collapse:collapse;width:100%;font-size:30px}
td,th{padding:16px 18px;border-bottom:1px solid #23304d;text-align:left}
th{color:#94a3b8;font-weight:600;font-size:23px;text-transform:uppercase;letter-spacing:.06em}
.log{font-size:24px;line-height:1.75;white-space:pre}
"""


def slide(name: str, body: str, source: str) -> None:
    html = f"<html><head><meta charset='utf-8'><style>{CSS}</style></head><body><div class='glow'></div>{body}<div class='src'>{source}</div></body></html>"
    path = OUT / f"{name}.html"
    path.write_text(html)
    shoot(path.as_uri(), OUT / f"{name}.png", 1920, 1080, 1)


def shoot(url: str, out: Path, width: int, height: int, scale: float) -> None:
    subprocess.run([BRAVE, "--headless=new", "--disable-gpu", "--hide-scrollbars", f"--force-device-scale-factor={scale}",
                    f"--window-size={width},{height}", "--virtual-time-budget=6000", f"--screenshot={out}", url],
                   check=True, capture_output=True)


SLIDES = {
    "s02_skill": ("""
<div class="eyebrow">Step 1 · Run the skill, by name</div>
<h1>AWS Agent Toolkit <em>Well-Architected Review</em> skill, in Claude Code</h1>
<div class="card mono" style="font-size:27px;line-height:1.5;margin-bottom:34px">&gt; Use the aws-well-architected-review skill from the Agent Toolkit to review this project
  (infra/router.yaml, router/, microvm/, scripts/mvm.py)</div>
<div class="grid" style="grid-template-columns:repeat(4,1fr)">
  <div class="card"><div class="small">Best-practice pages read live</div><div class="big">261</div><div class="small">6 pillars + Cloud Foundations</div></div>
  <div class="card"><div class="small">Spot-check re-read</div><div class="big ok">10/10</div><div class="small">ledger rows matched the pages</div></div>
  <div class="card"><div class="small">Findings</div><div class="big"><span class="bad">6</span> High</div><div class="small">0 Critical · 18 Medium · 16 Low</div></div>
  <div class="card"><div class="small">Evidence</div><div class="big" style="font-size:54px;padding-top:18px">file:line</div><div class="small">one ledger row per practice</div></div>
</div>""", "Source: review/before.md (Coverage Audit, Executive Summary) · 2026-11-29"),

    "s03_info": ("""
<div class="eyebrow">Finding H4 · PERF02-BP03 · High</div>
<h1>Model in <em>fp32 (~9 GB)</em> on a 4 GB baseline. The CPU already speaks bf16.</h1>
<div class="grid" style="grid-template-columns:1fr 1fr">
  <div class="card mono" style="font-size:25px;line-height:1.6">GET /info
{
  "cpu": "Neoverse V2 (Graviton4)",
  "cpu_features": ["asimddp", <span class="warn">"bf16"</span>, "i8mm"],
  "mem_total_gb": 15.7
}</div>
  <div class="card mono" style="font-size:23px;line-height:1.55;color:#cbd5e1"><span class="small" style="font-family:inherit">Upstream library, run on every CPU:</span>
def _upcast_torso_for_cpu(self):
    \"\"\"Run a half-precision torso in
    fp32 on CPU. CPU kernels for bf16 are
    slower than fp32 ... on an <span class="warn">M3 Pro</span>\"\"\"
    torso.to(torch.float32)</div>
</div>""", "Sources: /info from a pool MicroVM (review evidence: microvm/app.py) · strands_decider/infer.py (pinned commit)"),

    "s01_arch": ("""
<div class="eyebrow">What I built · a hosted provider for Strands Decider models</div>
<h1>One URL. A router. A pool of <em>Lambda MicroVMs</em>.</h1>
<div style="display:grid;grid-template-columns:1fr 70px 1.15fr 70px 1.5fr;align-items:center;gap:0;margin-top:20px">
  <div class="card" style="text-align:center;padding:40px 24px"><div style="font-size:38px;font-weight:800">Your app</div>
    <div class="small" style="margin-top:12px">text + typed questions<br>over HTTPS, with an API key</div></div>
  <div style="font-size:54px;text-align:center;color:#fbbf24">→</div>
  <div class="card" style="text-align:center;padding:34px 24px;border-color:#6366f1"><div style="font-size:36px;font-weight:800">Router Lambda</div>
    <div class="small" style="margin-top:12px">checks the key · 2 requests per key<br>picks a MicroVM · replaces a dead one</div>
    <div class="mono" style="margin-top:18px;font-size:21px;color:#cbd5e1;border:1px solid #23304d;border-radius:12px;padding:10px">DynamoDB: keys, pool, leases</div></div>
  <div style="font-size:54px;text-align:center;color:#fbbf24">→</div>
  <div class="card" style="padding:30px 28px"><div style="font-size:36px;font-weight:800;text-align:center">MicroVM pool · Graviton</div>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:18px;margin-top:20px">
      <div class="card" style="padding:20px;border-color:#fbbf24;text-align:center"><div style="font-size:27px;font-weight:700">base MicroVM</div><div class="small">model already in memory<br>from the snapshot</div></div>
      <div class="card" style="padding:20px;border-style:dashed;text-align:center"><div style="font-size:27px;font-weight:700">burst MicroVM</div><div class="small">launched on demand</div></div>
    </div>
    <div class="small" style="margin-top:18px;text-align:center">idle MicroVMs suspend: no compute bill while quiet</div></div>
</div>
<div class="small" style="margin-top:40px;font-size:25px">Developers send a support message, a review or a form answer, ask typed questions, and get calibrated answers back. Nobody hosts a 2B-parameter model themselves.</div>""",
     "Source: infra/router.yaml, router/router.py, microvm/app.py"),

    "s05_results": ("""
<div class="eyebrow">The result · H4 fixed · same load test, 3 runs each, median</div>
<h1>Twice as fast. <em>Three times cheaper.</em> Same answers.</h1>
<table style="font-size:32px">
  <tr><th style="width:30%"></th><th style="width:44%">fp32 (before) → bf16 (after)</th><th>Change</th></tr>
  <tr><td>p50 round trip</td><td><div style="display:flex;flex-direction:column;gap:8px">
      <div style="height:22px;width:100%;background:#475569;border-radius:11px"></div>
      <div style="height:22px;width:48%;background:#34d399;border-radius:11px"></div></div>
      <div class="small">7.7 s → 3.7 s</div></td><td class="ok big" style="font-size:56px">−52%</td></tr>
  <tr><td>Model memory</td><td><div style="display:flex;flex-direction:column;gap:8px">
      <div style="height:22px;width:100%;background:#475569;border-radius:11px"></div>
      <div style="height:22px;width:46%;background:#34d399;border-radius:11px"></div></div>
      <div class="small">8.7 GB → 4.0 GB</div></td><td class="ok big" style="font-size:56px">−54%</td></tr>
  <tr><td>Cost per 1,000 decisions</td><td><div style="display:flex;flex-direction:column;gap:8px">
      <div style="height:22px;width:100%;background:#475569;border-radius:11px"></div>
      <div style="height:22px;width:32%;background:#34d399;border-radius:11px"></div></div>
      <div class="small">$0.629 → $0.202 (estimate)</div></td><td class="ok big" style="font-size:56px">−68%</td></tr>
</table>
<div class="small" style="margin-top:22px">Answers unchanged: every probability within 0.006. The fp32 pool ran on Graviton3 and 4, the bf16 pool on Graviton4 only, so part of the latency gain may be the chip; memory does not depend on it.</div>""",
     "Source: review/baseline.txt (fp32) and review/after.txt (bf16), python scripts/mvm.py loadtest --clients 6 --requests 6"),

    "s02b_live": ("""
<div class="eyebrow">Live · the production endpoint · 2026-11-30 18:51 UTC</div>
<h1>A support message goes in. <em>Typed answers</em> come back.</h1>
<div class="grid" style="grid-template-columns:1fr 1fr">
  <div class="card mono" style="font-size:23px;line-height:1.55">POST /v1/systemone   x-api-key: ••••••
{
  "state": "Help! My payouts have been
            failing for 3 days!",
  "questions": {
    "is_urgent":   "Does this convey urgency?",
    "team":        billing | sales | retail,
    "frustration": calm | frustrated | depressed
  }
}</div>
  <div class="card mono" style="font-size:23px;line-height:1.55">200 OK
{
  "is_urgent":   <span class="ok">yes · 0.86</span>,
  "team":        <span class="ok">billing · 0.78</span>,
  "frustration": <span class="ok">frustrated · 0.57</span>
}

round trip   <span class="ok">1.73 s · 1.96 s · 1.97 s</span>
</div>
</div>
<div class="small" style="margin-top:24px">Warm MicroVM, image v8 on Graviton4. The first request after a long idle took 23.6 s while the MicroVM woke up.</div>""",
     "Source: three requests to the live router URL (key hidden), answers abbreviated from the JSON response"),

    "s06_outage": ("""
<div class="eyebrow">Finding M11 · the outage the review predicted</div>
<h1>A MicroVM said RUNNING. Its model was not answering.</h1>
<div class="grid" style="grid-template-columns:0.9fr 1.1fr">
  <div class="card"><div class="small" style="margin-bottom:14px">CloudWatch alarm history (new alarms, H3)</div>
    <div class="log mono" style="font-size:23px">09:26:16  router-5xx         <span class="bad">OK → ALARM</span>
09:26:27  router-exceptions  <span class="bad">OK → ALARM</span>
09:31:16  router-5xx         <span class="ok">ALARM → OK</span>
09:31:27  router-exceptions  <span class="ok">ALARM → OK</span></div></div>
  <div class="card"><div class="small" style="margin-bottom:14px">Router log, after self-healing was deployed</div>
    <div class="log mono" style="font-size:21px">09:29:20  <span class="warn">unhealthy</span>  microvm-85c592e8  "request got 502"
09:29:20  launch     microvm-0a1dfaf5
09:29:25  request    <span class="ok">200</span>  13,584 ms  <span class="small">(same request)</span>
09:29:27  request    <span class="ok">200</span>   1,085 ms
09:29:30  request    <span class="ok">200</span>   1,047 ms</div></div>
</div>
<div class="card" style="margin-top:30px;font-size:31px;line-height:1.5">
  <span class="warn" style="font-weight:700">The fix (M11):</span> the router probes <span class="mono">/health</span>, replaces a MicroVM that does not answer,
  and still answers the request that found it. Before: every request failed until the MicroVM's 8-hour lifetime ran out.
</div>""", "Sources: CloudWatch DescribeAlarmHistory and /aws/lambda/strands-decider-router · 2026-11-30, times UTC"),

    "s07_gaps": ("""
<div class="eyebrow">What the fix uncovered</div>
<h1>bf16 weights stayed <em>memory-mapped</em>. Idle, the kernel dropped them.</h1>
<table>
  <tr><th>Idle gap → next request</th><th>Old image (v6)</th><th>Fixed image (v8)</th></tr>
  <tr><td>Process memory after 3 min idle</td><td class="bad">2.26 GB</td><td class="ok">4.62 GB</td></tr>
  <tr><td>Process memory after 5 min idle</td><td class="bad">1.07 GB</td><td class="ok">4.61 GB</td></tr>
  <tr><td>First request after 3 min</td><td class="bad">19.1 s</td><td class="ok">1.9-2.1 s (1 of 3 slow: 18.3 s)</td></tr>
  <tr><td>First request after 5 min</td><td class="bad">15.4 s</td><td class="ok">2.0 s</td></tr>
  <tr><td>Answers vs before</td><td>-</td><td class="ok">within 0.0009</td></tr>
</table>
<div class="small" style="margin-top:26px">Fix: copy the weights into private memory once at load. Still open: about 1 in 7 first requests waits on disk (iowait 20 s, steal 0).</div>""",
     "Source: review/fixes.md · test MicroVMs, 2026-11-30"),

    "s09_close": ("""
<div class="eyebrow">Strands Decider on AWS Lambda MicroVMs</div>
<h1>Faster, cheaper, self-healing, and <em>honest about what is open</em>.</h1>
<div class="grid" style="grid-template-columns:repeat(3,1fr);margin-bottom:40px">
  <div class="card"><div class="small">p50 latency</div><div class="big ok">−52%</div></div>
  <div class="card"><div class="small">Cost per 1k decisions</div><div class="big ok">−68%</div></div>
  <div class="card"><div class="small">High findings</div><div class="big">6 → <span class="ok">1</span></div></div>
</div>
<div class="card mono" style="font-size:28px;line-height:1.7">Code + both reviews   github.com/Poobalan1210/strands-decider-microvms
Website              d3icqfxjp9q43w.cloudfront.net</div>""", "Voice: Amazon Polly (Kajal, neural) · Review: AWS Agent Toolkit Well-Architected Review skill"),
}

# Website captures: page, full height in CSS px, then crops (top y in CSS px, height 810 = 1080/1.3333).
PAGES = {
    "home": ("/#/", 1400),
    "review": ("/#/review", 2700),
    "fix": ("/#/review/fix", 3400),
    "findings": ("/#/review/findings", 2600),
}

if __name__ == "__main__":
    what = sys.argv[1] if len(sys.argv) > 1 else "all"
    if what in ("all", "slides"):
        for name, (body, source) in SLIDES.items():
            slide(name, body, source)
    if what in ("all", "pages"):
        for name, (path, height) in PAGES.items():
            shoot(SITE + path, OUT / f"page_{name}.png", 1440, height, 4 / 3)
    for p in sorted(OUT.glob("*.png")):
        print(p.name, Image.open(p).size)
