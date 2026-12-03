"""The script and storyboard as a review page: tour.yaml -> qa/video/storyboard.html and storyboard.md.

  backend/.venv/bin/python scripts/video/storyboard.py
  backend/.venv/bin/python scripts/video/review_server.py        # then open http://localhost:8790/

Nothing is rendered to video and nothing is billed. Every thumbnail is the frame build.py
would draw for that shot (the same camera window, phone-in-frame and cross-fades), taken
from the captures on disk. Timing comes from the rendered voice lines when they match the
script, otherwise from the measured pace of the film's voice.

storyboard.html is interactive: the decisions, every line of the script and every shot can
be answered on the page. Served by review_server.py it loads the saved answers, autosaves
each change to qa/video/decisions.json and says when it last saved. Opened straight from
disk it keeps the answers in the browser and offers them as a download. storyboard.md is
the same content to read, with no controls.

A shot's words live in tour.yaml: `sees` (what the viewer sees), `why` (why it supports the
line), `todo` (what will be captured instead, which marks the card "to be captured") and
`board: [0.2, 0.8]` (which moments of the shot to show; by default where the move ends, or
one frame per repaint). The decisions and the alternate wordings offered for a beat are
there too, under `storyboard:` and each beat's `alternates:`.
"""
from __future__ import annotations

import argparse
import html
import json
import shutil
import sys
from pathlib import Path

import numpy as np
from PIL import Image

import build
from common import AUDITIONS, CACHE, HERE, OUT, PACE, ROOT, load_tour

ASSET_DIR = "storyboard_assets"
THUMB_W, THUMB_H = 960, 540
E = html.escape


def clock(t: float) -> str:
    return f"{int(t // 60)}:{t % 60:04.1f}"


def describe_camera(sh: build.Shot, first: build.Shot) -> str:
    """The move in plain words, from the shot's own numbers."""
    spec, cam = sh.spec, sh.cam
    kind = sh.layers[0][1].kind
    if "card" in spec:
        parts = ["Title card"]
    elif kind == "phone":
        parts = ["Phone in frame" + {"left": ", left of centre", "right": ", right of centre"}.get(spec.get("place"), "")]
    elif kind == "window":
        parts = ["Desktop in a floating window"]
    else:
        parts = ["Full frame"]
    (z0, x0, y0), (z1, x1, y1) = cam.a, cam.b
    dz, dx, dy = z1 / z0, x1 - x0, y1 - y0
    if cam.static:
        move = "held still" if z0 <= 1.02 else f"held at {z0:.1f}x"
    else:
        bits = []
        if dz > 1.03:
            bits.append(("slow push-in" if z1 < 1.06 else f"slow push-in to {z1:.1f}x") if z0 <= 1.02
                        else f"push-in from {z0:.1f}x to {z1:.1f}x")
        elif dz < 0.97:
            bits.append(f"pull-out to {z1:.1f}x")
        if abs(dx) > 0.04 or abs(dy) > 0.04:
            way = ("right" if dx > 0 else "left") if abs(dx) >= abs(dy) else ("down" if dy > 0 else "up")
            bits.append(f"pan {way}" + (f" at {z1:.1f}x" if not bits and z1 > 1.02 else ""))
        move = " with a ".join(bits) if bits else "slow drift"
    parts.append(move)
    if len(sh.layers) > 1:
        parts.append(f"{len(sh.layers) - 1} cross-fade{'s' if len(sh.layers) > 2 else ''} in place")
    parts.append("fade up from paper" if sh is first else
                 {"cut": "cut in", "crossfade": "cross-fade in", "dip": "dip through paper"}[sh.transition])
    return ", ".join(parts)


def thumbs(sh: build.Shot, p: dict, outdir: Path, stem: str) -> list[str]:
    """Render the storyboard frames for a shot and return their file names."""
    W, H, fps = p["W"], p["H"], p["fps"]
    span = sh.e - sh.b
    marks = sh.spec.get("board")
    if not marks:
        if len(sh.layers) > 1:      # one frame per picture: just before each cross-fade, then the last settled
            ts = [layer[2] - 0.15 for layer in sh.layers[1:]] + [sh.layers[-1][2] + sh.layers[-1][3] + 0.3]
            marks = [min(max(t * fps / span, 0.02), 0.98) for t in ts]
        else:
            marks = [0.9]           # where the move ends up, which is the framing that matters
    names = []
    for k, m in enumerate(marks):
        n = sh.b + int(round(float(m) * (span - 1)))
        frame = build.shot_frame(sh, n, W, H, fps)
        img = Image.fromarray(np.clip(frame + 0.5, 0, 255).astype(np.uint8))
        name = f"{stem}{'' if len(marks) == 1 else '-' + str(k + 1)}.jpg"
        img.save(outdir / name, quality=84, optimize=True, progressive=True)
        names.append(name)
    return names


CSS = """
@font-face { font-family: "Fraunces"; src: url("storyboard_assets/fonts/Fraunces.ttf") format("truetype"); font-weight: 100 900; font-display: swap; }
@font-face { font-family: "Inter"; src: url("storyboard_assets/fonts/Inter.ttf") format("truetype"); font-weight: 100 900; font-display: swap; }
:root { --parchment: #F6EFDD; --paper: #FBF6E7; --forest: #2D4A3A; --wood: #8A6A48; --terracotta: #C4633E; --gold: #D9A93F;
  --ink: #3B3023; --soft: #6B5A45; --rule: #E3D7BB; --field: #FFFDF6; }
* { box-sizing: border-box; }
html { -webkit-text-size-adjust: 100%; scroll-padding-top: 76px; }
body { margin: 0; background: var(--parchment); color: var(--ink); font: 16px/1.55 "Inter", system-ui, -apple-system, "Segoe UI", sans-serif;
  font-variation-settings: "opsz" 16; }
main { max-width: 1120px; margin: 0 auto; padding: 40px 24px 120px; }
h1, h2, h3, legend { font-family: "Fraunces", Georgia, serif; font-variation-settings: "SOFT" 0, "WONK" 0; margin: 0; line-height: 1.12; }
h1 { font-size: 54px; font-weight: 700; letter-spacing: -0.01em; }
.sub { margin: 10px 0 0; color: var(--soft); font-size: 17px; font-variant-numeric: tabular-nums; }
h2 { font-size: 30px; font-weight: 650; margin: 64px 0 18px; }
button, input, textarea { font: inherit; color: inherit; }
:focus-visible { outline: 3px solid var(--gold); outline-offset: 2px; border-radius: 6px; }

.bar { position: sticky; top: 0; z-index: 20; background: rgba(45, 74, 58, 0.97); color: #F6EFDD; box-shadow: 0 2px 10px rgba(40, 30, 15, 0.25); }
.bar .in { max-width: 1120px; margin: 0 auto; padding: 9px 24px; display: flex; align-items: center; gap: 14px; flex-wrap: wrap; font-size: 14.5px;
  font-variant-numeric: tabular-nums; }
.status { display: inline-flex; align-items: center; gap: 8px; font-weight: 600; white-space: nowrap; }
.status i { width: 10px; height: 10px; border-radius: 50%; background: #9db79a; flex: none; }
.status.warn i { background: #F0A35E; animation: pulse 1.2s infinite; } .status.warn { color: #FFD9B0; }
@keyframes pulse { 50% { opacity: 0.35; } }
.prog { opacity: 0.92; flex: 1 1 260px; min-width: 0; }
.bar button { border: 1px solid rgba(246, 239, 221, 0.45); background: transparent; color: inherit; border-radius: 999px; padding: 6px 14px; cursor: pointer; font-weight: 600; }
.bar button.done { background: var(--gold); color: #2b2114; border-color: var(--gold); }
.bar button.done.is-on { background: transparent; color: #F6EFDD; border-color: rgba(246, 239, 221, 0.45); }
.left { max-width: 1120px; margin: 0 auto; padding: 0 24px 12px; font-size: 14.5px; }
.left ul { margin: 0; padding: 10px 0 0 0; list-style: none; display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 4px 24px;
  border-top: 1px solid rgba(246, 239, 221, 0.25); max-height: 40vh; overflow: auto; }
.left a { color: #F6EFDD; text-underline-offset: 3px; }

.script { background: var(--paper); border: 1px solid var(--rule); border-radius: 18px; padding: 30px 36px; box-shadow: 0 2px 0 #E9DFC6; }
.script p { font: 400 21px/1.6 "Fraunces", Georgia, serif; font-variation-settings: "opsz" 24, "SOFT" 0, "WONK" 0; margin: 0 0 14px; max-width: 64ch; }
.script p:last-child { margin-bottom: 0; } .script p.cut { text-decoration: line-through; color: #a8987c; }
.decs { display: grid; grid-template-columns: repeat(auto-fit, minmax(460px, 1fr)); gap: 14px; }
fieldset { margin: 0; min-width: 0; background: var(--paper); border: 1px solid var(--rule); border-radius: 16px; padding: 18px 20px 16px; }
legend { font-size: 21px; font-weight: 650; padding: 0 6px; margin-left: -6px; }
.whyd { margin: 0 0 12px; color: var(--soft); font-size: 14.5px; }
.opt { display: grid; grid-template-columns: 1fr; gap: 6px; padding: 9px 0; border-top: 1px solid #EFE6CF; }
.opt label { display: flex; gap: 10px; align-items: flex-start; cursor: pointer; }
.opt input[type=radio] { margin: 3px 0 0; width: 18px; height: 18px; accent-color: var(--forest); flex: none; }
.opt b { font-weight: 600; } .opt small { display: block; color: var(--soft); font-size: 13.5px; font-weight: 400; }
.opt .live { color: var(--forest); font-weight: 600; font-variant-numeric: tabular-nums; }
.players { display: grid; grid-template-columns: repeat(auto-fit, minmax(210px, 1fr)); gap: 6px 12px; padding-left: 28px; }
.players span { display: block; font-size: 12.5px; color: var(--soft); }
audio { width: 100%; height: 34px; display: block; }
input[type=text], textarea { width: 100%; background: var(--field); border: 1px solid #D9CBA8; border-radius: 10px; padding: 9px 12px; }
textarea { resize: vertical; line-height: 1.5; }

table { width: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums; background: var(--paper); border: 1px solid var(--rule);
  border-radius: 14px; overflow: hidden; }
th, td { text-align: left; padding: 10px 14px; border-bottom: 1px solid var(--rule); font-size: 15px; vertical-align: top; }
th { font-weight: 600; color: var(--soft); font-size: 13px; letter-spacing: 0.04em; text-transform: uppercase; }
tr:last-child td { border-bottom: 0; } td.n, th.n { text-align: right; white-space: nowrap; }
tfoot td { font-weight: 600; border-top: 1px solid var(--rule); } tr.cut td { color: #a8987c; text-decoration: line-through; }
td a { color: inherit; text-underline-offset: 3px; }

.beat { margin-top: 72px; }
.beat header { display: grid; grid-template-columns: auto 1fr auto; gap: 18px; align-items: baseline; border-top: 2px solid var(--ink); padding-top: 16px; }
.beat .num { font: 700 44px/1 "Fraunces", Georgia, serif; color: var(--terracotta); font-variant-numeric: lining-nums; }
.beat h3 { font-size: 26px; font-weight: 650; }
.beat .secs { color: var(--soft); font-size: 15px; font-variant-numeric: tabular-nums; white-space: nowrap; }
.beat.is-cut .say, .beat.is-cut .shots { opacity: 0.45; }
.say { font: 400 21px/1.5 "Fraunces", Georgia, serif; font-variation-settings: "opsz" 24, "SOFT" 0, "WONK" 0; margin: 14px 0 10px; min-height: 96px; padding: 14px 16px; }
.chips { display: flex; flex-wrap: wrap; gap: 8px; margin: 0 0 8px; }
.chip { border: 1px solid #CDBE99; background: var(--paper); border-radius: 999px; padding: 6px 14px; cursor: pointer; font-size: 14.5px; font-weight: 550; }
.chip.is-on { background: var(--forest); border-color: var(--forest); color: #F6EFDD; }
.altnote { margin: 0 0 10px; color: var(--soft); font-size: 14px; }
.row { display: flex; flex-wrap: wrap; gap: 10px 14px; align-items: center; margin: 0 0 24px; }
.seg { display: inline-flex; border: 1px solid #CDBE99; border-radius: 999px; overflow: hidden; background: var(--paper); flex: none; }
.seg label { cursor: pointer; } .seg input { position: absolute; opacity: 0; width: 1px; height: 1px; }
.seg span { display: block; padding: 7px 16px; font-size: 14.5px; font-weight: 600; color: var(--soft); border-left: 1px solid #E3D7BB; }
.seg label:first-child span { border-left: 0; }
.seg input:checked + span { background: var(--forest); color: #F6EFDD; }
.seg input[value=cut]:checked + span { background: var(--terracotta); }
.seg input[value=swap]:checked + span, .seg input[value=change]:checked + span { background: var(--wood); }
.seg input:focus-visible + span { outline: 3px solid var(--gold); outline-offset: -3px; }
.row input[type=text] { flex: 1 1 260px; }

.shots { display: grid; grid-template-columns: repeat(auto-fill, minmax(440px, 1fr)); gap: 20px; }
.shot { background: var(--paper); border: 1px solid var(--rule); border-radius: 16px; overflow: hidden; box-shadow: 0 2px 0 #E9DFC6; display: flex; flex-direction: column; }
.shot.wide { grid-column: 1 / -1; } .shot.is-cut .frames, .shot.is-cut .sees, .shot.is-cut .move, .shot.is-cut .why { opacity: 0.4; }
.frames { display: grid; gap: 2px; background: var(--rule); }
.frames img { display: block; width: 100%; height: auto; aspect-ratio: 16 / 9; background: #ddd2b6; }
.body { padding: 14px 18px 16px; display: flex; flex-direction: column; flex: 1; }
.when { display: flex; justify-content: space-between; gap: 10px; color: var(--soft); font-size: 13px; font-variant-numeric: tabular-nums; margin-bottom: 6px; }
.todo { color: #fff; background: var(--terracotta); border-radius: 999px; padding: 1px 10px; font-weight: 600; font-size: 12px; letter-spacing: 0.02em; white-space: nowrap; }
.sees { margin: 0 0 8px; font-size: 17px; font-weight: 550; line-height: 1.4; }
.move { margin: 0 0 8px; color: var(--wood); font-size: 14px; }
.why { margin: 0; color: var(--soft); font-size: 14.5px; }
.need { margin: 8px 0 0; color: var(--terracotta); font-size: 14px; }
.shot .row { margin: 14px 0 0; padding-top: 12px; border-top: 1px solid #EFE6CF; margin-top: auto; }
.shot .why + .row, .shot .need + .row { margin-top: 14px; }
.end { display: flex; flex-wrap: wrap; gap: 12px; align-items: center; margin-top: 18px; }
.pill { border: 1px solid rgba(246, 239, 221, 0.4); border-radius: 999px; padding: 4px 12px; font-weight: 600; white-space: nowrap; }
.alts { margin: 0 0 10px; } .alts summary { cursor: pointer; color: var(--soft); font-size: 14.5px; width: fit-content; padding: 2px 0; }
.alts .chips { margin: 8px 0 6px; }
.rec { background: var(--paper); border: 1px solid var(--rule); border-radius: 18px; padding: 22px 26px; margin-top: 28px; box-shadow: 0 2px 0 #E9DFC6; }
.rec h2 { margin: 0 0 6px; font-size: 26px; } .rec h3 { font-size: 18px; margin: 18px 0 6px; }
.recgrid { display: grid; grid-template-columns: minmax(0, 1.25fr) minmax(0, 1fr); gap: 22px 32px; margin-top: 12px; }
.recgrid label { display: block; font-size: 14.5px; margin: 0 0 8px; } .recgrid .chk, .srcrow label { display: flex; gap: 8px; align-items: flex-start; color: var(--soft); }
select { font: inherit; width: 100%; background: var(--field); border: 1px solid #D9CBA8; border-radius: 10px; padding: 8px 10px; margin-top: 4px; }
.lvl { height: 12px; border-radius: 6px; background: #E9DFC6; overflow: hidden; margin: 10px 0 4px; }
.lvlbar { display: block; height: 100%; width: 0; background: #7A9460; transition: width 0.06s linear; } .lvlbar.hot { background: var(--gold); } .lvlbar.clip { background: var(--terracotta); }
.tips { font-size: 14.5px; color: var(--soft); } .tips b { color: var(--ink); } .tips ul { margin: 6px 0 0; padding-left: 18px; } .tips li { margin: 0 0 4px; }
.srcrow { display: flex; flex-wrap: wrap; gap: 6px 18px; margin: 14px 0 0; font-size: 14.5px; }
.take { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 14px; padding: 8px 0; border-top: 1px solid #EFE6CF; font-size: 14.5px; font-variant-numeric: tabular-nums; }
.take audio { width: 260px; max-width: 100%; } .take.gone { opacity: 0.45; } .take .good { color: var(--forest); } .take .bad { color: var(--terracotta); }
.take label { display: inline-flex; gap: 6px; align-items: center; cursor: pointer; }
.btake { margin: 0 0 22px; } .beat .row { margin-bottom: 10px; } .recbeat.is-on { background: var(--terracotta); border-color: var(--terracotta); color: #fff; }
button:disabled { opacity: 0.5; cursor: default; }
.prompter { position: fixed; inset: 0; z-index: 50; background: #FBF6E7; display: flex; flex-direction: column; }
.ptop { display: flex; flex-wrap: wrap; align-items: center; gap: 10px 16px; padding: 12px 24px; background: var(--forest); color: #F6EFDD; font-variant-numeric: tabular-nums; }
.ptop b { font: 700 30px/1 "Fraunces", Georgia, serif; } .ptop b.over { color: #FFC9A0; } .ptop .sp { flex: 1; }
.ptop button { border: 1px solid rgba(246, 239, 221, 0.5); background: transparent; color: inherit; border-radius: 999px; padding: 8px 16px; font-weight: 600; cursor: pointer; }
.ptop #pnext { background: var(--gold); color: #2b2114; border-color: var(--gold); } .ptop .lvl { width: 120px; margin: 0; background: rgba(246, 239, 221, 0.25); }
.ptext { flex: 1; overflow: auto; padding: 6vh 8vw 60vh; cursor: pointer; }
.ptext p { font: 400 clamp(26px, 3.2vw, 44px)/1.55 "Fraunces", Georgia, serif; font-variation-settings: "opsz" 36, "SOFT" 0, "WONK" 0; max-width: 28em; margin: 0 auto 1.1em;
  color: #9a8b70; padding: 0.3em 0.6em; border-radius: 14px; position: relative; }
.ptext p small { position: absolute; left: -2.2em; top: 0.75em; font: 600 15px Inter, sans-serif; color: #b9aa8a; }
.ptext p.now { color: var(--ink); background: #F3E7C4; } .ptext p.done { color: #c3b596; }
.pcount { position: absolute; inset: 0; display: grid; place-items: center; font: 700 220px/1 "Fraunces", Georgia, serif; color: var(--terracotta); background: rgba(251, 246, 231, 0.82); pointer-events: none; }
.btn { border: 0; background: var(--gold); color: #2b2114; border-radius: 12px; padding: 12px 22px; font-weight: 700; cursor: pointer; box-shadow: 0 3px 0 #B88A2C; }
.btn.quiet { background: var(--paper); border: 1px solid #CDBE99; box-shadow: none; font-weight: 600; }
.fine { color: var(--soft); font-size: 14px; }
[hidden] { display: none !important; }
@media (max-width: 980px) { .shots, .decs, .recgrid { grid-template-columns: 1fr; } }
@media (max-width: 720px) { th, td { padding: 8px 8px; font-size: 14px; } th { font-size: 11px; letter-spacing: 0.02em; }
  table .opt2 { display: none; } main { padding: 24px 16px 96px; } h1 { font-size: 38px; } .script { padding: 22px 20px; } .script p { font-size: 19px; }
  .say { font-size: 19px; } .beat header { grid-template-columns: auto 1fr; } .beat .secs { grid-column: 1 / -1; }
  .bar .in { padding: 8px 16px; gap: 8px 12px; } .prog { flex-basis: 100%; order: 3; } .left { padding: 0 16px 10px; } }
@media print { .bar, .row, .chips, .end, .rec, .btake { display: none; } body { background: #fff; } }
"""

JS = r"""
const D = /*DATA*/;
const FILE = location.protocol === 'file:', LS = 'agora-tour-review-v1';
const $ = (s, r) => (r || document).querySelector(s), $$ = (s, r) => [...(r || document).querySelectorAll(s)];
const beatByN = Object.fromEntries(D.beats.map(b => [b.n, b]));
let A = fresh(), timer = null, retry = null, seq = 0, compat = false;

function fresh() {
  const a = { version: 2, script: D.script, beat_count: D.beats.length, updated_at: null, submitted_at: null, global: { ...D.defaults }, beats: {}, shots: {},
    notes: '', touched: [], voice_source: 'tts', recordings: { full: [], beats: {}, preferred: { full: null, beats: {} } } };
  D.beats.forEach(b => { a.beats[b.n] = { status: null, text: b.text, note: '' }; });
  D.shots.forEach(s => { a.shots[s.id] = { status: 'keep', note: '' }; });
  return a;
}
function merge(s) {
  if (!s || !(s.version === 1 || s.version === 2)) return;
  if (s.script !== D.script) return migrate(s);
  for (const k in D.defaults) if (typeof (s.global || {})[k] === 'string') A.global[k] = s.global[k];
  for (const n in A.beats) { const b = (s.beats || {})[n]; if (b) A.beats[n] = { status: b.status || null, text: typeof b.text === 'string' ? b.text : A.beats[n].text, note: b.note || '' }; }
  for (const id in A.shots) { const x = (s.shots || {})[id]; if (x) A.shots[id] = { status: x.status || 'keep', note: x.note || '' }; }
  A.notes = s.notes || ''; A.touched = Array.isArray(s.touched) ? s.touched.filter(k => k in D.defaults) : [];
  A.updated_at = s.updated_at || null; A.submitted_at = s.submitted_at || null;
  if (s.voice_source === 'own' || s.voice_source === 'tts') A.voice_source = s.voice_source;
  const r = s.recordings; if (r && typeof r === 'object') A.recordings = { full: Array.isArray(r.full) ? r.full : [], beats: r.beats || {}, preferred: { full: (r.preferred || {}).full || null, beats: (r.preferred || {}).beats || {} } };
}
/* Answers saved against an earlier script: carried across by matching text, never by beat number. */
function migrate(s) {
  const L = D.legacy[s.script || 'v3']; const tk = Array.isArray(s.touched) ? s.touched : [], g = s.global || {};
  for (const k in D.defaults) { if (typeof g[k] !== 'string' || !tk.includes(k)) continue;         // only what he set by hand
    if (k === 'end_card' && L && g[k] === L.end_card) continue; A.global[k] = g[k]; A.touched.push(k); }
  A.notes = s.notes || ''; const lost = [];
  if (L) {
    L.beats.forEach(ob => { const sb = (s.beats || {})[ob.n]; if (!sb) return; const edited = norm(sb.text || '') !== norm(ob.text), to = L.beatMap[ob.n];
      if (!sb.status && !sb.note && !edited) return;
      if (!to) { lost.push('Beat ' + ob.n + ' of the earlier script ("' + ob.text + '") is no longer in the script. You had it as ' + (sb.status || 'undecided')
        + (edited ? ', reworded to "' + sb.text + '"' : '') + (sb.note ? ', with the note "' + sb.note + '"' : '') + '.'); return; }
      const nb = A.beats[to]; if (sb.note) nb.note = sb.note;
      if (sb.status === 'cut') nb.status = 'cut'; else if (edited) { nb.text = sb.text; nb.status = 'change'; }
      else if (sb.status === 'approve' && norm(ob.text) === norm(beatByN[to].text)) nb.status = 'approve'; });
    L.shots.forEach(id => { const x = (s.shots || {})[id]; if (!x || ((x.status || 'keep') === 'keep' && !x.note)) return; const to = L.shotMap[id];
      if (to) A.shots[to] = { status: x.status || 'keep', note: x.note || '' };
      else lost.push('A shot from the earlier script (' + id + ') is gone. You had it as ' + x.status + (x.note ? ', with the note "' + x.note + '"' : '') + '.'); });
  }
  if (A.touched.includes('lms_line')) A.beats[D.lms.beat].text = withLms(A.beats[D.lms.beat].text, A.global.lms_line);
  if (A.touched.includes('half_hour')) { const b = A.beats[D.half.beat]; if (A.global.half_hour === 'cut') b.status = 'cut'; else b.text = withHalf(b.text, A.global.half_hour); }
  if (lost.length) A.notes = (A.notes ? A.notes + '\n\n' : '') + lost.join('\n');
  A.updated_at = s.updated_at || null; A.carried_from = s.script || 'v3';
}

/* ---- how long a line takes to say: the same fitted model voice.py uses ---- */
function syl(w) { w = w.toLowerCase().replace(/[^a-z]/g, ''); if (!w) return 0; let n = (w.match(/[aeiouy]+/g) || []).length;
  if (w.endsWith('e') && !(w.endsWith('le') || w.endsWith('ee')) && n > 1) n--;
  if (w.endsWith('ed') && n > 1 && !(w.endsWith('ted') || w.endsWith('ded'))) n--; return Math.max(1, n); }
const words = t => (t.trim().match(/\S+/g) || []);
function est(t) { t = t.trim().replace(/\s+/g, ' '); if (!t) return 0;
  return D.pace.base + D.pace.syllable * words(t).reduce((a, w) => a + syl(w), 0)
    + D.pace.sentence * (t.match(/[.!?:](?=\s)/g) || []).length + D.pace.comma * (t.match(/[,;](?=\s)/g) || []).length; }
const textOf = (b, alt) => alt && alt[b.n] !== undefined ? alt[b.n] : A.beats[b.n].text;
const live = alt => D.beats.filter(b => A.beats[b.n].status !== 'cut' && textOf(b, alt).trim());
function film(rate, alt) { const L = live(alt); if (!L.length) return 0;
  return D.lead + L.reduce((a, b) => a + est(textOf(b, alt)) / rate, 0) + L.slice(0, -1).reduce((a, b) => a + b.gap, 0) + D.tail; }
const mmss = s => Math.floor(Math.round(s) / 60) + ':' + String(Math.round(s) % 60).padStart(2, '0');
const said = s => { s = Math.round(s); const m = Math.floor(s / 60), r = s % 60; return (m ? m + ' minute' + (m > 1 ? 's' : '') + ' ' : '') + r + ' seconds'; };
const rate = () => A.global.pace === 'faster' ? 1.04 : 1;
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const norm = s => s.trim().replace(/\s+/g, ' ');
const clockf = t => Math.floor(t / 60) + ':' + (t % 60).toFixed(1).padStart(4, '0');
const clock = d => d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', second: '2-digit' }).toLowerCase();

/* ---- the two choices that reword a line ---- */
const LMS_RE = /,? and grades (sync back to your LMS gradebook|sync to your LMS gradebook|export straight into Canvas, Moodle or Blackboard)(?=\.)/;
const lmsOf = t => { const m = t.match(LMS_RE); return !m ? 'cut' : /export/.test(m[1]) ? 'export' : 'keep'; };
function withLms(t, k) { const clause = k === 'cut' ? '' : ', and grades ' + (k === 'export' ? D.lms.export : D.lms.sync);
  if (LMS_RE.test(t)) return t.replace(LMS_RE, clause); return k === 'cut' ? t : t.trim().replace(/\.$/, '') + clause + '.'; }
const halfOf = t => t.includes(D.half.soften) ? 'soften' : t.includes(D.half.keep) ? 'keep' : null;
function withHalf(t, k) { const from = k === 'soften' ? D.half.keep : D.half.soften, to = k === 'soften' ? D.half.soften : D.half.keep;
  return t.includes(to) ? t : t.includes(from) ? t.replace(from, to) : beatByN[D.half.beat].text.replace(D.half.keep, to); }
/* ---- putting the answers on the page ---- */
function paint() {
  for (const k in D.defaults) {
    if (k === 'end_card') { const keep = A.global.end_card === D.defaults.end_card;
      $$('input[name="g-end_card"]').forEach(r => { r.checked = r.value === (keep ? 'keep' : 'custom'); });
      $('#endtext').value = keep ? '' : A.global.end_card; continue; }
    $$('input[name="g-' + k + '"]').forEach(r => { r.checked = r.value === A.global[k]; });
  }
  for (const n in A.beats) { const el = $('#beat-' + n); $('.say', el).value = A.beats[n].text; $('.bnote', el).value = A.beats[n].note;
    $$('input[name="b-' + n + '"]').forEach(r => { r.checked = r.value === A.beats[n].status; }); }
  for (const id in A.shots) { const el = document.getElementById('shot-' + id); $('.snote', el).value = A.shots[id].note;
    $$('input[type=radio]', el).forEach(r => { r.checked = r.value === A.shots[id].status; }); }
  $('#notes').value = A.notes; $$('input[name="vsrc"]').forEach(r => { r.checked = r.value === A.voice_source; });
}
function refresh() {
  const L = live(), nWords = L.reduce((a, b) => a + words(A.beats[b.n].text).length, 0);
  const asIs = film(1), fast = film(1.04), now = film(rate()), spoken = L.reduce((a, b) => a + est(A.beats[b.n].text), 0), T = D.target;
  const toGo = asIs > T && nWords ? Math.ceil((asIs - T) / (spoken / nWords)) : 0;
  $('#sum').textContent = nWords + ' words, about ' + said(now) + ', ' + L.length + ' of ' + D.beats.length + ' beats, ' +
    D.shots.filter(s => A.shots[s.id].status !== 'cut' && A.beats[s.beat].status !== 'cut').length + ' of ' + D.shots.length + ' shots.';
  $$('[data-live]').forEach(el => { const k = el.dataset.live;
    el.textContent = k === 'film' ? 'about ' + mmss(asIs) : k === 'faster' ? 'about ' + mmss(fast)
      : toGo ? 'about ' + toGo + ' more words must go' : 'short enough now, about ' + mmss(asIs); });
  const over = now - T; $('#barclk').textContent = 'about ' + mmss(now); $('#barclk').title = 'Estimated running time. The aim is up to ' + mmss(T) + '.';
  $('#script').innerHTML = D.beats.map(b => '<p class="' + (A.beats[b.n].status === 'cut' ? 'cut' : '') + '">' + esc(A.beats[b.n].text) + '</p>').join('');
  let t = D.lead;
  D.beats.forEach(b => { const st = A.beats[b.n], cut = st.status === 'cut' || !st.text.trim(), secs = cut ? 0 : est(st.text) / rate(), el = $('#beat-' + b.n);
    el.classList.toggle('is-cut', st.status === 'cut');
    $('.secs', el).textContent = cut ? 'cut' : 'about ' + secs.toFixed(1) + ' s, ' + words(st.text).length + ' words';
    $$('.chip[data-text]', el).forEach(c => c.classList.toggle('is-on', norm(c.dataset.text) === norm(st.text)));
    const alts = $('.alts', el); if (alts && $$('.chip.is-on', alts).some(c => norm(c.dataset.text) !== norm(b.text))) alts.open = true;
    const row = $('#ro-' + b.n); row.classList.toggle('cut', cut);
    $('.t', row).textContent = cut ? '' : clockf(t); $('.s', row).textContent = cut ? 'cut' : secs.toFixed(1) + ' s'; $('.w', row).textContent = cut ? '' : words(st.text).length;
    if (!cut) t += secs + b.gap; });
  $('#ro-total .t').textContent = clockf(now); $('#ro-total .s').textContent = (spoken / rate()).toFixed(1) + ' s'; $('#ro-total .w').textContent = nWords;
  D.shots.forEach(s => document.getElementById('shot-' + s.id).classList.toggle('is-cut', A.shots[s.id].status === 'cut'));
  const open = [];
  D.decisions.forEach(d => { if (!A.touched.includes(d.key)) open.push(['#dec-' + d.key, d.what + ': still on the default']); });
  if (A.global.end_card.trim() === '') open.push(['#dec-end_card', 'Final card line: nothing typed yet']);
  D.beats.forEach(b => { const st = A.beats[b.n];
    if (!st.status) open.push(['#beat-' + b.n, 'Beat ' + b.n + ', ' + b.title + ': approve, change or cut']);
    else if (st.status === 'change' && norm(st.text) === norm(b.text)) open.push(['#beat-' + b.n, 'Beat ' + b.n + ' is marked Change with the same words']); });
  D.shots.forEach(s => { if (A.shots[s.id].status === 'swap' && !A.shots[s.id].note.trim()) open.push(['#shot-' + s.id, 'Beat ' + s.beat + ', a shot to swap: say what you would rather see']); });
  const decided = D.beats.filter(b => A.beats[b.n].status).length;
  $('#prog').textContent = decided + ' of ' + D.beats.length + ' beats answered, ' + A.touched.length + ' of ' + D.decisions.length + ' decisions looked at';
  $('#leftbtn').textContent = open.length ? open.length + ' still open' : 'Nothing left open';
  $('#leftlist').innerHTML = open.length ? open.map(o => '<li><a href="' + o[0] + '">' + esc(o[1]) + '</a></li>').join('') : '<li>Every beat and decision has an answer.</li>';
  const done = !!A.submitted_at;
  $$('.donebtn').forEach(b => { b.textContent = done ? 'Reviewed. Edit anything to reopen' : "I'm done reviewing"; b.classList.toggle('is-on', done); });
  $('#donenote').textContent = done ? 'Marked as reviewed at ' + clock(new Date(A.submitted_at)) + '.' : '';
}

/* ---- changing things ---- */
function touch(k) { if (!A.touched.includes(k)) A.touched.push(k); }
function setRadio(name, v) { $$('input[name="' + name + '"]').forEach(r => { r.checked = r.value === v; }); }
function setText(n, text) { const st = A.beats[n], orig = beatByN[n].text; st.text = text; $('#beat-' + n + ' .say').value = text;
  if (norm(text) !== norm(orig) && (!st.status || st.status === 'approve')) st.status = 'change';
  else if (norm(text) === norm(orig) && st.status === 'change') st.status = null;
  setRadio('b-' + n, st.status);
  if (n === D.lms.beat) { const k = lmsOf(text); if (k !== A.global.lms_line) { A.global.lms_line = k; touch('lms_line'); setRadio('g-lms_line', k); } }
  if (n === D.half.beat) { const k = halfOf(text); if (k && k !== A.global.half_hour) { A.global.half_hour = k; setRadio('g-half_hour', k); } }
}
function changed(keepDone) { A.updated_at = new Date().toISOString(); if (!keepDone) A.submitted_at = null; refresh();
  clearTimeout(timer); timer = setTimeout(save, 400); }
document.addEventListener('input', e => { const t = e.target;
  if (t.matches('.say')) { setText(t.dataset.beat, t.value); changed(); }
  else if (t.matches('.bnote')) { A.beats[t.dataset.beat].note = t.value; changed(); }
  else if (t.matches('.snote')) { A.shots[t.dataset.shot].note = t.value; changed(); }
  else if (t.id === 'notes') { A.notes = t.value; changed(); }
  else if (t.id === 'endtext') { A.global.end_card = t.value; touch('end_card'); setRadio('g-end_card', 'custom'); changed(); }
});
document.addEventListener('change', e => { const t = e.target;
  if (t.id === 'mic') { openMic().catch(micFail); return; } if (t.id === 'laptop') { if (R.stream) openMic().catch(micFail); return; }
  if (t.type !== 'radio') return;
  if (t.name === 'vsrc') { A.voice_source = t.value; }
  else if (t.name === 'pref-full') { A.recordings.preferred.full = t.value; }
  else if (t.name.startsWith('pref-b')) { A.recordings.preferred.beats[t.name.slice(6)] = t.value; }
  else if (t.name === 'g-end_card') { A.global.end_card = t.value === 'keep' ? D.defaults.end_card : $('#endtext').value; touch('end_card'); if (t.value === 'custom') $('#endtext').focus(); }
  else if (t.name.startsWith('g-')) { const k = t.name.slice(2); A.global[k] = t.value; touch(k);
    if (k === 'lms_line') setText(D.lms.beat, withLms(A.beats[D.lms.beat].text, t.value));
    if (k === 'half_hour') { const n = D.half.beat, st = A.beats[n];
      if (t.value === 'cut') st.status = 'cut'; else { if (st.status === 'cut') st.status = null; setText(n, withHalf(st.text, t.value)); A.global.half_hour = t.value; }
      setRadio('b-' + n, st.status); } }
  else if (t.name.startsWith('b-')) { const n = t.name.slice(2); A.beats[n].status = t.value;
    if (n === D.half.beat) { const k = t.value === 'cut' ? 'cut' : halfOf(A.beats[n].text); if (k) { A.global.half_hour = k; setRadio('g-half_hour', k); } } }
  else if (t.name.startsWith('s-')) { A.shots[t.dataset.shot].status = t.value; }
  changed();
});
document.addEventListener('click', e => { const t = e.target.closest('button'); if (!t) return;
  if (t.matches('.chip[data-text]')) { setText(t.dataset.beat, t.dataset.text); changed(); }
  else if (t.matches('.donebtn')) { A.submitted_at = A.submitted_at ? null : new Date().toISOString(); changed(true); }
  else if (t.id === 'leftbtn') { const l = $('#left'); l.hidden = !l.hidden; t.setAttribute('aria-expanded', String(!l.hidden)); }
  else if (t.id === 'download') { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(A, null, 1)], { type: 'application/json' }));
    a.download = 'decisions.json'; document.body.appendChild(a); a.click(); a.remove(); }
  else if (t.id === 'micgo') openMic().catch(micFail);
  else if (t.id === 'fullgo') fullRun();
  else if (t.matches('.recbeat')) beatTake(t.dataset.beat);
  else if (t.id === 'pnext') advance(); else if (t.id === 'ppause') pauseRec(); else if (t.id === 'pstop') stopRec(); else if (t.id === 'pcancel') cancelRun();
  else if (t.dataset.retry) upload(R.pending.find(x => x.local === t.dataset.retry));
  else if (t.dataset.discard) { const k = findTake(t.dataset.discard); if (k) { k.discarded = !k.discarded; drawTakes(); changed(); } }
});
$('#leftlist').addEventListener('click', e => { if (e.target.closest('a')) { $('#left').hidden = true; } });

/* ---- recording his own voice ---- */
const MIME = window.MediaRecorder ? ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'].find(m => MediaRecorder.isTypeSupported(m)) : null;
const canRec = !FILE && !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia) && !!MIME;
const R = { stream: null, ctx: null, an: null, rec: null, chunks: [], t0: 0, acc: 0, running: false, markers: [], kind: null, beat: null, pending: [], run: null, tick: null, busy: false };
function micFail(err) { $('#lvltxt').textContent = 'The microphone could not be opened' + (err && err.name === 'NotAllowedError' ? '. Allow it in the browser and try again.' : '.'); }
async function openMic() {
  const lap = $('#laptop').checked, want = $('#mic').value || localStorage.getItem(LS + '-mic') || '';
  if (R.stream) R.stream.getTracks().forEach(t => t.stop());
  const audio = { channelCount: 1, sampleRate: 48000, echoCancellation: lap, noiseSuppression: lap, autoGainControl: lap };
  try { R.stream = await navigator.mediaDevices.getUserMedia({ audio: want ? { ...audio, deviceId: { exact: want } } : audio }); }
  catch (e) { if (!want) throw e; R.stream = await navigator.mediaDevices.getUserMedia({ audio }); }
  const devs = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'audioinput');
  const cur = R.stream.getAudioTracks()[0].getSettings().deviceId || '';
  $('#mic').innerHTML = devs.map(d => '<option value="' + esc(d.deviceId) + '">' + esc(d.label || 'Microphone') + '</option>').join(''); $('#mic').value = cur;
  try { localStorage.setItem(LS + '-mic', cur); } catch (e) {}
  R.ctx = R.ctx || new AudioContext(); if (R.ctx.state === 'suspended') await R.ctx.resume();
  R.an = R.ctx.createAnalyser(); R.an.fftSize = 2048; R.ctx.createMediaStreamSource(R.stream).connect(R.an);
  $('#micgo').textContent = 'Microphone is on'; $('#fullgo').disabled = false; $$('.recbeat').forEach(b => { b.disabled = false; });
  if (!R.metering) { R.metering = true; const buf = new Float32Array(2048); let clipAt = -1e9;
    (function tick() { if (R.an) { R.an.getFloatTimeDomainData(buf); let pk = 0; for (let i = 0; i < buf.length; i++) pk = Math.max(pk, Math.abs(buf[i]));
      const db = 20 * Math.log10(pk || 1e-6); if (pk >= 0.98) clipAt = performance.now(); const clip = performance.now() - clipAt < 1500;
      R.peak = Math.max(R.peak || 0, pk); $$('.lvlbar').forEach(el => { el.style.width = Math.max(0, Math.min(100, (db + 60) / 60 * 100)) + '%'; el.className = 'lvlbar' + (clip ? ' clip' : db > -6 ? ' hot' : ''); });
      $('#lvltxt').textContent = clip ? 'Clipping. Move back a little or turn the input down.' : db < -45 ? 'Very quiet. Is this the right microphone?' : 'Peaks around ' + Math.round(db) + ' dB. Aim for about -12.'; }
      requestAnimationFrame(tick); })(); }
}
const recTime = () => R.acc + (R.running ? (performance.now() - R.t0) / 1000 : 0);
function startRec(kind, beat) { R.kind = kind; R.beat = beat; R.chunks = []; R.markers = []; R.acc = 0; R.peak = 0;
  R.rec = new MediaRecorder(R.stream, { mimeType: MIME, audioBitsPerSecond: 256000 });
  R.rec.ondataavailable = e => { if (e.data && e.data.size) R.chunks.push(e.data); }; R.rec.onstop = finishRec;
  R.rec.start(1000); R.t0 = performance.now(); R.running = true; R.busy = true; }
function pauseRec() { if (!R.rec || R.rec.state === 'inactive') return;
  if (R.running) { R.rec.pause(); R.acc = recTime(); R.running = false; } else { R.rec.resume(); R.t0 = performance.now(); R.running = true; }
  $('#ppause').textContent = R.running ? 'Pause' : 'Resume'; $('#pstate').textContent = R.running ? 'Recording' : 'Paused'; }
function stopRec() { if (!R.rec || R.rec.state === 'inactive') return; R.acc = recTime(); R.running = false; R.rec.stop(); }
function finishRec() { clearInterval(R.tick); R.busy = false; const track = R.stream.getAudioTracks()[0];
  const run = R.run, kind = R.kind, list = kind === 'full' ? run.list : [beatByN[R.beat]];
  const take = { local: 'take' + Date.now(), kind, beat: kind === 'beat' ? R.beat : null, seconds: +R.acc.toFixed(2), blob: new Blob(R.chunks, { type: MIME.split(';')[0] }), state: 'saving',
    meta: { kind, beat: kind === 'beat' ? R.beat : null, seconds: +R.acc.toFixed(2), markers: kind === 'full' ? R.markers : [{ beat: R.beat, t: 0 }],
      script: list.map(b => ({ n: b.n, id: b.id, text: A.beats[b.n].text })), script_version: D.script, mic: track.label, settings: track.getSettings(),
      laptop_processing: $('#laptop').checked, mime: MIME, peak: +(R.peak || 0).toFixed(3), recorded_at: new Date().toISOString() } };
  take.url = URL.createObjectURL(take.blob); R.pending.push(take); $('#prompter').hidden = true; R.run = null;
  $$('.recbeat').forEach(b => { b.textContent = 'Record this line'; b.classList.remove('is-on'); }); drawTakes(); upload(take); }
async function upload(take) { if (!take) return; take.state = 'saving'; drawTakes();
  try { const meta = btoa(unescape(encodeURIComponent(JSON.stringify(take.meta))));
    const r = await fetch('/recordings?kind=' + take.kind + (take.kind === 'beat' ? '&beat=' + take.beat : ''), { method: 'POST', headers: { 'Content-Type': take.blob.type, 'X-Meta': meta }, body: take.blob });
    if (!r.ok) throw new Error('refused'); const j = await r.json();
    const row = { id: j.id, file: j.file, seconds: take.seconds, recorded_at: take.meta.recorded_at, discarded: false };
    if (take.kind === 'full') { A.recordings.full.push(row); if (!A.recordings.preferred.full) A.recordings.preferred.full = j.id; }
    else { (A.recordings.beats[take.beat] = A.recordings.beats[take.beat] || []).push(row); if (!A.recordings.preferred.beats[take.beat]) A.recordings.preferred.beats[take.beat] = j.id; }
    R.pending = R.pending.filter(x => x !== take); A.voice_source = 'own'; setRadio('vsrc', 'own'); changed(); }
  catch (e) { take.state = 'failed'; }
  drawTakes(); }
function findTake(id) { return A.recordings.full.concat(...Object.values(A.recordings.beats)).find(x => x.id === id); }
function takeRow(k, group, pending) { const len = mmss(k.seconds || 0);
  if (pending) return '<div class="take ' + k.state + '"><audio controls preload="metadata" src="' + k.url + '"></audio><span>' + len + '</span>'
    + (k.state === 'failed' ? '<b class="bad">Not saved to disk. It is still held in this tab.</b><button type="button" class="chip" data-retry="' + k.local + '">Retry upload</button>' : '<b>Saving</b>') + '</div>';
  const pref = group === 'full' ? A.recordings.preferred.full === k.id : A.recordings.preferred.beats[group] === k.id;
  return '<div class="take' + (k.discarded ? ' gone' : '') + '"><audio controls preload="metadata" src="' + esc(k.file) + '"></audio><span>' + len + '</span><b class="good">Saved</b>'
    + '<label><input type="radio" name="pref-' + (group === 'full' ? 'full' : 'b' + group) + '" value="' + esc(k.id) + '"' + (pref ? ' checked' : '') + (k.discarded ? ' disabled' : '') + '> Use this one</label>'
    + '<button type="button" class="chip" data-discard="' + esc(k.id) + '">' + (k.discarded ? 'Put back' : 'Discard') + '</button></div>'; }
function drawTakes() {
  const full = A.recordings.full.map(k => takeRow(k, 'full')).concat(R.pending.filter(k => k.kind === 'full').map(k => takeRow(k, 'full', true)));
  $('#fulltakes').innerHTML = full.length ? '<h3>Full runs</h3>' + full.join('') : '';
  D.beats.forEach(b => { const rows = (A.recordings.beats[b.n] || []).map(k => takeRow(k, b.n)).concat(R.pending.filter(k => k.kind === 'beat' && k.beat === b.n).map(k => takeRow(k, b.n, true)));
    $('#takes-' + b.n).innerHTML = rows.join(''); });
}
function countdown(show, done) { let n = 3; show(n); const iv = setInterval(() => { n--; if (n > 0) show(n); else { clearInterval(iv); done(); } }, 1000); return iv; }
async function fullRun() { if (R.busy) return; try { if (!R.stream) await openMic(); } catch (e) { return micFail(e); }
  const list = live(); if (!list.length) return; R.run = { list, i: -1 }; R.busy = true;
  $('#ptext').innerHTML = list.map((b, i) => '<p data-i="' + i + '"><small>' + b.n + '</small>' + esc(A.beats[b.n].text) + '</p>').join('');
  $('#prompter').hidden = false; $('#ptext').scrollTop = 0; $('#pclock').textContent = '0:00'; $('#pclock').classList.remove('over'); $('#pstate').textContent = 'Get ready';
  $('#ppause').textContent = 'Pause'; $('#pcount').hidden = false; $('#pnext').disabled = $('#ppause').disabled = $('#pstop').disabled = true; $('#pcancel').hidden = false;
  R.cd = countdown(n => { $('#pcount').textContent = n; }, () => { $('#pcount').hidden = true; $('#pcancel').hidden = true; $('#pnext').disabled = $('#ppause').disabled = $('#pstop').disabled = false;
    startRec('full', null); $('#pstate').textContent = 'Recording'; advance();
    R.tick = setInterval(() => { const t = recTime(); $('#pclock').textContent = mmss(t); $('#pclock').classList.toggle('over', t > D.target); }, 200); }); }
function advance() { const run = R.run; if (!run || !R.rec || R.rec.state === 'inactive' || !R.running) return;
  if (run.i >= run.list.length - 1) { $('#pnext').textContent = 'That was the last line. Stop when you are done'; return; }
  run.i++; R.markers.push({ beat: run.list[run.i].n, t: +recTime().toFixed(3) });
  $$('#ptext p').forEach((p, i) => { p.classList.toggle('now', i === run.i); p.classList.toggle('done', i < run.i); });
  const p = $('#ptext p.now'); $('#ptext').scrollTo({ top: Math.max(0, p.offsetTop - $('#ptext').clientHeight * 0.28), behavior: 'smooth' });
  $('#pnext').textContent = run.i >= run.list.length - 1 ? 'Last line' : 'Next line (space)'; }
function cancelRun() { clearInterval(R.cd); R.busy = false; R.run = null; $('#prompter').hidden = true; }
async function beatTake(n) { if (R.rec && R.rec.state !== 'inactive') { if (R.kind === 'beat' && R.beat === n) stopRec(); return; } if (R.busy) return;
  try { if (!R.stream) await openMic(); } catch (e) { return micFail(e); }
  const btn = $('.recbeat[data-beat="' + n + '"]'); R.busy = true; btn.classList.add('is-on');
  R.cd = countdown(k => { btn.textContent = 'Starting in ' + k; }, () => { startRec('beat', n);
    R.tick = setInterval(() => { btn.textContent = 'Stop (' + mmss(recTime()) + ')'; }, 200); btn.textContent = 'Stop (0:00)'; }); }
addEventListener('keydown', e => { if ($('#prompter').hidden) return;
  if (e.key === ' ' || e.key === 'ArrowRight' || e.key === 'ArrowDown' || e.key === 'Enter') { e.preventDefault(); advance(); }
  else if (e.key === 'p' || e.key === 'P') pauseRec(); });
$('#ptext').addEventListener('click', () => advance());
addEventListener('beforeunload', e => { if (R.busy || R.pending.length) { e.preventDefault(); e.returnValue = ''; } });
async function syncTakes() { if (FILE) return; try { const r = await fetch('/recordings', { cache: 'no-store' }); if (!r.ok) return; const j = await r.json(); let added = false;
    (j.takes || []).forEach(k => { if (findTake(k.id)) return; added = true; const row = { id: k.id, file: k.file, seconds: (k.meta || {}).seconds || 0, recorded_at: (k.meta || {}).recorded_at || null, discarded: false };
      if (k.kind === 'full') A.recordings.full.push(row); else (A.recordings.beats[k.beat] = A.recordings.beats[k.beat] || []).push(row); });
    if (added) { drawTakes(); changed(true); } } catch (e) {} }
function setupRec() { if (canRec) return; $('#recno').hidden = false; $$('#micgo, #fullgo, .recbeat').forEach(b => { b.disabled = true; });
  $('#recno').textContent = FILE ? 'Recording needs the page opened through the review server, at http://localhost:8790/.'
    : 'This browser cannot record here. Open the page in Chrome to record.'; }

/* ---- saving ---- */
function status(text, cls) { const s = $('#status'); s.className = 'status ' + (cls || ''); $('span', s).textContent = text; }
function stash(unsynced) { try { localStorage.setItem(LS, JSON.stringify(A)); if (unsynced) localStorage.setItem(LS + '-unsynced', '1'); else localStorage.removeItem(LS + '-unsynced'); } catch (e) {} }
async function save(keepalive) { clearTimeout(timer); timer = null; clearTimeout(retry); const mine = ++seq;
  if (FILE) { stash(false); status('Saved in this browser ' + clock(new Date())); return; }
  const post = v => fetch('/answers', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...A, version: v }), keepalive: !!keepalive });
  try { let r = await post(compat ? 1 : 2);
    if (r.status === 400 && !compat && /version must be 1/.test((await r.json()).error || '')) { compat = true; r = await post(1); }   // a server started before this page
    if (!r.ok) throw new Error('refused'); if (mine === seq) { stash(false); status('Saved ' + clock(new Date())); } }
  catch (err) { if (mine === seq) { stash(true); status('Not saved yet, retrying', 'warn'); retry = setTimeout(save, 2000); } } }
addEventListener('pagehide', () => { if (timer) save(true); });
async function load() { let saved = null, local = null, unsynced = false;
  try { local = JSON.parse(localStorage.getItem(LS) || 'null'); unsynced = localStorage.getItem(LS + '-unsynced') === '1'; } catch (e) {}
  if (FILE) { merge(local); $('#download').hidden = false; $('#filenote').hidden = false;
    status(local && local.updated_at ? 'Saved in this browser ' + clock(new Date(local.updated_at)) : 'Answers stay in this browser'); }
  else { let ok = true; try { const r = await fetch('/answers', { cache: 'no-store' }); saved = await r.json(); } catch (e) { ok = false; }
    const useLocal = local && (local.version === 1 || local.version === 2) && (unsynced || !ok) && (!saved || !saved.updated_at || (local.updated_at || '') > saved.updated_at);
    merge(useLocal ? local : saved);
    if (!ok) { status('Not saved yet, retrying', 'warn'); retry = setTimeout(save, 2000); }
    else if (useLocal || A.carried_from) { status('Saving', 'warn'); timer = setTimeout(save, 50); }
    else status(A.updated_at ? 'Saved ' + clock(new Date(A.updated_at)) : 'Nothing to save yet'); }
  paint(); refresh(); setupRec(); drawTakes(); syncTakes(); }
load();
"""


def legacy_maps(beats_now: list[dict], shots_now: list) -> dict:
    """For answers saved against an earlier script: which of today's beats and shots each old one became,
    found by matching text (beats) and by the screen shown (shots), never by number."""
    import difflib

    path = HERE / "review_legacy.json"
    if not path.exists():
        return {}
    old = json.loads(path.read_text())
    pairs = sorted(((difflib.SequenceMatcher(a=o["text"].lower().split(), b=nb["text"].lower().split()).ratio(), o["n"], nb["n"])
                    for o in old["beats"] for nb in beats_now), reverse=True)
    beat_map, used = {}, set()
    for r, on, nn in pairs:
        if r >= 0.45 and on not in beat_map and nn not in used:
            beat_map[on] = nn
            used.add(nn)
    old_beat = {o["id"]: o["n"] for o in old["beats"]}
    now = [(sh.id, sh.spec.get("capture") or "card", next(b["n"] for b in beats_now if b["id"] == sh.beat)) for sh in shots_now]
    shot_map, taken = {}, set()
    for o in old["shots"]:
        want = beat_map.get(old_beat.get(o["id"].split("/")[0]))
        cands = [x for x in now if x[1] == o["capture"] and x[0] not in taken]
        pick = next((x for x in cands if x[2] == want), cands[0] if cands else None)
        if pick:
            shot_map[o["id"]] = pick[0]
            taken.add(pick[0])
    return {old["script"]: {"end_card": old["end_card"], "beats": [{"n": o["n"], "text": o["text"]} for o in old["beats"]], "beatMap": beat_map,
                            "shots": [o["id"] for o in old["shots"]], "shotMap": shot_map}}


def seg(name: str, options: list[tuple[str, str]], extra: str = "") -> str:
    return "<span class='seg' role='radiogroup'>" + "".join(
        f"<label><input type='radio' name='{E(name)}' value='{v}' {extra}><span>{E(lab)}</span></label>" for v, lab in options) + "</span>"


def decision_html(d: dict, auditions: dict) -> str:
    key = d["key"]
    out = [f"<fieldset class='dec' id='dec-{key}'><legend>{E(d['what'])}</legend><p class='whyd'>{E(d.get('why', ''))}</p>"]
    if d.get("kind") == "voices":
        for v in sorted((v for v in auditions if not v.startswith("_")), key=lambda v: (v != d["default"], -len(auditions[v].get("full") or {}), v)):
            m = auditions[v]
            players = "".join(f"<div><span>{lab}, {m[k]['seconds']:.0f} s</span><audio controls preload='none' src='auditions/{E(m[k]['file'])}'></audio></div>"
                              for k, lab in (("opening", "Beats 1 to 3"), ("full", "The full read")) if m.get(k))
            out.append(f"<div class='opt'><label><input type='radio' name='g-{key}' value='{E(v)}'><span><b>{E(v)}</b>"
                       f"<small>{E(m.get('note', ''))}</small></span></label><div class='players'>{players}</div></div>")
    elif d.get("kind") == "text":
        out.append(f"<div class='opt'><label><input type='radio' name='g-{key}' value='keep'><span><b>Keep &ldquo;{E(d['default'])}&rdquo;</b></span></label></div>"
                   f"<div class='opt'><label><input type='radio' name='g-{key}' value='custom'><span><b>Something else</b></span></label>"
                   f"<div class='players'><input type='text' id='endtext' aria-label='The line for the final card' placeholder='Type the line for the final card'></div></div>")
    else:
        for o in d["options"]:
            livespan = f" <span class='live' data-live='{o['live']}'></span>" if o.get("live") else ""
            hint = f"<small>{E(o['hint'])}</small>" if o.get("hint") else ""
            audio = f"<div class='players'><div><audio controls preload='none' src='{E(o['audio'])}'></audio></div></div>" if o.get("audio") else ""
            out.append(f"<div class='opt'><label><input type='radio' name='g-{key}' value='{E(str(o['id']))}'><span><b>{E(o['label'])}</b>{livespan}{hint}</span></label>{audio}</div>")
    return "".join(out) + "</fieldset>"


def main() -> int:
    ap = argparse.ArgumentParser(description="Write the storyboard review page from tour.yaml.")
    ap.add_argument("--spec", help="a tour yaml other than tour.yaml")
    ap.add_argument("--out", default=str(OUT / "storyboard"), help="output path without extension")
    a = ap.parse_args()
    spec = load_tour(Path(a.spec) if a.spec else None)
    stem = Path(a.out)
    assets = stem.parent / ASSET_DIR
    (assets / "fonts").mkdir(parents=True, exist_ok=True)
    for name in ("Inter", "Fraunces"):
        build.font(name, 20)                                   # makes sure the font file has been fetched
        src = CACHE / "fonts" / f"{name}.ttf"
        if src.exists():
            shutil.copyfile(src, assets / "fonts" / f"{name}.ttf")

    warnings: list[str] = []
    p = build.plan(spec, True, warnings)
    p["W"], p["H"] = THUMB_W, THUMB_H
    fps, shots, beats = p["fps"], p["shots"], p["beats"]
    total = p["total"] / fps
    words = sum(len(b["text"].split()) for b in beats)
    v = spec.get("voice") or {}
    board = spec.get("storyboard") or {}
    decisions = board.get("decisions") or []
    apath = AUDITIONS / "auditions.json"
    auditions = json.loads(apath.read_text()) if apath.exists() else {}
    num = {b["id"]: str(i + 1) for i, b in enumerate(beats)}          # beats are answered by number
    lms, half = board.get("lms") or {}, board.get("half_hour") or {}
    gap, tail = float(v.get("gap", 0.45)), float(v.get("tail", 1.5))

    title = board.get("title", "Agora tour")
    summary = f"{words} words, about {round(total)} seconds, {len(beats)} beats, {len(shots)} shots"
    H, M = [], []
    H.append("<div class='bar'><div class='in'><span class='status' id='status' role='status' aria-live='polite'><i></i><span>Loading</span></span>"
             "<span class='pill' id='barclk'></span><span class='prog' id='prog'></span>"
             "<button type='button' id='leftbtn' aria-expanded='false' aria-controls='left'></button>"
             "<button type='button' class='donebtn done'>I'm done reviewing</button></div>"
             "<div class='left' id='left' hidden><ul id='leftlist'></ul></div></div><main>")
    H.append(f"<h1>{E(title)}</h1><p class='sub'>Script and storyboard. <span id='sum'>{summary}.</span></p>")
    M.append(f"# {title}\n\nScript and storyboard. {summary}.\n")
    target = float(board.get("target", 150))
    H.append("<section class='rec' id='rec'><h2>Record the voiceover</h2>"
             "<p class='whyd'>Read it in your own voice. A full run puts the whole script on one screen and you set the pace. Any single line can be redone from its beat below.</p>"
             "<p class='need' id='recno' hidden></p><div class='recgrid'><div>"
             "<label>Microphone<select id='mic' aria-label='Microphone'><option value=''>Default microphone</option></select></label>"
             "<button type='button' class='btn quiet' id='micgo'>Turn on the microphone</button>"
             "<div class='lvl' aria-hidden='true'><i class='lvlbar'></i></div><span class='fine' id='lvltxt'>The level shows here once the microphone is on.</span>"
             "<label class='chk' style='margin-top:12px'><input type='checkbox' id='laptop'><span>Laptop microphone: turn on echo cancelling, noise suppression and automatic gain. "
             "Leave this off for a proper microphone.</span></label>"
             "<div class='end'><button type='button' class='btn' id='fullgo'>Start a full run</button><span class='fine'>Three, two, one, then read. Space or a tap moves to the next line.</span></div>"
             "<div class='srcrow' role='radiogroup' aria-label='Voice for the film'><span>For the film, use</span>"
             "<label><input type='radio' name='vsrc' value='own'>my own recording</label><label><input type='radio' name='vsrc' value='tts'>the synthetic voice</label></div>"
             "</div><div class='tips'><b>For a good take</b><ul>"
             "<li>Pick a quiet room and turn off anything that hums.</li><li>Keep the microphone a hand's width away, a little to one side of your mouth.</li>"
             "<li>Have a glass of water within reach.</li><li>Read it through aloud once before you record.</li>"
             "<li>Leave a breath between beats. That is where the cuts go.</li>"
             "<li>If you stumble, keep going. Redo that one line afterwards from its beat.</li></ul></div></div>"
             "<div id='fulltakes'></div></section>")
    H.append("<h2>The script</h2><div class='script' id='script'>" + "".join(f"<p>{E(b['text'])}</p>" for b in beats if b["text"]) + "</div>")
    M.append("## The script\n\n" + "\n\n".join(b["text"] for b in beats if b["text"]) + "\n")

    H.append("<h2>Decisions</h2><div class='decs'>" + "".join(decision_html(d, auditions) for d in decisions) + "</div>")
    md_dec = []
    for d in decisions:
        default = next((o["label"] for o in d.get("options") or [] if str(o["id"]) == str(d["default"])), str(d["default"]))
        md_dec.append(f"- **{d['what']}**: {default}. {d.get('why', '')}")
    M.append("## Decisions, with the current defaults\n\n" + "\n".join(md_dec) + "\n")

    rows_h, rows_m = [], []
    for b in beats:
        n, nm, mine = num[b["id"]], b["spec"].get("title", b["id"]), [s for s in shots if s.beat == b["id"]]
        rows_h.append(f"<tr id='ro-{n}'><td class='n'>{n}</td><td><a href='#beat-{n}'>{E(nm)}</a></td><td class='n t'>{clock(b['start'])}</td>"
                      f"<td class='n s'>{b['dur']:.1f} s</td><td class='n w opt2'>{len(b['text'].split())}</td><td class='n opt2'>{len(mine)}</td></tr>")
        rows_m.append(f"| {n} | {nm} | {clock(b['start'])} | {b['dur']:.1f} s | {len(b['text'].split())} | {len(mine)} |")
    spoken = sum(b["dur"] for b in beats)
    foot = "The film, with pauses between lines and the hold on the last card"
    H.append("<h2>Running order</h2><table><thead><tr><th class='n'>Beat</th><th></th><th class='n'>Voice starts</th><th class='n'>Line</th>"
             "<th class='n opt2'>Words</th><th class='n opt2'>Shots</th></tr></thead><tbody>" + "".join(rows_h) + "</tbody>"
             f"<tfoot><tr id='ro-total'><td></td><td>{foot}</td><td class='n t'>{clock(total)}</td>"
             f"<td class='n s'>{spoken:.1f} s</td><td class='n w opt2'>{words}</td><td class='n opt2'>{len(shots)}</td></tr></tfoot></table>")
    M.append("## Running order\n\n| Beat | | Voice starts | Line | Words | Shots |\n|---:|---|---:|---:|---:|---:|\n" + "\n".join(rows_m)
             + f"\n| | {foot} | {clock(total)} | {spoken:.1f} s | {words} | {len(shots)} |\n")

    data_beats, data_shots, todo_count = [], [], 0
    for b in beats:
        n, bs, nm = num[b["id"]], b["spec"], b["spec"].get("title", b["id"])
        mine = [s for s in shots if s.beat == b["id"]]
        alts = [{"label": x["label"], "text": " ".join(str(x["text"]).split())} for x in bs.get("alternates") or []]
        data_beats.append({"n": n, "id": b["id"], "title": nm, "text": b["text"],
                           "gap": float(bs.get("gap", gap)) if b is not beats[-1] else 0.0})
        chips = "".join(f"<button type='button' class='chip' data-beat='{n}' data-text=\"{E(x['text'], quote=True)}\">{E(x['label'])}</button>"
                        for x in [{"label": "As written", "text": b["text"]}] + alts) if alts else ""
        tighter = next((" ".join(str(x["text"]).split()) for x in bs.get("alternates") or [] if x.get("tighter")), None)
        H.append(f"<section class='beat' id='beat-{n}'><header><span class='num'>{n}</span><h3>{E(nm)}</h3>"
                 f"<span class='secs'>about {b['dur']:.1f} s, {len(b['text'].split())} words</span></header>"
                 f"<textarea class='say' data-beat='{n}' rows='3' aria-label='Voiceover for beat {n}'>{E(b['text'])}</textarea>"
                 + (f"<details class='alts'><summary>Other wordings for this line</summary><div class='chips'>{chips}</div>"
                    + (f"<p class='altnote'>{E(bs['alt_note'])}</p>" if bs.get("alt_note") else "") + "</details>" if chips else "")
                 + "<div class='row'>" + seg(f"b-{n}", [("approve", "Approve"), ("change", "Change"), ("cut", "Cut")])
                 + f"<input type='text' class='bnote' data-beat='{n}' aria-label='Notes on beat {n}' placeholder='Notes on this line'></div>"
                 f"<div class='btake'><button type='button' class='chip recbeat' data-beat='{n}'>Record this line</button><div id='takes-{n}'></div></div><div class='shots'>")
        M.append(f"## {n}. {nm}\n\n{clock(mine[0].b / fps)} to {clock(mine[-1].e / fps)}, line {b['dur']:.1f} s\n\n> {b['text']}\n"
                 + ("".join(f"\nAlternate ({x['label']}): {x['text']}\n" for x in alts)))
        for sh in mine:
            s = sh.spec
            names = thumbs(sh, p, assets, sh.id.replace("/", "-"))
            todo = sh.missing or bool(s.get("todo"))
            todo_count += todo
            when = f"{clock(sh.b / fps)} to {clock(sh.e / fps)} · {(sh.e - sh.b) / fps:.1f} s"
            cam = describe_camera(sh, shots[0])
            data_shots.append({"id": sh.id, "beat": n})
            H.append(f"<article class='shot{' wide' if len(names) > 1 else ''}' id='shot-{E(sh.id)}'>"
                     f"<div class='frames' style='grid-template-columns: repeat({min(len(names), 3)}, 1fr)'>"
                     + "".join(f"<img src='{ASSET_DIR}/{x}' width='{THUMB_W}' height='{THUMB_H}' loading='lazy' alt=''>" for x in names)
                     + "</div><div class='body'>"
                     f"<div class='when'><span>{when}</span>{'<span class=todo>to be captured</span>' if todo else ''}</div>"
                     f"<p class='sees'>{E(str(s.get('sees', '')))}</p><p class='move'>{E(cam)}</p><p class='why'>{E(str(s.get('why', '')))}</p>"
                     + (f"<p class='need'>{E(str(s['todo']))}</p>" if s.get("todo") else "")
                     + "<div class='row'>" + seg(f"s-{sh.id}", [("keep", "Keep"), ("cut", "Cut"), ("swap", "Swap")], f"data-shot='{E(sh.id)}'")
                     + f"<input type='text' class='snote' data-shot='{E(sh.id)}' aria-label='What you would rather see' placeholder=\"What I'd rather see here\"></div>"
                     "</div></article>")
            M.append(f"### {when}{' · to be captured' if todo else ''}\n\n" + " ".join(f"![]({ASSET_DIR}/{x})" for x in names)
                     + f"\n\n**{s.get('sees', '')}**\n\n{cam}.\n\n{s.get('why', '')}\n" + (f"\n{s['todo']}\n" if s.get("todo") else ""))
        H.append("</div></section>")

    H.append("<h2>Anything else</h2><textarea id='notes' rows='5' aria-label='Anything else' placeholder='Anything the choices above did not cover'></textarea>"
             "<div class='end'><button type='button' class='btn donebtn'>I'm done reviewing</button>"
             "<button type='button' class='btn quiet' id='download' hidden>Download my answers</button><span class='fine' id='donenote'></span></div>"
             "<p class='fine' id='filenote' hidden>This page was opened straight from a file, so your answers are kept in this browser only. "
             "Download them when you are finished, or open the page through the review server so they are saved as you go.</p></main>")
    H.append("<div class='prompter' id='prompter' hidden><div class='ptop'><span id='pstate'>Get ready</span><b id='pclock'>0:00</b>"
             f"<span>of {int(target // 60)}:{int(target % 60):02d}</span><div class='lvl' aria-hidden='true'><i class='lvlbar'></i></div><span class='sp'></span>"
             "<button type='button' id='pnext'>Next line (space)</button><button type='button' id='ppause'>Pause</button>"
             "<button type='button' id='pstop'>Stop and save</button><button type='button' id='pcancel'>Cancel</button></div>"
             "<div class='ptext' id='ptext'></div><div class='pcount' id='pcount' hidden>3</div></div>")

    data = {"pace": PACE, "lead": float(v.get("lead", 0.5)), "tail": tail, "beats": data_beats, "shots": data_shots,
            "script": str(board.get("script", "v1")), "target": target, "legacy": legacy_maps(data_beats, shots),
            "decisions": [{"key": d["key"], "what": d["what"]} for d in decisions],
            "defaults": {d["key"]: str(d["default"]) for d in decisions},
            "lms": {"beat": num.get(lms.get("beat"), ""), "sync": lms.get("sync", ""), "export": lms.get("export", "")},
            "half": {"beat": num.get(half.get("beat"), ""), "keep": half.get("keep", ""), "soften": half.get("soften", "")}}
    script = JS.replace("/*DATA*/", json.dumps(data, ensure_ascii=False).replace("</", "<\\/"))
    page = ("<!doctype html><html lang='en'><head><meta charset='utf-8'><meta name='viewport' content='width=device-width, initial-scale=1'>"
            f"<title>{E(title)}</title><style>{CSS}</style></head><body>" + "\n".join(H) + f"<script>{script}</script></body></html>")
    stem.with_suffix(".html").write_text(page)
    stem.with_suffix(".md").write_text("\n".join(M))
    print(f"{stem.with_suffix('.html').relative_to(ROOT)}  and .md: {summary}; {todo_count} shots to be captured; "
          f"timed from {'the rendered voice' if all(b['x'] is not None for b in beats if b['text']) else 'the measured pace'} "
          f"({'his own recording' if v.get('source') == 'own' else v.get('voice', '')})")
    for b in beats:
        mine = [s for s in shots if s.beat == b["id"]]
        print(f"  {b['id']:<16} voice {clock(b['start'])}  {b['dur']:5.1f}s  " + "  ".join(
            f"{s.id.split('/')[1]}{'*' if s.missing or s.spec.get('todo') else ''} {(s.e - s.b) / fps:.1f}" for s in mine))
    for w in warnings:
        if "estimate" not in w:
            print(f"  note: {w}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
