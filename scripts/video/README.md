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
| `build.py` | Pans, push-ins, tilts, phone-in-frame, two-ups, crossfades, captions, mix, MP4 + WebM + poster. |
| `voiceclean.py` | Clean-up chains for the owner's own recording, and the measurements that judge them. Local only. |
| `music.py` | A quiet synthesised music bed (harp and pad), licence-free, timed to land on the end card. |
| `landing.py` | The landing-page files from a finished render: tour.mp4, tour.webm, tour.vtt, tour-poster.jpg. |
| `edit_page.py` | A review page for a rendered edit: player, shot list with timecodes, notes that save to the review server. |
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
$PY scripts/video/voice.py --from-recordings --ab # also every clean-up version side by side in qa/video/audio_ab/
```

Nothing about his voice leaves the machine: no hosted transcription, no listening model (`--listen`
and `--verify` are for the synthetic voice only). The preferred full run is decoded to 48 kHz mono
(the two channels averaged; ffmpeg's own Opus downmix sums them 3 dB hot), cleaned as one piece by
the chain named in `voice.clean`, and transcribed locally with faster-whisper (`voice.words_model`,
cached per take in `voice/own/words_<take>.json`). The word timings place every beat: each cut sits in
the middle of the pause between two lines, so a missed or early tap does not matter (without
faster-whisper the taps are used, each moved to the nearest pause, and untapped beats are cut at the
pauses nearest their estimated lengths; `voice.own_cuts` overrides any cut, in seconds of the take).
One gain levels the whole take, so the read keeps its own dynamics. Written to `voice/own/`: a WAV per
beat, `master.wav` (the whole cleaned take at -16 LUFS), `roomtone.wav` (his quietest pauses, laid
under the gaps by `build.py`), `timing.json` (each line's speech and the pause he left after it),
`words.json` (word timings per line, which `build.py` uses for cues and captions). A beat's
`widen_pause: 0.75` stretches the longest pause in that line with its own room tone, and `said:`
holds the words he actually read where they differ from `say` (captions follow `said`). Set
`voice.source: own` and `build.py` times the film to his lines: the next line starts after the pause
he left (capped at `voice.max_gap`), plus the beat's `hold`.

### The clean-up chains (`voiceclean.py`)

All versions finish the same way: levelled to -16 LUFS integrated, true peak limited at -1.8 dBTP.
Every version needs about 6 dB of peak control on the loudest syllables to get there (the take's
peaks sit 23 dB over its loudness), done by a fast compressor before the limiter.

- **original**: 70 Hz high-pass (2nd-order Butterworth, zero phase); per-beat levelling (each beat 70% of
  the way to the median beat loudness, at most 4 dB, gain glides in the pauses); peak control (1 ms
  peaks more than 13 dB over the loudness, 4:1, 1 ms attack, 60 ms release); finish.
- **A**: 80 Hz high-pass (2nd-order Butterworth forward and back, 24 dB/oct); plosive control (the band
  under 160 Hz turned down only during a detected pop: a 10 dB rise within 20 ms standing 8 dB or more
  over the 200-2000 Hz band, pulled back to 3 dB under that band, at most 18 dB, held at least 60 ms,
  5 ms look-ahead, 40 ms release); de-esser (4.5-12 kHz only, STFT 512/128, 3:1 above the take's median
  sibilant level + 6 dB, at most 4 dB, 25 ms release); per-beat levelling; compression 2:1, 6 dB soft knee,
  10 ms attack, 150 ms release, threshold set for about 3 dB on the loudest words; peak control; finish.
- **B**: A with dereverberation straight after the high-pass: WPE (nara_wpe; STFT 1024/256, 20 taps,
  delay 3, 3 iterations), then late-reverb suppression (Lebart 2001 model: RT60 0.25 s, 50 ms boundary,
  Wiener gain with a -5 dB floor, smoothed over 3 bins and 3 frames).
- **C (in use; the owner's pick)**: mouth-click repair on the raw take first (8-20 kHz jumps of 26 dB or
  more over the +-10 ms median that last at most 2.5 ms inside words or 8 ms in pauses and fall 20 dB
  within 15 ms; only the band above 2 kHz of those milliseconds is rebuilt by least-squares AR
  interpolation from the 12 ms around it; two passes); 80 Hz high-pass; WPE as B; late-reverb
  suppression at RT60 0.3 s with a -9 dB floor; stationary noise reduction (noise spectrum from the
  take's own pauses, decision-directed Wiener gain, at most 10 dB); then A's plosive control, de-esser,
  levelling, compression and peak control; finish. On his take it repaired 122 clicks (the one he heard
  in the first "Agora" at 1.81 s, and others at 0.91 s and 1.55 s); the word's loudness moved 0.03 dB.

`$PY scripts/video/voiceclean.py --measure FILE` prints the numbers the comparison used: loudness, true
peak, room tone in the pauses, the room tail 40 and 80 ms after word endings, a blind RT60, low-band
energy at the pops, 8-16 kHz balance, consonant burst strength, pause kurtosis (musical noise) and the
click count.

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

Music: set `music.file` or pass `--music FILE` for one build. It is looped if short, faded in and
out, and ducked `duck_db` under the voice. `music.py --seconds S --land T` synthesises a quiet bed
(qa/video/music/bed.wav) whose last chord lands at T. With the owner's voice, his room tone fills the
gaps between lines so the film never drops to digital silence. The master is levelled to -16 LUFS
with true peak at -1.5 dBTP. `--encode-only` reuses the rendered picture and mixes the sound again,
so a with-music copy costs one encode. Burned-in captions render a picture of their own (cached
separately). `--plan` prints each shot's length and how fast its camera moves (more than about 10
pixels a frame at 1080p is flagged).

### Edit 1 (the owner's read)

```
$PY scripts/video/voice.py --from-recordings
$PY scripts/video/build.py --out qa/video/agora_tour_edit1 --label Draft --no-captions --no-webm
$PY scripts/video/build.py --out qa/video/agora_tour_edit1_captions --label Draft --captions --no-webm
$PY scripts/video/music.py --seconds 121.4 --land 117.43
$PY scripts/video/build.py --out qa/video/agora_tour_edit1_music --label Draft --no-captions --no-webm --encode-only --music qa/video/music/bed.wav
$PY scripts/video/edit_page.py --stem qa/video/agora_tour_edit1      # qa/video/edit1.html, at http://localhost:8790/edit1.html
```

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

### The landing-page files (approved edit 1: no music, captions as a track only)

```
$PY scripts/video/build.py --out qa/video/agora_tour_final --no-captions --no-webm     # picture + mix + tour .vtt, no tag
$PY scripts/video/landing.py                                                         # frontend/public/landing/tour.{mp4,webm,vtt} + tour-poster.jpg
$PY scripts/video/edit_page.py --stem qa/video/agora_tour_final --title "Agora tour, landing" --landing final --page qa/video/final.html
```

- `tour.mp4`: H.264 High 1080p30, two-pass 900 kbit/s, keyframes at every cut, AAC stereo 96k, faststart (about 15.3 MB).
- `tour.webm`: VP9 two-pass 660 kbit/s, qmax 48, same keyframes, Opus stereo 64k (about 11.2 MB). Without a keyframe at each
  cut, VP9 smears the first frames of a shot inside a dip (VMAF 12 on those frames; 57 with the keyframe).
- `tour.vtt`: his spoken words (`said:`), timed from local word timings. Over a phone shot a cue sits to the right of
  the phone on the blurred painting (`captions.vtt_phone`), hard-wrapped and split into short cues; over desktop
  screens it keeps the player's place at the bottom. No cue over the end card. Not muxed into the MP4 (browsers
  ignore it there and Safari would list it twice).
- `tour-poster.jpg`: the town painting behind the hub (assets/town/day.webp) cropped 16:9 around the square, with
  no UI and no text, at 1920x1080 under 200 KB (the linework needs a light softening to fit).

### The final capture pass (when the UI has settled)

```
$PY scripts/video/capture.py --all --final        # web :5175, API and worlds from scratchpad/integrate4/wids.json, into qa/video/captures_final/
$PY scripts/video/capture.py --sheet --out qa/video/captures_final
$PY scripts/video/build.py --plan                 # any shot still standing in for a missing re-shoot is named
```

`film.captures` in tour.yaml makes build.py look in captures_final/ first; anything not re-shot comes from captures/
(the approved edit-1 stills), and a shot whose new capture is missing uses its `stand_in` with a warning. New or
changed for the current build: `inst_thisweek` (the dashboard's This week card, beat 2), `inst_lesson` (the one-click
"Shortage by nightfall" lesson, beat 5; previewed, never launched), `inst_brief` (opens at the part that names a
student who needs a nudge), `letter_q2note` (scrolls to "Why not B?"), `guild_standing` (the standing now lives in
the Hall room).
