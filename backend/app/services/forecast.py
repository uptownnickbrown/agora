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
COINS_RIGHT = {1: 5, 2: 10, 3: 18}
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
    series: list[int] = field(default_factory=list)   # recent closes, oldest first
    move: float = 0.0                # yesterday's close vs the one before, as a fraction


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

    def cond(self, *kinds: str) -> list[dict]:
        return [c for c in self.conditions if c.get("kind") in kinds]


async def gather_facts(db: AsyncSession, world: World) -> Facts:
    from . import dawn as dawn_svc
    from .fun import fish_capacity
    from .market import good_unlocked

    today = world.world_day
    snaps = (await db.scalars(
        select(PriceSnapshot).where(PriceSnapshot.world_id == world.id,
                                    PriceSnapshot.world_day >= today - 8,
                                    PriceSnapshot.world_day < today)
        .order_by(PriceSnapshot.world_day))).all()
    by_good: dict[str, list[PriceSnapshot]] = {}
    for s in snaps:
        by_good.setdefault(s.good_id, []).append(s)
    goods: dict[str, GoodFacts] = {}
    total_volume = 0
    for gid, good in T.GOODS.items():
        if not good_unlocked(world, gid):
            continue
        rows = by_good.get(gid, [])
        closes = [r.close for r in rows if r.close]
        gf = GoodFacts(gid, good.name, series=closes[-7:])
        if closes:
            gf.close = closes[-1]
            if len(closes) >= 2 and closes[-2]:
                gf.move = (closes[-1] - closes[-2]) / closes[-2]
        last = rows[-1] if rows else None
        if last is not None and last.world_day == today - 1:
            gf.volume = int(last.volume or 0)
            total_volume += gf.volume
        goods[gid] = gf

    conditions = await dawn_svc.conditions(db, world)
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
            ended.append({"kind": iv.kind, "hot": hot, "copy": iv.crier_copy or "",
                          "goods": list(params.get("goods") or [params.get("good")])})
    repeals = (await db.scalars(
        select(Intervention).where(Intervention.world_id == world.id,
                                   Intervention.kind == "repeal_ceiling",
                                   Intervention.world_day >= today - 2))).all()
    repealed = [str((r.params or {}).get("good")) for r in repeals if (r.params or {}).get("good")]
    auction = await db.scalar(
        select(func.count()).select_from(Intervention).where(
            Intervention.world_id == world.id, Intervention.kind == "license_auction",
            Intervention.world_day >= today - 7))
    posts = (await db.scalars(
        select(CrierPost.title).where(CrierPost.world_id == world.id,
                                      CrierPost.world_day >= today - 4))).all()
    rules = world.market_rules or {}
    fishing = world.fishing_rules or {}
    return Facts(
        day=today, week=world.current_week, goods=goods, total_volume=total_volume,
        conditions=conditions, teaser=teaser, ended=ended, repealed=repealed,
        auction_recent=bool(auction), titles=[t.lower() for t in posts],
        smog=int(world.smog or 0), fish_stock=int(world.fish_stock or 0),
        fish_cap=int(fish_capacity(world)),
        quota=(int(fishing["quota"]) if fishing.get("quota") is not None else None),
        ceilings=dict(rules.get("ceilings") or {}),
        smog_levy=(int(rules["smog_tax_per_unit"]) if rules.get("smog_tax_per_unit") else None),
    )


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
}
UNITS = {"close": "coppers", "volume": "units", "total_volume": "units",
         "stock": "fish", "smog": "haze"}
MIN_DELTA = {"close": 2, "volume": 2, "total_volume": 3, "stock": 3, "smog": 5}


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
    pool = sorted(g for g in goods if g in f.goods and f.goods[g].close)
    # A good nobody has traded lately closes where it closed yesterday, which
    # makes "about the same" a free answer. Prefer one with a live market.
    live = [g for g in pool if f.goods[g].volume > 0 or len(set(f.goods[g].series[-4:])) > 1]
    pool = live or pool
    # Rotate by day so a three-day festival asks about each of its goods in turn.
    return pool[f.day % len(pool)] if pool else None


def _t_festival_eve(f: Facts, rng):
    tz = f.teaser
    if not tz or tz.get("kind") != "festival":
        return None
    if f.cond("festival"):
        return None
    good = _pick_good(f, ["garments", "bread"], rng)
    return {"good": good} if good else None


def _t_festival_on(f: Facts, rng):
    cs = f.cond("festival")
    if not cs:
        return None
    good = _pick_good(f, cs[0].get("goods") or [], rng)
    return {"good": good, "cond": cs[0]} if good else None


def _t_lanterns_out(f: Facts, rng):
    if f.cond("festival"):
        return None
    for e in f.ended:
        if e["kind"] == "demand_shock" and e["hot"] and re.search(
                r"festival|lantern", e["copy"], re.I):
            good = _pick_good(f, e["goods"], rng)
            if good:
                return {"good": good}
    return None


def _t_drought_grain(f: Facts, rng):
    for c in f.cond("drought"):
        if "grain" in (c.get("goods") or []) and "grain" in f.goods:
            return {"good": "grain", "cond": c}
    return None


def _t_drought_down(f: Facts, rng):
    if not any("grain" in (c.get("goods") or []) for c in f.cond("drought")):
        return None
    good = _pick_good(f, ["flour", "bread"], rng)
    return {"good": good} if good else None


def _t_ceiling_volume(f: Facts, rng):
    goods = [g for g in f.ceilings if g in f.goods]
    if not goods:
        return None
    good = sorted(goods)[0]
    return {"good": good, "cap": f.ceilings[good]}


def _t_ceiling_lifted(f: Facts, rng):
    goods = [g for g in f.repealed if g in f.goods and f.goods[g].close]
    return {"good": goods[0]} if goods else None


def _t_quiet_spell(f: Facts, rng):
    cs = f.cond("slump")
    if not cs:
        return None
    good = _pick_good(f, cs[0].get("goods") or [], rng)
    return {"good": good, "cond": cs[0]} if good else None


def _t_caravan(f: Facts, rng):
    cs = f.cond("boom")
    if not cs:
        return None
    good = _pick_good(f, cs[0].get("goods") or [], rng)
    return {"good": good, "cond": cs[0]} if good else None


def _t_licence(f: Facts, rng):
    if f.auction_recent and "glowdye" in f.goods and f.goods["glowdye"].close:
        return {"good": "glowdye"}
    return None


def _t_charter(f: Facts, rng):
    if any("offers charters" in t for t in f.titles) and "tools" in f.goods and f.goods["tools"].close:
        return {"good": "tools"}
    return None


def _t_gray_skies(f: Facts, rng):
    if f.week >= 6 and f.smog > 0:
        return {}
    return None


def _t_levy(f: Facts, rng):
    if f.smog_levy and "iron" in f.goods and f.goods["iron"].close:
        return {"good": "iron", "per_unit": f.smog_levy}
    return None


def _t_quota(f: Facts, rng):
    if f.quota is not None or f.cond("fishery_closed"):
        return {"quota": f.quota if f.quota is not None else 0}
    return None


def _t_wars(f: Facts, rng):
    return {} if f.cond("tournament") else None


def _t_quiet_close(f: Facts, rng):
    live = [g for g, gf in f.goods.items() if gf.close and gf.volume >= 3]
    pool = live or [g for g, gf in f.goods.items() if gf.close]
    if not pool:
        return None
    return {"good": sorted(pool)[rng.randrange(len(pool))]}


def _mover(f: Facts, up: bool):
    best, best_move = None, 0.0
    for gid, gf in sorted(f.goods.items()):
        if not gf.close or gf.volume < 3 or len(gf.series) < 2:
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
        "yesterday. How many will change hands today?",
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
        "The Crown has lifted the cap on {gn}, and sellers may ask what they like again. {Gn} closed at "
        "{base} yesterday. Where will it close today?",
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
        "The Lantern Festival is on and the streets are full. {Gn} closed at {base} yesterday. "
        "Where will they close today?",
        (("up", 100, "Revelers want more {gn} at every price, so demand shifts right and the price climbs."),
         ("same", 60, "Yesterday's close already had the festival in it, so the price holds where buyers and sellers settled."),
         ("down", 50, "Makers rush to sell into the crowd, and the extra supply takes the edge off the price."),
         ("down", 0, "When a price has gone up, it has to come back down by tomorrow.")),
        {"up": "The price rose. More buyers at every price is a shift of demand, and the new crowd pulled the price up the supply curve.",
         "same": "The price held. A shift in demand moves the price once; after that it stays until something else moves it.",
         "down": "The price slipped. Sellers answered the crowd with more goods, and extra supply took the edge off."},
        _t_festival_on,
        "Say whether the festival shifts demand or moves along it, and what that does to price.",
        ("demand", "shift", "right", "more", "buyers", "price")),
    Tpl("lanterns_out", "ch3-shortage-surplus", "close", 0.12, False,
        "The lanterns have gone out",
        "The lanterns have gone out and the revelers are heading home. {Gn} closed at {base} yesterday. "
        "Where will they close today?",
        (("down", 100, "The extra demand is gone and sellers who stocked up are left with too much, so the price slides."),
         ("same", 60, "Markets take a few days to adjust, so yesterday's price mostly holds."),
         ("up", 40, "Shelves are bare after the rush, so scarcity keeps the price high."),
         ("up", 0, "A price that was high yesterday will be high today because prices have momentum.")),
        {"up": "The price stayed high. Thin shelves after the rush kept sellers firm, though the extra buyers had gone.",
         "same": "The price held for now. Prices take a few days to find a new level once demand shifts back.",
         "down": "The price fell. Demand shifted back left, and goods made for the crowd were left with too few buyers."},
        _t_lanterns_out,
        "Explain what happens to price and stock when a demand boom ends.",
        ("demand", "surplus", "fall", "left", "too much", "price")),
    Tpl("festival_eve", "ch3-shift-vs-movement", "close", 0.12, False,
        "The Lantern Festival is coming",
        "The Crier says the Lantern Festival is on its way, but the crowds have not arrived yet. {Gn} "
        "closed at {base} yesterday. Where will they close today?",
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
        "The drought has withered the fields, so less grain is coming to market. Grain closed at {base} "
        "yesterday. Where will it close today?",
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
        "Grain is scarce, and {gn} is made from it. {Gn} closed at {base} yesterday. Where will it close today?",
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
        "A quiet spell has settled on the market, and fewer townsfolk are buying {goods}. {Gn} closed at "
        "{base} yesterday. Where will it close today?",
        (("down", 100, "Demand has shifted left, so at every price fewer people buy, and the price falls."),
         ("same", 60, "Sellers hold their price and sit on their stock for now."),
         ("up", 0, "Fewer sales means sellers must charge more to make up the lost income."),
         ("down", 20, "Prices always fall in quiet weeks.")),
        {"up": "The price rose in spite of the lull, which usually means supply shrank as well.",
         "same": "The price held. Sellers waited out the lull instead of cutting.",
         "down": "The price fell. When demand shifts left, buyers pay less at every quantity."},
        _t_quiet_spell,
        "Say what falling demand does to price and to how much is sold.",
        ("demand", "fall", "shift", "left", "fewer", "price")),
    Tpl("caravan_rush", "ch3-shift-vs-movement", "close", 0.12, False,
        "A caravan has come to town",
        "A trade caravan has arrived, hungry for {goods}. {Gn} closed at {base} yesterday. Where will it "
        "close today?",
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
        "The Crown is licensing who may make glowdye, and the sealed bids are in. Glowdye closed at {base} "
        "yesterday. Where will it close today?",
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
        "tool. Tools closed at {base} yesterday. Where will they close today?",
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
        "one of the smokiest works in town. Iron closed at {base} yesterday. Where will it close today?",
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
    Tpl("quiet_jump", "ch3-shortage-surplus", "close", 0.12, True,
        "A price jumped",
        "{Gn} jumped {pct_moved}% yesterday and closed at {base}. Nothing else is in the news. Where will "
        "it close today?",
        (("same", 100, "With no news today, the new price is where buyers and sellers last agreed, so it mostly holds."),
         ("down", 60, "A jump above the usual price draws in new sellers, and their supply pulls it back."),
         ("up", 50, "Whatever pushed the price up is still working its way through the market."),
         ("up", 0, "A price that rose will keep rising because it is rising.")),
        {"up": "The price kept climbing. Whatever lifted it was bigger than one day.",
         "same": "The price held. With no new news, the market had already found its footing.",
         "down": "The price came back. A price above where sellers would happily offer draws new supply that pulls it down."},
        _t_jump,
        "Explain what pulls a price that jumped back, or keeps it there.",
        ("supply", "demand", "sellers", "buyers", "equilibrium", "price")),
    Tpl("quiet_slide", "ch3-shortage-surplus", "close", 0.12, True,
        "A price slid",
        "{Gn} slid {pct_moved}% yesterday and closed at {base}. Nothing else is in the news. Where will it "
        "close today?",
        (("same", 100, "With no news today, the new price is where buyers and sellers last agreed, so it mostly holds."),
         ("up", 60, "A drop below the usual price draws in bargain hunters, and their demand pulls it back up."),
         ("down", 50, "Whatever pushed the price down is still working its way through the market."),
         ("down", 0, "A price that fell will keep falling because it is falling.")),
        {"up": "The price came back. Cheap goods bring buyers in, and their demand pulls the price up.",
         "same": "The price held. With no new news, the market had already found its footing.",
         "down": "The price kept sliding. Whatever pushed it down was bigger than one day."},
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
        "No news today. {Gn} closed at {base} yesterday. Where will it close today?",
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
    return None


def thresholds(metric: str, pct: float, base: int,
               series: list[int] | None = None) -> tuple[int, int]:
    """(up_at, down_at): a value at or above `up_at` is "up", at or below
    `down_at` is "down", anything between is "same". The "same" band is at
    least `pct` of the base and at least 60% of the good's recent typical
    day-to-day swing (capped), so a jumpy thin market does not make "about the
    same" an impossible call."""
    delta = max(MIN_DELTA[metric], math.ceil(base * pct))
    if series and len(series) >= 3 and metric in ("close", "volume"):
        swing = sum(abs(b - a) for a, b in zip(series, series[1:])) / (len(series) - 1)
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


def _fmt(text: str, data: dict) -> str:
    try:
        return text.format(**data)
    except (KeyError, IndexError):
        return text


def build_spec(f: Facts, tpl: Tpl, params: dict, rng: random.Random) -> dict | None:
    base = _metric_base(f, tpl, params)
    if base is None or (tpl.metric == "close" and not base):
        return None
    good = params.get("good")
    gf0 = f.goods.get(good) if good else None
    up_at, down_at = thresholds(tpl.metric, tpl.pct, int(base),
                                gf0.series if gf0 is not None else None)
    gname = T.GOODS[good].name if good in T.GOODS else ""
    cond = params.get("cond") or {}
    names = [T.GOODS[g].name.lower() for g in (cond.get("goods") or []) if g in T.GOODS]
    goods_txt = (", ".join(names[:-1]) + " and " + names[-1] if len(names) > 1
                 else "".join(names)) or gname.lower()
    data = {"gn": gname.lower(), "Gn": gname, "base": int(base), "cap": params.get("cap", ""),
            "quota": params.get("quota", ""), "goods": goods_txt, "per_unit": params.get("per_unit", ""),
            "pct_moved": params.get("pct_moved", ""), "room": f.fish_cap,
            "up_at": up_at, "down_at": down_at}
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
        "template": tpl.key, "kicker": tpl.kicker, "prompt": _fmt(tpl.prompt, data),
        "metric": tpl.metric, "unit": UNITS[tpl.metric], "good_id": good, "good_name": gname or None,
        "base": int(base), "up_at": up_at, "down_at": down_at,
        "options": options, "reasons": chips, "key": key,
        "explain": {k: _fmt(v, data) for k, v in tpl.explain.items()},
        "lo_id": tpl.lo, "lo_short": lo.short,
        "rubric": tpl.rubric, "keywords": list(tpl.keywords),
        "context": {"series": series, "condition": (
            {"kind": cond.get("kind"), "title": cond.get("title"), "art": cond.get("art")}
            if cond else None), "base": int(base), "up_at": up_at, "down_at": down_at,
            "unit": UNITS[tpl.metric]},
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


async def choose_spec(db: AsyncSession, world: World) -> dict | None:
    """Today's question, from public facts. Deterministic given the world seed,
    the day and the facts. Catalyst templates beat quiet ones; among those that
    apply, the least-used in this world goes first (so every scripted beat gets
    its question), never the same template and good two days running if there
    is a choice."""
    f = await gather_facts(db, world)
    rng = random.Random(f"fc:{_seed_root(world)}:{world.world_day}")
    uses = await _uses(db, world)
    last_tpl, last_good = await _yesterday_template(db, world)
    built: list[tuple[bool, int, int, dict]] = []
    for order, tpl in enumerate(TEMPLATES):
        params = tpl.trigger(f, random.Random(f"{rng.random()}:{tpl.key}"))
        if params is None:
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


def reward_table() -> dict:
    return {"right": {str(n): {"coins": COINS_RIGHT[n], "renown": RENOWN_RIGHT[n]} for n in FEATHERS},
            "called": {"renown": RENOWN_CALLED},
            "unsure_wrong": {str(n): RENOWN_UNSURE_WRONG[n] for n in FEATHERS}}


async def class_split(db: AsyncSession, forecast: Forecast, spec: dict,
                      mine: ForecastPick | None) -> dict | None:
    rows = (await db.execute(
        select(ForecastPick.pick, func.count()).join(Player, Player.id == ForecastPick.player_id)
        .where(ForecastPick.forecast_id == forecast.id, Player.is_npc.is_(False),
               Player.is_visitor.is_(False)).group_by(ForecastPick.pick))).all()
    counts = {p: n for p, n in rows}
    n = sum(counts.values())
    if n < SPLIT_MIN_CLASS:
        return None
    return {"n": n, "options": [
        {"id": o["id"], "label": o["label"], "n": counts.get(o["id"], 0),
         "pct": round(100 * counts.get(o["id"], 0) / n),
         "mine": bool(mine and mine.pick == o["id"])} for o in spec["options"]]}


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
                 "mine": _mine_view(spec, pick), "rewards": reward_table()}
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
    reasons = [{"id": r["id"], "text": r["text"],
                "sound": (key.get(r["id"], {}).get("score", 0) >= 80)}
               for r in spec["reasons"]]
    reward = (pick.reward or None) if pick is not None else None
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
                 confidence: int, reason: str, because: str | None) -> dict:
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
        from ..pedagogy.tutor import grade_free_text

        score, _ = await grade_free_text(
            world, SimpleNamespace(prompt=spec["prompt"] + " (the student is explaining their call)",
                                   rubric=spec["rubric"], keywords=tuple(spec["keywords"])),
            because)
        existing.because_score = score
    player.last_active_day = world.world_day
    await db.flush()
    full = await view(db, world, player)
    return full


# =========================================================================================
# Resolution (the close)
# =========================================================================================

async def _actual(db: AsyncSession, world: World, spec: dict) -> int | None:
    metric = spec["metric"]
    if metric in ("close", "volume"):
        snap = await db.scalar(select(PriceSnapshot).where(
            PriceSnapshot.world_id == world.id, PriceSnapshot.good_id == spec["good_id"],
            PriceSnapshot.world_day == world.world_day))
        if snap is None:
            return None
        return snap.close if metric == "close" else int(snap.volume or 0)
    if metric == "total_volume":
        total = await db.scalar(select(func.coalesce(func.sum(PriceSnapshot.volume), 0)).where(
            PriceSnapshot.world_id == world.id, PriceSnapshot.world_day == world.world_day))
        return int(total or 0)
    if metric == "stock":
        return int(world.fish_stock or 0)
    if metric == "smog":
        return int(world.smog or 0)
    return None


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


async def resolve_day(db: AsyncSession, world: World) -> dict | None:
    """Close hook: grade today's forecast from the tape and pay out. Idempotent
    (a resolved row is skipped). Called before world_day advances, after the
    day's snapshot, production and the fishery step."""
    from ..pedagogy.evidence import record_evidence

    row = await forecast_for(db, world, world.world_day)
    if row is None or row.state != "open":
        return None
    spec = row.spec
    actual = await _actual(db, world, spec)
    void = actual is None
    options = {o["id"]: o["label"] for o in spec["options"]}
    if void:
        outcome = {"option": None, "label": None, "actual": None, "base": spec["base"],
                   "explanation": "The market was too quiet to call today, so nobody is marked."}
        row.state = "void"
    else:
        opt = option_for(actual, spec["up_at"], spec["down_at"])
        prefix = _actual_line(spec, actual)
        outcome = {"option": opt, "label": options[opt], "actual": actual, "base": spec["base"],
                   "explanation": f"{prefix} {spec['explain'][opt]}".strip()}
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
            coins = COINS_RIGHT[p.confidence]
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


async def resolve_today(db: AsyncSession, world: World) -> dict | None:
    """Close hook around resolve_day: a bug here must never stop the close."""
    try:
        async with db.begin_nested():
            return await resolve_day(db, world)
    except Exception:
        import logging

        logging.getLogger(__name__).exception("forecast resolution failed")
        return None


def _actual_line(spec: dict, actual: int) -> str:
    name = spec.get("good_name") or ""
    base = spec["base"]
    metric = spec["metric"]
    if metric == "close":
        return f"{name} closed at {actual} (yesterday {base})."
    if metric == "volume":
        return f"{actual} {name.lower()} changed hands (yesterday {base})."
    if metric == "total_volume":
        return f"{actual} units changed hands in all (yesterday {base})."
    if metric == "stock":
        return f"The harbour closed at {actual} fish (this morning {base})."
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
