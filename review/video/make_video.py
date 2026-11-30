"""Narrate each scene with Amazon Polly and assemble a 1080p MP4 (target <= 3:00)."""
import json
import re
import subprocess
import sys
from pathlib import Path

import boto3

HERE = Path(__file__).parent
SHOTS, AUDIO, SEGS = HERE / "shots", HERE / "audio", HERE / "segments"  # build_visuals.py writes shots/
for d in (AUDIO, SEGS):
    d.mkdir(exist_ok=True)
VOICE, ENGINE = "Kajal", "neural"

# (scene id, narration, images shown in order, split evenly over the narration)
SCENES = [
    ("01_hook", "This is Strands Decider: a decision model I host on AWS Lambda MicroVMs, so builders can call it without running a model themselves. "
     "I asked an AI agent to review it against all 261 Well-Architected best practices. It found a waste I'd never have seen, and fixing it exposed a bug I'd never have found.",
     ["c_home", "c_review_hero"]),
    ("02_skill", "I ran the Agent Toolkit Well-Architected Review skill by name, in Claude Code. It read every best-practice page live, "
     "and cited file-and-line evidence for each one. Zero Critical, six High, eighteen Medium.",
     ["s02_skill"]),
    ("03_finding", "The surprise was H4: my model ran in 32-bit floats, nine gigabytes, on a 4-gigabyte MicroVM baseline. "
     "My own info endpoint showed the Graviton chip supports bf16. The catch: the library upcasts to fp32 on every CPU, because bf16 was slow on a MacBook. On Graviton, it isn't.",
     ["c_fix_found", "s03_info"]),
    ("04_change", "So I keep the bf16 weights on CPU, rebuild the image, and teach the load test to estimate cost per thousand decisions.",
     ["c_fix_changed"]),
    ("05_result", "Same load test, three runs each. Median latency down fifty-two percent, memory down fifty-four, "
     "estimated cost per thousand decisions down sixty-eight. Same answers, within six thousandths.",
     ["c_fix_metrics", "c_review_counts"]),
    ("06_outage", "I added the alarms and backups it asked for. Two hours later, a MicroVM said RUNNING, but stopped answering. The new alarms caught it. "
     "That was finding M11, so I built self-healing: the router replaces a dead MicroVM, and the request still gets its answer.",
     ["s06_outage"]),
    ("07_uncovered", "But it kept happening. So I measured. After three idle minutes, the process lost over a gigabyte, and the next request took nineteen seconds. "
     "In bf16, the weights stayed memory-mapped from disk, and the kernel dropped them while idle. The old fp32 upcast had been copying them by accident. "
     "Copying them on purpose holds memory steady. Most requests after idle now take about two seconds. One cause of slow requests is still open, and I show it.",
     ["s07_gaps", "c_fix_timeline"]),
    ("08_rerun", "I ran the skill again. High findings: six, to one. Then I fixed its new findings too: expiring keys, playbooks on every alarm, "
     "and security scanning, which patched twenty known vulnerabilities. The High that's left is my own admin access, and it's next.",
     ["c_findings_list", "c_review_open"]),
    ("09_close", "Faster, cheaper, and honest about what's open. The code and both reviews are on GitHub.",
     ["s09_close"]),
]

SAY = [  # how Polly should pronounce the jargon
    (r"\bbf16\b", "B F 16"), (r"\bfp32\b", "F P 32"), (r"\bMicroVMs\b", "micro V Ms"), (r"\bMicroVM\b", "micro V M"),
    (r"\bH4\b", "H 4"), (r"\bM11\b", "M 11"), (r"\bRUNNING\b", "running"), (r"\b261\b", "two hundred and sixty-one"),
]


def ssml(text: str) -> str:
    for pat, rep in SAY:
        text = re.sub(pat, rep, text)
    text = text.replace("&", "and")
    text = re.sub(r"([.:]) ", r'\1 <break time="250ms"/> ', text)
    return f"<speak>{text}</speak>"


def duration(path: Path) -> float:
    out = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "json", str(path)],
                         capture_output=True, text=True, check=True)
    return float(json.loads(out.stdout)["format"]["duration"])


def main() -> None:
    polly = boto3.client("polly", region_name="ap-south-1")
    segs, total = [], 0.0
    for sid, text, images in SCENES:
        mp3 = AUDIO / f"{sid}.mp3"
        if "--reuse-audio" not in sys.argv or not mp3.exists():
            resp = polly.synthesize_speech(Text=ssml(text), TextType="ssml", VoiceId=VOICE, Engine=ENGINE,
                                           OutputFormat="mp3", SampleRate="24000")
            mp3.write_bytes(resp["AudioStream"].read())
        speech = duration(mp3)
        length = speech + 0.7  # a short pause after each scene
        per = length / len(images)
        listfile = SEGS / f"{sid}.txt"
        listfile.write_text("".join(f"file '{SHOTS / (img + '.png')}'\nduration {per:.3f}\n" for img in images)
                            + f"file '{SHOTS / (images[-1] + '.png')}'\n")
        seg = SEGS / f"{sid}.mp4"
        fade = min(0.3, per / 4)
        subprocess.run([
            "ffmpeg", "-y", "-v", "error", "-f", "concat", "-safe", "0", "-i", str(listfile), "-i", str(mp3),
            "-filter_complex", f"[0:v]fps=30,scale=1920:1080,format=yuv420p,fade=t=in:st=0:d={fade}[v];[1:a]loudnorm=I=-16:TP=-1.5:LRA=11,apad,atrim=0:{length:.3f},aresample=48000[a]",
            "-map", "[v]", "-map", "[a]", "-t", f"{length:.3f}", "-c:v", "libx264", "-preset", "medium", "-crf", "18",
            "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-ac", "2", str(seg)], check=True)
        segs.append(seg)
        total += length
        print(f"{sid}: speech {speech:5.1f} s, scene {length:5.1f} s, {len(images)} image(s)", flush=True)
    concat = SEGS / "all.txt"
    concat.write_text("".join(f"file '{s}'\n" for s in segs))
    out = HERE / "strands-decider-review.mp4"
    subprocess.run(["ffmpeg", "-y", "-v", "error", "-f", "concat", "-safe", "0", "-i", str(concat), "-c", "copy",
                    "-movflags", "+faststart", str(out)], check=True)
    print(f"total {total:.1f} s -> {out} ({duration(out):.1f} s, {out.stat().st_size / 1e6:.1f} MB)")


if __name__ == "__main__":
    main()
