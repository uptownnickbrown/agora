"""Clean-up for the owner's own voiceover, and the measurements that judge it. Local DSP only:
nothing here sends audio anywhere.

  backend/.venv/bin/python scripts/video/voiceclean.py --ab        # qa/video/audio_ab/: every version + index.html
  backend/.venv/bin/python scripts/video/voiceclean.py --measure FILE

The versions (all from the same take, all finished to the same loudness so a comparison is fair):

  original  70 Hz high-pass (12 dB/oct) and the levelling, nothing else.
  A         80 Hz high-pass; plosive control (the band under 160 Hz turned down only while a pop is
            happening); a conservative split-band de-esser; the levelling; light 2:1 compression.
  B         A, then gentle dereverberation: WPE (linear prediction, nara_wpe) and a mild spectral
            late-reverb suppressor (Lebart et al. 2001) with a -5 dB floor.
  C         (the owner's pick) mouth-click repair, then B with a stronger late-reverb setting (-9 dB floor)
            and stationary noise reduction (-10 dB max, profile taken from the take's own pauses).

Every version ends the same way: levelled to FINISH_LUFS integrated, then a true-peak limiter at
FINISH_PEAK_DB. The levelling evens out how loud each beat was read (70% of the way to the take's
median, at most 4 dB, gain changes glide in the pauses) so a drift toward the microphone mid-read
does not become a volume change in the film.

Needs: numpy, scipy (in the venv); nara_wpe for B and C (pip install nara_wpe).
"""
from __future__ import annotations

import argparse
import json
import math
import sys
from pathlib import Path

import numpy as np
from scipy.ndimage import maximum_filter1d, minimum_filter1d, uniform_filter1d
from scipy.signal import butter, sosfiltfilt, stft, istft

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import OUT, SR, ffmpeg, limit, lufs, run, silences, true_peak_db, write_wav  # noqa: E402

FINISH_LUFS = -16.0
FINISH_PEAK_DB = -1.8          # limiter ceiling; leaves the measured true peak under -1.5 dBTP after encoding
AB_DIR = OUT / "audio_ab"

VERSIONS = {
    "original": {"label": "Original, levelled", "hp": 70, "hp_order": 1, "level": True},
    "A": {"label": "A: tidy", "hp": 80, "hp_order": 2, "plosive": True, "deess": True, "level": True, "comp": True},
    "B": {"label": "B: tidy + less room", "hp": 80, "hp_order": 2, "plosive": True, "deess": True, "level": True, "comp": True,
          "wpe": True, "late": {"rt60": 0.25, "floor_db": -5.0}},
    "C": {"label": "C: more processed", "declick": True, "hp": 80, "hp_order": 2, "plosive": True, "deess": True, "level": True, "comp": True,
          "wpe": True, "late": {"rt60": 0.3, "floor_db": -9.0}, "denoise": {"max_db": 10.0}},
}
CHAIN_TEXT = {
    "original": "70 Hz high-pass (2nd-order Butterworth, zero phase); per-beat levelling; -16 LUFS; true-peak limiter at -1.8 dBTP.",
    "A": "80 Hz high-pass (2nd-order Butterworth applied forward and back, 24 dB/oct, zero phase); plosive control: below 160 Hz "
         "turned down only during detected pops (a fast rise of 10 dB or more that stands 8 dB or more over the 200-2000 Hz voice band), "
         "pulled back to the voice band's level, at most 18 dB, 5 ms look-ahead, 30 ms release; de-esser: 4.5-12 kHz only, 3:1 above "
         "the take's median sibilant level + 6 dB, at most 4 dB, 25 ms release; per-beat levelling; compression 2:1, soft knee, 10 ms attack, 150 ms "
         "release, threshold set for about 3 dB on the loudest words; -16 LUFS; true-peak limiter at -1.8 dBTP.",
    "B": "A's chain with dereverberation after the high-pass: WPE (1024-point STFT, hop 256, 20 taps, delay 3, 3 iterations), then "
         "late-reverb suppression (Lebart model, RT60 0.25 s, 50 ms boundary, gain floor -5 dB, smoothed across 3 bins and 3 frames).",
    "C": "Mouth-click repair first (8-20 kHz jumps of 26 dB or more over the +-10 ms median, at most 2.5 ms long inside words "
         "or 8 ms in pauses, falling 20 dB within 15 ms; only the band above 2 kHz of those few milliseconds is replaced by a "
         "least-squares AR interpolation from the 12 ms around it, two passes); then B's chain with late-reverb suppression at "
         "RT60 0.3 s and a -9 dB floor, and stationary noise reduction (Wiener gain, noise profile from the pauses, "
         "decision-directed, at most 10 dB) after the dereverberation.",
}


# ================================================================== io
def decode(path: Path) -> np.ndarray:
    """A take as 48 kHz mono float. Both channels are averaged: ffmpeg's own stereo-to-mono for an Opus
    stream sums them 3 dB hot, which would invent clipping that is not in the recording."""
    raw = run([ffmpeg(), "-v", "error", "-i", path, "-f", "f32le", "-ac", "2", "-ar", SR, "-"]).stdout
    return np.frombuffer(raw, "<f4").reshape(-1, 2).mean(axis=1).astype(np.float32)


# ================================================================== helpers
def _db(p):
    return 10 * np.log10(np.maximum(p, 1e-20))


def _band(x, lo, hi, order=4):
    if lo and hi:
        sos = butter(order, [lo, hi], "bandpass", fs=SR, output="sos")
    elif lo:
        sos = butter(order, lo, "highpass", fs=SR, output="sos")
    else:
        sos = butter(order, hi, "lowpass", fs=SR, output="sos")
    return sosfiltfilt(sos, x)


def _frames(x, hop, win):
    n = max(0, (len(x) - win) // hop + 1)
    c = np.concatenate(([0.0], np.cumsum(np.asarray(x, np.float64) ** 2)))
    s = np.arange(n) * hop
    return (c[s + win] - c[s]) / win


def _to_samples(g_frames, hop, win, n):
    t = np.arange(len(g_frames)) * hop + win / 2
    return np.interp(np.arange(n), t, g_frames).astype(np.float32)


def _smooth_gain_db(g_db, hop_s, attack_s, release_s, look_s=0.0):
    """Gain reduction (negative dB) with look-ahead, fast attack and exponential release."""
    g = np.asarray(g_db, np.float64)
    if look_s > 0:
        g = minimum_filter1d(g, size=2 * int(round(look_s / hop_s)) + 1, mode="nearest")
    a, r = math.exp(-hop_s / max(attack_s, 1e-4)), math.exp(-hop_s / max(release_s, 1e-4))
    out, cur = np.empty_like(g), 0.0
    for i, v in enumerate(g):
        cur = v + (cur - v) * (a if v < cur else r)
        out[i] = cur
    return out


def highpass(x, hz=80.0, order=2):
    return sosfiltfilt(butter(order, hz, "highpass", fs=SR, output="sos"), x).astype(np.float32)


# ================================================================== mouth clicks
def _lpc(x, order):
    from scipy.linalg import solve_toeplitz

    x = x * np.hanning(len(x))
    r = np.correlate(x, x, "full")[len(x) - 1:len(x) + order]
    if r[0] <= 0:
        return np.zeros(order)
    r[0] *= 1.0001
    return solve_toeplitz(r[:order], -r[1:order + 1])


def _lsar(x, a0, b0, order=32, ctx=0.012):
    """Least-squares AR interpolation of samples a0..b0 from the samples around them (Vaseghi; Godsill & Rayner)."""
    lo, hi = max(0, a0 - int(ctx * SR)), min(len(x), b0 + 1 + int(ctx * SR))
    seg = x[lo:hi].astype(np.float64)
    a = np.concatenate(([1.0], _lpc(np.concatenate((x[lo:a0], x[b0 + 1:hi])).astype(np.float64), order)))
    n, p = len(seg), order
    A = np.zeros((n - p, n))
    for i in range(n - p):
        A[i, i:i + p + 1] = a[::-1]
    miss = np.arange(a0 - lo, b0 + 1 - lo)
    known = np.setdiff1d(np.arange(n), miss)
    seg[miss] = -np.linalg.lstsq(A[:, miss], A[:, known] @ seg[known], rcond=None)[0]
    y = x.copy()
    y[a0:b0 + 1] = seg[miss]
    return y


def find_clicks(x, jump_db=26.0, decay_db=20.0, max_ms=2.5, alone_db=15.0, gap_max_ms=8.0):
    """Mouth clicks: the 8-20 kHz band jumps `jump_db` above its +-10 ms median for no more than `max_ms`, stands
    `alone_db` above the 2-15 ms before it and falls `decay_db` within 3-15 ms. A consonant burst is followed by
    breath noise and fails the decay test; a sibilant is long and fails the median test."""
    from scipy.ndimage import median_filter

    hop = int(0.0005 * SR)
    e = _db(_frames(_band(x, 8000, 20000), hop, hop))
    m = median_filter(e, 41)
    v = _db(_frames(_band(x, 200, 2000), hop, hop * 40))          # the voice over 20 ms: is this a pause?
    quiet = v < np.percentile(v, 95) - 30
    out, i = [], 30
    while i < len(e) - 40:
        if e[i] - m[i] >= jump_db:
            j = i + int(np.argmax(e[i:i + 4]))
            wide = np.flatnonzero(e[j - 8:j + 9] > e[j] - 10)
            width = (wide.max() - wide.min() + 1) * 0.5
            lim = gap_max_ms if quiet[min(max(j - 20, 0), len(quiet) - 1)] and quiet[min(j, len(quiet) - 1)] else max_ms
            if (width <= lim and e[j] - e[j + 6:j + 30].mean() >= decay_db and e[j] - e[j - 30:j - 4].mean() >= alone_db):
                k0 = j - 8 + wide.min()
                k1 = j - 8 + wide.max()
                out.append({"t": round(j * hop / SR, 4), "a": int(k0 * hop - int(0.0005 * SR)), "b": int((k1 + 1) * hop + int(0.0008 * SR)),
                            "jump_db": round(float(e[j] - m[j]), 1), "width_ms": width})
            i = j + 20
        else:
            i += 1
    return out


def declick(x, split=2000.0, **kw):
    """Repair mouth clicks in the band above `split` only (the voice below it is not touched): the click's
    few milliseconds are replaced by an AR interpolation from the 12 ms around them."""
    lp = sosfiltfilt(butter(4, split, "lowpass", fs=SR, output="sos"), x)
    hp = (x - lp).astype(np.float64)
    ev = []
    for _ in range(2):                    # a second pass finds the clicks that sat in the shadow of a louder one
        found = find_clicks((lp + hp).astype(np.float32), **kw)
        for c in found:
            hp = _lsar(hp, max(0, c["a"]), min(len(x) - 1, c["b"]))
        ev += found
    return (lp + hp).astype(np.float32), sorted(ev, key=lambda c: c["t"])


# ================================================================== plosives
def plosive_control(x, split=160.0, rise_db=10.0, over_db=8.0, max_cut=18.0):
    """Turn the low band down only while a pop is happening. Returns (y, events)."""
    lp = sosfiltfilt(butter(2, split, "lowpass", fs=SR, output="sos"), x)
    rest = x - lp                                   # exact complement: y == x wherever the gain is 1
    hop, win = int(0.0025 * SR), int(0.01 * SR)
    lf = _db(_frames(_band(x, 25, split, 2), hop, win))
    vb = _db(_frames(_band(x, 200, 2000), hop, win))
    n = min(len(lf), len(vb))
    lf, vb = lf[:n], vb[:n]
    ref = np.percentile(vb, 95)
    g = np.zeros(n)
    events = []
    i = 8
    while i < n:
        if lf[i] - lf[i - 8:i].min() >= rise_db and lf[i] - vb[i] >= over_db and lf[i] >= ref - 18:
            j = i
            while j + 1 < n and j - i < int(0.15 / 0.0025) and (j - i < int(0.06 / 0.0025) or lf[j + 1] - vb[j + 1] > 0.0):
                j += 1                                  # hold at least 60 ms, then until the low band is back under the voice
            k0 = max(0, i - 4)
            cut = np.clip(lf[k0:j + 1] - vb[k0:j + 1] + 3.0, 0, max_cut)     # back to where ordinary speech sits (3 dB under the voice band)
            g[k0:j + 1] = np.minimum(g[k0:j + 1], -cut)
            events.append({"t": round((i * hop + win / 2) / SR, 3), "lf_over_voice_db": round(float(lf[i:j + 1].max() - vb[i]), 1),
                           "cut_db": round(float(cut.max()), 1), "ms": round((j - k0 + 1) * 2.5)})
            i = j + 4
        else:
            i += 1
    gs = _smooth_gain_db(g, 0.0025, 0.002, 0.04, look_s=0.005)
    y = rest + lp * (10 ** (_to_samples(gs, hop, win, len(x)) / 20))
    return y.astype(np.float32), events


# ================================================================== sibilance
def deess(x, lo=4500.0, hi=12000.0, over_db=6.0, ratio=3.0, max_cut=4.0, release_s=0.025):
    """Split-band de-esser in the STFT domain: only the sibilant band is turned down, only on the loudest S's."""
    nfft, hop = 512, 128
    f, t, Z = stft(x, SR, nperseg=nfft, noverlap=nfft - hop, window="hann", boundary="even", padded=True)
    P = np.abs(Z) ** 2
    sb = (f >= lo) & (f <= hi)
    vbm = (f >= 200) & (f <= 2000)
    band = _db(P[sb].sum(axis=0))
    voice = _db(P[vbm].sum(axis=0))
    sib = (band > voice) & (band > np.percentile(voice, 95) - 30)
    if not sib.any():
        return x.copy(), {"frames": 0, "max_cut_db": 0.0}
    thr = float(np.median(band[sib])) + over_db
    gr = -np.clip((band - thr) * (1 - 1 / ratio), 0, max_cut)
    gr[~sib] = 0.0
    gr = _smooth_gain_db(gr, hop / SR, 0.001, release_s, look_s=0.003)
    w = np.zeros(len(f))
    w[sb] = 1.0
    ramp = (f > lo - 1000) & (f < lo)
    w[ramp] = (f[ramp] - (lo - 1000)) / 1000
    G = 10 ** ((w[:, None] * gr[None, :]) / 20)
    _, y = istft(Z * G, SR, nperseg=nfft, noverlap=nfft - hop, window="hann", boundary=True)
    y = np.pad(y[:len(x)], (0, max(0, len(x) - len(y))))
    act = gr < -0.5
    return y.astype(np.float32), {"frames_active": int(act.sum()), "active_ms": round(float(act.sum() * hop / SR * 1000)),
                                   "max_cut_db": round(float(-gr.min()), 1), "threshold_db": round(thr, 1)}


# ================================================================== levelling and compression
def level_segments(x, segments, amount=0.7, max_db=4.0, glide_s=0.25):
    """Even out how loud each beat was read: each beat moves `amount` of the way to the median beat
    loudness, at most `max_db`; gain changes glide across the pause between beats."""
    if not segments:
        return x, []
    L = [lufs(x[int(a * SR):int(b * SR)]) for a, b in segments]
    ok = [v for v in L if math.isfinite(v)]
    target = float(np.median(ok)) if ok else 0.0
    gains = [float(np.clip(amount * (target - v), -max_db, max_db)) if math.isfinite(v) else 0.0 for v in L]
    knots_t, knots_g = [], []
    for k, ((a, b), gdb) in enumerate(zip(segments, gains)):
        if k:
            mid = (segments[k - 1][1] + a) / 2
            half = min(glide_s, max(0.02, (a - segments[k - 1][1]) / 2))
            knots_t += [mid - half, mid + half]
            knots_g += [gains[k - 1], gdb]
    if not knots_t:
        knots_t, knots_g = [0.0], [gains[0]]
    g = np.interp(np.arange(len(x)) / SR, knots_t, knots_g, left=gains[0], right=gains[-1])
    return (x * 10 ** (g / 20)).astype(np.float32), [round(v, 2) for v in gains]


def compress(x, ratio=2.0, knee_db=6.0, attack_s=0.010, release_s=0.150, target_gr_db=3.0):
    """Light feed-forward RMS compression. The threshold is set from the take so that the loudest
    words (the 98th percentile of 10 ms levels in speech) get about `target_gr_db` of reduction."""
    hop, win = int(0.0025 * SR), int(0.01 * SR)
    lev = _db(_frames(x, hop, win))
    speech = lev > np.percentile(lev, 95) - 30
    top = float(np.percentile(lev[speech], 98))
    thr = top - target_gr_db * ratio / (ratio - 1)
    over = lev - thr
    gr = np.where(over <= -knee_db / 2, 0.0,
                  np.where(over >= knee_db / 2, -(over * (1 - 1 / ratio)),
                           -((over + knee_db / 2) ** 2 / (2 * knee_db)) * (1 - 1 / ratio)))
    gs = _smooth_gain_db(gr, hop / SR, attack_s, release_s)
    y = x * 10 ** (_to_samples(gs, hop, win, len(x)) / 20)
    return y.astype(np.float32), {"threshold_dbfs": round(thr, 1), "max_gr_db": round(float(-gs.min()), 1),
                                   "median_gr_in_speech_db": round(float(-np.median(gs[speech[:len(gs)]])), 2),
                                   "pct_time_over_1db": round(float((gs < -1).mean() * 100), 1)}


def peak_control(x, over_db=13.0, ratio=4.0, attack_s=0.001, release_s=0.06):
    """Fast compression of the loudest syllables only: 1 ms peaks more than `over_db` above the take's
    integrated loudness are turned down at `ratio`. Every version needs this much peak control to reach
    -16 LUFS without clipping; doing it here leaves the final limiter a dB or two of work."""
    h = int(0.001 * SR)
    n = len(x) // h
    pk = 20 * np.log10(np.abs(x[:n * h]).reshape(n, h).max(axis=1) + 1e-9)
    thr = lufs(x) + over_db
    gr = -np.clip(pk - thr, 0, None) * (1 - 1 / ratio)
    gs = _smooth_gain_db(gr, 0.001, attack_s, release_s, look_s=0.002)
    y = x * 10 ** (_to_samples(gs, h, h, len(x)) / 20)
    return y.astype(np.float32), {"max_db": round(float(-gs.min()), 1), "seconds_over_1db": round(float((gs < -1).sum() / 1000), 1),
                                   "seconds_over_3db": round(float((gs < -3).sum() / 1000), 1)}


# ================================================================== room
def wpe(x, taps=20, delay=3, iterations=3, size=1024, shift=256):
    from nara_wpe.utils import istft as wistft, stft as wstft
    from nara_wpe.wpe import wpe as _wpe

    Y = wstft(x[None, :], size=size, shift=shift).transpose(2, 0, 1)
    Z = _wpe(Y, taps=taps, delay=delay, iterations=iterations, statistics_mode="full").transpose(1, 2, 0)
    z = wistft(Z, size=size, shift=shift)[0][:len(x)]
    return np.pad(z, (0, len(x) - len(z))).astype(np.float32)


def late_reverb(x, rt60=0.25, td=0.05, floor_db=-5.0, nfft=1024, hop=256, beta=0.6):
    """Single-channel late-reverberation suppression (Lebart 2001; Habets 2009): the late tail at a frame
    is predicted as the smoothed spectrum `td` earlier decayed at the room's rate, and removed with a
    Wiener-style gain that never goes below `floor_db`."""
    f, t, Y = stft(x, SR, nperseg=nfft, noverlap=nfft - hop, window="hann")
    P = np.abs(Y) ** 2
    Ps = np.empty_like(P)
    acc = P[:, 0]
    for i in range(P.shape[1]):
        acc = beta * acc + (1 - beta) * P[:, i]
        Ps[:, i] = acc
    d = max(1, int(round(td * SR / hop)))
    Pl = np.zeros_like(P)
    Pl[:, d:] = math.exp(-2 * (3 * math.log(10) / rt60) * td) * Ps[:, :-d]
    post = np.maximum(P / np.maximum(Pl, 1e-12) - 1, 0)
    G = np.maximum(post / (post + 1.0), 10 ** (floor_db / 20))
    G = uniform_filter1d(uniform_filter1d(G, 3, axis=0), 3, axis=1)
    _, y = istft(Y * G, SR, nperseg=nfft, noverlap=nfft - hop, window="hann")
    return np.pad(y[:len(x)], (0, max(0, len(x) - len(y)))).astype(np.float32)


def pauses(x, min_s=0.3, trim=0.08):
    return [(a + trim, b - trim) for a, b in silences(x, SR, floor_db=-45, min_s=min_s) if b - a > min_s + 2 * trim]


def denoise(x, max_db=9.0, nfft=1024, hop=256, alpha=0.96):
    """Stationary noise reduction: noise spectrum from the take's own pauses, decision-directed Wiener gain,
    never more than `max_db` of attenuation."""
    f, t, Y = stft(x, SR, nperseg=nfft, noverlap=nfft - hop, window="hann")
    P = np.abs(Y) ** 2
    q = np.zeros(P.shape[1], bool)
    for a, b in pauses(x):
        q[int(a * SR / hop):int(b * SR / hop)] = True
    N = np.median(P[:, q], axis=1) if q.sum() > 20 else np.percentile(P, 10, axis=1)
    N = N[:, None] * 1.4
    floor = 10 ** (-max_db / 20)
    G = np.ones_like(P)
    prev = np.ones(P.shape[0])
    for i in range(P.shape[1]):
        post = P[:, i] / N[:, 0]
        prio = alpha * (prev ** 2) * post_prev + (1 - alpha) * np.maximum(post - 1, 0) if i else np.maximum(post - 1, 0)
        g = np.maximum(prio / (1 + prio), floor)
        G[:, i] = g
        prev, post_prev = g, post
    G = uniform_filter1d(G, 3, axis=0)
    _, y = istft(Y * G, SR, nperseg=nfft, noverlap=nfft - hop, window="hann")
    return np.pad(y[:len(x)], (0, max(0, len(x) - len(y)))).astype(np.float32)


def expand(x, max_db=6.0, attack_s=0.005, release_s=0.12, hold_s=0.08):
    """Downward expander for the gaps: below the speech floor, turn down by up to `max_db`."""
    hop, win = int(0.005 * SR), int(0.02 * SR)
    lev = _db(_frames(x, hop, win))
    room = float(np.percentile(lev, 10))
    thr = room + 10
    g = -np.clip((thr - lev) * 1.0, 0, max_db)
    g = maximum_filter1d(g, size=2 * int(hold_s / 0.005) + 1)           # hold open around speech
    gs = _smooth_gain_db(g, 0.005, release_s, attack_s)                    # opens fast, closes slowly
    return (x * 10 ** (_to_samples(gs, hop, win, len(x)) / 20)).astype(np.float32)


# ================================================================== the chain
def finish(x, target=FINISH_LUFS, ceiling=FINISH_PEAK_DB) -> tuple[np.ndarray, dict]:
    """Level to `target` LUFS with the true peaks held at `ceiling` (a few passes, since limiting lowers loudness)."""
    g = 0.0
    now = lufs(x)
    if not math.isfinite(now):
        return x, {}
    for _ in range(4):
        y = limit((x * 10 ** ((target - now + g) / 20)).astype(np.float32), SR, ceiling)
        err = target - lufs(y)
        if abs(err) < 0.05:
            break
        g += err
    pre = x * 10 ** ((target - now + g) / 20)
    hop, win = int(0.001 * SR), int(0.001 * SR)
    red = _db(_frames(y, hop, win)) - _db(_frames(pre, hop, win))
    loud = _db(_frames(pre, hop, win)) > -40
    return y, {"limiter_max_db": round(float(-red[loud].min()), 1) if loud.any() else 0.0,
               "limiter_ms_over_1db": int((red[loud] < -1).sum()), "limiter_ms_over_3db": int((red[loud] < -3).sum())}


def process(x, version="A", segments=None, final=True) -> tuple[np.ndarray, dict]:
    """Run one version's chain over a whole take. `segments` are the spoken beats as (start, end) seconds,
    for the levelling. With final=False the loudness/limiter step is left to the caller."""
    c = VERSIONS[version]
    info: dict = {"version": version}
    y = x
    if c.get("declick"):
        y, info["clicks"] = declick(y)
    y = highpass(y, c["hp"], c.get("hp_order", 2))
    if c.get("wpe"):
        y = wpe(y)
    if c.get("late"):
        y = late_reverb(y, **c["late"])
    if c.get("denoise"):
        y = denoise(y, **c["denoise"])
    if c.get("plosive"):
        y, info["plosives"] = plosive_control(y)
    if c.get("deess"):
        y, info["deess"] = deess(y)
    if c.get("level"):
        y, info["beat_gains_db"] = level_segments(y, segments or [])
    if c.get("comp"):
        y, info["comp"] = compress(y)
    if c.get("peak", True):
        y, info["peak"] = peak_control(y)
    if c.get("expand"):
        y = expand(y, **c["expand"])
    if final:
        y, info["limiter"] = finish(y)
    return y.astype(np.float32), info


# ================================================================== measuring
def _offsets(x):
    """Sharp word endings (the 300-4000 Hz band falls 20 dB within 40 ms after at least 120 ms of speech)."""
    hop, win = int(0.005 * SR), int(0.01 * SR)
    e = _db(_frames(_band(x, 300, 4000), hop, win))
    floor = np.percentile(e, 10)
    out, i = [], 30
    while i < len(e) - 40:
        pre = e[i - 24:i]
        if (pre.min() > floor + 25 and e[i] > pre.mean() - 4 and e[i + 8] < pre.mean() - 20
                and i + 30 < len(e) and e[i + 10:i + 30].max() < pre.mean() - 15):       # a free decay: nothing restarts for 150 ms
            out.append(i * hop / SR)
            i += 40
        else:
            i += 1
    return out


def decay_after(x, at, band=(300, 4000)):
    """The average energy envelope after the given word endings, relative to just before them (paired:
    the same instants for every version). Returns dB at +40, +80, +120 ms and the slope as an RT60."""
    hop, win = int(0.0025 * SR), int(0.005 * SR)
    e = _frames(_band(x, *band), hop, win)
    acc, n = np.zeros(80), 0
    for t in at:
        k = int(t * SR / hop)
        if k - 12 < 0 or k + 68 > len(e):
            continue
        pre = e[k - 12:k - 2].mean()
        acc += e[k - 12:k + 68] / max(pre, 1e-20)
        n += 1
    if not n:
        return {}
    d = _db(acc / n)
    tt = (np.arange(80) - 12) * 2.5
    at40, at80, at120 = (float(np.interp(m, tt, d)) for m in (40, 80, 120))
    return {"db_at_40ms": round(at40, 1), "db_at_80ms": round(at80, 1), "n": n}


def blind_rt60(x, bands=((500, 1000), (1000, 2000), (2000, 4000))):
    """Blind RT60 from free decays after word endings, in three octave bands: runs where the band energy falls
    steadily for 120 ms or more by 12 dB or more are fitted over their -3..-28 dB part, and the 20th percentile of
    the slopes is taken (speech also fades by itself, so the fastest decays are the room's). Calibration on this
    machine: a dry synthetic voice reads 0.17 s; the same voice through a 0.25 s room reads 0.23 s."""
    hop = int(0.005 * SR)
    res = []
    for lo, hi in bands:
        e = np.convolve(_db(_frames(_band(x, lo, hi), hop, hop * 2)), np.ones(3) / 3, mode="same")
        floor = np.percentile(e, 10)
        ests, i, n = [], 1, len(e)
        while i < n - 30:
            if e[i] > e[i - 1] or e[i] < floor + 25:
                i += 1
                continue
            j = i
            while j + 1 < n and e[j + 1] <= e[j] + 0.3:
                j += 1
            if (j - i) * hop / SR >= 0.12 and e[i] - e[j] >= 12:
                seg = e[i:j + 1]
                sel = np.flatnonzero((seg <= seg[0] - 3) & (seg >= max(seg[0] - 28, floor + 6)))
                if len(sel) >= 10:
                    slope = np.polyfit(sel * hop / SR, seg[sel], 1)[0]
                    if slope < -20:
                        ests.append(-60 / slope)
            i = j + 1
        if ests:
            res.append(float(np.percentile(ests, 20)))
    return round(float(np.mean(res)), 3) if res else None


def _stop_bursts(x):
    """Consonant bursts: 2-8 kHz rising 15 dB within 10 ms."""
    hop, win = int(0.0025 * SR), int(0.005 * SR)
    e = _db(_frames(_band(x, 2000, 8000), hop, win))
    ref = np.percentile(e, 95)
    out, i = [], 4
    while i < len(e):
        if e[i] - e[i - 4] >= 15 and e[i] > ref - 25:
            out.append(i * hop / SR)
            i += 40
        else:
            i += 1
    return out


def burst_strength(x, at):
    """Median peak of the 2-8 kHz burst (first 15 ms) relative to the 60 ms after it: dulled consonants drop."""
    hop, win = int(0.0025 * SR), int(0.005 * SR)
    e = _db(_frames(_band(x, 2000, 8000), hop, win))
    v = []
    for t in at:
        k = int(t * SR / hop)
        if k + 30 < len(e):
            v.append(e[k:k + 6].max() - e[k + 6:k + 30].mean())
    return round(float(np.median(v)), 2) if v else None


def musical_noise(x, ref_pauses, nfft=1024, hop=256):
    """Kurtosis of the power spectrum in the pauses. Spectral processing that leaves 'musical noise' raises it;
    compare a version with the original."""
    f, t, Z = stft(x, SR, nperseg=nfft, noverlap=nfft - hop, window="hann")
    q = np.zeros(Z.shape[1], bool)
    for a, b in ref_pauses:
        q[int(a * SR / hop):int(b * SR / hop)] = True
    band = (f > 300) & (f < 8000)
    ks = []
    for a, b in ref_pauses:                     # per pause, so level differences between pauses do not count
        P = np.abs(Z[band, int(a * SR / hop):int(b * SR / hop)]) ** 2
        if P.shape[1] < 8:
            continue
        P = (P / P.mean(axis=1, keepdims=True)).ravel()
        m = P.mean()
        ks.append(((P - m) ** 4).mean() / (((P - m) ** 2).mean() ** 2))
    return round(float(np.median(ks)), 2) if ks else None


def measure(x, ref=None) -> dict:
    """What can be measured without ears. `ref` carries the instants (word endings, bursts, pauses) found once on
    the reference take so every version is measured at the same places."""
    ref = ref or {}
    pz = ref.get("pauses") or pauses(x)
    room = [10 * math.log10(max(float((x[int(a * SR):int(b * SR)] ** 2).mean()), 1e-20)) for a, b in pz]
    hop, win = int(0.01 * SR), int(0.03 * SR)
    lev = _db(_frames(x, hop, win))
    sp = lev > np.percentile(lev, 95) - 35
    hi = _db(_frames(_band(x, 8000, 16000), hop, win))
    mid = _db(_frames(_band(x, 1000, 4000), hop, win))
    n = min(len(sp), len(hi), len(mid))
    hf = float(_db((10 ** (hi[:n][sp[:n]] / 10)).sum()) - _db((10 ** (mid[:n][sp[:n]] / 10)).sum()))
    pops = plosive_control(x)[1]
    hop2, win2 = int(0.0025 * SR), int(0.01 * SR)
    lf = _db(_frames(_band(x, 25, 160, 2), hop2, win2))
    vb = _db(_frames(_band(x, 200, 2000), hop2, win2))
    at_pops = []
    for t in ref.get("pops") or []:
        k = int(t * SR / hop2)
        if 16 <= k < len(lf) - 16:
            at_pops.append(float((lf[k - 8:k + 16] - vb[k - 8:k + 16]).max()))
    sib = deess(x, max_cut=0.0)[1]
    return {
        "seconds": round(len(x) / SR, 3), "samples": int(len(x)),
        "lufs": round(lufs(x), 1), "true_peak_db": round(true_peak_db(x), 1),
        "clipped_samples": int((np.abs(x) >= 0.999).sum()),
        "room_tone_dbfs": round(float(np.median(room)), 1) if room else None,
        "room_tone_spread_db": round(float(np.percentile(room, 90) - np.percentile(room, 10)), 1) if len(room) > 3 else None,
        "decay": decay_after(x, ref.get("offsets") or _offsets(x)),
        "blind_rt60_s": blind_rt60(x),
        "hf_8_16k_vs_1_4k_db": round(hf, 2),
        "consonant_burst_db": burst_strength(x, ref.get("bursts") or _stop_bursts(x)),
        "pops_detected": len(pops), "pops": pops,
        "pop_lf_over_voice_median_db": round(float(np.median(at_pops)), 1) if at_pops else None,
        "pop_lf_over_voice_max_db": round(float(np.max(at_pops)), 1) if at_pops else None,
        "sibilance_threshold_db": sib.get("threshold_db"),
        "pause_kurtosis": musical_noise(x, pz),
    }


def reference_points(x):
    return {"offsets": _offsets(x), "bursts": _stop_bursts(x), "pauses": pauses(x), "pops": [e["t"] for e in plosive_control(x)[1]]}


# ================================================================== the comparison page
def write_ab(take: Path, segments, outdir: Path = AB_DIR, versions=("original", "A", "B", "C"), excerpt=None) -> dict:
    import html as _h

    outdir.mkdir(parents=True, exist_ok=True)
    x = decode(take)
    ref = reference_points(highpass(x, 70, 1))
    raw = measure(x, ref)
    rows = {"raw": raw}
    for v in versions:
        y, info = process(x, v, segments)
        assert len(y) == len(x), "a version changed the duration"
        write_wav(outdir / f"{v}.wav", y)
        run([ffmpeg(), "-v", "error", "-y", "-i", outdir / f"{v}.wav", "-c:a", "aac", "-b:a", "192k", outdir / f"{v}.m4a"])
        m = measure(y, ref)
        m["info"] = info
        rows[v] = m
        print(f"  {v:<9} {m['lufs']} LUFS  TP {m['true_peak_db']}  room {m['room_tone_dbfs']}  tail@80ms {m['decay'].get('db_at_80ms')}  "
              f"hf {m['hf_8_16k_vs_1_4k_db']}  bursts {m['consonant_burst_db']}  pops {m['pops_detected']}  kurt {m['pause_kurtosis']}", flush=True)
    (outdir / "measurements.json").write_text(json.dumps(rows, indent=1))
    return rows


def main() -> int:
    ap = argparse.ArgumentParser(description="Clean-up versions of the owner's voiceover, and measurements.")
    ap.add_argument("--measure", help="measure one file and print the numbers")
    a = ap.parse_args()
    if a.measure:
        x = decode(Path(a.measure))
        m = measure(x)
        m.pop("pops", None)
        print(json.dumps(m, indent=1))
        return 0
    ap.print_help()
    return 0


if __name__ == "__main__":
    sys.exit(main())
