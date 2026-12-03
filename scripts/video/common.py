"""Shared paths, the tour spec loader and the audio tools for the Agora tour video.

Run everything here with the backend virtualenv:  backend/.venv/bin/python scripts/video/<tool>.py
Nothing in this folder imports the app; it only needs numpy, scipy, Pillow, PyYAML,
google-genai (voice), playwright (capture) and ffmpeg on the PATH or in /opt/homebrew/bin.
"""
from __future__ import annotations

import hashlib
import json
import math
import os
import shutil
import subprocess
import wave
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
OUT = ROOT / "qa" / "video"                 # git-ignored: every generated file lands here
CAPTURES = OUT / "captures"
VOICE_DIR = OUT / "voice"
CACHE = OUT / "cache"
AUDITIONS = OUT / "auditions"
LEDGER = OUT / "spend.jsonl"
TOUR = HERE / "tour.yaml"
ASSETS = ROOT / "frontend" / "public" / "assets"

SR = 48000
LINE_LUFS = -19.0          # a mono line at -19 sits near -16 LUFS once centred in the stereo master
LINE_PEAK_DB = -2.0
MASTER_LUFS = -16.0
MASTER_PEAK_DB = -1.5

# Gemini TTS. Prices are estimates for the ledger only (USD per million tokens, read 2026-11-10).
TTS_MODEL = "gemini-3.8-flash-tts"
TTS_PRICE = {"in": 0.50, "out": 9.00}
LISTEN_MODEL = "gemini-3.8-flash"
LISTEN_PRICE = {"in": 0.75, "out": 3.75}
AUDIO_TOKENS_PER_S = 25


# How long a line takes to say, fitted to Sulafat's nine measured lines of the first script
# (rms error 0.85 s a line): a base, plus time per syllable, per sentence break and per comma.
PACE = {"base": 1.109, "syllable": 0.206, "sentence": 0.723, "comma": 0.456}


def syllables(word: str) -> int:
    import re

    w = re.sub(r"[^a-z]", "", word.lower())
    if not w:
        return 0
    n = len(re.findall(r"[aeiouy]+", w))
    if w.endswith("e") and not w.endswith(("le", "ee")) and n > 1:
        n -= 1
    if w.endswith("ed") and n > 1 and not w.endswith(("ted", "ded")):
        n -= 1
    return max(1, n)


def estimate_seconds(text: str) -> float:
    """Seconds a line will take in the film's voice, before it has been rendered."""
    import re

    text = " ".join(text.split())
    return (PACE["base"] + PACE["syllable"] * sum(syllables(w) for w in text.split())
            + PACE["sentence"] * len(re.findall(r"[.!?:](?=\s)", text)) + PACE["comma"] * len(re.findall(r"[,;](?=\s)", text)))


def ffmpeg() -> str:
    return shutil.which("ffmpeg") or "/opt/homebrew/bin/ffmpeg"


def ffprobe() -> str:
    return shutil.which("ffprobe") or "/opt/homebrew/bin/ffprobe"


def run(cmd: list[str], **kw) -> subprocess.CompletedProcess:
    r = subprocess.run([str(c) for c in cmd], capture_output=True, **kw)
    if r.returncode != 0:
        raise RuntimeError(f"command failed: {' '.join(str(c) for c in cmd[:8])} ...\n"
                           f"{r.stderr.decode(errors='replace')[-1500:]}")
    return r


def load_env() -> None:
    """Read ROOT/.env into the environment without echoing anything."""
    env = ROOT / ".env"
    if not env.exists():
        return
    for line in env.read_text().splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        os.environ.setdefault(key.strip(), value.strip().strip('"').strip("'"))


def load_tour(path: Path | None = None) -> dict:
    import yaml

    spec = yaml.safe_load((path or TOUR).read_text()) or {}
    spec.setdefault("beats", [])
    return spec


def sha(*parts) -> str:
    h = hashlib.sha1()
    for p in parts:
        h.update(json.dumps(p, sort_keys=True, default=str).encode())
        h.update(b"\x00")
    return h.hexdigest()[:16]


# ================================================================== ledger
def spend_total() -> float:
    if not LEDGER.exists():
        return 0.0
    total = 0.0
    for line in LEDGER.read_text().splitlines():
        try:
            total += float(json.loads(line).get("usd", 0))
        except Exception:
            pass
    return total


def spend_record(what: str, usd: float, **extra) -> float:
    import time

    LEDGER.parent.mkdir(parents=True, exist_ok=True)
    with LEDGER.open("a") as f:
        f.write(json.dumps({"t": time.strftime("%Y-%m-%dT%H:%M:%S"), "what": what, "usd": round(usd, 6), **extra}) + "\n")
    return spend_total()


# ================================================================== wav io
def read_wav(path: Path) -> np.ndarray:
    """Any WAV (or anything ffmpeg reads) as float32 mono at 48 kHz."""
    out = run([ffmpeg(), "-v", "error", "-i", path, "-f", "f32le", "-ac", "1", "-ar", SR, "-"]).stdout
    return np.frombuffer(out, "<f4").copy()


def read_stereo(path: Path) -> np.ndarray:
    out = run([ffmpeg(), "-v", "error", "-i", path, "-f", "f32le", "-ac", "2", "-ar", SR, "-"]).stdout
    return np.frombuffer(out, "<f4").reshape(-1, 2).copy()


def write_wav(path: Path, x: np.ndarray, sr: int = SR) -> None:
    """16-bit PCM with TPDF dither; mono (n,) or stereo (n, 2)."""
    path.parent.mkdir(parents=True, exist_ok=True)
    x = np.asarray(x, np.float32)
    rng = np.random.default_rng(1)
    d = (rng.random(x.shape, dtype=np.float32) - rng.random(x.shape, dtype=np.float32)) / 32768
    pcm = np.clip(np.round((x + d) * 32767), -32768, 32767).astype("<i2")
    tmp = path.with_suffix(".tmp.wav")
    with wave.open(str(tmp), "wb") as w:
        w.setnchannels(1 if pcm.ndim == 1 else pcm.shape[1])
        w.setsampwidth(2)
        w.setframerate(sr)
        w.writeframes(pcm.tobytes())
    tmp.replace(path)


# ================================================================== loudness (BS.1770-4)
def _k_weight(x: np.ndarray, sr: int) -> np.ndarray:
    from scipy.signal import lfilter

    f0, G, Q = 1681.974450955533, 3.999843853973347, 0.7071752369554196
    K = math.tan(math.pi * f0 / sr)
    Vh = 10 ** (G / 20)
    Vb = Vh ** 0.4996667741545416
    a0 = 1 + K / Q + K * K
    b1 = [(Vh + Vb * K / Q + K * K) / a0, 2 * (K * K - Vh) / a0, (Vh - Vb * K / Q + K * K) / a0]
    a1 = [1, 2 * (K * K - 1) / a0, (1 - K / Q + K * K) / a0]
    f0, Q = 38.13547087602444, 0.5003270373238773
    K = math.tan(math.pi * f0 / sr)
    a2 = [1, 2 * (K * K - 1) / (1 + K / Q + K * K), (1 - K / Q + K * K) / (1 + K / Q + K * K)]
    b2 = [1, -2, 1]
    return lfilter(b2, a2, lfilter(b1, a1, x, axis=0), axis=0)


def lufs(x: np.ndarray, sr: int = SR) -> float:
    """Integrated loudness, gated. x is (n,) mono or (n, ch)."""
    x = np.asarray(x, np.float64)
    if x.ndim == 1:
        x = x[:, None]
    if len(x) < int(0.4 * sr):
        x = np.pad(x, ((0, int(0.4 * sr) - len(x)), (0, 0)))
    y = _k_weight(x, sr) ** 2
    block, hop = int(0.4 * sr), int(0.1 * sr)
    c = np.cumsum(np.pad(y, ((1, 0), (0, 0))), axis=0)
    starts = np.arange(0, len(y) - block + 1, hop)
    z = ((c[starts + block] - c[starts]) / block).sum(axis=1)
    with np.errstate(divide="ignore"):
        lk = -0.691 + 10 * np.log10(np.maximum(z, 1e-20))
    gated = z[lk > -70]
    if not len(gated):
        return float("-inf")
    rel = -0.691 + 10 * np.log10(gated.mean()) - 10
    gated = z[(lk > -70) & (lk > rel)]
    return float(-0.691 + 10 * np.log10(gated.mean())) if len(gated) else float("-inf")


def true_peak_db(x: np.ndarray) -> float:
    from scipy.signal import resample_poly

    x = np.asarray(x, np.float32)
    peak = float(np.abs(resample_poly(x, 4, 1, axis=0)).max()) if len(x) else 0.0
    return 20 * math.log10(max(peak, 1e-9))


def trim_silence(x: np.ndarray, sr: int = SR, lead: float = 0.04, tail: float = 0.15) -> np.ndarray:
    """Cut leading and trailing silence (relative to the line's own level), with short fades."""
    x = np.asarray(x, np.float32)
    if not len(x):
        return x
    win = max(1, int(0.01 * sr))
    env = np.sqrt(np.convolve(x * x, np.ones(win) / win, mode="same"))
    thresh = max(env.max() * 10 ** (-38 / 20), 10 ** (-62 / 20))
    loud = np.flatnonzero(env > thresh)
    if not len(loud):
        return x
    a = max(0, loud[0] - int(lead * sr))
    b = min(len(x), loud[-1] + int(tail * sr))
    y = x[a:b].copy()
    fi, fo = min(len(y) // 2, int(0.005 * sr)), min(len(y) // 2, int(0.04 * sr))
    if fi:
        y[:fi] *= np.linspace(0, 1, fi)
    if fo:
        y[-fo:] *= np.linspace(1, 0, fo) ** 2
    return y


def limit(x: np.ndarray, sr: int, ceiling_db: float) -> np.ndarray:
    """Look-ahead peak limiter on true (4x oversampled) peaks; transparent when not needed."""
    from scipy.ndimage import minimum_filter1d
    from scipy.signal import resample_poly

    ceiling = 10 ** (ceiling_db / 20)
    for _ in range(3):
        over = np.abs(resample_poly(x, 4, 1, axis=0))
        over = over.max(axis=1) if over.ndim > 1 else over
        peak = np.pad(over, (0, (-len(over)) % 4)).reshape(-1, 4).max(axis=1)[:len(x)]
        if not len(peak) or peak.max() <= ceiling:
            return x
        need = np.minimum(1.0, ceiling / np.maximum(peak, 1e-9))
        blk = int(0.001 * sr)
        nb = math.ceil(len(need) / blk)
        g = np.pad(need, (0, nb * blk - len(need)), constant_values=1.0).reshape(nb, blk).min(axis=1)
        look = 5
        g = minimum_filter1d(g, size=2 * look + 1, mode="nearest")
        rel = math.exp(-1.0 / 80.0)
        out = np.empty_like(g)
        cur = 1.0
        for i, v in enumerate(g):
            cur = v if v < cur else v + (cur - v) * rel
            out[i] = cur
        kern = np.hanning(2 * look + 1)
        kern /= kern.sum()
        out = np.minimum(out, np.convolve(out, kern, mode="same"))
        gs = np.interp(np.arange(nb * blk) / blk - 0.5, np.arange(nb), out)[:len(x)]
        x = x * (gs * 0.995).reshape(-1, *([1] * (x.ndim - 1))).astype(np.float32)
    return x


def normalise(x: np.ndarray, sr: int = SR, target: float = LINE_LUFS, peak_db: float = LINE_PEAK_DB) -> np.ndarray:
    """Level a line to `target` LUFS; stray peaks are caught by the limiter (at most 6 dB of it)."""
    level = lufs(x, sr)
    if not math.isfinite(level):
        return x
    g = 10 ** ((target - level) / 20)
    tp = true_peak_db(x * g)
    if tp > peak_db + 6:
        g *= 10 ** ((peak_db + 6 - tp) / 20)
    return limit((x * g).astype(np.float32), sr, peak_db)


def silences(x: np.ndarray, sr: int = SR, floor_db: float = -42.0, min_s: float = 0.12) -> list[tuple[float, float]]:
    """Pauses inside a line as (start, end) seconds, measured against the line's own peak level."""
    x = np.asarray(x, np.float32)
    if not len(x):
        return []
    win = max(1, int(0.02 * sr))
    env = np.sqrt(np.convolve(x * x, np.ones(win) / win, mode="same"))
    quiet = env < max(env.max() * 10 ** (floor_db / 20), 1e-5)
    edges = np.flatnonzero(np.diff(np.concatenate(([0], quiet.view(np.int8), [0]))))
    out = []
    for a, b in zip(edges[::2], edges[1::2]):
        if (b - a) / sr >= min_s:
            out.append((a / sr, b / sr))
    return out


def audio_report(x: np.ndarray, sr: int = SR) -> dict:
    """The objective listen-check: what can be measured without ears."""
    x = np.asarray(x, np.float32)
    gaps = silences(x, sr)
    inner = [g for g in gaps if g[0] > 0.01 and g[1] < len(x) / sr - 0.01]
    return {
        "seconds": round(len(x) / sr, 2),
        "lufs": round(lufs(x, sr), 1),
        "true_peak_db": round(true_peak_db(x), 1),
        "clipped_samples": int((np.abs(x) >= 0.999).sum()),
        "lead_silence_s": round(gaps[0][1], 2) if gaps and gaps[0][0] <= 0.01 else 0.0,
        "tail_silence_s": round(len(x) / sr - gaps[-1][0], 2) if gaps and gaps[-1][1] >= len(x) / sr - 0.01 else 0.0,
        "longest_pause_s": round(max((b - a for a, b in inner), default=0.0), 2),
        "pauses_over_1s": sum(1 for a, b in inner if b - a > 1.0),
        "dc_offset": round(float(x.mean()), 5),
    }
