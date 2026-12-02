"""Call It: Pip's daily forecast.

One question per world day, the same for the whole class. It is built when the
day opens (at the close that ends the day before) from PUBLIC information only:
yesterday's closes, the conditions the Crier has announced, the rule books, the
fishery gauge. A student picks an option, 1-3 feathers of confidence and a
reason chip, and may add a line "because". The close resolves the day from the
real tape.

Reading and writing:
  * GET paths never write: if the row is missing they build an ephemeral spec.
  * Rewards are renown and a few coppers when right, a little renown for
    calling it either way. Nothing is ever taken away.
  * Evidence is written at RESOLUTION, once per call, through
    pedagogy/evidence.record_evidence: the reason chip (graded by a hidden key,
    regardless of luck), the outcome when right (small weight) and the optional
    because line (LLM grader with keyword fallback, graded when it is posted).

The question templates are plain data at the bottom of this module. Each one
carries a trigger over the public facts, three options, up to four reason chips
(one sound reason per option where one exists, plus a tempting fallacy) and a
one-line explanation per outcome.
"""
from __future__ import annotations

import math
import random
import re
from dataclasses import dataclass, field
from types import SimpleNamespace
from typing import Callable

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from .. import template as T
from ..models import (
    CrierPost,
    DbTrade,
    Forecast,
    ForecastPick,
    Intervention,
    Player,
    PriceSnapshot,
    Streak,
    World,
)
from . import renown as renown_svc
from .common import GameError, adjust_coins, emit

LIVE = ("onboarding", "active", "tournament")

# -- rewards -----------------------------------------------------------------------------
FEATHERS = (1, 2, 3)
# Coins for a right call by feathers staked: a BASE amount (template.REWARDS,
# balance v3) that grows with the week through `coins_right`, so a right call
# in week 5 is still worth a look at the purse (week 1: 15/30/50, week 4:
# 30/60/100; a day of play earns about 350 then 650).
COINS_RIGHT = dict(T.REWARDS["forecast_right"])


def coins_right(week: int, confidence: int) -> int:
    return T.scaled(COINS_RIGHT[confidence], week)


RENOWN_RIGHT = {1: 4, 2: 8, 3: 12}
RENOWN_CALLED = 2                   # for calling it at all, right or wrong
RENOWN_UNSURE_WRONG = {1: 2, 2: 1, 3: 0}   # honest doubt earns a crumb when it was wrong
STREAK_BONUS_CAP = 3                # extra renown for a long streak of daily calls
# Evidence weights (a deliberate answer is 1.0).
W_REASON = 0.5
W_OUTCOME = 0.2
W_BECAUSE = 0.5
BECAUSE_MIN_CHARS = 12
BECAUSE_MAX_CHARS = 240
BECAUSE_GRADES_PER_DAY = 3
SPLIT_MIN_CLASS = 3                 # smaller classes see no split (it would point at people)
# Feathers are a scarce thing: each student has a weekly allowance to spread
# over the week's calls (one call a day, one to three feathers each). Seven
# calls need at least seven, so a student who wants a three-feather call
# today must settle for one-feather calls elsewhere. Nothing is ever taken
# away: when the allowance is spent a call still costs one feather.
WEEKLY_FEATHERS = 12
# A question is never pinned to a good that barely trades: it must have moved
# this many units between students yesterday, or its price must have moved on
# at least LIVE_MOVES of the last four days (the town's own prints).
LIVE_VOLUME = 3
LIVE_MOVES = 2
LIVE_WORLD_VOLUME = 10              # units a class moves in a day before its goods are judged one by one
WARMUP_DAYS = 3                     # the first days of a world: no history to judge a market by
# The figure a price question resolves against is the day's volume-weighted
# average price, each print held inside the town's ladder band, so one late
# wash trade cannot decide the result for the class. With fewer units than this
# traded between students it falls back to the (band-clamped) close.
from .prices import MIN_PRINT_UNITS  # noqa: E402  (the rule lives with the price of record)


def _seed_root(world: World) -> str:
    return str((world.config or {}).get("rng_seed", world.id))


# =========================================================================================
# Public facts
# =========================================================================================

@dataclass
class GoodFacts:
    id: str
    name: str
    close: int | None = None         # the latest close we know
    volume: int = 0                  # units students moved yesterday
    series: list[int] = field(default_factory=list)   # recent day prices, oldest first
    move: float = 0.0                # yesterday's price vs the one before, as a fraction
    moves: int = 0                   # of the last four days, how many changed the price
    recent_move: bool = False        # the price changed at least once in the last three days
    how: str = "close"               # "vwap" when `close` is a volume-weighted day price
    warm: bool = False               # too early in the world to tell a dead market from a new one
    by_day: dict = field(default_factory=dict)       # {day: day price}, the last two weeks
    vol_by_day: dict = field(default_factory=dict)   # {day: units students moved}

    def price_on(self, day: int) -> tuple[int, int] | None:
        """(day, price) for `day`, or for the nearest earlier day that had a price."""
        days = [d for d in self.by_day if d <= day]
        return (max(days), self.by_day[max(days)]) if days else None

    @property
    def live(self) -> bool:
        """A market worth asking about: students moved goods, or the town did."""
        if self.warm:
            return True
        # Trading AND a price that has moved lately: a close that sat still for
        # three days is a free "about the same", however many units changed hands.
        return self.recent_move and (self.volume >= LIVE_VOLUME or self.moves >= LIVE_MOVES)


@dataclass
class Facts:
    day: int
    week: int
    goods: dict[str, GoodFacts]
    total_volume: int
    conditions: list[dict]
    teaser: dict | None
    ended: list[dict]                # shocks that ended in the last two days
    repealed: list[str]              # goods whose ceiling was lifted in the last two days
    auction_recent: bool
    titles: list[str]                # lowercased Crier titles of the last four days
    smog: int
    fish_stock: int
    fish_cap: int
    quota: int | None
    ceilings: dict
    smog_levy: int | None
    floors: dict = field(default_factory=dict)
    # Goods this template has already asked about this week (set by
    # choose_spec before each trigger runs): never asked about again.
    skip: set = field(default_factory=set)
    # The town project while its fund is open (services/project.forecast_facts):
    # {"raised","target","days_left","givers_yesterday","coins_yesterday"} or None.
    project: dict | None = None
    # The last day each of those goods traded under its ceiling.
    repealed_last: dict = field(default_factory=dict)
    # Goods that news is touching right now (a condition in force, one that
    # ended in the last two days, a decree): a "quiet" question never asks
    # about them, because for them it is not a quiet day.
    touched: set = field(default_factory=set)

    @property
    def alive(self) -> bool:
        """A class that is actually trading. In a world nobody is playing every
        good is dead, so there is nothing to choose between and the gate on
        dead goods stays open (the town's own prints still resolve it)."""
        return self.total_volume >= LIVE_WORLD_VOLUME

    def is_live(self, good: str) -> bool:
        gf = self.goods.get(good)
        return bool(gf and gf.close and (gf.live or not self.alive))

    def cond(self, *kinds: str) -> list[dict]:
        return [c for c in self.conditions if c.get("kind") in kinds]


async def day_figures(db: AsyncSession, world: World, day: int,
                      closes: dict[str, int | None]) -> dict[str, tuple[int, str]]:
    """{good: (price, how)}: the day's price for each good that has one.

    The volume-weighted average of the day's trades between students, each
    print first held inside the town's own ladder band (shops.retail_band, the
    same clamp every other payout against a price uses), when at least
    MIN_PRINT_UNITS changed hands ("vwap"). Otherwise the day's close, held
    inside the same band ("close"). A single late wash trade can move this
    only in proportion to the units it carried and never past the band, so it
    cannot decide a question the way a raw last print could. A pure read.

    The rule lives in services/prices (the one price of record): the board,
    the Crier and the instructor's charts print the same figure."""
    from . import prices

    return await prices.for_day(db, world, day, closes)


HISTORY_DAYS = 14        # how far back a question may reach for "the price before the news"

# What a shock on one good does to the goods made from it.
_DOWNSTREAM = {"grain": ("flour", "bread")}


async def _before_day(db: AsyncSession, world: World, kinds: tuple[str, ...], good: str,
                      day: int, cache: dict) -> int:
    """The last day `good` traded BEFORE an intervention dated `day` took
    hold: `day` itself when the daily close fired it (it landed after that
    day's trading), else the day before."""
    if day not in cache:
        cache[day] = await interventions_at_close(db, world, day)
    return day if any((k, good) in cache[day] for k in kinds) else day - 1


async def gather_facts(db: AsyncSession, world: World) -> Facts:
    from . import dawn as dawn_svc
    from . import prices as prices_svc
    from .fun import fish_capacity
    from .market import good_unlocked

    today = world.world_day
    # Day prices, the one price of record (services/prices): the base, the
    # chart and the answer are one measure, on every day of the window.
    record = await prices_svc.record(db, world, today - HISTORY_DAYS, today - 1)
    goods: dict[str, GoodFacts] = {}
    total_volume = 0
    for gid, good in T.GOODS.items():
        if not good_unlocked(world, gid):
            continue
        days = record.get(gid, {})
        ordered = sorted(days)
        series = [days[d]["price"] for d in ordered][-7:]
        gf = GoodFacts(gid, good.name, series=series, warm=today < WARMUP_DAYS,
                       by_day={d: days[d]["price"] for d in ordered},
                       vol_by_day={d: days[d]["volume"] for d in ordered})
        if series:
            gf.close = series[-1]
            if len(series) >= 2 and series[-2]:
                gf.move = (series[-1] - series[-2]) / series[-2]
            gf.moves = sum(1 for a, b in zip(series[-5:], series[-4:]) if a != b)
            gf.recent_move = any(a != b for a, b in zip(series[-4:], series[-3:]))
        if ordered and ordered[-1] == today - 1:
            gf.how = days[today - 1]["how"]
            gf.volume = int(days[today - 1]["volume"] or 0)
            total_volume += gf.volume
        goods[gid] = gf

    at_close: dict = {}
    conditions = [dict(c) for c in await dawn_svc.conditions(db, world)]
    rules = world.market_rules or {}
    touched: set[str] = set()
    for c in conditions:
        kind = c.get("kind")
        for g in c.get("goods") or []:
            touched.add(g)
            if kind in ("drought", "glut"):
                touched.update(_DOWNSTREAM.get(g, ()))
        since = c.get("since_day")
        root = (c.get("goods") or [None])[0]
        if since is not None and root and kind in ("drought", "glut"):
            c["before_day"] = await _before_day(db, world, ("supply_shock",), root, since, at_close)
        elif since is not None and root and kind in ("festival", "boom", "slump"):
            c["before_day"] = await _before_day(db, world, ("demand_shock",), root, since, at_close)
    teaser = await dawn_svc.teaser(db, world)

    shocks = (await db.scalars(
        select(Intervention).where(
            Intervention.world_id == world.id,
            Intervention.kind.in_(("demand_shock", "supply_shock")),
            Intervention.world_day >= today - 30))).all()
    ended: list[dict] = []
    for iv in shocks:
        params = iv.params or {}
        try:
            days = int(params.get("days", 3))
        except (TypeError, ValueError):
            days = 3
        gone = today - (iv.world_day + days)
        if 0 <= gone <= 1:
            hot = iv.kind == "demand_shock" and float(params.get("price_mult", 1.5) or 1) >= 1
            scarce = iv.kind == "supply_shock" and float(params.get("qty_mult", 0.5) or 1) < 1
            hit = [g for g in (params.get("goods") or [params.get("good")]) if g]
            ended.append({"kind": iv.kind, "hot": hot, "scarce": scarce,
                          "copy": iv.crier_copy or "", "goods": hit,
                          "downstream": [g for g in (params.get("downstream") or []) if g],
                          # the last day the shock was in force
                          "last_day": iv.world_day + days - 1})
            touched.update(hit)
            touched.update(g for g in (params.get("downstream") or []) if g)
    repeals = (await db.scalars(
        select(Intervention).where(Intervention.world_id == world.id,
                                   Intervention.kind == "repeal_ceiling",
                                   Intervention.world_day >= today - 2))).all()
    repealed, repealed_last = [], {}
    for r in repeals:
        good = (r.params or {}).get("good")
        if not good:
            continue
        repealed.append(str(good))
        repealed_last[str(good)] = await _before_day(
            db, world, ("repeal_ceiling",), str(good), r.world_day, at_close)
        touched.add(str(good))
    # A decree's "before": the last day the good traded free of it.
    decree_before: dict[str, int] = {}
    if rules.get("ceilings"):
        decrees = (await db.scalars(select(Intervention).where(
            Intervention.world_id == world.id, Intervention.kind == "price_ceiling",
            Intervention.world_day >= today - 30).order_by(Intervention.world_day))).all()
        for iv in decrees:                       # ordered: the latest decree wins
            good = (iv.params or {}).get("good")
            if good in rules["ceilings"]:
                decree_before[good] = await _before_day(
                    db, world, ("price_ceiling",), good, int(iv.world_day), at_close)
    for book in ("ceilings", "floors", "taxes", "subsidies"):
        touched.update((rules.get(book) or {}).keys())
    for c in conditions:
        if c.get("kind") == "ceiling" and (c.get("goods") or [None])[0] in decree_before:
            c["before_day"] = decree_before[c["goods"][0]]
    auction = await db.scalar(
        select(func.count()).select_from(Intervention).where(
            Intervention.world_id == world.id, Intervention.kind == "license_auction",
            Intervention.world_day >= today - 7))
    posts = (await db.scalars(
        select(CrierPost.title).where(CrierPost.world_id == world.id,
                                      CrierPost.world_day >= today - 4))).all()
    fishing = world.fishing_rules or {}
    return Facts(
        day=today, week=world.current_week, goods=goods, total_volume=total_volume,
        conditions=conditions, teaser=teaser, ended=ended, repealed=repealed,
        repealed_last=repealed_last, touched=touched,
        auction_recent=bool(auction), titles=[t.lower() for t in posts],
        smog=int(world.smog or 0), fish_stock=int(world.fish_stock or 0),
        fish_cap=int(fish_capacity(world)),
        quota=(int(fishing["quota"]) if fishing.get("quota") is not None else None),
        ceilings=dict(rules.get("ceilings") or {}),
        floors=dict(rules.get("floors") or {}),
        smog_levy=(int(rules["smog_tax_per_unit"]) if rules.get("smog_tax_per_unit") else None),
        project=await _project_facts(db, world),
    )


async def _project_facts(db: AsyncSession, world: World) -> dict | None:
    from . import project as project_svc     # late: project imports the game layer

    return await project_svc.forecast_facts(db, world)


# =========================================================================================
# Templates
# =========================================================================================

OPTION_IDS = ("up", "same", "down")
# Words for the three options by metric.
LABELS = {
    "close": ("Higher", "About the same", "Lower"),
    "volume": ("More", "About the same", "Fewer"),
    "total_volume": ("More", "About the same", "Fewer"),
    "stock": ("Fuller", "About level", "Lower"),
    "smog": ("Thicker", "About the same", "Clearer"),
    "givers": ("More", "About the same", "Fewer"),     # the town project (services/project.py)
}
UNITS = {"close": "coppers", "volume": "units", "total_volume": "units",
         "stock": "fish", "smog": "haze", "givers": "merchants"}
QUIET_BAND_MIN = 0.04     # a quiet-day price band is at least this share of the base
MIN_DELTA = {"close": 2, "volume": 2, "total_volume": 3, "stock": 3, "smog": 5, "givers": 2}


@dataclass(frozen=True)
class Tpl:
    key: str
    lo: str
    metric: str
    pct: float
    quiet: bool
    kicker: str
    prompt: str
    reasons: tuple[tuple[str, int, str], ...]     # (supports, score, text)
    explain: dict[str, str]
    trigger: Callable[[Facts, random.Random], dict | None]
    rubric: str
    keywords: tuple[str, ...]


def _pick_good(f: Facts, goods: list[str], rng: random.Random) -> str | None:
    # A good nobody trades closes where it closed yesterday, which makes "about
    # the same" a free answer, and a handful of coppers decides what it does
    # next. Only a live market is ever asked about: when none of the goods in
    # question is live, today's question is a different one.
    # Nor a good the Crown is holding at a decreed price: the cap or the floor,
    # not the news in the question, would decide where it closed, and a
    # student with the right reasoning would be marked wrong.
    held = set(f.ceilings) | set(f.floors)
    pool = sorted(g for g in goods if f.is_live(g) and g not in f.skip and g not in held)
    # Rotate by day so a three-day festival asks about each of its goods in turn.
    return pool[f.day % len(pool)] if pool else None


def _live_good(f: Facts, good: str) -> bool:
    return f.is_live(good)


def _t_festival_eve(f: Facts, rng):
    tz = f.teaser
    if not tz or tz.get("kind") != "festival":
        return None
    if f.cond("festival"):
        return None
    good = _pick_good(f, ["garments", "bread"], rng)
    return {"good": good} if good else None


def _since(cond: dict, why: str) -> dict:
    """Anchor a question on the last day before the condition took hold."""
    day = cond.get("before_day")
    return {"anchor_day": day, "anchor_why": why} if day is not None else {}


def _t_festival_on(f: Facts, rng):
    cs = f.cond("festival")
    if not cs:
        return None
    good = _pick_good(f, cs[0].get("goods") or [], rng)
    return ({"good": good, "cond": cs[0], **_since(cs[0], "before the festival began")}
            if good else None)


def _t_lanterns_out(f: Facts, rng):
    if f.cond("festival"):
        return None
    for e in f.ended:
        if e["kind"] == "demand_shock" and e["hot"] and re.search(
                r"festival|lantern", e["copy"], re.I):
            good = _pick_good(f, e["goods"], rng)
            if good:
                return {"good": good, "anchor_day": e["last_day"],
                        "anchor_why": "the festival's last day"}
    return None


def _t_drought_grain(f: Facts, rng):
    for c in f.cond("drought"):
        if "grain" in (c.get("goods") or []) and _live_good(f, "grain") \
                and "grain" not in f.skip:
            # Not on the drought's first day. Merchants sell their own grain
            # to the town's buyers, and those buyers only bid more once the
            # caravans stop filling them, so grain's day price holds for a day
            # and then runs (5, 5, 13 in the seeded class). A question asked
            # on that first day marked "supply fell, so the price rises" wrong
            # for nearly everyone. Flour and bread come by caravan and move
            # the same day: `drought_downstream` takes the first morning.
            before = c.get("before_day")
            if before is not None and f.day <= int(before) + 1:
                return None
            return {"good": "grain", "cond": c, **_since(c, "before the drought began")}
    return None


def _t_drought_down(f: Facts, rng):
    cs = [c for c in f.cond("drought") if "grain" in (c.get("goods") or [])]
    if not cs:
        return None
    good = _pick_good(f, ["flour", "bread"], rng)
    return {"good": good, **_since(cs[0], "before the drought began")} if good else None


def _t_drought_over(f: Facts, rng):
    """The rains are back: a supply shock ended in the last two days."""
    if f.cond("drought"):
        return None
    for e in f.ended:
        if e["kind"] == "supply_shock" and e.get("scarce"):
            good = _pick_good(f, e["goods"] + e.get("downstream", []), rng)
            if good:
                return {"good": good, "anchor_day": e["last_day"],
                        "anchor_why": "the drought's last day"}
    return None


def _t_boom_over(f: Facts, rng):
    """The caravan has moved on: a demand boom (not the festival) ended."""
    if f.cond("boom"):
        return None
    for e in f.ended:
        if e["kind"] == "demand_shock" and e["hot"] and not re.search(
                r"festival|lantern", e["copy"], re.I):
            good = _pick_good(f, e["goods"], rng)
            if good:
                return {"good": good, "anchor_day": e["last_day"],
                        "anchor_why": "the last day the visitors were buying"}
    return None


def _t_slump_over(f: Facts, rng):
    """The quiet spell has lifted."""
    if f.cond("slump"):
        return None
    for e in f.ended:
        if e["kind"] == "demand_shock" and not e["hot"]:
            good = _pick_good(f, e["goods"], rng)
            if good:
                return {"good": good, "anchor_day": e["last_day"],
                        "anchor_why": "the last day of the quiet spell"}
    return None


def _t_ceiling_volume(f: Facts, rng):
    # "How many will change hands" needs a market that changes hands.
    # It is judged against the day before the decree, so that is the day that
    # has to have been a market (under the cap, yesterday's count is small
    # because of the cap, which is the point of the question).
    def traded(g: str) -> int:
        cond = next((c for c in f.cond("ceiling") if g in (c.get("goods") or [])), {})
        gf, before = f.goods[g], cond.get("before_day")
        days = [d for d in gf.vol_by_day if before is not None and d <= before]
        return int(gf.vol_by_day[max(days)]) if days else gf.volume

    goods = [g for g in f.ceilings if g in f.goods and g not in f.skip
             and (traded(g) >= LIVE_VOLUME or not f.alive)]
    if not goods:
        return None
    good = sorted(goods)[0]
    cond = next((c for c in f.cond("ceiling") if good in (c.get("goods") or [])), {})
    return {"good": good, "cap": f.ceilings[good], **_since(cond, "before the decree")}


def _t_ceiling_lifted(f: Facts, rng):
    goods = [g for g in f.repealed if _live_good(f, g)]
    if not goods:
        return None
    out = {"good": goods[0]}
    if goods[0] in f.repealed_last:
        out.update(anchor_day=f.repealed_last[goods[0]],
                   anchor_why="its last day under the decree")
    return out


def _t_quiet_spell(f: Facts, rng):
    cs = f.cond("slump")
    if not cs:
        return None
    good = _pick_good(f, cs[0].get("goods") or [], rng)
    return ({"good": good, "cond": cs[0], **_since(cs[0], "before the quiet spell")}
            if good else None)


def _t_caravan(f: Facts, rng):
    cs = f.cond("boom")
    if not cs:
        return None
    good = _pick_good(f, cs[0].get("goods") or [], rng)
    return ({"good": good, "cond": cs[0], **_since(cs[0], "before the caravan came")}
            if good else None)


def _t_licence(f: Facts, rng):
    if f.auction_recent and _live_good(f, "glowdye"):
        return {"good": "glowdye"}
    return None


def _t_charter(f: Facts, rng):
    if any("offers charters" in t for t in f.titles) and _live_good(f, "tools"):
        return {"good": "tools"}
    return None


def _t_gray_skies(f: Facts, rng):
    if f.week >= 6 and f.smog > 0:
        return {}
    return None


def _t_levy(f: Facts, rng):
    if f.smog_levy and _live_good(f, "iron"):
        return {"good": "iron", "per_unit": f.smog_levy}
    return None


def _t_quota(f: Facts, rng):
    if f.quota is not None or f.cond("fishery_closed"):
        return {"quota": f.quota if f.quota is not None else 0}
    return None


def _t_wars(f: Facts, rng):
    return {} if f.cond("tournament") else None


def _t_lighthouse(f: Facts, rng):
    """The town project's fund is open and has a day of giving behind it."""
    pj = f.project
    if not pj:
        return None
    left = pj["days_left"]
    return {"raised": pj["raised"], "target": pj["target"],
            "left_txt": "tonight" if left <= 1 else f"in {left} days"}


def _t_quiet_close(f: Facts, rng):
    pool = [g for g in f.goods if f.is_live(g) and g not in f.skip and g not in f.touched]
    if not pool:
        return None
    return {"good": sorted(pool)[rng.randrange(len(pool))]}


def _mover(f: Facts, up: bool):
    best, best_move = None, 0.0
    for gid, gf in sorted(f.goods.items()):
        if not gf.close or gf.volume < 3 or len(gf.series) < 2:
            continue
        if gid in f.touched:          # news explains this move: it is not a quiet one
            continue
        move = gf.move if up else -gf.move
        if move >= 0.2 and abs(gf.series[-1] - gf.series[-2]) >= 4 and move > best_move:
            best, best_move = gid, move
    return best, best_move


def _t_jump(f: Facts, rng):
    good, move = _mover(f, True)
    return {"good": good, "pct_moved": int(round(move * 100))} if good else None


def _t_slide(f: Facts, rng):
    good, move = _mover(f, False)
    return {"good": good, "pct_moved": int(round(move * 100))} if good else None


def _t_quiet_commons(f: Facts, rng):
    if f.fish_stock > 0 and f.fish_cap > 0:
        return {}
    return None


TEMPLATES: tuple[Tpl, ...] = (
    Tpl("ceiling_volume", "ch3-price-ceiling", "volume", 0.25, False,
        "A price decree is in force",
        "By royal decree, {gn} may not sell above {cap} coppers. {Gn} changed hands {base} times "
        "{when}. How many will change hands today?",
        (("down", 100, "Held below its market price, sellers hold back and some buyers find none, so fewer sales happen."),
         ("same", 60, "The decree has been in force a while, so trade has already settled at its low level."),
         ("up", 40, "The price is lower, so more people want it, and more gets sold."),
         ("up", 0, "A lower price is good for everyone, so more trade happens.")),
        {"up": "More changed hands than before. Buyers wanted more at the capped price, but sellers are the short side of a binding ceiling, so a rise is a surprise worth chasing.",
         "same": "Trade held steady. The ceiling had already done its work: at the capped price, sellers offer only so much.",
         "down": "Fewer sales. At the capped price buyers want more than sellers will supply, and trade can only be as large as the short side allows."},
        _t_ceiling_volume,
        "Explain what a binding price ceiling does to the quantity traded and why.",
        ("shortage", "fewer", "sellers", "supply", "quantity", "short")),
    Tpl("ceiling_lifted", "ch3-price-ceiling", "close", 0.15, False,
        "The decree is over",
        "The Crown has lifted the cap on {gn}, and sellers may ask what they like again. {Gn} settled at "
        "{base} {when}. Where will it settle today?",
        (("up", 100, "With the cap gone, sellers who held back return and ask what the scarce stock is worth, so the price jumps toward the market level."),
         ("same", 60, "If the cap was never really biting, lifting it changes nothing."),
         ("down", 40, "Sellers rush back with the goods they were holding, and the bigger supply pushes the price down."),
         ("down", 0, "A repeal is a gift to buyers, so prices come down.")),
        {"up": "The price jumped. Under the cap the market could not show what {gn} was worth; once it lifted, buyers and sellers found the real price.",
         "same": "The price stayed put. The cap was not far from the market price, so lifting it moved very little.",
         "down": "The price fell as sellers came back with their stock. Supply returning beats the pent-up demand for now."},
        _t_ceiling_lifted,
        "Explain what happens to price when a binding ceiling is repealed.",
        ("shortage", "rise", "sellers", "supply", "price", "market")),
    Tpl("festival_on", "ch3-demand-vs-qd", "close", 0.12, False,
        "The Lantern Festival is on",
        "The Lantern Festival is on and the streets are full. {Gn} settled at {base} {when}. "
        "Where will they settle today?",
        (("up", 100, "Revelers want more {gn} at every price, so demand shifts right and the price climbs."),
         ("same", 60, "Makers saw the festival coming and stocked up, so the extra buyers are met and the price holds."),
         ("down", 50, "Makers rush to sell into the crowd, and the extra supply takes the edge off the price."),
         ("down", 0, "When a price has gone up, it has to come back down by tomorrow.")),
        {"up": "The price rose. More buyers at every price is a shift of demand, and the new crowd pulled the price up the supply curve.",
         "same": "The price held near where it stood before the festival. Sellers had stocked up for the crowd, and the extra supply met the extra demand.",
         "down": "The price slipped. Sellers answered the crowd with more goods, and extra supply took the edge off."},
        _t_festival_on,
        "Say whether the festival shifts demand or moves along it, and what that does to price.",
        ("demand", "shift", "right", "more", "buyers", "price")),
    Tpl("lanterns_out", "ch3-shortage-surplus", "close", 0.12, False,
        "The lanterns have gone out",
        "The lanterns have gone out and the revelers are heading home. {Gn} settled at {base} {when}. "
        "Where will they settle today?",
        (("down", 100, "The extra demand is gone and sellers who stocked up are left with too much, so the price slides."),
         ("same", 60, "Markets take a few days to adjust, so the festival price mostly holds."),
         ("up", 40, "Shelves are bare after the rush, so scarcity keeps the price high."),
         ("up", 0, "A price that was high during the festival will stay high because prices have momentum.")),
        {"up": "The price stayed high. Thin shelves after the rush kept sellers firm, though the extra buyers had gone.",
         "same": "The price held for now. Prices take a few days to find a new level once demand shifts back.",
         "down": "The price fell. Demand shifted back left, and goods made for the crowd were left with too few buyers."},
        _t_lanterns_out,
        "Explain what happens to price and stock when a demand boom ends.",
        ("demand", "surplus", "fall", "left", "too much", "price")),
    Tpl("festival_eve", "ch3-shift-vs-movement", "close", 0.12, False,
        "The Lantern Festival is coming",
        "The Crier says the Lantern Festival is on its way, but the crowds have not arrived yet. {Gn} "
        "settled at {base} yesterday. Where will they settle today?",
        (("same", 100, "The crowds are not here yet, so today's buyers and sellers are the same as yesterday's."),
         ("up", 60, "Sharp traders stock up early and bid the price up before the crowds arrive."),
         ("down", 50, "Makers hurry to finish goods for the festival, and a bigger supply pushes the price down first."),
         ("up", 0, "Prices always rise the day a festival is announced.")),
        {"up": "The price ran ahead of the crowds. Traders who saw the festival coming bought early, so demand moved before the revelers did.",
         "same": "Nothing had shifted yet. News of a festival is not a festival, and today's buyers were yesterday's buyers.",
         "down": "Makers raced to finish goods for the festival, and the extra supply pushed the price down for the day."},
        _t_festival_eve,
        "Say whether news of a festival moves demand before the crowds arrive, and why.",
        ("expect", "early", "demand", "shift", "crowd", "supply")),
    Tpl("drought_grain", "ch3-shift-vs-movement", "close", 0.12, False,
        "The drought",
        "The drought has withered the fields, so less grain is coming to market. Grain settled at {base} "
        "{when}. Where will it settle today?",
        (("up", 100, "Less grain reaches the market, so supply shifts left and the price rises."),
         ("same", 60, "Millers hold grain in store, so the shortage takes a few days to bite."),
         ("down", 50, "Anyone with grain in the barn sells early out of worry, which briefly swamps the buyers."),
         ("down", 0, "A drought hurts farmers, so the price of what they sell must fall.")),
        {"up": "The price rose. A drought is a shift of supply to the left: less grain at every price, so the price climbs.",
         "same": "The price held. Stores in the barn softened the first days of the shortage.",
         "down": "The price fell. Worried sellers dumped stock early, though the shortage itself still points up."},
        _t_drought_grain,
        "Say whether the drought shifts supply or demand and what that does to the price.",
        ("supply", "shift", "left", "less", "scarce", "price")),
    Tpl("drought_downstream", "ch3-equilibrium", "close", 0.12, False,
        "Grain is short",
        "Grain is scarce, and {gn} is made from it. {Gn} settled at {base} {when}. Where will it settle today?",
        (("up", 100, "Costlier, scarcer grain means millers and bakers make less, so supply shrinks and the price rises."),
         ("same", 60, "Makers have {gn} in store, so the price holds until the stores run low."),
         ("down", 50, "Buyers cut back when prices climb, and fewer sales can pull the close down."),
         ("same", 0, "{Gn} is not grain, so a grain shortage cannot touch it.")),
        {"up": "The price rose. Inputs got dearer and scarcer, so makers supplied less, and the shortage travelled down the chain.",
         "same": "The price held. Stock already made softened the blow for a few days.",
         "down": "The price fell, as buyers held back. The grain shortage still sits underneath, waiting to show up."},
        _t_drought_down,
        "Explain how a shortage of one input reaches the price of what it is made into.",
        ("input", "supply", "cost", "grain", "made", "price")),
    Tpl("quiet_spell", "ch3-demand-vs-qd", "close", 0.12, False,
        "A quiet spell",
        "A quiet spell has settled on the market, and fewer townsfolk are buying {goods}. {Gn} settled at "
        "{base} {when}. Where will it settle today?",
        (("down", 100, "Demand has shifted left, so at every price fewer people buy, and the price falls."),
         ("same", 60, "Sellers hold their price and sit on their stock for now."),
         ("up", 0, "Fewer sales means sellers must charge more to make up the lost income."),
         ("down", 20, "Prices always fall in quiet weeks.")),
        {"up": "The price rose in spite of the lull, which points to supply shrinking as well.",
         "same": "The price held. Sellers waited out the lull instead of cutting.",
         "down": "The price fell. When demand shifts left, buyers pay less at every quantity."},
        _t_quiet_spell,
        "Say what falling demand does to price and to how much is sold.",
        ("demand", "fall", "shift", "left", "fewer", "price")),
    Tpl("caravan_rush", "ch3-shift-vs-movement", "close", 0.12, False,
        "A caravan has come to town",
        "A trade caravan has arrived, hungry for {goods}. {Gn} settled at {base} {when}. Where will it "
        "settle today?",
        (("up", 100, "More buyers means demand shifts right, so the price rises."),
         ("same", 50, "The caravan only buys so much, and the town's own supply covers it."),
         ("down", 50, "Merchants who see a caravan pour goods onto the market, and supply swamps the new buyers."),
         ("down", 0, "A big buyer gets a bulk discount, so the price falls.")),
        {"up": "The price rose. A caravan is a burst of extra buyers, which shifts demand right.",
         "same": "The price held. The town's own supply was deep enough for the caravan.",
         "down": "The price fell. Sellers piled in with goods faster than the caravan could buy them."},
        _t_caravan,
        "Say what extra buyers do to the demand curve and the price.",
        ("demand", "shift", "right", "more", "buyers", "price")),
    Tpl("licence_auction", "ch9-barriers", "close", 0.12, False,
        "Glowdye licences",
        "The Crown is licensing who may make glowdye, and the sealed bids are in. Glowdye settled at {base} "
        "yesterday. Where will it settle today?",
        (("up", 100, "Only licence holders may make glowdye, so supply stays small and the price stays high or rises."),
         ("same", 80, "The licences have not changed who is producing today, so today looks like yesterday."),
         ("down", 50, "New licence holders hurry to sell as much as they can, flooding the market."),
         ("down", 0, "Auctions are about competition, and competition always drives prices down.")),
        {"up": "The price rose. A licence is a barrier to entry: few makers means a small supply and a firm price.",
         "same": "The price held. Until the winners are producing, the market looks as it did yesterday.",
         "down": "The price fell. New holders rushed their stock out, though a licence still limits who can come in."},
        _t_licence,
        "Explain how a licence works as a barrier to entry and what it does to price.",
        ("barrier", "entry", "licen", "supply", "few", "price")),
    Tpl("charter_choice", "ch7-fixed-variable", "close", 0.12, False,
        "The Guild offers charters",
        "The Guild is offering factory charters: a big fixed cost up front and a low cost for every extra "
        "tool. Tools settled at {base} yesterday. Where will they settle today?",
        (("same", 100, "A fixed cost does not change what one more tool costs, so it does not change today's price."),
         ("down", 60, "Factories will make many more tools, and a bigger supply pulls the price down once they open."),
         ("up", 0, "A big new cost means the price has to go up to cover it."),
         ("down", 20, "Every seller will cut the price today because each tool will cost so little.")),
        {"up": "The price rose. Fixed costs do not set the price; it climbed for some other reason, such as demand.",
         "same": "The price held. Fixed costs are paid whatever you make, so they do not move today's price. What matters is the cost of one more.",
         "down": "The price fell. More supply is coming, and low extra costs let makers sell for less."},
        _t_charter,
        "Say whether a fixed cost changes the price you should charge today, and why.",
        ("fixed", "marginal", "sunk", "extra", "cost", "price")),
    Tpl("gray_skies", "ch12-private-social", "smog", 0.05, False,
        "Gray skies",
        "Gray skies hang over the district, and the haze stands at {base} this morning. Where will it stand "
        "tonight?",
        (("up", 100, "Every works adds smoke, and no works pays for the smoke it makes, so it keeps building."),
         ("same", 60, "The air clears a little each night, which can cancel out what the chimneys add."),
         ("down", 50, "The soot levy and scrubbers give works a reason to cut their smoke."),
         ("down", 0, "When the air gets bad, the town naturally stops making smoke.")),
        {"up": "The haze thickened. Smoke is a cost to everyone but the maker, so makers produce more than the town would choose.",
         "same": "The haze held. Overnight clearing and new smoke roughly cancelled out.",
         "down": "The haze thinned. Scrubbers and a price on smoke point the maker's own cost at the town's cost."},
        _t_gray_skies,
        "Explain who pays for smoke and why makers ignore it.",
        ("externality", "cost", "social", "bystander", "pollut", "smoke")),
    Tpl("soot_levy", "ch12-pigouvian", "close", 0.08, False,
        "The soot levy",
        "The Crown now charges {per_unit} coppers for every measure of smoke. Iron comes from the smelter, "
        "one of the smokiest works in town. Iron settled at {base} yesterday. Where will it settle today?",
        (("up", 100, "The levy raises what each smelter pays to make iron, so supply shrinks and the price rises."),
         ("same", 70, "Works adjust slowly, so one day of levy hardly changes the supply."),
         ("down", 0, "The levy is paid by the smoky maker, so buyers cannot end up paying more."),
         ("up", 30, "Taxes always make prices go up everywhere.")),
        {"up": "The price rose. A tax on smoke is a cost of making iron, so less is made and the price climbs.",
         "same": "The price held. Makers take time to change what they do, so the levy shows up slowly.",
         "down": "The price fell. The levy still lifts the cost of making iron, so something else pushed the price down today."},
        _t_levy,
        "Say how a per-unit tax on smoke changes the cost of making iron and its price.",
        ("tax", "cost", "supply", "levy", "smoke", "price")),
    Tpl("harbour_quota", "ch13-commons", "stock", 0.03, False,
        "The fishing quota",
        "The harbour holds {base} fish and the Crown limits each merchant to {quota} a day. Where will the "
        "stock stand at tonight's close?",
        (("up", 100, "A quota caps what comes out while the fish keep breeding, so the stock climbs."),
         ("same", 60, "The fleet still takes about as many as the fish replace."),
         ("down", 50, "Each merchant still gains by taking their share, so the pond keeps shrinking."),
         ("same", 0, "Fish come back to the same level overnight, whatever anyone does.")),
        {"up": "The stock climbed. A quota breaks the race to take one more, so growth outruns the catch.",
         "same": "The stock held. Catch and regrowth balanced, which is a fragile place to stand.",
         "down": "The stock fell. Each angler's share still adds up to more than grows back."},
        _t_quota,
        "Explain what a quota does to the fish stock in a commons.",
        ("commons", "quota", "overuse", "stock", "limit", "share")),
    Tpl("market_wars", "ch10-interdependence", "total_volume", 0.2, False,
        "The Market Wars",
        "The Market Wars are on and every house is racing to pull ahead. {base} units changed hands "
        "yesterday. How many will change hands today?",
        (("up", 100, "Each house's best move depends on the others, and nobody can sit still while rivals trade, so activity rises."),
         ("same", 80, "Everyone has the same limited effort each day, so the amount that can be traded stays about the same."),
         ("down", 50, "Houses avoid trading with rivals so as not to help them, and trade falls."),
         ("up", 20, "More competition always means more trade.")),
        {"up": "Trade rose. When rivals' moves matter to you, standing still is a losing move.",
         "same": "Trade held. Effort is scarce, and a house can only do so much in a day.",
         "down": "Trade fell. Houses held back from helping rivals, which is the other side of a rivalry."},
        _t_wars,
        "Explain how a rival's moves change what is best for you.",
        ("rival", "depend", "strategy", "react", "compete", "other")),
    Tpl("lighthouse_fund", "ch13-public-goods", "givers", 0.25, False,
        "The lighthouse fund",
        "The lighthouse fund holds {raised} of the {target} coppers it needs and closes {left_txt}. "
        "Merchants who gave yesterday: {base}. How many will give today?",
        (("down", 100, "Everyone gets the light whether or not they paid for it, so each merchant has a reason to wait and let the others pay."),
         ("up", 70, "Givers are named in the Crier and the deadline is closer, and both push more merchants to give."),
         ("same", 60, "The same few generous merchants give day after day, while the rest look on."),
         ("up", 0, "A lighthouse is worth more to the town than it costs, so the town is sure to pay for it.")),
        {"up": "More merchants gave. A name in the Crier and a nearing deadline pulled against the urge to let others pay.",
         "same": "About as many gave. A steady few carried the fund while most waited, which is how a voluntary fund usually runs.",
         "down": "Fewer gave. The light shines on payers and non-payers alike, so each merchant had a reason to leave it to the rest. That is the free-rider problem."},
        _t_lighthouse,
        "Explain why a good that everyone enjoys, paid for or not, is hard to fund by voluntary gifts.",
        ("free rid", "everyone", "exclude", "others pay", "voluntary", "public")),
    # News that has just ENDED. After every in-force question in this list, so
    # that on a morning with both, the news that is still running is asked first.
    Tpl("drought_over", "ch3-shift-vs-movement", "close", 0.12, False,
        "The rains are back",
        "The rains are back and grain is coming to market again. {Gn} settled at {base} {when}. "
        "Where will it settle today?",
        (("down", 100, "More grain reaches the market again, so supply shifts back to the right and the price falls."),
         ("same", 60, "Barns and shelves are empty after the drought, so it takes a few days of refilling before the price gives way."),
         ("up", 40, "Buyers who went without during the drought all come back at once, and that holds the price up."),
         ("down", 0, "Good weather makes everyone cheerful, and cheerful sellers charge less.")),
        {"up": "The price stayed high. Supply is returning, but buyers who had gone without came back at once and took what there was.",
         "same": "The price held for now. Stores run down in the drought have to be refilled before the extra supply shows in the price.",
         "down": "The price fell. Supply shifted back to the right: more on offer at every price, so the price came down."},
        _t_drought_over,
        "Say what the end of a drought does to supply and so to the price.",
        ("supply", "shift", "right", "more", "returns", "price")),
    Tpl("boom_over", "ch3-demand-vs-qd", "close", 0.12, False,
        "The visitors have gone",
        "The visiting buyers have packed up and left. {Gn} settled at {base} {when}. Where will it "
        "settle today?",
        (("down", 100, "The extra buyers are gone, so demand shifts back left and the price falls."),
         ("same", 60, "Sellers got used to the higher price and hold out for it a few days longer."),
         ("up", 40, "The visitors emptied the shelves, so what little is left stays dear."),
         ("up", 0, "A price that was high while they were here stays high because prices have momentum.")),
        {"up": "The price stayed high. The visitors left the shelves thin, and scarcity outlasted them for a day.",
         "same": "The price held for now. Sellers were slow to give up the price the visitors paid.",
         "down": "The price fell. Demand shifted back left: fewer buyers at every price, so the price came down."},
        _t_boom_over,
        "Say what happens to demand and to the price when a wave of buyers leaves.",
        ("demand", "shift", "left", "fewer", "buyers", "price")),
    Tpl("slump_over", "ch3-demand-vs-qd", "close", 0.12, False,
        "The quiet spell has lifted",
        "The quiet spell is over and the townsfolk are buying {gn} again. {Gn} settled at {base} {when}. "
        "Where will it settle today?",
        (("up", 100, "The buyers are back, so demand shifts back to the right and the price rises."),
         ("same", 60, "Sellers sat on unsold stock through the lull, so the returning buyers are easily supplied at the old price."),
         ("down", 40, "Sellers are anxious to clear what piled up, and keep cutting."),
         ("up", 0, "A price that has been low for a while is due a rise.")),
        {"up": "The price rose. Demand shifted back to the right: more buyers at every price, so the price climbed.",
         "same": "The price held. Stock left over from the lull met the returning buyers.",
         "down": "The price slipped again. Sellers were still clearing what the quiet spell left them."},
        _t_slump_over,
        "Say what returning demand does to the price, and what unsold stock does to that.",
        ("demand", "shift", "right", "buyers", "stock", "price")),
    Tpl("quiet_jump", "ch3-shortage-surplus", "close", 0.12, True,
        "A price jumped",
        "{Gn} jumped {pct_moved}% yesterday and settled at {base}, and nothing in the news explains it. "
        "Where will it settle today?",
        (("down", 100, "Nothing shifted supply or demand, so the jump left the price above where they meet. Sellers come for the dear price, buyers hold off, and it is pulled back."),
         ("same", 60, "With no news today, the new price is where buyers and sellers last agreed, so it mostly holds."),
         ("up", 40, "Whatever pushed the price up is still working its way through the market."),
         ("up", 0, "A price that rose will keep rising because it is rising.")),
        {"up": "The price kept climbing. Whatever lifted it was bigger than one day, so look for a cause the Crier has not printed yet.",
         "same": "The price held. The jump has stuck for now, which says something real moved it.",
         "down": "The price came back. Above the price where supply meets demand, more is offered than buyers will take, and that surplus pulls the price down."},
        _t_jump,
        "Explain what pulls a price that jumped back, or keeps it there.",
        ("supply", "demand", "sellers", "buyers", "equilibrium", "price")),
    Tpl("quiet_slide", "ch3-shortage-surplus", "close", 0.12, True,
        "A price slid",
        "{Gn} slid {pct_moved}% yesterday and settled at {base}, and nothing in the news explains it. "
        "Where will it settle today?",
        (("up", 100, "Nothing shifted supply or demand, so the slide left the price below where they meet. Bargain hunters come in, sellers hold back, and it is pulled back up."),
         ("same", 60, "With no news today, the new price is where buyers and sellers last agreed, so it mostly holds."),
         ("down", 40, "Whatever pushed the price down is still working its way through the market."),
         ("down", 0, "A price that fell will keep falling because it is falling.")),
        {"up": "The price came back. Below the price where supply meets demand, buyers want more than is offered, and that shortage pulls the price up.",
         "same": "The price held. The slide has stuck for now, which says something real moved it.",
         "down": "The price kept sliding. Whatever pushed it down was bigger than one day, so look for a cause the Crier has not printed yet."},
        _t_slide,
        "Explain what pulls a price that fell back, or keeps it there.",
        ("supply", "demand", "sellers", "buyers", "equilibrium", "price")),
    Tpl("quiet_commons", "ch13-commons", "stock", 0.03, True,
        "The harbour",
        "The harbour holds {base} fish, with room for {room}. Where will the stock stand at tonight's close?",
        (("down", 100, "Nobody owns the fish, so each angler takes one more thinking it will not matter, and together they take more than grows back."),
         ("up", 60, "A thin stock breeds fast, so with light fishing it climbs."),
         ("same", 60, "On a quiet day few lines go in the water, and the stock hardly changes."),
         ("same", 0, "The sea is endless, so fishing never changes how many are left.")),
        {"up": "The stock rose. Few anglers and fast regrowth let the harbour catch its breath.",
         "same": "The stock held. Catch and regrowth roughly matched.",
         "down": "The stock fell. Each cast looks harmless, and together they outran regrowth."},
        _t_quiet_commons,
        "Explain why a shared harbour gets fished harder than its owners would choose.",
        ("commons", "overuse", "nobody", "shared", "stock", "own")),
    Tpl("quiet_close", "ch3-equilibrium", "close", 0.12, True,
        "A quiet day",
        "No news touches {gn} today. {Gn} settled at {base} yesterday. Where will it settle today?",
        (("same", 100, "With no news, nothing has shifted supply or demand, so the price stays near where buyers and sellers last agreed."),
         ("up", 50, "Yesterday's close may have been a low print, so ordinary haggling nudges it back up."),
         ("down", 50, "Yesterday's close may have been a high print, so ordinary haggling nudges it back down."),
         ("up", 0, "Prices only ever go up.")),
        {"up": "The price edged up. Without news this is the haggling of a normal day: buyers and sellers testing what the other will pay.",
         "same": "The price held. With no shift in supply or demand, there was no reason for it to leave the neighbourhood of equilibrium.",
         "down": "The price edged down. Without news this is ordinary haggling, buyers and sellers testing what the other will pay."},
        _t_quiet_close,
        "Say why a price with no news tends to stay near where it was.",
        ("equilibrium", "supply", "demand", "same", "shift", "price")),
)

BY_KEY = {t.key: t for t in TEMPLATES}


# =========================================================================================
# Building a spec
# =========================================================================================

def _metric_base(f: Facts, tpl: Tpl, params: dict) -> int | None:
    if tpl.metric == "close":
        gf = f.goods.get(params.get("good"))
        return gf.close if gf else None
    if tpl.metric == "volume":
        gf = f.goods.get(params.get("good"))
        return gf.volume if gf else None
    if tpl.metric == "total_volume":
        return f.total_volume
    if tpl.metric == "stock":
        return f.fish_stock
    if tpl.metric == "smog":
        return f.smog
    if tpl.metric == "givers":
        return int(f.project["givers_yesterday"]) if f.project else None
    return None


NEWS_BAND = 0.05          # a news question about a price: "about the same" is within 5%...
NEWS_BAND_MAX = 0.10      # ...widened by the good's own ordinary wobble, to 10% at most
QUIET_BAND_MAX = 0.12     # a quiet-day band is never wider than this share of the base


def thresholds(metric: str, pct: float, base: int,
               series: list[int] | None = None, quiet: bool = False) -> tuple[int, int]:
    """(up_at, down_at): a value at or above `up_at` is "up", at or below
    `down_at` is "down", anything between is "same".

    A NEWS question about a price asks whether the news moved it, against the
    price before the news. "About the same" there means what a reader takes
    it to mean: within about 5% (playtests: a 9% rise from 172 to 188 was
    marked "about the same", and three quarters of a class were marked wrong
    for calling a 9% fall "lower"). The band widens to the good's own ordinary
    day-to-day wobble (the MEDIAN recent swing, so the shock itself does not
    inflate it) but never past 10% of the base.

    A QUIET-day question has no news to lean on, so its band is calibrated to
    the good's own recent swings: the median absolute day-to-day change, at
    least 4% of the base and at most 12%. Then about half of the recent days
    would have been "same" and no answer is a free one.

    Other measures (a volume, the fish stock, the haze) keep the template's
    own share, with the recent-swing floor for a volume."""
    delta = max(MIN_DELTA[metric], math.ceil(base * pct))
    swings = (sorted(abs(b - a) for a, b in zip(series, series[1:]))
              if series and len(series) >= 3 and metric in ("close", "volume") else [])
    median = swings[len(swings) // 2] if swings else 0
    if metric == "close" and quiet:
        # Never tighter than QUIET_BAND_MIN of the base: a band of one copper
        # either side of 154 reads as a broken question.
        delta = max(MIN_DELTA[metric], math.ceil(base * QUIET_BAND_MIN),
                    min(median, math.ceil(base * QUIET_BAND_MAX)))
    elif metric == "close":
        delta = max(MIN_DELTA[metric], math.ceil(base * NEWS_BAND),
                    min(median, math.ceil(base * NEWS_BAND_MAX)))
    elif swings and quiet:
        delta = max(MIN_DELTA[metric], min(median, math.ceil(base * 0.3)))
    elif swings:
        swing = sum(swings) / len(swings)
        delta = max(delta, min(math.ceil(0.6 * swing), math.ceil(base * 0.35)))
    up_at = base + delta
    down_at = max(1 if metric == "close" else 0, base - delta)
    return up_at, down_at


def _details(metric: str, up_at: int, down_at: int) -> dict[str, str]:
    """The thresholds in words, so the student can see exactly where the
    line between each answer sits."""
    if metric == "smog":
        return {"up": f"Haze {up_at} or more", "same": f"Haze {down_at + 1} to {up_at - 1}",
                "down": f"Haze {down_at} or less"}
    unit = UNITS[metric]
    if metric == "close":
        return {"up": f"{up_at} coppers or more", "same": f"{down_at + 1} to {up_at - 1} coppers",
                "down": f"{down_at} coppers or less"}
    down = "none at all" if down_at <= 0 else f"{down_at} {unit} or fewer"
    return {"up": f"{up_at} {unit} or more",
            "same": f"{max(1, down_at + 1)} to {up_at - 1} {unit}", "down": down}


FIGURE_NOTE = ("A day's price is the average of the day's trades, weighted by how many units "
               "changed hands and held inside the town's price band, so one odd trade cannot "
               "decide it.")


def _fmt(text: str, data: dict) -> str:
    try:
        return text.format(**data)
    except (KeyError, IndexError):
        return text


def _anchored(f: Facts, tpl: Tpl, params: dict) -> tuple[int, int] | None:
    """(day, figure) for a news question's base: the good's price (or volume)
    on the last day BEFORE the news took hold, or None to use yesterday's.

    A shock moves a price once. Asked against yesterday's price on the second
    or third day of a drought, "where will bread settle today?" is nearly
    always "about the same", and a student who reasoned "supply fell, so the
    price is up" is marked wrong for being right (playtest: four news
    questions, four answers of "no change", none of the class right, while
    grain tripled). Asked against the price before the news, the question is
    the textbook comparison: before the shift, and after it."""
    day = params.get("anchor_day")
    gf = f.goods.get(params.get("good"))
    if day is None or gf is None or tpl.metric not in ("close", "volume"):
        return None
    if tpl.metric == "volume":
        days = [d for d in gf.vol_by_day if d <= day]
        return (max(days), int(gf.vol_by_day[max(days)])) if days else None
    return gf.price_on(int(day))


def build_spec(f: Facts, tpl: Tpl, params: dict, rng: random.Random) -> dict | None:
    base = _metric_base(f, tpl, params)
    when, base_day = "yesterday", f.day - 1
    anchored = _anchored(f, tpl, params)
    if anchored is not None:
        base_day, base = anchored
        why = params.get("anchor_why") or ""
        when = (f"yesterday, {why}" if base_day == f.day - 1 and why
                else "yesterday" if base_day == f.day - 1
                else f"on day {base_day}, {why}" if why else f"on day {base_day}")
    if base is None or (tpl.metric == "close" and not base):
        return None
    good = params.get("good")
    gf0 = f.goods.get(good) if good else None
    up_at, down_at = thresholds(tpl.metric, tpl.pct, int(base),
                                gf0.series if gf0 is not None else None, quiet=tpl.quiet)
    gname = T.GOODS[good].name if good in T.GOODS else ""
    cond = params.get("cond") or {}
    names = [T.GOODS[g].name.lower() for g in (cond.get("goods") or []) if g in T.GOODS]
    goods_txt = (", ".join(names[:-1]) + " and " + names[-1] if len(names) > 1
                 else "".join(names)) or gname.lower()
    data = {"gn": gname.lower(), "Gn": gname, "base": int(base), "cap": params.get("cap", ""),
            "quota": params.get("quota", ""), "goods": goods_txt, "per_unit": params.get("per_unit", ""),
            "pct_moved": params.get("pct_moved", ""), "room": f.fish_cap,
            "up_at": up_at, "down_at": down_at,
            "raised": params.get("raised", ""), "target": params.get("target", ""),
            "left_txt": params.get("left_txt", ""), "when": when}
    labels = LABELS[tpl.metric]
    details = _details(tpl.metric, up_at, down_at)
    options = [{"id": oid, "label": labels[i], "detail": details[oid]}
               for i, oid in enumerate(OPTION_IDS)]
    reasons = [(sup, score, _fmt(text, data)) for sup, score, text in tpl.reasons]
    rng.shuffle(reasons)
    chips = [{"id": f"r{i + 1}", "text": text} for i, (_, _, text) in enumerate(reasons)]
    key = {f"r{i + 1}": {"supports": sup, "score": score}
           for i, (sup, score, _) in enumerate(reasons)}
    gf = f.goods.get(good) if good else None
    series = list(gf.series) if (gf and tpl.metric in ("close", "volume")) else []
    lo = LEARNING_OBJECTIVES_LAZY()[tpl.lo]
    return {
        "template": tpl.key, "week": f.week, "kicker": tpl.kicker, "prompt": _fmt(tpl.prompt, data),
        "metric": tpl.metric, "unit": UNITS[tpl.metric], "good_id": good, "good_name": gname or None,
        "base": int(base), "up_at": up_at, "down_at": down_at,
        # The day the base was measured on, and how to say it ("yesterday",
        # "on day 16, before the drought began").
        "base_day": int(base_day), "base_when": when,
        "options": options, "reasons": chips, "key": key,
        "explain": {k: _fmt(v, data) for k, v in tpl.explain.items()},
        "lo_id": tpl.lo, "lo_short": lo.short,
        "rubric": tpl.rubric, "keywords": list(tpl.keywords),
        "context": {"series": series, "condition": (
            {"kind": cond.get("kind"), "title": cond.get("title"), "art": cond.get("art")}
            if cond else None), "base": int(base), "up_at": up_at, "down_at": down_at,
            "base_day": int(base_day), "base_when": when,
            # A label for the base on a chart or a ruler.
            "base_label": ("Yesterday" if base_day == f.day - 1 else f"Day {base_day}")
            + (f", {params['anchor_why']}" if anchored is not None and params.get("anchor_why")
               else ""),
            "unit": UNITS[tpl.metric],
            "how": (FIGURE_NOTE if tpl.metric == "close" else None)},
    }


def LEARNING_OBJECTIVES_LAZY():
    from ..pedagogy.bank import LEARNING_OBJECTIVES
    return LEARNING_OBJECTIVES


async def _uses(db: AsyncSession, world: World) -> dict[str, int]:
    rows = (await db.execute(select(Forecast.template, func.count()).where(
        Forecast.world_id == world.id).group_by(Forecast.template))).all()
    return {t: n for t, n in rows}


async def _yesterday_template(db: AsyncSession, world: World) -> tuple[str | None, str | None]:
    row = (await db.execute(select(Forecast.template, Forecast.good_id).where(
        Forecast.world_id == world.id, Forecast.world_day < world.world_day)
        .order_by(Forecast.world_day.desc()).limit(1))).first()
    return (row[0], row[1]) if row else (None, None)


def week_of(row: Forecast) -> int:
    """The game week a question was asked in (older rows carry no week)."""
    spec = row.spec or {}
    return int(spec.get("week") or row.world_day // T.DAYS_PER_WEEK + 1)


NO_REPEAT_DAYS = 7      # a question (a template about a good) is not asked again for a week


async def asked_this_week(db: AsyncSession, world: World, week: int,
                          before: int) -> dict[str, set]:
    """{template: {good, ...}} for the questions asked in the last NO_REPEAT_DAYS
    days (before day `before`). A question is a template about a good. A
    rolling week, not the game week, so the last day of one week and the first
    of the next cannot repeat each other either."""
    rows = (await db.scalars(select(Forecast).where(
        Forecast.world_id == world.id, Forecast.world_day < before,
        Forecast.world_day >= before - NO_REPEAT_DAYS))).all()
    out: dict[str, set] = {}
    for r in rows:
        out.setdefault(r.template, set()).add(r.good_id)
    return out


async def choose_spec(db: AsyncSession, world: World) -> dict | None:
    """Today's question, from public facts. Deterministic given the world seed,
    the day and the facts. Catalyst templates beat quiet ones; among those that
    apply, the least-used in this world goes first (so every scripted beat gets
    its question), never the same template and good two days running if there
    is a choice. A question (a template about a good) is never asked twice in
    one game week."""
    f = await gather_facts(db, world)
    rng = random.Random(f"fc:{_seed_root(world)}:{world.world_day}")
    uses = await _uses(db, world)
    last_tpl, last_good = await _yesterday_template(db, world)
    asked = await asked_this_week(db, world, f.week, world.world_day)
    built: list[tuple[bool, int, int, dict]] = []
    for order, tpl in enumerate(TEMPLATES):
        f.skip = set(asked.get(tpl.key, ()))
        params = tpl.trigger(f, random.Random(f"{rng.random()}:{tpl.key}"))
        if params is None:
            continue
        if params.get("good") in f.skip:        # a fixed-good template asked already
            continue
        if tpl.key in asked and not params.get("good"):   # a goodless one (the harbour)
            continue
        spec = build_spec(f, tpl, params, random.Random(f"fc-build:{_seed_root(world)}:{world.world_day}:{tpl.key}"))
        if spec is None:
            continue
        repeat = tpl.key == last_tpl and spec.get("good_id") == last_good
        built.append((tpl.quiet, int(repeat), uses.get(tpl.key, 0) * 100 + order, spec))
    if not built:
        return None
    built.sort(key=lambda b: (b[0], b[1], b[2]))
    return built[0][3]


# =========================================================================================
# Persistence: ensure, read
# =========================================================================================

async def forecast_for(db: AsyncSession, world: World, day: int) -> Forecast | None:
    return await db.scalar(select(Forecast).where(Forecast.world_id == world.id,
                                                  Forecast.world_day == day))


async def ensure_forecast(db: AsyncSession, world: World) -> Forecast | None:
    """Today's forecast row, created if missing. Safe against a concurrent
    creator (the second insert hits the unique key, rolls back its savepoint and
    reads the winner's row)."""
    row = await forecast_for(db, world, world.world_day)
    if row is not None or world.state not in LIVE:
        return row
    spec = await choose_spec(db, world)
    if spec is None:
        return None
    row = Forecast(world_id=world.id, world_day=world.world_day, template=spec["template"],
                   lo_id=spec["lo_id"], good_id=spec.get("good_id"), state="open",
                   spec=spec)
    try:
        async with db.begin_nested():
            db.add(row)
            await db.flush()
    except IntegrityError:
        return await forecast_for(db, world, world.world_day)
    return row


async def open_today(db: AsyncSession, world: World) -> None:
    """Close-time hook for the day that just opened. Never blocks the close."""
    try:
        async with db.begin_nested():
            await ensure_forecast(db, world)
    except Exception:  # a bad question must never stop the world's heartbeat
        import logging

        logging.getLogger(__name__).exception("forecast generation failed")


# -- views ---------------------------------------------------------------------------------

def _public_spec(spec: dict) -> dict:
    return {k: spec[k] for k in ("kicker", "prompt", "options", "reasons", "good_id",
                                 "good_name", "metric", "unit", "context") if k in spec}


async def _my_pick(db: AsyncSession, forecast: Forecast, player: Player) -> ForecastPick | None:
    return await db.scalar(select(ForecastPick).where(
        ForecastPick.forecast_id == forecast.id, ForecastPick.player_id == player.id))


def _mine_view(spec: dict, pick: ForecastPick | None) -> dict | None:
    if pick is None:
        return None
    text = next((r["text"] for r in spec["reasons"] if r["id"] == pick.reason), "")
    label = next((o["label"] for o in spec["options"] if o["id"] == pick.pick), pick.pick)
    return {"pick": pick.pick, "pick_label": label, "confidence": pick.confidence,
            "reason": pick.reason, "reason_text": text, "because": pick.because,
            "revisions": pick.revisions}


def reward_table(week: int = 1) -> dict:
    return {"right": {str(n): {"coins": coins_right(week, n), "renown": RENOWN_RIGHT[n]}
                      for n in FEATHERS},
            "called": {"renown": RENOWN_CALLED},
            "unsure_wrong": {str(n): RENOWN_UNSURE_WRONG[n] for n in FEATHERS}}


async def class_split(db: AsyncSession, forecast: Forecast, spec: dict,
                      mine: ForecastPick | None) -> dict | None:
    """How the enrolled class called it. A visitor's own call is counted in
    the split THEY see (and nobody else's), so the bars never say "0% of the
    class, and you were one of them"."""
    rows = (await db.execute(
        select(ForecastPick.pick, func.count()).join(Player, Player.id == ForecastPick.player_id)
        .where(ForecastPick.forecast_id == forecast.id, Player.is_npc.is_(False),
               Player.is_visitor.is_(False)).group_by(ForecastPick.pick))).all()
    counts = {p: n for p, n in rows}
    if mine is not None:
        viewer_visits = await db.scalar(
            select(Player.is_visitor).where(Player.id == mine.player_id))
        if viewer_visits:
            counts[mine.pick] = counts.get(mine.pick, 0) + 1
    n = sum(counts.values())
    if n < SPLIT_MIN_CLASS:
        return None
    return {"n": n, "options": [
        {"id": o["id"], "label": o["label"], "n": counts.get(o["id"], 0),
         "pct": round(100 * counts.get(o["id"], 0) / n),
         "mine": bool(mine and mine.pick == o["id"])} for o in spec["options"]]}


async def feathers_view(db: AsyncSession, world: World, player: Player,
                        week: int, today_forecast: Forecast | None = None) -> dict:
    """This student's feather allowance for the week: {allowance, spent, left,
    max_today}. `spent` counts every call of the week, today's included;
    `max_today` is the most today's call may carry (the allowance left once the
    other days' calls are counted, never less than one: a call is never refused
    for want of feathers). A pure read."""
    rows = (await db.execute(
        select(ForecastPick.confidence, Forecast).join(Forecast, Forecast.id == ForecastPick.forecast_id)
        .where(ForecastPick.player_id == player.id, Forecast.world_id == world.id,
               Forecast.world_day >= world.world_day - 2 * T.DAYS_PER_WEEK))).all()
    others = mine = 0
    for conf, fc in rows:
        if week_of(fc) != week:
            continue
        if today_forecast is not None and fc.id == today_forecast.id:
            mine += int(conf)
        else:
            others += int(conf)
    return {"week": week, "allowance": WEEKLY_FEATHERS, "spent": others + mine,
            "left": max(0, WEEKLY_FEATHERS - others - mine),
            "max_today": max(1, min(max(FEATHERS), WEEKLY_FEATHERS - others))}


async def streak_view(db: AsyncSession, player: Player, today: int) -> dict:
    rows = (await db.scalars(select(Streak).where(
        Streak.player_id == player.id, Streak.kind.in_(("forecast", "fc_right"))))).all()
    by = {s.kind: s for s in rows}
    called, right = by.get("forecast"), by.get("fc_right")
    prev = await db.scalar(select(func.max(Forecast.world_day)).where(
        Forecast.world_id == player.world_id, Forecast.world_day < today))

    def live(s: Streak | None) -> int:
        # A streak is alive if its last call was today or the previous forecast day.
        if s is None or s.count <= 0:
            return 0
        return s.count if s.last_day >= (prev if prev is not None else today) else 0

    return {"days": live(called), "best": called.best if called else 0,
            "right": live(right), "right_best": right.best if right else 0}


async def view(db: AsyncSession, world: World, player: Player) -> dict:
    """GET /forecast. Read-only."""
    from . import dawn as dawn_svc

    today_row = await forecast_for(db, world, world.world_day)
    spec = today_row.spec if today_row is not None else (
        await choose_spec(db, world) if world.state in LIVE else None)
    today = None
    if spec is not None:
        pick = await _my_pick(db, today_row, player) if today_row is not None else None
        today = {"id": str(today_row.id) if today_row is not None else None,
                 "day": world.world_day, "template": spec["template"],
                 **_public_spec(spec),
                 "lo": {"id": spec["lo_id"], "short": spec["lo_short"]},
                 "state": today_row.state if today_row is not None else "open",
                 "closes_in_s": dawn_svc.secs_to_close(world),
                 "mine": _mine_view(spec, pick), "rewards": reward_table(world.current_week),
                 "class_split": (await class_split(db, today_row, spec, pick)
                                 if (pick is not None and today_row is not None) else None),
                 "feathers": await feathers_view(db, world, player,
                                                 int(spec.get("week") or world.current_week),
                                                 today_row)}
    prev = await db.scalar(
        select(Forecast).where(Forecast.world_id == world.id,
                               Forecast.world_day < world.world_day,
                               Forecast.state.in_(("resolved", "void")))
        .order_by(Forecast.world_day.desc()).limit(1))
    return {"today": today,
            "yesterday": await resolved_view(db, world, player, prev) if prev else None,
            "streak": await streak_view(db, player, world.world_day)}


async def resolved_view(db: AsyncSession, world: World, player: Player,
                        forecast: Forecast | None) -> dict | None:
    if forecast is None or not forecast.outcome:
        return None
    spec = forecast.spec
    pick = await _my_pick(db, forecast, player)
    out = forecast.outcome
    key = spec.get("key") or {}
    # Resolved questions only (never today's open call): each reason with the
    # answer it argues for and how sound it is, so the reveal can name the
    # reason that fits what happened.
    reasons = [{"id": r["id"], "text": r["text"],
                "sound": (key.get(r["id"], {}).get("score", 0) >= 80),
                "supports": key.get(r["id"], {}).get("supports"),
                "score": int(key.get(r["id"], {}).get("score", 0))}
               for r in spec["reasons"]]
    reward = (pick.reward or None) if pick is not None else None
    if reward:
        reward = {**reward, **_reward_explained(spec, pick, out.get("option"), reward)}
    return {
        "id": str(forecast.id), "day": forecast.world_day, "template": spec["template"],
        "kicker": spec["kicker"], "prompt": spec["prompt"], "options": spec["options"],
        "reasons": reasons, "good_id": spec.get("good_id"), "good_name": spec.get("good_name"),
        "metric": spec["metric"], "unit": spec["unit"], "context": spec["context"],
        "lo": {"id": spec["lo_id"], "short": spec["lo_short"]},
        "state": forecast.state,
        "outcome": {"option": out.get("option"), "label": out.get("label"),
                    "actual": out.get("actual"), "base": out.get("base"),
                    "void": forecast.state == "void"},
        "mine": _mine_view(spec, pick),
        "correct": (pick.correct if pick is not None else None),
        "reward": reward,
        "class_split": await class_split(db, forecast, spec, pick),
        "explanation": out.get("explanation"),
    }


def _reward_explained(spec: dict, pick: ForecastPick, option: str | None, reward: dict) -> dict:
    """Numbers round: the renown on the reveal adds up in front of the student
    ("+8 if right" was promised and "+13" paid with no sum shown), and a
    written line marked under 80 says what would have raised it. Pure; read
    from the stored reward, so calls resolved before this change explain too.
    {"renown_parts": [{"label", "amount"}] | None, "because_tip": str | None}"""
    parts: list[dict] = []
    if pick.correct:
        parts.append({"label": f"right, with {pick.confidence} feather"
                               f"{'s' if pick.confidence != 1 else ''}",
                      "amount": RENOWN_RIGHT.get(pick.confidence, 0)})
    elif pick.correct is False and RENOWN_UNSURE_WRONG.get(pick.confidence, 0):
        parts.append({"label": "honest doubt on a call that missed",
                      "amount": RENOWN_UNSURE_WRONG[pick.confidence]})
    parts.append({"label": "for making the call", "amount": RENOWN_CALLED})
    streak = int(reward.get("streak") or 0)
    bonus = min(STREAK_BONUS_CAP, max(0, streak - 1))
    if bonus:
        parts.append({"label": f"a {streak}-day calling streak", "amount": bonus})
    explained = sum(x["amount"] for x in parts) == int(reward.get("renown") or 0)
    tip = None
    score = reward.get("because_score")
    if pick.because and score is not None and int(score) < 80:
        key = spec.get("key") or {}
        texts = {r["id"]: r["text"] for r in spec.get("reasons") or []}
        aim = option or pick.pick
        best = max((rid for rid, k in key.items() if k.get("supports") == aim
                    and int(k.get("score", 0)) >= 80 and rid in texts),
                   key=lambda rid: int(key[rid]["score"]), default=None)
        if best:
            tip = (f"Your line earned {int(score)} of 100. A full mark names what moved and "
                   f"which way it pushes the price, as the soundest reason here does: "
                   f"\"{texts[best].rstrip('.')}.\"")
        else:
            tip = (f"Your line earned {int(score)} of 100. A full mark names what moved, on "
                   "which side (buyers or sellers), and which way that pushes the price.")
    return {"renown_parts": parts if explained else None, "because_tip": tip}


async def dawn_block(db: AsyncSession, world: World, player: Player, day: int) -> dict | None:
    """The `forecast` section of the dawn report for closed day `day`."""
    row = await forecast_for(db, world, day)
    if row is None or not row.outcome:
        return None
    return await resolved_view(db, world, player, row)


async def is_open_for(db: AsyncSession, world: World, player: Player) -> bool:
    """badges.forecast_open: there is a question today and this student has not
    called it yet. Cheap: one row read, no spec building."""
    if world.state not in LIVE:
        return False
    row = await forecast_for(db, world, world.world_day)
    if row is None:
        # Not created yet (a world with no close since it opened). The question
        # exists the moment someone asks for it, so the badge shows.
        return True
    return await _my_pick(db, row, player) is None


# =========================================================================================
# Calling it
# =========================================================================================

async def submit(db: AsyncSession, world: World, player: Player, pick: str,
                 confidence: int, reason: str, because: str | None,
                 *, strict: bool = False) -> dict:
    """Make or revise today's call. `strict` (the HTTP route) refuses more
    feathers than the week's allowance has left; library callers (bots, the
    seeder, the dev kit) get the call trimmed to what is left instead."""
    row = await ensure_forecast(db, world)
    if row is None or row.state != "open":
        raise GameError("There is no question to call today. Pip is still thinking one up.")
    spec = row.spec
    option_ids = [o["id"] for o in spec["options"]]
    if isinstance(pick, int) or (isinstance(pick, str) and pick.isdigit()):
        idx = int(pick)
        pick = option_ids[idx] if 0 <= idx < len(option_ids) else ""
    if pick not in option_ids:
        raise GameError("Pick one of the three answers.")
    if isinstance(confidence, bool) or confidence not in FEATHERS:
        raise GameError("Choose one, two or three feathers.")
    fe = await feathers_view(db, world, player, int(spec.get("week") or world.current_week), row)
    if confidence > fe["max_today"]:
        if strict:
            raise GameError(
                f"You have {fe['max_today']} feather{'s' if fe['max_today'] != 1 else ''} to spend "
                f"on today's call: the week's {fe['allowance']} are spread over the whole week.")
        confidence = fe["max_today"]
    if reason not in {r["id"] for r in spec["reasons"]}:
        raise GameError("Choose the reason that best fits your call.")
    because = (because or "").strip()[:BECAUSE_MAX_CHARS] or None

    existing = await _my_pick(db, row, player)
    changed_because = (existing.because if existing else None) != because
    if existing is None:
        existing = ForecastPick(world_id=world.id, forecast_id=row.id, player_id=player.id,
                                world_day=world.world_day, pick=pick, confidence=confidence,
                                reason=reason, because=because, revisions=0)
        db.add(existing)
        await emit(db, world, "forecast_called",
                   {"forecast": str(row.id), "template": row.template}, actor=player.id)
    else:
        existing.pick, existing.confidence, existing.reason = pick, confidence, reason
        existing.because = because
        existing.revisions += 1
    if because is None:
        existing.because_score = None
    elif changed_because and len(because) >= BECAUSE_MIN_CHARS \
            and existing.revisions <= BECAUSE_GRADES_PER_DAY:
        from ..pedagogy.tutor import grade_outside_transaction

        # The call itself is saved first: the grader may be a model, and no
        # lock, gate or connection is held while it reads (pedagogy/llm.py).
        score, _, released, graded_by = await grade_outside_transaction(
            db, world, player,
            SimpleNamespace(prompt=spec["prompt"] + " (the student is explaining their call)",
                            rubric=spec["rubric"], keywords=tuple(spec["keywords"])),
            because)
        if released:
            # Back under this player's lock. A newer call (another tab) may
            # have replaced the reason meanwhile: the mark is only for THIS text.
            await db.refresh(existing)
        if not released or existing.because == because:
            # A keyword guess is not a mark (it passes wrong reasoning that uses
            # the right words), so it is never stored as mastery evidence.
            existing.because_score = score if graded_by == "model" else None
    player.last_active_day = world.world_day
    await db.flush()
    full = await view(db, world, player)
    return full


# =========================================================================================
# Resolution (the close)
# =========================================================================================

async def _actual(db: AsyncSession, world: World, spec: dict) -> int | None:
    return (await _actual_fig(db, world, spec))[0]


async def _actual_fig(db: AsyncSession, world: World, spec: dict) -> tuple[int | None, str]:
    """(the figure the question settles on, how it was reached). `how` is
    "vwap" for a day price averaged over the day's trades, "close" when too
    few units traded to average and the day's last price stands."""
    return await _actual_inner(db, world, spec)


async def _actual_inner(db: AsyncSession, world: World, spec: dict):
    metric = spec["metric"]
    if metric in ("close", "volume"):
        snap = await db.scalar(select(PriceSnapshot).where(
            PriceSnapshot.world_id == world.id, PriceSnapshot.good_id == spec["good_id"],
            PriceSnapshot.world_day == world.world_day))
        if snap is None:
            return None, ""
        if metric == "volume":
            wash = await _pair_padding(db, world, world.world_day, spec["good_id"])
            return max(0, int(snap.volume or 0) - wash), ""
        if snap.close is None:
            return None, ""
        # The day's price, not its last print (see day_figures).
        fig = (await day_figures(db, world, world.world_day,
                                 {spec["good_id"]: snap.close})).get(spec["good_id"])
        return (fig[0], fig[1]) if fig else (None, "")
    if metric == "total_volume":
        total = await db.scalar(select(func.coalesce(func.sum(PriceSnapshot.volume), 0)).where(
            PriceSnapshot.world_id == world.id, PriceSnapshot.world_day == world.world_day))
        return max(0, int(total or 0) - await _pair_padding(db, world, world.world_day)), ""
    if metric == "stock":
        return int(world.fish_stock or 0), ""
    if metric == "smog":
        return int(world.smog or 0), ""
    if metric == "givers":
        from . import project as project_svc

        return int((await project_svc.gifts_on(db, world, world.world_day))["givers"]), ""
    return None, ""


async def _pair_padding(db: AsyncSession, world: World, day: int,
                        good: str | None = None) -> int:
    """Units to leave out of a "how many will change hands" count: what two
    classmates passed back and forth between themselves. The people who call
    the question can also trade, and a pair handing the same ten loaves to and
    fro costs them nothing and would decide it. For each pair of students (per
    good) only the net flow counts, and at most LIVE_VOLUME units of it: a real
    sale between classmates still shows, a loop between two accounts does not.
    Trades with the town (townsfolk, caravans) are never touched."""
    q = (select(DbTrade.good_id, DbTrade.buyer_player_id, DbTrade.seller_player_id,
                func.sum(DbTrade.qty))
         .where(DbTrade.world_id == world.id, DbTrade.world_day == day)
         .group_by(DbTrade.good_id, DbTrade.buyer_player_id, DbTrade.seller_player_id))
    if good:
        q = q.where(DbTrade.good_id == good)
    rows = (await db.execute(q)).all()
    if not rows:
        return 0
    ids = {pid for _, b, s_, _ in rows for pid in (b, s_)}
    students = set((await db.scalars(select(Player.id).where(
        Player.id.in_(ids), Player.is_npc.is_(False)))).all())
    flows: dict[tuple, list[int]] = {}
    for g, buyer, seller, qty in rows:
        if buyer not in students or seller not in students or buyer == seller:
            continue
        a, b = sorted((buyer, seller), key=str)
        flows.setdefault((g, a, b), [0, 0])[0 if buyer == a else 1] += int(qty or 0)
    return sum((x + y) - min(abs(x - y), LIVE_VOLUME) for x, y in flows.values())


def option_for(value: int, up_at: int, down_at: int) -> str:
    if value >= up_at:
        return "up"
    if value <= down_at:
        return "down"
    return "same"


def reason_score(spec: dict, chip: str, pick: str) -> int:
    """How sound the chip is, given the call. A chip that argues for a different
    answer than the one picked is a reason that does not fit the call."""
    entry = (spec.get("key") or {}).get(chip)
    if not entry:
        return 0
    score = int(entry["score"])
    return score if entry["supports"] == pick else min(score, 30)


async def _bump(db: AsyncSession, world: World, player: Player, kind: str, day: int,
                prev_day: int | None, hit: bool) -> Streak:
    s = await db.scalar(select(Streak).where(Streak.player_id == player.id, Streak.kind == kind))
    if s is None:
        s = Streak(world_id=world.id, player_id=player.id, kind=kind, count=0, best=0, last_day=-99)
        db.add(s)
        await db.flush()
    if not hit:
        s.count = 0
        return s
    s.count = s.count + 1 if (prev_day is not None and s.last_day == prev_day) else 1
    s.best = max(s.best, s.count)
    s.last_day = day
    return s


# Interventions that move a good's price by decree or by a shift of the town's
# curves. One of these landing on the question's good (or on what it is made
# from) AFTER the question was asked decides the day more than any reasoning.
CONFOUND_KINDS = ("price_ceiling", "price_floor", "repeal_ceiling", "repeal_floor", "tax",
                  "subsidy", "supply_shock", "demand_shock")
CONFOUND_WORDS = {
    "price_ceiling": "a price ceiling", "price_floor": "a price floor",
    "repeal_ceiling": "the repeal of a ceiling", "repeal_floor": "the repeal of a floor",
    "tax": "a new levy", "subsidy": "a new subsidy", "supply_shock": "a supply shock",
    "demand_shock": "a shift in demand",
}


def _intervention_goods(kind: str, params: dict) -> set[str]:
    goods = {g for g in (params.get("goods") or []) if g}
    if params.get("good"):
        goods.add(params["good"])
    goods |= {g for g in (params.get("downstream") or []) if g}
    return goods


async def interventions_at_close(db: AsyncSession, world: World, day: int) -> set[tuple]:
    """{(kind, good)} for the interventions of `day` that the daily close itself
    fired (scheduled beats and lesson steps). They land after the day's trading
    is over, so they bind from the next morning and cannot have moved the
    day's price."""
    from ..models import ScheduledEvent

    rows = (await db.scalars(select(ScheduledEvent).where(
        ScheduledEvent.world_id == world.id, ScheduledEvent.world_day == day,
        ScheduledEvent.executed.is_(True)))).all()
    out: set[tuple] = set()
    for ev in rows:
        for good in _intervention_goods(ev.kind, ev.params or {}):
            out.add((ev.kind, good))
    return out


def _utc_naive(dt):
    """Timestamps read back from SQLite are naive and Postgres's are aware;
    compare them on one footing."""
    from datetime import timezone

    return dt.astimezone(timezone.utc).replace(tzinfo=None) if dt.tzinfo is not None else dt


async def confound_for(db: AsyncSession, world: World, row: Forecast) -> dict | None:
    """The intervention, if any, that landed on this price question's good (or
    a direct input) between the asking and the resolving, while the market was
    open. None for questions about anything but a price or a volume."""
    spec = row.spec or {}
    good = spec.get("good_id")
    if spec.get("metric") not in ("close", "volume") or not good:
        return None
    recipe = T.RECIPES.get(good)
    watched = {good} | set(recipe.inputs if recipe else ())
    at_close = await interventions_at_close(db, world, row.world_day)
    rows = (await db.scalars(select(Intervention).where(
        Intervention.world_id == world.id, Intervention.world_day == row.world_day,
        Intervention.kind.in_(CONFOUND_KINDS)).order_by(Intervention.created_at))).all()
    for iv in rows:
        hit = _intervention_goods(iv.kind, iv.params or {}) & watched
        if not hit:
            continue
        if any((iv.kind, g) in at_close for g in hit):
            continue                     # fired by the close: it did not touch today
        if row.created_at is not None and iv.created_at is not None \
                and _utc_naive(iv.created_at) <= _utc_naive(row.created_at):
            continue                     # already in force when the question was asked
        on = sorted(hit)[0]
        name = T.GOODS[on].name.lower() if on in T.GOODS else on
        what = CONFOUND_WORDS.get(iv.kind, "an intervention")
        title = " ".join((iv.crier_copy or "").split())[:120]
        note = (f"The Crown stepped in while this question was open: {what} on {name} "
                "landed before the bell"
                + (f" (“{title}”)" if title else "")
                + ". That, not your reasoning, set the day's price, so nobody is marked "
                "on the call. The reason you chose still counts.")
        return {"kind": iv.kind, "good": on, "day": row.world_day, "what": what,
                "crier": title, "note": note}
    return None


async def resolve_day(db: AsyncSession, world: World) -> dict | None:
    """Close hook: grade today's forecast from the tape and pay out. Idempotent
    (a resolved row is skipped). Called before world_day advances, after the
    day's snapshot, production and the fishery step."""
    from ..pedagogy.evidence import record_evidence

    row = await forecast_for(db, world, world.world_day)
    if row is None or row.state != "open":
        return None
    spec = row.spec
    actual, how = await _actual_fig(db, world, spec)
    void = actual is None
    options = {o["id"]: o["label"] for o in spec["options"]}
    confound = None if void else await confound_for(db, world, row)
    if confound is not None:
        # Something landed on this good after the question was asked. The
        # outcome is no test of the student's reasoning, so nobody is marked
        # on the call; the reason each chose still counts as evidence.
        outcome = {"option": None, "label": None, "actual": None, "base": spec["base"],
                   "explanation": confound["note"],
                   "confound": {**confound, "tape": actual}}
        row.state = "void"
        void = True
    elif void:
        outcome = {"option": None, "label": None, "actual": None, "base": spec["base"],
                   "explanation": "The market was too quiet to call that day, so nobody is marked."}
        row.state = "void"
    elif await _news_untested(db, world, row, actual):
        # The question was about news, and not one unit changed hands: the
        # price in the lane is yesterday's sign still hanging, so "about the
        # same" would mark the textbook reasoning wrong on a quote nobody
        # traded at. No trade, no test: nobody is marked on the call, and the
        # reason each chose still counts as evidence.
        name = spec.get("good_name") or "It"
        outcome = {"option": None, "label": None, "actual": None, "base": spec["base"],
                   "untraded": {"tape": actual},
                   "explanation": f"{name} did not change hands at all that day, so the {actual} in "
                                  "the lane is an old sign still hanging, not a price anyone "
                                  "paid. The news was real and no trade tested it, so nobody "
                                  "is marked on this call. The reason you chose still counts."}
        row.state = "void"
        void = True
    else:
        opt = option_for(actual, spec["up_at"], spec["down_at"])
        prefix = _actual_line(spec, actual, how or "vwap")
        notes = await _honesty_notes(db, world, spec, opt, options)
        outcome = {"option": opt, "label": options[opt], "actual": actual, "base": spec["base"],
                   "explanation": f"{prefix} {spec['explain'][opt]} {notes}".strip()}
        row.state = "resolved"
    row.outcome = outcome

    prev_day = await db.scalar(select(func.max(Forecast.world_day)).where(
        Forecast.world_id == world.id, Forecast.world_day < row.world_day))
    picks = (await db.scalars(select(ForecastPick).where(ForecastPick.forecast_id == row.id))).all()
    paid = 0
    for p in picks:
        player = await db.get(Player, p.player_id)
        if player is None or player.is_npc:
            continue
        correct = None if void else (p.pick == outcome["option"])
        p.correct = correct
        called = await _bump(db, world, player, "forecast", row.world_day, prev_day, True)
        right_streak = await _bump(db, world, player, "fc_right", row.world_day, prev_day,
                                   bool(correct)) if not void else None
        renown = RENOWN_CALLED + min(STREAK_BONUS_CAP, max(0, called.count - 1))
        coins = 0
        if correct:
            coins = coins_right(world.current_week, p.confidence)
            renown += RENOWN_RIGHT[p.confidence]
        elif correct is False:
            renown += RENOWN_UNSURE_WRONG[p.confidence]
        if coins:
            adjust_coins(player, coins)
            await emit(db, world, "forecast_reward",
                       {"forecast": str(row.id), "coins": coins, "confidence": p.confidence},
                       actor=player.id)
        got = await renown_svc.award(db, world, player, renown, "forecast")
        # Evidence: the reason is graded regardless of luck.
        score = reason_score(spec, p.reason, p.pick)
        qid = f"fc:{row.world_day}:{row.template}"
        await record_evidence(db, world, player, row.lo_id, score, "forecast", qid, W_REASON)
        if correct:
            await record_evidence(db, world, player, row.lo_id, 100, "forecast", qid + ":call",
                                  W_OUTCOME)
        if p.because_score is not None and p.because_score >= 40:
            await record_evidence(db, world, player, row.lo_id, p.because_score, "forecast",
                                  qid + ":because", W_BECAUSE)
        p.reward = {"coins": coins, "renown": got["amount"], "reason_score": score,
                    "reason_note": ("sound" if score >= 80 else "partial" if score >= 40
                                    else "tempting"),
                    "because_score": p.because_score,
                    "streak": called.count,
                    "right_streak": right_streak.count if right_streak is not None else 0}
        paid += 1
    await emit(db, world, "forecast_resolved",
               {"forecast": str(row.id), "template": row.template, "option": outcome["option"],
                "calls": paid})
    return {"day": row.world_day, "option": outcome["option"], "calls": paid}


async def _news_untested(db: AsyncSession, world: World, row: Forecast, actual: int) -> bool:
    """A price question about news whose good did not trade at all today and
    whose quote sits in the "about the same" band: nothing tested the news."""
    spec = row.spec
    tpl = BY_KEY.get(row.template)
    if spec.get("metric") != "close" or tpl is None or tpl.quiet:
        return False
    if option_for(actual, spec["up_at"], spec["down_at"]) != "same":
        return False
    volume = await db.scalar(select(PriceSnapshot.volume).where(
        PriceSnapshot.world_id == world.id, PriceSnapshot.good_id == spec["good_id"],
        PriceSnapshot.world_day == world.world_day))
    if int(volume or 0) > 0:
        return False
    units = await db.scalar(select(func.coalesce(func.sum(DbTrade.qty), 0)).where(
        DbTrade.world_id == world.id, DbTrade.good_id == spec["good_id"],
        DbTrade.world_day == world.world_day))
    if int(units or 0) > 0:
        return False
    # The same count the Market board shows ("5 dealt today"): the town's own
    # deals between townsfolk and caravans changed hands too. A call voided
    # for "did not change hands" while the board showed garment trades was a
    # correct call thrown away.
    return await units_dealt_today(db, world, spec["good_id"]) == 0


async def units_dealt_today(db: AsyncSession, world: World, good: str) -> int:
    """Units of `good` that changed hands today by the Market board's count
    (prices.quotes `volume_today`: merchants' trades and the town's own). A
    pure read; valid until the close's open_day wipes the day's tallies."""
    from .market import day_marks

    m = (await day_marks(db, world)).get(good) or {}
    return int(m.get("volume", 0) or 0) + int(m.get("town_volume", 0) or 0)


async def resolve_today(db: AsyncSession, world: World) -> dict | None:
    """Close hook around resolve_day: a bug here must never stop the close."""
    try:
        async with db.begin_nested():
            return await resolve_day(db, world)
    except Exception:
        import logging

        logging.getLogger(__name__).exception("forecast resolution failed")
        return None


async def _honesty_notes(db: AsyncSession, world: World, spec: dict, opt: str,
                         labels: dict[str, str]) -> str:
    """What the explanation owes the student when the tape is thin or defies the
    lesson: a price question settled on a handful of units says so, and an
    outcome the sound reasoning did not point to is called out as such, not
    explained away as if it had been the plan."""
    out = []
    if spec["metric"] == "close":
        units = int(await db.scalar(select(func.coalesce(func.sum(DbTrade.qty), 0)).where(
            DbTrade.world_id == world.id, DbTrade.good_id == spec["good_id"],
            DbTrade.world_day == world.world_day)) or 0)
        if units == 0:
            out.append("No merchant traded it that day, so that price was set by the townsfolk "
                       "and the caravans dealing among themselves. Treat it as a thin signal.")
        elif units < LIVE_VOLUME:
            out.append(f"Only {units} {'unit' if units == 1 else 'units'} changed hands, so one "
                       "keen buyer or seller set the day's price. The shift may be real; the "
                       "sample was tiny.")
    key = (spec.get("key") or {}).values()
    sound = {k["supports"] for k in key if k.get("score", 0) >= 80}
    fair = {k["supports"] for k in key if k.get("score", 0) >= 60}
    if sound and opt not in fair:
        # Only when the outcome defies EVERY sound-or-fair reason on the card
        # (60 and up). When a fair reason does fit (stores softened the first
        # days), the outcome's own explanation has already said so. A reason
        # keyed at 50 or under is a long shot, and an outcome only it explains
        # is still called what it is.
        out.append(f"The textbook reasoning pointed to \"{labels[sorted(sound)[0]].lower()}\" "
                   "and the tape went the other way. That happens when other news or a small "
                   "sample pushes back, and it does not make the reasoning wrong.")
    return " ".join(out)


def _actual_line(spec: dict, actual: int, how: str = "vwap") -> str:
    name = spec.get("good_name") or ""
    base = spec["base"]
    metric = spec["metric"]
    then = spec.get("base_when") or "yesterday"       # "on day 16, before the drought began"
    if metric == "close" and how == "close":
        # Fewer than MIN_PRINT_UNITS changed hands between merchants: there is
        # nothing to average, and saying "the average of the day's trades"
        # beside "0 units changed hands" contradicts itself.
        return (f"{name} ended the day at {actual}, its last price in the lane: too few units "
                f"changed hands between merchants to take an average, and it was {base} {then}.")
    if metric == "close":
        return (f"{name} settled at {actual}, the average of the day's trades by units, "
                f"and it was {base} {then}.")
    if metric == "volume":
        return f"{actual} {name.lower()} changed hands (it was {base} {then})."
    if metric == "total_volume":
        return f"{actual} units changed hands in all (yesterday {base})."
    if metric == "stock":
        return f"The harbour closed at {actual} fish (this morning {base})."
    if metric == "givers":
        return (f"{actual} merchant{'s' if actual != 1 else ''} put coppers in the lighthouse "
                f"fund (the day before, {base}).")
    return f"The haze closed at {actual} (this morning {base})."


async def history(db: AsyncSession, world: World, player: Player, limit: int = 14) -> list[dict]:
    """Resolved forecasts this student called, newest first (for the Ledger)."""
    rows = (await db.execute(
        select(Forecast, ForecastPick).join(ForecastPick, ForecastPick.forecast_id == Forecast.id)
        .where(Forecast.world_id == world.id, ForecastPick.player_id == player.id,
               Forecast.state.in_(("resolved", "void")))
        .order_by(Forecast.world_day.desc()).limit(min(limit, 60)))).all()
    return [{"day": f.world_day, "kicker": f.spec["kicker"], "lo": f.lo_id,
             "pick": p.pick, "correct": p.correct, "confidence": p.confidence,
             "reward": p.reward} for f, p in rows]
