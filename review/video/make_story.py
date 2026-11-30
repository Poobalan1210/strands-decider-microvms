"""Story version of the video: Amazon Polly narration, subtitles, slow zoom and crossfades.

Frames are drawn with Pillow (zoom, crossfade, subtitle) and piped to ffmpeg, so no
ffmpeg text filters are needed. Usage: python make_story.py VOICE ENGINE [poster.png]
"""
import json
import re
import subprocess
import sys
from pathlib import Path

import boto3
from PIL import Image, ImageDraw, ImageFont

HERE = Path(__file__).parent
SHOTS, AUDIO = HERE / "shots", HERE / "audio-story"
AUDIO.mkdir(exist_ok=True)
W, H, FPS = 1920, 1080, 24
FONT = ImageFont.truetype("/System/Library/Fonts/Supplemental/Arial Bold.ttf", 44)

# (narration, images). Each scene's images share its narration time; captions follow the sentences.
SCENES = [
    ("Last week, my model took up to nine and a half seconds to answer a question. I thought that was just what AI costs. "
     "Then I ran a Well-Architected review on my build, and it showed me I was wrong.", ["POSTER"]),
    ("Strands Decider models had no hosted provider. To use one, you had to run the model yourself. So I built one. "
     "Developers send it a support message or a review, ask typed questions, and get calibrated answers back, "
     "from a small pool of AWS Lambda MicroVMs.", ["c_home", "s01_arch"]),
    ("Here it is, live, tonight. A support message goes in. Urgent: yes. Team: billing. The writer: frustrated. "
     "With the MicroVM awake, that answer took under two seconds.", ["s02b_live"]),
    ("I ran the AWS Agent Toolkit Well-Architected Review skill in Claude Code. It read all 261 best-practice pages, and checked each one against my code. "
     "Six High findings. The one I didn't see coming was H4. This is the story of that one fix.", ["s02_skill"]),
    ("My model was running in 32-bit floats. Nine gigabytes, on a MicroVM with a four-gigabyte baseline. And my own info endpoint showed the Graviton chip supports bf16. "
     "The library was quietly upcasting every weight, because bf16 was slow on a laptop. On Graviton, it isn't. "
     "Every request paid for it: almost eight seconds at the median, and sixty-three cents per thousand decisions, on a service I want to keep free.",
     ["c_fix_found", "s03_info"]),
    ("The fix was small. I kept the checkpoint's bf16 weights, rebuilt the image, and taught my load test to measure cost.", ["c_fix_changed"]),
    ("Same load test, three runs each. Median latency, down fifty-two percent. Memory, down fifty-four. Cost per thousand decisions, down sixty-eight. "
     "And the answers didn't change. For a developer calling it, an answer now comes back in under four seconds, instead of almost eight.",
     ["s05_results"]),
    ("The review also said I had no alarms. Two hours after I added them, they fired. A MicroVM said it was running, but it wasn't answering anyone. "
     "Another finding had warned me, so I built self-healing: replace the dead MicroVM, and still answer the request.", ["s06_outage"]),
    ("But MicroVMs kept going quiet. Five in one day. So I measured. After three idle minutes, the model's memory had shrunk by over a gigabyte, "
     "and the next answer took nineteen seconds. The cause was my own fix. In bf16, the weights were still mapped from disk, and the kernel dropped them while the MicroVM sat idle. "
     "Copying them into memory fixed it. Most answers after a pause are back to about two seconds.", ["s07_gaps", "c_fix_timeline"]),
    ("Then I ran the review again. High findings went from six, to one. And that last one is my own admin access, so it's next.",
     ["c_findings_list", "c_review_open"]),
    ("The review didn't just make my build faster and cheaper. It showed me where to look. And measuring showed me when to keep looking.",
     ["s09_close"]),
]

# A chapter label on every scene, so the story's structure is visible.
CHAPTERS = ["The problem", "What I built", "Live, right now", "The review", "The finding", "The fix", "The result",
            "The outage", "The twist", "The review, again", "The lesson"]
LABEL_FONT = ImageFont.truetype("/System/Library/Fonts/Supplemental/Arial Bold.ttf", 30)

SAY = [(r"\bbf16\b", "B F 16"), (r"\bMicroVMs\b", "micro V Ms"), (r"\bMicroVM\b", "micro V M"), (r"\bH4\b", "H 4"),
       (r"\b261\b", "two hundred and sixty-one")]


def spoken(text: str) -> str:
    for pat, rep in SAY:
        text = re.sub(pat, rep, text)
    return text


def sentences(text: str) -> list[str]:
    return [s.strip() for s in re.split(r"(?<=[.!?])\s+", text) if s.strip()]


def duration(path: Path) -> float:
    out = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "json", str(path)],
                         capture_output=True, text=True, check=True)
    return float(json.loads(out.stdout)["format"]["duration"])


def load(name: str, poster: Path | None) -> Image.Image:
    path = poster if name == "POSTER" else SHOTS / f"{name}.png"
    im = Image.open(path).convert("RGB")
    # cover 1920x1080
    scale = max(W / im.width, H / im.height)
    im = im.resize((round(im.width * scale), round(im.height * scale)), Image.LANCZOS)
    x, y = (im.width - W) // 2, (im.height - H) // 2
    return im.crop((x, y, x + W, y + H))


BAND = 72  # a dark band across the top holds the chapter label, so it never covers content
INNER_W, INNER_H = round((H - BAND) * W / H), H - BAND


def zoomed(im: Image.Image, t: float) -> Image.Image:
    """Slow push-in: 1.00 -> 1.06 over the shot (t in 0..1), shown below the chapter band."""
    z = 1.0 + 0.06 * t
    cw, ch = W / z, H / z
    x, y = (W - cw) / 2, (H - ch) / 2
    inner = im.resize((INNER_W, INNER_H), Image.BICUBIC, box=(x, y, x + cw, y + ch))
    frame = Image.new("RGB", (W, H), (7, 10, 22))
    frame.paste(inner, ((W - INNER_W) // 2, BAND))
    return frame


def chapter(frame: Image.Image, n: int) -> Image.Image:
    draw = ImageDraw.Draw(frame, "RGBA")
    text = f"{n + 1} · {CHAPTERS[n]}"
    w = draw.textlength(text, font=LABEL_FONT)
    x0 = (W - INNER_W) // 2
    draw.rounded_rectangle((x0, 12, x0 + w + 40, 12 + 50), radius=25, fill=(251, 191, 36, 255))
    draw.text((x0 + 20, 19), text, font=LABEL_FONT, fill=(11, 16, 32, 255))
    return frame


def caption(frame: Image.Image, text: str) -> Image.Image:
    if not text:
        return frame
    draw = ImageDraw.Draw(frame, "RGBA")
    words, lines, line = text.split(), [], ""
    for w in words:
        trial = f"{line} {w}".strip()
        if draw.textlength(trial, font=FONT) > W - 360:
            lines.append(line)
            line = w
        else:
            line = trial
    lines.append(line)
    lh = 58
    box_h = lh * len(lines) + 34
    top = H - 70 - box_h
    widest = max(draw.textlength(l, font=FONT) for l in lines)
    left = (W - widest) / 2 - 34
    draw.rounded_rectangle((left, top, W - left, top + box_h), radius=18, fill=(5, 8, 20, 205))
    for i, l in enumerate(lines):
        x = (W - draw.textlength(l, font=FONT)) / 2
        draw.text((x, top + 17 + i * lh), l, font=FONT, fill=(255, 255, 255, 255))
    return frame


def main() -> None:
    voice, engine = sys.argv[1], sys.argv[2]
    poster = Path(sys.argv[3]) if len(sys.argv) > 3 else None
    polly = boto3.client("polly", region_name="us-east-1")
    timeline = []  # (start, end, image name, caption) per sentence-image slice
    audio_parts, t0 = [], 0.0
    for i, (text, images) in enumerate(SCENES):
        mp3 = AUDIO / f"{i:02d}-{voice}.mp3"
        if not mp3.exists():
            r = polly.synthesize_speech(Text=spoken(text), VoiceId=voice, Engine=engine, OutputFormat="mp3", SampleRate="24000")
            mp3.write_bytes(r["AudioStream"].read())
        speech = duration(mp3)
        length = speech + 0.8
        sents = sentences(text)
        weights = [len(s) for s in sents]
        total_w = sum(weights)
        # captions: time split by sentence length (Polly reads at a steady pace)
        caps, c = [], t0 + 0.15
        for s, wgt in zip(sents, weights):
            d = (speech - 0.15) * wgt / total_w
            caps.append((c, c + d, s))
            c += d
        per = length / len(images)
        for k, img in enumerate(images):
            timeline.append((t0 + k * per, t0 + (k + 1) * per, img, i))
        audio_parts.append((mp3, t0, caps))
        t0 += length
    total = t0
    print(f"{voice}/{engine}: {total:.1f} s", flush=True)

    # audio: each scene's clip placed at its start, loudness-normalised
    inputs, filters = [], []
    for j, (mp3, start, _) in enumerate(audio_parts):
        inputs += ["-i", str(mp3)]
        filters.append(f"[{j}:a]adelay={int(start * 1000)}|{int(start * 1000)}[a{j}]")
    mix = "".join(f"[a{j}]" for j in range(len(audio_parts)))
    audio = HERE / f"story-audio-{voice}.m4a"
    subprocess.run(["ffmpeg", "-y", "-v", "error", *inputs, "-filter_complex",
                    ";".join(filters) + f";{mix}amix=inputs={len(audio_parts)}:normalize=0,loudnorm=I=-16:TP=-1.5:LRA=11,apad,atrim=0:{total:.3f}",
                    "-ar", "48000", "-c:a", "aac", "-b:a", "192k", str(audio)], check=True)

    all_caps = [cap for _, _, caps in audio_parts for cap in caps]
    cache = {}
    out = HERE / f"strands-decider-story-{voice}.mp4"
    enc = subprocess.Popen(["ffmpeg", "-y", "-v", "error", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{W}x{H}", "-r", str(FPS), "-i", "-",
                            "-i", str(audio), "-map", "0:v", "-map", "1:a", "-c:v", "libx264", "-preset", "medium", "-crf", "19",
                            "-pix_fmt", "yuv420p", "-c:a", "copy", "-shortest", "-movflags", "+faststart", str(out)], stdin=subprocess.PIPE)
    fade = 0.45
    for f in range(int(total * FPS)):
        t = f / FPS
        idx = next(i for i, (s, e, _, _) in enumerate(timeline) if s <= t < e or i == len(timeline) - 1)
        s, e, name, scene = timeline[idx]
        img = cache.setdefault(name, load(name, poster))
        frame = zoomed(img, (t - s) / max(e - s, 0.01))
        if idx + 1 < len(timeline) and e - t < fade:  # crossfade into the next shot
            ns, ne, nname, _ = timeline[idx + 1]
            nimg = cache.setdefault(nname, load(nname, poster))
            frame = Image.blend(frame, zoomed(nimg, 0.0), 1 - (e - t) / fade)
        text = next((c for (cs, ce, c) in all_caps if cs <= t < ce), "")
        enc.stdin.write(caption(chapter(frame, scene), text).tobytes())
    enc.stdin.close()
    enc.wait()
    print(f"-> {out} ({duration(out):.1f} s)")


if __name__ == "__main__":
    main()
