"""The Crier v2: the town paper.

At each daily close the world prints an EDITION, one JSON document in
`crier_editions`: a lead story (a scripted beat with its painting, else the
biggest honest price mover, else a quiet-day piece), three to five short items
about things that really happened (the best rush, a shop that sold out, a new
rank, a stall that undercut the square, the fishery, the houses), the price
table in coppers, the merchants' table and a public teaser for tomorrow.

Voice: a dry, warm small-town paper. Kind, never mean. Names appear only for
game actions (a rush, a sell-out, a rank, a price chalked on a stall), never
for anything about learning: no mastery, no checks, no grades.

Everything is deterministic from the world id and the day. The composer
(`compose`) is a pure function of the gathered facts, so it is easy to test,
and it avoids the templates the previous day used so consecutive editions do
not read alike. An optional LLM pass can rewrite the lead headline and lede
OUTSIDE the close (see `polish`); the template text is the fallback and is
kept in the edition.

GETs never write: `edition_for(..., persist=False)` builds a missing edition
in memory (a world that closed days before this code existed), and only the
close, `open_edition` (a POST) and the stamp route store one.
"""
from __future__ import annotations

import json
import logging
import random
import re
import uuid
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from .. import template as T
from ..config import get_settings
from ..models import (
    CrierEdition,
    CrierPost,
    CrierStamp,
    DbTrade,
    EconEvent,
    Player,
    PlayerDayStat,
    PriceSnapshot,
    World,
    WorldDayStat,
)
from . import dawn as dawn_svc
from . import profile as profile_svc
from . import renown as renown_svc
from .common import GameError, emit

log = logging.getLogger("agora.crier")

MAX_ITEMS = 5
MIN_ITEMS = 3
TABLE_ROWS = 5            # merchants in the standings box
TRAIL_DAYS = 6            # closes in a price sparkline

# The four canned reactions. Structured only: no free text anywhere.
STAMPS: tuple[dict, ...] = (
    {"id": "cheer", "label": "Hear, hear", "hint": "I am glad of it"},
    {"id": "laugh", "label": "Ha!", "hint": "That made me smile"},
    {"id": "gasp", "label": "Well I never", "hint": "I did not see that coming"},
    {"id": "clip", "label": "Worth keeping", "hint": "Clip this for later"},
)
STAMP_IDS = {s["id"] for s in STAMPS}

MASTHEAD_TITLE = "The Agora Crier"
MOTTOS = (
    "All the news that fits the stall",
    "Printed fresh at the close of trade",
    "Read by merchants, pigeons and the occasional goat",
    "Honest ink since this morning",
    "Now with fifty percent more cobblestones",
    "The paper that rang the bell first",
    "Straight from the square, only slightly smudged",
)

_TIER_ORDER = {"raw": 0, "processed": 1, "finished": 2}

# A mover has to be real: a few coppers and a few percent, not rounding noise.
MOVER_MIN_PCT = 8.0
MOVER_MIN_COPPERS = 3
UNDERCUT_MIN_PCT = 12.0
UNDERCUT_MIN_COPPERS = 3


# =============================================================================
# the words
# =============================================================================

def _c(n: int) -> str:
    return f"{n} copper" if n == 1 else f"{n} coppers"


def _plain(text: str) -> str:
    """No em dashes in the paper, ever."""
    return (text.replace(" — ", ", ").replace("— ", ", ")
            .replace(" —", ",").replace("—", ", "))


def _first_sentence(text: str) -> str:
    return dawn_svc._first_sentence(text)


_REPORT_PREFIX = re.compile(r"^Day \d+ Market Close:\s*")

# Every template is (id, headline, text). Fields in braces are filled by
# `_fill`; a template never contains a field its facts do not supply.

LEAD_UP = (
    ("up1", "{Good} climb{s} to {close_c}",
     "Up from {prev} yesterday, and everyone in the square has an opinion about why."),
    ("up2", "{Good} {is} the toast of the square",
     "At {close_c} it is {delta_c} dearer than yesterday, and the sellers are walking a little taller."),
    ("up3", "Buyers pay {close} for {gl} and nobody blinks",
     "Yesterday it was {prev}. Today the crowd wanted more than the stalls could spare, "
     "which is how prices have always worked, even before the paper."),
    ("up4", "{Good} on the rise at {close_c}",
     "A busy day for sellers. Those with {gl} in the pack are doing sums in their heads."),
    ("up5", "Dearer {gl}, merrier sellers",
     "The price rose {delta_c} to {close}. If you have been sitting on a sack, today was a good day to be you."),
)
LEAD_DOWN = (
    ("dn1", "{Good} slip{s} to {close_c}",
     "Down from {prev}. Nobody panic. The buyers are delighted."),
    ("dn2", "{Good} takes a breather at {close_c}",
     "More came to market than the crowd could use at yesterday's {prev}, so the price came down to meet them."),
    ("dn3", "Bargains in {gl} today",
     "It closed {delta_c} under yesterday. Sellers are drinking tea and thinking thoughtfully."),
    ("dn4", "Cheaper {gl}, quieter sellers",
     "A drop of {delta_c}. Shoppers are pleased, and a few stall-keepers are reconsidering the sign."),
)
LEAD_QUIET = (
    ("q1", "A quiet day on the square",
     "{deals_line} The pigeons have taken the afternoon off."),
    ("q2", "Steady as a millstone",
     "Prices barely moved. Anyone hoping for drama is advised to check the fish market."),
    ("q3", "All calm on the cobbles",
     "{deals_line} The prices below are ones you could set a clock by."),
    ("q4", "The square holds its breath",
     "A calm close, with the crowd saving its energy for tomorrow."),
    ("q5", "Nothing to see, plenty to sell",
     "The mildest of days: steady prices, tidy counters and the smell of fresh bread from somewhere nearby."),
    ("q6", "Hush on the high street",
     "A gentle day. If you were hoping for a bargain, the town was not in the mood for one."),
)
BEAT_LEDES = (
    "The Crier has it on good authority, and the authority was standing right there.",
    "Details are still being shouted across the square.",
    "Word spread from stall to stall before the ink was dry.",
)
LEAD_MOVER_WHY = {
    "up": ("More people wanted it than there was to go around, so the price climbed until it found "
           "the buyers who wanted it most."),
    "down": ("More was on offer than the crowd wanted at the old price, so the price slid until "
             "enough buyers found it worth their while."),
}

ITEM_RUSH = (
    ("r1", "{shop} rings the bell",
     "{revenue_c} from {units_c} in one busy minute{stars_line}. The queue is still talking about it."),
    ("r2", "A minute worth framing at {shop}",
     "{who} served {units_c} and took in {revenue_c} during the rush."),
    ("r3", "The rush at {shop} was something to see",
     "{revenue_c} in sixty seconds, {units} sold{stars_line}. Onlookers called it brisk."),
    ("r4", "{shop} had the queue out the door",
     "{units} sold, {revenue_c} banked, and the awning is reported to be smug."),
)
ITEM_SELLOUT = (
    ("s1", "{shop} sells out of {gl}",
     "Every last one went before closing. The shelf is bare, the till is heavy, and {who} may like to restock."),
    ("s2", "Nothing left on the {gl} shelf at {shop}",
     "{sold} {gl} went home with happy customers. Restock early: the town has a long memory and a short supply."),
    ("s3", "Sold out at {shop}",
     "The {gl} went fast. A bare shelf is a compliment, and also an invitation."),
    ("s4", "{shop} runs dry",
     "When the last of the {gl} left, customers kept arriving. Some stood and sighed. Stock more tomorrow."),
)
ITEM_RANK = (
    ("k1", "{who} is now {a_rank}",
     "The Guild has entered it in the book, in ink and with some ceremony.{others_line}"),
    ("k2", "A new {rank} in town",
     "{who} climbed a rung today. The Guild clerk is reported to have nodded.{others_line}"),
    ("k3", "Promotion for {who}",
     "{rank} is the title now, and the sign over the door is due a fresh coat of paint.{others_line}"),
)
ITEM_UNDERCUT = (
    ("u1", "{shop} sharpens the pencil",
     "{Good} chalked at {price_c} when the square closed at {ref_c}. The other stalls noticed. So did the buyers."),
    ("u2", "A bargain at {shop}",
     "{price} coppers for {gl} when the going price was {ref}. The rest of the row is thinking hard."),
    ("u3", "{shop} drops the price on {gl}",
     "{price}, down from the {ref} the square is used to. Customers formed an orderly, hopeful line."),
)
ITEM_FISH_UP = (
    ("fu1", "The fishery is recovering",
     "The pond holds {pct} percent of what it can, and gaining. Patience is paying off."),
    ("fu2", "More fish, fewer worries",
     "The water is fuller than yesterday, {pct} percent of what it could hold. The anglers are said to be smiling."),
    ("fu3", "Good news from the Docks",
     "The fish are back in number, with the pond at {pct} percent. A little rest does wonders."),
)
ITEM_FISH_STEADY = (
    ("fs1", "The pond is holding steady",
     "{pct} percent full, give or take a minnow. The fish are watching to see what we do next."),
    ("fs2", "Calm waters at the Docks",
     "The pond sits at {pct} percent of what it can hold. Nobody has done anything silly, which is news."),
    ("fs3", "The fishery keeps its balance",
     "At {pct} percent, the fish are being caught about as fast as they are born."),
)
ITEM_FISH_DOWN = (
    ("fd1", "The fish are getting thin",
     "The pond is down to {pct} percent of what it can hold. Every fish caught today is one fewer to breed tomorrow, "
     "and nobody owns the pond, so everyone has a reason to take one more."),
    ("fd2", "Fewer fish at the Docks",
     "{pct} percent and falling. The pond belongs to everyone, which is exactly why it is easy to overfish."),
    ("fd3", "The pond is feeling the pinch",
     "Down to {pct} percent of its best. A lighter hand on the rod would help tomorrow's catch."),
)
ITEM_FISH_LOW = (
    ("fl1", "The pond is nearly empty",
     "Only {pct} percent of the fish remain. The pond needs a rest, and a rest means fewer lines in the water."),
    ("fl2", "A very quiet pond",
     "At {pct} percent, there is little left to catch. The fish recover fastest when left alone."),
)
ITEM_HOUSE_LEAD = (
    ("h1", "House {A} leads the town",
     "{A} stands {margin_c} ahead of {B}. The other houses have been seen sharpening pencils."),
    ("h2", "{A} on top, for now",
     "Out front by {margin_c}. A day is a long time in a market."),
    ("h3", "{A} holds the front of the table",
     "Ahead of {B} by {margin_c}. Everyone behind has a plan, and some of them are even good ones."),
)
ITEM_HOUSE_CLOSE = (
    ("hc1", "Houses {A} and {B} are neck and neck",
     "Only {margin_c} apart. Every sale tomorrow will count."),
    ("hc2", "{A} and {B} cannot be separated",
     "A gap of {margin_c} and a great deal of polite staring across the square."),
)
ITEM_HOUSE_TAKEN = (
    ("ht1", "{A} takes the lead",
     "{A} overtook {B} and now leads the houses by {margin_c}."),
    ("ht2", "A new front-runner among the houses",
     "{A} slipped past {B} overnight and leads by {margin_c}."),
)
ITEM_WORKS = (
    ("w1", "The workshops hummed",
     "{qty} goods came off the benches and out of the fields. The smoke over the lane was described as productive."),
    ("w2", "Busy hands at the workshops",
     "{qty} goods turned up on the shelves and in the packs of the town, and not one of them walked there."),
)
ITEM_BUSY = (
    ("b1", "{deals} deals struck in the square",
     "Goods moved, coins clinked and the ledger-keepers earned their tea."),
    ("b2", "A lively square",
     "{vol} goods changed hands across the day. The cobblestones are not complaining."),
    ("b3", "The tape was busy",
     "Plenty of coming and going at the stalls. Some of it was even on purpose."),
)
ITEM_PLAIN = (
    ("p1", "The square opened and closed on schedule",
     "The bell rang, the stalls shut and the town went home. We call that a good day."),
    ("p2", "All present and correct",
     "The Crier has checked the stalls, counted the pigeons and found nothing to alarm anyone."),
    ("p3", "Another day, another bell",
     "It rang at close and the town did what it does best: counted its coppers and went to bed."),
)
ITEM_MOVER_UP = (
    ("mu1", "{Good} edges up to {close_c}",
     "Up {delta_c} on yesterday. Sellers noticed first, buyers second."),
    ("mu2", "{Good} {is} dearer today",
     "It closed at {close}, from {prev} yesterday. The stalls are being a little smug."),
)
ITEM_MOVER_DOWN = (
    ("md1", "{Good} eases to {close_c}",
     "Down {delta_c} from yesterday. Shoppers are pleased and sellers are looking at the sky."),
    ("md2", "{Good} {is} cheaper today",
     "It closed at {close}, from {prev} yesterday. A good day to be buying."),
)
TEASER_NONE = (
    ("t1", "Tomorrow: more of the same, with luck",
     "The Crier's pigeon reports nothing scheduled. Keep an eye on the prices anyway."),
    ("t2", "Nothing scheduled for tomorrow",
     "But the market has been known to surprise people. Check the board before the doors open."),
    ("t3", "Tomorrow's weather: unpredictable",
     "Stock up on what you sell, and a little of what you eat."),
)


class _Safe(dict):
    def __missing__(self, key: str) -> str:
        return ""


def _fill(text: str, fields: dict) -> str:
    return _plain(text.format_map(_Safe(fields)).replace("  ", " ").strip())


def _pick(rng: random.Random, templates: tuple, avoid: set[str]) -> tuple:
    fresh = [t for t in templates if t[0] not in avoid]
    return rng.choice(fresh or list(templates))


def _good_fields(g: dict) -> dict:
    name = g["name"]
    plural = name.lower() in ("herbs", "garments", "tapestries", "tools")
    return {"Good": name, "good": name, "gl": name.lower(), "is": "are" if plural else "is", "s": "" if plural else "s",
            "close": g["close"], "prev": g.get("prev") or 0,
            "close_c": _c(g["close"]), "prev_c": _c(g.get("prev") or 0),
            "delta": abs(g.get("delta") or 0), "delta_c": _c(abs(g.get("delta") or 0))}


# =============================================================================
# facts: what the day actually held
# =============================================================================

async def _closed_days(db: AsyncSession, world: World) -> list[int]:
    rows = (await db.scalars(
        select(WorldDayStat.world_day).where(WorldDayStat.world_id == world.id)
        .order_by(WorldDayStat.world_day.desc()))).all()
    return list(rows)


async def _gather(db: AsyncSession, world: World, day: int) -> dict:
    """Everything the composer needs, as plain data. Read-only."""
    people = {p.id: p for p in (await db.scalars(
        select(Player).where(Player.world_id == world.id, ~Player.is_npc))).all()}
    teams = await profile_svc.teams_by_id(db, world)

    def face(pid: uuid.UUID | None) -> dict | None:
        p = people.get(pid)
        if p is None or p.is_visitor:
            return None
        ident = profile_svc.identity_view(p, teams)
        first = profile_svc.first_name(p.merchant_name)
        # An unnamed shop reads as "Maya's shop" in a sentence, not a bare "Maya's".
        label = ident["shop_name"] if p.shop_name else f"{first}'s shop"
        return {"player_id": ident["player_id"], "name": first,
                "shop_name": ident["shop_name"], "shop": label, "portrait": ident["portrait"],
                "rank": ident["rank"], "house": ident["house"]}

    # prices: the day's closes with the days before for a trail
    snaps = (await db.scalars(
        select(PriceSnapshot).where(
            PriceSnapshot.world_id == world.id,
            PriceSnapshot.world_day <= day,
            PriceSnapshot.world_day > day - 40,
            PriceSnapshot.close.is_not(None)).order_by(PriceSnapshot.world_day))).all()
    by_good: dict[str, list[PriceSnapshot]] = {}
    for s in snaps:
        by_good.setdefault(s.good_id, []).append(s)
    prices = []
    for gid, rows in by_good.items():
        good = T.GOODS.get(gid)
        today = rows[-1] if rows[-1].world_day == day else None
        if good is None or today is None:
            continue
        before = rows[:-1]
        prev = before[-1].close if before else None
        delta = (today.close - prev) if prev is not None else 0
        prices.append({
            "good": gid, "name": good.name, "tier": good.tier, "close": int(today.close),
            "prev": prev, "delta": delta,
            "pct": round(100.0 * delta / prev, 1) if prev else 0.0,
            "dir": "up" if delta > 0 else "down" if delta < 0 else "flat",
            "volume": int(today.volume or 0),
            "trail": [int(r.close) for r in rows[-TRAIL_DAYS:]],
        })
    prices.sort(key=lambda r: (_TIER_ORDER.get(r["tier"], 9), r["name"]))

    # the day's events
    events = (await db.execute(
        select(EconEvent.kind, EconEvent.actor_player_id, EconEvent.payload).where(
            EconEvent.world_id == world.id, EconEvent.world_day == day,
            EconEvent.kind.in_(("rush_finished", "shop_sale", "renown", "order_placed",
                                "production"))))).all()
    rushes, sellouts, rankups, undercuts, produced = [], [], [], [], 0
    prev_close = {r["good"]: r["prev"] for r in prices if r["prev"]}
    for kind, actor, payload in events:
        payload = payload or {}
        if kind == "rush_finished":
            rev = int(payload.get("revenue") or 0)
            if rev > 0 and face(actor):
                rushes.append({"who": face(actor), "revenue": rev,
                               "units": int(payload.get("units") or 0),
                               "stars": int(payload.get("stars") or 0)})
        elif kind == "shop_sale" and payload.get("via") == "overnight":
            if payload.get("sold_out") and int(payload.get("qty") or 0) > 0 and face(actor):
                sellouts.append({"who": face(actor), "good": payload.get("good"),
                                 "sold": int(payload.get("qty") or 0),
                                 "price": int(payload.get("price") or 0)})
        elif kind == "renown" and payload.get("rank_up"):
            if face(actor):
                rankups.append({"who": face(actor), "rank_id": payload["rank_up"]})
        elif kind == "order_placed" and payload.get("side") == "sell":
            good, price = payload.get("good"), payload.get("price")
            ref = prev_close.get(good)
            if ref and price and face(actor) and good in T.GOODS:
                gap = ref - int(price)
                if gap >= UNDERCUT_MIN_COPPERS and 100.0 * gap / ref >= UNDERCUT_MIN_PCT:
                    undercuts.append({"who": face(actor), "good": good, "price": int(price),
                                      "ref": int(ref), "pct": 100.0 * gap / ref})
        elif kind == "production":
            produced += int(payload.get("qty") or 0)

    deals = await db.scalar(select(func.count()).select_from(DbTrade).where(
        DbTrade.world_id == world.id, DbTrade.world_day == day)) or 0
    volume = sum(r["volume"] for r in prices)

    # scripted beats: the instructor's and the game's own announcements
    posts = (await db.scalars(
        select(CrierPost).where(CrierPost.world_id == world.id, CrierPost.world_day == day,
                                CrierPost.kind.in_(("event", "news"))))).all()
    posts = sorted(posts, key=dawn_svc._lead_key)
    beat = None
    if posts:
        p = posts[0]
        beat = {"title": p.title, "body": p.body or "", "kind": p.kind,
                "art": dawn_svc.event_art(p.title)}

    # fishery gauge
    ws = {r.world_day: r for r in (await db.scalars(
        select(WorldDayStat).where(WorldDayStat.world_id == world.id,
                                   WorldDayStat.world_day.in_((day, day - 1))))).all()}
    cap = int((world.config or {}).get("fish_capacity", T.BALANCE["fish_capacity"]))
    fishery = None
    if day in ws:
        stock = int(ws[day].fish_stock)
        before = int(ws[day - 1].fish_stock) if (day - 1) in ws else stock
        fishery = {"stock": stock, "capacity": cap, "pct": max(0, min(100, round(100 * stock / max(1, cap)))),
                   "delta_pct": round(100 * (stock - before) / max(1, cap), 1)}

    # the merchants' table and the houses, from the day-stat projection
    stat_rows = (await db.execute(
        select(PlayerDayStat.player_id, PlayerDayStat.world_day, PlayerDayStat.net_worth).where(
            PlayerDayStat.world_id == world.id, PlayerDayStat.world_day.in_((day, day - 1))))).all()
    humans = {pid: p for pid, p in people.items() if not p.is_visitor}
    now = {pid: int(w) for pid, d, w in stat_rows if d == day and pid in humans}
    prev = {pid: int(w) for pid, d, w in stat_rows if d == day - 1 and pid in humans}

    def order(worths: dict) -> list:
        return sorted(worths, key=lambda pid: (-worths[pid], humans[pid].merchant_name, str(pid)))

    now_order, prev_order = order(now), order(prev)
    merchants = []
    for i, pid in enumerate(now_order[:TABLE_ROWS]):
        ppos = prev_order.index(pid) + 1 if pid in prev else None
        merchants.append({**face(pid), "pos": i + 1, "prev_pos": ppos,
                          "move": (ppos - (i + 1)) if ppos else 0, "net_worth": now[pid]})

    def house_totals(worths: dict) -> dict:
        out: dict = {}
        for pid, w in worths.items():
            tid = humans[pid].team_id
            if tid in teams:
                out[tid] = out.get(tid, 0) + w
        return out

    def house_order(tot: dict) -> list:
        return sorted(tot, key=lambda tid: (-tot[tid], teams[tid].name))

    h_now, h_prev = house_totals(now), house_totals(prev)
    h_now_order, h_prev_order = house_order(h_now), house_order(h_prev)
    houses = [{**profile_svc.house_view(teams[tid]), "pos": i + 1,
               "prev_pos": (h_prev_order.index(tid) + 1) if tid in h_prev else None,
               "net_worth": h_now[tid]} for i, tid in enumerate(h_now_order)]

    return {
        "day": day, "prices": prices, "rushes": rushes, "sellouts": sellouts,
        "rankups": rankups, "undercuts": undercuts, "produced": produced,
        "deals": int(deals), "volume": int(volume), "beat": beat, "fishery": fishery,
        "merchants": merchants, "of": len(now_order), "houses": houses,
        "had_stats": bool(now),
    }


# =============================================================================
# the composer (pure)
# =============================================================================

def _rng(seed: str, slot: str) -> random.Random:
    return random.Random(f"crier:{seed}:{slot}")


def _lead(facts: dict, seed: str, avoid: set[str]) -> tuple[dict, dict]:
    """(lead story, the mover it used or None)."""
    prices = facts["prices"]
    movers = [p for p in prices if p["prev"] and abs(p["delta"]) >= MOVER_MIN_COPPERS
              and abs(p["pct"]) >= MOVER_MIN_PCT]
    movers.sort(key=lambda p: (-abs(p["pct"]), p["name"]))
    mover = movers[0] if movers else None
    deals_line = (f"{facts['deals']} deals struck, {facts['volume']} goods moved and not a single scandal."
                  if facts["deals"] else "Hardly a deal was struck, and the square kept its own counsel.")

    beat = facts["beat"]
    if beat:
        title = _REPORT_PREFIX.sub("", beat["title"]).strip().rstrip(".") or "News from the square"
        body = (beat["body"] or "").strip()
        paras = [p.strip() for p in re.split(r"\n\s*\n|\n", body) if p.strip()][:3]
        lede = (_plain(_first_sentence(paras[0])) if paras
                else _rng(seed, "beat").choice(BEAT_LEDES))
        rest = paras[1:] if len(paras) > 1 else []
        if paras and len(paras[0]) > len(lede) + 3:
            rest = [paras[0][len(lede):].strip(), *rest]
        rest = [_plain(r) for r in rest if r]
        if mover:
            rest.append(f"Meanwhile {mover['name'].lower()} closed at {_c(mover['close'])}, "
                        f"{'up' if mover['delta'] > 0 else 'down'} {_c(abs(mover['delta']))} on the day.")
        return ({"kind": "beat", "headline": _plain(title), "lede": lede, "body": rest[:3],
                 "art": beat["art"], "good": None, "tpl": "beat", "scripted": True}, mover)

    if mover:
        up = mover["delta"] > 0
        tid, h, l = _pick(_rng(seed, "lead"), LEAD_UP if up else LEAD_DOWN, avoid)
        f = _good_fields(mover)
        paras = [f"The square closed {mover['name'].lower()} at {_c(mover['close'])}, "
                 f"{'up' if up else 'down'} from {_c(mover['prev'])} yesterday."
                 + (f" {mover['volume']} goods changed hands." if mover["volume"] else ""),
                 LEAD_MOVER_WHY["up" if up else "down"]]
        return ({"kind": "mover", "headline": _fill(h, f), "lede": _fill(l, f), "body": paras,
                 "art": None, "good": mover["good"], "tpl": tid, "scripted": False}, mover)

    tid, h, l = _pick(_rng(seed, "lead"), LEAD_QUIET, avoid)
    f = {"deals_line": deals_line}
    body = []
    busiest = max(prices, key=lambda p: (p["volume"], p["name"]), default=None)
    if busiest and busiest["volume"]:
        body.append(f"{busiest['name']} was the busiest good, with {busiest['volume']} changing hands "
                    f"and a close at {_c(busiest['close'])}.")
    body.append("The day's prices are in the table below, for those who like their quiet in numbers.")
    return ({"kind": "quiet", "headline": _fill(h, f), "lede": _fill(l, f), "body": body,
             "art": None, "good": busiest["good"] if busiest else None, "tpl": tid,
             "scripted": False}, None)


def _article(word: str) -> str:
    return f"an {word}" if word[:1].lower() in "aeiou" else f"a {word}"


def _item(kind: str, tid: str, headline: str, text: str, *, who: dict | None = None,
          good: str | None = None, art: str | None = None) -> dict:
    return {"kind": kind, "headline": headline, "text": text, "who": who, "good": good,
            "art": art, "tpl": tid}


def _candidates(facts: dict, seed: str, avoid: set[str], lead_mover: dict | None,
                lead: dict) -> list[tuple[int, dict]]:
    """(score, item) for everything worth printing. Higher is bigger news."""
    out: list[tuple[int, dict]] = []

    def rng(slot: str) -> random.Random:
        return _rng(seed, slot)

    if facts["rushes"]:
        best = max(facts["rushes"], key=lambda r: (r["revenue"], r["units"], r["who"]["player_id"]))
        tid, h, t = _pick(rng("rush"), ITEM_RUSH, avoid)
        f = {"shop": best["who"]["shop"], "who": best["who"]["name"],
             "revenue_c": _c(best["revenue"]), "units": best["units"],
             "units_c": f"{best['units']} customer" + ("" if best["units"] == 1 else "s"),
             "stars_line": (f", with {best['stars']} star" + ("" if best["stars"] == 1 else "s")
                            + " on the board") if best["stars"] else ""}
        out.append((70, _item("rush", tid, _fill(h, f), _fill(t, f), who=best["who"])))

    if facts["rankups"]:
        first = facts["rankups"][0]
        rank = next((r for r in renown_svc.RANKS if r.id == first["rank_id"]), None)
        if rank:
            tid, h, t = _pick(rng("rank"), ITEM_RANK, avoid)
            more = len(facts["rankups"]) - 1
            f = {"who": first["who"]["name"], "rank": rank.name, "a_rank": _article(rank.name),
                 "others_line": (f" {more} other{'s' if more != 1 else ''} moved up too."
                                 if more else "")}
            out.append((85, _item("rank", tid, _fill(h, f), _fill(t, f), who=first["who"])))

    if facts["sellouts"]:
        best = max(facts["sellouts"], key=lambda s: (s["sold"] * s["price"], s["who"]["player_id"]))
        good = T.GOODS.get(best["good"])
        if good:
            tid, h, t = _pick(rng("sellout"), ITEM_SELLOUT, avoid)
            f = {"shop": best["who"]["shop"], "who": best["who"]["name"],
                 "gl": good.name.lower(), "sold": best["sold"]}
            out.append((60, _item("sellout", tid, _fill(h, f), _fill(t, f),
                                  who=best["who"], good=best["good"])))

    if facts["undercuts"]:
        best = max(facts["undercuts"], key=lambda u: (u["pct"], u["who"]["player_id"]))
        good = T.GOODS[best["good"]]
        tid, h, t = _pick(rng("undercut"), ITEM_UNDERCUT, avoid)
        f = {"shop": best["who"]["shop"], "Good": good.name, "gl": good.name.lower(),
             "price": best["price"], "price_c": _c(best["price"]), "ref": best["ref"],
             "ref_c": _c(best["ref"])}
        out.append((65, _item("undercut", tid, _fill(h, f), _fill(t, f), who=best["who"],
                              good=best["good"])))

    fish = facts["fishery"]
    if fish:
        d = fish["delta_pct"]
        if fish["pct"] < 30:
            pool, score = ITEM_FISH_LOW, 78
        elif d <= -1.5:
            pool, score = ITEM_FISH_DOWN, 76
        elif d >= 1.5:
            pool, score = ITEM_FISH_UP, 58
        else:
            pool, score = ITEM_FISH_STEADY, 35
        tid, h, t = _pick(rng("fish"), pool, avoid)
        f = {"pct": fish["pct"]}
        out.append((score, _item("fishery", tid, _fill(h, f), _fill(t, f), good="fish",
                                 art="scenes/docks_water")))

    houses = facts["houses"]
    if len(houses) >= 2 and houses[0]["net_worth"] > 0:
        a, b = houses[0], houses[1]
        margin = a["net_worth"] - b["net_worth"]
        f = {"A": a["short"], "B": b["short"], "margin": margin, "margin_c": _c(margin)}
        took = a["prev_pos"] is not None and a["prev_pos"] != 1
        close_race = margin * 100 <= a["net_worth"] * 3
        if took:
            pool, score = ITEM_HOUSE_TAKEN, 74
        elif close_race:
            pool, score = ITEM_HOUSE_CLOSE, 66
        else:
            pool, score = ITEM_HOUSE_LEAD, 52
        tid, h, t = _pick(rng("house"), pool, avoid)
        out.append((score, _item("houses", tid, _fill(h, f), _fill(t, f))))

    if lead_mover and lead["kind"] == "beat":
        up = lead_mover["delta"] > 0
        tid, h, t = _pick(rng("mover"), ITEM_MOVER_UP if up else ITEM_MOVER_DOWN, avoid)
        f = _good_fields(lead_mover)
        out.append((68, _item("mover", tid, _fill(h, f), _fill(t, f), good=lead_mover["good"])))

    if facts["produced"] > 0:
        tid, h, t = _pick(rng("works"), ITEM_WORKS, avoid)
        out.append((30, _item("works", tid, _fill(h, {"qty": facts["produced"]}),
                              _fill(t, {"qty": facts["produced"]}))))
    if facts["deals"] > 0:
        tid, h, t = _pick(rng("busy"), ITEM_BUSY, avoid)
        f = {"deals": facts["deals"], "vol": facts["volume"]}
        out.append((20, _item("busy", tid, _fill(h, f), _fill(t, f))))
    return out


def _teaser(facts: dict, seed: str, avoid: set[str], real: dict | None) -> dict | None:
    if real:
        return {**real, "tpl": "real"}
    tid, title, detail = _pick(_rng(seed, "teaser"), TEASER_NONE, avoid)
    return {"kind": "none", "title": title, "detail": detail, "art": None, "in_days": 1, "tpl": tid}


def compose(facts: dict, *, seed: str, day: int, week: int, prev_tpl: set[str] | None = None,
            teaser: dict | None | bool = False) -> dict:
    """The edition document for one day. Pure: same facts and seed, same paper.
    `teaser` is the real public beat (dict), None for "none scheduled", or
    False to leave the teaser out (a back-dated edition)."""
    avoid = set(prev_tpl or ())
    lead, lead_mover = _lead(facts, seed, avoid)
    cands = _candidates(facts, seed, avoid, lead_mover, lead)
    jitter = _rng(seed, "jitter")
    cands = [(s + jitter.randint(0, 9), it) for s, it in cands]
    cands.sort(key=lambda c: (-c[0], c[1]["kind"]))
    items: list[dict] = []
    seen_kinds: set[str] = set()
    for _, it in cands:
        if it["kind"] in seen_kinds:
            continue
        seen_kinds.add(it["kind"])
        items.append(it)
        if len(items) == MAX_ITEMS:
            break
    # A very quiet day still gets a full column.
    if len(items) < MIN_ITEMS:
        pool = [t for t in ITEM_PLAIN if t[0] not in avoid] or list(ITEM_PLAIN)
        for tid, h, t in pool:
            if len(items) >= MIN_ITEMS:
                break
            items.append(_item("plain", tid, h, t))
    for i, it in enumerate(items, start=1):
        it["id"] = f"i{i}"

    tpl = {"lead": lead["tpl"], **{it["id"]: it["tpl"] for it in items}}
    out_teaser = None if teaser is False else _teaser(facts, seed, avoid, teaser)
    if out_teaser:
        tpl["teaser"] = out_teaser.pop("tpl")

    mrng = _rng(seed, "motto")
    lead = {k: v for k, v in lead.items() if k not in ("tpl",)}
    lead["id"] = "lead"
    lead["template"] = {"headline": lead["headline"], "lede": lead["lede"]}
    lead["polished"] = False
    for it in items:
        it.pop("tpl", None)

    return {
        "v": 2, "day": day, "week": week, "no": day,
        "dateline": f"Market Day {day}, Week {week}",
        "masthead": {"title": MASTHEAD_TITLE, "motto": mrng.choice(MOTTOS), "price_line": "One copper, or free to the curious"},
        "lead": lead,
        "items": items,
        "prices": facts["prices"],
        "fishery": facts["fishery"],
        "standings": {"merchants": facts["merchants"], "of": facts["of"], "houses": facts["houses"]},
        "teaser": out_teaser,
        "tpl": tpl,
    }


# =============================================================================
# building, storing, reading
# =============================================================================

def _week_of(world: World, day: int) -> int:
    return max(1, min(7, day // T.DAYS_PER_WEEK + 1)) if day < world.world_day else int(world.current_week or 1)


async def _prev_tpl(db: AsyncSession, world: World, day: int) -> set[str]:
    prev = await db.scalar(select(CrierEdition).where(
        CrierEdition.world_id == world.id, CrierEdition.world_day == day - 1))
    return set(((prev.data or {}).get("tpl") or {}).values()) if prev else set()


async def build_edition(db: AsyncSession, world: World, day: int, *, week: int | None = None,
                        with_teaser: bool = True) -> dict:
    facts = await _gather(db, world, day)
    real = await dawn_svc.teaser(db, world) if with_teaser else False
    seed = f"{world.id}:{day}"
    return compose(facts, seed=seed, day=day, week=week or _week_of(world, day),
                   prev_tpl=await _prev_tpl(db, world, day), teaser=real)


async def build_edition_safe(db: AsyncSession, world: World, day: int, week: int | None = None) -> None:
    """The close's hook. The paper must never stop the close."""
    try:
        existing = await db.scalar(select(CrierEdition.id).where(
            CrierEdition.world_id == world.id, CrierEdition.world_day == day))
        if existing:
            return
        data = await build_edition(db, world, day, week=week)
        db.add(CrierEdition(world_id=world.id, world_day=day, data=data))
        await db.flush()
    except Exception:  # pragma: no cover - defensive
        log.exception("crier: could not print the edition for day %s", day)


async def edition_row(db: AsyncSession, world: World, day: int) -> CrierEdition | None:
    return await db.scalar(select(CrierEdition).where(
        CrierEdition.world_id == world.id, CrierEdition.world_day == day))


async def edition_data(db: AsyncSession, world: World, day: int, *, persist: bool = False
                       ) -> tuple[dict | None, CrierEdition | None]:
    """The edition for `day`: stored, or (for a day that closed before this
    code existed) built now. Not stored unless `persist`."""
    row = await edition_row(db, world, day)
    if row is not None:
        return row.data, row
    closed = await db.scalar(select(WorldDayStat.id).where(
        WorldDayStat.world_id == world.id, WorldDayStat.world_day == day))
    if closed is None:
        return None, None
    data = await build_edition(db, world, day, with_teaser=False)
    if not persist:
        return data, None
    row = CrierEdition(world_id=world.id, world_day=day, data=data)
    db.add(row)
    await db.flush()
    return data, row


def item_ids(data: dict) -> list[str]:
    return ["lead", *[it["id"] for it in data.get("items", [])]]


async def stamp_view(db: AsyncSession, world: World, day: int, player: Player | None) -> dict:
    rows = (await db.execute(
        select(CrierStamp.item, CrierStamp.stamp, CrierStamp.player_id).where(
            CrierStamp.world_id == world.id, CrierStamp.world_day == day))).all()
    by_item: dict[str, dict] = {}
    for item, stamp, pid in rows:
        e = by_item.setdefault(item, {"counts": {s["id"]: 0 for s in STAMPS}, "total": 0, "mine": None})
        e["counts"][stamp] = e["counts"].get(stamp, 0) + 1
        e["total"] += 1
        if player is not None and pid == player.id:
            e["mine"] = stamp
    return by_item


async def _you(db: AsyncSession, world: World, day: int, player: Player) -> dict | None:
    """Where the reader stands in the merchants' table that day."""
    if player.is_visitor or player.is_npc:
        return None
    rows = (await db.execute(
        select(PlayerDayStat.player_id, PlayerDayStat.net_worth)
        .join(Player, Player.id == PlayerDayStat.player_id)
        .where(PlayerDayStat.world_id == world.id, PlayerDayStat.world_day == day,
               ~Player.is_npc, ~Player.is_visitor))).all()
    worth = {pid: int(w) for pid, w in rows}
    if player.id not in worth:
        return None
    names = {pid: n for pid, n in (await db.execute(
        select(Player.id, Player.merchant_name).where(Player.id.in_(worth)))).all()}
    ordered = sorted(worth, key=lambda pid: (-worth[pid], names.get(pid, ""), str(pid)))
    return {"pos": ordered.index(player.id) + 1, "of": len(ordered), "net_worth": worth[player.id]}


async def view(db: AsyncSession, world: World, day: int, player: Player,
               data: dict | None = None) -> dict | None:
    """The edition as a reader sees it: the document plus public stamp counts,
    the reader's own stamp, where they stand, and the neighbours."""
    if data is None:
        data, _ = await edition_data(db, world, day, persist=False)
    if data is None:
        return None
    days = await _closed_days(db, world)
    older = [d for d in days if d < day]
    newer = [d for d in days if d > day]
    out = {k: v for k, v in data.items() if k != "tpl"}
    standings = dict(out["standings"])
    standings["merchants"] = [{**m, "you": m["player_id"] == str(player.id)}
                              for m in standings.get("merchants", [])]
    standings["you"] = None if any(m["you"] for m in standings["merchants"]) else await _you(db, world, day, player)
    out["standings"] = standings
    out["stamps"] = {"kinds": list(STAMPS), "by_item": await stamp_view(db, world, day, player)}
    out["nav"] = {"prev": older[0] if older else None, "next": min(newer) if newer else None,
                  "latest": days[0] if days else day}
    out["polished"] = bool(data["lead"].get("polished"))
    return out


async def summaries(db: AsyncSession, world: World, limit: int) -> list[dict]:
    """Newest-first cover lines for the stack of earlier editions."""
    days = (await _closed_days(db, world))[:limit]
    if not days:
        return []
    stored = {r.world_day: r.data for r in (await db.scalars(
        select(CrierEdition).where(CrierEdition.world_id == world.id,
                                   CrierEdition.world_day.in_(days)))).all()}
    totals = dict((await db.execute(
        select(CrierStamp.world_day, func.count()).where(
            CrierStamp.world_id == world.id, CrierStamp.world_day.in_(days))
        .group_by(CrierStamp.world_day))).all())
    out = []
    for d in days:
        data = stored.get(d)
        if data is None:
            data = await build_edition(db, world, d, with_teaser=False)
        lead = data["lead"]
        out.append({"day": d, "no": data.get("no", d), "week": data.get("week"),
                    "dateline": data.get("dateline"), "headline": lead["headline"],
                    "lede": lead["lede"], "kind": lead["kind"], "art": lead.get("art"),
                    "good": lead.get("good"), "items": len(data.get("items", [])),
                    "stamps": int(totals.get(d, 0))})
    return out


# =============================================================================
# stamps
# =============================================================================

async def set_stamp(db: AsyncSession, world: World, player: Player, day: int, item: str,
                    stamp: str) -> dict:
    """Press a stamp. One per student per item: a different stamp replaces your
    old one, the same stamp again lifts it. Returns that item's public tally."""
    if stamp not in STAMP_IDS:
        raise GameError("That stamp is not in the box.")
    data, row = await edition_data(db, world, day, persist=True)
    if data is None:
        raise GameError("There is no edition for that day.")
    if item not in item_ids(data):
        raise GameError("That story is not in this edition.")
    mine = await db.scalar(select(CrierStamp).where(
        CrierStamp.world_id == world.id, CrierStamp.world_day == day,
        CrierStamp.item == item, CrierStamp.player_id == player.id))
    removed = False
    if mine is not None and mine.stamp == stamp:
        await db.delete(mine)
        removed = True
    elif mine is not None:
        mine.stamp = stamp
    else:
        db.add(CrierStamp(world_id=world.id, world_day=day, item=item, player_id=player.id,
                          stamp=stamp))
    await db.flush()
    await emit(db, world, "crier_stamp", {"day": day, "item": item, "stamp": stamp,
                                          "removed": removed}, actor=player.id)
    tally = (await stamp_view(db, world, day, player)).get(
        item, {"counts": {s["id"]: 0 for s in STAMPS}, "total": 0, "mine": None})
    return {"day": day, "item": item, "stamp": None if removed else stamp, "removed": removed,
            **tally}


async def open_edition(db: AsyncSession, world: World, day: int) -> dict | None:
    """Store a back-dated edition so it stays the same paper from now on."""
    data, _ = await edition_data(db, world, day, persist=True)
    return data


# =============================================================================
# optional LLM polish of the lead (never inside the close)
# =============================================================================

POLISH_SYSTEM = (
    "You are the editor of a tiny, warm, dry-witted town newspaper inside a classroom game about a "
    "market economy. Rewrite the HEADLINE and LEDE of the lead story so it reads like a small-town "
    "paper at its best: plain words, a little wit, kind and never mean. Keep every fact, number and "
    "name exactly as given and add no new facts. No em dashes, no jargon, no emoji. The headline is "
    "at most 9 words. The lede is one or two short sentences, at most 220 characters. Reply with JSON "
    'only: {"headline": "...", "lede": "..."}'
)
_NUM = re.compile(r"\d+")


def _llm_client():
    """The Anthropic client or None. A seam the tests replace."""
    from ..pedagogy import tutor
    return tutor._client()


def _parse_polish(text: str, lead: dict) -> dict | None:
    m = re.search(r"\{.*\}", text or "", re.S)
    if not m:
        return None
    try:
        obj = json.loads(m.group(0))
    except ValueError:
        return None
    head, lede = obj.get("headline"), obj.get("lede")
    if not isinstance(head, str) or not isinstance(lede, str):
        return None
    head, lede = _plain(head.strip().strip('"')), _plain(lede.strip())
    if not (4 <= len(head) <= 90) or not (10 <= len(lede) <= 260):
        return None
    # Facts survive: every number of the template is still in the rewrite.
    old = set(_NUM.findall(lead["template"]["headline"] + " " + lead["template"]["lede"]))
    if not old <= set(_NUM.findall(head + " " + lede)):
        return None
    return {"headline": head, "lede": lede}


async def polish(db: AsyncSession, world: World, day: int) -> bool:
    """Rewrite the lead headline and lede once. True if the edition changed.
    No key, no budget or any failure leaves the template text in place."""
    from ..pedagogy import tutor

    row = await edition_row(db, world, day)
    if row is None or row.polished:
        return False
    client = _llm_client()
    if client is None or tutor._budget_remaining(world) <= 0:
        return False
    lead = row.data["lead"]
    facts = {"headline": lead["template"]["headline"], "lede": lead["template"]["lede"],
             "body": lead.get("body", [])}
    try:
        response = await client.messages.create(
            model=get_settings().model_classify, max_tokens=300,
            system=[{"type": "text", "text": POLISH_SYSTEM, "cache_control": {"type": "ephemeral"}}],
            messages=[{"role": "user", "content": json.dumps(facts)}])
        tutor._record_usage(world, response.usage.input_tokens + response.usage.output_tokens)
        text = next((b.text for b in response.content if b.type == "text"), "")
    except Exception:
        log.warning("crier: polish failed for day %s", day, exc_info=True)
        return False
    parsed = _parse_polish(text, lead)
    if parsed is None:
        return False
    row.data = {**row.data, "lead": {**lead, **parsed, "polished": True}}
    row.polished = True
    await db.flush()
    return True


async def polish_in_background(world_id: uuid.UUID, day: int) -> None:
    """For FastAPI BackgroundTasks: its own session, after the response."""
    from .. import deps
    from ..db import make_engine, make_session_factory

    if _llm_client() is None:
        return
    if deps._session_factory is None:
        deps.set_session_factory(make_session_factory(make_engine()))
    try:
        async with deps._session_factory() as db:
            world = await db.get(World, world_id)
            if world is not None and await polish(db, world, day):
                await db.commit()
    except Exception:
        log.warning("crier: background polish failed", exc_info=True)
