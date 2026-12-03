"""Assemble the tour film from tour.yaml: captures + voice -> MP4, WebM, poster, captions.

  backend/.venv/bin/python scripts/video/build.py                      # the full film, final quality
  backend/.venv/bin/python scripts/video/build.py --draft              # 960x540, placeholders for missing shots
  backend/.venv/bin/python scripts/video/build.py --range 20:35        # just that stretch (seconds)
  backend/.venv/bin/python scripts/video/build.py --no-captions        # clean picture (a .vtt is still written)
  backend/.venv/bin/python scripts/video/build.py --target-mb 12       # two-pass encodes sized for the web
  backend/.venv/bin/python scripts/video/build.py --encode-only        # re-encode the last render
  backend/.venv/bin/python scripts/video/build.py --spec test_pipeline.yaml --out qa/video/test_pipeline
  backend/.venv/bin/python scripts/video/build.py --check FILE.mp4     # facts + a contact sheet of any film

Picture. Every frame is drawn here, in Python, and piped to ffmpeg as raw RGB; ffmpeg only
encodes. A shot is a source (a still, a frame sequence or a title card), optionally set
into a drawn phone over a blurred painting, seen through a camera: a 16:9 window that
moves between two views on an eased curve. Each frame resamples that window with Lanczos
at sub-pixel precision from a source held at 2-3x the output size, which is what keeps
slow push-ins and pans free of judder and keeps UI type sharp. Zoom moves geometrically
(an even push), the centre linearly.

Sound. Voice lines sit where the plan puts them; an optional music bed ducks under them;
the master is levelled to -16 LUFS with true peak held at -1.5 dBTP.

Output: <out>.mp4 (H.264 High, yuv420p, bt709, 30 fps, AAC, faststart), <out>.webm (VP9 +
Opus), <out>.jpg (poster), <out>.vtt (captions), and <out>.plan.json (every cut and cue).
"""
from __future__ import annotations

import argparse
import json
import math
import re
import subprocess
import sys
import time
import urllib.request
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

from common import (ASSETS, CACHE, CAPTURES, HERE, MASTER_LUFS, MASTER_PEAK_DB, OUT, ROOT, SR, VOICE_DIR, estimate_seconds,
                    ffmpeg, ffprobe, limit, load_tour, lufs, read_stereo, read_wav, run, silences, true_peak_db, write_wav)

PAPER = (251, 246, 231)
PARCHMENT = (246, 239, 221)
INK = (59, 48, 35)
FOREST = (45, 74, 58)
GOLD = (217, 169, 63)
FONT_URLS = {
    "Inter": "https://github.com/google/fonts/raw/main/ofl/inter/Inter%5Bopsz%2Cwght%5D.ttf",
    "Fraunces": "https://github.com/google/fonts/raw/main/ofl/fraunces/Fraunces%5BSOFT%2CWONK%2Copsz%2Cwght%5D.ttf",
}
FONT_FALLBACK = {"Inter": "/System/Library/Fonts/Helvetica.ttc", "Fraunces": "/System/Library/Fonts/Supplemental/Georgia.ttf"}
TRANSITIONS = {"cut": 0.0, "crossfade": 0.6, "dip": 0.6}
SOFT_ZOOM = 1.2            # warn when a shot shows source pixels enlarged by more than this
CAPTURE_DIRS = [CAPTURES]  # film.captures (a re-shoot) is searched first, then captures/


def find_capture(name: str, suffix: str = ".png") -> Path:
    """A capture by name: the first of film.captures and captures/ that has it (a still, or a frames folder)."""
    for d in CAPTURE_DIRS:
        p = d / f"{name}{suffix}" if suffix else d / name
        if p.exists():
            return p
    return CAPTURE_DIRS[-1] / (f"{name}{suffix}" if suffix else name)


class BuildError(RuntimeError):
    pass


# ================================================================== type
def font(name: str, size: float, weight: int = 600) -> ImageFont.FreeTypeFont:
    """Inter or Fraunces (variable, fetched once into qa/video/cache/fonts), at a weight."""
    path = CACHE / "fonts" / f"{name}.ttf"
    if not path.exists() and name in FONT_URLS:
        try:
            path.parent.mkdir(parents=True, exist_ok=True)
            with urllib.request.urlopen(FONT_URLS[name], timeout=30) as r:
                path.write_bytes(r.read())
        except Exception:
            pass
    if not path.exists():
        return ImageFont.truetype(FONT_FALLBACK.get(name, FONT_FALLBACK["Inter"]), round(size))
    f = ImageFont.truetype(str(path), round(size))
    try:
        vals = []
        for a in f.get_variation_axes():
            nm = a["name"].decode() if isinstance(a["name"], bytes) else str(a["name"])
            if "eight" in nm:
                vals.append(weight)
            elif "ptical" in nm:
                vals.append(min(max(size, a["minimum"]), a["maximum"]))
            elif "onk" in nm:
                vals.append(0)
            else:
                vals.append(a["default"])
        f.set_variation_by_axes(vals)
    except Exception:
        pass
    return f


# ================================================================== easing and views
def ease(name: str, u: float) -> float:
    u = min(max(u, 0.0), 1.0)
    s = u * u * (3 - 2 * u)
    if name == "linear":
        return u
    if name == "in":
        return u * u
    if name == "out":
        return 1 - (1 - u) ** 2
    if name == "in-out":
        return s
    return 0.5 * u + 0.5 * s        # soft: drifts through a cut instead of starting from rest


def _clamp_view(z: float, x: float, y: float) -> tuple[float, float, float]:
    z = max(1.0, float(z))
    return z, float(x), float(y)


def parse_view(v, what: str) -> tuple[float, float, float]:
    if v is None or v == "full":
        return 1.0, 0.5, 0.5
    if isinstance(v, dict) and "region" in v:
        x0, y0, x1, y1 = (float(c) for c in v["region"])
        if not (0 <= x0 < x1 <= 1 and 0 <= y0 < y1 <= 1):
            raise BuildError(f"{what}: region must be [x0, y0, x1, y1] inside 0..1")
        return _clamp_view(min(1 / (x1 - x0), 1 / (y1 - y0)), (x0 + x1) / 2, (y0 + y1) / 2)
    if isinstance(v, dict):
        return _clamp_view(v.get("zoom", 1.0), v.get("x", 0.5), v.get("y", 0.5))
    raise BuildError(f"{what}: a view is `full`, {{zoom, x, y}} or {{region: [...]}}")


@dataclass
class Camera:
    a: tuple = (1.0, 0.5, 0.5)
    b: tuple = (1.0, 0.5, 0.5)
    ease: str = "soft"
    start: float = 0.0          # as fractions of the shot (handles included)
    end: float = 1.0

    @property
    def static(self) -> bool:
        return self.a == self.b

    @property
    def zmax(self) -> float:
        return max(self.a[0], self.b[0])

    def view(self, u: float) -> tuple[float, float, float]:
        w = ease(self.ease, (u - self.start) / max(1e-6, self.end - self.start))
        z = self.a[0] * (self.b[0] / self.a[0]) ** w
        return z, self.a[1] + (self.b[1] - self.a[1]) * w, self.a[2] + (self.b[2] - self.a[2]) * w


def parse_camera(spec: dict | None, sid: str) -> Camera:
    spec = spec or {}
    cam = Camera(ease=str(spec.get("ease", "soft")), start=float(spec.get("start", 0)), end=float(spec.get("end", 1)))
    if "move" in spec:
        amt = float(spec.get("amount", 1.0))
        fx, fy = spec.get("focus", [0.5, 0.5])
        near = (1 + 0.08 * amt, float(fx), float(fy))
        move = spec["move"]
        if move == "push-in":
            cam.a, cam.b = (1.0, 0.5, 0.5), near
        elif move == "pull-out":
            cam.a, cam.b = near, (1.0, 0.5, 0.5)
        elif move == "hold":
            cam.a = cam.b = parse_view(spec.get("from"), sid)
        else:
            raise BuildError(f"{sid}: camera move is push-in, pull-out or hold")
    else:
        cam.a = parse_view(spec.get("from"), f"{sid} camera.from")
        cam.b = parse_view(spec.get("to", spec.get("from")), f"{sid} camera.to")
    return cam


def window(canvas_w: int, canvas_h: int, view: tuple, aspect: float) -> tuple[float, float, float, float]:
    """The view as a pixel box in the canvas: the largest `aspect` window that fits, divided by zoom,
    centred on (x, y) and kept inside the picture."""
    bw = min(canvas_w, canvas_h * aspect)
    bh = bw / aspect
    z, x, y = view
    w, h = bw / z, bh / z
    cx = min(max(x * canvas_w, w / 2), canvas_w - w / 2)
    cy = min(max(y * canvas_h, h / 2), canvas_h - h / 2)
    return cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2


# ================================================================== drawing helpers
def cover(img: Image.Image, w: int, h: int) -> Image.Image:
    s = max(w / img.width, h / img.height)
    nw, nh = max(w, round(img.width * s)), max(h, round(img.height * s))
    img = img.resize((nw, nh), Image.LANCZOS)
    l, t = (nw - w) // 2, (nh - h) // 2
    return img.crop((l, t, l + w, t + h))


def rr_mask(w: int, h: int, r: float, ss: int = 3) -> Image.Image:
    """An anti-aliased rounded-rectangle mask."""
    m = Image.new("L", (w * ss, h * ss), 0)
    ImageDraw.Draw(m).rounded_rectangle((0, 0, w * ss - 1, h * ss - 1), radius=r * ss, fill=255)
    return m.resize((w, h), Image.LANCZOS)


def soft_backdrop(path: Path, w: int, h: int, blur: float = 16, dim: float = 0.2) -> Image.Image:
    """A painting, cover-cropped, softly blurred (blur is in 1080p pixels) and dimmed toward ink."""
    bg = cover(Image.open(path).convert("RGB"), w, h)
    if blur > 0:
        k = 4
        small = bg.resize((w // k, h // k), Image.BILINEAR).filter(ImageFilter.GaussianBlur(blur * h / 1080 / k))
        bg = small.resize((w, h), Image.BICUBIC)
    if dim > 0:
        bg = Image.blend(bg, Image.new("RGB", (w, h), (34, 28, 20)), dim)
    return bg


def asset(path: str) -> Path:
    for base in (ASSETS, HERE, ROOT):
        p = base / path
        if p.exists():
            return p
    if Path(path).exists():
        return Path(path)
    raise BuildError(f"no such image: {path} (looked under frontend/public/assets and scripts/video)")


# ================================================================== sources
class Still:
    static = True

    def __init__(self, img: Image.Image):
        self.img = img.convert("RGB")
        self.size = self.img.size

    def frame(self, t: float) -> Image.Image:
        return self.img


class Frames:
    """A capture.py frame sequence: constant fps, held on its last frame."""
    static = False

    def __init__(self, d: Path, spec: dict, sid: str):
        self.d = d
        m = json.loads((d / "frames.json").read_text())
        self.fps, self.count, self.pattern, self.marks = m["fps"], m["count"], m["pattern"], m.get("marks", {})
        ci = spec.get("clip_in", 0) or 0
        if isinstance(ci, dict):
            if ci.get("mark") not in self.marks:
                raise BuildError(f"{sid}: capture {d.name} has no mark {ci.get('mark')!r} (it has {sorted(self.marks)})")
            ci = self.marks[ci["mark"]] + float(ci.get("offset", 0))
        self.clip_in = max(0.0, float(ci))
        self.speed = float(spec.get("speed", 1.0) or 1.0)
        self._k, self._img = None, None
        self.size = Image.open(d / (self.pattern % 1)).size
        self.available = (self.count / self.fps - self.clip_in) / self.speed

    def frame(self, t: float) -> Image.Image:
        k = int(math.floor((self.clip_in + t * self.speed) * self.fps + 1e-6)) + 1
        k = min(max(k, 1), self.count)
        if k != self._k:
            self._k, self._img = k, Image.open(self.d / (self.pattern % k)).convert("RGB")
        return self._img


def video_frames(path: Path, fps: int = 30) -> Path:
    """A record_video capture unpacked once into a frame sequence (cached by the file's mtime)."""
    out = CACHE / "clips" / f"{path.stem}-{int(path.stat().st_mtime)}"
    if not (out / "frames.json").exists():
        out.mkdir(parents=True, exist_ok=True)
        run([ffmpeg(), "-v", "error", "-y", "-i", path, "-vf", f"fps={fps}", "-q:v", "2", out / "f_%05d.jpg"])
        n = len(list(out.glob("f_*.jpg")))
        side = path.with_suffix(".webm.json")
        marks = json.loads(side.read_text()).get("marks", {}) if side.exists() else {}
        (out / "frames.json").write_text(json.dumps({"fps": fps, "count": n, "pattern": "f_%05d.jpg", "marks": marks}))
    return out


def placeholder(spec: dict, w: int, h: int) -> Image.Image:
    """Draft only: a marked stand-in for a shot that has not been captured yet."""
    img = Image.new("RGB", (w, h), PARCHMENT)
    d = ImageDraw.Draw(img)
    s = min(h / 1080, w / 1500)
    d.rounded_rectangle((60 * s, 60 * s, w - 60 * s, h - 60 * s), radius=28 * s, outline=(196, 99, 62), width=max(2, round(4 * s)))
    d.text((110 * s, 110 * s), "TO CAPTURE", font=font("Inter", 30 * s, 700), fill=(196, 99, 62))
    d.text((110 * s, 170 * s), str(spec.get("capture") or spec.get("id")), font=font("Fraunces", 84 * s, 700), fill=INK)
    words, line, y = str(spec.get("screen", "")).split(), "", 300 * s
    f = font("Inter", 38 * s, 500)
    for wd in words + [""]:
        if wd and d.textlength(line + " " + wd, font=f) < w - 220 * s:
            line = (line + " " + wd).strip()
        else:
            d.text((110 * s, y), line, font=f, fill=INK)
            line, y = wd, y + 54 * s
    return img


def card(spec: dict, w: int, h: int) -> Image.Image:
    """A title card: a painting (blurred and dimmed to taste), a Fraunces title, an Inter line."""
    s = h / 1080
    bg = soft_backdrop(asset(spec.get("backdrop", "town/dusk.webp")), w, h, float(spec.get("blur", 6)), float(spec.get("dim", 0.3)))
    title, line = str(spec.get("title", "")), str(spec.get("line", ""))
    tf, lf = font("Fraunces", float(spec.get("title_size", 210)) * s, 700), font("Inter", float(spec.get("line_size", 46)) * s, 500)
    layer = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    tb = d.textbbox((0, 0), title, font=tf)
    gap = 34 * s if line else 0
    caps = bool(spec.get("caps", True))           # letterspaced capitals, or a plain sentence
    lw = (d.textlength(line.upper(), font=lf) + 0.14 * lf.size * max(0, len(line) - 1)) if caps else d.textlength(line, font=lf)
    total = (tb[3] - tb[1]) + gap + (lf.size if line else 0)
    y = (h - total) / 2 - tb[1]
    d.text(((w - (tb[2] - tb[0])) / 2 - tb[0], y), title, font=tf, fill=PAPER + (255,))
    if line:
        x, yy = (w - lw) / 2, y + tb[3] + gap
        if not caps:
            d.text((x, yy), line, font=lf, fill=(250, 238, 205, 255))
        for ch in (line.upper() if caps else ""):     # letterspaced capitals
            d.text((x, yy), ch, font=lf, fill=(246, 226, 170, 255))
            x += d.textlength(ch, font=lf) + 0.14 * lf.size
    shadow = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    shadow.paste((20, 14, 8, 170), (0, round(6 * s)), layer.getchannel("A"))
    bg = bg.convert("RGBA")
    bg.alpha_composite(shadow.filter(ImageFilter.GaussianBlur(14 * s)))
    bg.alpha_composite(layer)
    return bg.convert("RGB")


# ================================================================== staging (what the camera looks at)
class Stage:
    """Turns a source frame into the canvas the camera samples: the frame itself (desktop), or the
    frame set into a drawn phone over a soft painted backdrop."""

    def __init__(self, spec: dict, src_size: tuple[int, int], W: int, H: int, zmax: float, defaults: dict, draft: bool):
        self.kind = spec.get("frame") or ("phone" if spec.get("size") == "phone" else "none")
        self.aspect = W / H
        if self.kind == "none":
            self.cw, self.ch = src_size
            return
        osf = 1.0 if draft else min(2.0, max(1.0, zmax))
        self.cw, self.ch = round(W * osf), round(H * osf)
        cw, ch, s = self.cw, self.ch, self.ch / 1080
        sw, sh = src_size
        scale = float(spec.get("scale", defaults.get("phone_scale", 0.84) if self.kind == "phone" else 0.82))
        bez = round((13 if self.kind == "phone" else 0) * s)
        dev_h = round(scale * ch)
        scr_h = dev_h - 2 * bez
        scr_w = round(scr_h * sw / sh)
        if self.kind == "window" and scr_w > 0.9 * cw:
            scr_w = round(0.9 * cw)
            scr_h = round(scr_w * sh / sw)
            dev_h = scr_h
        dev_w = scr_w + 2 * bez
        pl = spec.get("place", "center")
        cx = round((float(pl) if isinstance(pl, (int, float)) else {"left": 0.3, "center": 0.5, "right": 0.7}[pl]) * cw)
        # sits a little high, which leaves the lower-third caption band clear
        x0, y0 = cx - dev_w // 2, round(float(spec.get("y", defaults.get("phone_y", 0.46))) * ch) - dev_h // 2
        r_out = 0.15 * dev_w if self.kind == "phone" else 16 * s
        r_in = max(2.0, r_out - bez)
        base = soft_backdrop(asset(spec.get("backdrop", defaults.get("backdrop", "town/day.webp"))), cw, ch,
                             float(spec.get("blur", 16)), float(spec.get("dim", 0.2))).convert("RGBA")
        if spec.get("beside"):
            # a two-up: a desktop screen in a window beside the phone (e.g. the instructor's view of the same class)
            bx0, by0, bx1, by1 = (float(c) for c in spec.get("beside_box", [0.36, 0.16, 0.97, 0.80]))
            side = Image.open(find_capture(spec["beside"])).convert("RGB")
            ww = round((bx1 - bx0) * cw)
            wh = round(ww * side.height / side.width)
            wx, wy = round(bx0 * cw), round((by0 + by1) / 2 * ch - wh / 2)
            wm = rr_mask(ww, wh, 14 * s)
            sh2 = Image.new("RGBA", (cw, ch), (0, 0, 0, 0))
            sh2.paste((18, 12, 6, 150), (wx, wy + round(18 * s)), wm)
            base.alpha_composite(sh2.filter(ImageFilter.GaussianBlur(24 * s)))
            base.paste(side.resize((ww, wh), Image.LANCZOS).convert("RGBA"), (wx, wy), wm)
        body = rr_mask(dev_w, dev_h, r_out)
        shadow = Image.new("RGBA", (cw, ch), (0, 0, 0, 0))
        shadow.paste((18, 12, 6, 165), (x0, y0 + round(26 * s)), body)
        base.alpha_composite(shadow.filter(ImageFilter.GaussianBlur(30 * s)))
        if self.kind == "phone":
            for dx, y1, y2 in ((-round(3 * s), 0.22, 0.29), (-round(3 * s), 0.33, 0.43), (dev_w - round(2 * s), 0.28, 0.4)):
                btn = Image.new("RGBA", (round(5 * s), round((y2 - y1) * dev_h)), (38, 35, 32, 255))
                base.alpha_composite(btn, (x0 + dx, y0 + round(y1 * dev_h)))
            base.paste((74, 69, 63, 255), (x0, y0), body)                              # a light rim
            rim = max(1, round(1.6 * s))
            base.paste((23, 21, 19, 255), (x0 + rim, y0 + rim), rr_mask(dev_w - 2 * rim, dev_h - 2 * rim, r_out - rim))
        self.base = base.convert("RGB")
        self.rect = (x0 + bez, y0 + bez, scr_w, scr_h)
        self.mask = rr_mask(scr_w, scr_h, r_in)

    def canvas(self, img: Image.Image) -> Image.Image:
        if self.kind == "none":
            return img
        x, y, w, h = self.rect
        out = self.base.copy()
        out.paste(img.resize((w, h), Image.LANCZOS), (x, y), self.mask)
        return out


# ================================================================== aligning words to sound
class Aligner:
    """Where in a rendered line each character is spoken. Sentence ends are pinned to the line's
    longest pauses when they pair up plausibly; everything between is spread by letter count."""

    def __init__(self, text: str, x: np.ndarray | None, dur: float | None = None, words: list | None = None):
        self.text = text
        self.dur = len(x) / SR if x is not None else float(dur or 1.0)
        self.wa = self._word_anchors(text, words) if words else None
        n = len(text)
        w = np.array([1.0 if c.isalnum() else (0.25 if c == " " else (1.6 if c in ",;" else 0.0)) for c in text])
        cum = np.concatenate(([0.0], np.cumsum(w)))
        breaks = [i + 1 for i, c in enumerate(text[:-2]) if c in ".!?:" and text[i + 1] == " "]
        anchors = [(0, 0.0, 0.0)]                         # (char index, speech ends, speech resumes)
        if x is not None and breaks:
            gaps = [g for g in silences(x, min_s=0.16) if g[0] > 0.05 and g[1] < self.dur - 0.05]
            best = sorted(sorted(gaps, key=lambda g: g[0] - g[1])[:len(breaks)])
            if len(best) == len(breaks):
                cand = anchors + [(b, g[0], g[1]) for b, g in zip(breaks, best)] + [(n, self.dur, self.dur)]
                rate = cum[-1] / max(self.dur - sum(g[1] - g[0] for g in best), 0.1)
                ok = all(0.55 * rate < (cum[c1] - cum[c0]) / max(t1 - t0e, 0.05) < 1.8 * rate
                         for (c0, _, t0e), (c1, t1, _) in zip(cand, cand[1:]))
                if ok:
                    anchors = cand[:-1]
        anchors.append((n, self.dur, self.dur))
        self.anchors, self.cum = anchors, cum

    @staticmethod
    def _word_anchors(text: str, words: list) -> list | None:
        """(char index, seconds) pairs from word timings of the actual read, matched to the text's words."""
        import difflib

        norm = lambda w: re.sub(r"[^a-z0-9']", "", w.lower())
        toks = [(m.start(), m.end(), norm(m.group(0))) for m in re.finditer(r"\S+", text)]
        sm = difflib.SequenceMatcher(None, [t[2] for t in toks], [norm(w["w"]) for w in words], autojunk=False)
        out = []
        for blk in sm.get_matching_blocks():
            for k in range(blk.size):
                (c0, c1, _), w = toks[blk.a + k], words[blk.b + k]
                out += [(c0, float(w["s"])), (c1, float(w["e"]))]
        out.sort()
        mono = []
        for c, t in out:                                  # keep time increasing with the text
            if not mono or (c > mono[-1][0] and t >= mono[-1][1]):
                mono.append((c, t))
        return mono if len(mono) >= 4 else None

    def time(self, ci: int) -> float:
        ci = min(max(ci, 0), len(self.text))
        if self.wa:
            cs, ts = zip(*self.wa)
            return float(np.interp(ci, cs, ts))
        for (c0, _, t0), (c1, t1, _) in zip(self.anchors, self.anchors[1:]):
            if ci <= c1:
                span = self.cum[c1] - self.cum[c0]
                return t0 + (t1 - t0) * ((self.cum[ci] - self.cum[c0]) / span if span else 0.0)
        return self.dur

    def phrase(self, words: str) -> float:
        i = self.text.lower().find(" ".join(words.lower().split()))
        if i < 0:
            raise BuildError(f"cue {words!r} is not in the line: {self.text[:60]}...")
        return self.time(i)


# ================================================================== captions
_SOFT_BREAK = {"and", "but", "or", "so", "where", "when", "who", "which", "that", "because", "with", "before", "by",
               "for", "from", "to", "in", "at", "about", "against", "than"}


_DANGLING = {"the", "a", "an", "are", "is", "of", "their", "to", "and", "with", "for", "in", "by", "who", "it"}


def _best_break(s: str, lo: float, hi: float, ideal: float) -> int:
    """The space in s[lo:hi] to break at: near `ideal`, preferring after punctuation or before a joining word."""
    best, score = -1, 1e9
    for m in re.finditer(" ", s):
        k = m.start()
        if not lo <= k <= hi:
            continue
        nxt = re.match(r"[\w']+", s[k + 1:])
        pen = abs(k - ideal)
        prev = re.search(r"([\w']+)$", s[:k])
        if prev and prev.group(1).lower() in _DANGLING:
            pen += 12
        if s[k - 1] in ",;:":
            pen -= 14
        elif nxt and nxt.group(0).lower() in _SOFT_BREAK:
            pen -= 7
        if pen < score:
            best, score = k, pen
    return best


def caption_chunks(text: str, max_chars: int) -> list[tuple[int, int, list[str]]]:
    """Split a line into caption cards of at most two lines: one card per sentence where it fits,
    otherwise even parts broken after punctuation or before a joining word, never mid-phrase by count."""
    cap = max_chars * 2
    chunks = []
    for m in re.finditer(r"[^.!?]+[.!?]+|[^.!?]+$", text):
        a0 = m.start() + (len(m.group(0)) - len(m.group(0).lstrip()))
        sent = m.group(0).strip()
        parts, n = [], math.ceil(len(sent) / (cap * 0.92))
        pos = 0
        for k in range(1, n):
            ideal = len(sent) * k / n
            cut = _best_break(sent, pos + 12, min(len(sent) - 12, pos + cap), ideal)
            if cut < 0:
                break
            parts.append((pos, cut))
            pos = cut + 1
        parts.append((pos, len(sent)))
        for p0, p1 in parts:
            piece = sent[p0:p1]
            if len(piece) <= max_chars:
                lines = [piece]
            else:
                cut = _best_break(piece, len(piece) - max_chars, max_chars, len(piece) / 2)
                lines = [piece[:cut], piece[cut + 1:]] if cut > 0 else [piece]
            chunks.append((a0 + p0, a0 + p1, lines))
    return chunks


def caption_image(lines: list[str], W: int, H: int, cfg: dict) -> tuple[np.ndarray, np.ndarray, int, int]:
    """One caption card as (rgb, alpha, x, y): paper type on a soft ink plate in the lower third."""
    s = H / 1080
    f = font(cfg.get("font", "Inter"), float(cfg.get("size", 40)) * s, int(cfg.get("weight", 600)))
    lh = round(f.size * 1.28)
    d0 = ImageDraw.Draw(Image.new("L", (8, 8)))
    widths = [d0.textlength(l, font=f) for l in lines]
    pad_x, pad_y = round(30 * s), round(16 * s)
    w, h = round(max(widths)) + 2 * pad_x, lh * len(lines) + 2 * pad_y
    img = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    plate = Image.new("RGBA", (w, h), (30, 24, 17, 205))
    img.paste(plate, (0, 0), rr_mask(w, h, 18 * s))
    d = ImageDraw.Draw(img)
    for k, l in enumerate(lines):
        d.text(((w - widths[k]) / 2, pad_y + k * lh + (lh - f.size) / 2 - f.size * 0.06), l, font=f, fill=PAPER + (255,))
    arr = np.asarray(img).astype(np.float32)
    y = H - round(float(cfg.get("bottom", 44)) * s) - h
    return arr[..., :3], arr[..., 3:4] / 255.0, (W - w) // 2, y


# ================================================================== the plan
@dataclass
class Shot:
    id: str
    beat: str
    spec: dict
    b: int                     # first frame of its own time
    e: int                     # one past its last
    h_in: int = 0              # extra frames before b (for the transition in)
    h_out: int = 0
    transition: str = "cut"
    layers: list = field(default_factory=list)       # [(source, stage, at seconds, fade seconds)]
    cam: Camera | None = None
    missing: bool = False
    speed: float = 0.0
    _still: np.ndarray | None = None
    _canvas: dict = field(default_factory=dict)

    @property
    def lo(self) -> int:
        return self.b - self.h_in

    @property
    def hi(self) -> int:
        return self.e + self.h_out


def resolve_source(spec: dict, sid: str, W: int, H: int, draft: bool, warnings: list[str]):
    if "card" in spec:
        return Still(card(spec["card"], W * (1 if draft else 2), H * (1 if draft else 2))), False
    if "image" in spec:
        return Still(Image.open(asset(spec["image"]))), False
    name = spec.get("capture")
    if not name:
        raise BuildError(f"{sid}: a shot needs capture:, image: or card:")
    still, seq, vid = find_capture(name), find_capture(name, ""), find_capture(name, ".webm")
    if (seq / "frames.json").exists():
        return Frames(seq, spec, sid), False
    if still.exists():
        return Still(Image.open(still)), False
    if vid.exists():
        return Frames(video_frames(vid), spec, sid), False
    alt = spec.get("stand_in")                    # the closest screen that does exist (the approved edit-1 picture)
    if alt and find_capture(alt).exists():
        warnings.append(f"{sid}: capture {name!r} missing, {alt!r} stands in" + ("" if draft else " (FINAL BUILD: re-shoot it)"))
        return Still(Image.open(find_capture(alt))), True
    if not draft:
        raise BuildError(f"{sid}: capture {name!r} is not on disk (run capture.py {name})")
    warnings.append(f"{sid}: capture {name!r} missing, placeholder shown")
    return Still(placeholder(spec, 1920, 1080) if spec.get("size") != "phone" else placeholder(spec, 780, 1688)), True


def plan(spec: dict, draft: bool, warnings: list[str]) -> dict:
    film, v = spec.get("film") or {}, spec.get("voice") or {}
    CAPTURE_DIRS[:] = ([ROOT / str(film["captures"])] if film.get("captures") else []) + [CAPTURES]
    fps = int(film.get("fps", 30))
    W, H = (960, 540) if draft else tuple(film.get("size", [1920, 1080]))
    defaults = spec.get("defaults") or {}
    own = str(v.get("source", "tts")) == "own"              # the owner's recordings, from voice.py --from-recordings
    vdir = VOICE_DIR / ("own" if own else str(v.get("voice", "Sulafat")))
    lead, gap, tail = float(v.get("lead", 0.5)), float(v.get("gap", 0.45)), float(v.get("tail", 1.5))
    cut_lead = float(v.get("cut_lead", 0.22))

    # ---- voice times
    beats, t = [], lead
    said = json.loads((vdir / "lines.json").read_text()) if (vdir / "lines.json").exists() else {}
    timing = json.loads((vdir / "timing.json").read_text()) if own and (vdir / "timing.json").exists() else {}
    wordmap = json.loads((vdir / "words.json").read_text()) if own and (vdir / "words.json").exists() else {}
    min_gap, max_gap = float(v.get("min_gap", 0.15)), float(v.get("max_gap", 0.85))
    for i, b in enumerate(spec["beats"]):
        text = " ".join(str((b.get("said") if own else None) or b.get("say") or "").split())
        wav = vdir / f"{b['id']}.wav"
        fresh = text and wav.exists() and (said.get(b["id"]) == text or own)     # the wav says today's words
        if fresh and own and said.get(b["id"]) != text:
            warnings.append(f"{b['id']}: the words recorded differ from tour.yaml; the recording is used as it is")
        x = read_wav(wav) if fresh else None
        if text and x is None:
            warnings.append(f"{b['id']}: " + ("the voice line on disk is for an older wording" if wav.exists() else "no voice line yet")
                            + "; timed from its estimate (run voice.py)")
        dur = len(x) / SR if x is not None else float(b.get("target") or b.get("hold") or (estimate_seconds(text) if text else 4.0))
        if x is not None and not own and b.get("target") and abs(dur - float(b["target"])) > 0.15 * float(b["target"]):
            warnings.append(f"{b['id']}: line runs {dur:.1f}s against a target of {float(b['target']):.1f}s")
        beats.append({"id": b["id"], "text": text, "x": x, "start": t, "dur": dur, "spec": b,
                      "al": Aligner(text, x, dur, wordmap.get(b["id"]) if x is not None else None) if text else None})
        if i == len(spec["beats"]) - 1:
            t += dur + tail
        elif own and x is not None and b["id"] in timing and spec["beats"][i + 1]["id"] in timing:
            # his own rhythm: the next line starts after the pause he left (long pauses capped), plus any hold
            me, nx = timing[b["id"]], timing[spec["beats"][i + 1]["id"]]
            pause = min(max(me["natural_gap"], min_gap), max_gap) + float(b.get("hold", 0))
            t += me["speech_out"] + pause - nx["speech_in"]
        else:
            t += dur + float(b.get("gap", gap)) + (float(b.get("hold", 0)) if own else 0.0)
    total_s = t
    total = int(round(total_s * fps))

    # ---- picture: beat boundaries sit just ahead of each line
    edges = [0.0] + [max(0.0, b["start"] - cut_lead) for b in beats[1:]] + [total_s]
    shots: list[Shot] = []
    for bi, b in enumerate(beats):
        specs = b["spec"].get("shots") or []
        if not specs:
            raise BuildError(f"{b['id']}: a beat needs at least one shot")
        t0, t1 = edges[bi], edges[bi + 1]
        starts: list[float | None] = [t0] + [None] * (len(specs) - 1)
        for k, s in enumerate(specs):
            if k and s.get("cue") and b["al"]:
                starts[k] = b["start"] + b["al"].phrase(s["cue"]) + float(s.get("cue_offset", -0.12))
        k = 0
        while k < len(specs):                         # share out the spans between pinned starts by weight
            j = k + 1
            while j < len(specs) and starts[j] is None:
                j += 1
            end = starts[j] if j < len(specs) else t1
            wts = [float(specs[m].get("dur", 1)) for m in range(k, j)]
            acc = starts[k]
            for m in range(k + 1, j):
                acc += (end - starts[k]) * wts[m - k - 1] / sum(wts)
                starts[m] = acc
            k = j
        for k, s in enumerate(specs):
            sid = f"{b['id']}/{s.get('id', k)}"
            end = starts[k + 1] if k + 1 < len(specs) else t1
            if end - starts[k] < 0.45:
                warnings.append(f"{sid}: only {end - starts[k]:.2f}s on screen")
            shots.append(Shot(id=sid, beat=b["id"], spec=s, b=int(round(starts[k] * fps)), e=int(round(end * fps)),
                              transition=str(s.get("transition", "cut"))))
    for a, b2 in zip(shots, shots[1:]):
        b2.b = a.e = max(a.b + 1, b2.b)
    shots[0].b, shots[-1].e = 0, total
    for prev, sh in zip(shots, shots[1:]):
        if sh.transition not in TRANSITIONS:
            raise BuildError(f"{sh.id}: transition is cut, crossfade or dip")
        if sh.transition != "cut":
            h = int(round(float(sh.spec.get("transition_s", TRANSITIONS[sh.transition])) * fps / 2))
            h = max(1, min(h, (sh.e - sh.b) // 2, (prev.e - prev.b) // 2))
            sh.h_in, prev.h_out = h, h

    # ---- sources, staging, cameras
    by_beat = {b["id"]: b for b in beats}
    for sh in shots:
        sh.cam = parse_camera(sh.spec.get("camera"), sh.id)
        src, sh.missing = resolve_source(sh.spec, sh.id, W, H, draft, warnings)
        sh.layers = [(src, Stage(sh.spec, src.size, W, H, sh.cam.zmax, defaults, draft), -1e9, 0.0)]
        b = by_beat[sh.beat]
        for li, layer in enumerate(sh.spec.get("then") or []):
            lspec = {**sh.spec, **layer}
            lsrc, miss = resolve_source(lspec, f"{sh.id} then[{li}]", W, H, draft, warnings)
            if layer.get("cue") and b["al"]:
                at = b["start"] + b["al"].phrase(layer["cue"]) + float(layer.get("cue_offset", -0.12)) - sh.b / fps
            else:
                at = float(layer.get("at", 0.5)) * (sh.e - sh.b) / fps
            sh.layers.append((lsrc, Stage(lspec, lsrc.size, W, H, sh.cam.zmax, defaults, draft), at,
                              float(layer.get("fade", 1.0))))
        st = sh.layers[0][1]
        bw = min(st.cw, st.ch * W / H)
        enlarge = W / (bw / sh.cam.zmax)
        if enlarge > SOFT_ZOOM and not draft and not sh.missing:
            warnings.append(f"{sh.id}: zoom {sh.cam.zmax:.2f} enlarges the source {enlarge:.2f}x; capture larger or zoom less")
        n = max(2, sh.hi - sh.lo)                     # how fast the frame edges travel, in output pixels per frame
        boxes = [window(st.cw, st.ch, sh.cam.view((k + 0.5) / n), W / H) for k in range(n)]
        speed = max((max(abs(a1 - a0) for a0, a1 in zip(b0, b1)) * W / (b1[2] - b1[0]) for b0, b1 in zip(boxes, boxes[1:])), default=0.0)
        sh.speed = speed
        if speed > 10 * W / 1920:
            warnings.append(f"{sh.id}: the camera moves {speed * 1920 / W:.0f} px a frame at 1080p; slow it or lengthen the shot")
        src0 = sh.layers[0][0]
        if isinstance(src0, Frames) and src0.available < (sh.e - sh.b) / fps - 0.05:
            warnings.append(f"{sh.id}: clip has {src0.available:.1f}s after clip_in for a {(sh.e - sh.b) / fps:.1f}s shot; "
                            f"its last frame holds")
    return {"W": W, "H": H, "fps": fps, "total": total, "beats": beats, "shots": shots, "film": film}


# ================================================================== rendering frames
def shot_frame(sh: Shot, n: int, W: int, H: int, fps: int) -> np.ndarray:
    """Frame n of the film as this shot sees it: float32 (H, W, 3)."""
    t = (n - sh.b) / fps
    u = (n - sh.lo + 0.5) / max(1, sh.hi - sh.lo)
    view = sh.cam.view(u)
    # which layers are showing: the last one fully faded in, plus any still fading
    live, base = [], 0
    for k, (src, st, at, fade) in enumerate(sh.layers):
        a = 1.0 if k == 0 else min(max((t - at) / max(fade, 1e-3), 0.0), 1.0)
        a = a * a * (3 - 2 * a)
        if a >= 1.0:
            base, live = k, [(k, 1.0)]
        elif a > 0:
            live.append((k, a))
    static = sh.cam.static and all(sh.layers[k][0].static for k, _ in live) and len(live) == 1
    if static and sh._still is not None and sh._canvas.get("still_layer") == base:
        return sh._still
    out = None
    for k, a in live:
        src, st, _, _ = sh.layers[k]
        if src.static:
            if k not in sh._canvas:
                sh._canvas[k] = st.canvas(src.frame(t))
            canvas = sh._canvas[k]
        else:
            canvas = st.canvas(src.frame(t))
        box = window(canvas.width, canvas.height, view, W / H)
        if box == (0.0, 0.0, float(W), float(H)):
            img = canvas
        else:
            img = canvas.resize((W, H), Image.LANCZOS, box=box)
        arr = np.asarray(img, dtype=np.float32)
        out = arr if out is None else out + (arr - out) * a
    if static:
        sh._still, sh._canvas["still_layer"] = out, base
    return out


def corner_label(text: str, W: int, H: int) -> tuple[np.ndarray, np.ndarray, int, int]:
    """A small tag in the top right corner, for a draft that must not be mistaken for the film."""
    s = H / 1080
    f = font("Inter", 30 * s, 700)
    w = round(ImageDraw.Draw(Image.new("L", (8, 8))).textlength(text.upper(), font=f) + 44 * s)
    h = round(58 * s)
    img = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    img.paste(Image.new("RGBA", (w, h), (196, 99, 62, 235)), (0, 0), rr_mask(w, h, h / 2))
    ImageDraw.Draw(img).text((22 * s, (h - f.size) / 2 - f.size * 0.1), text.upper(), font=f, fill=(255, 250, 238, 255))
    arr = np.asarray(img).astype(np.float32)
    return arr[..., :3], arr[..., 3:4] / 255.0, W - w - round(28 * s), round(28 * s)


def render(p: dict, n0: int, n1: int, captions: list, sink, progress: bool = True, label=None) -> None:
    W, H, fps, total, shots, film = p["W"], p["H"], p["fps"], p["total"], p["shots"], p["film"]
    paper = np.array(PAPER, np.float32)
    fin, fout = int(round(float(film.get("fade_in", 0.6)) * fps)), int(round(float(film.get("fade_out", 0.0)) * fps))
    t_start, last = time.time(), 0
    idx = 0
    for n in range(n0, n1):
        while idx + 1 < len(shots) and n >= shots[idx].hi:
            for c in (shots[idx]._canvas, ):
                c.clear()
            shots[idx]._still = None
            idx += 1
        a = shots[idx]
        f = shot_frame(a, n, W, H, fps)
        nxt = shots[idx + 1] if idx + 1 < len(shots) else None
        if nxt is not None and n >= nxt.lo:
            g = shot_frame(nxt, n, W, H, fps)
            pr = (n - nxt.lo + 0.5) / max(1, 2 * nxt.h_in)
            if nxt.transition == "dip":
                f = f + (paper - f) * min(1.0, pr * 2) if pr < 0.5 else paper + (g - paper) * (pr * 2 - 1)
            else:
                s = pr * pr * (3 - 2 * pr)
                f = f + (g - f) * s
        if n < fin:
            k = (n + 0.5) / fin
            f = paper + (f - paper) * (k * k * (3 - 2 * k))
        if fout and n >= total - fout:
            k = (total - n - 0.5) / fout
            f = paper + (f - paper) * (k * k * (3 - 2 * k))
        tt = n / fps
        on = nxt if (nxt is not None and n >= nxt.b) else a          # the shot that owns this frame
        where = on.spec.get("captions", "bottom")                    # bottom | top | off, per shot
        where = "off" if where is False else str(where)              # YAML reads a bare off as false
        for (c0, c1, rgb, alpha, x, y) in captions:
            if where != "off" and c0 - 0.02 <= tt < c1:
                k = min(1.0, (tt - c0 + 0.02) / 0.14, (c1 - tt) / 0.12)
                if k > 0:
                    if f is a._still or (nxt is not None and f is nxt._still):
                        f = f.copy()
                    h, w = rgb.shape[:2]
                    if where == "top":
                        y = H - y - h
                    reg = f[y:y + h, x:x + w]
                    reg += (rgb - reg) * (alpha * k)
        if label is not None:
            rgb, alpha, x, y = label
            if f is a._still or (nxt is not None and f is nxt._still):
                f = f.copy()
            reg = f[y:y + rgb.shape[0], x:x + rgb.shape[1]]
            reg += (rgb - reg) * alpha
        sink.write(np.clip(f + 0.5, 0, 255).astype(np.uint8).tobytes())
        if progress and time.time() - last > 5:
            last = time.time()
            done = n - n0 + 1
            print(f"  frame {done}/{n1 - n0}  {done / (time.time() - t_start):.1f} fps", flush=True)


# ================================================================== sound
def _ramp(n: int, up: bool) -> np.ndarray:
    r = 0.5 - 0.5 * np.cos(np.linspace(0, np.pi, max(n, 1), dtype=np.float32))
    return r if up else r[::-1]


def mix(spec: dict, p: dict, warnings: list[str]) -> tuple[np.ndarray, dict]:
    n_total = int(round(p["total"] / p["fps"] * SR))
    bus = np.zeros((n_total, 2), np.float32)
    duck = np.zeros(n_total, np.float32)
    att, rel = int(0.25 * SR), int(0.7 * SR)
    for b in p["beats"]:
        if b["x"] is None:
            continue
        a = int(round(b["start"] * SR))
        x = b["x"][:max(0, n_total - a)]
        bus[a:a + len(x)] += x[:, None]
        lo, hi = max(0, a - att), min(n_total, a + len(x) + rel)
        env = np.ones(hi - lo, np.float32)
        env[:a - lo] = _ramp(a - lo, True)
        tail_n = hi - (a + len(x))
        if tail_n > 0:
            env[-tail_n:] = _ramp(tail_n, False)
        duck[lo:hi] = np.maximum(duck[lo:hi], env)
    v = spec.get("voice") or {}
    rt_path = VOICE_DIR / "own" / "roomtone.wav"
    if str(v.get("source", "tts")) == "own" and v.get("room_tone", True) and rt_path.exists():
        # his room under the gaps, so the film never drops to digital silence between lines
        rt = read_wav(rt_path)
        if len(rt) > SR:
            xf = int(0.2 * SR)
            loop = rt.copy()
            while len(loop) < n_total + xf:
                r = _ramp(xf, True)
                loop = np.concatenate([loop[:-xf], loop[-xf:] * (1 - r) + rt[:xf] * r, rt[xf:]])
            pres = np.zeros(n_total, np.float32)
            for b in p["beats"]:
                if b["x"] is not None:
                    a = int(round(b["start"] * SR))
                    pres[a:a + len(b["x"])] = 1.0
            k = int(0.06 * SR)
            pres = np.convolve(pres, np.ones(k, np.float32) / k, mode="same")
            fill = loop[:n_total] * (1.0 - np.clip(pres, 0, 1))
            fi = int(float((spec.get("film") or {}).get("fade_in", 0.6)) * SR)
            fill[:fi] *= _ramp(fi, True)
            bus += fill[:, None]
    m = spec.get("music") or {}
    if m.get("file"):
        path = next((c for c in (HERE / str(m["file"]), ROOT / str(m["file"]), Path(str(m["file"]))) if c.exists()), None)
        if path is None:
            warnings.append(f"music: {m['file']} not found; no bed")
        else:
            bed = read_stereo(path)
            if len(bed) < n_total:                           # loop a short bed with a crossfade
                xf = int(1.5 * SR)
                reps = [bed]
                while sum(len(r) for r in reps) - xf * (len(reps) - 1) < n_total:
                    reps.append(bed)
                out = reps[0].copy()
                for r in reps[1:]:
                    out[-xf:] = out[-xf:] * _ramp(xf, False)[:, None] + r[:xf] * _ramp(xf, True)[:, None]
                    out = np.concatenate([out, r[xf:]])
                bed = out
            bed = bed[:n_total] * 10 ** (float(m.get("gain_db", -20)) / 20)
            fi, fo = int(float(m.get("fade_in", 1.2)) * SR), int(float(m.get("fade_out", 2.5)) * SR)
            if fi:
                bed[:fi] *= _ramp(fi, True)[:, None]
            if fo:
                bed[-fo:] *= _ramp(fo, False)[:, None]
            bus += bed * (10 ** (-float(m.get("duck_db", 8)) * duck / 20))[:, None]
    stats = {"lufs_in": lufs(bus)}
    if math.isfinite(stats["lufs_in"]):
        gain = MASTER_LUFS - stats["lufs_in"]
        over = true_peak_db(bus) + gain - MASTER_PEAK_DB
        if over > 3.0:                                       # never lean on the limiter for more than 3 dB
            gain -= over - 3.0
        bus *= 10 ** (gain / 20)
    bus = limit(bus, SR, MASTER_PEAK_DB)
    stats.update(lufs=round(lufs(bus), 2), true_peak_db=round(true_peak_db(bus), 2), lufs_in=round(stats["lufs_in"], 2))
    return bus, stats


# ================================================================== encoding
COLOR = ["-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv"]
TO_YUV = ("scale=out_color_matrix=bt709:out_range=tv:flags=lanczos+accurate_rnd+full_chroma_int,format=yuv420p,"
          "setparams=colorspace=bt709:color_primaries=bt709:color_trc=bt709:range=tv")


def _aac() -> list[str]:
    r = subprocess.run([ffmpeg(), "-hide_banner", "-encoders"], capture_output=True, text=True)
    return ["-c:a", "aac_at" if " aac_at " in r.stdout else "aac", "-b:a", "128k", "-ar", str(SR), "-ac", "2"]


def encode(master: Path, wav: Path, out: Path, fps: int, dur: float, draft: bool, target_mb: float | None,
           webm: bool, crf: int) -> dict:
    res = {}
    src = ["-i", master, "-i", wav, "-map", "0:v", "-map", "1:a", "-vf", TO_YUV]
    mp4 = out.with_suffix(".mp4")
    x264 = ["-c:v", "libx264", "-profile:v", "high", "-pix_fmt", "yuv420p", "-g", str(fps * 3), "-bf", "2", *COLOR, "-r", fps]
    tail = [*_aac(), "-shortest", "-movflags", "+faststart", mp4]
    if target_mb and not draft:
        vk = max(200, int((target_mb * 8192 * 0.975 - 128 * dur) / dur))
        log = CACHE / "build" / f"{out.stem}.x264pass"
        run([ffmpeg(), "-v", "error", "-y", "-i", master, "-vf", TO_YUV, *x264, "-preset", "slow", "-b:v", f"{vk}k",
             "-pass", "1", "-passlogfile", log, "-an", "-f", "null", "-"])
        run([ffmpeg(), "-v", "error", "-y", *src, *x264, "-preset", "slow", "-b:v", f"{vk}k", "-maxrate", f"{int(vk * 1.6)}k",
             "-bufsize", f"{vk * 3}k", "-pass", "2", "-passlogfile", log, *tail])
    else:
        run([ffmpeg(), "-v", "error", "-y", *src, *x264, "-preset", "veryfast" if draft else "slow",
             "-crf", str(crf + (3 if draft else 0)), *tail])
    res["mp4"] = mp4
    if webm and not draft:
        wm = out.with_suffix(".webm")
        vp9 = ["-c:v", "libvpx-vp9", "-pix_fmt", "yuv420p", "-row-mt", "1", "-g", str(fps * 3), *COLOR, "-r", fps]
        opus = ["-c:a", "libopus", "-b:a", "96k", "-ac", "2", "-shortest", wm]
        if target_mb:
            vk = max(180, int((target_mb * 8192 * 0.975 - 96 * dur) / dur))
            log = CACHE / "build" / f"{out.stem}.vp9pass"
            run([ffmpeg(), "-v", "error", "-y", "-i", master, "-vf", TO_YUV, *vp9, "-b:v", f"{vk}k", "-cpu-used", "4",
                 "-pass", "1", "-passlogfile", log, "-an", "-f", "null", "-"])
            run([ffmpeg(), "-v", "error", "-y", *src, *vp9, "-b:v", f"{vk}k", "-cpu-used", "2", "-pass", "2",
                 "-passlogfile", log, *opus])
        else:
            run([ffmpeg(), "-v", "error", "-y", *src, *vp9, "-crf", str(crf + 12), "-b:v", "0", "-cpu-used", "3", *opus])
        res["webm"] = wm
    return res


def probe(path: Path) -> dict:
    d = json.loads(run([ffprobe(), "-v", "error", "-show_entries",
                        "stream=codec_type,codec_name,profile,width,height,pix_fmt,r_frame_rate,duration,bit_rate,"
                        "color_space,color_transfer,color_primaries,color_range,sample_rate,channels:"
                        "format=duration,size,bit_rate", "-of", "json", path]).stdout)
    out = {"size_mb": round(int(d["format"]["size"]) / 1048576, 2), "seconds": round(float(d["format"]["duration"]), 2),
           "kbps": round(int(d["format"]["bit_rate"]) / 1000)}
    for s in d["streams"]:
        if s["codec_type"] == "video":
            out["video"] = {k: s.get(k) for k in ("codec_name", "profile", "width", "height", "pix_fmt", "r_frame_rate",
                                                  "color_space", "color_transfer", "color_range", "duration", "bit_rate")}
        else:
            out["audio"] = {k: s.get(k) for k in ("codec_name", "sample_rate", "channels", "duration", "bit_rate")}
    return out


def check(path: Path, n: int = 12, sheet: Path | None = None) -> dict:
    """The facts of a finished file, an independent loudness reading, and a contact sheet to look at."""
    info = probe(path)
    r = subprocess.run([ffmpeg(), "-hide_banner", "-nostats", "-i", str(path), "-af", "ebur128=peak=true", "-f", "null", "-"],
                       capture_output=True, text=True)
    m = re.findall(r"I:\s+(-?[\d.]+) LUFS", r.stderr)
    pk = re.findall(r"Peak:\s+(-?[\d.]+) dBFS", r.stderr)
    info["loudness"] = {"lufs": float(m[-1]) if m else None, "true_peak_db": float(pk[-1]) if pk else None}
    v, a = info.get("video", {}), info.get("audio", {})
    if v.get("duration") and a.get("duration"):
        info["av_drift_s"] = round(float(v["duration"]) - float(a["duration"]), 3)
    dur = info["seconds"]
    tiles = []
    for k in range(n):
        t = dur * (k + 0.5) / n
        raw = run([ffmpeg(), "-v", "error", "-ss", f"{t:.3f}", "-i", path, "-frames:v", "1", "-vf", "scale=640:-2",
                   "-f", "image2pipe", "-c:v", "png", "-"]).stdout
        import io
        tiles.append((t, Image.open(io.BytesIO(raw)).convert("RGB")))
    cols = 4
    tw, th = tiles[0][1].size
    sh = Image.new("RGB", (cols * (tw + 6), math.ceil(n / cols) * (th + 24)), (22, 22, 22))
    d = ImageDraw.Draw(sh)
    for k, (t, im) in enumerate(tiles):
        x, y = (k % cols) * (tw + 6), (k // cols) * (th + 24)
        d.text((x + 3, y + 4), f"{t:.2f}s", fill=(235, 235, 235))
        sh.paste(im, (x, y + 20))
    # the sheet goes beside a film under qa/video, else into qa/video (never into frontend/public/landing)
    sheet = sheet or (path.with_name(path.stem + ".sheet.png") if OUT in path.resolve().parents else OUT / f"{path.stem}.sheet.png")
    sh.save(sheet)
    info["sheet"] = str(sheet)
    return info


# ================================================================== driver
def _vtt_time(t: float) -> str:
    return f"{int(t // 3600):02d}:{int(t % 3600 // 60):02d}:{t % 60:06.3f}"


def _shot_captions(sh) -> str:
    w = sh.spec.get("captions", "bottom")
    return "off" if w is False else str(w)


def vtt_text(cues: list, shots: list, fps: int, cfg: dict) -> str:
    """The captions track. A cue is cut short where a shot has captions off (the end card already says the line)
    and dropped if little is left. A cue that sits mostly over a phone shot gets `captions.vtt_phone` cue settings,
    which put it beside the phone on the blurred painting instead of over the screen; elsewhere it uses
    `captions.vtt_desktop` (bottom by default)."""
    out, k = ["WEBVTT", ""], 0
    for s, e, lines, *where in cues:
        for sh in shots:
            if _shot_captions(sh) == "off" and sh.b / fps < e and sh.e / fps > s:
                e = min(e, sh.b / fps)
        if e - s < 0.5:
            continue
        over = {}
        for sh in shots:
            ov = min(e, sh.e / fps) - max(s, sh.b / fps)
            if ov > 0:
                kind = sh.spec.get("vtt") or ("phone" if sh.spec.get("size") == "phone" and not sh.spec.get("beside") else "desktop")
                over[kind] = over.get(kind, 0.0) + ov
        kind = max(over, key=over.get) if over else "desktop"
        setting = str(cfg.get(f"vtt_{kind}", "") or "") if kind in ("phone", "desktop") else str(kind)
        pieces = [(s, e, " ".join(lines) if kind == "phone" else "\n".join(lines))]
        side = int(cfg.get("vtt_phone_chars", 26))
        if kind == "phone" and where and len(" ".join(lines)) > 2 * side:
            # beside a phone the cue box is narrow: split long cues into shorter ones, timed by the words
            b, c0, c1 = where
            sub = caption_chunks(b["text"][c0:c1], side)
            ts = [b["start"] + b["al"].time(c0 + a0) for a0, _, _ in sub] + [e]
            pieces = [(max(s, ts[i]) if i else s, ts[i + 1] if i + 1 < len(sub) else e, " ".join(ln)) for i, (_, _, ln) in enumerate(sub)]
        for ps, pe, text in pieces:
            if kind == "phone":                 # browsers do not all wrap inside a sized cue box: break the lines here
                import textwrap
                text = "\n".join(textwrap.wrap(text, int(cfg.get("vtt_phone_wrap", 20))))
            k += 1
            out += [str(k), f"{_vtt_time(ps)} --> {_vtt_time(pe)}" + (f" {setting}" if setting else ""), text, ""]
    return "\n".join(out)


def build(a) -> int:
    t0 = time.time()
    spec = load_tour(Path(a.spec) if a.spec else None)
    stem = Path(a.out) if a.out else OUT / ("agora_tour" + ("_draft" if a.draft else ""))
    if not stem.is_absolute():
        stem = ROOT / stem
    stem = stem.with_suffix("")
    stem.parent.mkdir(parents=True, exist_ok=True)
    cache = CACHE / "build"
    cache.mkdir(parents=True, exist_ok=True)
    if a.music:                                   # a bed for this build only (e.g. the with-music variant)
        spec.setdefault("music", {})["file"] = a.music
    cfg = spec.get("captions") or {}
    burn = cfg.get("burn", True) if a.captions is None else a.captions
    key = (Path(a.spec).stem if a.spec else "tour") + ("_draft" if a.draft else "") + ("_cap" if burn else "")  # one render per picture
    master, wav = cache / f"{key}.master.mkv", cache / f"{stem.name}.mix.wav"
    warnings: list[str] = []
    p = plan(spec, a.draft, warnings)
    W, H, fps, total = p["W"], p["H"], p["fps"], p["total"]
    n0, n1 = 0, total
    if a.range:
        lo, _, hi = a.range.partition(":")
        n0, n1 = max(0, int(round(float(lo or 0) * fps))), min(total, int(round(float(hi) * fps)) if hi else total)
        if n1 <= n0:
            raise BuildError(f"empty range {a.range}")

    # captions: cards for the picture, cues for the .vtt
    cards, cues = [], []
    for b in p["beats"]:
        if not b["text"]:
            continue
        chunks = caption_chunks(b["text"], int(cfg.get("max_chars", 46)))
        times = [b["start"] + b["al"].time(c0) for c0, _, _ in chunks] + [b["start"] + b["dur"]]
        for k, (c0, c1, lines) in enumerate(chunks):
            start, end = times[k], min(times[k + 1], b["start"] + b["al"].time(c1) + 0.25)
            end = max(end, min(start + 0.9, times[k + 1]))
            cues.append((start, end, lines, b, c0, c1))
            if burn:
                cards.append((start, end, *caption_image(lines, W, H, cfg)))
    stem.with_suffix(".vtt").write_text(vtt_text(cues, p["shots"], fps, cfg))

    plan_out = {"seconds": round(total / fps, 2), "size": [W, H], "fps": fps,
                "beats": [{"id": b["id"], "voice_at": round(b["start"], 2), "voice_s": round(b["dur"], 2)} for b in p["beats"]],
                "shots": [{"id": s.id, "from": round(s.b / fps, 2), "to": round(s.e / fps, 2), "transition": s.transition,
                           "missing": s.missing, "px_per_frame": round(s.speed * 1920 / W, 1)} for s in p["shots"]]}
    stem.with_suffix(".plan.json").write_text(json.dumps(plan_out, indent=1))
    print(f"plan: {total / fps:.1f}s, {len(p['shots'])} shots, {len(cues)} caption cards"
          + (f", {sum(s.missing for s in p['shots'])} placeholders" if any(s.missing for s in p["shots"]) else ""))
    if a.plan:
        for s in plan_out["shots"]:
            print(f"  {s['from']:7.2f} - {s['to']:7.2f}  {s['to'] - s['from']:5.2f}s  {s['px_per_frame']:5.1f} px/f  {s['id']}{'  (missing)' if s['missing'] else ''}")
        for w in warnings:
            print(f"  note: {w}")
        return 0

    if not a.encode_only:
        bus, astats = mix(spec, p, warnings)
        write_wav(wav, bus[int(round(n0 / fps * SR)):int(round(n1 / fps * SR))])
        print(f"mix: {astats['lufs']} LUFS, true peak {astats['true_peak_db']} dB")
        tmp = master.with_suffix(".tmp.mkv")
        enc = subprocess.Popen(
            [ffmpeg(), "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{W}x{H}", "-r", str(fps),
             "-i", "-", "-c:v", "libx264rgb", "-preset", "veryfast", "-crf", "12" if a.draft else "4", str(tmp)],
            stdin=subprocess.PIPE)
        try:
            render(p, n0, n1, cards, enc.stdin, label=corner_label(a.label, W, H) if a.label else None)
            enc.stdin.close()
        except BrokenPipeError:
            pass
        if enc.wait() != 0:
            raise BuildError("the master encode failed")
        tmp.replace(master)
        print(f"rendered {n1 - n0} frames in {time.time() - t0:.0f}s")
    elif not master.exists():
        raise BuildError(f"nothing rendered yet at {master}")
    else:                                         # the picture is reused; the sound is mixed again (a bed may have changed)
        bus, astats = mix(spec, p, warnings)
        write_wav(wav, bus)
        print(f"mix: {astats['lufs']} LUFS, true peak {astats['true_peak_db']} dB")

    if a.encode_only:           # the cached master may be a --range render
        n0, n1 = 0, int(round(float(probe(master)["seconds"]) * fps))
    dur = (n1 - n0) / fps
    files = encode(master, wav, stem, fps, dur, a.draft, a.target_mb, not a.no_webm, a.crf)
    poster = spec.get("film", {}).get("poster") or {}
    pt = float(poster.get("at", 2.0))
    if poster.get("beat"):
        pt += next((b["start"] for b in p["beats"] if b["id"] == poster["beat"]), 0.0)
    pt = min(max(pt - n0 / fps, 0.0), max(0.0, dur - 0.1))
    run([ffmpeg(), "-v", "error", "-y", "-ss", f"{pt:.3f}", "-i", master, "-frames:v", "1", "-q:v", "2",
         "-pix_fmt", "yuvj420p", stem.with_suffix(".jpg")])
    for kind, f in files.items():
        info = probe(f)
        print(f"{kind}: {f}  {info['size_mb']} MB, {info['seconds']}s, {info['kbps']} kbit/s")
    print(f"poster: {stem.with_suffix('.jpg')}   captions: {stem.with_suffix('.vtt')}")
    for w in warnings:
        print(f"  note: {w}")
    print(f"done in {time.time() - t0:.0f}s")
    return 0


def main() -> int:
    ap = argparse.ArgumentParser(description="Build the Agora tour film.")
    ap.add_argument("--spec", help="a tour yaml other than tour.yaml")
    ap.add_argument("--out", help="output path without extension (default qa/video/agora_tour)")
    ap.add_argument("--draft", action="store_true", help="960x540, fast, placeholders for missing captures")
    ap.add_argument("--range", help="seconds a:b of the film")
    ap.add_argument("--captions", dest="captions", action="store_true", default=None)
    ap.add_argument("--no-captions", dest="captions", action="store_false")
    ap.add_argument("--target-mb", type=float, help="two-pass encodes aimed at this file size")
    ap.add_argument("--crf", type=int, default=23,
                    help="H.264 quality when no target size is given (lower is better; VP9 uses crf + 12)")
    ap.add_argument("--no-webm", action="store_true")
    ap.add_argument("--encode-only", action="store_true", help="skip rendering; re-encode the cached master")
    ap.add_argument("--label", help='burn a corner tag into every frame, e.g. --label "Draft"')
    ap.add_argument("--music", help="a music bed for this build (overrides music.file in the yaml)")
    ap.add_argument("--plan", action="store_true", help="print the cut list and stop")
    ap.add_argument("--check", metavar="FILE", help="report on a finished film and write a contact sheet")
    ap.add_argument("--frames", type=int, default=12, help="frames on the --check sheet")
    a = ap.parse_args()
    try:
        if a.check:
            print(json.dumps(check(Path(a.check), a.frames), indent=1))
            return 0
        return build(a)
    except BuildError as exc:
        print(f"build: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
