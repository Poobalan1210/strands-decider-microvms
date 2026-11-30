# How the video was made

- `build_visuals.py` renders the frames at 1920x1080:
  - evidence slides built from real data (review/before.md, CloudWatch alarm history, router logs, review/fixes.md);
  - captures of the website, taken with headless Brave from the dev server (`npm --prefix web run dev`).
- `make_story.py` builds the final story version: the narration with **Amazon Polly** (voice Matthew, generative), subtitles drawn on every sentence, a slow zoom and crossfades on each frame, and the poster as the opening shot. Run it as `python review/video/make_story.py Matthew generative poster.webp` (the poster image is not committed).
- `make_video.py` (first version) reads each scene's narration with **Amazon Polly** (voice Kajal, neural, en-IN), normalises loudness and assembles a 1080p MP4 with ffmpeg. Each scene lasts exactly as long as its narration.

The narration follows [../VIDEO_SCRIPT.md](../VIDEO_SCRIPT.md). The final video is 2:27, under the 3-minute limit.

```bash
python3 review/video/build_visuals.py all   # needs Pillow and Brave or Chrome
python review/video/make_video.py           # needs boto3 (polly:SynthesizeSpeech) and ffmpeg
```
