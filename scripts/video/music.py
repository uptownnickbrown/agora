"""A quiet music bed for the tour, synthesised here (no samples, no licence questions).

  backend/.venv/bin/python scripts/video/music.py --seconds 121.4 --land 117.4
  backend/.venv/bin/python scripts/video/build.py --music qa/video/music/bed.wav ...

A plucked harp (Karplus-Strong strings) plays slow, sparse arpeggios over a warm pad, in D major at
72 bpm, through a soft synthetic room. No drums and no tune on top: it sits under a voice. The
progression is D, A/C#, Bm, G, with a G, A, D cadence timed so the last D lands at `--land` seconds
(the end card) and rings out. Everything is low-passed under 6 kHz to stay out of the voice's way.
Written to qa/video/music/bed.wav, 48 kHz stereo, at -14 LUFS (build.py turns it down and ducks it).
"""
from __future__ import annotations

import argparse
import math
import sys
from pathlib import Path

import numpy as np
from scipy.signal import butter, fftconvolve, sosfilt

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import OUT, SR, limit, lufs, write_wav  # noqa: E402

BPM = 72.0
BEAT = 60.0 / BPM
CHORDS = {                   # MIDI notes: bass, then the arpeggio tones
    "D": (38, [50, 57, 62, 66, 69]),
    "A/C#": (37, [49, 57, 61, 64, 69]),
    "Bm": (35, [47, 54, 59, 62, 66]),
    "G": (31, [43, 50, 55, 59, 62]),
    "A": (33, [45, 52, 57, 61, 64]),
    "Em7": (40, [52, 55, 59, 62, 67]),
}
LOOP = ["D", "A/C#", "Bm", "G", "D", "A/C#", "Em7", "A"]
PATTERNS = [[0, 1, 2, 3], [0, 2, 1, 3], [0, 1, 2, 4], [0, 2, 3, 1]]


def hz(m: float) -> float:
    return 440.0 * 2 ** ((m - 69) / 12)


def pluck(freq: float, dur: float, vel: float, rng) -> np.ndarray:
    """Karplus-Strong string with a soft, slightly damped tone (harp-like)."""
    n = int(dur * SR)
    p = max(2, int(round(SR / freq)))
    buf = rng.uniform(-1, 1, p)
    buf = np.convolve(buf, np.ones(4) / 4, mode="same")          # a softer excitation (finger, not pick)
    out = np.empty(n)
    decay = 0.996 if freq < 300 else 0.993
    for i in range(n):
        k = i % p
        out[i] = buf[k]
        buf[k] = decay * 0.5 * (buf[k] + buf[(k + 1) % p])
    env = np.minimum(1.0, np.arange(n) / (0.004 * SR))
    return out * env * vel


def pad(notes: list[float], dur: float, rng) -> np.ndarray:
    """A slow-breathing pad: detuned soft triangles, long attack and release."""
    n = int(dur * SR)
    t = np.arange(n) / SR
    y = np.zeros(n)
    for m in notes:
        for det in (-0.06, 0.06):
            f = hz(m + det)
            ph = rng.uniform(0, 2 * math.pi)
            y += (2 / math.pi) * np.arcsin(np.sin(2 * math.pi * f * t + ph))
    a, r = min(1.2, dur / 3), min(1.6, dur / 2)
    env = np.minimum(1.0, t / a) * np.minimum(1.0, (dur - t) / r)
    return y * np.clip(env, 0, 1) / (2 * len(notes))


def room(sr: int = SR, rt60: float = 2.2, rng=None) -> np.ndarray:
    n = int(rt60 * sr)
    t = np.arange(n) / sr
    ir = (rng or np.random.default_rng(3)).standard_normal((n, 2)) * np.exp(-6.91 * t / rt60)[:, None]
    ir = sosfilt(butter(2, 4500, "lowpass", fs=sr, output="sos"), ir, axis=0)
    ir[:int(0.012 * sr)] = 0
    return ir / np.sqrt((ir ** 2).sum(axis=0))


def bed(seconds: float, land: float | None, seed: int = 7) -> np.ndarray:
    rng = np.random.default_rng(seed)
    bar = 4 * BEAT
    total = int((seconds + 4) * SR)
    dry = np.zeros((total, 2))
    # the bars: loop the progression, then a G, A, D cadence that lands on `land`
    n_bars = int(math.ceil(seconds / bar)) + 1
    land = land if land is not None else seconds - 4
    cad_start = land - 2 * bar
    seq, t = [], 0.0
    k = 0
    while t + bar <= cad_start + 1e-6:
        seq.append((t, LOOP[k % len(LOOP)], bar))
        t += bar
        k += 1
    if cad_start - t > 0.5:                                     # stretch the last loop bar to meet the cadence
        seq.append((t, LOOP[k % len(LOOP)], cad_start - t))
    seq += [(cad_start, "G", bar), (cad_start + bar, "A", bar), (land, "D", max(4.0, seconds + 4 - land))]
    for bi, (t0, name, dur) in enumerate(seq):
        bass, tones = CHORDS[name]
        i0 = int(t0 * SR)
        p = pad([bass + 12] + tones[:3], dur + 1.2, rng) * 0.32
        seg = dry[i0:i0 + len(p)]
        seg += p[:len(seg), None] * np.array([0.9, 1.0])
        last = name == "D" and bi == len(seq) - 1
        pat = PATTERNS[bi % len(PATTERNS)]
        steps = [0] if last else list(range(int(round(dur / BEAT))))
        for si in steps:
            if not last and bi % 2 == 1 and si == 3:            # leave space now and then
                continue
            tone = tones[pat[si % 4]] if not last else tones[0]
            jitter = rng.normal(0, 0.008)
            st = t0 + si * BEAT + max(0.0, jitter)
            vel = 0.55 + 0.15 * (si == 0) + rng.normal(0, 0.05)
            note = pluck(hz(tone), 3.2, vel, rng)
            pan = 0.5 + 0.25 * math.sin(tone)                  # spread the strings a little
            j0 = int(st * SR)
            seg = dry[j0:j0 + len(note)]
            seg += note[:len(seg), None] * np.array([1 - pan, pan]) * 0.6
        if last:                                                 # a final open fifth in the bass
            for m in (bass + 12, bass + 19):
                note = pluck(hz(m), 5.0, 0.45, rng)
                seg = dry[i0:i0 + len(note)]
                seg += note[:len(seg), None] * 0.4
    wet = np.stack([fftconvolve(dry[:, c], room(rng=rng)[:, c])[:total] for c in range(2)], axis=1)
    y = 0.75 * dry + 0.45 * wet
    y = sosfilt(butter(2, 6000, "lowpass", fs=SR, output="sos"), y, axis=0)
    y = sosfilt(butter(2, 70, "highpass", fs=SR, output="sos"), y, axis=0)
    y = y[:int(seconds * SR)]
    y *= 10 ** ((-14 - lufs(y)) / 20)
    return limit(y.astype(np.float32), SR, -1.5)


def main() -> int:
    ap = argparse.ArgumentParser(description="Synthesise a quiet music bed.")
    ap.add_argument("--seconds", type=float, required=True, help="the film's length")
    ap.add_argument("--land", type=float, help="when the final D chord should arrive (e.g. the end card)")
    ap.add_argument("--out", default=str(OUT / "music" / "bed.wav"))
    a = ap.parse_args()
    y = bed(a.seconds, a.land)
    write_wav(Path(a.out), y)
    print(f"{a.out}: {len(y) / SR:.1f}s, {lufs(y):.1f} LUFS")
    return 0


if __name__ == "__main__":
    sys.exit(main())
