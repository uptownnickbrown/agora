"""Re-shoot every picture on the landing page (frontend/public/landing/).

    backend/.venv/bin/python scripts/landing_shots.py              # every shot
    backend/.venv/bin/python scripts/landing_shots.py rush reveal  # only these
    backend/.venv/bin/python scripts/landing_shots.py --list       # the table

What it needs:
  * the Vite dev server (the Lab pages are dev-only), with its /api proxy
    pointed at a running API. AGORA_WEB picks the server (default
    http://localhost:5175);
  * that API to hold a seeded demo world, made from backend/ with
        .venv/bin/python scripts/seed_midcourse.py --week 4 --demo --suffix demo
    which gives the instructor account below (qademo.instructor) and the
    demo door. A model key on the API gives Pip a real answer to photograph.

What it touches: nothing a class would notice. Lab shots run on fixtures, with
no server. Instructor shots only read. The "visitor" shots come in through the
demo door as a landing-page visitor does (POST /demo/student makes a private
visitor who is hidden from every instructor view), ask Pip one question and
answer a few practice questions as that visitor. The visitor's morning report
is skipped on the device (a localStorage stamp), so nothing is marked as seen.

Pictures go to frontend/public/landing/shots/ (WebP), the small painted pieces
to frontend/public/landing/art/, and each picture's width and height are
written back into index.html. LOOK at every picture before committing, and
read its alt text against it: Pip's chat answer is written fresh by the model
on every run, and the Lab's fixtures change when the screens do.
"""
from __future__ import annotations

import argparse
import io
import json
import os
import re
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

from PIL import Image
from playwright.sync_api import Page, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
PAGE = ROOT / "frontend/public/landing/index.html"
OUT = ROOT / "frontend/public/landing/shots"
ART = ROOT / "frontend/public/landing/art"
ASSETS = ROOT / "frontend/public/assets"

WEB = os.environ.get("AGORA_WEB", "http://localhost:5175").rstrip("/")
API = WEB + "/api"
INSTRUCTOR = (os.environ.get("AGORA_SHOT_INSTRUCTOR", "qademo.instructor@agora-u.edu"),
              os.environ.get("AGORA_SHOT_PASSWORD", "agora-qa"))

PHONE = (390, 844)        # student screens
DESK = (1280, 800)        # the instructor console
SHOP = "/src/game/places/shop/lab.html"
MARKET = "/src/game/places/market/lab.html"
RING = "/src/game/places/ring/lab.html"
GUILD = "/src/game/places/guild/lab.html"
DOCKS = "/src/game/places/docks/lab.html"
CARAVAN = "/src/game/places/caravan/lab.html"

# The practice item the "question" shot wants, and the wrong option to tap.
# The server picks a practice item per visitor, so the script first clears the
# visitor's other items for this objective until this one is the one served.
QUESTION = {"lo": "ch3-deadweight", "prompt": "Rina values a loaf", "tap": "coins stay in town"}
# What the visitor asks Pip. The answer is the model's, from the visitor's own shop.
CHAT_QUESTION = "How do I know if my shop prices are too high?"
# A lesson on the console's Interventions tab, opened to its preview. The shot only reads: it never presses "Start this lesson".
THIS_WEEK = '.panel:has(h3:text-is("This week"))'   # the first card on the console's Dashboard tab
# The lesson pictures are taken in a world with NO drought running. In the demo world the scripted week-3 drought
# is still on, so the lesson's preview there says its drought step is skipped, which is not what the page describes.
LESSON_INSTRUCTOR = os.environ.get("AGORA_SHOT_LESSON_INSTRUCTOR", "qaw6.instructor@agora-u.edu")
LESSON = "Shortage by nightfall"                 # the one-click lesson the page's Thursday paragraph describes
LESSON_TILE = f'.panel:has(h3:text-is("Lessons")) [role="button"]:has(b:text-is("{LESSON}"))'
LESSON_OPEN = '.panel:has(h3:text-is("Lessons")) ol'

# ───────────────────────── the table ─────────────────────────
# who:      the account the shot is taken as
#           lab        nobody: a Lab fixture page, no login, no server
#           visitor    the demo door (POST /demo/student), one new visitor per run
#           instructor qademo.instructor@agora-u.edu / agora-qa, read-only (a shot's `account` names another: the lesson shots do)
#           email      the Monday Brief's own HTML (the instructor's GET digest/preview), rendered alone
# url:      path on AGORA_WEB; {wid} is the demo world's id
# viewport: CSS pixels, always shot at 2x
# steps:    what to do before the picture (see run_steps). Waits lean on class
#           names, not on wording: the game's copy is edited far more often
# clip:     None = the viewport; otherwise what to cut out (see clip_rect)
# out:      (file, width in px) for each size written. "-sm" and "-2x" files are
#           the same picture smaller and larger (index.html offers them in srcset,
#           so an ordinary screen downloads the small one and a dense one the large)
SHOTS: list[dict] = [
    # ── the frame under the headline (also the video's stand-in) ──
    dict(name="hero-town", who="visitor", url="/#/{wid}", viewport=(1440, 810),      # 16:9; the hub's side panels are cramped at 1280
         steps=[("wait_for", ".a2-map"), ("wait", 2500), ("wait_gone", ".a2-perch__bubble")], clip=None,
         out=[("hero-town-1600.webp", 1600)], quality=80),
    dict(name="hero-map", who="visitor", url="/#/{wid}", viewport=(640, 1000),      # phones: the map alone, cut to 16:9
         steps=[("wait_for", ".a2-map"), ("wait", 2500), ("wait_gone", ".a2-perch__bubble")], clip=("css169", ".a2-map", 0.48),
         out=[("hero-map-800.webp", 800)], quality=80),

    # ── every mechanic is a syllabus concept ──
    dict(name="rush", who="lab", url=SHOP + "?preset=mid&view=rush&seed=12", viewport=PHONE,
         steps=[("wait_for", ".a2-rush__who"), ("wait_for", ".a2-rush__act button"), ("wait", 900)], clip=None,
         # ^ the first customer at the counter with their choices up (after the "Open!" beat and their line). Which choices they offer depends on the build: match the alt text
         out=[("rush-sm.webp", 400), ("rush.webp", 600), ("rush-2x.webp", 780)]),
    dict(name="reveal", who="lab", url=SHOP + "?preset=mid&view=reveal&seed=12", viewport=PHONE,
         steps=[("wait_for", ".a2-reveal__cardhead"), ("wait", 3500),
                ("scroll_to", "document.querySelector('.a2-reveal__cardhead').parentElement", -13), ("wait", 900)],   # the card's title and Pip's question both in view
         clip=None, out=[("reveal-sm.webp", 400), ("reveal.webp", 600), ("reveal-2x.webp", 780)]),
    dict(name="lane", who="lab", url=MARKET + "?scenario=shortage&good=bread&alive=0&side=buy", viewport=PHONE,
         # the bread lane on the day of a price ceiling: the shortage strip, no stalls, buyers stamped "Unserved"
         # (the everyday lane, with classmates' stalls, is the `undercut` shot)
         steps=[("wait_for", ".a2-against"), ("wait", 2000)], clip=None,
         out=[("lane-sm.webp", 400), ("lane.webp", 600), ("lane-2x.webp", 780)]),
    dict(name="ring", who="lab", url=RING + "?cart=buy&at=6300&freeze=1", viewport=PHONE,
         steps=[("wait_for", ".a2-rc__dialwrap"), ("wait", 1500)], clip=None,
         out=[("ring-sm.webp", 400), ("ring.webp", 600), ("ring-2x.webp", 780)]),
    dict(name="lighthouse", who="lab", url=GUILD + "?place=guild&room=lighthouse&week=6&project=near", viewport=PHONE,
         steps=[("wait_for", ".a2-lh-paint"), ("wait", 1800),
                ("scroll_to", "document.querySelector('.a2-lh-paint')", -95), ("wait", 500)],
         clip=None, out=[("lighthouse-sm.webp", 400), ("lighthouse.webp", 600), ("lighthouse-2x.webp", 780)]),

    # ── the Monday Brief ──
    dict(name="brief-top", who="email", viewport=(700, 900), steps=[("wait", 600)],
         clip=("email", None, "What happened in your economy"),
         out=[("brief-top.webp", 1040), ("brief-top-800.webp", 800)], quality=80),
    dict(name="brief-questions", who="email", viewport=(700, 900), steps=[("wait", 600)],
         clip=("email", "Discussion questions", "Where this week's evidence came from"),
         out=[("brief-questions.webp", 1040), ("brief-questions-800.webp", 800)], quality=80),

    # ── "about half an hour a week": the console's own card for the week ──
    dict(name="thisweek", who="instructor", url="/#/{wid}", viewport=DESK,
         steps=[("wait_for", THIS_WEEK), ("wait", 900)],
         clip=("panels", ["This week"], 16), out=[("thisweek-1600.webp", 1600), ("thisweek-2x.webp", 2240)], quality=80),
    dict(name="thisweek-m", who="instructor", url="/#/{wid}", viewport=(840, 900),
         steps=[("wait_for", THIS_WEEK), ("wait", 1200)],
         clip=("panels", ["This week"], 12), out=[("thisweek-800.webp", 800)], quality=82),

    # ── one-click lessons ──
    dict(name="lesson", who="instructor", account=LESSON_INSTRUCTOR, url="/#/{wid}", viewport=DESK,
         steps=[("tab", "Interventions"), ("click", LESSON_TILE), ("wait_for", LESSON_OPEN), ("wait", 700)],
         clip=("panels", ["Lessons"], 16), out=[("lesson-1600.webp", 1600), ("lesson-2x.webp", 2240)], quality=80),

    dict(name="lesson-m", who="instructor", account=LESSON_INSTRUCTOR, url="/#/{wid}", viewport=(840, 900),      # phones get a narrower console (above its 760px breakpoint)
         steps=[("tab", "Interventions"), ("click", LESSON_TILE), ("wait_for", LESSON_OPEN), ("wait", 1500)],
         clip=("panels", ["Lessons"], 12), out=[("lesson-800.webp", 800)], quality=82),

    # ── Pip, practice and feedback (the real bank, through a demo visitor) ──
    dict(name="ledger", who="visitor", url="/#/{wid}/roost?view=ledger", viewport=PHONE,
         steps=[("wait_for", ".a2-ledger__tab"), ("click_nth", ".a2-ledger__tab", 2), ("wait", 1200)], clip=None,   # week 3's page
         out=[("ledger-sm.webp", 400), ("ledger.webp", 600), ("ledger-2x.webp", 780)]),
    dict(name="chat", who="visitor", url="/#/{wid}/roost?view=chat", viewport=(390, 1700),
         steps=[("wait_for", ".a2-pipcomposer__input"), ("wait", 1500), ("ask_pip", CHAT_QUESTION), ("wait", 1200)],
         clip=("last_exchange", 6), out=[("chat-sm.webp", 400), ("chat.webp", 600), ("chat-2x.webp", 780)]),
    dict(name="question", who="visitor", url="/#/{wid}/roost?view=letter&lo=" + QUESTION["lo"], viewport=(390, 1400),
         prepare="practice_item",
         steps=[("wait_for", ".a2-check__opt"), ("wait", 900), ("answer_wrong", QUESTION["tap"]), ("wait", 1800)],
         clip=("css", ".a2-letter__paper", 6), out=[("question-sm.webp", 400), ("question.webp", 600), ("question-2x.webp", 780)]),

    # ── assessment ──
    dict(name="heatmap", who="instructor", url="/#/{wid}", viewport=DESK,
         steps=[("tab", "Mastery"), ("wait_text", "Class average"), ("wait", 900)],
         clip=("panels", "*", 16), out=[("heatmap-1600.webp", 1600), ("heatmap-2x.webp", 2240)], quality=80),
    dict(name="heatmap-grid", who="instructor", url="/#/{wid}", viewport=DESK,
         steps=[("tab", "Mastery"), ("wait_text", "Class average"), ("wait", 900)],
         clip=("css", ".panel.grow", 14), out=[("heatmap-grid-900.webp", 900)], quality=80),
    # The gradebook is not on the page at present (the "This week" card took its place). To bring it back, restore:
    #   dict(name="gradebook", who="instructor", url="/#/{wid}", viewport=DESK,
    #   steps=[("tab", "Gradebook"), ("wait_text", "Export CSV"), ("wait", 700)],
    #   clip=("panels", ["Gradebook"], 16), out=[("gradebook-1600.webp", 1600), ("gradebook-2x.webp", 2240)], quality=80),
    #   dict(name="gradebook-m", who="instructor", url="/#/{wid}", viewport=(840, 900),
    #   steps=[("tab", "Gradebook"), ("wait_text", "Export CSV"), ("wait", 1200)],
    #   clip=("panels", ["Gradebook"], 12), out=[("gradebook-800.webp", 800)], quality=82),

    # ── why students come back ──
    dict(name="morning", who="lab", url="/?lab=shell&variant=day&moment=dawn", viewport=PHONE,
         steps=[("wait_for", ".a2-dawn-open"), ("wait", 900), ("tap", 195, 700), ("wait_gone", ".a2-dawn-open"), ("wait", 1600)],   # the first card: the till
         clip=None, out=[("morning-sm.webp", 400), ("morning.webp", 600), ("morning-2x.webp", 780)]),
    dict(name="rank", who="lab", url=GUILD + "?place=guild&renown=1140&errands=claimed", viewport=PHONE,
         steps=[("wait_for", ".a2-gh-hall__you"), ("wait", 1600)], clip=None,
         out=[("rank-sm.webp", 400), ("rank.webp", 600), ("rank-2x.webp", 780)]),
    dict(name="undercut", who="lab", url=MARKET + "?scenario=mid&good=bread&alive=0&beat=undercut&at=500", viewport=PHONE,
         steps=[("wait_for", ".a2-mdk__note"), ("wait", 1200)], clip=None,
         out=[("undercut-sm.webp", 400), ("undercut.webp", 600), ("undercut-2x.webp", 780)]),
    dict(name="dress", who="lab", url=SHOP + "?preset=mid&view=dress&coins=2600", viewport=PHONE,
         steps=[("wait_for", ".a2-dress__perks"), ("wait", 1600)], clip=None,
         out=[("dress-sm.webp", 400), ("dress.webp", 600), ("dress-2x.webp", 780)]),
    dict(name="threads", who="lab", url=GUILD + "?place=tavern&puzzle=solved&classResult=1", viewport=PHONE,
         steps=[("wait_for", ".a2-tv-actions, .a2-tv-cls"), ("wait", 1800)], clip=None,
         out=[("threads-sm.webp", 400), ("threads.webp", 600), ("threads-2x.webp", 780)]),
    dict(name="docks", who="lab", url=DOCKS + "?preset=late&view=trophy", viewport=PHONE,
         steps=[("wait_for", ".a2-dkc"), ("wait", 2200)], clip=None,
         out=[("docks-sm.webp", 400), ("docks.webp", 600), ("docks-2x.webp", 780)]),
    dict(name="caravan", who="lab", url=CARAVAN + "?who=sable&side=buys&at=open", viewport=PHONE,
         steps=[("wait_for", ".a2-cvp-body"), ("wait", 2200)], clip=None,
         out=[("caravan-sm.webp", 400), ("caravan.webp", 600), ("caravan-2x.webp", 780)]),
]

# Painted pieces the page uses: (source under public/assets, file under landing/art, width in px).
# The originals are large PNGs. These are small WebP copies, so the page stays light.
ARTWORK = [
    ("brand/agora_crest.png", "crest-112.webp", 112),
    ("pip/pip_celebrating.png", "pip-celebrating-300.webp", 300),
    ("pip/pip_branch.png", "pip-branch-720.webp", 720),
    # the seven-week arc: one painted card per event
    ("events/merchant.png", "event-merchant.webp", 600),
    ("events/merchant.png", "event-merchant-400.webp", 400),
    ("events/festival.png", "event-festival.webp", 600),
    ("events/festival.png", "event-festival-400.webp", 400),
    ("events/drought.png", "event-drought.webp", 600),
    ("events/drought.png", "event-drought-400.webp", 400),
    ("events/decree.png", "event-decree.webp", 600),
    ("events/decree.png", "event-decree-400.webp", 400),
    ("events/charter.png", "event-charter.webp", 600),
    ("events/charter.png", "event-charter-400.webp", 400),
    ("events/auction.png", "event-auction.webp", 600),
    ("events/auction.png", "event-auction-400.webp", 400),
    ("events/lighthouse_fund.png", "event-lighthouse-fund.webp", 600),
    ("events/lighthouse_fund.png", "event-lighthouse-fund-400.webp", 400),
    ("events/gray_skies.png", "event-gray-skies.webp", 600),
    ("events/gray_skies.png", "event-gray-skies-400.webp", 400),
    ("events/fishery_collapse.png", "event-fishery.webp", 600),
    ("events/fishery_collapse.png", "event-fishery-400.webp", 400),
    ("events/lighthouse_lit.png", "event-lighthouse-lit.webp", 600),
    ("events/lighthouse_lit.png", "event-lighthouse-lit-400.webp", 400),
    ("events/market_wars.png", "event-market-wars.webp", 600),
    ("events/market_wars.png", "event-market-wars-400.webp", 400),
    ("rank/wars_champion.webp", "wars-champion-200.webp", 200),
    # "every mechanic is a syllabus concept"
    ("places/market.png", "icon-market.webp", 168),
    ("goods/bread.png", "icon-bread.webp", 168),
    ("goods/glowdye.png", "icon-glowdye.webp", 168),
    ("goods/fish.png", "icon-fish.webp", 168),
    ("places/workshop.png", "icon-workshop.webp", 168),
    ("ui/lighthouse_lit.png", "icon-lighthouse.webp", 96),
    # the instructor's list, the Crier card, the trust strip
    ("places/boards.png", "icon-boards.webp", 112),
    ("places/crier.png", "icon-crier.webp", 112),
    ("ui/coin.png", "icon-coin.webp", 112),
    ("crier/masthead.png", "crier-masthead-600.webp", 600),
    ("ui/icon_book.png", "icon-book.webp", 112),
    ("ui/icon_shield.png", "icon-shield.webp", 64),
    ("ui/icon_globe.png", "icon-globe.webp", 64),
    ("recap/laurel.png", "icon-laurel.webp", 64),
]
# The social card is cut from the hero picture (1200x630, JPEG: not every scraper reads WebP).
SOCIAL = ("hero-town", "social-card.jpg")

HIDE_CSS = ".a2-hud__dev{display:none!important}"   # the playtest wrench only exists on dev servers


# ───────────────────────── plumbing ─────────────────────────
def api(path: str, token: str | None = None, body=None, method: str | None = None):
    headers = {"Content-Type": "application/json"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    data = json.dumps(body).encode() if body is not None else (b"" if method == "POST" else None)
    last: Exception | None = None
    for attempt in range(3):                       # the API may be restarting: wait and try again
        try:
            req = urllib.request.Request(API + path, data=data, headers=headers, method=method)
            with urllib.request.urlopen(req, timeout=90) as r:
                return json.load(r)
        except urllib.error.HTTPError as e:
            if e.code < 500:
                raise RuntimeError(f"{method or 'GET'} {path}: {e.code} {e.read().decode()[:200]}") from None
            last = e
        except (urllib.error.URLError, TimeoutError, json.JSONDecodeError) as e:
            last = e
        time.sleep(20)
    raise RuntimeError(f"{path}: the API did not answer ({last})")


class Session:
    """Logins, made once and only when a shot needs them."""

    def __init__(self, reuse: str | None):
        self.reuse = Path(reuse) if reuse else None
        self._visitor: dict | None = None
        self._instructors: dict[str, dict] = {}
        self._brief: str | None = None

    def visitor(self) -> dict:
        if self._visitor:
            return self._visitor
        v = None
        if self.reuse and self.reuse.exists():
            v = json.loads(self.reuse.read_text())
            try:
                api("/auth/me", v["token"])
            except RuntimeError:
                v = None
        if v is None:
            v = api("/demo/student", method="POST")
            if self.reuse:
                self.reuse.write_text(json.dumps(v))
        state = api(f"/worlds/{v['world_id']}/state", v["token"])
        v["player_id"], v["day"] = state["player"]["id"], state["world"]["day"]
        self._visitor = v
        return v

    def instructor(self, email: str | None = None) -> dict:
        email = email or INSTRUCTOR[0]
        if email not in self._instructors:
            token = api("/auth/login", body={"email": email, "password": INSTRUCTOR[1]})["token"]
            wid = api("/auth/me", token)["worlds"][0]["world_id"]
            self._instructors[email] = {"token": token, "world_id": wid}
        return self._instructors[email]

    def brief_html(self) -> str:
        if not self._brief:
            i = self.instructor()
            self._brief = api(f"/worlds/{i['world_id']}/instructor/digest/preview", i["token"])["html"]
        return self._brief


def practice_item(v: dict) -> None:
    """Make the wanted practice item the one this visitor is served next.
    The server draws from the objective's unanswered items, so answer the
    others (as this visitor, who is nobody's student) until it comes up.
    A visitor who has already answered the wanted item cannot be served it
    again for two world days: run without --reuse-visitor for a new one."""
    wid, token, lo = v["world_id"], v["token"], QUESTION["lo"]
    spare = ["ch2-scarcity", "ch2-opportunity-cost", "ch2-marginal-thinking", "ch3-equilibrium", "ch5-determinants"]
    for _ in range(10):
        q = api(f"/worlds/{wid}/tutor/check?lo={lo}", token)
        if QUESTION["prompt"] in (q.get("prompt") or ""):
            return
        if q.get("generated"):                      # the bank is spent for this visitor: the item is not coming
            break
        if q.get("kind") == "mcq":
            api(f"/worlds/{wid}/tutor/check", token, {"question_id": q["question_id"], "answer": "0"})
            continue
        for other in spare:                         # a written item was drawn: answer something else to redraw
            o = api(f"/worlds/{wid}/tutor/check?lo={other}", token)
            if o.get("kind") == "mcq" and not o.get("generated"):
                api(f"/worlds/{wid}/tutor/check", token, {"question_id": o["question_id"], "answer": "0"})
                break
        else:
            break
    raise RuntimeError(f"the practice item \"{QUESTION['prompt']}\" is not on offer to this visitor "
                       "(already answered?). Run again without --reuse-visitor")


def clear_stage(page: Page) -> None:
    """A real world may have something to announce to a device it has not met:
    an event card from the Crier, a new rank, a chest. Tap each one away (as
    this visitor, on this device) until the town is showing."""
    page.wait_for_selector(".a2-game", timeout=30_000)
    quiet = 0
    for _ in range(12):
        page.wait_for_timeout(900)
        if not page.locator(".a2-moment").count():
            quiet += 1
            if quiet >= 3:
                return
            continue
        quiet = 0
        button = page.locator(".a2-moment__foot button").first
        if button.count():
            button.click()
        else:
            page.keyboard.press("Escape")
    raise RuntimeError("something stayed on stage over the town (a moment that will not dismiss)")


def run_steps(page: Page, steps: list[tuple]) -> None:
    for step in steps:
        kind, args = step[0], step[1:]
        if kind == "wait":
            page.wait_for_timeout(args[0])
        elif kind == "wait_for":
            page.wait_for_selector(args[0], timeout=30_000)
        elif kind == "wait_text":
            page.get_by_text(args[0], exact=False).first.wait_for(timeout=30_000)
        elif kind == "wait_gone":                   # a passing thing (Pip's one-liner) has left the screen
            page.wait_for_selector(args[0], state="hidden", timeout=30_000)
            page.wait_for_timeout(600)
        elif kind == "click":
            page.locator(args[0]).first.click()
        elif kind == "click_nth":
            page.locator(args[0]).nth(args[1]).click()
        elif kind == "tap":
            page.mouse.click(args[0], args[1])
        elif kind == "tab":                         # an instructor console tab (role="tab"; a button in older builds)
            tab = page.get_by_role("tab", name=args[0], exact=True)
            page.wait_for_selector('[role="tab"], button', timeout=30_000)
            (tab if tab.count() else page.get_by_role("button", name=args[0], exact=True)).first.click()
        elif kind == "scroll_to":                   # put an element `pad` px under the top of its scroller
            page.evaluate(
                """([expr, pad]) => { const el = eval(expr); let sc = el.parentElement;
                    while (sc && !(sc.scrollHeight > sc.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(sc).overflowY))) sc = sc.parentElement;
                    if (sc) sc.scrollTop += el.getBoundingClientRect().top - sc.getBoundingClientRect().top - pad; }""",
                [args[0], args[1]])
        elif kind == "ask_pip":
            page.fill(".a2-pipcomposer__input", args[0])
            page.press(".a2-pipcomposer__input", "Enter")
            page.wait_for_selector(".a2-pipchat__prompts", timeout=120_000)   # shown once Pip has answered
            if page.locator(".a2-pipmsg.is-failed").count():
                raise RuntimeError("Pip's line was down: no answer to photograph")
        elif kind == "answer_wrong":                # tap the wanted wrong option (else the first), and send it
            wanted = page.locator(".a2-check__opt", has_text=args[0])
            (wanted.first if wanted.count() else page.locator(".a2-check__opt").first).click()
            page.wait_for_timeout(300)
            page.locator(".a2-check__go").click()
            page.wait_for_selector(".a2-check__whynot", timeout=20_000)       # Pip's note on that option
        else:
            raise ValueError(f"unknown step {kind}")


def clip_rect(page: Page, clip) -> dict | None:
    """The rectangle to cut, in page coordinates."""
    if clip is None:
        return None
    kind = clip[0]
    if kind in ("css", "union"):
        sels, pad = ([clip[1]] if kind == "css" else clip[1]), clip[2]
        js = "(sels) => sels.flatMap((s) => [...document.querySelectorAll(s)])"
    elif kind == "panels":                          # instructor console panels, by their h3 ("*" = all of them)
        sels, pad = clip[1], clip[2]
        js = """(names) => [...document.querySelectorAll('.panel')].filter((p) => names === '*' ||
                 names.includes((p.querySelector('h3')?.textContent || '').trim()))"""
    elif kind == "css169":                          # a 16:9 window across an element, centred at a fraction of its height
        return page.evaluate(
            """([sel, fy]) => { const r = document.querySelector(sel).getBoundingClientRect(), h = r.width * 9 / 16;
                const y = Math.min(Math.max(r.top, r.top + r.height * fy - h / 2), r.bottom - h);
                return { x: r.left + scrollX, y: y + scrollY, width: r.width, height: h }; }""",
            [clip[1], clip[2]])
    elif kind == "last_exchange":                   # Pip's chat: the newest question and the answer under it
        sels, pad = [], clip[1]
        js = """() => { const all = [...document.querySelectorAll('.a2-pipchat__list > .a2-pipmsg')];
                 const i = all.map((e) => e.classList.contains('a2-pipmsg--me')).lastIndexOf(true);
                 return i < 0 ? [] : all.slice(i); }"""
    elif kind == "email":                           # the brief, from one heading (or its top) to another
        return page.evaluate(
            """([from, to]) => { const card = document.querySelector('body > div > div'), c = card.getBoundingClientRect();
                const top = (t) => [...card.querySelectorAll('h1,h2,h3')].find((h) => h.textContent.trim().startsWith(t)).getBoundingClientRect().top;
                const y0 = from ? top(from) - 12 : c.top, y1 = to ? top(to) - 14 : c.bottom;
                return { x: c.left + scrollX, y: y0 + scrollY, width: c.width, height: y1 - y0 }; }""",
            [clip[1], clip[2]])
    else:
        raise ValueError(f"unknown clip {kind}")
    return page.evaluate(
        "([sels, pad]) => { const els = (" + js + """)(sels); if (!els.length) return null;
            let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
            for (const e of els) { const r = e.getBoundingClientRect(); x0 = Math.min(x0, r.left); y0 = Math.min(y0, r.top); x1 = Math.max(x1, r.right); y1 = Math.max(y1, r.bottom); }
            x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 + scrollY - pad);
            return { x: x0 + scrollX, y: y0, width: Math.min(document.documentElement.scrollWidth, x1 + pad) - x0, height: y1 + scrollY + pad - y0 }; }""",
        [sels, pad])


def save(png: bytes, outs: list[tuple[str, int]], quality: int) -> list[Path]:
    im = Image.open(io.BytesIO(png)).convert("RGB")
    written = []
    for name, width in outs:
        w = min(width, im.width)
        scaled = im if w == im.width else im.resize((w, round(im.height * w / im.width)), Image.LANCZOS)
        path = OUT / name
        scaled.save(path, "WEBP", quality=quality, method=6)
        written.append(path)
        print(f"   {name:28s} {scaled.width}x{scaled.height}  {path.stat().st_size / 1024:6.0f} KB")
    return written


def shoot(browser, session: Session, shot: dict) -> bytes:
    w, h = shot["viewport"]
    ctx = browser.new_context(viewport={"width": w, "height": h}, device_scale_factor=2)
    try:
        who, wid = shot["who"], ""
        if who == "visitor":
            v = session.visitor()
            wid = v["world_id"]
            if shot.get("prepare") == "practice_item":
                practice_item(v)
            ctx.add_init_script(
                f"localStorage.setItem('agora_token', {json.dumps(v['token'])});"
                "localStorage.setItem('agora_returning', '1');"
                f"localStorage.setItem('a2_dawn_{v['player_id']}', '{wid}:{v['day']}');")   # the morning report, skipped on this device only
        elif who == "instructor":
            i = session.instructor(shot.get("account"))
            wid = i["world_id"]
            ctx.add_init_script(f"localStorage.setItem('agora_token', {json.dumps(i['token'])});"
                                "localStorage.setItem('agora_returning', '1');")
        page = ctx.new_page()
        if who == "email":
            page.set_content(session.brief_html())
        else:
            page.goto(WEB + shot["url"].format(wid=wid))
            page.add_style_tag(content=HIDE_CSS)
            if who == "visitor":
                clear_stage(page)
        run_steps(page, shot["steps"])
        rect = clip_rect(page, shot.get("clip"))
        if shot.get("clip") is not None and not rect:
            raise RuntimeError("nothing matched the clip")
        return page.screenshot(full_page=True, clip=rect) if rect else page.screenshot()
    finally:
        ctx.close()


def sync_sizes() -> list[str]:
    """Write each picture's real width and height into index.html, so a
    re-shoot that changes a picture's shape (Pip's answer is a different
    length every time) does not leave the page reserving the wrong space."""
    html = PAGE.read_text()
    changed = []
    for f in sorted(OUT.glob("*.webp")):
        with Image.open(f) as im:
            w, h = im.size
        pat = re.compile(r'(shots/' + re.escape(f.name) + r'"\s+width=")(\d+)("\s+height=")(\d+)(")')
        for m in pat.finditer(html):
            if (int(m.group(2)), int(m.group(4))) != (w, h):
                changed.append(f"{f.name}: {m.group(2)}x{m.group(4)} -> {w}x{h}")
        html = pat.sub(lambda m: f"{m.group(1)}{w}{m.group(3)}{h}{m.group(5)}", html)
        html = re.sub(r'(shots/' + re.escape(f.name) + r' )\d+w', lambda m: f"{m.group(1)}{w}w", html)   # srcset descriptors
    PAGE.write_text(html)
    return changed


def artwork() -> None:
    ART.mkdir(parents=True, exist_ok=True)
    for src, name, width in ARTWORK:
        im = Image.open(ASSETS / src)
        cut_out = im.mode in ("RGBA", "LA", "P") and im.convert("RGBA").getextrema()[3][0] < 255
        im = im.convert("RGBA" if cut_out else "RGB")
        w = min(width, im.width)
        im = im.resize((w, round(im.height * w / im.width)), Image.LANCZOS)
        im.save(ART / name, "WEBP", quality=86 if cut_out else 70, method=6)   # paintings compress harder than cut-outs
        print(f"   art/{name:30s} {im.width}x{im.height}  {(ART / name).stat().st_size / 1024:6.0f} KB")


def social_card(png: bytes) -> None:
    im = Image.open(io.BytesIO(png)).convert("RGB")
    h = round(im.width * 630 / 1200)             # cut from the top, so the game's header stays whole
    card = im.crop((0, 0, im.width, h)).resize((1200, 630), Image.LANCZOS)
    card.save(OUT / SOCIAL[1], "JPEG", quality=72, optimize=True, progressive=True)
    print(f"   {SOCIAL[1]:28s} 1200x630  {(OUT / SOCIAL[1]).stat().st_size / 1024:6.0f} KB")


def main() -> int:
    ap = argparse.ArgumentParser(description="Re-shoot the landing page's pictures.")
    ap.add_argument("only", nargs="*", help="shot names (default: all)")
    ap.add_argument("--list", action="store_true", help="print the table and exit")
    ap.add_argument("--reuse-visitor", metavar="FILE", help="keep the demo visitor's token in FILE between runs")
    args = ap.parse_args()
    if args.list:
        for s in SHOTS:
            print(f"{s['name']:16s} {s['who']:10s} {'x'.join(map(str, s['viewport'])):9s} {s.get('url', '(digest/preview html)'):78s} clip={s.get('clip')}")
        return 0
    unknown = set(args.only) - {s["name"] for s in SHOTS} - {"art"}
    if unknown:
        print("no such shot:", ", ".join(sorted(unknown)))
        return 2
    OUT.mkdir(parents=True, exist_ok=True)
    session, failed = Session(args.reuse_visitor), []
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        for shot in SHOTS:
            if args.only and shot["name"] not in args.only:
                continue
            print(f"{shot['name']}  ({shot['who']}, {shot['viewport'][0]}x{shot['viewport'][1]})")
            png = None
            for attempt in (1, 2):                   # the dev server reloads when a source file is saved: try twice
                try:
                    png = shoot(browser, session, shot)
                    break
                except Exception as e:               # keep going: one stale selector should not cost the other pictures
                    print(f"   ! {'failed' if attempt == 2 else 'retrying'}: {str(e).splitlines()[0]}")
                    time.sleep(3)
            if png is None:
                failed.append(shot["name"])
                continue
            save(png, shot["out"], shot.get("quality", 74))
            if shot["name"] == SOCIAL[0]:
                social_card(png)
        browser.close()
    if not args.only or "art" in args.only:
        print("art")
        artwork()
    for line in sync_sizes():
        print("   index.html size updated,", line)
    files = sorted([*OUT.glob("*"), *ART.glob("*")])
    print(f"\n{len(files)} files, {sum(f.stat().st_size for f in files) / 1024:.0f} KB in landing/shots and landing/art")
    print("Look at every picture, and read each alt text in index.html against it, before committing.")
    if failed:
        print("FAILED:", ", ".join(failed))
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
