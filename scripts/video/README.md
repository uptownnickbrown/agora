# The tour film

A 1-2 minute tour of Agora for the top of the landing page, cut from the real UI with a
generated voiceover. Four small tools and one spec:

| File | Job |
|---|---|
| `tour.yaml` | The single source of truth: script, voice, timing and the shot list. |
| `voice.py` | Each beat's line to a WAV with Gemini TTS; auditions; machine listening checks. |
| `capture.py` | Playwright captures of the running app: stills and frame sequences, desktop and phone. |
| `build.py` | Pans, push-ins, phone-in-frame, crossfades, captions, mix, MP4 + WebM + poster. |
| `test_pipeline.yaml` | A 15 second proof of the whole path, same schema as `tour.yaml`. |
| `common.py` | Paths, loudness tools (BS.1770), WAV I/O, the spend ledger. |

Everything generated lands in `qa/video/` (git-ignored). Run with the backend virtualenv
from the repo root; ffmpeg must be on the PATH (or in `/opt/homebrew/bin`). Nothing needs
installing beyond what the venv has (numpy, scipy, Pillow, PyYAML, google-genai, playwright
with chromium). Inter and Fraunces are fetched once from Google Fonts' GitHub into
`qa/video/cache/fonts/`.

```
PY=backend/.venv/bin/python
```

## 1. Audition voices

```
$PY scripts/video/voice.py --estimate                          # what a full read costs; makes no calls
$PY scripts/video/voice.py --audition --voices Sulafat,Gacrux,Achird,Algieba,Umbriel --beats 1-3
$PY scripts/video/voice.py --audition --full --voices Sulafat,Gacrux --verify
open qa/video/auditions/index.html
```

The page lists every sample with a player, its length and pace. `--verify` transcribes
each line and flags words that came back different (and, with several takes, swaps in a
cleaner take). `--listen` asks a hearing model for director's notes
(`auditions/listen_notes.json`); treat those as a sieve, not a verdict.

Set the winner in `tour.yaml` under `voice.voice`, then render the film's lines:

```
$PY scripts/video/voice.py --verify          # qa/video/voice/<Voice>/<beat>.wav
```

Knobs in `tour.yaml`. These are free to change after the first render, because the raw
take is what gets cached: `max_pause` (closes long pauses), `tempo` (a few percent faster
without changing pitch), `gap`, `lead`, `tail`. These make a new take: the words of a
line, the `style`, a beat's `direction`, and `pronounce` (respells a word for the voice
only, such as `{Agora: "AG-uh-ruh"}`; left alone, every voice says "uh-GORE-uh").
`takes: 3` reads each beat three times and keeps the one whose pace sits best with its
neighbours. `voice.py --force --beats b7_instructor` re-rolls one line.

## 2. Capture the app

The app must be up (frontend on :5173, API on :8000 in dev mode so the playtest kit is
mounted); nothing here starts or restarts a server.

```
$PY scripts/video/capture.py --list
$PY scripts/video/capture.py town_day town_festival market_sale
$PY scripts/video/capture.py --all            # every capture tour.yaml names (and which are not written yet)
$PY scripts/video/capture.py --sheet          # qa/video/captures/_sheet.png, one image to check
```

Each shot is a short function in `capture.py` under THE SHOTS. When a screen changes, fix
the selectors in that one function and re-run that one shot. Three modes:

- `still`: one PNG. Desktop is a 1280x720 viewport at 3x (3840x2160), so UI type stays
  readable once the film is shown small and push-ins stay sharp. Phone is 390x844 at 3x.
- `frames`: an interaction as a frame sequence. From `s.start()` on, the page runs on
  Chrome's virtual clock: time only moves when a verb waits, one frame at a time, and
  every frame is captured at full device resolution. The result is exactly 30 fps with no
  dropped or doubled frames however slow the machine is, and network replies land
  instantly in film time. `s.mark("x")` names an instant that `tour.yaml` can cut on
  (`clip_in: {mark: x, offset: -0.5}`). While recording, use the session's verbs (`tap`,
  `wait`, `type`, `scroll`, `wait_for`), not Playwright's own waits, which need real time.
- `video`: Playwright's `record_video`, in real time. It records CSS pixels as VP8 at about
  1 Mbit, so it is soft, and desktop video uses a true 1920x1080 viewport where the UI is
  small. Fine for reference; use `frames` for the cut.

Captures hide the playtest drawer and scrollbars, and phone shots draw a soft touch ring
on each tap. Shots that stage a festival or drought with the playtest kit clear it again
(the Crier keeps the edition it printed). Shots that close a day or play a real shop rush
are marked heavy and skipped by `--all` unless `--heavy` is passed.

## 3. Build

```
$PY scripts/video/build.py --plan             # the cut list with times; renders nothing
$PY scripts/video/build.py --draft            # 960x540 in under a minute; missing captures show as marked placeholders
$PY scripts/video/build.py --range 20:35      # one stretch at full quality
$PY scripts/video/build.py                    # qa/video/agora_tour.mp4 .webm .jpg .vtt .plan.json
$PY scripts/video/build.py --target-mb 12     # two-pass encodes sized for the web
$PY scripts/video/build.py --encode-only --crf 26 --out qa/video/agora_tour_small   # re-encode the last render
$PY scripts/video/build.py --captions         # burn the captions in (the .vtt is written either way)
$PY scripts/video/build.py --check qa/video/agora_tour.mp4    # codec facts, loudness, A/V drift, a contact sheet
```

How timing works: a beat lasts as long as its rendered line plus the gap after it, so the
picture follows the voice. Inside a beat, shots share the time by `dur` weight, or start on
a spoken phrase with `cue:`. A final build refuses to run with a capture missing; a draft
shows a marked placeholder so the cut can be judged early.

The camera is a 16:9 window moving between two views (`full`, `{zoom, x, y}` or
`{region: [x0, y0, x1, y1]}`) on an eased curve. Every frame is resampled with Lanczos at
sub-pixel precision from a source held at 2-3x output size and piped to ffmpeg as raw RGB,
which is what keeps slow moves free of judder. Keep pans slow: more than about 10 output
pixels of travel per frame starts to strobe at 30 fps. `build.py` warns when a zoom would
enlarge source pixels by more than 1.2x.

Captions are cut into cards at sentence ends and joining words, timed from the line's own
pauses. Burned in, they sit in the lower third, which is also where a phone's buttons are:
give a phone shot `captions: top` or `captions: off`, or let the browser draw the `.vtt`.

Music: put a bed at `scripts/video/music/bed.wav` (or any path) and set `music.file`. It is
looped if short, faded in and out, and ducked `duck_db` under the voice. The master is
levelled to -16 LUFS with true peak at -1.5 dBTP.

## File size

Measured on the test cut, which is the hard case (a detailed painting in constant motion):

| Encode | Bitrate | VMAF | A 108 s film at that rate |
|---|---|---|---|
| H.264 CRF 20 | 7.2 Mbit/s | 98 | 97 MB |
| H.264 CRF 23 (default) | 5.0 Mbit/s | 96 | 68 MB |
| H.264 CRF 26 | 3.3 Mbit/s | 94 | 45 MB |
| H.264 two-pass 1.5 Mbit/s | 1.5 Mbit/s | 85 | 20 MB |
| H.264 two-pass 0.9 Mbit/s | 0.9 Mbit/s | 74 | 12 MB |
| VP9 two-pass 0.9 Mbit/s | 0.9 Mbit/s | 87 | 12 MB |

Most of the film is flat UI, which is far cheaper than the town painting, so the real
numbers will be kinder; `--target-mb` spends the budget where the motion is. At 12 MB the
WebM holds up and the MP4 is visibly softer in the painted push-ins, so list the WebM
first and consider letting the MP4 fallback run to 20 MB.

## The test cut

```
$PY scripts/video/capture.py --all --spec scripts/video/test_pipeline.yaml
$PY scripts/video/voice.py --spec scripts/video/test_pipeline.yaml
$PY scripts/video/build.py --spec scripts/video/test_pipeline.yaml --out qa/video/test_pipeline
```

## What it costs

Gemini TTS (`gemini-3.8-flash-tts`) bills about 25 audio tokens a second at $9 per million,
so roughly $0.0002 per second of speech: a full read of the script (about 100 seconds) is
2 to 3 cents, 8 cents with three takes a beat. A five-voice audition of the opening is
about 5 cents. `--verify` adds well under a cent a line; `--listen` about 2 cents a voice.
Every call is appended to `qa/video/spend.jsonl` and each run prints the running total.
Captures and builds are free. A full-quality build of the film takes a few minutes of CPU.

## Embedding

`agora_tour.mp4` and `.webm` are 1920x1080 at 30 fps, bt709, with `faststart` so playback
begins before the download ends. On the landing page:

```html
<video controls playsinline preload="none" poster="/landing/agora_tour.jpg">
  <source src="/landing/agora_tour.webm" type="video/webm">
  <source src="/landing/agora_tour.mp4" type="video/mp4">
  <track kind="captions" src="/landing/agora_tour.vtt" srclang="en" label="English">
</video>
```

If the captions are burned in, leave the `<track>` out.
