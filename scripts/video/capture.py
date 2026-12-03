"""Scripted captures of the real app for the tour video.

  backend/.venv/bin/python scripts/video/capture.py --list
  backend/.venv/bin/python scripts/video/capture.py town_day town_festival shop_rush
  backend/.venv/bin/python scripts/video/capture.py --all            # every shot tour.yaml names
  backend/.venv/bin/python scripts/video/capture.py --sheet          # contact sheet of what is on disk

Each shot is one small function below, registered with @shot. A shot logs in, drives the
app and records one of:

  still    one PNG at the device scale                      captures/<name>.png
  frames   a frame sequence on Chrome's virtual clock        captures/<name>/f_00001.jpg + frames.json
           (exactly 30 fps at full device resolution with no dropped frames, and marks you can cut on)
  video    Playwright's record_video, real time             captures/<name>.webm (+ .webm.json marks)
           (simple, but soft: VP8 at about 1 Mbit and CSS-pixel resolution, 1920x1080 on desktop;
           the recording starts with the page, so cut in with clip_in: {mark: start})

Sizes: `desktop` is a 1280x720 CSS viewport at 3x (3840x2160 pixels, so UI type stays
legible after the film is scaled down for the web and push-ins stay sharp), `wide` is
1920x1080 at 2x, `phone` is 390x844 at 3x for the phone-in-frame shots.

The app must already be running (the Vite dev server, which also serves the Lab harnesses,
and the API). Defaults: web http://localhost:5175, and the API named in the integration's
wids.json (AGORA_WIDS or --wids, default qa/wids.json; read at capture time because a reseed rewrites it;
--wids to point elsewhere, --base/--api to override). Nothing here restarts a server. When the
UI changes, fix the selectors in the one shot that broke and re-run just that shot.

The final pass for the landing film writes to qa/video/captures_final/ (`film.captures` in
tour.yaml), so the approved edit-1 stills in captures/ stay as they are; build.py looks in
captures_final first and falls back to captures/ for anything not re-shot:

  backend/.venv/bin/python scripts/video/capture.py --all --final
"""
from __future__ import annotations

import argparse
import base64
import json
import shutil
import os
import sys
import time
import urllib.error
import urllib.request
from dataclasses import dataclass
from pathlib import Path

from common import CAPTURES, OUT, load_tour

BASE = "http://localhost:5175"
API = "http://localhost:8002"
# World ids of the seeded stack to shoot: {"worlds": {"demo": {"world_id", "prefix", ...}, ...}}.
# Set AGORA_WIDS or pass --wids; a reseed rewrites the file, so it is read at capture time.
WIDS = Path(os.environ.get("AGORA_WIDS", "qa/wids.json"))
WORLDS: dict = {}            # from wids.json at run time: {"demo": {"world_id", "prefix", ...}, "w4": {...}}
PASSWORD = "agora-qa"
EMAIL_DOMAIN = "agora-u.edu"

SIZES = {
    "desktop": {"viewport": (1280, 720), "dsf": 3, "mobile": False},
    "wide": {"viewport": (1920, 1080), "dsf": 2, "mobile": False},
    "phone": {"viewport": (390, 844), "dsf": 3, "mobile": True},
}

# Injected into every captured page: hides the playtest drawer, the scrollbars and the text caret,
# and (phone, or desktop with cursor=True) draws a soft touch ring so a tap reads on film.
CAPTURE_CSS = """
.a2-dev, .a2-hud__dev { display: none !important; }
::-webkit-scrollbar { display: none !important; }
* { caret-color: transparent !important; }
.vt-touch { position: fixed; left: 0; top: 0; width: 44px; height: 44px; margin: -22px 0 0 -22px;
  border-radius: 50%; pointer-events: none; z-index: 2147483647; opacity: 0;
  background: radial-gradient(circle, rgba(255,255,255,.55) 0%, rgba(255,255,255,.28) 55%, rgba(255,255,255,0) 72%);
  box-shadow: 0 0 0 1.5px rgba(59,48,35,.28); transition: opacity .28s ease-out, transform .28s ease-out; }
.vt-touch.is-down { opacity: 1; transform: scale(.82); transition: opacity .05s, transform .08s; }
.vt-cursor { position: fixed; left: 0; top: 0; width: 22px; height: 22px; pointer-events: none;
  z-index: 2147483647; margin: -2px 0 0 -3px; }
"""
TOUCH_JS = """
(() => {
  if (window.__vt) return; window.__vt = true;
  const add = () => {
    const el = document.createElement('div'); el.className = 'vt-touch'; document.documentElement.appendChild(el);
    const at = (e) => { el.style.left = e.clientX + 'px'; el.style.top = e.clientY + 'px'; };
    addEventListener('pointerdown', (e) => { at(e); el.classList.add('is-down'); }, true);
    addEventListener('pointermove', (e) => { if (el.classList.contains('is-down')) at(e); }, true);
    const up = () => el.classList.remove('is-down');
    addEventListener('pointerup', up, true); addEventListener('pointercancel', up, true);
    if (window.__vtCursor) {
      const c = document.createElement('div'); c.className = 'vt-cursor';
      c.innerHTML = '<svg viewBox="0 0 22 22" width="22" height="22"><path d="M3 2l15 8-6.5 1.6L9 18z" fill="#fff" stroke="#3B3023" stroke-width="1.4" stroke-linejoin="round"/></svg>';
      document.documentElement.appendChild(c);
      addEventListener('mousemove', (e) => { c.style.left = e.clientX + 'px'; c.style.top = e.clientY + 'px'; }, true);
    }
  };
  if (document.documentElement) add(); else addEventListener('DOMContentLoaded', add);
})();
"""


# ================================================================== registry
@dataclass
class ShotDef:
    name: str
    fn: object
    size: str
    mode: str
    account: str | None
    cursor: bool
    doc: str
    dsf: int | None
    heavy: str = ""            # set when a shot changes the shared world in a way others will notice


SHOTS: dict[str, ShotDef] = {}


def shot(size: str = "desktop", mode: str = "still", account: str | None = "demo:student",
         cursor: bool = False, dsf: int | None = None, heavy: str = ""):
    def wrap(fn):
        SHOTS[fn.__name__] = ShotDef(fn.__name__, fn, size, mode, account, cursor, (fn.__doc__ or "").strip(), dsf, heavy)
        return fn
    return wrap


# ================================================================== api helpers
def _call(method: str, path: str, body=None, token: str | None = None):
    headers = {"Content-Type": "application/json"}
    if token:
        headers["Authorization"] = "Bearer " + token
    data = json.dumps(body).encode() if body is not None else (b"{}" if method == "POST" else None)
    req = urllib.request.Request(API + path, data=data, headers=headers, method=method)
    with urllib.request.urlopen(req, timeout=30) as r:
        raw = r.read()
    return json.loads(raw) if raw else None


_DEMO: dict[str, tuple[str, str]] = {}


def login(account: str) -> tuple[str, str]:
    """(token, world id). 'demo:student' and 'demo:instructor' mint one visitor of our own per run in the
    demo world (exactly what /?demo=student does); anything else is a seeded QA account such as
    'qaw4.student03', for use only on a world nobody else is playing in."""
    if account.startswith("wids:"):              # wids:demo.instructor -> that world's seeded account (read-only looks only)
        key, role = account[5:].split(".", 1)
        account = f"{WORLDS[key]['prefix']}.{role}"
    if account.startswith("demo:"):
        role = account.split(":", 1)[1]
        if role not in _DEMO:
            out = _call("POST", f"/demo/{role}", {})
            _DEMO[role] = (out["token"], out["world_id"])
        return _DEMO[role]
    email = account if "@" in account else f"{account}@{EMAIL_DOMAIN}"
    token = _call("POST", "/auth/login", {"email": email, "password": PASSWORD})["token"]
    me = _call("GET", "/auth/me", token=token)
    wid = me["worlds"][0]["world_id"] if me.get("worlds") else ""
    return token, wid


# ================================================================== a capture session
class Session:
    """What a shot function gets: a logged-in page plus a few verbs."""

    def __init__(self, page, ctx, d: ShotDef, out: Path):
        self.page, self.ctx, self.d, self.out = page, ctx, d, out
        self.token = self.wid = ""
        self.marks: dict[str, float] = {}
        self.fps, self.quality, self.net_patience = 30, 95, 6.0
        self.n, self._owed, self._rec, self._cdp, self._expired = 0, 0.0, False, None, []
        self._dir = out / d.name
        self.errors: list[str] = []
        page.on("pageerror", lambda e: self.errors.append(str(e)[:200]))

    # ---- getting somewhere
    def login(self, account: str | None = None):
        self.token, self.wid = login(account or self.d.account)
        self.page.goto(BASE + "/?lab")
        self.page.evaluate("([t]) => { localStorage.setItem('agora_token', t); }", [self.token])
        return self

    def goto(self, place: str = "town", wait: int = 1800):
        """A place in the logged-in world: town, market, shop, workshop, roost, crier, guild, docks..."""
        self.page.goto(f"{BASE}/#/{self.wid}" + ("" if place == "town" else f"/{place}"))
        self.page.wait_for_timeout(wait)
        return self

    def open(self, url: str, wait: int = 1500):
        """Any path on the frontend, such as '/?lab=shell&variant=festival'."""
        self.page.goto(BASE + url)
        self.page.wait_for_timeout(wait)
        return self

    def reload(self, wait: int = 2500):
        self.page.reload()
        self.page.wait_for_timeout(wait)
        return self

    def dismiss(self, tries: int = 14):
        """Close any staged moment (dawn report, rank-up, event card) that is covering the screen."""
        for _ in range(tries):
            if self.page.locator(".a2-moment").count() == 0:
                break
            self.page.keyboard.press("Escape")
            self.page.wait_for_timeout(450)
        return self

    def dev(self, path: str, body: dict | None = None):
        """Playtest kit: s.dev('scene', {'variant': 'festival'}), s.dev('preset', {'name': 'tycoon'}).
        Only on a world that is yours: it changes what everyone in that world sees."""
        return _call("POST", f"/dev/worlds/{self.wid}/{path}", body or {}, self.token)

    def api(self, method: str, path: str, body: dict | None = None):
        return _call(method, f"/worlds/{self.wid}/{path}", body, self.token)

    # ---- acting
    def _centre(self, loc) -> tuple[float, float]:
        loc.evaluate("el => el.scrollIntoView({ block: 'nearest', inline: 'nearest' })")
        bb = loc.bounding_box()
        if not bb:
            raise RuntimeError("element has no box")
        return bb["x"] + bb["width"] / 2, bb["y"] + bb["height"] / 2

    def _tap(self, loc, wait: int):
        if self._rec:
            # raw input: Playwright's own click waits on animation frames, which stand still between our steps
            x, y = self._centre(loc)
            if SIZES[self.d.size]["mobile"]:
                self.page.touchscreen.tap(x, y)
            else:
                self.page.mouse.move(x, y)
                self.page.mouse.down()
                self.wait(60)
                self.page.mouse.up()
        else:
            loc.scroll_into_view_if_needed(timeout=4000)
            loc.click(timeout=6000)
        self.wait(wait)
        return self

    def tap(self, selector: str, nth: int = 0, wait: int = 500, optional: bool = False):
        loc = self.page.locator(selector)
        if optional and loc.count() <= nth:
            return self
        return self._tap(loc.nth(nth), wait)

    def tap_text(self, text: str, wait: int = 500):
        return self._tap(self.page.get_by_text(text, exact=False).first, wait)

    def glide(self, selector: str, nth: int = 0, ms: int = 600):
        """Move the pointer to an element over `ms` (desktop shots with cursor=True)."""
        x, y = self._centre(self.page.locator(selector).nth(nth))
        x0, y0 = getattr(self, "_mouse", (x - 240, y + 160))
        steps = max(2, round(ms / (1000 / self.fps)))
        for k in range(1, steps + 1):
            u = k / steps
            u = u * u * (3 - 2 * u)
            self.page.mouse.move(x0 + (x - x0) * u, y0 + (y - y0) * u)
            self.wait(round(1000 / self.fps))
        self._mouse = (x, y)
        return self

    def hold(self, selector: str, ms: int, nth: int = 0):
        x, y = self._centre(self.page.locator(selector).nth(nth))
        self.page.mouse.move(x, y)
        self.page.mouse.down()
        self.wait(ms)
        self.page.mouse.up()
        return self

    def press(self, key: str, wait: int = 250):
        self.page.keyboard.press(key)
        return self.wait(wait)

    def type(self, selector: str, text: str, delay: int = 70):
        self._tap(self.page.locator(selector).first, 200)
        for ch in text:
            self.page.keyboard.insert_text(ch)
            self.wait(delay)
        return self

    def scroll(self, px: int, selector: str = ".a2-view", wait: int = 350, smooth: bool = False):
        self.page.evaluate(
            "([sel, y, smooth]) => { const el = document.querySelector(sel) || document.scrollingElement;"
            " el.scrollTo({ top: y, behavior: smooth ? 'smooth' : 'auto' }); }", [selector, px, smooth])
        return self.wait(wait)

    def js(self, code: str):
        return self.page.evaluate(code)

    def wait(self, ms: int):
        """Let `ms` of app time pass. While recording, that is ms/1000*fps frames, each one captured."""
        if self._rec:
            self._advance(ms)
        else:
            self.page.wait_for_timeout(ms)
        return self

    def wait_for(self, selector: str, timeout: int = 10000):
        if self._rec:
            t = 0
            while self.page.locator(selector).count() == 0 and t < timeout:
                self._advance(100)
                t += 100
        else:
            self.page.wait_for_selector(selector, timeout=timeout)
        return self

    def settle(self, ms: int = 600):
        """Wait for fonts and images, then a beat for entry animations (not while recording)."""
        if not self._rec:
            self.page.evaluate("""async () => { await document.fonts.ready;
                await Promise.all([...document.images].filter(i => !i.complete).map(i => new Promise(r => { i.onload = i.onerror = r; }))); }""")
        return self.wait(ms)

    # ---- recording
    def still(self, name: str | None = None) -> Path:
        path = self.out / f"{name or self.d.name}.png"
        if self._cdp is not None:      # a frames shot: our own session holds the device scale
            r = self._cdp.send("Page.captureScreenshot", {"format": "png"})
            path.write_bytes(base64.b64decode(r["data"]))
        else:
            self.page.screenshot(path=str(path), animations="allow", caret="hide")
        return path

    def attach(self):
        """Frames shots own the device scale on their own DevTools session, so its screenshots come
        back at full device resolution (a second session otherwise sees 1x)."""
        w, h = SIZES[self.d.size]["viewport"]
        self._cdp = self.ctx.new_cdp_session(self.page)
        self._cdp.send("Emulation.setDeviceMetricsOverride", {
            "width": w, "height": h, "deviceScaleFactor": self.d.dsf or SIZES[self.d.size]["dsf"],
            "mobile": SIZES[self.d.size]["mobile"]})
        self._cdp.on("Emulation.virtualTimeBudgetExpired", lambda ev: self._expired.append(1))
        return self

    def start(self, fps: int | None = None):
        """Begin a frame sequence (mode='frames'). From here the page runs on Chrome's virtual clock:
        time only moves when a verb waits, one frame (1/fps s) at a time, and every frame is captured.
        Animations, timers and transitions all follow that clock, so the sequence is exactly `fps`
        with no dropped or doubled frames however slow the machine or large the screenshot."""
        if self.d.mode == "video":            # the recording began with the page; note where the take starts
            self.marks["start"] = round(time.time() - self._born, 3)
            return self
        if self.d.mode != "frames" or self._rec:
            return self
        self.fps = fps or self.fps
        if self._dir.exists():
            shutil.rmtree(self._dir)
        self._dir.mkdir(parents=True)
        self._cdp.send("Emulation.setVirtualTimePolicy", {"policy": "pause"})
        self._rec = True
        self._grab()
        return self

    def _grab(self):
        r = self._cdp.send("Page.captureScreenshot", {"format": "jpeg", "quality": self.quality})
        self.n += 1
        (self._dir / f"f_{self.n:05d}.jpg").write_bytes(base64.b64decode(r["data"]))

    def _advance(self, ms: float):
        self._owed += ms / 1000 * self.fps
        while self._owed >= 0.999:
            self._owed -= 1
            self._expired.clear()
            self._cdp.send("Emulation.setVirtualTimePolicy",
                           {"policy": "pauseIfNetworkFetchesPending", "budget": 1000 / self.fps})
            t0 = time.time()
            while not self._expired:
                self.page.evaluate("0")                  # pumps the event loop so the expiry event arrives
                if time.time() - t0 > self.net_patience:   # a request is still open (a slow LLM reply): move on
                    self._cdp.send("Emulation.setVirtualTimePolicy", {"policy": "advance", "budget": 1000 / self.fps})
                    t1 = time.time()
                    while not self._expired and time.time() - t1 < 2:
                        self.page.evaluate("0")
                    break
            self._grab()

    def mark(self, label: str):
        """Name this instant so tour.yaml can cut on it:  clip_in: {mark: sale, offset: -0.4}"""
        self.marks[label] = round(time.time() - self._born, 3) if self.d.mode == "video" else round(self.n / self.fps, 3)
        return self

    def stop(self):
        if not self._rec:
            return self
        self._rec = False
        self._cdp.send("Emulation.setVirtualTimePolicy", {"policy": "advance"})
        w, h = SIZES[self.d.size]["viewport"]
        dsf = self.d.dsf or SIZES[self.d.size]["dsf"]
        meta = {"fps": self.fps, "count": self.n, "pattern": "f_%05d.jpg", "marks": self.marks,
                "duration": round(self.n / self.fps, 3), "size": self.d.size, "pixels": [w * dsf, h * dsf]}
        (self._dir / "frames.json").write_text(json.dumps(meta))
        return self


# ================================================================== running shots
def run_shot(pw, d: ShotDef, out: Path, headed: bool = False) -> dict:
    size = SIZES[d.size]
    w, h = size["viewport"]
    dsf = d.dsf or size["dsf"]
    browser = pw.chromium.launch(headless=not headed)
    kw = {"viewport": {"width": w, "height": h}, "device_scale_factor": 1 if d.mode == "frames" else dsf,
          "is_mobile": size["mobile"],
          "has_touch": size["mobile"], "reduced_motion": "no-preference", "color_scheme": "light",
          "locale": "en-US", "timezone_id": "America/New_York"}
    video_tmp = None
    if d.mode == "video":
        # record_video captures CSS pixels and never scales up, so desktop video uses a true 1920x1080 viewport
        video_tmp = out / f".{d.name}.rec"
        if not size["mobile"]:
            w, h = 1920, 1080
        kw.update(viewport={"width": w, "height": h}, device_scale_factor=1,
                  record_video_dir=str(video_tmp), record_video_size={"width": w, "height": h})
    ctx = browser.new_context(**kw)
    ctx.add_init_script(f"window.__vtCursor = {'true' if d.cursor else 'false'};" + TOUCH_JS
                        if (size["mobile"] or d.cursor) else "void 0")
    ctx.add_init_script("(() => { const add = () => { const s = document.createElement('style'); s.textContent = "
                        + json.dumps(CAPTURE_CSS) + "; document.documentElement.appendChild(s); };"
                        " if (document.documentElement) add(); else addEventListener('DOMContentLoaded', add); })();")
    page = ctx.new_page()
    s = Session(page, ctx, d, out)
    s._born = time.time()
    if d.mode == "frames":
        s.attach()
    t0 = time.time()
    try:
        if d.account:
            s.login()
        d.fn(s)
        if d.mode == "frames":
            s.stop()
    finally:
        ctx.close()
        browser.close()
    res = {"name": d.name, "mode": d.mode, "seconds": round(time.time() - t0, 1), "errors": s.errors[:3]}
    if d.mode == "video" and video_tmp and video_tmp.exists():
        vids = sorted(video_tmp.glob("*.webm"))
        if vids:
            dest = out / f"{d.name}.webm"
            shutil.move(str(vids[-1]), dest)
            dest.with_suffix(".webm.json").write_text(json.dumps({"marks": s.marks}))
            res["file"] = str(dest)
        shutil.rmtree(video_tmp, ignore_errors=True)
    elif d.mode == "frames":
        res.update(frames=s.n, duration=round(s.n / s.fps, 2), marks=s.marks)
    return res


def run(names: list[str], out: Path, retries: int = 2, retry_wait: int = 45, headed: bool = False) -> int:
    from playwright.sync_api import sync_playwright

    out.mkdir(parents=True, exist_ok=True)
    failed = 0
    with sync_playwright() as pw:
        for name in names:
            d = SHOTS.get(name)
            if not d:
                print(f"  {name}: no such shot (see --list)", file=sys.stderr)
                failed += 1
                continue
            for attempt in range(retries + 1):
                try:
                    res = run_shot(pw, d, out, headed)
                    extra = (f"{res['frames']} frames = {res['duration']}s of app time, marks={res['marks']}"
                             if d.mode == "frames" else "")
                    print(f"  {name}: {d.mode} in {res['seconds']}s {extra}"
                          + (f"  page errors: {res['errors']}" if res["errors"] else ""), flush=True)
                    break
                except Exception as exc:   # the tree is being edited by others: wait and try again
                    msg = str(exc).splitlines()[0][:220]
                    if attempt < retries:
                        print(f"  {name}: {msg}; retrying in {retry_wait}s", flush=True)
                        time.sleep(retry_wait)
                    else:
                        print(f"  {name}: FAILED {msg}", file=sys.stderr, flush=True)
                        failed += 1
    return failed


def contact_sheet(out: Path, names: list[str] | None = None, cell_h: int = 300) -> Path:
    """One image of everything captured: a still, or the first, middle and last frame of a sequence."""
    from PIL import Image, ImageDraw

    tiles = []
    for p in sorted(out.iterdir()):
        if names and p.stem not in names and p.name not in names:
            continue
        if p.suffix == ".png" and not p.name.startswith("_"):
            tiles.append((p.stem, Image.open(p).convert("RGB")))
        elif p.suffix == ".webm":
            import io
            import subprocess
            raw = subprocess.run(["ffmpeg", "-v", "error", "-ss", "1", "-i", str(p), "-frames:v", "1", "-f", "image2pipe",
                                  "-c:v", "png", "-"], capture_output=True).stdout
            if raw:
                tiles.append((p.name, Image.open(io.BytesIO(raw)).convert("RGB")))
        elif p.is_dir() and (p / "frames.json").exists():
            m = json.loads((p / "frames.json").read_text())
            for k in sorted({1, m["count"] // 3, 2 * m["count"] // 3, m["count"]}):
                tiles.append((f"{p.name} @{k / m['fps']:.1f}s", Image.open(p / (m["pattern"] % k)).convert("RGB")))
    if not tiles:
        raise SystemExit("nothing captured yet")
    thumbs = [(n, im.resize((round(im.width * cell_h / im.height), cell_h), Image.LANCZOS)) for n, im in tiles]
    rows, row, x = [], [], 0
    for n, im in thumbs:
        if x + im.width > 1900 and row:
            rows.append(row)
            row, x = [], 0
        row.append((n, im))
        x += im.width + 8
    rows.append(row)
    sheet = Image.new("RGB", (1900, len(rows) * (cell_h + 22) + 4), (24, 24, 24))
    dr = ImageDraw.Draw(sheet)
    for r, row in enumerate(rows):
        x = 0
        for n, im in row:
            dr.text((x + 2, r * (cell_h + 22) + 3), n, fill=(230, 230, 230))
            sheet.paste(im, (x, r * (cell_h + 22) + 18))
            x += im.width + 8
    path = out / "_sheet.png"
    sheet.save(path)
    return path


# ================================================================== THE SHOTS
# Keep each one short: get to the state, then record. Selectors and lab URLs live here and nowhere else.
#
# Where a shot comes from:
#   LAB    the game's own Lab harnesses: the real components on in-memory fixtures, so a staged moment
#          (a rush, a festival night, a sealed forecast) is one URL, repeatable, and touches no world.
#   DEMO   a visitor session of our own in the demo world (what /?demo=student and /?demo=instructor mint).
# Nothing here closes a day, changes a scene or signs in as a seeded student.

SHELL = "/?lab=shell"
PLACE = "/src/game/places/{}/lab.html?{}"

# (name, size, url, wait ms, what the viewer sees)
LAB_STILLS = [
    # the town and its repaints: one layout, so they cross-fade in register
    ("town_day", "desktop", SHELL, 2600, "Town hub by day: the painted map with live badges, today's errands, the Crier and standings."),
    ("town_festival", "desktop", SHELL + "&variant=festival", 2600, "The same hub repainted for the Lantern Festival night."),
    ("town_drought", "desktop", SHELL + "&variant=drought", 2600, "The same hub repainted for the drought."),
    ("town_dusk", "desktop", SHELL + "&variant=dusk", 2600, "The same hub at dusk."),
    # the cold open
    ("arrival_gate", "phone", SHELL + "&arrival=gate", 3200, "Cold open: the town gate."),
    ("arrival_sign", "phone", SHELL + "&arrival=face", 3200, "Cold open: the sign painter, naming the shop and choosing a face."),
    ("arrival_wagon", "phone", SHELL + "&arrival=wagon", 3600, "Cold open: the wagon of starting goods is unpacked."),
    ("arrival_guide", "phone", SHELL + "&arrival=guide", 3600, "Cold open: Pip guides the first sale at the market."),
    ("arrival_cheer", "phone", SHELL + "&arrival=cheer", 3600, "Cold open: the first sale lands and the town cheers."),
    # your shop
    ("shop_home", "phone", PLACE.format("shop", "preset=late&view=home"), 3000, "Your Shop: the dressed shopfront as hero, shelves and the Open button."),
    ("shop_tycoon", "phone", PLACE.format("shop", "preset=tycoon&view=home"), 3000, "A fully dressed late-game shopfront."),
    ("shop_stock", "phone", PLACE.format("shop", "preset=late&view=stock"), 3000, "Stocking a shelf: the price tag ruler with the going price and classmates' tags."),
    ("shop_pre", "phone", PLACE.format("shop", "preset=late&view=rush&pre=1"), 3000, "The look-over before the bell."),
    ("shop_rush", "phone", PLACE.format("shop", "preset=late&view=rush&hold=1"), 5200, "The rush: a townsperson at the counter, with ring it up, ask a little more and push your luck."),
    ("shop_haggle", "phone", PLACE.format("shop", "preset=late&view=rush&hold=1&tagx=2"), 5200,
     "A tag set too high: the customer balks, and the student can match the going price or hold firm."),
    ("shop_reveal", "phone", PLACE.format("shop", "preset=late&view=reveal&fixture=1"), 4200, "After the bell: every customer's budget as a dot, the tag charged and the best tag."),

    ("shop_row", "phone", PLACE.format("shop", "preset=late&view=row"), 3000, "Shop Row: classmates' named, dressed shopfronts."),
    # market square
    ("market_board", "desktop", PLACE.format("market", "scenario=late&alive=0"), 3000, "Market board: every good with its going price, change and sparkline."),
    ("market_lane", "desktop", PLACE.format("market", "scenario=mid&good=bread&side=sell&alive=0"), 3200, "Bread lane: stalls cheapest first, buyers keenest first, each with a face."),
("lane_shortage", "desktop", PLACE.format("market", "scenario=shortage&good=bread&alive=0&side=buy"), 3400,
     "The lesson day under the Crown's bread cap: the Shortage strip, buyers at the cap stamped Unserved, none for sale."),
    ("market_lane_phone", "phone", PLACE.format("market", "scenario=mid&good=bread&side=sell&alive=0"), 3200, "The bread lane on a phone."),
    ("market_tap", "phone", PLACE.format("market", "scenario=mid&good=bread&alive=0&click=.a2-who--buyer:nth-child(3) .a2-who__in"), 3600,
     "Pointing at a buyer: sell to them and everyone keener."),
    ("market_deal", "phone", PLACE.format("market", "scenario=mid&good=bread&alive=0&click=.a2-who--buyer:nth-child(3) .a2-who__in|.a2-cta"), 3300,
     "A deal: buyers step up, goods cross, coins arc to the purse."),
    ("market_staircase", "phone", PLACE.format("market", "scenario=mid&good=bread&alive=0&view=curves"), 3600, "The same lane as the supply and demand staircase."),
    ("market_staircase_wide", "desktop", PLACE.format("market", "scenario=mid&good=bread&alive=0&view=curves"), 3600, "The staircase at desktop size."),
    ("staircase_cap", "desktop", PLACE.format("market", "scenario=shortage&good=bread&alive=0&side=buy&view=curves"), 3800, "The capped market as curves, with the gap at the cap shaded."),
    # the town changes
    ("crier_front", "desktop", PLACE.format("crier", "day=24"), 3600, "The Crier's front page: lead story, painting, prices."),
    ("crier_phone", "phone", PLACE.format("crier", "day=24"), 3600, "The Crier on a phone."),
    ("event_festival", "phone", SHELL + "&moment=event:festival", 3200, "Event card: the Lantern Festival opens, with what it means for you."),
    ("event_drought", "phone", SHELL + "&moment=event:drought", 3200, "Event card: the wells run low."),
    ("event_decree", "phone", SHELL + "&moment=event:decree", 3200, "Event card: the Crown caps the price of bread."),
    # Pip
    ("roost_desk", "phone", PLACE.format("roost", "view=desk&life=late"), 3200, "Pip's Roost: the desk with today's letter, the forecast and the ledger of seals."),
    ("roost_chat", "phone", PLACE.format("roost", "view=chat&chat=history&life=late"), 3400, "Asking Pip: answers built from the student's own numbers."),
    ("roost_call", "phone", PLACE.format("roost", "view=call&life=late"), 3400, "Call It: today's forecast, a confidence stake and a because."),
    ("roost_right", "phone", PLACE.format("roost", "view=call&life=late&y=right"), 3400, "Yesterday's call opened: right."),
    ("roost_letter", "phone", PLACE.format("roost", "view=letter&life=late"), 3400, "Today's letter from Pip: one question on the student's own trades."),
    ("roost_ledger", "phone", PLACE.format("roost", "view=ledger&life=late"), 3400, "The ledger of seals: mastery in plain words."),
    ("shop_row_wide", "desktop", PLACE.format("shop", "preset=late&view=row"), 3000, "Shop Row at desktop size: the class's dressed shopfronts side by side."),
    ("shop_dress", "phone", PLACE.format("shop", "preset=late&view=dress"), 3200, "Dressing the shop: the pieces owned, the open spots and what each piece does."),
    ("bench", "phone", PLACE.format("workshop", "scenario=mid&wk=bench"), 3200, "The workshop bench: what a craft costs in goods and effort and what it is worth."),
    ("rankup", "phone", SHELL + "&moment=rankup", 3200, "A rank-up moment: Shopkeeper to Trader."),

    ("market_undercut", "phone", PLACE.format("market", "scenario=mid&good=bread&alive=0&beat=undercut&at=1200"), 7000,
     "The bread lane just after a classmate undercuts the student's stall."),
    ("dawn_wide", "desktop", SHELL + "&moment=dawn", 3400, "The dawn report opening on a new morning, at desktop size."),
    # mornings, rewards, other places
    ("dawn", "phone", SHELL + "&moment=dawn", 3400, "The dawn report opens on a new morning."),
    ("chest", "phone", SHELL + "&moment=chest", 3200, "The streak chest."),
    ("docks", "phone", PLACE.format("docks", "preset=mid&view=home"), 3200, "The Docks: casting into the shared harbour."),
    ("guild", "phone", PLACE.format("guild", "place=guild&room=standings"), 3200, "The Guild Hall: houses and standings."),
    ("fields", "phone", PLACE.format("workshop", "scenario=mid&wk=fields"), 3200, "Workshop and Fields: hold to work the land."),
]


def _lab_still(name: str, size: str, url: str, wait: int, doc: str):
    def fn(s: Session):
        s.open(url, wait=wait).settle(500)
        s.still()
    fn.__name__, fn.__doc__ = name, doc
    shot(size=size, account=None)(fn)


for _row in LAB_STILLS:
    _lab_still(*_row)


@shot(size="phone", account=None)
def guild_standing(s: Session):
    """The Guild Hall: rank, renown and how far to the next rank (the standing now sits in the Hall, below the errands)."""
    s.open(PLACE.format("guild", "place=guild&room=hall"), wait=3200).settle(400)
    s.js("(() => { const e = [...document.querySelectorAll('*')].find(e => e.children.length <= 2 && /more renown to/.test(e.textContent)"
         " && e.textContent.length < 80); if (e) e.scrollIntoView({ block: 'center' }); })()")
    s.wait(500)
    s.still()


@shot(size="desktop", account=None)
def shop_reveal_wide(s: Session):
    """The demand-curve reveal at desktop size, scrolled so the whole chart and Pip's question are in view."""
    s.open(PLACE.format("shop", "preset=late&view=reveal&fixture=1"), wait=4200).settle(500)
    s.js("(() => { const h = [...document.querySelectorAll('*')].find(e => e.children.length === 0 && /What each of them would have paid/.test(e.textContent));"
         " if (h) h.scrollIntoView({ block: 'start' }); })()")
    s.wait(600)
    s.still()


@shot(size="phone", account=None)
def dawn_till(s: Session):
    """Dawn report, the till card: what the shop sold overnight and who walked away."""
    s.open(SHELL + "&moment=dawn", wait=3200).settle(400)
    s.tap(".a2-moment__foot .a2-btn", wait=1900)
    s.still()


@shot(size="phone", account=None)
def shop_walkout(s: Session):
    """The rush, a walk-out: the student keeps the tag and the customer leaves. No sale."""
    s.open(PLACE.format("shop", "preset=late&view=rush&hold=1&tagx=2"), wait=5000)
    s.tap_text("Keep my tag", wait=750)          # the No sale card is brief: the next customer is already at the door
    s.still()


@shot(size="phone", account=None)
def roost_sealed(s: Session):
    """Call It, sealed: today's forecast is in until the close."""
    s.open(PLACE.format("roost", "view=call&life=late&called=1"), wait=3400).settle(300)
    s.js("(() => { const el = [...document.querySelectorAll('*')].find(e => /you called/i.test(e.textContent) && e.children.length === 0);"
         " if (el) el.scrollIntoView({ block: 'center' }); })()")
    s.wait(500)
    s.still()


@shot(size="phone", mode="frames", account=None)
def market_deal_seq(s: Session):
    """The bread lane played: point at the third buyer, sell three, buyers step up and coins arc to the purse."""
    s.open(PLACE.format("market", "scenario=mid&good=bread&alive=0"), wait=3200).settle(400)
    s.start().wait(900)
    s.mark("point").tap(".a2-who--buyer:nth-child(3) .a2-who__in", wait=1100)
    s.mark("sale").tap(".a2-cta", wait=4200)


def _letter(s: Session, upto: str):
    """Today's letter in the Roost lab, played as far as `upto`: question, feedback, again, retry or sealed."""
    s.open(PLACE.format("roost", "view=letter&letter=mcq&life=late"), wait=3400).settle(300)
    s.tap_text("Break the seal", wait=1800)
    if upto == "question":
        return
    s.tap(".a2-check__opt", nth=1, wait=600)            # a tempting wrong answer
    s.tap(".a2-check__go", wait=2600)
    if upto == "feedback":
        return
    # a wrong answer now offers "Have another go" or "Show me the answer" (with Pip's "Why not B?" note);
    # the answer has to be shown before the letter offers one more from the pile
    if s.page.get_by_text("Show me the answer", exact=False).count():
        s.tap_text("Show me the answer", wait=1600)
    s.js("[...document.querySelectorAll('button')].find(b => /One more/.test(b.innerText))?.scrollIntoView({ block: 'end' })")
    s.wait(500)
    if upto == "again":
        return
    s.tap_text("One more from the pile", wait=2200)
    if upto == "retry":
        return
    bottom = ("window.scrollBy(0, 9999); [...document.querySelectorAll('button')].find(b => /Another question|One more|Back to the desk/.test(b.innerText))"
              "?.scrollIntoView({ block: 'end' })")
    if upto in ("q2wrong", "q2note"):
        s.tap(".a2-check__opt", nth=1, wait=600)        # the second question, answered wrong
        s.tap(".a2-check__go", wait=2800)
        if upto == "q2note":            # Pip's note for the option picked: "Why not B?"
            s.js("(() => { const w = document.querySelector('.a2-check__whyhead');"
                 " if (w) w.scrollIntoView({ block: 'center' }); else { " + bottom + " } })()")
            s.wait(500)
        return
    s.tap(".a2-check__opt", nth=0, wait=600)
    s.tap(".a2-check__go", wait=2800)
    if upto == "seal":
        s.js(bottom)
        s.wait(500)


for _state, _doc in (("question", "Today's letter opened: one question written from the student's own trades this week."),
                     ("feedback", "A wrong answer marked on the spot, the right one shown, and how the rest of the class answered."),
                     ("again", "The explanation, the seal slipping a little, and one more question from the pile."),
                     ("retry", "A second question on the same skill."),
                     ("sealed", "The second answer checked."),
                     ("seal", "After the right answer: the wax seal for the skill fills a little more."),
                     ("q2wrong", "The second question answered wrong: marked on the spot."),
                     ("q2note", "The note Pip writes for that particular wrong answer: \"Why not B?\"")):
    def _fn(s: Session, _state=_state):
        _letter(s, _state)
        s.still()
    _fn.__name__, _fn.__doc__ = f"letter_{_state}", _doc
    shot(size="phone", account=None)(_fn)


_lab_still("crierp_d19", "phone", PLACE.format("crier", "day=19"), 3400, 'The Crier, day 19: "Drought! The fields crack and the grain withers."')
_lab_still("crierp_d20", "phone", PLACE.format("crier", "day=20"), 3400,
           'The Crier, day 20: "The Royal Granary decrees: bread shall not exceed its old price!"')


# ---- the instructor console, as a demo instructor of our own
INSTRUCTOR_TABS = [
    ("inst_dashboard", "dashboard", "Instructor console: the class at a glance."),
    ("inst_feed", "feed", "Instructor console: the feed of what students did and asked."),
    ("inst_interventions", "interventions", "Instructor console: interventions (festival, drought, decree) ready to stage."),
    ("inst_heatmap", "heatmap", "Instructor console: the mastery heatmap, students by learning objective."),
    ("inst_gradebook", "gradebook", "Instructor console: the gradebook, built from understanding and participation."),
    ("inst_playbook", "playbook", "Instructor console: the playbook, what to teach from this week's play."),
]


def _instructor_tab(name: str, tab: str, doc: str):
    def fn(s: Session):
        s.goto("town", wait=2600).dismiss().settle(500)
        s.tap(f'.place-tile:text-matches("^{INSTRUCTOR_LABELS.get(tab, tab)}", "i")', wait=2200, optional=True)
        s.settle(600)
        s.still()
    fn.__name__, fn.__doc__ = name, doc
    shot(size="desktop", account="demo:instructor")(fn)


INSTRUCTOR_LABELS: dict[str, str] = {"heatmap": "Mastery"}
for _row in INSTRUCTOR_TABS:
    if _row[0] != "inst_heatmap":
        _instructor_tab(*_row)


@shot(size="desktop", account="demo:instructor")
def inst_heatmap(s: Session):
    """Instructor console: the mastery heatmap, students by learning objective, scrolled so the grid fills the screen."""
    s.goto("town", wait=2600).dismiss().settle(400)
    s.tap('.place-tile:text-matches("^Mastery", "i")', wait=2200)
    s.js("(() => { const e = [...document.querySelectorAll('*')].find(e => e.children.length === 0 && /Above 70%/.test(e.textContent));"
         " if (!e) return; e.scrollIntoView({ block: 'start' }); (document.scrollingElement || document.body).scrollBy(0, -86);"
         " let p = e.parentElement; while (p) { if (p.scrollHeight > p.clientHeight + 4 && getComputedStyle(p).overflowY !== 'visible') { p.scrollBy(0, -86); break; } p = p.parentElement; } })()")
    s.settle(600)
    s.still()


@shot(size="desktop", account="demo:instructor")
def inst_brief(s: Session):
    """Instructor console: the Monday Brief previewed (the demo world previews, it never sends), opened at the
    part that names a student who needs a nudge when the week has one, else at the top."""
    s.goto("town", wait=2600).dismiss().settle(400)
    s.tap('.place-tile:text-matches("^Playbook", "i")', wait=2000)
    s.tap_text("Preview this week's brief", wait=600)
    s.wait_for('iframe[title="Monday Brief preview"]', timeout=45000)
    s.wait(1500)
    s.js("document.querySelector('iframe[title=\"Monday Brief preview\"]').scrollIntoView({ block: 'start' })")
    fr = next((f for f in s.page.frames if f != s.page.main_frame), None)
    if fr is not None:
        found = fr.evaluate("""() => { const els = [...document.querySelectorAll('h1,h2,h3,h4,p,li,td')];
            const t = els.find(e => /check in with|needs? a nudge|worth a word|worth a check/i.test(e.textContent)
                                    && !/nobody needs a nudge/i.test(e.textContent));
            if (t) { t.scrollIntoView({ block: 'center' }); return t.textContent.trim().slice(0, 80); } return null; }""")
        print("    brief nudge section:", found or "none this week (left at the top)")
        # the QA world's seeded addresses (name@agora-u.edu) are not for the film: drop the "(address)" after each name
        fr.evaluate("""() => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
            for (let n; (n = w.nextNode());) n.nodeValue = n.nodeValue.replace(/\\s*\\([^()\\s]+@[^()\\s]+\\)/g, ''); }""")
    s.wait(600)
    s.still()


@shot(size="desktop", account="demo:instructor")
def inst_thisweek(s: Session):
    """Instructor console: the dashboard's "This week" card, the half hour laid out item by item with minutes."""
    s.goto("town", wait=2600).dismiss().settle(400)
    s.tap('.place-tile:text-matches("^Dashboard", "i")', wait=2200, optional=True)
    s.wait_for('h3:text-is("This week")', timeout=30000)
    s.js("[...document.querySelectorAll('h3')].find(h => h.textContent.trim() === 'This week')?.closest('.panel')?.scrollIntoView({ block: 'center' })")
    s.settle(700)
    s.still()


@shot(size="desktop", account="wids:w6.instructor")
def inst_lesson(s: Session):
    """Instructor console: the one-click lesson "Shortage by nightfall" (a drought and a bread ceiling that take
    effect together) opened with its steps and what to watch. Nothing is launched. Shot as w6's instructor, read
    only: the demo world already has a drought running, so its preview says the drought step is skipped."""
    s.goto("town", wait=2600).dismiss().settle(400)
    s.tap('.place-tile:text-matches("^Interventions", "i")', wait=2200)
    s.wait_for('h3:text-is("Lessons")', timeout=30000)
    s.tap_text("Shortage by nightfall", wait=1200)
    s.js("[...document.querySelectorAll('*')].find(e => e.children.length === 0 && /^Shortage by nightfall$/.test(e.textContent.trim()))"
         "?.scrollIntoView({ block: 'center' })")
    s.settle(700)
    s.still()


@shot(size="desktop", account="demo:instructor")
def inst_playbook_open(s: Session):
    """Instructor console: this week's lecture playbook, with its OpenStax chapter references."""
    s.goto("town", wait=2600).dismiss().settle(400)
    s.tap('.place-tile:text-matches("^Playbook", "i")', wait=2000)
    s.tap_text("Open the playbook", wait=600)
    s.wait(9000)
    s.still()


@shot(size="desktop", account="demo:instructor")
def inst_ceiling(s: Session):
    """Instructor console: a price ceiling on bread chosen and its impact previewed. Preview only."""
    s.goto("town", wait=2600).dismiss().settle(400)
    s.tap('.place-tile:text-matches("^Interventions", "i")', wait=2000)
    s.tap_text("Legal maximum price", wait=900)
    s.page.locator("select").first.select_option(label="Bread")
    s.wait(400)
    s.tap_text("Preview impact", wait=600)
    s.wait_for(".pip-bubble", timeout=30000)
    s.wait(800)
    s.still()


@shot(size="desktop", account="demo:instructor")
def inst_brief_questions(s: Session):
    """Instructor console: the Monday Brief preview scrolled to its discussion questions."""
    s.goto("town", wait=2600).dismiss().settle(400)
    s.tap('.place-tile:text-matches("^Playbook", "i")', wait=2000)
    s.tap_text("Preview this week's brief", wait=600)
    s.wait_for('iframe[title="Monday Brief preview"]', timeout=45000)
    s.wait(1500)
    s.js("document.querySelector('iframe[title=\"Monday Brief preview\"]').scrollIntoView({ block: 'start' })")
    fr = next(f for f in s.page.frames if f != s.page.main_frame)
    heads = fr.evaluate("""() => { const hs = [...document.querySelectorAll('h1,h2,h3,h4')];
        const t = hs.find(h => /discussion|question/i.test(h.textContent));
        if (t) t.scrollIntoView({ block: 'start' }); return hs.map(h => h.textContent.trim().slice(0, 60)); }""")
    print("    brief headings:", heads)
    s.wait(700)
    s.still()


@shot(size="desktop", account="demo:instructor")
def inst_drought(s: Session):
    """Instructor console: a drought chosen and its impact previewed. Preview only; nothing is executed."""
    s.goto("town", wait=2600).dismiss().settle(400)
    s.tap('.place-tile:text-matches("^Interventions", "i")', wait=2000)       # opens on Supply shock: the drought
    s.tap_text("Preview impact", wait=600)
    s.wait_for(".pip-bubble", timeout=30000)
    s.wait(800)
    s.still()


# ---- the live demo world, as a visitor student of our own (read-only looks)
@shot(size="desktop", account="demo:student")
def demo_town(s: Session):
    """The live demo world's hub as a visitor sees it."""
    s.goto("town", wait=2600).dismiss().settle(700)
    s.still()


@shot(size="phone", account="demo:student")
def demo_shop(s: Session):
    """The visitor's own shop in the live demo world."""
    s.goto("shop", wait=2600).dismiss().settle(700)
    s.still()


# ================================================================== cli
def main() -> int:
    global BASE, API
    ap = argparse.ArgumentParser(description="Capture shots of the running app for the tour video.")
    ap.add_argument("shots", nargs="*", help="shot names (see --list)")
    ap.add_argument("--all", action="store_true", help="capture every shot tour.yaml references")
    ap.add_argument("--spec", help="a tour yaml other than tour.yaml (with --all)")
    ap.add_argument("--list", action="store_true")
    ap.add_argument("--sheet", action="store_true", help="write captures/_sheet.png and exit")
    ap.add_argument("--out", default=str(CAPTURES))
    ap.add_argument("--base", default=BASE)
    ap.add_argument("--api", default=None, help="default: the api in wids.json, else " + API)
    ap.add_argument("--wids", default=str(WIDS), help="the integration's world ids (read now, since a reseed changes them)")
    ap.add_argument("--final", action="store_true", help="write to qa/video/captures_final/ (the landing film's re-shoot)")
    ap.add_argument("--headed", action="store_true")
    ap.add_argument("--heavy", action="store_true", help="with --all: include shots that close a day or play a rush")
    a = ap.parse_args()
    wp = Path(a.wids)
    if wp.exists():
        w = json.loads(wp.read_text())
        WORLDS.update(w.get("worlds") or {})
        API = w.get("api") or API
        print(f"  worlds from {wp}: " + ", ".join(f"{k} {v['world_id'][:8]}" for k, v in WORLDS.items()))
    BASE, API = a.base.rstrip("/"), (a.api or API).rstrip("/")
    out = Path(a.out) if not a.final else OUT / "captures_final"
    out.mkdir(parents=True, exist_ok=True)
    if a.list:
        for d in SHOTS.values():
            print(f"  {d.name:<22} {d.size:<8} {d.mode:<7} {d.doc.splitlines()[0] if d.doc else ''}"
                  + (f"  [{d.heavy}]" if d.heavy else ""))
        return 0
    names = list(a.shots)
    if a.all:
        spec = load_tour(Path(a.spec) if a.spec else None)
        todo = []
        for beat in spec["beats"]:
            for sh in beat.get("shots") or []:
                for src in [sh.get("capture")] + [l.get("capture") for l in sh.get("then") or []]:
                    if src and src in SHOTS and src not in names:
                        names.append(src)
                    elif src and src not in SHOTS and src not in todo:
                        todo.append(src)
        if todo:
            print(f"  named in the spec but not written yet ({len(todo)}): {', '.join(todo)}")
    failed = 0
    if a.all and not a.heavy:
        held = [n for n in names if SHOTS[n].heavy]
        names = [n for n in names if not SHOTS[n].heavy]
        for n in held:
            print(f"  {n}: skipped, it {SHOTS[n].heavy}; name it or pass --heavy when the world is yours")
    if names:
        failed = run(names, out, headed=a.headed)
    if a.sheet or names:
        try:
            print(f"  sheet: {contact_sheet(out, names or None)}")
        except SystemExit as exc:
            print(f"  {exc}")
    if not names and not a.sheet:
        ap.print_help()
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
