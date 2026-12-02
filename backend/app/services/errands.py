"""Daily errands: three small jobs a day, a chest for doing all three.

How it works
- The three errands are DEALT deterministically from (world seed, merchant,
  day, week): one "easy" (a visit somewhere), one "trade" (market or shop) and
  one "work" (spend effort). An errand is not dealt again for three days.
- Progress is never stored. It is recomputed from the event log and the trade
  tape for that world day, so nothing can drift and no service needs to know
  errands exist.
- A row in `daily_errands` appears the first time a POST touches the day
  (collect, claim, dawn seen). From then on the dealt errands are frozen, even
  if the instructor advances the week at noon.
- Renown for a finished errand is paid when it is COLLECTED (POST
  /errands/collect, or implicitly by the chest claim). The client collects at
  the moment it wants to stage the tick.
- All three done opens the chest: three crates whose contents were seeded
  before the choice, so the reveal of the other two is honest.
"""
from __future__ import annotations

import math
import random
from dataclasses import dataclass, field

from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from .. import template as T
from ..models import (
    DailyErrand,
    DbTrade,
    EconEvent,
    Forecast,
    Player,
    RushSession,
    ShopListing,
    World,
)
from . import renown as renown_svc
from .common import GameError, adjust_coins, adjust_goods, emit
from .worlds import seed_root

ERRANDS_PER_DAY = 3
CRATES = 3
FULL_SET_RENOWN = 5          # paid with the chest, whatever the crate holds
CHEST_EFFORT = 5
# A coin crate BEFORE the week scale (template.REWARDS, balance v3), inclusive,
# in steps of 5. `crates` scales it by the week the chest is opened in.
CHEST_COINS = tuple(T.REWARDS["chest_coins"])
CHEST_RENOWN = (15, 20, 25, 30)
# Stage 5: the chest is a choice. Three crates of three DIFFERENT kinds, each
# labelled with what is in it and none with how much: one is always coppers,
# the other two are drawn from these (the weights are how often each turns up).
CHEST_OTHER = {"effort": 4, "renown": 4, "stock": 4, "fish": 2, "kit": 1}
CHEST_EFFORTS = (6, 8, 10)
CHEST_FISH = (3, 5)
# The coin crate is worth about a quarter of the merchant's average rush (the
# old week-scaled amount is its floor), and a stock crate about a fifth of one
# at today's price: worth opening for a merchant whose rush takes thousands.
CHEST_COIN_SHARE = (0.20, 0.30)
CHEST_STOCK_SHARE = (0.15, 0.25)
CHEST_STOCK_UNITS = (1, 24)      # one set of tools is a crate; so are two dozen sheaves
CHEST_KIT_MAX_PRICE = 720
CHEST_LABEL = {"coins": "A purse of coppers", "effort": "A hot supper and a rest",
               "renown": "A good word in the Guild", "kit": "Something for the shop",
               "fish": "A basket of fish"}
CHEST_ICON = {"coins": "ui/coin", "effort": "ui/effort_token", "renown": "ui/icon_star",
              "kit": "ui/crate_3", "fish": "goods/fish"}
# An errand is a day's honest work, so it cannot be finished by trading with
# yourself or a second account at a silly price: a trade counts toward a
# market errand only when it is at a price near what the town itself would
# trade at (the ladder band, shops.retail_band, with some slack above its top
# for a lively market), is not with oneself, and at most this many units a day
# count with any one classmate (the town's own traders are not limited).
PAIR_UNITS_PER_DAY = 12
BAND_SLACK = 1.5
# The same errand is not dealt again for this many days.
NO_REPEAT_DAYS = 3

# Event kinds a meal might be logged under (the economy slice owns the verb).
MEAL_KINDS = ("meal", "meal_eaten", "ate", "meal_ate", "eat")
HAGGLE_KINDS = ("haggle_closed", "haggle_walked", "haggle_declined")
_LEDGER_KINDS = (
    "gathered", "crafted", "fishing_cast", "puzzle_solved", "puzzle_failed",
    "check_answered", "shop_listed", "shop_sale", "crier_read", *HAGGLE_KINDS,
    *MEAL_KINDS, "rush_finished", "shop_visit_bought", "forecast_called",
    "fishing_release",
)


# -- what the player did today (read from the log) --------------------------------

@dataclass
class DayLedger:
    gathered: dict[str, int] = field(default_factory=dict)   # good -> qty
    gather_effort: int = 0
    crafted: int = 0
    craft_effort: int = 0
    casts: int = 0
    fish: int = 0
    puzzle_done: int = 0
    checks: int = 0
    shelf: dict[str, int] = field(default_factory=dict)      # good -> most stocked
    shop_coins: int = 0
    shop_sold: int = 0
    haggles: int = 0
    crier_reads: int = 0
    meals: int = 0
    rushes: int = 0                # rushes run to the closing bell today
    rush_stars: int = 0
    visits: int = 0                # purchases from a classmate's shop
    forecasts: int = 0             # Call It: today's forecast made
    released: int = 0              # fish let go at the Docks
    sold_qty: int = 0
    sold_coins: int = 0
    bought_qty: int = 0
    bought_coins: int = 0

    @property
    def effort_spent(self) -> int:
        return (self.gather_effort + self.craft_effort
                + self.casts * T.BALANCE["fishing_effort_cost"])

    @property
    def shelf_total(self) -> int:
        return sum(self.shelf.values())


def _int(value, default: int = 0) -> int:
    try:
        return int(value)
    except (TypeError, ValueError):
        return default


async def day_ledger(db: AsyncSession, world: World, player: Player,
                     day: int) -> DayLedger:
    """Two indexed reads: this player's events for the day, and the day's
    trades they were on either side of."""
    led = DayLedger()
    events = (
        await db.execute(
            select(EconEvent.kind, EconEvent.payload).where(
                EconEvent.world_id == world.id,
                EconEvent.actor_player_id == player.id,
                EconEvent.world_day == day,
                EconEvent.kind.in_(_LEDGER_KINDS))
        )
    ).all()
    for kind, payload in events:
        p = payload or {}
        if kind == "gathered":
            good = p.get("good")
            qty = _int(p.get("qty"))
            led.gathered[good] = led.gathered.get(good, 0) + qty
            led.gather_effort += _int(p.get("effort"))
        elif kind == "crafted":
            qty = _int(p.get("qty"))
            led.crafted += qty
            if "effort" in p:
                led.craft_effort += _int(p.get("effort"))
            else:
                recipe = T.RECIPES.get(p.get("good"))
                if recipe:
                    led.craft_effort += recipe.effort * (qty // max(1, recipe.out_qty))
        elif kind == "fishing_cast":
            led.casts += 1
            led.fish += _int(p.get("qty"))
        elif kind in ("puzzle_solved", "puzzle_failed"):
            led.puzzle_done += 1
        elif kind == "check_answered":
            led.checks += 1
        elif kind == "shop_listed":
            good = p.get("good")
            led.shelf[good] = max(led.shelf.get(good, 0), _int(p.get("qty")))
        elif kind == "shop_sale":
            if p.get("via") == "visit":
                # A classmate bought from the shelf on Shop Row. Two students
                # (or one with a second account) can pass coins back and forth
                # that way, so it never counts toward "take in N coppers".
                continue
            qty = _int(p.get("qty"))
            led.shop_sold += qty
            led.shop_coins += qty * _int(p.get("price"))
        elif kind in HAGGLE_KINDS:
            led.haggles += 1
        elif kind == "crier_read":
            led.crier_reads += 1
        elif kind in MEAL_KINDS:
            led.meals += 1
        elif kind == "rush_finished":
            led.rushes += 1
            led.rush_stars += _int(p.get("stars"))
        elif kind == "shop_visit_bought":
            led.visits += 1
        elif kind == "forecast_called":
            led.forecasts += 1
        elif kind == "fishing_release":
            led.released += _int(p.get("qty"))
    trades = (
        await db.execute(
            select(DbTrade.seller_player_id, DbTrade.buyer_player_id,
                   DbTrade.qty, DbTrade.price, DbTrade.good_id).where(
                DbTrade.world_id == world.id,
                DbTrade.world_day == day,
                or_(DbTrade.seller_player_id == player.id,
                    DbTrade.buyer_player_id == player.id))
            .order_by(DbTrade.seq, DbTrade.created_at)
        )
    ).all()
    trades = [t for t in trades if t[0] != t[1]]      # a trade with oneself is no trade
    if not trades:
        return led
    from .market import town_states   # late: market -> worlds, like shops
    from .shops import retail_band

    town = await town_states(db, world)
    others = {(b if s == player.id else s) for s, b, *_ in trades}
    townsfolk = set((await db.scalars(select(Player.id).where(
        Player.id.in_(others), Player.is_npc.is_(True)))).all())
    bands: dict[str, tuple[int, int]] = {}
    with_pal: dict = {}
    # A sell errand is for goods you MADE or kept, not goods you bought today to
    # turn round: units bought today (per good) are netted off what you sell,
    # and a sale back to someone you bought that good from today never counts.
    bought_pool: dict[str, int] = {}
    bought_from: dict[str, set] = {}
    for seller_id, buyer_id, qty, price, good_id in trades:
        if good_id not in bands:
            bands[good_id] = (retail_band(world, good_id, town.get(good_id))
                              if good_id in T.GOODS else (0, 10 ** 9))
        lo, hi = bands[good_id]
        if not lo <= price <= math.ceil(hi * BAND_SLACK):
            continue          # off the town's ladder: a wash or an overpayment, no credit
        other = buyer_id if seller_id == player.id else seller_id
        if other not in townsfolk:
            room = max(0, PAIR_UNITS_PER_DAY - with_pal.get(other, 0))
            qty = min(qty, room)
            with_pal[other] = with_pal.get(other, 0) + qty
            if qty <= 0:
                continue
        if buyer_id == player.id:
            led.bought_qty += qty
            led.bought_coins += qty * price
            bought_pool[good_id] = bought_pool.get(good_id, 0) + qty
            bought_from.setdefault(good_id, set()).add(seller_id)
        if seller_id == player.id:
            if buyer_id in bought_from.get(good_id, ()):
                continue                       # sold straight back to who sold it to you
            flipped = min(qty, bought_pool.get(good_id, 0))
            bought_pool[good_id] = bought_pool.get(good_id, 0) - flipped
            qty -= flipped
            if qty <= 0:
                continue
            led.sold_qty += qty
            led.sold_coins += qty * price
    return led


# -- the pool -----------------------------------------------------------------------

@dataclass(frozen=True)
class ErrandDef:
    kind: str
    slot: str            # easy | trade | work
    go: str              # place id on the town map
    min_week: int = 1


POOL: tuple[ErrandDef, ...] = (
    ErrandDef("puzzle", "easy", "tavern"),
    ErrandDef("check", "easy", "roost"),
    ErrandDef("crier", "easy", "crier"),
    ErrandDef("haggle", "easy", "caravan"),
    ErrandDef("fish", "easy", "docks"),
    ErrandDef("meal", "easy", "workshop"),
    ErrandDef("forecast", "easy", "roost"),
    ErrandDef("release", "easy", "docks"),
    ErrandDef("sell", "trade", "market"),
    ErrandDef("buy", "trade", "market"),
    ErrandDef("shop", "trade", "shop"),
    ErrandDef("trade_both", "trade", "market"),
    # Shop Row needs classmates with stock on their shelves; by week 2 the
    # street has filled in.
    ErrandDef("visit", "trade", "shop", min_week=2),
    ErrandDef("gather", "work", "workshop"),
    ErrandDef("craft", "work", "workshop", min_week=2),
    ErrandDef("effort", "work", "workshop"),
    ErrandDef("revenue", "work", "market"),
    ErrandDef("rush", "work", "shop"),
    ErrandDef("rush_stars", "work", "shop", min_week=2),
    ErrandDef("land", "work", "docks"),
)
_DEF = {d.kind: d for d in POOL}
SLOTS = ("easy", "trade", "work")


def meals_exist() -> bool:
    """True once the economy slice has shipped the meal verb (it adds its
    balance numbers under keys that start with "meal")."""
    return any(str(k).startswith("meal") for k in T.BALANCE)


def _eligible(d: ErrandDef, world: World, week: int) -> bool:
    if week < d.min_week:
        return False
    if d.kind in ("fish", "land", "release"):
        rules = world.fishing_rules or {}
        # A closed season or a quota can make a cast count impossible to hit.
        return not rules.get("closed") and rules.get("quota") is None
    if d.kind == "meal":
        return meals_exist()
    if d.kind == "craft":
        return any(r.unlock_week <= week for r in T.RECIPES.values())
    return True


def _gather_mult(player: Player) -> int:
    base = T.BALANCE["gather_yield_per_effort"]
    return base * (T.BALANCE["aptitude_multiplier"] if player.aptitude_good else 1)


def _target(d: ErrandDef, rng: random.Random, player: Player, week: int) -> int:
    k = d.kind
    if k in ("puzzle", "check", "crier", "haggle", "meal", "rush", "visit",
             "forecast", "release"):
        return 1
    if k == "land":
        return rng.choice((1, 2))
    if k == "rush_stars":
        return rng.choice((2, 3))
    if k == "fish":
        return rng.choice((1, 2))
    if k == "sell":
        # v2: a specialty comes in three to an effort, so a handful is one tap.
        return rng.choice((6, 8, 10)) if week <= 1 else rng.choice((8, 10, 12))
    if k == "buy":
        return rng.choice((2, 3, 4))
    if k == "shop":
        return rng.choice((4, 6, 8))
    if k == "trade_both":
        return 2
    if k == "gather":
        return rng.choice((4, 5, 6)) * _gather_mult(player)
    if k == "craft":
        return rng.choice((2, 3, 4))
    if k == "effort":
        return rng.choice((12, 15))
    if k == "revenue":
        # v2 price scale. Week 1 is a pack of raw goods at 5 to 12 coppers; by
        # week 4 a single rush or a few loaves clears several hundred.
        if week <= 1:
            return rng.choice((100, 140))
        if week <= 3:
            return rng.choice((250, 350))
        if week <= 5:
            return rng.choice((500, 650))
        return rng.choice((800, 1000))
    return 1


def _seed(world: World, player: Player, day: int, salt: str) -> str:
    # Rooted in the world's server-side secret (never a public id), so the
    # deal and the chest cannot be worked out from /state.
    world_seed = seed_root(world)
    # Merchant name + aptitude rather than the random player id: a pinned-seed
    # world (the demo) then deals the same errands on every reseed.
    return (f"{salt}:{world_seed}:{player.merchant_name}:"
            f"{player.aptitude_good or ''}:{day}")


def _pick_day(world: World, player: Player, day: int, week: int,
              avoid: set[str]) -> tuple[list[ErrandDef], random.Random]:
    """One errand per slot for `day`, steering clear of `avoid` (the last three
    days' kinds) whenever a slot has another option. Returns the picks and the rng,
    positioned so targets can be drawn from the same stream."""
    rng = random.Random(_seed(world, player, day, "errands"))
    picks = []
    for slot in SLOTS:
        options = sorted((d for d in POOL if d.slot == slot
                          and _eligible(d, world, week)), key=lambda d: d.kind)
        fresh = [d for d in options if d.kind not in avoid]
        picks.append(rng.choice(fresh or options))
    return picks, rng


def deal(world: World, player: Player, day: int | None = None,
         week: int | None = None) -> list[dict]:
    """The three errands for `day` (default today). Pure: same inputs, same
    errands. Returned items are the stored shape (no progress, not collected).

    Each day avoids the kinds dealt the day before, so the chain is walked
    from day 0. That is three seeded picks per day of history: microseconds."""
    day = world.world_day if day is None else day
    week = world.current_week if week is None else week
    recent: list[set[str]] = []          # the kinds of each day dealt so far
    picks: list[ErrandDef] = []
    rng = random.Random(0)
    for d in range(max(0, day) + 1):
        picks, rng = _pick_day(world, player, d, week,
                               set().union(*recent[-NO_REPEAT_DAYS:]) if recent else set())
        recent.append({p.kind for p in picks})
    items = []
    for d in picks:
        item = {"id": f"d{day}-{d.kind}", "kind": d.kind, "slot": d.slot,
                "target": _target(d, rng, player, week),
                "renown": renown_svc.ERRAND_RENOWN[d.slot], "collected": False}
        if d.kind == "gather" and player.aptitude_good:
            item["good"] = player.aptitude_good
        items.append(item)
    return items


# -- copy (Pip's voice: warm, plain, no dashes) ---------------------------------------

def _times(n: int) -> str:
    return {1: "once", 2: "twice"}.get(n, f"{n} times")


def describe(item: dict) -> tuple[str, str]:
    """(title, detail) for a dealt errand."""
    k, n = item["kind"], item["target"]
    if k == "puzzle":
        return ("Finish today's Common Threads",
                "Win or lose, give the Tavern's puzzle a proper go.")
    if k == "check":
        return ("Answer one of Pip's questions",
                "One honest answer and I will stop hovering. Probably.")
    if k == "crier":
        return ("Read today's Crier",
                "The news moves prices. Best to know before you sell.")
    if k == "haggle":
        return ("Hear out the caravan visitor",
                "Make an offer or wave them off, but do go and see what they want.")
    if k == "fish":
        cost = T.BALANCE["fishing_effort_cost"] * n
        return (f"Cast your line {_times(n)}",
                f"The water is patient. Bring {cost} effort and a little luck.")
    if k == "meal":
        return ("Eat a proper meal",
                "A loaf or a fish. Nobody haggles well on an empty stomach.")
    if k == "sell":
        return (f"Sell {n} of anything at the Market",
                "Find a buyer and shake on it. Any goods count.")
    if k == "buy":
        return (f"Buy {n} of anything at the Market",
                "Something you need, or something you can turn into more.")
    if k == "shop":
        return (f"Put {n} goods on your shop shelves",
                "Tags on, door open. Empty shelves sell nothing overnight.")
    if k == "trade_both":
        return ("Make one purchase and one sale",
                "Buy one thing, sell another, at the Market, on Shop Row or over your own "
                "counter. That is the whole trade, really.")
    if k == "visit" and item.get("alt"):
        return ("Buy something on Shop Row or at the Market",
                "The Row is bare today, so a Market purchase counts just the same.")
    if k == "forecast" and item.get("alt"):
        return ("Make a call or answer one of Pip's questions",
                "No call on the slate today, so one honest answer will do nicely.")
    if k == "forecast":
        return ("Call it: make today's forecast",
                "Up, down or about the same? Pick a side at the Roost and say why. "
                "A wrong call costs nothing.")
    if k == "land":
        return ("Land a fish" if n == 1 else f"Land {n} fish",
                "Shallows for steady bites, deep water for the big ones. "
                "A fish makes a fine supper.")
    if k == "release":
        return ("Let one fish go",
                "Catch one, admire it, and slip it back. The harbour remembers "
                "who looks after it.")
    if k == "visit":
        return ("Buy something on Shop Row",
                "Stroll past your classmates' doors and take one thing home. "
                "It is only polite.")
    if k == "rush":
        return ("Open your shop for the rush",
                "Stock a shelf, hang a tag and serve whoever walks in "
                "until the bell.")
    if k == "rush_stars":
        return (f"Earn {n} stars in a rush",
                "Stars come from happy customers in a row. Keep the line moving.")
    if k == "gather":
        good = item.get("good")
        if good and good in T.GOODS:
            per = (T.BALANCE["gather_yield_per_effort"]
                   * T.BALANCE["aptitude_multiplier"])
            return (f"Bring in {n} {T.GOODS[good].name.lower()}",
                    f"Your specialty comes in {per} to an effort. "
                    "The Fields are waiting.")
        return (f"Gather {n} of anything",
                "Grain, wool or wood. Whatever the day calls for.")
    if k == "craft":
        return (f"Craft {n} goods by hand",
                "Turn something raw into something worth more at the Workshop.")
    if k == "effort":
        return (f"Put in a solid day: spend {n} effort",
                "Gathering, crafting and fishing all count.")
    if k == "revenue":
        return (f"Take in {n} coppers from sales",
                "Market stalls and your shop till both count.")
    return (k.replace("_", " ").capitalize(), "")


def progress_of(item: dict, led: DayLedger) -> int:
    k = item["kind"]
    if k == "puzzle":
        return led.puzzle_done
    if k == "check":
        return led.checks
    if k == "crier":
        return led.crier_reads
    if k == "haggle":
        return led.haggles
    if k == "fish":
        return led.casts
    if k == "meal":
        return led.meals
    if k == "sell":
        return led.sold_qty
    if k == "buy":
        return led.bought_qty
    if k == "shop":
        return led.shelf_total
    if k == "trade_both":
        # A sale over the shop counter is a sale, and a purchase on Shop Row a
        # purchase (playtest: seventeen counter sales did not tick "one sale").
        return ((1 if led.sold_qty or led.shop_sold else 0)
                + (1 if led.bought_qty or led.visits else 0))
    if k == "visit":
        # With `alt` (nothing for sale on the Row) a Market purchase counts too.
        return led.visits + (min(1, led.bought_qty) if item.get("alt") else 0)
    if k == "forecast":
        return led.forecasts + (led.checks if item.get("alt") else 0)
    if k == "land":
        return led.fish
    if k == "release":
        return led.released
    if k == "rush":
        return led.rushes
    if k == "rush_stars":
        return led.rush_stars
    if k == "gather":
        good = item.get("good")
        return led.gathered.get(good, 0) if good else sum(led.gathered.values())
    if k == "craft":
        return led.crafted
    if k == "effort":
        return led.effort_spent
    if k == "revenue":
        return led.sold_coins + led.shop_coins
    return 0


# -- the chest --------------------------------------------------------------------

def _label(kind: str, amount: int, good_id: str | None = None, piece: str | None = None) -> str:
    """What an OPENED crate held, amount and all."""
    if kind == "coins":
        return f"{amount} coppers"
    if kind == "effort":
        return f"+{amount} effort"
    if kind in ("stock", "fish") and good_id in T.GOODS:
        name = T.GOODS[good_id].name.lower()
        return f"One lot of {name}" if int(amount) == 1 else f"{amount} {name}"
    if kind == "kit" and piece:
        return piece
    return f"+{amount} renown"


def _chain_good(world: World, player: Player) -> str | None:
    """The good a stock crate holds for this merchant: the dearest thing their
    specialty makes that is traded this week (never a licensed good)."""
    from .caravan import CHAINS      # late: the caravan imports half the town

    week = int(world.current_week or 1)
    goods = [g for g in CHAINS.get(player.aptitude_good or "", ())
             if g in T.GOODS and T.GOODS[g].unlock_week <= week
             and (g not in T.RECIPES or T.RECIPES[g].unlock_week <= week)]
    return max(goods, key=lambda g: (T.GOODS[g].anchor, g)) if goods else None


def crates(world: World, player: Player, day: int) -> list[dict]:
    """The PLAN for today's three crates: three different kinds, one of them
    always coppers. Seeded, so it is fixed before the player chooses and the
    same on every read. `amount` is the crate's size where the seed alone
    decides it (effort, renown, fish, and the coin crate's floor); the crates
    sized to the merchant (coppers against their rush, stock at today's
    price, which kit piece) are filled in by `fill` when one is opened."""
    rng = random.Random(_seed(world, player, day, "chest"))
    lo, hi = CHEST_COINS
    base = rng.randrange(lo // 5, hi // 5 + 1) * 5
    good = _chain_good(world, player)
    pool = {k: w for k, w in CHEST_OTHER.items() if k != "stock" or good}
    kinds = ["coins"]
    while len(kinds) < CRATES:
        left = [k for k in pool if k not in kinds]
        kinds.append(rng.choices(left, weights=[pool[k] for k in left])[0])
    draws = {"coin_share": rng.uniform(*CHEST_COIN_SHARE),
             "stock_share": rng.uniform(*CHEST_STOCK_SHARE),
             "effort": rng.choice(CHEST_EFFORTS), "renown": rng.choice(CHEST_RENOWN),
             "fish": rng.randint(*CHEST_FISH)}
    out = []
    for kind in kinds:
        c: dict = {"kind": kind}
        if kind == "coins":
            c.update(amount=T.scaled(base, world.current_week), share=round(draws["coin_share"], 4))
        elif kind == "effort":
            c["amount"] = draws["effort"]
        elif kind == "renown":
            c["amount"] = draws["renown"]
        elif kind == "fish":
            c.update(amount=draws["fish"], good_id="fish")
        elif kind == "stock":
            c.update(amount=CHEST_STOCK_UNITS[0], good_id=good,
                     share=round(draws["stock_share"], 4))
        else:
            c["amount"] = 1
        out.append(c)
    rng.shuffle(out)
    return out


def offer(world: World, player: Player, day: int) -> list[dict]:
    """What the three shut crates say on their labels: the kind, never the
    amount ("A crate of bread", not "8 bread")."""
    out = []
    for i, c in enumerate(crates(world, player, day)):
        kind, good = c["kind"], c.get("good_id")
        label = (f"A crate of {T.GOODS[good].name.lower()}" if kind == "stock"
                 else CHEST_LABEL[kind])
        row = {"crate": i, "kind": kind, "label": label,
               "icon": f"goods/{good}" if kind == "stock" else CHEST_ICON[kind]}
        if good:
            row["good_id"] = good
        out.append(row)
    return out


async def fill(db: AsyncSession, world: World, player: Player, day: int) -> list[dict]:
    """The three crates with their amounts, sized to this merchant right now:
    the coin crate against their average rush, the stock crate at today's
    price, the kit crate as a piece they do not own. A pure read (the chest is
    paid by `claim`). A kit crate with nothing left to give holds coppers."""
    from . import shopkit
    from . import stats
    from .shops import going_map

    plan = crates(world, player, day)
    avg = await stats.avg_rush(db, world, player)
    board = await going_map(db, world)
    out = []
    for c in plan:
        c = dict(c)
        kind = c["kind"]
        if kind == "coins":
            sized = int(round(avg * float(c.pop("share", 0.25)) / 5.0)) * 5
            c["amount"] = max(int(c["amount"]), sized)
        elif kind == "stock":
            going = int((board.get(c["good_id"]) or {}).get("going")
                        or T.GOODS[c["good_id"]].anchor)
            value = max(3 * T.scaled(CHEST_COINS[0], world.current_week),
                        avg * float(c.pop("share", 0.2)))
            c["amount"] = max(CHEST_STOCK_UNITS[0],
                              min(CHEST_STOCK_UNITS[1], int(round(value / max(1, going)))))
            # numbers round: valued at what the Market pays, never a third price
            pays = (board.get(c["good_id"]) or {}).get("market_pays")
            c["worth"] = c["amount"] * int(pays) if pays else None
            c["worth_at"] = "market_pays"
        elif kind == "fish":
            pays = (board.get("fish") or {}).get("market_pays")
            c["worth"] = int(c["amount"]) * int(pays) if pays else None
            c["worth_at"] = "market_pays"
        elif kind == "kit":
            owned = await shopkit.owned_rows(db, player)
            pick = next((pid for pid, p in sorted(
                shopkit.PIECES.items(), key=lambda kv: (-(kv[1]["price"] or 0), kv[0]))
                if pid not in owned and not p["earned_by"] and p["price"] is not None
                and p["price"] <= CHEST_KIT_MAX_PRICE
                and shopkit._locked(player, p, False) is None), None)
            if pick is None:
                c = {"kind": "coins", "amount": T.scaled(CHEST_COINS[1], world.current_week),
                     "was": "kit"}
            else:
                c["piece"] = {"id": pick, "name": shopkit.PIECES[pick]["name"]}
                c["worth"] = int(shopkit.PIECES[pick]["price"])
        c["label"] = _label(c["kind"], c["amount"], c.get("good_id"),
                            (c.get("piece") or {}).get("name"))
        out.append(c)
    return out


# -- errands that can be out of the player's hands ----------------------------------
# Two errands lean on something the player does not control: Shop Row needs a
# classmate with stock, and Call It needs an open question. When that is
# missing the errand gains an "alt" (a second way to finish it), so the chest
# can never be blocked by an empty street. Once set, an alt stays for the day.

ALT_GO = {"visit": "market", "forecast": "roost"}


async def _row_is_bare(db: AsyncSession, world: World, player: Player) -> bool:
    """Nothing on Shop Row that this player could actually buy: no classmate
    has stock, or every stocked tag is outside the band the Guild stamps
    (services/shops.row_band)."""
    stocked = (await db.execute(
        select(ShopListing.good_id, ShopListing.price)
        .join(Player, Player.id == ShopListing.player_id)
        .where(ShopListing.world_id == world.id, ShopListing.qty > 0,
               ShopListing.player_id != player.id,
               Player.is_npc.is_(False), Player.is_visitor.is_(False)))).all()
    if not stocked:
        return True
    from .shops import going_map, row_band   # late: shops -> market -> this module's users

    goings = await going_map(db, world)
    for good_id, price in stocked:
        info = goings.get(good_id)
        lo, hi = row_band(int(info["going"]) if info else T.GOODS[good_id].anchor)
        if lo <= price <= hi:
            return False
    return True


async def _no_call_today(db: AsyncSession, world: World) -> bool:
    row = await db.scalar(select(Forecast).where(
        Forecast.world_id == world.id, Forecast.world_day == world.world_day))
    if row is not None:
        return row.state != "open"
    from . import forecast as forecast_svc   # late: forecast imports the tutor stack
    try:
        return await forecast_svc.choose_spec(db, world) is None
    except Exception:  # noqa: BLE001 - a broken question is the same as none
        return True


# -- errands that can no longer be finished today -------------------------------------
# An errand must stay completable for the rest of the day. When something the
# player cannot undo has put one out of reach (the day's rushes are used up and
# the "earn N stars" errand is short; the effort is spent; the fishery has
# closed), it is SWAPPED for an equivalent: same slot, same renown, a different
# kind that can still be done. Like an alt it is decided from public state, is
# the same on every read and is frozen when a POST stores it.

async def _rushes_used_up(db: AsyncSession, world: World, player: Player) -> bool:
    from .rush import rush_limit   # late: rush -> shopkit -> renown

    rows = (await db.execute(
        select(RushSession.status).where(
            RushSession.world_id == world.id, RushSession.player_id == player.id,
            RushSession.world_day == world.world_day))).all()
    return len(rows) >= rush_limit(player) and not any(r[0] == "open" for r in rows)


def _effort_left_for(item: dict, led: DayLedger, player: Player) -> bool:
    """Whether the player still has the effort the errand's remainder needs."""
    left = max(0, int(item["target"]) - progress_of(item, led))
    have = int(player.effort or 0)
    k = item["kind"]
    if k == "effort":
        return have >= left
    if k == "gather":
        return have * _gather_mult(player) >= left
    if k in ("fish", "land"):
        cost = int(T.BALANCE["fishing_effort_cost"])
        return have >= cost * (left if k == "fish" else 1)
    if k == "craft":
        return have >= min(r.effort for r in T.RECIPES.values())
    return True


async def _stuck(db: AsyncSession, world: World, player: Player, item: dict,
                 led: DayLedger) -> bool:
    """True when `item` (unfinished) cannot be finished before the close."""
    k = item["kind"]
    if k in ("rush", "rush_stars"):
        return await _rushes_used_up(db, world, player)
    if k in ("fish", "land", "release"):
        d = _DEF[k]
        if not _eligible(d, world, world.current_week) or int(world.fish_stock or 0) <= 0:
            return True
    return not _effort_left_for(item, led, player)


async def _swap_for(db: AsyncSession, world: World, player: Player, item: dict,
                    items: list[dict], led: DayLedger) -> dict | None:
    """The equivalent errand for a stuck `item`, or None when nothing fits."""
    day, week = world.world_day, world.current_week
    taken = {i["kind"] for i in items}
    rng = random.Random(_seed(world, player, day, f"swap:{item['kind']}"))
    options = sorted((d for d in POOL if d.slot == item.get("slot", _DEF[item["kind"]].slot)
                      and d.kind not in taken and _eligible(d, world, week)),
                     key=lambda d: d.kind)
    rng.shuffle(options)
    fallback = None
    for d in options:
        cand = {"id": f"d{day}-{d.kind}", "kind": d.kind, "slot": d.slot,
                "target": _target(d, rng, player, week), "renown": item.get("renown",
                renown_svc.ERRAND_RENOWN[d.slot]), "collected": False, "swapped": item["kind"]}
        if d.kind == "gather" and player.aptitude_good:
            cand["good"] = player.aptitude_good
        if await _stuck(db, world, player, cand, led) or (
                d.kind in ALT_GO and await _alt_blocked(db, world, player, d.kind)):
            continue
        if progress_of(cand, led) < max(1, int(cand["target"])):
            return cand           # a swap is never a gift: it still has to be done
        fallback = fallback or cand
    return fallback


async def _alt_blocked(db: AsyncSession, world: World, player: Player, kind: str) -> bool:
    return (await _row_is_bare(db, world, player) if kind == "visit"
            else await _no_call_today(db, world))


async def with_alts(db: AsyncSession, world: World, player: Player,
                    items: list[dict], led: DayLedger, day: int) -> list[dict]:
    """`items` with an "alt" marked on any unfinished errand that cannot be
    done right now, and any unfinished errand that can no longer be done today
    swapped for an equivalent one. Read-only; POST paths store the result."""
    if day != world.world_day:
        return items
    out = []
    for item in items:
        k = item["kind"]
        unfinished = progress_of(item, led) < max(1, int(item["target"]))
        if k in ALT_GO and not item.get("alt") and unfinished:
            if await _alt_blocked(db, world, player, k):
                item = {**item, "alt": True}
        elif unfinished and not item.get("swapped") and await _stuck(db, world, player, item, led):
            swap = await _swap_for(db, world, player, item, items, led)
            if swap is not None:
                item = swap
        out.append(item)
    return out


async def _freeze_alts(db: AsyncSession, world: World, player: Player,
                       row: DailyErrand, led: DayLedger) -> None:
    items = await with_alts(db, world, player, [dict(i) for i in row.items], led,
                            row.world_day)
    if items != list(row.items):
        row.items = items


# -- rows and views ---------------------------------------------------------------

async def _row(db: AsyncSession, world: World, player: Player,
               day: int) -> DailyErrand | None:
    return await db.scalar(
        select(DailyErrand).where(DailyErrand.world_id == world.id,
                                  DailyErrand.player_id == player.id,
                                  DailyErrand.world_day == day)
    )


async def ensure_row(db: AsyncSession, world: World, player: Player) -> DailyErrand:
    """Freeze today's errands. Only ever called from a POST (the acting player
    row is locked there, so two tabs cannot both insert)."""
    row = await _row(db, world, player, world.world_day)
    if row is None:
        row = DailyErrand(world_id=world.id, player_id=player.id,
                          world_day=world.world_day, items=deal(world, player),
                          chest_claimed=False)
        db.add(row)
        await db.flush()
    return row


def _item_view(item: dict, led: DayLedger) -> dict:
    title, detail = describe(item)
    target = max(1, int(item["target"]))
    progress = min(target, max(0, progress_of(item, led)))
    d = _DEF.get(item["kind"])
    out = {
        "id": item["id"], "kind": item["kind"], "slot": item.get("slot"),
        "title": title, "detail": detail,
        "target": target, "progress": progress, "done": progress >= target,
        "go": (ALT_GO[item["kind"]] if item.get("alt") and item["kind"] in ALT_GO
               else d.go if d else "market"),
        "renown": int(item.get("renown", 0)),
        "collected": bool(item.get("collected")),
    }
    if item.get("swapped"):
        out["swapped_from"] = item["swapped"]      # only a swapped errand carries it
    return out


async def view(db: AsyncSession, world: World, player: Player,
               row: DailyErrand | None = None) -> dict:
    """GET /errands. Read-only: with no row yet the errands are dealt on the
    fly (identical to what a later POST will freeze)."""
    day = world.world_day
    if row is None:
        row = await _row(db, world, player, day)
    stored = list(row.items) if row is not None else deal(world, player)
    led = await day_ledger(db, world, player, day)
    stored = await with_alts(db, world, player, stored, led, day)
    items = [_item_view(i, led) for i in stored]
    all_done = bool(items) and all(i["done"] for i in items)
    claimed = bool(row and row.chest_claimed)
    stored = dict(row.chest_reward or {}) if claimed else {}
    # After the pick: the three crates as they were filled when it was opened
    # (kept on the row; a row from before stage 5 is filled again on the read).
    dealt = stored.get("crates") or (await fill(db, world, player, day) if claimed else [])
    return {
        "day": day,
        "items": items,
        "done": sum(1 for i in items if i["done"]),
        "of": len(items),
        "all_done": all_done,
        "collectable": sum(1 for i in items if i["done"] and not i["collected"]),
        "renown_available": sum(i["renown"] for i in items) + FULL_SET_RENOWN,
        "chest": {
            "claimable": all_done and not claimed,
            "claimed": claimed,
            "crates": CRATES,
            "bonus_renown": FULL_SET_RENOWN,
            "picked": row.chest_crate if claimed else None,
            "reward": ({k: v for k, v in stored.items() if k != "crates"} if claimed else None),
            # The other crates stay shut until one is opened.
            "reveal": ([{**c, "picked": i == row.chest_crate}
                        for i, c in enumerate(dealt)] if claimed else None),
            # Stage 5: what the three shut crates say on their labels (three
            # different kinds, no amounts). None once one has been opened.
            "offer": None if claimed else offer(world, player, day),
        },
    }


async def summary(db: AsyncSession, world: World, player: Player) -> dict:
    """The compact block /state carries for the hub badge."""
    full = await view(db, world, player)
    return {"done": full["done"], "of": full["of"],
            "claimable": full["chest"]["claimable"],
            "claimed": full["chest"]["claimed"],
            "collectable": full["collectable"]}


async def _collect(db: AsyncSession, world: World, player: Player,
                   row: DailyErrand) -> tuple[list[dict], dict | None]:
    """Pay renown for every finished, uncollected errand in `row`. Returns the
    collected items and the last rank-up (if any)."""
    led = await day_ledger(db, world, player, row.world_day)
    await _freeze_alts(db, world, player, row, led)
    stored = [dict(i) for i in row.items]
    collected: list[dict] = []
    rank_up = None
    for item in stored:
        v = _item_view(item, led)
        if not v["done"] or item.get("collected"):
            continue
        item["collected"] = True
        grant = await renown_svc.award(db, world, player, v["renown"],
                                       f"errand:{item['kind']}")
        rank_up = grant["rank_up"] or rank_up
        await emit(db, world, "errand_done",
                   {"id": item["id"], "kind": item["kind"], "renown": v["renown"]},
                   actor=player.id)
        collected.append({"id": item["id"], "kind": item["kind"],
                          "title": v["title"], "renown": v["renown"]})
    if collected:
        row.items = stored  # reassigned: JSON columns do not track mutation
    return collected, rank_up


async def collect(db: AsyncSession, world: World, player: Player) -> dict:
    """POST /errands/collect: tick off whatever is finished. Idempotent: a
    second call collects nothing."""
    row = await ensure_row(db, world, player)
    before = int(player.renown or 0)
    collected, rank_up = await _collect(db, world, player, row)
    if collected:
        player.last_active_day = world.world_day
    return {
        "collected": collected,
        "renown_gained": int(player.renown or 0) - before,
        "renown": int(player.renown or 0),
        "rank": renown_svc.rank_view(player.renown or 0),
        "rank_up": rank_up,
        "errands": await view(db, world, player, row=row),
    }


async def claim(db: AsyncSession, world: World, player: Player, crate: int) -> dict:
    """POST /errands/claim: open one of the three crates. Exactly once a day,
    and only when all three errands are done."""
    if crate not in range(CRATES):
        raise GameError("pick crate 0, 1 or 2")
    row = await ensure_row(db, world, player)
    if row.chest_claimed:
        raise GameError("you have already opened today's crate. "
                        "Three more errands tomorrow")
    led = await day_ledger(db, world, player, row.world_day)
    await _freeze_alts(db, world, player, row, led)
    if not all(_item_view(i, led)["done"] for i in row.items):
        raise GameError("finish all three errands first, then the chest is yours")

    before = int(player.renown or 0)
    collected, rank_up = await _collect(db, world, player, row)
    bonus = await renown_svc.award(db, world, player, FULL_SET_RENOWN, "errand_chest")
    rank_up = bonus["rank_up"] or rank_up

    dealt = await fill(db, world, player, row.world_day)
    reward = dict(dealt[crate])
    if reward["kind"] == "coins":
        adjust_coins(player, reward["amount"])
        reward["gained"] = reward["amount"]
    elif reward["kind"] == "effort":
        cap = T.BALANCE["effort_cap"]
        gained = max(0, min(reward["amount"], cap - player.effort))
        player.effort += gained
        reward["gained"] = gained
    elif reward["kind"] in ("stock", "fish"):
        # Goods from the Guild's own stores (never from the harbour's stock):
        # they land in the pack through the ledger helper, with the event below.
        await adjust_goods(db, world.id, player, reward["good_id"], int(reward["amount"]))
        reward["gained"] = int(reward["amount"])
    elif reward["kind"] == "kit":
        from . import shopkit

        got = await shopkit.award_piece(db, world, player, reward["piece"]["id"], 0, "chest")
        reward["gained"] = 1
        reward["piece"] = {**reward["piece"], "equipped": bool(got.get("equipped"))}
    else:
        grant = await renown_svc.award(db, world, player, reward["amount"],
                                       "errand_crate")
        rank_up = grant["rank_up"] or rank_up
        reward["gained"] = grant["amount"]

    row.chest_claimed = True
    row.chest_crate = crate
    row.chest_reward = {**reward, "crates": dealt}
    player.last_active_day = world.world_day
    await emit(db, world, "errand_chest",
               {"day": row.world_day, "crate": crate, "kind": reward["kind"],
                "amount": reward["amount"], "gained": reward["gained"],
                "good": reward.get("good_id"), "piece": (reward.get("piece") or {}).get("id")},
               actor=player.id)
    return {
        "crate": crate,
        "reward": reward,
        "crates": [{**c, "picked": i == crate} for i, c in enumerate(dealt)],
        "bonus_renown": FULL_SET_RENOWN,
        "collected": collected,
        "renown_gained": int(player.renown or 0) - before,
        "renown": int(player.renown or 0),
        "rank": renown_svc.rank_view(player.renown or 0),
        "rank_up": rank_up,
        "coins": player.coins,
        "effort": player.effort,
        "errands": await view(db, world, player, row=row),
    }


async def collect_for_close(db: AsyncSession, world: World) -> int:
    """The close, while the Market Wars run: every finished errand nobody
    walked to the Guild Hall to collect is collected for its merchant, so a
    finished errand always scores for the house on the day it was done
    (numbers round; findings-guild #16). Runs under the close's locks.
    Returns how many were collected."""
    if world.state != "tournament":
        return 0
    rows = (await db.scalars(select(DailyErrand).where(
        DailyErrand.world_id == world.id, DailyErrand.world_day == world.world_day))).all()
    n = 0
    for row in rows:
        player = await db.get(Player, row.player_id)
        if player is None or player.is_npc:
            continue
        got, _rank_up = await _collect(db, world, player, row)
        n += len(got)
    return n
