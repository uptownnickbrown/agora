# The tour film

A 1-2 minute tour of Agora for the top of the landing page, cut from the real UI with a
generated voiceover. Six small tools and one spec:

| File | Job |
|---|---|
| `tour.yaml` | The single source of truth: script, voice, timing and the shot list. |
| `storyboard.py` | The script and shot list as a review page (`qa/video/storyboard.html`, plus `.md` to read) before anything is rendered. |
| `review_server.py` | Serves that page on localhost and keeps the answers in `qa/video/decisions.json`. |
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

## 0. Review it first: the storyboard

```
$PY scripts/video/storyboard.py              # writes qa/video/storyboard.html and storyboard.md
$PY scripts/video/review_server.py           # http://localhost:8790/  (--port to change it)
```

Free and quick: nothing is rendered and nothing is billed. The page has the script, the
decisions, a running order and one card per shot. Each thumbnail is the frame `build.py`
would draw for that shot, from the captures on disk, so the framing on the page is the
framing in the film. A shot's words live in `tour.yaml` (`sees`, `why`, and `todo` for what
will be captured instead). The decisions and the alternate wordings offered for a beat are
there too, under `storyboard:` and each beat's `alternates:`.

`storyboard.html` is the review tool. Every decision, every line of the script and every
shot can be answered on the page, with a live word count and running time from the same
pace model `voice.py --estimate` uses. Served by `review_server.py` it loads the saved
answers, autosaves each change and shows when it last saved; if the server stops it says so,
keeps the edits in the browser and sends them when the server is back. Opened straight from
disk it keeps the answers in that browser and offers them as a download. `storyboard.md` is
the same content to read, with no controls.

`review_server.py` uses only the standard library and listens on 127.0.0.1. It serves files
under `qa/video/` (no directory listings), answers `GET /answers`, and on `POST /answers`
writes `qa/video/decisions.json` atomically and appends the same save to
`qa/video/decisions.log.jsonl`. Those two files are all it writes.

The page can also record the voiceover (Chrome; the microphone works on `localhost`). A full
run shows the current script as a teleprompter, counts down, and marks the start of each beat
when space, an arrow or a tap moves to the next line. Any single line can be re-recorded from
its beat. Each take is uploaded the moment it stops (`POST /recordings`, raw audio, with the
beat markers, the exact words read and the microphone settings in a sidecar) and lands in
`qa/video/recordings/full/` or `recordings/beat/` as `<timestamp>[_beatN].webm` plus `.json`.
If the upload fails the take stays in the tab with a retry button. Then:

```
$PY scripts/video/voice.py --from-recordings      # qa/video/voice/own/<beat>.wav, with a report per take
```

cuts the preferred full run at his taps (each cut moved to the nearest pause), swaps in any
single-line takes, applies a 70 Hz high-pass and nothing else, and levels each line by gain
alone. Set `voice.source: own` in `tour.yaml` and `build.py` times every shot to his lines.

The answers file, `qa/video/decisions.json`, has this shape: `version` is 2, `script` names
the script the answers were given against (`v4`) and `beat_count` is its number of beats
(15); `updated_at` is the time of the last change and `submitted_at` is set when "I'm done
reviewing" is pressed and goes back to null on the next edit. `global` holds one string per
decision: `voice` (a voice name), `name` (`AG-uh-ruh` or `uh-GORE-uh`), `captions` (`track`,
`burned` or `none`), `music` (`none`, `bed` or `both`), `pace` (`as_written`, `faster` or
`trim`), `lms_line` (`keep`, `export` or `cut`), `half_hour` (`keep`, `soften` or `cut`) and
`end_card` (the line for the final card, as text). `beats` is keyed by beat number, `"1"` to
`"15"`, each with `status` (`approve`, `change`, `cut`, or null while undecided), `text` (the
line as it now reads, which is the wording to use) and `note`. `shots` is keyed by shot id,
such as `b05_thursday/ceiling`, each with `status` (`keep`, `cut` or `swap`) and `note`.
`notes` is the free text at the end. `touched` lists the decisions that have been set by
hand. `voice_source` is `own` or `tts` (it becomes `own` when he first records), and
`recordings` holds `full` (a list of takes, each with `id`, `file`, `seconds`, `discarded`),
`beats` (the same, per beat number) and `preferred` (`full`: a take id, `beats`: one id per
beat number). Choosing an LMS or half-hour option rewrites beat 11 or beat 2, so the beat's
`text` always agrees with the choice. Answers saved against an earlier script are carried
across when the page loads, by matching text (`review_legacy.json` holds the earlier
script), and only the choices that were made by hand are kept. A server started before
version 2 existed only accepts `version: 1`; the page then saves the same content as
version 1 until that server is restarted.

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

The app must be up (the Vite dev server on :5174, which also serves the Lab harnesses, and
the API on :8001); nothing here starts or restarts a server. Pass `--base` and `--api` for
other ports.

Shots come from two places, and neither one disturbs a world other people are playing in:

- **The Lab.** Most shots open one of the game's own Lab harnesses (`/?lab=shell&...` and
  `/src/game/places/<place>/lab.html?...`). These are the real components on in-memory
  fixtures, so a festival night, a haggle or a sealed forecast is one URL and repeats exactly.
- **A demo visitor.** Instructor console shots sign in the way `/?demo=instructor` does,
  as a visitor of our own in the demo world, and only ever press Preview.

No shot closes a day, changes a scene or signs in as a seeded student.

```
$PY scripts/video/capture.py --list
$PY scripts/video/capture.py town_day town_festival shop_haggle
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
on each tap. A shot can be marked `heavy` (it would change a shared world); `--all` skips
those unless `--heavy` is passed. None of the current shots is.

## 3. Build

```
$PY scripts/video/build.py --plan             # the cut list with times; renders nothing
$PY scripts/video/build.py --draft --captions --label "Draft"   # 960x540 animatic in about a minute, tagged in the corner
$PY scripts/video/build.py --range 20:35      # one stretch at full quality
$PY scripts/video/build.py                    # qa/video/agora_tour.mp4 .webm .jpg .vtt .plan.json
$PY scripts/video/build.py --target-mb 12     # two-pass encodes sized for the web
$PY scripts/video/build.py --encode-only --crf 26 --out qa/video/agora_tour_small   # re-encode the last render
$PY scripts/video/build.py --captions         # burn the captions in (the .vtt is written either way)
$PY scripts/video/build.py --check qa/video/agora_tour.mp4    # codec facts, loudness, A/V drift, a contact sheet
```

How timing works: a beat lasts as long as its rendered line plus the gap after it, so the
picture follows the voice. A line that has not been rendered, or whose words have changed
since it was, is timed from the estimate instead (and plays silent), so a stale recording
can never end up under new words. Inside a beat, shots share the time by `dur` weight, or
start on a spoken phrase with `cue:`. A final build refuses to run with a capture missing;
a draft shows the shot's `stand_in` capture or a marked placeholder.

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
