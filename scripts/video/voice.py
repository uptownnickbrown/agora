"""Voiceover for the tour: each beat's `say` line in tour.yaml becomes one WAV.

  backend/.venv/bin/python scripts/video/voice.py                       # every beat, the yaml's voice
  backend/.venv/bin/python scripts/video/voice.py --beats b1_town,b2_arrive --voice Sulafat
  backend/.venv/bin/python scripts/video/voice.py --audition --voices Sulafat,Achird,Gacrux --beats 1-3
  backend/.venv/bin/python scripts/video/voice.py --audition --full --voices Sulafat,Gacrux
  backend/.venv/bin/python scripts/video/voice.py --verify              # transcribe and diff against the script
  backend/.venv/bin/python scripts/video/voice.py --estimate            # cost of a full render, no calls made
  backend/.venv/bin/python scripts/video/voice.py --from-recordings     # the owner's own takes from the review page

With --from-recordings nothing is synthesised and nothing leaves the machine. The take marked "use
this one" on the review page is decoded to 48 kHz mono, cleaned as a whole by the chain named in
`voice.clean` (voiceclean.py; default C, the owner's pick), cut into beats at the taps made while
reading (each cut moved to the nearest pause; untapped beats are cut at the pauses nearest their
estimated lengths, or at `voice.own_cuts`), and written one WAV per beat with one gain for the whole
take, so the read keeps its own dynamics. Also written: master.wav (the whole cleaned take at -16
LUFS), roomtone.wav (for the gaps), timing.json (each line's speech and the natural pause after it),
words.json (word timings from a local Whisper model when faster-whisper is installed, for exact
cues and captions). A beat's `widen_pause: 0.8` stretches the longest pause in that line.
Set `voice.source: own` in tour.yaml and build.py times the film to them.

Provider: Gemini TTS (TTS_MODEL in common.py) through the Interactions API on v1beta. The
line goes in verbatim; the yaml's `voice.style` plus the beat's optional `direction` go in
the `speech_metadata` annotation. GEMINI_API_KEY is read from ROOT/.env and never printed.

Output: 48 kHz mono 16-bit WAV per beat in qa/video/voice/<Voice>/<beat id>.wav, silence
trimmed (40 ms lead-in, 150 ms tail kept), levelled to -19 LUFS with true peak under
-2 dBTP. The raw take is cached in qa/video/cache/tts/ by a hash of model, voice, style
and text, so an unchanged line is never billed twice and `voice.max_pause` / `voice.tempo`
can be changed for free; `--force` renders again (a new take).
Every call is written to qa/video/spend.jsonl and the running total is printed.

Prebuilt voices (30): Zephyr (bright), Puck (upbeat), Charon (informative), Kore (firm),
Fenrir (excitable), Leda (youthful), Orus (firm), Aoede (breezy), Callirrhoe (easy-going),
Autonoe (bright), Enceladus (breathy), Iapetus (clear), Umbriel (easy-going), Vindemiatrix
(gentle), Sadaltager (knowledgeable), Algieba (smooth), Despina (smooth), Erinome (clear),
Algenib (gravelly), Rasalgethi (informative), Laomedeia (upbeat), Achernar (soft), Alnilam
(firm), Schedar (even), Gacrux (mature), Pulcherrima (forward), Achird (friendly),
Zubenelgenubi (casual), Sadachbia (lively), Sulafat (warm).
"""
from __future__ import annotations

import argparse
import base64
import html
import io
import json
import math
import os
import re
import shutil
import sys
import threading
import time
import warnings
import wave
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np

from common import (AUDIO_TOKENS_PER_S, AUDITIONS, CACHE, estimate_seconds, LISTEN_MODEL, LISTEN_PRICE, SR, TTS_MODEL, TTS_PRICE,
                    VOICE_DIR, audio_report, ffmpeg, load_env, load_tour, normalise, read_wav, run, sha, silences,
                    spend_record, spend_total, trim_silence, write_wav)

JUDGE_MODEL, JUDGE_PRICE = "gemini-3.1-pro-preview", {"in": 2.00, "out": 12.00}
warnings.filterwarnings("ignore", message="Interactions usage is experimental")
_local = threading.local()


def client():
    """One Gemini client per thread (the SDK client is not safe to share across threads)."""
    from google import genai

    if not hasattr(_local, "c"):
        load_env()
        key = os.environ.get("GEMINI_API_KEY")
        if not key:
            raise SystemExit("GEMINI_API_KEY is not set (put it in ROOT/.env)")
        _local.c = genai.Client(api_key=key, http_options={"api_version": "v1beta"})
    return _local.c


def instruction(style: str, direction: str) -> str:
    style, direction = (style or "").strip(), (direction or "").strip()
    if style and direction:
        return f"{style.rstrip('.')}; for this line: {direction}"
    return style or direction


def estimate_usd(text: str) -> float:
    words = len(text.split())
    return (len(text) / 3 * TTS_PRICE["in"] + (words / 2.5 + 1) * AUDIO_TOKENS_PER_S * TTS_PRICE["out"]) / 1e6


# ================================================================== provider
def _decode(data: bytes, raw_rate: int = 24000) -> tuple[np.ndarray, int]:
    if data[:4] == b"RIFF":
        try:
            with wave.open(io.BytesIO(data)) as w:
                sr, ch, sw = w.getframerate(), w.getnchannels(), w.getsampwidth()
                raw = w.readframes(w.getnframes())
            if sw == 2:
                x = np.frombuffer(raw, "<i2").astype(np.float32) / 32768
                return (x.reshape(-1, ch).mean(axis=1) if ch > 1 else x), sr
        except Exception:
            pass
        i = data.find(b"data")              # a streaming header with unknown sizes: skip to the samples
        data = data[i + 8:] if i >= 0 else data[44:]
    return np.frombuffer(data[: len(data) // 2 * 2], "<i2").astype(np.float32) / 32768, raw_rate


def _to_48k(x: np.ndarray, sr: int) -> np.ndarray:
    from scipy.signal import resample_poly

    if sr == SR:
        return x.astype(np.float32)
    g = math.gcd(SR, sr)
    return resample_poly(x, SR // g, sr // g).astype(np.float32)


def speak(text: str, voice: str, style: str, purpose: str) -> np.ndarray:
    """One billed call. Returns the raw line at 48 kHz mono."""
    content = {"type": "text", "text": text}
    if style:
        content["annotations"] = [{"type": "speech_metadata", "style": style}]
    last = None
    for attempt in range(4):
        try:
            it = client().interactions.create(
                model=TTS_MODEL,
                input=[{"type": "user_input", "content": [content]}],
                response_format={"type": "audio"},
                generation_config={"speech_config": [{"voice": voice}]},
                store=False,
            )
            audio = getattr(it, "output_audio", None)
            if not audio or not getattr(audio, "data", None):
                raise RuntimeError(f"no audio in the response: {str(it)[:200]}")
            break
        except Exception as exc:
            last = exc
            msg = str(exc)
            if attempt == 3 or not re.search(r"429|500|502|503|504|deadline|timeout|unavailable|no audio", msg, re.I):
                raise
            time.sleep(4 * (attempt + 1))
    else:
        raise last
    usage = getattr(it, "usage", None)
    t_in = getattr(usage, "total_input_tokens", None) or 0
    t_out = getattr(usage, "total_output_tokens", None) or 0
    x, sr = _decode(base64.b64decode(audio.data))
    if not t_out:
        t_out = int(len(x) / sr * AUDIO_TOKENS_PER_S)
    usd = (t_in * TTS_PRICE["in"] + t_out * TTS_PRICE["out"]) / 1e6
    spend_record(purpose, usd, model=TTS_MODEL, voice=voice, tokens_in=t_in, tokens_out=t_out)
    return _to_48k(x, sr)


def close_pauses(x: np.ndarray, cap: float, sr: int = SR) -> np.ndarray:
    """Shorten any pause longer than `cap` seconds to `cap`, cutting from the middle of the silence."""
    out, pos, fade = [], 0, int(0.012 * sr)
    x = x.copy()
    for a, b in silences(x, sr, min_s=cap + 0.05):
        cut = (b - a) - cap
        if cut <= 0.03 or a < 0.02 or b > len(x) / sr - 0.02:
            continue
        mid = (a + b) / 2
        i, j = int((mid - cut / 2) * sr), int((mid + cut / 2) * sr)
        seg = x[pos:i].copy()
        seg[-fade:] *= np.linspace(1, 0, fade)
        out.append(seg)
        x[j:j + fade] *= np.linspace(0, 1, fade)
        pos = j
    out.append(x[pos:])
    return np.concatenate(out)


def retime(x: np.ndarray, tempo: float) -> np.ndarray:
    """Pitch-preserving speed change (ffmpeg atempo), for nudging a read a few percent."""
    if abs(tempo - 1.0) < 0.004:
        return x
    r = run([ffmpeg(), "-v", "error", "-f", "f32le", "-ar", SR, "-ac", 1, "-i", "-", "-af", f"atempo={tempo:.4f}",
             "-f", "f32le", "-ar", SR, "-ac", 1, "-"], input=x.astype("<f4").tobytes())
    return np.frombuffer(r.stdout, "<f4").copy()


def render(text: str, voice: str, style: str, purpose: str, force: bool = False,
           max_pause: float | None = None, tempo: float = 1.0, take: int = 0) -> tuple[np.ndarray, bool]:
    """A levelled, trimmed line and whether the take came from the cache. The cache holds the raw
    take, so changing `max_pause` or `tempo` re-shapes the same take without another call."""
    key = sha(TTS_MODEL, voice, style, text)
    path = CACHE / "tts" / (f"{voice}-{key}.wav" if take == 0 else f"{voice}-{key}-t{take}.wav")
    cached = path.exists() and not force
    if cached:
        raw = read_wav(path)
    else:
        raw = speak(text, voice, style, purpose)
        write_wav(path, raw)
    x = trim_silence(raw, SR)
    if max_pause:
        x = close_pauses(x, float(max_pause))
    render.last_path[(voice, text, take)] = path
    return normalise(retime(x, tempo), SR), cached


render.last_path = {}


# ================================================================== the script
def pick_beats(spec: dict, sel: str | None) -> list[dict]:
    beats = [b for b in spec["beats"] if str(b.get("say") or "").strip()]
    if not sel:
        return beats
    out = []
    for part in sel.split(","):
        part = part.strip()
        m = re.fullmatch(r"(\d+)-(\d+)", part)
        if m:
            out += beats[int(m.group(1)) - 1:int(m.group(2))]
        elif part.isdigit():
            out.append(beats[int(part) - 1])
        else:
            out += [b for b in beats if b["id"] == part]
    return out


def say_text(beat: dict) -> str:
    return " ".join(str(beat["say"]).split())


def spoken_text(spec: dict, beat: dict) -> str:
    """The line as sent to the voice: `voice.pronounce` respells words the voice says wrongly
    (pronounce: {Agora: "AG-uh-ruh"}) without changing the captions."""
    text = say_text(beat)
    for word, how in ((spec.get("voice") or {}).get("pronounce") or {}).items():
        text = re.sub(rf"\b{re.escape(str(word))}\b", str(how), text)
    return text


def render_beats(spec: dict, beats: list[dict], voice: str, style: str, outdir: Path, force: bool,
                 workers: int = 4, takes: int = 1, check: bool = False) -> list[dict]:
    """Render each beat. With takes > 1, every beat is read that many times and the take whose pace is
    nearest the voice's own typical pace (`voice.wpm`, or the median of the first takes) is kept, so a
    line that came out rushed or ponderous next to its neighbours is replaced by a steadier reading."""
    outdir.mkdir(parents=True, exist_ok=True)
    v = spec.get("voice") or {}
    max_pause, tempo = v.get("max_pause"), float(v.get("tempo") or 1.0)

    def one(job):
        beat, take = job
        text = spoken_text(spec, beat)
        x, cached = render(text, voice, instruction(style, beat.get("direction", "")),
                           f"voice:{voice}:{beat['id']}" + (f":t{take}" if take else ""),
                           force, max_pause, tempo, take)
        return beat["id"], take, x, cached, len(say_text(beat).split()) / max(len(x) / SR, 0.1) * 60

    jobs = [(b, k) for b in beats for k in range(max(1, takes))]
    got: dict[str, list] = {}
    with ThreadPoolExecutor(max_workers=max(1, min(workers, len(jobs)))) as pool:
        futs = [(j, pool.submit(one, j)) for j in jobs]
        for (b, k), f in futs:
            try:
                bid, take, x, cached, wpm = f.result()
                got.setdefault(bid, []).append((take, x, cached, wpm))
            except Exception as exc:
                print(f"  {voice:<12} {b['id']:<16} take {k} FAILED: {str(exc)[:300]}", file=sys.stderr, flush=True)
    firsts = [t[0][3] for t in got.values() if t and len(t[0][1]) / SR > 6]    # short lines run slow by nature
    target = float(v.get("wpm") or (np.median(firsts) if firsts else 150))
    rows = []
    mpath = outdir / "lines.json"                 # what each wav on disk says, so build.py can spot a stale line
    manifest = json.loads(mpath.read_text()) if mpath.exists() else {}
    for b in beats:
        cands = got.get(b["id"])
        if not cands:
            continue
        take, x, cached, wpm = min(cands, key=lambda c: abs(c[3] - target))
        if check and len(cands) > 1:
            # a machine listen: if the steadiest take seems to misread a word, prefer a clean one
            text, sent = say_text(b), spoken_text(spec, b)
            heard = {take: misreads(text, transcribe(render.last_path[(voice, sent, take)]))}
            if heard[take]:
                for c in cands:
                    if c[0] not in heard:
                        heard[c[0]] = misreads(text, transcribe(render.last_path[(voice, sent, c[0])]))
                best = min(cands, key=lambda c: (len(heard[c[0]]), abs(c[3] - target)))
                print(f"  {voice:<12} {b['id']:<16} take {take} heard as {heard[take]}; "
                      + (f"using take {best[0]}" + (f" (heard as {heard[best[0]]})" if heard[best[0]] else " (clean)")
                         if best[0] != take else "no cleaner take, keeping it"), flush=True)
                take, x, cached, wpm = best
        write_wav(outdir / f"{b['id']}.wav", x)
        manifest[b["id"]] = say_text(b)
        rep = audio_report(x)
        rep.update(id=b["id"], cached=cached, words=len(say_text(b).split()), wpm=round(wpm), take=take)
        rows.append(rep)
        others = ", ".join(f"{c[3]:.0f}" for c in cands if c[0] != take)
        print(f"  {voice:<12} {rep['id']:<16} {rep['seconds']:6.2f}s  {rep['wpm']:3d} wpm  {rep['lufs']:6.1f} LUFS  "
              f"peak {rep['true_peak_db']:5.1f}  longest pause {rep['longest_pause_s']:.2f}s"
              + (f"  take {take} of {len(cands)} (others {others} wpm)" if len(cands) > 1 else "")
              + ("  (cached)" if cached else ""), flush=True)
    mpath.write_text(json.dumps(manifest, indent=1))
    if takes > 1:
        print(f"  {voice:<12} pace target {target:.0f} wpm")
    return rows


def assemble(spec: dict, beats: list[dict], vdir: Path) -> tuple[np.ndarray, list[dict]]:
    """The beats as they will sit in the film: lead-in, the lines with their gaps, tail."""
    v = spec.get("voice") or {}
    gap, lead, tail = float(v.get("gap", 0.45)), float(v.get("lead", 0.6)), float(v.get("tail", 1.5))
    parts, cues, t = [np.zeros(int(lead * SR), np.float32)], [], lead
    for i, b in enumerate(beats):
        p = vdir / f"{b['id']}.wav"
        if not p.exists():
            continue
        x = read_wav(p)
        cues.append({"id": b["id"], "start": round(t, 3), "dur": round(len(x) / SR, 3)})
        g = float(b.get("gap", gap)) if i < len(beats) - 1 else tail
        parts += [x, np.zeros(int(g * SR), np.float32)]
        t += len(x) / SR + g
    return np.concatenate(parts), cues


# ================================================================== verify (a listening pass by machine)
def transcribe(path: Path) -> str:
    from google.genai import types

    data = path.read_bytes()
    r = client().models.generate_content(
        model=LISTEN_MODEL,
        contents=[types.Part.from_bytes(data=data, mime_type="audio/wav"),
                  "Transcribe this recording word for word. Output only the words spoken, nothing else."])
    u = getattr(r, "usage_metadata", None)
    t_in = getattr(u, "prompt_token_count", None) or int(len(data) / 2 / SR * 32)
    t_out = getattr(u, "candidates_token_count", None) or 100
    spend_record(f"verify:{path.parent.name}:{path.stem}", (t_in * LISTEN_PRICE["in"] + t_out * LISTEN_PRICE["out"]) / 1e6,
                 model=LISTEN_MODEL)
    return (r.text or "").strip()


_NUM = {"one": "1", "two": "2", "three": "3", "four": "4", "five": "5", "six": "6", "seven": "7", "eight": "8",
        "nine": "9", "ten": "10", "first": "1st", "second": "2nd", "third": "3rd", "tenth": "10th"}


def _words(s: str) -> list[str]:
    return [_NUM.get(w, w) for w in re.findall(r"[a-z0-9]+", s.lower().replace("’", "").replace("'", ""))]


def misreads(want: str, got: str) -> list[str]:
    """Differences between script and transcript that look like a wrong word rather than a spelling
    choice of the transcriber (shop front / shopfront, Pipp / Pip, student's / students')."""
    import difflib

    a, b = _words(want), _words(got)
    out = []
    for tag, i1, i2, j1, j2 in difflib.SequenceMatcher(a=a, b=b, autojunk=False).get_opcodes():
        if tag == "equal":
            continue
        x, y = "".join(a[i1:i2]), "".join(b[j1:j2])
        if x.rstrip("s") == y.rstrip("s") or difflib.SequenceMatcher(a=x, b=y).ratio() >= 0.8:
            continue
        out.append(f"{' '.join(a[i1:i2]) or '(nothing)'} -> {' '.join(b[j1:j2]) or '(nothing)'}")
    return out


def verify(beats: list[dict], vdir: Path) -> int:
    bad = 0
    for b in beats:
        p = vdir / f"{b['id']}.wav"
        if not p.exists():
            print(f"  {b['id']}: not rendered")
            continue
        diffs = misreads(say_text(b), transcribe(p))
        print(f"  {b['id']:<16} " + (f"heard differently: {'; '.join(diffs[:6])}" if diffs else "word for word"))
        bad += 1 if diffs else 0
    return bad


def listen(path: Path, brief: str) -> dict:
    """A voice director's notes from a model that can hear, since the person running this may not be
    able to. Advice for a shortlist only: the owner's ears decide."""
    from google.genai import types

    prompt = ("You are a voice director choosing the narrator for a 90 second film about Agora, an economics "
              "classroom game set in a painted storybook market town. The brief for the read: " + brief + " "
              "Listen to this take and reply in JSON with keys: warmth, wryness, unhurried, naturalness, clarity "
              "(each an integer 1-10, be a hard marker and use the whole range), presentation (female or male "
              "presenting), pace_note, pronunciation (how 'Agora' and any unusual words are said, and anything "
              "misread), artefacts (list of glitches, clipped words, odd pauses or tonal jumps, with rough "
              "timestamps; empty if none), one_line (how the voice comes across), verdict (shortlist, maybe or pass).")
    r = client().models.generate_content(
        model=JUDGE_MODEL,
        contents=[types.Part.from_bytes(data=path.read_bytes(), mime_type="audio/wav"), prompt],
        config=types.GenerateContentConfig(response_mime_type="application/json"))
    u = getattr(r, "usage_metadata", None)
    t_in = getattr(u, "prompt_token_count", None) or 2000
    t_out = (getattr(u, "candidates_token_count", None) or 400) + (getattr(u, "thoughts_token_count", None) or 0)
    spend_record(f"listen:{path.stem}", (t_in * JUDGE_PRICE["in"] + t_out * JUDGE_PRICE["out"]) / 1e6, model=JUDGE_MODEL)
    try:
        out = json.loads(r.text)
        return out[0] if isinstance(out, list) else out
    except Exception:
        return {"raw": (r.text or "")[:600]}


# ================================================================== auditions page
def write_index(spec: dict) -> Path:
    """auditions/index.html: every sample on disk with a player, grouped by voice."""
    style = " ".join(str((spec.get("voice") or {}).get("style", "")).split())
    meta_path = AUDITIONS / "auditions.json"
    meta = json.loads(meta_path.read_text()) if meta_path.exists() else {}
    cards = []
    for voice in sorted((v for v in meta if not v.startswith("_")), key=lambda v: (-len(meta[v].get("full", {}) or {}), v)):
        m = meta[voice]
        rows = []
        for kind, label in (("full", "Full script"), ("opening", "Beats 1 to 3")):
            e = m.get(kind)
            if not e:
                continue
            rows.append(
                f'<div class="take"><div class="what"><b>{label}</b><span>{e["seconds"]:.1f} s · {e["wpm"]} words a minute'
                f' · {e["lufs"]:.1f} LUFS · peak {e["true_peak_db"]:.1f} dB · longest pause {e["longest_pause_s"]:.2f} s</span></div>'
                f'<audio controls preload="none" src="{html.escape(e["file"])}"></audio></div>')
        cards.append(f'<section><h2>{html.escape(voice)} <small>{html.escape(m.get("note", ""))}</small></h2>{"".join(rows)}</section>')
    extras = meta.get("_extras") or []
    if extras:
        rows = "".join(
            f'<div class="take"><div class="what"><b>{html.escape(e["label"])}</b><span>{html.escape(e.get("note", ""))}</span></div>'
            f'<audio controls preload="none" src="{html.escape(e["file"])}"></audio></div>' for e in extras)
        cards.append(f'<section><h2>The name</h2>{rows}</section>')
    lines = "".join(f"<li>{html.escape(say_text(b))}</li>" for b in spec["beats"] if b.get("say"))
    page = f"""<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Agora tour voices</title>
<link href="https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,600;9..144,700&family=Inter:wght@400;500;600&display=swap" rel="stylesheet">
<style>
:root {{ --parchment:#F6EFDD; --paper:#FBF6E7; --forest:#2D4A3A; --ink:#3B3023; --wood:#8A6A48; --gold:#D9A93F; }}
* {{ box-sizing:border-box }} body {{ margin:0; background:var(--parchment); color:var(--ink); font:16px/1.5 Inter,system-ui,sans-serif }}
main {{ max-width:860px; margin:0 auto; padding:40px 20px 80px }}
h1 {{ font:700 40px/1.1 Fraunces,Georgia,serif; margin:0 0 6px }} .style {{ color:#6b5a45; margin:0 0 28px; max-width:64ch }}
section {{ background:var(--paper); border:1px solid #e3d7bb; border-radius:16px; padding:18px 20px; margin:0 0 14px; box-shadow:0 2px 0 #e9dfc6 }}
h2 {{ font:600 24px/1.2 Fraunces,Georgia,serif; margin:0 0 10px }} h2 small {{ font:500 14px Inter,sans-serif; color:var(--wood); margin-left:8px }}
.take {{ display:grid; grid-template-columns:1fr minmax(240px,360px); gap:14px; align-items:center; padding:8px 0; border-top:1px solid #efe6cf }}
.take:first-of-type {{ border-top:0 }} .what b {{ display:block }} .what span {{ font-size:13px; color:#6b5a45; font-variant-numeric:tabular-nums }}
audio {{ width:100%; height:40px }} ol {{ padding-left:22px; color:#4d4031 }} ol li {{ margin:0 0 8px }}
h3 {{ font:600 20px Fraunces,Georgia,serif; margin:34px 0 10px }}
@media (max-width:640px) {{ .take {{ grid-template-columns:1fr }} h1 {{ font-size:32px }} }}
</style></head><body><main>
<h1>Agora tour voices</h1>
<p class="style">{html.escape(style)}</p>
{"".join(cards)}
<h3>The script</h3><ol>{lines}</ol>
</main></body></html>"""
    out = AUDITIONS / "index.html"
    out.write_text(page)
    return out


VOICE_NOTES = {
    "Sulafat": "warm", "Achird": "friendly", "Gacrux": "mature", "Algieba": "smooth", "Charon": "informative",
    "Vindemiatrix": "gentle", "Umbriel": "easy-going", "Callirrhoe": "easy-going", "Sadaltager": "knowledgeable",
    "Achernar": "soft", "Schedar": "even", "Iapetus": "clear", "Despina": "smooth", "Aoede": "breezy",
    "Algenib": "gravelly", "Rasalgethi": "informative", "Enceladus": "breathy", "Zubenelgenubi": "casual",
}


def audition(spec: dict, voices: list[str], beats: list[dict], style: str, full: bool, force: bool,
             takes: int = 1, check: bool = False) -> int:
    AUDITIONS.mkdir(parents=True, exist_ok=True)
    meta_path = AUDITIONS / "auditions.json"
    meta = json.loads(meta_path.read_text()) if meta_path.exists() else {}
    kind = "full" if full else "opening"
    words = sum(len(say_text(b).split()) for b in beats)
    status = 0
    for v in voices:
        vdir = AUDITIONS / v
        rows = render_beats(spec, beats, v, style, vdir, force, takes=takes, check=check)
        if len(rows) < len(beats):
            status = 1
            continue
        mix, cues = assemble(spec, beats, vdir)
        name = f"{v}_{'full' if full else 'beats1-3'}.wav"
        write_wav(AUDITIONS / name, mix)
        rep = audio_report(mix)
        spoken = sum(r["seconds"] for r in rows)
        rep.update(file=name, wpm=round(words / spoken * 60), spoken_s=round(spoken, 2), beats=cues,
                   clipped=sum(r["clipped_samples"] for r in rows),
                   longest_pause_s=max(r["longest_pause_s"] for r in rows))
        meta.setdefault(v, {"note": VOICE_NOTES.get(v, "")})[kind] = rep
        print(f"  {v:<12} {kind}: {rep['seconds']:.1f}s in the film ({spoken:.1f}s spoken, {rep['wpm']} wpm), "
              f"{rep['lufs']:.1f} LUFS, peak {rep['true_peak_db']:.1f} dB, clipped samples {rep['clipped']}", flush=True)
    meta_path.write_text(json.dumps(meta, indent=1))
    print(f"  page: {write_index(spec)}")
    return status


# ================================================================== the owner's own recordings
# Everything here is local: the owner's voice is never sent to any service (no --listen, no --verify on it).
def noise_floor_db(x: np.ndarray, sr: int = SR) -> float:
    """How loud the room is when nobody is speaking: the quietest tenth of 50 ms windows, in dBFS."""
    win = int(0.05 * sr)
    n = len(x) // win
    if n < 4:
        return float("-inf")
    rms = np.sqrt((x[:n * win].reshape(n, win) ** 2).mean(axis=1))
    return 20 * math.log10(max(float(np.percentile(rms, 10)), 1e-7))


def refine_cut(x: np.ndarray, t: float, window: float = 0.8, sr: int = SR) -> float:
    """Move a tapped beat boundary to the middle of the nearest pause, if there is one close by."""
    near = [((a + b) / 2, b - a) for a, b in silences(x, sr, floor_db=-34.0, min_s=0.14) if abs((a + b) / 2 - t) <= window or a <= t <= b]
    return min(near, key=lambda g: abs(g[0] - t))[0] if near else t


def fill_cuts(x: np.ndarray, cuts: dict, beats: list, start: float, end: float) -> None:
    """Beats the reader did not tap (usually the last ones): share the stretch after the last tap by each
    line's estimated length and snap every boundary to the nearest pause."""
    todo = [n for n in beats if n not in cuts]
    if not todo:
        return
    est = [estimate_seconds(t) for _, t in [(n, beats[n]) for n in todo]]
    seg_start = start
    gaps = [((a + b) / 2) for a, b in silences(x, SR, floor_db=-34.0, min_s=0.14) if start < (a + b) / 2 < end]
    for k, n in enumerate(todo):
        cuts[n] = seg_start
        if k + 1 < len(todo):
            want = seg_start + (end - seg_start) * est[k] / sum(est[k:])
            seg_start = min(gaps, key=lambda g: abs(g - want)) if gaps else want


def spans_from_words(x: np.ndarray, words: list[dict], texts: dict) -> dict:
    """Each beat's speech (start, end) in the take, from local word timings matched to the beats' words
    (difflib), with the edges moved onto the nearest silence boundary so no syllable is clipped."""
    import difflib

    norm = lambda w: re.sub(r"[^a-z0-9']", "", w.lower().replace("\u2019", "'"))
    sw = [(n, w) for n, t in texts.items() for w in t.split()]
    sm = difflib.SequenceMatcher(None, [norm(w) for _, w in sw], [norm(w["w"]) for w in words], autojunk=False)
    owner = [None] * len(words)
    for op, i1, i2, j1, j2 in sm.get_opcodes():
        for k in range(j1, j2):
            owner[k] = sw[min(i1 + (k - j1) if op != "insert" else i1, len(sw) - 1)][0]
    gaps = silences(x, SR, floor_db=-38, min_s=0.06)
    out = {}
    for n in texts:
        ws = [w for w, o in zip(words, owner) if o == n]
        if not ws:
            continue
        s0, e0 = ws[0]["s"], ws[-1]["e"]
        on = [g[1] for g in gaps if s0 - 0.35 <= g[1] <= s0 + 0.15]
        off = [g[0] for g in gaps if e0 - 0.15 <= g[0] <= e0 + 0.35]
        out[n] = (min(on, key=lambda t: abs(t - s0)) if on else s0, min(off, key=lambda t: abs(t - e0)) if off else e0)
    return out


def take_report(name: str, raw: np.ndarray) -> dict:
    from common import lufs, true_peak_db

    rep = {"take": name, "seconds": round(len(raw) / SR, 1), "lufs": round(lufs(raw), 1), "true_peak_db": round(true_peak_db(raw), 1),
           "noise_floor_db": round(noise_floor_db(raw), 1), "clipped_samples": int((np.abs(raw) >= 0.999).sum())}
    say = []
    if rep["clipped_samples"] > 20:
        say.append("it clipped: move back or turn the input down and record it again")
    if rep["true_peak_db"] < -18:
        say.append("it is very quiet: move closer or turn the input up")
    if rep["noise_floor_db"] > -50:
        say.append("the room is noisy between the words: find a quieter spot or turn off what hums")
    rep["verdict"] = "; ".join(say) if say else "good to use"
    return rep


def speech_span(x: np.ndarray, a: float, b: float) -> tuple[float, float]:
    """Where speech starts and stops between two cuts (relative to the region's own loudest moment)."""
    seg = x[int(a * SR):int(b * SR)]
    win = max(1, int(0.01 * SR))
    env = np.sqrt(np.convolve(seg * seg, np.ones(win) / win, mode="same"))
    loud = np.flatnonzero(env > max(env.max() * 10 ** (-40 / 20), 1e-6))
    if not len(loud):
        return a, b
    return a + loud[0] / SR, a + loud[-1] / SR


def widen_pause(y: np.ndarray, to: float) -> tuple[np.ndarray, float, float]:
    """Stretch the longest pause inside a line to `to` seconds by looping its own middle (room tone and all).
    Returns the line, where the pause was, and how much was added."""
    gaps = [g for g in silences(y, SR, floor_db=-38, min_s=0.12) if g[0] > 0.05 and g[1] < len(y) / SR - 0.05]
    if not gaps:
        return y, 0.0, 0.0
    a, b = max(gaps, key=lambda g: g[1] - g[0])
    add = to - (b - a)
    if add <= 0.02:
        return y, a, 0.0
    i0, i1 = int((a + 0.3 * (b - a)) * SR), int((a + 0.7 * (b - a)) * SR)
    piece = y[i0:i1]
    xf = min(int(0.03 * SR), len(piece) // 3)
    need, fill = int(add * SR), np.zeros(0, np.float32)
    while len(fill) < need + xf:
        if len(fill) >= xf:
            r = np.linspace(0, 1, xf, dtype=np.float32)
            fill = np.concatenate([fill[:-xf], fill[-xf:] * (1 - r) + piece[:xf] * r, piece[xf:]])
        else:
            fill = piece.copy()
    fill = fill[:need]
    mid = int((a + b) / 2 * SR)
    return np.concatenate([y[:mid], fill, y[mid:]]).astype(np.float32), (a + b) / 2, add


def roomtone(y: np.ndarray, seconds: float = 6.0) -> np.ndarray:
    """A loop of the take's quietest pauses (no breaths), joined with short crossfades."""
    from voiceclean import pauses

    spans = sorted(pauses(y, min_s=0.35), key=lambda g: float((y[int(g[0] * SR):int(g[1] * SR)] ** 2).mean()))
    keep = spans[:max(4, len(spans) // 3)]
    xf = int(0.04 * SR)
    out = np.zeros(0, np.float32)
    for a, b in sorted(keep):
        seg = y[int(a * SR):int(b * SR)]
        if len(seg) <= 2 * xf:
            continue
        if len(out):
            r = np.linspace(0, 1, xf, dtype=np.float32)
            out = np.concatenate([out[:-xf], out[-xf:] * (1 - r) + seg[:xf] * r, seg[xf:]])
        else:
            out = seg.copy()
        if len(out) >= seconds * SR:
            break
    return out


def local_words(take_id: str, x: np.ndarray, outdir: Path, model: str = "medium.en") -> list[dict] | None:
    """Word timings for the take from a local Whisper model (faster-whisper, CPU). Cached per take.
    None when faster-whisper is not installed: cues and captions then fall back to the pause model."""
    cache = outdir / f"words_{take_id}.json"
    if cache.exists():
        return json.loads(cache.read_text())
    try:
        from faster_whisper import WhisperModel
        from scipy.signal import resample_poly
    except ImportError:
        print("  (faster-whisper is not installed: captions and cues use the pause model instead of word timings)")
        return None
    print(f"  transcribing the take locally with {model} for word timings (once per take)...", flush=True)
    m = WhisperModel(model, device="cpu", compute_type="int8")
    segs, _ = m.transcribe(resample_poly(x, 1, 3).astype(np.float32), language="en", word_timestamps=True, beam_size=5,
                           condition_on_previous_text=False, temperature=0.0)
    words = [{"w": w.word.strip(), "s": round(w.start, 3), "e": round(w.end, 3)} for sg in segs for w in sg.words]
    cache.write_text(json.dumps(words))
    return words


def from_recordings(spec: dict, review: Path, outdir: Path, ab: bool = False) -> int:
    """Turn the takes marked "use this one" on the review page into one cleaned, levelled WAV per beat."""
    import voiceclean as vc
    from common import LINE_LUFS, MASTER_PEAK_DB

    dfile = review / "decisions.json"
    if not dfile.exists():
        print(f"no {dfile}: nothing has been recorded yet", file=sys.stderr)
        return 1
    v = spec.get("voice") or {}
    version = str(v.get("clean", "C"))
    if version not in vc.VERSIONS:
        print(f"voice.clean is {version!r}; it must be one of {', '.join(vc.VERSIONS)}", file=sys.stderr)
        return 2
    rec = (json.loads(dfile.read_text()).get("recordings") or {})
    pref = rec.get("preferred") or {}
    beats = [b for b in spec["beats"] if str(b.get("say") or "").strip()]
    by_n = {str(i + 1): b for i, b in enumerate(beats)}
    pad_in, pad_out = float(v.get("pad_in", 0.08)), float(v.get("pad_out", 0.2))

    def pick(rows: list, want: str | None):
        rows = [r for r in rows or [] if not r.get("discarded") and (review / r["file"]).exists()]
        return next((r for r in rows if r["id"] == want), rows[-1] if rows else None)

    def side(row) -> dict:
        p = (review / row["file"]).with_suffix(".json")
        return json.loads(p.read_text()) if p.exists() else {}

    outdir.mkdir(parents=True, exist_ok=True)
    lines: dict[str, dict] = {}
    reports = []
    full = pick(rec.get("full"), pref.get("full"))
    if full:
        raw = vc.decode(review / full["file"])
        reports.append(take_report(f"full run {full['id']}", raw))
        meta = side(full)
        marks = sorted(meta.get("markers") or [], key=lambda m: m["t"])
        hp = vc.highpass(raw, 80, 2)
        words = local_words(full["id"], raw, outdir, str(v.get("words_model", "medium.en")))
        texts = {n: " ".join(str(b.get("said") or b["say"]).split()) for n, b in by_n.items()}
        from_words = spans_from_words(hp, words, texts) if words else {}
        cuts = {str(m["beat"]): (0.0 if k == 0 else refine_cut(hp, float(m["t"]))) for k, m in enumerate(marks)}
        if len(from_words) == len(by_n):          # the words say where every line is: cut in the middle of the pauses
            o = sorted(from_words, key=lambda n: from_words[n][0])
            cuts = {n: (0.0 if k == 0 else (from_words[o[k - 1]][1] + from_words[n][0]) / 2) for k, n in enumerate(o)}
        for n, t in (v.get("own_cuts") or {}).items():          # an editor's override, in seconds of the take
            cuts[str(n)] = float(t)
        if len(cuts) < len(by_n) and not from_words:
            last = max(cuts.values()) if cuts else 0.0
            nxt = [n for n in by_n if n not in cuts]
            prev = max((n for n in cuts), key=lambda n: cuts[n], default=None)
            # the stretch after the last tap holds the last tapped beat and every untapped one after it
            if prev is not None:
                del cuts[prev]
                fill_cuts(hp, cuts, {n: by_n[n].get("said") or by_n[n]["say"] for n in [prev] + nxt}, last, len(raw) / SR)
            else:
                fill_cuts(hp, cuts, {n: by_n[n].get("said") or by_n[n]["say"] for n in nxt}, 0.0, len(raw) / SR)
            print(f"  beats {', '.join(nxt)} had no tap: cut at the nearest pauses to their estimated lengths")
        order = sorted(cuts, key=lambda n: cuts[n])
        bounds = [cuts[n] for n in order] + [len(raw) / SR]
        spans = {n: from_words.get(n) or speech_span(hp, a, b) for n, a, b in zip(order, bounds, bounds[1:])}
        y, info = vc.process(raw, version, [spans[n] for n in order], final=False)
        master, lim = vc.finish(y)                                       # the whole take at -16 LUFS, kept for reference
        write_wav(outdir / "master.wav", master)
        y, lim = vc.finish(y, target=LINE_LUFS, ceiling=MASTER_PEAK_DB - 3.3)   # mono lines sit 3 dB under the stereo master
        said = {str(e["n"]): e["text"] for e in meta.get("script") or []}
        for k, n in enumerate(order):
            s0, e0 = spans[n]
            lo = max(bounds[k], s0 - pad_in) if k else max(0.0, s0 - pad_in)
            hi = min(bounds[k + 1], e0 + pad_out)
            lines[n] = {"x": y[int(lo * SR):int(hi * SR)].copy(), "t0": lo, "speech": (s0, e0), "text": said.get(n, ""),
                        "src": f"full run, {lo:.2f}s to {hi:.2f}s",
                        "words": [dict(w, s=round(w["s"] - lo, 3), e=round(w["e"] - lo, 3)) for w in words or []
                                  if s0 - 0.15 <= w["s"] < e0 + 0.05] if words else None}
        (outdir / f"take_{version}.json").write_text(json.dumps({"take": full["id"], "version": version, "info": info,
                                                                  "cuts": {n: cuts[n] for n in order}}, indent=1, default=str))
        if ab:
            vc.write_ab(review / full["file"], [spans[n] for n in order])
    for n, rows in (rec.get("beats") or {}).items():
        row = pick(rows, (pref.get("beats") or {}).get(n))
        if row and n in by_n:
            raw1 = vc.decode(review / row["file"])
            reports.append(take_report(f"beat {n} {row['id']}", raw1))
            y1, _ = vc.process(raw1, version, [speech_span(raw1, 0.0, len(raw1) / SR)], final=False)
            y1, _ = vc.finish(trim_silence(y1, SR, lead=pad_in, tail=pad_out), target=LINE_LUFS, ceiling=MASTER_PEAK_DB - 3.3)
            meta = side(row)
            lines[n] = {"x": y1, "t0": None, "speech": None, "text": ((meta.get("script") or [{}])[0]).get("text", ""),
                        "src": "its own take", "words": None}
    if not lines:
        print("no usable takes: record a full run or a line on the review page first", file=sys.stderr)
        return 1
    manifest, timing, wordmap = {}, {}, {}
    print(f"takes (clean-up version {version}):")
    for r in reports:
        print(f"  {r['take']:<34} {r['seconds']:6.1f}s  {r['lufs']:6.1f} LUFS  peak {r['true_peak_db']:5.1f} dB  room {r['noise_floor_db']:6.1f} dB  "
              f"clipped {r['clipped_samples']}  -> {r['verdict']}")
    print("lines:")
    total = 0.0
    order = sorted(lines, key=int)
    for k, n in enumerate(order):
        L, b = lines[n], by_n.get(n)
        if b is None:
            continue
        x = L["x"]
        fi, fo = int(0.006 * SR), int(0.05 * SR)
        x[:fi] *= np.linspace(0, 1, fi, dtype=np.float32)
        x[-fo:] *= np.linspace(1, 0, fo, dtype=np.float32) ** 2
        wd = L["words"]
        if b.get("widen_pause"):
            x, at, add = widen_pause(x, float(b["widen_pause"]))
            if wd and add:
                wd = [dict(w, s=round(w["s"] + (add if w["s"] > at else 0), 3), e=round(w["e"] + (add if w["s"] > at else 0), 3)) for w in wd]
        write_wav(outdir / f"{b['id']}.wav", x)
        text = " ".join(str(b.get("said") or L["text"] or say_text(b)).split())
        manifest[b["id"]] = text
        if wd:
            wordmap[b["id"]] = wd
        nxt = lines.get(order[k + 1]) if k + 1 < len(order) else None
        if L["speech"] and nxt and nxt["speech"]:
            timing[b["id"]] = {"speech_in": round(L["speech"][0] - L["t0"], 3), "speech_out": round(L["speech"][1] - L["t0"] + (len(x) - len(L["x"])) / SR, 3),
                               "natural_gap": round(nxt["speech"][0] - L["speech"][1], 3)}
        total += len(x) / SR
        print(f"  {n:>2} {b['id']:<16} {len(x) / SR:6.2f}s  from {L['src']}" + (f"  (pause widened to {b['widen_pause']}s)" if b.get("widen_pause") else ""))
    (outdir / "lines.json").write_text(json.dumps(manifest, indent=1))
    (outdir / "timing.json").write_text(json.dumps(timing, indent=1))
    (outdir / "words.json").write_text(json.dumps(wordmap, indent=1))
    (outdir / "report.json").write_text(json.dumps(reports, indent=1))
    if full:
        write_wav(outdir / "roomtone.wav", roomtone(y))
    print(f"{len(manifest)} of {len(by_n)} beats, {total:.1f}s of speech, written to {outdir} (clean-up {version}; master.wav is the whole take at -16 LUFS)")
    print("to build with them, set voice.source: own in tour.yaml (build.py then times every shot to these lines)")
    return 0


# ================================================================== cli
def main() -> int:
    ap = argparse.ArgumentParser(description="Render the tour's voiceover with Gemini TTS.")
    ap.add_argument("--spec", help="a tour yaml other than tour.yaml")
    ap.add_argument("--voice", help="override the yaml's voice")
    ap.add_argument("--voices", help="comma list, for --audition")
    ap.add_argument("--style", help="override the yaml's style direction")
    ap.add_argument("--beats", help="ids, numbers or ranges: b1_town,3,5-7 (default: all)")
    ap.add_argument("--audition", action="store_true", help="render into qa/video/auditions/<Voice>/ and write index.html")
    ap.add_argument("--full", action="store_true", help="with --audition: the whole script rather than beats 1-3")
    ap.add_argument("--force", action="store_true", help="ignore the cache (a fresh take, billed again)")
    ap.add_argument("--takes", type=int, help="read each beat this many times and keep the steadiest pace "
                                              "(default: voice.takes in the yaml, else 1)")
    ap.add_argument("--verify", action="store_true", help="transcribe the rendered lines and diff against the script")
    ap.add_argument("--listen", action="store_true",
                    help="with --audition: a hearing model's director's notes per voice (auditions/listen_notes.json)")
    ap.add_argument("--estimate", action="store_true")
    ap.add_argument("--from-recordings", action="store_true",
                    help="use the takes recorded on the review page: cut, clean lightly and level them into qa/video/voice/own/")
    ap.add_argument("--review-dir", help="where decisions.json and recordings/ live (default qa/video)")
    ap.add_argument("--ab", action="store_true", help="with --from-recordings: also write every clean-up version to qa/video/audio_ab/")
    a = ap.parse_args()

    spec = load_tour(Path(a.spec) if a.spec else None)
    v = spec.get("voice") or {}
    style = a.style if a.style is not None else " ".join(str(v.get("style", "")).split())
    before = spend_total()
    takes = a.takes or int(v.get("takes") or 1)

    if a.from_recordings:
        review = Path(a.review_dir) if a.review_dir else VOICE_DIR.parent
        return from_recordings(spec, review, (review / "voice" / "own") if a.review_dir else VOICE_DIR / "own", ab=a.ab)

    if a.estimate:
        beats = pick_beats(spec, a.beats)
        words = sum(len(say_text(b).split()) for b in beats)
        usd = sum(estimate_usd(say_text(b)) for b in beats)
        secs = [estimate_seconds(say_text(b)) for b in beats]
        gaps = float(v.get("lead", 0.5)) + float(v.get("gap", 0.45)) * (len(beats) - 1) + float(v.get("tail", 1.5))
        for b, t in zip(beats, secs):
            print(f"  {b['id']:<16} {len(say_text(b).split()):3d} words  about {t:4.1f}s")
        print(f"{len(beats)} beats, {words} words, about {sum(secs):.0f}s of speech, {sum(secs) + gaps:.0f}s as a film "
              f"(measured pace of the first script, give or take 3s): ~${usd:.3f} per take. Spent so far: ${before:.3f}")
        return 0

    if a.audition:
        voices = [x.strip() for x in (a.voices or "").split(",") if x.strip()]
        if not voices:
            print("--audition needs --voices A,B,C", file=sys.stderr)
            return 2
        beats = pick_beats(spec, a.beats or (None if a.full else "1-3"))
        status = audition(spec, voices, beats, style, a.full, a.force, takes, a.verify)
        if a.verify:
            for name in voices:
                print(f"verify {name}:")
                verify(beats, AUDITIONS / name)
        if a.listen:
            notes_path = AUDITIONS / "listen_notes.json"
            notes = json.loads(notes_path.read_text()) if notes_path.exists() else {}
            kind = "full" if a.full else "opening"
            for name in voices:
                f = AUDITIONS / f"{name}_{'full' if a.full else 'beats1-3'}.wav"
                if f.exists():
                    notes.setdefault(name, {})[kind] = listen(f, style)
                    print(f"listen {name}: {json.dumps(notes[name][kind])[:900]}")
            notes_path.write_text(json.dumps(notes, indent=1))
    else:
        voice = a.voice or v.get("voice") or "Sulafat"
        beats = pick_beats(spec, a.beats)
        vdir = VOICE_DIR / voice
        if a.verify and not a.force and all((vdir / f"{b['id']}.wav").exists() for b in beats):
            rows = None
        else:
            rows = render_beats(spec, beats, voice, style, vdir, a.force, takes=takes, check=a.verify)
        status = 0 if rows is None or len(rows) == len(beats) else 1
        mix, cues = assemble(spec, pick_beats(spec, None), vdir)
        if cues:
            print(f"  {voice}: {len(cues)} lines on disk, {len(mix) / SR:.1f}s in the film with gaps")
        if a.verify:
            status |= 1 if verify(beats, vdir) else 0
    after = spend_total()
    print(f"spend: this run ${after - before:.4f}, total so far ${after:.4f}")
    return status


if __name__ == "__main__":
    sys.exit(main())
