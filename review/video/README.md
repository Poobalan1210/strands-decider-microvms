# How the video was made

- `build_visuals.py` renders the frames at 1920x1080:
  - evidence slides built from real data (review/before.md, CloudWatch alarm history, router logs, review/fixes.md);
  - captures of the website, taken with headless Brave from the dev server (`npm --prefix web run dev`).
- `make_video.py` reads each scene's narration with **Amazon Polly** (voice Kajal, neural, en-IN), normalises loudness and assembles a 1080p MP4 with ffmpeg. Each scene lasts exactly as long as its narration.

The narration follows [../VIDEO_SCRIPT.md](../VIDEO_SCRIPT.md). The result is 2:34, under the 3-minute limit.

```bash
python3 review/video/build_visuals.py all   # needs Pillow and Brave or Chrome
python review/video/make_video.py           # needs boto3 (polly:SynthesizeSpeech) and ffmpeg
```
