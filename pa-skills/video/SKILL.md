---
name: video
description: >-
  Watch / read a video in the pa sandbox: a YouTube (or any yt-dlp-supported)
  link or a local video file. Gets metadata and chapters, the transcript from
  subtitles, and timestamped contact sheets of frames you can `read`, using
  yt-dlp + ffmpeg. Use whenever asked what a video says or shows, to summarise
  a talk, find the moment something happens, or read on-screen text/code from a
  video. Do NOT play it in page_console / screenshot_url. 以 yt-dlp、ffmpeg 觀視頻。
---

# video: watch with yt-dlp + ffmpeg

Browser on video page = one frame, often ad or consent wall. Download instead; ffmpeg picks exact moments. Helpers next to this file:

| helper | does |
|---|---|
| `/opt/pa/skills/video/contact-sheet.sh <video> [outdir=sheets] [interval_s=auto] [cols=4] [rows=4]` | 320 px tiles, timestamp burned in, tiled to `outdir/sheet_NNN.jpg`; `auto` spaces frames so whole input fits one sheet. Prints sheet paths |
| `/opt/pa/skills/video/vtt2txt.sh [-t] <file.vtt>` | subs → plain text, rolling-caption dupes collapsed; `-t` prefixes `[hh:mm:ss]` |

Work in scratch dir (`d=$(mktemp -d); cd "$d"`). Videos big; never in user's project.

## Loop: metadata → transcript → overview → zoom

This order; stop once you can answer. Text far cheaper than images.

**1. Metadata** (no download):

```bash
yt-dlp --skip-download -O "%(title)s | %(uploader)s | %(duration_string)s | %(upload_date)s" \
  -O "%(chapters)j" -O "%(description)s" "$URL"
```

Chapters (`null` if none) = where to zoom later.

**2. Transcript.** Check what exists, fetch:

```bash
yt-dlp --list-subs "$URL"          # manual subs beat auto-generated ones
yt-dlp --skip-download --write-subs --write-auto-subs --sub-langs "en.*,en" \
  --sub-format vtt -o "subs.%(ext)s" "$URL"
/opt/pa/skills/video/vtt2txt.sh -t subs.en.vtt > transcript.txt   # or whichever subs.*.vtt landed
wc -l transcript.txt
```

Other language: its code in `--sub-langs`. Long transcript: `rg` for topic, don't read all. `-t` timestamps = zoom targets for step 4.

**3. Overview.** Video only (no audio), ≤720p. ≤1080p when reading small on-screen text (code, slides):

```bash
yt-dlp -f "bv*[height<=720]/b[height<=720]/bv*/b" -o "video.%(ext)s" "$URL"
# or only a time range (much faster on long videos):
yt-dlp -f "bv*[height<=720]/b[height<=720]" --download-sections "*12:30-15:00" -o "part.%(ext)s" "$URL"
/opt/pa/skills/video/contact-sheet.sh video.* sheets
```

`read` the sheet: 16 moments. Long video = far apart; make more sheets over a range, not one huge sheet: pass interval, e.g. `contact-sheet.sh video.mp4 sheets 30` = frame per 30 s. Section-download timestamps start at 0, not section start; add offset yourself.

**4. Zoom** to full-size frame for anything to read:

```bash
ffmpeg -v error -ss 00:12:41 -i video.mp4 -frames:v 1 frame.png
```

Then `read frame.png`. Find cuts / slide changes: sheet the scene changes:

```bash
ffmpeg -v error -i video.mp4 -vf "select='gt(scene,0.3)',scale=320:-2,drawtext=fontfile=/usr/share/fonts/truetype/dejavu/DejaVuSansMono-Bold.ttf:text='%{pts\:hms}':x=4:y=4:fontsize=16:fontcolor=white:box=1:boxcolor=black@0.6,tile=4x4" \
  -fps_mode passthrough scenes_%03d.jpg
```

Local file, no URL? Skip yt-dlp, start step 3 with `contact-sheet.sh`. Metadata: `ffprobe -v error -show_format -show_streams file`. Embedded subs: `ffmpeg -i file -map 0:s:0 subs.vtt`.

## Failures

| symptom | meaning / fix |
|---|---|
| `Sign in to confirm you're not a bot`, age-gated, members-only | YouTube gating this IP or video. Ask user for `cookies.txt` export, pass `--cookies cookies.txt`. **Never ask for password.** |
| `nsig extraction failed`, `Requested format is not available` for everything, odd 403s on a video that plays in browser | Baked yt-dlp stale. `/usr/local/bin` read-only; fetch current release to `/tmp`: `curl -fsSL -o /tmp/yt-dlp https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux` (`yt-dlp_linux_aarch64` on arm64; check `dpkg --print-architecture`), `chmod +x /tmp/yt-dlp`, retry with `/tmp/yt-dlp`. Mention it so image gets rebuilt |
| `No supported JavaScript runtime` | `/etc/yt-dlp.conf` bypassed (`--ignore-config`?). Add `--js-runtimes node:/usr/bin/node` |
| `--list-subs` shows nothing | No subs. **No speech-to-text** here: report only what's on screen, say audio not transcribed. Don't guess speech |
| scene `select` fails, mjpeg encoder error | No frame passed threshold = no cuts above it. Lower it (`0.15`) or use `contact-sheet.sh` |
| DRM error | DRM streams can't be downloaded. Say so |

## Report

- What video is (title, channel, length) and basis of answer: transcript, frames, or both. No transcript? Say so.
- Timestamps (`12:41`) for every claim about a specific moment, so user can check.
- Quote on-screen text only from a full-size frame you actually read, not a 320 px tile.
