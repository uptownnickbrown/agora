#!/usr/bin/env python3
"""Art pass 3: the pieces the stage-4 features shipped without.

  * the Market Wars banner for the shopfront, the Bell of the Wars (champion's
    piece) and its shared-crown twin for a dead heat;
  * the lighthouse: a building-site teaser, a lit sprite, the two event cards
    (the fund is announced / the lamp is lit; events/* is also the dawn
    condition art) and the town hub repainted with the lamp lit on the point,
    one for each of the eight hub states;
  * eight more townsfolk for the Shop Rush;
  * plain painted icons for the instructor console's rule chips.

Same pipeline and conventions as generate_assets5.py (whose cutting helpers it
imports): sheets of related subjects on a flat chroma backdrop, keyed and cut
into trimmed sprites; scenes cover-cropped; nothing older is ever rewritten.

    backend/.venv/bin/python scripts/generate_assets6.py list
    backend/.venv/bin/python scripts/generate_assets6.py gen  [filter ...] [--force]
    backend/.venv/bin/python scripts/generate_assets6.py cut  [filter ...]
    backend/.venv/bin/python scripts/generate_assets6.py all  [filter ...]
    backend/.venv/bin/python scripts/generate_assets6.py kit      # print banner_wars' kit.json entry

Raws are scripts/raw/a6_<job>.png; `--force` rerolls and moves the old raw to
scripts/raw/_a6_rejected/. Every model call is appended to
scripts/raw/a6_ledger.txt so a wave can be held to a budget. A quota or spend
error stops the run at once (no retry loop).

THE HUB REPAINTS keep the shipped layout exactly. The model is asked to add
the lighthouse to the shipped painting, but its edit is NOT shipped as is:
the edit is aligned to the shipped hub, and only the pixels that changed near
the lighthouse corner (a feathered mask) are composited onto the shipped hub.
Everything outside that corner is the shipped painting, so every tap target
and ambient anchor in TownMap.tsx stays true.

THE BANNER is staged at shopkit/pending/banner_wars.webp, not shopkit/: the
backend test that matches shopkit/*.webp against shopkit.PIECES layers fails
on any painting no piece claims, and `banner_wars` has layer=None today. Move
it up one folder in the same change that sets its layer (see ASSETS.md).
"""

from __future__ import annotations

import concurrent.futures as cf
import json
import shutil
import sys
import threading
import time
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter
from scipy import ndimage

sys.path.insert(0, str(Path(__file__).parent))
import assetlib  # noqa: E402
import generate_assets5 as g5  # noqa: E402
from assetlib import CHROMA, OUT_DIR, RAW_DIR, STYLE  # noqa: E402

REF_DIR = RAW_DIR / "a6_refs"
REJECT_DIR = RAW_DIR / "_a6_rejected"
LEDGER = RAW_DIR / "a6_ledger.txt"
CREAM = (246, 239, 221)


def raw_path(job: str) -> Path:
    return RAW_DIR / f"a6_{job}.png"


# generate_assets5's cutter reads raws through its module-level raw_path.
g5.raw_path = raw_path


# ---------------------------------------------------------------------------
# References (built from SHIPPED assets, so the chain survives a wiped raw/)
# ---------------------------------------------------------------------------

def ref_decor() -> Path:
    return g5._lineup(["rank/magnate", "rank/merchant", "rank/house_lantern",
                       "shopkit/sign_gilt", "shopkit/lantern", "ui/bell"],
                      REF_DIR / "decor.png", cols=3)


def ref_folk() -> Path:
    return g5._lineup(["folk/tourist", "folk/docker", "folk/thrifty", "folk/apprentice",
                       "folk/blacksmith", "folk/innkeeper", "folk/goose_girl", "folk/carpenter"],
                      REF_DIR / "folk.png")


def ref_icons() -> Path:
    return g5._lineup(["ui/icon_scale", "ui/icon_tax", "ui/icon_subsidy", "ui/icon_smog",
                       "ui/icon_trophy", "ui/icon_banner", "ui/icon_lifering", "ui/icon_star"],
                      REF_DIR / "icons.png", cell=300)


def ref_events() -> Path:
    """Four shipped event cards in a 2x2 grid: the house style of the Crier."""
    dst = REF_DIR / "events.png"
    cards = ["events/market_wars", "events/fishery_collapse", "events/decree", "events/merchant"]
    sheet = Image.new("RGB", (1240, 720), CREAM)
    for i, slot in enumerate(cards):
        im = Image.open(g5._asset(slot)).convert("RGB")
        sheet.paste(im, (20 + (i % 2) * 610, 20 + (i // 2) * 350))
    dst.parent.mkdir(parents=True, exist_ok=True)
    sheet.save(dst)
    return dst


def ref_lighthouse() -> Path:
    """The approved lit lighthouse sprite: the one design every view repeats."""
    return g5._flatten(g5._asset("ui/lighthouse_lit"), REF_DIR / "lighthouse.png", bg=CREAM)


def ref_hub(variant: str):
    def build() -> Path:
        dst = REF_DIR / f"hub_{variant}.png"
        dst.parent.mkdir(parents=True, exist_ok=True)
        Image.open(OUT_DIR / "town" / f"{variant}.webp").convert("RGB").save(dst)
        return dst
    return build


# ---------------------------------------------------------------------------
# Prompts
# ---------------------------------------------------------------------------

OBJECTS = g5.OBJECTS
FIGURES = g5.FIGURES

LIGHTHOUSE = (
    "a short, sturdy, round storybook lighthouse tower of whitewashed stone, "
    "slightly tapering, with two broad terracotta-red bands, a small arched "
    "wooden door at its foot, a dark forest-green iron gallery rail near the "
    "top, a glass lantern room and a dark forest-green domed cap topped by a "
    "little brass ball, standing on a low cluster of grey rocks"
)

WARS = OBJECTS.format(n="THREE", cols=3, rows=1, ref=g5.REF_DECOR + (
    " It also shows the game's rank medallions and house crests.")) + (
    "Left to right: "
    "(1) a champion's victory banner for a shopfront, seen straight-on: a "
    "long vertical forest-green cloth banner with a gold fringe and a "
    "swallow-tailed lower edge, hanging from a short horizontal wooden pole "
    "with brass finials; the pole is held by a small scrolled wrought-iron "
    "wall bracket at its RIGHT end. The banner shows one simple gold emblem: "
    "a brass bell inside a laurel wreath. "
    "(2) the Bell of the Wars, a trophy: a polished brass bell hanging from a "
    "carved walnut frame on a small stepped walnut plinth, a gold crown on "
    "top of the frame, a laurel garland round the plinth, and six short silk "
    "ribbons tied beneath the bell in mustard gold, slate blue, cream, "
    "terracotta orange, forest green and rose red. "
    "(3) the SAME trophy drawn identically (same bell, frame, plinth, "
    "garland and six ribbons), except that instead of one crown, TWO smaller "
    "gold crowns sit side by side on top of the frame, joined by one laurel "
    "wreath: a shared victory. "
    "No words, letters or numerals on anything. "
)

LIGHTHOUSE_KIT = OBJECTS.format(n="TWO", cols=2, rows=1, ref=g5.REF_DECOR) + (
    "Both show the same lighthouse: " + LIGHTHOUSE + ". "
    "LEFT: the lighthouse still being built: only the lower two thirds of the "
    "stone tower stands, wrapped in rough wooden scaffolding with two ladders "
    "and a rope-and-pulley hoist lifting a stone block, a small pile of cut "
    "stones at its foot, and the empty, unlit glass lantern room waiting on "
    "the rocks beside it. No people. "
    "RIGHT: the same lighthouse finished and lit: the whole tower complete, "
    "its lamp burning bright warm gold behind the glass with a soft golden "
    "glow around the lantern room (no beams reaching the edges). "
)

EVENT = (
    "The FIRST attached image shows four finished event illustrations from "
    "this game's town newspaper: match their storybook ink line, warm "
    "watercolor washes, palette, cheerful round-faced townsfolk and level of "
    "detail exactly. The SECOND attached image is the town's lighthouse: draw "
    "it with exactly that shape and colouring. Paint a NEW event "
    "illustration, a wide scene painted edge to edge with absolutely no "
    "frame, no border, no curtains and no vignette. No text, letters, "
    "numbers or pseudo-writing anywhere. The scene: "
)
EVENT_FUND = EVENT + (
    "the town announces a lighthouse fund, on a sunny morning on the harbour "
    "quay. At the left a dignified older woman with silver hair in a bun, a "
    "dark green robe and a gold chain of office gestures proudly at a big "
    "wooden easel holding a large painted picture of the lighthouse (a "
    "picture only, no writing). In front of the easel stands an open "
    "iron-bound wooden donation chest with a few gold coins in it. A small "
    "crowd of townsfolk look on: a burly dock worker in a flat cap, a stout "
    "fishwife with a basket, a freckled child, an old man fishing in his "
    "purse. Behind them across the water, a bare rocky point with a few "
    "wooden stakes and a pile of stones where the lighthouse will stand, "
    "boats and gulls."
)
EVENT_LIT = EVENT + (
    "the lighthouse is lit for the first time, at dusk over the harbour. "
    "Across calm water, on a rocky point at the right, stands the "
    "lighthouse, its lamp blazing warm gold and throwing a broad soft beam "
    "of golden light out over the water. The sky is deep teal and peach "
    "with the first stars. On the wooden quay in the foreground at the left, "
    "a happy crowd of townsfolk cheer and wave caps and lanterns: a child on "
    "a dock worker's shoulders, a baker woman, an old couple arm in arm. A "
    "couple of small boats with lanterns sit on the water."
)

FOLK_E = FIGURES.format(n="EIGHT", who="townsfolk", cols=4, rows=2, ref=g5.REF_FOLK) + (
    "Top row, left to right: "
    "(1) a plump, warm-faced middle-aged Black woman beekeeper with a "
    "wide-brimmed straw hat whose white veil is pushed back, a cream smock, "
    "holding a small clay honey pot, one fat bumblebee on her shoulder; "
    "(2) a very tall, thin, stooped old lamplighter with pale skin, long "
    "white sideburns and a dark green coat, holding a long brass-tipped "
    "lamplighter's pole upright in one hand, sleepy kind eyes; "
    "(3) a tired but cheerful young South Asian mother with her dark hair in "
    "a loose bun and a mustard shawl, a sleeping baby wrapped in a sling on "
    "her chest, counting coins in her open palm; "
    "(4) a small round young East Asian woman painter in a paint-spattered "
    "cream smock and a terracotta beret, holding a wooden palette and a "
    "brush, a smudge of blue paint on her cheek, dreamy smile. "
    "Bottom row, left to right: "
    "(5) a gangly teenage stable boy of about fourteen with tan skin, a "
    "gap-toothed grin, straw stuck in his messy hair and a patched cap, "
    "holding a horseshoe; "
    "(6) a wiry middle-aged rat-catcher with a crooked hat, a long nose, a "
    "patched brown coat and a sly grin, a scruffy little terrier dog poking "
    "its head out of his coat; "
    "(7) a small, neat, elderly East Asian clockmaker with a grey "
    "moustache, a brass jeweller's loupe on a band over one eye, a fine "
    "waistcoat, holding up an open pocket watch on a chain; "
    "(8) a vain young dandy with brown skin and glossy curled hair, an "
    "enormous frilled cravat, a mustard brocade coat and a tiny hand "
    "mirror, admiring himself. "
    "A mix of skin tones, ages and builds. "
)

ICONS = OBJECTS.format(
    n="EIGHT", cols=4, rows=2,
    ref="The attached image shows finished icons from this same game's icon set.") + (
    "These are small, plain, professional icons for a teacher's dashboard: "
    "one bold simple subject each, centred, with the same ink outline, "
    "watercolor fills and scale as the reference icons, readable when shown "
    "very small. Top row, left to right: "
    "(1) a bound sheaf of golden wheat with a small grey storm cloud and a "
    "short zigzag of lightning just above it; "
    "(2) a short stack of gold coins pressed down from above by a thick "
    "dark iron bar lying flat across the top of the stack; "
    "(3) a short stack of gold coins standing on a thick grey stone slab "
    "that juts out beneath it like a ledge; "
    "(4) a red-brick factory chimney puffing dark grey smoke, with one gold "
    "coin leaning against its base. "
    "Bottom row, left to right: "
    "(5) a silver-blue fish in side view with a bold terracotta-red "
    "diagonal bar across it, like a 'no fishing' sign without any words; "
    "(6) a small wicker fish basket holding exactly three silver fish; "
    "(7) a small round white lighthouse with terracotta bands and a glowing "
    "gold lamp; "
    "(8) a polished brass hand bell crossed with a sprig of laurel. "
    "No words, letters or numerals. "
)

HUB = (
    "The attached image is a finished painted town map, and a second "
    "attached image shows the town's lighthouse. Return the SAME town map, "
    "identical in every respect (same framing, same size, same camera, "
    "every building, path, boat, tree, person and colour exactly where and "
    "as it is), with ONE addition: in the bottom-right corner of the map, "
    "on the empty pale paving at the end of the stone harbour wall (below "
    "and to the right of the half-timbered tavern, to the right of the "
    "mooring post with the gull, near the bottom edge), stand the "
    "lighthouse from the second image, drawn in the map's own small "
    "bird's-eye ink-and-watercolor style and lighting, roughly one eighth "
    "of the map's height tall, its base on a few rocks at the water's edge. "
    "{light} Do not move, redraw, restyle, crop or recolour anything else. "
    "No text anywhere."
)
HUB_LIGHT = {
    # No beams: a beam drawn across the map crossed the tavern and could not
    # be kept to the lighthouse's corner. A halo reads as lit at any size.
    "day": "Its lamp is lit: a warm gold glow in the lantern room even in daylight.",
    "dusk": "Its lamp is lit, glowing bright warm gold inside the lantern room with a small soft round golden halo close around the lantern room only. No beam of light.",
    "night": "Its lamp is lit, blazing warm gold inside the lantern room with a small soft round golden halo close around the lantern room only. No beam of light.",
    "festival": "Its lamp is lit, blazing warm gold inside the lantern room with a small soft round golden halo close around the lantern room only. No beam of light.",
    "rain": "Its lamp is lit, a warm gold glow shining through the rain.",
    "smog": "Its lamp is lit, a warm gold glow shining through the haze.",
    "drought": "Its lamp is lit: a warm gold glow in the lantern room even in the bright light.",
    "tournament": "Its lamp is lit: a warm gold glow in the lantern room even in daylight.",
}
HUB_VARIANTS = ("day", "dusk", "night", "tournament", "rain", "festival", "smog", "drought")

# ---------------------------------------------------------------------------
# Job registry
# ---------------------------------------------------------------------------

JOBS: dict[str, dict] = {}


def _job(name, prompt, *, aspect="1:1", size="2K", refs=(), **post):
    JOBS[name] = dict(prompt=STYLE + " " + prompt, aspect=aspect, size=size,
                      refs=list(refs), **post)


# The building site came back as loose pieces (scaffold, stones, the lantern
# room waiting on its rocks), so it is cut by bands, not by component.
_job("lighthouse_kit", LIGHTHOUSE_KIT + CHROMA, aspect="16:9", refs=[ref_decor], kind="bands",
     max_side=384, names=["ui/lighthouse_building", "ui/lighthouse_lit"], splits=[0.6])
_job("wars", WARS + CHROMA, aspect="16:9", refs=[ref_decor], kind="sheet", max_side=512,
     rows=[["shopkit/pending/banner_wars", "rank/wars_champion", "rank/wars_shared"]])
_job("folk_e", FOLK_E + CHROMA, aspect="16:9", refs=[ref_folk], kind="sheet", max_side=512,
     rows=[["folk/beekeeper", "folk/lamplighter", "folk/mother", "folk/painter"],
           ["folk/stable_lad", "folk/ratcatcher", "folk/clockmaker", "folk/dandy"]])
_job("icons", ICONS + CHROMA, aspect="16:9", refs=[ref_icons], kind="icons",
     rows=[["ui/icon_shock", "ui/icon_ceiling", "ui/icon_floor", "ui/icon_levy"],
           ["ui/icon_fish_closed", "ui/icon_quota", "ui/icon_lighthouse", "ui/icon_wars"]])
_job("event_lighthouse_fund", EVENT_FUND, aspect="16:9", refs=[ref_events, ref_lighthouse],
     kind="event", slot="events/lighthouse_fund")
_job("event_lighthouse_lit", EVENT_LIT, aspect="16:9", refs=[ref_events, ref_lighthouse],
     kind="event", slot="events/lighthouse_lit")
for _v in HUB_VARIANTS:
    _job(f"hub_{_v}", HUB.format(light=HUB_LIGHT[_v]), aspect="4:5",
         refs=[ref_hub(_v), ref_lighthouse], kind="hub", variant=_v)

# Cutting overrides found by looking at the raws.
CUT: dict[str, dict] = {}

# ---------------------------------------------------------------------------
# Generation (one attempt per job; a quota error stops everything)
# ---------------------------------------------------------------------------

_STOP = threading.Event()
_LOCK = threading.Lock()
QUOTA_MARKERS = ("RESOURCE_EXHAUSTED", "429", "quota", "Quota", "spend", "billing", "limit")


def _ledger(job: str, outcome: str) -> None:
    with _LOCK:
        LEDGER.parent.mkdir(parents=True, exist_ok=True)
        with LEDGER.open("a") as f:
            f.write(f"{time.strftime('%Y-%m-%d %H:%M:%S')}\t{job}\t{outcome}\n")


def calls_made() -> int:
    return len(LEDGER.read_text().splitlines()) if LEDGER.exists() else 0


def gen(names: list[str], force: bool, workers: int = 3, budget: int = 45) -> None:
    todo = [n for n in names if force or not raw_path(n).exists()]
    for n in names:
        if n not in todo:
            print(f"  have  {n}")
    if not todo:
        return
    if calls_made() + len(todo) > budget:
        raise SystemExit(f"budget: {calls_made()} calls made, {len(todo)} more would pass {budget}")
    assetlib._CLIENT = assetlib._client()
    refs = {n: [str(r() if callable(r) else r) for r in JOBS[n]["refs"]] for n in todo}

    def one(n: str) -> Path:
        if _STOP.is_set():
            raise RuntimeError("stopped after a quota error")
        j = JOBS[n]
        rp = raw_path(n)
        if rp.exists():
            REJECT_DIR.mkdir(parents=True, exist_ok=True)
            k = len(list(REJECT_DIR.glob(f"a6_{n}__*.png")))
            shutil.move(str(rp), REJECT_DIR / f"a6_{n}__{k}.png")
        try:
            out = assetlib.generate(j["prompt"], f"a6_{n}", aspect=j["aspect"],
                                    size=j["size"], references=refs[n], retries=1)
            _ledger(n, "ok")
            return out
        except Exception as e:  # noqa: BLE001
            msg = str(e)
            _ledger(n, "error: " + msg[:160].replace("\n", " "))
            if any(m in msg for m in QUOTA_MARKERS):
                _STOP.set()
            raise

    with cf.ThreadPoolExecutor(workers) as ex:
        futs = {ex.submit(one, n): n for n in todo}
        for f in cf.as_completed(futs):
            try:
                print("  ok   ", futs[f], f.result().name, flush=True)
            except Exception as e:  # noqa: BLE001
                print("  FAIL ", futs[f], str(e)[:300], flush=True)
    if _STOP.is_set():
        raise SystemExit("quota or spend error: stopped generating")


# ---------------------------------------------------------------------------
# Cutting
# ---------------------------------------------------------------------------

MAX_SIDE = {"rank/wars_champion": 512, "rank/wars_shared": 512}


def cut_sheet(job: str) -> None:
    j = JOBS[job]
    for slot, im in g5._split(job, j["rows"], **CUT.get(job, {})).items():
        g5._save(g5._fit(im, MAX_SIDE.get(slot, j["max_side"])), slot)


def _split_x(job: str, names: list[str], splits: list[float], min_area=4000) -> dict[str, Image.Image]:
    """Cut a keyed one-row sheet by vertical bands instead of by component, for
    a sprite painted as several loose pieces (the building site: scaffold,
    stones and the waiting lantern room). Every component whose centre falls in
    a band belongs to that band's sprite."""
    arr = np.array(g5._keyed(Image.open(raw_path(job))))
    w = arr.shape[1]
    solid = arr[..., 3] > 24
    labels, n = ndimage.label(ndimage.binary_dilation(solid, iterations=6))
    edges = [0] + [int(s * w) for s in splits] + [w]
    keep = [np.zeros(solid.shape, bool) for _ in names]
    for i, sl in enumerate(ndimage.find_objects(labels), start=1):
        m = labels == i
        if int(m.sum()) < min_area:
            continue
        cx = (sl[1].start + sl[1].stop) / 2
        band = next(k for k in range(len(names)) if edges[k] <= cx < edges[k + 1])
        keep[band] |= m
    out = {}
    for name, m in zip(names, keep):
        sub = arr.copy()
        sub[..., 3] = np.where(m, sub[..., 3], 0)
        im = Image.fromarray(sub, "RGBA")
        out[name] = im.crop(im.getchannel("A").point(lambda v: 255 if v > 10 else 0).getbbox())
    return out


def _deglow(im: Image.Image) -> Image.Image:
    """A painted glow keyed off magenta leaves a pink halo. Re-read every
    magenta-tinted, partly transparent pixel as lamp light over the backdrop:
    keep how strong it is, give it the lamp's colour."""
    a = np.array(im).astype(np.float32)
    r, g, b, al = a[..., 0], a[..., 1], a[..., 2], a[..., 3]
    # glow over magenta = k * lamp + (1 - k) * magenta; magenta has no green,
    # so the green channel says how much lamp there is.
    lamp = np.array([255.0, 214.0, 120.0])
    pink = (b > g - 10) & (r > 150) & (r - g > 35) & (al > 0)
    k = np.clip(g / lamp[1], 0.0, 1.0)
    al[pink] = al[pink] * k[pink] ** 1.3
    for c in range(3):
        a[..., c][pink] = lamp[c]
    return Image.fromarray(np.clip(a, 0, 255).astype(np.uint8), "RGBA")


def cut_bands(job: str) -> None:
    j = JOBS[job]
    for slot, im in _split_x(job, j["names"], j["splits"]).items():
        if slot in DEGLOW:
            im = _deglow(im)
        g5._save(g5._fit(im, MAX_SIDE.get(slot, j["max_side"])), slot)


DEGLOW = {"ui/lighthouse_lit"}


def cut_icons(job: str) -> None:
    """ui/icon_* are 256x256 square canvases with the subject fitted inside a
    4% margin (assetlib.finalize's contract for the icon family)."""
    j = JOBS[job]
    for slot, im in g5._split(job, j["rows"], **CUT.get(job, {})).items():
        g5._save(assetlib.trim_and_fit(im, 256, 256, margin=0.04), slot)


def cut_event(job: str) -> None:
    """events/* are 600x340 opaque PNG cards (generate_assets.py's contract)."""
    j = JOBS[job]
    im = assetlib.cover_crop(Image.open(raw_path(job)).convert("RGB"), 600, 340)
    out = OUT_DIR / f"{j['slot']}.png"
    out.parent.mkdir(parents=True, exist_ok=True)
    im.save(out, optimize=True)
    print(f"  -> {j['slot']}.png 600x340 {out.stat().st_size // 1024}KB")


# The lighthouse corner of the hub, as fractions (x0, y0, x1, y1): the only
# place a hub repaint may differ from the shipped painting.
HUB_BOX = (0.60, 0.66, 1.0, 1.0)
HUB_SIZES = {"": (1400, 1738), "_sm": (720, 894)}


def _shift(a: np.ndarray, b: np.ndarray) -> tuple[int, int]:
    """Integer (dy, dx) that best moves b onto a (phase correlation)."""
    fa, fb = np.fft.fft2(a - a.mean()), np.fft.fft2(b - b.mean())
    r = fa * np.conj(fb)
    r /= np.abs(r) + 1e-9
    c = np.fft.ifft2(r).real
    dy, dx = np.unravel_index(np.argmax(c), c.shape)
    h, w = c.shape
    return (dy - h if dy > h // 2 else dy, dx - w if dx > w // 2 else dx)


def hub_mask(base: np.ndarray, edit: np.ndarray) -> np.ndarray:
    """Soft 0..1 mask of the lighthouse the edit added inside HUB_BOX, and of
    its light close around it, and nothing else. The model re-renders the
    whole map a little differently, so a plain difference would also pick up
    the tavern and the quay; instead the lighthouse is found as the largest
    strongly-changed shape in the corner and taken by its convex hull."""
    from PIL import ImageDraw
    from scipy.spatial import ConvexHull
    h, w = base.shape[:2]
    x0, y0, x1, y1 = (int(HUB_BOX[0] * w), int(HUB_BOX[1] * h), int(HUB_BOX[2] * w), int(HUB_BOX[3] * h))
    diff = np.abs(base.astype(np.float32) - edit.astype(np.float32)).mean(axis=2)
    diff = ndimage.gaussian_filter(diff, 2)
    strong = np.zeros((h, w), bool)
    strong[y0:y1, x0:x1] = diff[y0:y1, x0:x1] > 55
    strong = ndimage.binary_opening(strong, iterations=1)
    labels, n = ndimage.label(ndimage.binary_dilation(strong, iterations=4))
    if not n:
        raise SystemExit("no lighthouse found in the edit")
    sizes = ndimage.sum(strong, labels, range(1, n + 1))
    body = labels == (int(np.argmax(sizes)) + 1)
    # the white base and rocks on pale paving change less: grow the body with
    # milder changes in its own column that touch it
    ys, xs = np.nonzero(body)
    col = np.zeros((h, w), bool)
    col[ys.min():y1, max(x0, xs.min() - 30):min(x1, xs.max() + 30)] = True
    cand = col & (diff > 28)
    clab, _ = ndimage.label(ndimage.binary_dilation(cand, iterations=4))
    touch = np.unique(clab[ndimage.binary_dilation(body, iterations=6) & (clab > 0)])
    body = body | (cand & np.isin(clab, touch))
    pts = np.argwhere(body)[:, ::-1]
    hull = pts[ConvexHull(pts).vertices]
    poly = Image.new("L", (w, h), 0)
    ImageDraw.Draw(poly).polygon([tuple(map(int, p)) for p in hull], fill=255)
    core = ndimage.binary_dilation(np.array(poly) > 0, iterations=10)
    # the lamp's light: clearly changed pixels close around the tower
    near = ndimage.binary_dilation(core, iterations=45)
    glow = near & (diff > 30)
    glow = ndimage.binary_opening(glow, iterations=2)
    m = ndimage.binary_closing(core | glow, iterations=6)
    m[:y0] = False
    m[:, :x0] = False
    soft = ndimage.gaussian_filter(m.astype(np.float32), 5)
    yy, xx = np.mgrid[0:h, 0:w]
    ramp = np.clip((yy - y0) / 40.0, 0, 1) * np.clip((xx - x0) / 40.0, 0, 1)
    return np.clip(soft * ramp, 0, 1)


def cut_hub(job: str) -> None:
    j = JOBS[job]
    v = j["variant"]
    base_im = Image.open(OUT_DIR / "town" / f"{v}.webp").convert("RGB")
    base = np.array(base_im)
    edit_im = Image.open(raw_path(job)).convert("RGB").resize(base_im.size, Image.LANCZOS)
    edit = np.array(edit_im)
    # Align on the tavern and quay just above the corner (unchanged by the edit).
    h, w = base.shape[:2]
    win = (slice(int(0.55 * h), int(0.78 * h)), slice(int(0.45 * w), int(0.98 * w)))
    dy, dx = _shift(base[win].mean(axis=2), edit[win].mean(axis=2))
    if abs(dy) > 40 or abs(dx) > 40:
        raise SystemExit(f"{job}: edit is off by ({dy},{dx}) px; reroll it")
    edit = np.roll(edit, (dy, dx), axis=(0, 1))
    mask = hub_mask(base, edit)[..., None]
    out = (base * (1 - mask) + edit * mask).round().astype(np.uint8)
    full = Image.fromarray(out, "RGB")
    np.save(RAW_DIR / f"a6_{job}_mask.npy", mask[..., 0])
    for suffix, size in HUB_SIZES.items():
        im = full if size == full.size else full.resize(size, Image.LANCZOS)
        dst = OUT_DIR / "town" / f"{v}_lit{suffix}.webp"
        budget = (OUT_DIR / "town" / f"{v}{suffix}.webp").stat().st_size * 1.05
        for q in (90, 86, 82, 78, 74, 70, 66):
            im.save(dst, "WEBP", quality=q, method=6)
            if dst.stat().st_size <= budget:
                break
        print(f"  -> town/{v}_lit{suffix}.webp {size[0]}x{size[1]} q{q} "
              f"{dst.stat().st_size // 1024}KB (shift {dy},{dx}; mask {float(mask.mean()):.4f})")


def cut(names: list[str]) -> None:
    for n in names:
        if not raw_path(n).exists():
            print(f"  no raw for {n} (run gen)")
            continue
        print(f"cut {n}")
        {"sheet": cut_sheet, "bands": cut_bands, "icons": cut_icons, "event": cut_event,
         "hub": cut_hub}[JOBS[n]["kind"]](n)
        if n == "wars":
            derive_banner_icon()


def derive_banner_icon() -> None:
    """The piece's own icon, cut from the shopfront banner itself, so the
    shop's piece list shows the same banner that hangs over the door (the old
    ui/icon_banner is a different, wheat-sheaf pennant)."""
    im = Image.open(OUT_DIR / "shopkit" / "pending" / "banner_wars.webp").convert("RGBA")
    g5._save(assetlib.trim_and_fit(im, 256, 256, margin=0.04), "ui/icon_banner_wars")


# ---------------------------------------------------------------------------
# The banner's shopfront placement (same contract as kit.json)
# ---------------------------------------------------------------------------

# Hangs off the upper-left corner of the building like the sign does on the
# right: x = centre, y = top of the sprite (its pole), w = width, fractions of
# the front's own width/height. One drawing for all three fronts.
BANNER_PLACE = {"x": -0.04, "y": 0.285, "w": 0.23, "anchor": "top"}
BANNER_NUDGE: dict[str, dict] = {}


def kit_entry() -> dict:
    path = OUT_DIR / "shopkit" / "pending" / "banner_wars.webp"
    with Image.open(path) as im:
        w, h = im.size
    return {"banner_wars": {
        "slot": "shopkit/banner_wars", "file": "/assets/shopkit/banner_wars.webp", "px": [w, h],
        "spot": "banner", "z": 8,
        "on": {f: {**BANNER_PLACE, **BANNER_NUDGE.get(f, {})} for f in g5.FRONTS}}}


def main(argv: list[str]) -> None:
    if not argv or argv[0] not in ("list", "gen", "cut", "all", "kit"):
        raise SystemExit(__doc__)
    cmd, rest = argv[0], argv[1:]
    force = "--force" in rest
    workers = next((int(a.split("=")[1]) for a in rest if a.startswith("--workers=")), 3)
    filters = [a for a in rest if not a.startswith("--")]
    names = list(JOBS) if not filters else list(dict.fromkeys(
        n for f in filters for n in JOBS if f in n))
    if cmd == "list":
        print(f"model calls so far: {calls_made()}")
        for n in names:
            print(f"{'raw' if raw_path(n).exists() else '   '}  {n:24s} {JOBS[n]['kind']:6s} "
                  f"{JOBS[n]['aspect']} {JOBS[n]['size']}")
        return
    if cmd == "kit":
        print(json.dumps(kit_entry(), indent=1))
        return
    if cmd in ("gen", "all"):
        gen(names, force, workers=workers)
    if cmd in ("cut", "all"):
        cut(names)


if __name__ == "__main__":
    main(sys.argv[1:])
