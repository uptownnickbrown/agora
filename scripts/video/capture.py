"""Scripted captures of the real app for the tour video.

  backend/.venv/bin/python scripts/video/capture.py --list
  backend/.venv/bin/python scripts/video/capture.py town_day town_festival market_sale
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

The app must already be running (frontend :5173, API :8000 in dev mode so the playtest kit
is mounted). Nothing here restarts a server. When the UI changes, fix the selectors in the
one shot that broke and re-run just that shot.
"""
from __future__ import annotations

import argparse
import base64
import json
import shutil
import sys
import time
import urllib.error
import urllib.request
from dataclasses import dataclass
from pathlib import Path

from common import CAPTURES, OUT, load_tour

BASE = "http://localhost:5173"
API = "http://localhost:8000"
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


def shot(size: str = "desktop", mode: str = "still", account: str | None = "qaw4.student03",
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


def login(account: str) -> tuple[str, str]:
    """(token, world id) for a QA account such as 'qaw4.student03'."""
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
        """Playtest kit: s.dev('scene', {'variant': 'festival'}), s.dev('preset', {'name': 'tycoon'})."""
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
# Keep each one short: get to the state, then record. Selectors live here and nowhere else.
#
# verified against the app on 2026-12-01: town_day, town_festival, town_drought, market_sale.
# The rest are written against the selectors the stage-2 integration scripts used and will need a
# pass once the screens being rebuilt settle (run one, look at `--sheet`, adjust).

def _town(s: Session, variant: str):
    s.dev("scene", {"variant": variant})
    try:
        s.goto("town", wait=2200).dismiss().settle(900)
        s.still()
    finally:
        s.dev("scene", {"variant": "clear"})


@shot(size="desktop")
def town_day(s: Session):
    """Town hub, day painting, live badges and side panels."""
    s.dev("scene", {"variant": "clear"})
    s.goto("town", wait=2200).dismiss().settle(900)
    s.still()


@shot(size="desktop")
def town_festival(s: Session):
    """Town hub repainted for the festival (staged with the playtest kit, cleared afterwards)."""
    _town(s, "festival")


@shot(size="desktop")
def town_drought(s: Session):
    """Town hub repainted for the drought."""
    _town(s, "drought")


@shot(size="phone", mode="frames")
def market_sale(s: Session):
    """Phone: Market Square lane for bread, three loaves 'sell now', buyers step forward, coins fly."""
    s.dev("grant", {"goods": {"bread": 6}})
    s.goto("market", wait=1800).dismiss()
    s.tap('[data-arrival="good-bread"]', wait=1800).settle(400)
    s.start().wait(1000)
    s.tap(".a2-dk__qb", nth=1, wait=450).tap(".a2-dk__qb", nth=1, wait=800)     # the + on the quantity
    s.mark("sale").tap(".a2-cta", wait=4500)


@shot(size="phone", mode="frames")
def market_curves(s: Session):
    """Phone: the lane's stalls and queue morph into the supply and demand staircase."""
    s.goto("market", wait=1800).dismiss()
    s.tap('[data-arrival="good-wool"]', wait=1800).settle(400)
    s.start().wait(1200)
    s.mark("morph").tap(".a2-lane__curves", wait=3200)


@shot(size="desktop")
def market_board(s: Session):
    """Market board: every good as a card with going price, change and sparkline."""
    s.goto("market", wait=2000).dismiss().settle(600)
    s.still()


@shot(size="desktop")
def market_lane(s: Session):
    """Bazaar lane for bread: sellers as stalls cheapest first, buyers queued keenest first."""
    s.goto("market", wait=1800).dismiss()
    s.tap('[data-arrival="good-bread"]', wait=2000).settle(600)
    s.still()


@shot(size="phone")
def shop_home(s: Session):
    """Your Shop: shelves with price tags, dressing, the Open the shop button."""
    s.goto("shop", wait=2000).dismiss().settle(600)
    s.still()


@shot(size="phone", mode="frames", heavy="plays a real shop rush for this student")
def shop_rush(s: Session):
    """Phone: open the shop, townsfolk walk in, ring up sales, haggle, the bell, the demand-curve reveal."""
    s.goto("shop", wait=2000).dismiss().settle(400)
    s.start().wait(700)
    s.mark("open").tap_text("Open the shop", wait=1500)
    live = ".a2-rush__ring:not([disabled]), .a2-rush__hag:not([disabled])"
    for n in range(45):
        if s.page.locator(".a2-reveal").count():
            break
        s.wait_for(live + ", .a2-reveal", timeout=9000)
        if s.page.locator(live).count() == 0 or s.page.locator(".a2-reveal").count():
            break
        hag = s.page.locator(".a2-rush__hag:not([disabled])")
        s.wait(650)
        if hag.count():
            if "haggle" not in s.marks:
                s.mark("haggle")
            s.tap(".a2-rush__hag:not([disabled])", nth=n % hag.count(), wait=500)
        else:
            s.tap(".a2-rush__ring:not([disabled])", wait=500)
    s.mark("reveal").wait(4500)


@shot(size="phone", mode="frames", account="qaw4.student05", heavy="runs a real nightly close on the world")
def dawn_report(s: Session):
    """Phone: the dawn report tap-through after a nightly close (the till, the works, price movers)."""
    s.dev("close", {"days": 1})
    s.goto("town", wait=1500)
    s.wait_for(".a2-moment", timeout=8000).settle(500)
    s.start().wait(1500)
    for n in range(6):
        if s.page.locator(".a2-moment__foot .a2-btn").count() == 0:
            break
        s.mark(f"card{n}").tap(".a2-moment__foot .a2-btn", wait=2300)


@shot(size="phone")
def roost(s: Session):
    """Pip's Roost: chat, the daily forecast, the Study."""
    s.goto("roost", wait=2200).dismiss().settle(600)
    s.still()


@shot(size="desktop")
def crier(s: Session):
    """The Crier's front page."""
    s.goto("crier", wait=2200).dismiss().settle(700)
    s.still()


@shot(size="desktop", account="qaw4.instructor")
def instructor_heatmap(s: Session):
    """Instructor console: the mastery heatmap (students by learning objective)."""
    s.open(f"/#/{s.wid}", wait=2500).settle(600)
    s.tap_text("Mastery", wait=1500)
    s.still()


@shot(size="desktop", account="qaw4.instructor")
def instructor_brief(s: Session):
    """Instructor console: Monday Brief preview."""
    s.open(f"/#/{s.wid}", wait=2500).settle(600)
    s.tap_text("Brief", wait=1800)
    s.still()


@shot(size="desktop", mode="video")
def market_board_video(s: Session):
    """Reference only: the market board scrolled in real time with Playwright's record_video (soft)."""
    s.goto("market", wait=2000).dismiss().settle(400)
    s.start()                                   # in video mode this only sets the `start` mark to cut on
    s.scroll(520, smooth=True, wait=1600).scroll(0, smooth=True, wait=1400)


@shot(size="desktop", account=None)
def lab_town_festival(s: Session):
    """Stable fallback: the fixture-driven Lab shell in the festival repaint (no API needed)."""
    s.open("/?lab=shell&variant=festival", wait=2500).settle(900)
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
    ap.add_argument("--api", default=API)
    ap.add_argument("--headed", action="store_true")
    ap.add_argument("--heavy", action="store_true", help="with --all: include shots that close a day or play a rush")
    a = ap.parse_args()
    BASE, API = a.base.rstrip("/"), a.api.rstrip("/")
    out = Path(a.out)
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
