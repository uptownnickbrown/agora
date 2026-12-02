"""The Auction Ring: carts (stage 4).

A cart is a real-time caravan order walking through the real lane.

  BUY CART   ("Old Tam's grain cart: the price drops until somebody grabs")
             A caravan has N units. Its asking price opens well above the
             going price and falls a step at a time. At every step the cart
             sells to any resting buyer (a classmate's wanted sign or a
             townsfolk bid) at or above the price; the student who rang the
             bell can GRAB at the price on the clock at any moment.
  SELL CALL  ("Mirela wants 4 loaves: her offer climbs until a baker says
             yes") The mirror image: a visitor's offer climbs, resting stalls
             at or below it sell to her, and the ringer can sell at the offer
             on the clock at any moment.

Honest by construction:
  * The cart trades as the town's own agent (The Caravans when it sells, The
    Townsfolk when it buys), through `market.Book`: the same matching,
    escrow, settlement, trades table and named `order_filled` events as any
    other fill. A step is an immediate-or-cancel sweep; nothing of the cart
    ever rests in the lane.
  * The clock is the server's (`now_ms`). Steps are posted lazily: whoever
    next POSTs to the Ring (the ringer's `tick` or `grab`, any classmate's
    bell) posts every step that has come due, in order, each at its own
    price; the daily close settles whatever is left. So a cart whose ringer
    wanders off still finishes, and a client that polls late sees exactly
    the fills each step made, in order.
  * GETs never write. `view` and `ring_view` are pure reads.
  * Every POST here runs under the world's EXCLUSIVE gate
    (deps.EXCLUSIVE_ROUTES): a sweep pays classmates.
  * The ringer's own resting orders are never seated in the cart's book: no
    dealing with yourself, and no planting your own "next rival".
  * Prices come from the going price held inside the town's ladder band
    (shops.going_map), and are bounded again by the band and by any price
    control. The host's limit and every rival's price are hidden until they
    fill or the cart is over. A student may not work both directions of one
    good in a day (buy it off a cart, sell it to a caller).
  * Everything is dealt from sha256(world secret, player, day, bell number).

Stars are for a deal that BEAT THE MARKET with nerve: how close to the next
rival's price (or the host's limit) the ringer dealt, and only when the same
units would have cost more (or fetched less) in the lane that instant. A grab
at or over the Market's own price earns no stars and no renown, and the reveal
says so. They pay a little renown. Units a cart and bells a day are capped, so carts
are spice, not the town's supply.
"""
from __future__ import annotations

import hashlib
import logging
import math
import random
import time
import uuid
from datetime import datetime, timezone

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from .. import template as T
from ..models import (
    DbOrder,
    Inventory,
    LicenseBid,
    Player,
    RingCart,
    RingPrize,
    ScheduledEvent,
    World,
)
from . import locking
from . import renown as renown_svc
from .common import GameError, adjust_coins, adjust_goods, emit
from .faces import counterparty, portrait_of
from .market import FOREVER_DAYS, Book, lock_owners_then_rows, rules_for
from .worlds import good_unlocked, seed_root

log = logging.getLogger("agora.ring")

LIVE_STATES = ("onboarding", "active", "tournament")

# -- balance ------------------------------------------------------------------------

BELLS_BASE = 3                       # carts a student may ring in a day
BELL_RANKS = ("trader", "magnate")   # one more bell from each of these ranks
UNITS = {"buy": (2, 5), "sell": (2, 4)}   # a dear good (going price 60 and up)
UNITS_MID = (4, 8)                        # 20 to 59 coppers
UNITS_CHEAP = (6, 12)                     # a sack of grain: under 20 coppers
MAX_UNITS = 60                       # stage 5: a cart is sized to its ringer (was 12)
DIAL_STEPS = 30                      # steps across the whole dial (open to end)
DIAL_MS = 15_000                     # the whole dial at full length (stage 4's clock)
# Stage 5: testers found a cart was over in about seven seconds. The walk from
# the opening price to the host's hidden limit now takes WALK_MS, whatever the
# good costs, so there is time to read a tell and decide.
WALK_MS = (17_000, 23_000)
WALK_MS_MIN, WALK_MS_MAX = 15_000, 25_000
STEP_MS_MIN, STEP_MS_MAX = 300, 5000  # a cheap good's dial is a few slow steps
LAST_CALL_MS = 2000                  # the cart waits this long at the host's limit
# What a cart is worth (stage 5): 20 to 35% of the ringer's average rush over
# the last three days, never under a floor by rank, so the Ring is not pocket
# change to a merchant whose rush takes thousands.
STAKE_SHARE = (0.20, 0.35)
# The floors sit a little over a third of what an ENGAGED student's rush takes
# at each rank (sim/income.py), so they lift a newcomer's cart without making
# it more than about half a rush; a skilled player's own share is far above them.
STAKE_FLOOR = (100, 150, 200, 300, 450, 700)      # by rank index, in coppers
STAKE_DAYS = 3
# Rare-goods carts: from Merchant up, a bell may bring one of these.
RARE_GOODS = ("medicine", "tapestries", "tools", "glowdye")
RARE_RANK = "merchant"
# Every cart has rivals. When the lane has nobody in reach these townsfolk
# stand in, each with a hidden trigger price somewhere past the going price
# and, between them, appetite for the whole cart: waiting can lose all of it.
TOWN_RIVALS = (2, 3)
# Final fix round: a rival's price used to come up from 5% of the way to the
# limit, so the first one fired at the going price and the best grab saved a
# copper or four a unit. From a quarter of the way, waiting is a real bet: the
# first townsperson now jumps about 5% under the going price on a buy cart
# (it was about 3%), and a deep limit with patient rivals is up to 18% under.
RIVAL_ZONE = (0.25, 0.90)            # share of the way from the going price to the limit
RIVAL_FIRST_MS = 6000                # nobody jumps before the ringer has had a look
# Where the dial sits around the going price G (fractions of G, with a floor
# in coppers so a cheap good still has a dial to walk):
# The lane's touch sits a few percent either side of G, so that is where a
# cart is worth watching; the dial is kept tight around it so most of the
# clock is spent where the decision is.
OPEN_AWAY = (0.10, 0.16)             # the opening price is this far on the dear side
OPEN_AWAY_MIN = 4
# Waiting has to be a real gamble: the host's hidden limit sits 6% to 18% past
# G (it was under 1% to 9%, so a perfectly timed grab saved about a twentieth
# and the lane's own touch often beat the cart). Rivals in the lane still jump
# first when their price comes up, so a deep limit is a prize, not a promise.
DIAL_PAST = 0.20                     # the dial runs this far past G on the other side
DIAL_PAST_MIN = 4
LIMIT_SHARE = (0.30, 0.90)           # the hidden limit: this share of the way past G
# A cart is dealt around the retail reference (shops.going_map), which follows
# a falling board at once. Held to this share under the last settled day so a
# merchant cannot dump a few units to talk a cart down and buy them back.
REF_FLOOR_SHARE = 0.90
RIVALS_SHOWN = 4
RECENT_MINE = 6
RECENT_TOWN = 6
# Stars for nerve: how far the ringer's last price was from where the next
# rival stood (or from the host's limit when no rival was in reach), as a share
# of the going price, never tighter than the clock's own step.
STAR_TIGHT, STAR_FAIR = 0.03, 0.08
RENOWN_FOR_STARS = {1: 2, 2: 4, 3: 7}

CARAVANNERS = ("caravan:tam", "caravan:mirela", "caravan:sable", "caravan:alms",
               "caravan:vex")
FOOD = ("bread", "fish")

# What a rival mutters as the price nears theirs. Seeded per rival, so the
# same face says the same thing on every poll. Never a number.
SAY_EYE = ("tempting...", "hmm...", "not yet...", "getting there...")
SAY_HOT = ("almost...", "nearly...", "any second now...", "oh, go on...")


def now_ms() -> int:
    """The Ring's clock: server epoch milliseconds. Tests replace this."""
    return int(time.time() * 1000)


# -- seeds and the schedule ---------------------------------------------------------

def cart_seed(world: World, player: Player, ordinal: int) -> str:
    """The seed one cart is dealt from: world secret + player + day + bell
    number. A digest, because it is stored on the row; the secret never is."""
    raw = f"ring:{seed_root(world)}:{player.id}:{world.world_day}:{ordinal}"
    return "ring:" + hashlib.sha256(raw.encode("utf-8")).hexdigest()[:40]


def _dir(cart: RingCart) -> int:
    return -1 if cart.kind == "buy" else 1


def price_at(cart: RingCart, k: int) -> int:
    """The price on the clock at step k (0 = the opening price). It never
    passes the host's limit."""
    k = max(0, min(int(k), cart.n_steps))
    p = cart.open_price + _dir(cart) * cart.step * k
    return max(p, cart.limit_price) if cart.kind == "buy" else min(p, cart.limit_price)


def step_at(cart: RingCart, now: int) -> int:
    if now <= cart.started_ms:
        return 0
    return min(cart.n_steps, (now - cart.started_ms) // max(1, cart.step_ms))


def ends_ms(cart: RingCart) -> int:
    return cart.started_ms + cart.n_steps * cart.step_ms + cart.last_call_ms


def units_for(rng: random.Random, kind: str, going: int) -> int:
    lo, hi = UNITS_CHEAP if going < 20 else UNITS_MID if going < 60 else UNITS[kind]
    return rng.randint(lo, hi)


def stars_for(margin: int, going: int, step: int) -> int:
    """3: a whisker from the next rival. 2: nicely judged. 1: jumped early."""
    tight = max(step, round(going * STAR_TIGHT))
    fair = max(2 * step, round(going * STAR_FAIR))
    return 3 if margin <= tight else 2 if margin <= fair else 1


def _legal(world: World, good_id: str, price: int) -> bool:
    """May a town agent post at this price today? (A decree binds a cart like
    anyone else; what is already resting was swept legal when it landed.)"""
    rules = rules_for(world, good_id)
    if rules["ceiling"] is not None and price > rules["ceiling"]:
        return False
    if rules["floor"] is not None and price < rules["floor"]:
        return False
    return True


def deal_schedule(rng: random.Random, kind: str, going: int, band: tuple[int, int],
                  rules: dict) -> dict | None:
    """The price walk for one cart around `going`: {"open","limit","end",
    "step","step_ms","n_steps"}, or None when a decree leaves it no room.
    Integers throughout; every price inside the ladder band and the law."""
    g = max(1, int(going))
    lo, hi = int(band[0]), int(band[1])
    if rules.get("floor") is not None:
        lo = max(lo, int(rules["floor"]))
    if rules.get("ceiling") is not None:
        hi = min(hi, int(rules["ceiling"]))
    away = max(OPEN_AWAY_MIN, round(g * rng.uniform(*OPEN_AWAY)))
    past = max(DIAL_PAST_MIN, round(g * DIAL_PAST))
    share = max(1, round(past * rng.uniform(*LIMIT_SHARE)))   # never G itself
    if kind == "buy":
        open_, limit, end = g + away, g - share, g - past
    else:
        open_, limit, end = g - away, g + share, g + past
    open_, limit, end = (max(lo, min(hi, p)) for p in (open_, limit, end))
    span = abs(open_ - end)
    if span < 2 or abs(open_ - limit) < 1 or (limit - open_) * (end - open_) < 0:
        return None
    step = max(1, round(span / DIAL_STEPS))
    n_steps = math.ceil(abs(open_ - limit) / step)
    # The walk to the limit takes 15 to 25 seconds however long the dial is.
    walk = rng.uniform(*WALK_MS)
    step_ms = round(walk / n_steps)
    step_ms = max(math.ceil(WALK_MS_MIN / n_steps), min(WALK_MS_MAX // n_steps, step_ms))
    step_ms = max(STEP_MS_MIN, min(STEP_MS_MAX, step_ms))
    return {"open": open_, "limit": limit, "end": end, "step": step,
            "step_ms": step_ms, "n_steps": n_steps}


def stake_for(rng: random.Random, avg_rush: int, rank_index: int, going: int) -> dict | None:
    """What this cart should be worth to this ringer, and the units that makes:
    {"value", "avg_rush", "share_pct", "floor", "units"}."""
    share = rng.uniform(*STAKE_SHARE)
    floor = STAKE_FLOOR[max(0, min(len(STAKE_FLOOR) - 1, int(rank_index)))]
    value = max(floor, round(max(0, int(avg_rush)) * share))
    units = max(1, min(MAX_UNITS, round(value / max(1, int(going)))))
    return {"value": int(units * going), "avg_rush": int(avg_rush),
            "share_pct": int(round(share * 100)), "floor": floor, "units": units}


def deal_rivals(rng: random.Random, kind: str, good_id: str, units: int, going: int,
                spec: dict, host: str) -> list[dict]:
    """The townsfolk who are after this cart too: [{"persona", "k", "price",
    "qty"}], in the order they jump. `k` is the step at which each one's price
    comes up (hidden); together they want every unit."""
    n_steps = int(spec["n_steps"])
    if n_steps < 2 or units < 1:
        return []
    sign = -1 if kind == "buy" else 1

    def price_of(k: int) -> int:
        p = spec["open"] + sign * spec["step"] * k
        return max(p, spec["limit"]) if kind == "buy" else min(p, spec["limit"])

    # the first step at or past the going price, and never before a good look
    k_going = next((k for k in range(n_steps + 1)
                    if (price_of(k) <= going if kind == "buy" else price_of(k) >= going)),
                   n_steps)
    k_first = max(k_going, math.ceil(RIVAL_FIRST_MS / max(1, int(spec["step_ms"]))))
    k_first = min(k_first, n_steps)
    span = max(0, n_steps - k_first)
    n = max(1, min(rng.randint(*TOWN_RIVALS), units))
    # Faces that do NOT stand in this good's lane (those are the lane's own
    # bidders, and may be on the cart's list already): first the townsfolk who
    # buy the good at shop counters, then anybody else in town.
    from .rushfolk import NEW_FOLK_BUYS      # late: a leaf module

    lane = set(T.GOOD_BUYERS.get(good_id, ())) | {T.PEDLAR, host}
    faces = [p for p, goods in NEW_FOLK_BUYS.items() if good_id in goods and p not in lane]
    others = [p for p in T.FOLK if T.FOLK[p].kind == "townsfolk" and p not in lane
              and p not in faces]
    rng.shuffle(faces)
    rng.shuffle(others)
    chosen = (faces + others)[:n]
    ks = sorted(k_first + round(span * rng.uniform(*RIVAL_ZONE)) for _ in range(n))
    # appetite: the cart split between them, the first taking the most
    cuts = sorted((rng.random() for _ in range(n - 1)), reverse=True)
    shares = [a - b for a, b in zip([1.0] + cuts, cuts + [0.0])]
    shares.sort(reverse=True)
    qtys = [max(1, round(units * sh)) for sh in shares]
    qtys[-1] = max(1, units - sum(qtys[:-1]))
    return [{"persona": pid, "k": int(k), "price": int(price_of(k)), "qty": int(q)}
            for pid, k, q in zip(chosen, ks, qtys)]


# -- bells --------------------------------------------------------------------------

def bells_per_day(player: Player) -> int:
    """Three bells a day; one more from Trader and one more from Magnate."""
    ids = [r.id for r in renown_svc.RANKS]
    idx = renown_svc.rank_view(int(player.renown or 0))["index"]
    return BELLS_BASE + sum(1 for rid in BELL_RANKS if rid in ids and idx >= ids.index(rid))


def _next_bell(player: Player) -> dict | None:
    ids = [r.id for r in renown_svc.RANKS]
    idx = renown_svc.rank_view(int(player.renown or 0))["index"]
    for rid in BELL_RANKS:
        if rid in ids and idx < ids.index(rid):
            rank = renown_svc.RANKS[ids.index(rid)]
            return {"rank": rank.name, "at_renown": rank.floor,
                    "bells": bells_per_day(player) + 1}
    return None


async def _carts_today(db: AsyncSession, world: World, player: Player) -> list[RingCart]:
    return list((await db.scalars(
        select(RingCart).where(
            RingCart.world_id == world.id, RingCart.player_id == player.id,
            RingCart.world_day == world.world_day)
        .order_by(RingCart.ordinal))).all())


async def badge(db: AsyncSession, world: World, player: Player) -> dict:
    """For /state: {"ring": bells left today, "ring_cart_open": bool}. A pure
    read (two small counts)."""
    if world.state not in LIVE_STATES:
        return {"ring": 0, "ring_cart_open": False}
    rows = (await db.execute(
        select(RingCart.status, func.count()).where(
            RingCart.world_id == world.id, RingCart.player_id == player.id,
            RingCart.world_day == world.world_day).group_by(RingCart.status))).all()
    used = sum(n for _status, n in rows)
    return {"ring": max(0, bells_per_day(player) - used),
            "ring_cart_open": any(status == "open" for status, _n in rows)}


# -- who and what -------------------------------------------------------------------

def _host_face(cart_or_host) -> dict:
    host = cart_or_host if isinstance(cart_or_host, str) else cart_or_host.host
    p = T.FOLK[host]
    return {"id": p.id, "name": p.name, "kind": p.kind, "portrait": p.portrait}


_TITLES = {"sir", "lady", "master", "mother", "brother", "sister", "grandmother", "auntie",
           "old", "big", "little", "dusty", "captain", "madame", "father", "uncle"}


def short_name(name: str) -> str:
    """A townsperson's name for a tight label: never the title alone ("Sir
    Percival Fopp" is "Sir Percival", "Old Tam" stays "Old Tam", "Mirela
    Voss" is "Mirela")."""
    words = str(name).split()
    if len(words) >= 2 and words[0].lower() in _TITLES:
        return " ".join(words[:2])
    return words[0] if words else str(name)


def _rival_face(persona_id: str) -> dict:
    p = T.FOLK[persona_id]
    return {"name": p.name, "short": short_name(p.name), "kind": p.kind,
            "portrait": p.portrait}


def _trade_face(host: str) -> dict:
    """The face the cart wears in fills and in the events they write."""
    p = T.FOLK[host]
    return {"name": p.name, "kind": p.kind, "portrait": p.portrait, "via": "ring"}


def _me_face(player: Player) -> dict:
    return {"name": player.merchant_name, "kind": "player", "portrait": portrait_of(player)}


async def _holdings(db: AsyncSession, world: World, player: Player) -> dict[str, int]:
    rows = (await db.execute(
        select(Inventory.good_id, Inventory.qty).where(
            Inventory.world_id == world.id, Inventory.player_id == player.id))).all()
    return {g: int(q) for g, q in rows if q}


async def _licensed(db: AsyncSession, world: World, player: Player, good_id: str) -> bool:
    if not T.GOODS[good_id].license_required:
        return True
    from .licenses import player_has_license

    return await player_has_license(db, world, player.id, good_id)


def _rank_index(player: Player) -> int:
    return int(renown_svc.rank_view(int(player.renown or 0))["index"])


def sees_rare(player: Player) -> bool:
    ids = [r.id for r in renown_svc.RANKS]
    return RARE_RANK in ids and _rank_index(player) >= ids.index(RARE_RANK)


async def avg_rush(db: AsyncSession, world: World, player: Player) -> int:
    """The ringer's average rush takings over the last three days (0 with no
    rush yet). Late import: stats is a leaf the Caravan and the chest share."""
    from . import stats

    return await stats.avg_rush(db, world, player, STAKE_DAYS)


def _barred(today: list[RingCart], kind: str) -> set[str]:
    """Goods this student already worked from the other side today."""
    other = "sell" if kind == "buy" else "buy"
    return {c.good_id for c in today if c.kind == other}


async def offers(db: AsyncSession, world: World, player: Player, kind: str,
                 going: dict[str, dict], held: dict[str, int],
                 today: list[RingCart]) -> list[dict]:
    """What a bell of this kind could bring for this student, best fit first:
    [{"good_id","name","going","held","why","weight"}]. `why` is "need" (an
    input you are short of), "food", "pack" (you hold it) or "any"."""
    barred = _barred(today, kind)
    out: list[dict] = []
    rare_ok = sees_rare(player)
    if kind == "buy":
        need: dict[str, int] = {}
        for r in T.RECIPES.values():
            if r.unlock_week > world.current_week or not good_unlocked(world, r.output):
                continue
            for g, n in r.inputs.items():
                need[g] = max(need.get(g, 0), 3 if held.get(g, 0) < 2 * n else 1)
        for g in T.GOODS:
            if g in barred or g not in going or not good_unlocked(world, g):
                continue
            w, why = need.get(g, 0), "need"
            if g in FOOD:
                w, why = (w + 2, why if w else "food")
            if not w:
                w, why = 0, "any"
            out.append({"good_id": g, "name": T.GOODS[g].name, "going": going[g]["going"],
                        "held": held.get(g, 0), "why": why, "weight": w,
                        "affordable": player.coins >= going[g]["going"]})
        wanted = any(o["weight"] > 0 and o["affordable"] for o in out)
        for o in out:
            if not o["affordable"]:
                o["weight"] = 0
            elif not wanted:      # nothing needed is in reach: anything in reach will do
                o["weight"] = 1
            # a cart of something dear is the better show: it comes up more often
            o["weight"] *= 1 if o["going"] < 20 else 2 if o["going"] < 60 else 3
            # Merchants and Magnates see rare-goods carts: for them these come
            # up whether or not the pack needs them.
            if rare_ok and o["good_id"] in RARE_GOODS and o["affordable"]:
                o["weight"] = max(o["weight"], 9)
                o["rare"] = True
    else:
        for g, qty in held.items():
            if (qty <= 0 or g in barred or g not in going or g not in T.GOODS
                    or not good_unlocked(world, g)):
                continue
            if not await _licensed(db, world, player, g):
                continue
            price = going[g]["going"]
            out.append({"good_id": g, "name": T.GOODS[g].name, "going": price,
                        "held": qty, "why": "pack", "affordable": True,
                        "weight": min(qty, 10) * (1 if price < 20 else 2 if price < 60 else 3)})
    out.sort(key=lambda o: (-o["weight"], o["good_id"]))
    return out


# -- the bell -----------------------------------------------------------------------

async def ring_bell(db: AsyncSession, world: World, player: Player, kind: str,
                    good_id: str | None = None) -> dict:
    """Ring for a cart. Costs one of today's bells. Returns the cart's view."""
    from . import shops

    if kind not in ("buy", "sell"):
        raise GameError("ring for a cart to buy from, or a caller to sell to")
    if world.state not in LIVE_STATES:
        raise GameError("The Ring is quiet: this world is not trading.")
    now = now_ms()
    ctx: dict = {}
    await settle_due(db, world, player, now=now, ctx=ctx)
    today = await _carts_today(db, world, player)
    if any(c.status == "open" for c in today):
        raise GameError("Your last cart is still on the clock. See it out first.")
    per_day = bells_per_day(player)
    if len(today) >= per_day:
        raise GameError(f"You have rung your {per_day} bells for today. "
                        "The rope comes back out at dawn.")
    ordinal = max((c.ordinal for c in today), default=0) + 1
    seed = cart_seed(world, player, ordinal)
    rng = random.Random(f"{seed}:{kind}")

    going = await shops.going_map(db, world)
    held = await _holdings(db, world, player)
    choices = await offers(db, world, player, kind, going, held, today)
    name = lambda g: T.GOODS[g].name.lower()   # noqa: E731
    if good_id is not None:
        if good_id not in T.GOODS or not good_unlocked(world, good_id) or good_id not in going:
            raise GameError(f"{good_id} is not yet traded in this world")
        if good_id in _barred(today, kind):
            raise GameError(
                f"You already {'sold' if kind == 'buy' else 'bought'} {name(good_id)} at "
                "the Ring today. One direction a good, each day.")
        if kind == "sell":
            if held.get(good_id, 0) <= 0:
                raise GameError(f"You have no {name(good_id)} to sell. Callers buy "
                                "what is in your pack.")
            if not await _licensed(db, world, player, good_id):
                raise GameError(f"selling {good_id} requires a Crown license")
    else:
        pool = [o for o in choices if o["weight"] > 0]
        if not pool:
            raise GameError(
                "Your purse is too light for any cart today. Sell something first."
                if kind == "buy" else
                "You have nothing in your pack to sell. Callers buy what you carry.")
        good_id = rng.choices([o["good_id"] for o in pool],
                              weights=[o["weight"] for o in pool])[0]

    info = dict(going[good_id])
    if info.get("settle"):
        info["going"] = max(int(info["going"]),
                            min(int(info["band"][1]), round(info["settle"] * REF_FLOOR_SHARE)))
    spec = deal_schedule(rng, kind, info["going"], tuple(info["band"]),
                         rules_for(world, good_id))
    if spec is None:
        raise GameError(f"The Crown's price on {name(good_id)} leaves a cart no room "
                        "today. Ring for something else.")
    if kind == "buy" and player.coins < spec["end"]:
        raise GameError(f"A {name(good_id)} cart is out of your purse's reach today.")
    units = units_for(rng, kind, int(info["going"]))
    host = rng.choice(T.GOOD_SELLERS.get(good_id) or CARAVANNERS) if kind == "buy" \
        else rng.choice(CARAVANNERS)
    # Stage 5: the cart is sized to its ringer, and it never comes alone. Both
    # are dealt from their own streams of the same seed.
    stake = stake_for(random.Random(f"{seed}:stake"), await avg_rush(db, world, player),
                      _rank_index(player), int(info["going"]))
    if stake:
        units = max(units, stake["units"])
        stake = {**stake, "value": int(units * int(info["going"]))}
        if kind == "sell":
            # a caller never asks for more than the pack holds
            units = max(1, min(units, held.get(good_id, 0)))
            stake["value"] = int(units * int(info["going"]))
    rivals = deal_rivals(random.Random(f"{seed}:rivals"), kind, good_id, units,
                         int(info["going"]), spec, host)
    rare = bool(kind == "buy" and good_id in RARE_GOODS and sees_rare(player))
    cart = RingCart(
        world_id=world.id, player_id=player.id, world_day=world.world_day,
        ordinal=ordinal, kind=kind, good_id=good_id, host=host, status="open",
        seed=seed, units=units, left=units, going=int(info["going"]),
        open_price=spec["open"], limit_price=spec["limit"], end_price=spec["end"],
        step=spec["step"], step_ms=spec["step_ms"], n_steps=spec["n_steps"],
        last_call_ms=LAST_CALL_MS, started_ms=now, step_done=-1, takers=[],
        mine_qty=0, mine_coins=0, stars=0, renown=0,
        extra={"stake": stake, "rare": rare, "rivals": rivals})
    db.add(cart)
    await db.flush()
    player.last_active_day = world.world_day
    await emit(db, world, "ring_bell",
               {"cart": str(cart.id), "kind": kind, "good": good_id, "units": units,
                "host": T.FOLK[host].name, "bell": ordinal}, actor=player.id)
    await _advance(db, world, cart, player, now, ctx)     # the opening price speaks
    return await view(db, world, player, cart, now=now)


# -- the clock: posting due steps through the lane ----------------------------------

async def _town(db: AsyncSession, world: World, ctx: dict):
    """(curves by good, The Townsfolk, The Caravans), once per request."""
    if "town" not in ctx:
        from . import townsfolk

        ctx["town"] = await townsfolk.ensure_curves(db, world)
    return ctx["town"]


async def _sweep_book(db: AsyncSession, world: World, cart: RingCart, npc: Player) -> Book:
    """The side of the lane this cart can deal with, WITHOUT the ringer's own
    orders. Owners first, then the rows, locked and fresh, as a tick does."""
    contra = "buy" if cart.kind == "buy" else "sell"
    rows, owners = await lock_owners_then_rows(
        db, DbOrder.world_id == world.id, DbOrder.good_id == cart.good_id,
        DbOrder.status == "open", DbOrder.side == contra,
        DbOrder.player_id != cart.player_id, DbOrder.player_id != npc.id)
    seq = [(await db.scalar(select(func.max(DbOrder.seq)).where(
        DbOrder.world_id == world.id)) or 0) + 1]
    book = Book(db, world, cart.good_id, rows, seq, {**owners, npc.id: npc})
    book.faces[npc.id] = _trade_face(cart.host)
    return book


def _add_taker(takers: list[dict], row: dict) -> None:
    last = takers[-1] if takers else None
    if (last and last["step"] == row["step"] and last["price"] == row["price"]
            and last["who"] == row["who"] and last["mine"] == row["mine"]):
        last["qty"] += row["qty"]
    else:
        takers.append(row)


async def _advance(db: AsyncSession, world: World, cart: RingCart, ringer: Player,
                   now: int, ctx: dict, *, final: bool = False) -> None:
    """Post every step that has come due, in order, each at its own price;
    then, if the clock has run out, close the cart. Idempotent."""
    if cart.status != "open":
        return
    stale = cart.world_day != world.world_day or world.state not in LIVE_STATES
    k_now = step_at(cart, now)
    over = now >= ends_ms(cart)
    if k_now > cart.step_done and not stale:
        by_good, town, caravans = await _town(db, world, ctx)
        npc = caravans if cart.kind == "buy" else town
        side = "sell" if cart.kind == "buy" else "buy"
        contra = "buy" if side == "sell" else "sell"
        book = await _sweep_book(db, world, cart, npc)
        takers = [dict(t) for t in (cart.takers or [])]
        town_deals: list[tuple[int, int]] = []
        forever = world.world_day + FOREVER_DAYS
        left = cart.left
        extra = dict(cart.extra or {})
        town_rivals = [dict(r) for r in (extra.get("rivals") or [])]
        for k in range(cart.step_done + 1, k_now + 1):
            if left <= 0:
                break
            price = price_at(cart, k)
            if not _legal(world, cart.good_id, price):
                continue
            reach = sum(r.remaining for r in book.open_rows(side=contra)
                        if (r.price >= price if side == "sell" else r.price <= price))
            qty = min(left, reach)
            if qty > 0:
                fills, rest, filled = await book.submit(npc, side, qty, price, forever)
                if rest is not None:           # a cart never rests in the lane
                    await book.withdraw(rest)
                grab_seq = extra.get("grab_seq")
                for f in fills:
                    row = {
                        "step": k, "t_ms": k * cart.step_ms, "price": f.price, "qty": f.qty,
                        "who": {k2: f.with_[k2] for k2 in ("name", "kind", "portrait")},
                        "mine": False}
                    # An order placed in the lane AFTER the ringer dealt is not
                    # a rival the ringer beat (a second account could plant one
                    # a copper under the grab): it still fills, it never scores.
                    if (grab_seq is not None and not f.town
                            and int(f.resting.seq or 0) > int(grab_seq)):
                        row["late"] = True
                    _add_taker(takers, row)
                    if f.town:
                        town_deals.append((f.price, f.qty))
                left -= filled
            # The townsfolk rivals whose price has come up take their share.
            # Town agent to townsperson: goods and coppers stay inside the
            # town, so nothing moves on any merchant's ledger and nothing is
            # printed on the board.
            for r in town_rivals:
                if left <= 0:
                    break
                if r.get("done") or int(r["k"]) > k:
                    continue
                take = min(left, int(r["qty"]))
                r["done"] = True
                r["took"] = take
                left -= take
                _add_taker(takers, {"step": k, "t_ms": k * cart.step_ms, "price": price,
                                    "qty": take, "who": _rival_face(r["persona"]),
                                    "mine": False, "rival": True})
        if town_rivals:
            cart.extra = {**extra, "rivals": town_rivals}
        if town_deals:
            from . import townsfolk

            townsfolk.print_town_deals(by_good.get(cart.good_id, {}), town_deals, now / 1000)
        cart.takers = takers
        cart.left = left
        cart.step_done = k_now
    if cart.left <= 0:
        await _finish(db, world, cart, ringer, "sold_out")
    elif stale or final:
        await _finish(db, world, cart, ringer, "closed")
    elif over:
        await _finish(db, world, cart, ringer, "left")


async def settle_due(db: AsyncSession, world: World, player: Player | None = None, *,
                     now: int | None = None, final: bool = False,
                     ctx: dict | None = None) -> int:
    """Bring every open cart in the world up to the server's clock (and with
    `final`, close them all: the day is turning). Call under the exclusive
    gate. `player` is the acting player, if any, so their row is not re-read
    out from under the request. Returns how many carts finished."""
    now = now_ms() if now is None else now
    ctx = {} if ctx is None else ctx
    carts = list((await db.scalars(
        select(RingCart).where(RingCart.world_id == world.id, RingCart.status == "open")
        .order_by(RingCart.started_ms, RingCart.id).with_for_update())).all())
    done = 0
    for cart in carts:
        if not final and now < ends_ms(cart) and step_at(cart, now) <= cart.step_done \
                and cart.world_day == world.world_day and world.state in LIVE_STATES:
            continue
        if player is not None and cart.player_id == player.id:
            ringer = player
        else:
            ringer = await locking.lock_player(db, cart.player_id)
        await _advance(db, world, cart, ringer, now, ctx, final=final)
        done += cart.status == "done"
    return done


async def settle_for_close(db: AsyncSession, world: World) -> int:
    """The daily close's hook: carts still on the clock finish before the
    day's orders expire. In its own savepoint, so the Ring can never stop a
    close."""
    try:
        async with db.begin_nested():
            return await settle_due(db, world, final=True)
    except Exception:  # noqa: BLE001 - the close must go on
        log.exception("ring: settling carts at the close failed for world %s", world.id)
        return 0


# -- the ringer's move --------------------------------------------------------------

async def _mine(db: AsyncSession, world: World, player: Player, cart_id: str,
                *, lock: bool) -> RingCart:
    try:
        cid = uuid.UUID(str(cart_id))
    except ValueError:
        raise GameError("cart not found") from None
    q = select(RingCart).where(RingCart.id == cid, RingCart.world_id == world.id,
                               RingCart.player_id == player.id)
    if lock:
        q = q.with_for_update()
    cart = await db.scalar(q)
    if cart is None:
        raise GameError("cart not found")
    return cart


async def tick(db: AsyncSession, world: World, player: Player, cart_id: str) -> dict:
    """Advance to the server's now and return the cart. The poll."""
    now = now_ms()
    await settle_due(db, world, player, now=now)
    cart = await _mine(db, world, player, cart_id, lock=False)
    return await view(db, world, player, cart, now=now)


async def act(db: AsyncSession, world: World, player: Player, cart_id: str,
              kind: str, qty: int, price: int) -> dict:
    """GRAB from a buy cart (kind "buy") or SELL to a call (kind "sell") at
    the price on the server's clock. `price` is the price on the player's
    screen: the deal goes through at the server's price when that is the same
    or better for the player, and is refused, with the current price, when it
    is worse (a stale screen)."""
    now = now_ms()
    ctx: dict = {}
    await settle_due(db, world, player, now=now, ctx=ctx)
    cart = await _mine(db, world, player, cart_id, lock=True)
    if cart.kind != kind:
        raise GameError("That is a cart to buy from: grab from it." if cart.kind == "buy"
                        else "That is a caller buying: sell to her.")
    if qty < 1:
        raise GameError("quantity out of range")
    if cart.status != "open":
        return {"ok": False, "reason": "gone" if cart.reason == "sold_out" else "over",
                "price": None, "cart": await view(db, world, player, cart, now=now)}
    current = price_at(cart, step_at(cart, now))
    worse = current > price if kind == "buy" else current < price
    if worse:
        return {"ok": False, "reason": "stale_price", "price": current,
                "cart": await view(db, world, player, cart, now=now)}
    good = T.GOODS[cart.good_id]
    if not _legal(world, cart.good_id, current):
        rules = rules_for(world, cart.good_id)
        raise GameError(
            f"The Crown's price on {good.name.lower()} forbids a deal at {current} "
            f"(ceiling {rules['ceiling']}, floor {rules['floor']}).")
    qty = min(int(qty), cart.left)
    if kind == "sell" and not await _licensed(db, world, player, cart.good_id):
        raise GameError(f"selling {cart.good_id} requires a Crown license")
    if kind == "buy" and player.coins < current * qty:
        raise GameError(f"not enough coins (have {player.coins}, need {current * qty})")

    _by_good, town, caravans = await _town(db, world, ctx)
    npc = caravans if kind == "buy" else town
    coins_before = player.coins
    quote = await lane_quote(db, world, cart, qty)      # the Market, this instant
    # The cart's units, alone in a book of their own: the ringer deals with
    # the cart and nobody else, through the ordinary settlement.
    seq = [(await db.scalar(select(func.max(DbOrder.seq)).where(
        DbOrder.world_id == world.id)) or 0) + 1]
    lane_seq = seq[0] - 1          # the newest order in the world before this deal
    book = Book(db, world, cart.good_id, [], seq, {npc.id: npc, player.id: player})
    book.faces[npc.id] = _trade_face(cart.host)
    if kind == "buy":
        adjust_coins(player, -current * qty)                  # escrow, as place_order
    else:
        await adjust_goods(db, world.id, player, cart.good_id, -qty)
    _f, lot, _n = await book.submit(npc, "sell" if kind == "buy" else "buy", qty, current,
                                    world.world_day + FOREVER_DAYS)
    fills, rest, filled = await book.submit(player, kind, qty, current, world.world_day)
    if filled != qty or rest is not None or lot is None or lot.status != "filled":
        raise GameError("the cart slipped: nothing changed hands, try again")
    await db.flush()
    delta = player.coins - coins_before
    k = step_at(cart, now)
    takers = [dict(t) for t in (cart.takers or [])]
    # Against the Market for the same units (None when it could not have
    # supplied them all): what the ringer saved buying, or gained selling.
    saved = None
    if quote["units"] >= qty:
        saved = (quote["total"] - current * qty if kind == "buy"
                 else current * qty - quote["total"])
    if (cart.extra or {}).get("grab_seq") is None:
        # The lane as it stood when the ringer first dealt: only orders already
        # resting then can count as the rival that deal beat.
        cart.extra = {**(cart.extra or {}), "grab_seq": lane_seq}
    takers.append({"step": k, "t_ms": max(0, now - cart.started_ms), "price": current,
                   "qty": qty, "who": _me_face(player), "mine": True,
                   "market": quote["total"] if quote["units"] >= qty else None,
                   "saved": saved})
    cart.takers = takers
    cart.left -= qty
    cart.mine_qty += qty
    cart.mine_coins += abs(delta)
    player.last_active_day = world.world_day
    await emit(db, world, "ring_deal",
               {"cart": str(cart.id), "kind": kind, "good": cart.good_id, "qty": qty,
                "price": current, "coins": delta, "host": T.FOLK[cart.host].name},
               actor=player.id)
    if cart.left <= 0:
        await _finish(db, world, cart, player, "sold_out")
    return {"ok": True, "reason": None, "price": current, "asked": price, "qty": qty,
            "coins_delta": delta, "saved": saved, "cart": await view(db, world, player, cart, now=now)}


# -- the reveal ---------------------------------------------------------------------

async def _next_rival(db: AsyncSession, world: World, cart: RingCart) -> dict | None:
    """Whoever in the lane would have dealt next before the host's limit, and
    at what price. Only ever shown once the cart is over."""
    contra = "buy" if cart.kind == "buy" else "sell"
    q = (select(DbOrder, Player).join(Player, Player.id == DbOrder.player_id)
         .where(DbOrder.world_id == world.id, DbOrder.good_id == cart.good_id,
                DbOrder.status == "open", DbOrder.side == contra, DbOrder.remaining > 0,
                DbOrder.player_id != cart.player_id))
    grab_seq = (cart.extra or {}).get("grab_seq")
    if grab_seq is not None:
        q = q.where(DbOrder.seq <= int(grab_seq))     # resting before the ringer dealt
    if contra == "buy":
        q = q.where(DbOrder.price >= cart.limit_price).order_by(DbOrder.price.desc(), DbOrder.seq)
    else:
        q = q.where(DbOrder.price <= cart.limit_price).order_by(DbOrder.price.asc(), DbOrder.seq)
    row = (await db.execute(q.limit(1))).first()
    found = None
    if row is not None:
        order, owner = row
        found = {"who": counterparty(owner, cart.good_id, contra, order.price),
                 "price": int(order.price)}
    # ... or the townsperson whose price would have come up first
    pending = [r for r in ((cart.extra or {}).get("rivals") or []) if not r.get("done")]
    if pending:
        r = min(pending, key=lambda r: int(r["k"]))
        town = {"who": _rival_face(r["persona"]), "price": int(r["price"])}
        if found is None or ((town["price"] > found["price"]) if contra == "buy"
                             else (town["price"] < found["price"])):
            found = town
    return found


async def _finish(db: AsyncSession, world: World, cart: RingCart, ringer: Player,
                  reason: str) -> None:
    """Close the cart (once): the reveal, stars for nerve, renown, the event."""
    if cart.status == "done":
        return
    await db.flush()
    buy = cart.kind == "buy"
    takers = list(cart.takers or [])
    nxt = None
    if world.state in LIVE_STATES and cart.world_day == world.world_day:
        nxt = await _next_rival(db, world, cart)
    host = _host_face(cart)
    stars, ref, last_price, margin, could = 0, None, None, None, None
    mine_at = max((i for i, t in enumerate(takers) if t["mine"]), default=None)
    if mine_at is not None:
        last_price = takers[mine_at]["price"]
        later = [t for t in takers[mine_at + 1:] if not t["mine"] and not t.get("late")]
        if later:
            ref = {"kind": "rival", "price": later[0]["price"], "who": later[0]["who"]}
        elif nxt is not None:
            ref = {"kind": "rival", "price": nxt["price"], "who": nxt["who"]}
        else:
            ref = {"kind": "limit", "price": cart.limit_price,
                   "who": {k: host[k] for k in ("name", "kind", "portrait")}}
        margin = max(0, last_price - ref["price"] if buy else ref["price"] - last_price)
        stars = stars_for(margin, cart.going, cart.step)
        verdict = {3: "steel", 2: "judged", 1: "early"}[stars]
        edge = (1 if buy else -1) if ref["kind"] == "rival" else 0
        could = ref["price"] + edge
        if (could > last_price) if buy else (could < last_price):
            could = last_price
    elif reason == "sold_out" and takers:
        verdict = "snatched"
        could = takers[-1]["price"] + (1 if buy else -1)
    elif takers:
        # Somebody dealt, the ringer did not, and units were left: not "nobody".
        verdict = "rival"
        could = takers[-1]["price"] + (1 if buy else -1)
    else:
        verdict = "nobody"
    # Against the Market, this instant, for the same units: the only measure
    # that makes a cart a bargain. Nerve without a saving is not praised.
    known = [t["saved"] for t in takers if t["mine"] and t.get("saved") is not None]
    saved = sum(known) if known else None
    nerve = stars
    verdict_line = None
    goods = T.GOODS[cart.good_id].name.lower()
    if mine_at is not None and saved is not None and saved <= 0:
        stars = 0
        if saved < 0:
            verdict = "over_market" if buy else "under_market"
            verdict_line = (
                f"The Market would have sold you the same {goods} for {-saved} less. "
                "A cart is only a bargain under the Market's price."
                if buy else
                f"The Market would have paid you {-saved} more for the same {goods}. "
                "A caller is only worth it over the Market's price.")
        else:
            verdict = "at_market"
            verdict_line = (
                f"You paid just what the Market was asking for {goods}. No saving, no stars."
                if buy else
                f"You took just what the Market was paying for {goods}. No gain, no stars.")
    rivals_dealt = sum(1 for t in takers if not t["mine"])
    # Stage 5: stars only for beating a rival to it or beating the Market. A
    # deal measured against nothing but the host's own limit earns none.
    beat_rival = bool(mine_at is not None and ref and ref["kind"] == "rival")
    beat_market = bool(saved is not None and saved > 0)
    if mine_at is not None and stars and not (beat_rival or beat_market):
        stars = 0
        verdict_line = verdict_line or (
            "Nobody else was after this one and the Market had no price to beat, "
            "so there are no stars in it.")
    grant = await renown_svc.award(db, world, ringer, RENOWN_FOR_STARS.get(stars, 0), "ring")
    cart.stars = stars
    cart.renown = grant["amount"]
    cart.status = "done"
    cart.reason = reason
    cart.finished_at = datetime.now(timezone.utc)
    cart.reveal = {
        "reason": reason, "verdict": verdict, "limit": cart.limit_price,
        "stars": stars, "renown": grant["amount"], "rank_up": grant["rank_up"],
        "last_price": last_price, "ref": ref, "margin": margin, "could_have": could,
        "next_rival": nxt, "unsold": cart.left,
        # how far the host would have gone, now the cart is over
        "host_limit": int(cart.limit_price),
        "saved": saved,
        # `nerve` is what the timing alone would have earned (1 to 3); `stars`
        # is what the deal earned once the Market is counted. `rivals` says
        # whether anybody else was bidding ("no rival bidders" when 0 and
        # next_rival is null).
        "nerve": nerve, "verdict_line": verdict_line,
        "rivals": rivals_dealt + (1 if nxt is not None else 0),
        "beat_rival": beat_rival, "beat_market": beat_market,
        # the townsfolk rivals' prices, now the cart is over
        "town_rivals": [{"who": _rival_face(r["persona"]), "price": int(r["price"]),
                         "wanted": int(r["qty"]), "took": int(r.get("took") or 0)}
                        for r in ((cart.extra or {}).get("rivals") or [])],
    }
    await emit(db, world, "ring_done",
               {"cart": str(cart.id), "kind": cart.kind, "good": cart.good_id,
                "host": host["name"], "units": cart.units, "unsold": cart.left,
                "reason": reason, "verdict": verdict, "stars": stars,
                "renown": grant["amount"], "mine_qty": cart.mine_qty,
                "mine_coins": cart.mine_coins, "limit": cart.limit_price,
                "takers": [{"name": t["who"]["name"], "kind": t["who"]["kind"],
                            "price": t["price"], "qty": t["qty"], "mine": t["mine"]}
                           for t in takers]},
               actor=ringer.id)


# -- reads --------------------------------------------------------------------------

def _tell(cart: RingCart, order_id, line: int, price_now: int) -> tuple[int, str | None]:
    """How close a rival looks to jumping: 0 idle, 1 eyeing it, 2 about to.
    The thresholds are seeded per rival and hidden, so a tell says "soon",
    never a price."""
    r = random.Random(f"{cart.seed}:tell:{order_id}")
    hot = r.randint(1, 2)
    eye = hot + r.randint(2, 4)
    say_eye, say_hot = r.choice(SAY_EYE), r.choice(SAY_HOT)
    gap = (price_now - line) if cart.kind == "buy" else (line - price_now)
    steps = math.ceil(gap / max(1, cart.step)) if gap > 0 else 0
    if steps <= hot:
        return 2, say_hot
    if steps <= eye:
        return 1, say_eye
    return 0, None


async def lane_quote(db: AsyncSession, world: World, cart: RingCart, qty: int) -> dict:
    """What the Market itself would do for the ringer right now, for `qty`
    units: {"best", "units", "total"}. For a buy cart, the cheapest stalls
    (what buying there would cost); for a sell call, the keenest buyers (what
    selling there would bring). The ringer's own orders do not count. This is
    the side of the lane the ringer could deal with themselves, the same
    numbers the lane screen shows; it says nothing about the rivals, who
    stand on the other side."""
    side = "sell" if cart.kind == "buy" else "buy"
    q = select(DbOrder.price, func.sum(DbOrder.remaining)).where(
        DbOrder.world_id == world.id, DbOrder.good_id == cart.good_id,
        DbOrder.status == "open", DbOrder.side == side, DbOrder.remaining > 0,
        DbOrder.player_id != cart.player_id).group_by(DbOrder.price)
    q = q.order_by(DbOrder.price.asc() if side == "sell" else DbOrder.price.desc())
    best, got, total = None, 0, 0
    for price, depth in (await db.execute(q.limit(MAX_UNITS + 2))).all():
        if best is None:
            best = int(price)
        take = min(int(depth), qty - got)
        got += take
        total += take * int(price)
        if got >= qty:
            break
    return {"best": best, "units": got, "total": total}


async def _rivals(db: AsyncSession, world: World, cart: RingCart, price_now: int) -> list[dict]:
    """Who else in the lane is after this cart (or selling to this caller):
    the nearest standing prices on the dial, as faces and tells. No price, no
    order id, nothing a price could be worked out from exactly."""
    contra = "buy" if cart.kind == "buy" else "sell"
    q = (select(DbOrder, Player).join(Player, Player.id == DbOrder.player_id)
         .where(DbOrder.world_id == world.id, DbOrder.good_id == cart.good_id,
                DbOrder.status == "open", DbOrder.side == contra, DbOrder.remaining > 0,
                DbOrder.player_id != cart.player_id))
    if contra == "buy":
        q = q.where(DbOrder.price >= cart.end_price).order_by(DbOrder.price.desc(), DbOrder.seq)
    else:
        q = q.where(DbOrder.price <= cart.end_price).order_by(DbOrder.price.asc(), DbOrder.seq)
    rows = []
    for order, owner in (await db.execute(q.limit(RIVALS_SHOWN))).all():
        tell, say = _tell(cart, order.id, int(order.price), price_now)
        key = hashlib.sha256(f"{cart.seed}:{order.id}".encode()).hexdigest()[:10]
        rows.append((int(order.price), {
            "key": key, "who": counterparty(owner, cart.good_id, contra, order.price),
            "wants": min(int(order.remaining), cart.units), "tell": tell, "say": say}))
    # The townsfolk rivals still waiting (the same shape; their price stays hidden).
    for r in ((cart.extra or {}).get("rivals") or []):
        if r.get("done"):
            continue
        tell, say = _tell(cart, f"town:{r['persona']}", int(r["price"]), price_now)
        key = hashlib.sha256(f"{cart.seed}:town:{r['persona']}".encode()).hexdigest()[:10]
        rows.append((int(r["price"]), {
            "key": key, "who": _rival_face(r["persona"]),
            "wants": min(int(r["qty"]), cart.left), "tell": tell, "say": say}))
    # nearest to jumping first; the list is capped, the townsfolk never crowded out
    rows.sort(key=lambda pr: -pr[0] if contra == "buy" else pr[0])
    return [row for _price, row in rows[:RIVALS_SHOWN]]


async def view(db: AsyncSession, world: World, player: Player, cart: RingCart, *,
               now: int | None = None, rivals: bool = True) -> dict:
    """The cart as its ringer may see it at the server's `now`. A pure read.
    While the cart is open this carries no hidden number: not the host's
    limit, not the number of steps to it, not a rival's price."""
    now = now_ms() if now is None else now
    done = cart.status == "done"
    buy = cart.kind == "buy"
    k = step_at(cart, now)
    price = price_at(cart, k)
    end = ends_ms(cart)
    if done:
        phase = "done"
    elif now >= end or cart.world_day != world.world_day:
        phase = "settling"          # the clock has run out; the next POST settles it
    elif k >= cart.n_steps:
        phase = "last"
    else:
        phase = "run"
    good = T.GOODS[cart.good_id]
    out: dict = {
        "id": str(cart.id), "kind": cart.kind, "day": cart.world_day, "bell": cart.ordinal,
        "good_id": cart.good_id, "good_name": good.name, "host": _host_face(cart),
        "status": cart.status, "phase": phase,
        "units": cart.units, "left": cart.left, "going": cart.going,
        "price": None if done else price,
        "clock": {
            "now_ms": now, "started_ms": cart.started_ms, "elapsed_ms": max(0, now - cart.started_ms),
            "dir": _dir(cart), "open": cart.open_price, "end": cart.end_price,
            "step": cart.step, "step_ms": cart.step_ms,
            "dial_steps": math.ceil(abs(cart.open_price - cart.end_price) / max(1, cart.step)),
            "k": None if done else k,
            "next_step_in_ms": (cart.step_ms - (max(0, now - cart.started_ms) % cart.step_ms)
                                if phase == "run" else None),
            "last_call_ms": cart.last_call_ms,
            "last_call_left_ms": max(0, end - now) if phase == "last" else None,
            "behind": 0 if done else max(0, k - cart.step_done),
        },
        "takers": [dict(t) for t in (cart.takers or [])],
        "mine": {"qty": cart.mine_qty, "coins": cart.mine_coins},
        "rivals": [], "host_tell": None, "can": None, "market": None, "reveal": None,
        # Stage 5: what the cart is worth to this ringer, whether it is a
        # rare-goods cart, and how many rivals are after it (never their prices).
        "stake": _stake_view(cart), "rare": bool((cart.extra or {}).get("rare")),
        "rivals_total": 0,
    }
    # how long the walk from the opening price takes at most (the host's limit
    # is somewhere before the end of the dial; this says nothing about where)
    out["clock"]["total_ms"] = out["clock"]["dial_steps"] * cart.step_ms
    # Numbers round, directive 3: the one Market number this cart is measured
    # against, from the one quotes helper and on the right side (what you buy
    # is costed at what stalls sell at, what you sell valued at what the
    # Market pays). `going` is the dial's own centre: never print it as a price.
    from . import shops

    side = "market_asks" if cart.kind == "buy" else "market_pays"
    live = (await shops.going_map(db, world)).get(cart.good_id) or {}
    out["market_side"] = side
    out["market_ref"] = int(live[side]) if live.get(side) else None
    if out["stake"] is not None and out["market_ref"]:
        value = int(cart.units) * out["market_ref"]
        avg = int(out["stake"]["avg_rush"] or 0)
        out["stake"] = {**out["stake"], "value": value, "priced_at": side,
                        "share_pct": max(1, round(value * 100 / avg)) if avg > 0 else None,
                        "line": _stake_line(value, avg)}
    if done:
        out["reveal"] = dict(cart.reveal or {})
        return out
    if phase in ("run", "last"):
        if rivals:
            out["rivals"] = await _rivals(db, world, cart, price)
            out["rivals_total"] = len(out["rivals"])
        r = random.Random(f"{cart.seed}:host")
        if phase == "last":
            out["host_tell"] = "last_call"
        elif cart.n_steps - k <= r.randint(2, 4):
            out["host_tell"] = "near_limit"
        if buy:
            most = min(cart.left, int(player.coins) // max(1, price))
            why = None if most > 0 else "coins"
        else:
            held = int(await db.scalar(
                select(Inventory.qty).where(
                    Inventory.world_id == world.id, Inventory.player_id == player.id,
                    Inventory.good_id == cart.good_id)) or 0)
            most = min(cart.left, held)
            why = None if most > 0 else "stock"
        out["can"] = {"max_qty": max(0, most), "why_not": why}
        out["market"] = await lane_quote(db, world, cart, cart.left)
    return out


def _stake_line(value: int, avg: int) -> str:
    """The stake in words, from the real ratio (numbers round)."""
    if avg <= 0:
        return f"A cart worth about {value:,} coppers."
    pct = max(1, round(value * 100 / avg))
    if pct > 120:
        size = f"more than a whole rush of yours ({pct}%)"
    elif pct >= 85:
        size = f"about one of your rushes ({pct}%)"
    else:
        size = f"{pct}% of what one of your rushes takes"
    return f"A cart worth about {value:,} coppers: {size}."


def _stake_view(cart: RingCart) -> dict | None:
    stake = (cart.extra or {}).get("stake")
    if not stake:
        return None
    value = int(cart.units) * int(cart.going)
    avg = int(stake.get("avg_rush") or 0)
    line = _stake_line(value, avg)
    # `share_pct` is what the cart IS against the ringer's average rush (the
    # rank floor can lift it past the 20 to 35% it was dealt at); null with no rush yet.
    return {"value": value, "avg_rush": avg,
            "share_pct": max(1, round(value * 100 / avg)) if avg > 0 else None,
            "dealt_pct": int(stake.get("share_pct") or 0),
            "floor": int(stake.get("floor") or 0), "line": line}


async def cart_view(db: AsyncSession, world: World, player: Player, cart_id: str) -> dict:
    cart = await _mine(db, world, player, cart_id, lock=False)
    return await view(db, world, player, cart)


async def _licence_auctions(db: AsyncSession, world: World, player: Player) -> list[dict]:
    events = (await db.scalars(
        select(ScheduledEvent).where(
            ScheduledEvent.world_id == world.id,
            ScheduledEvent.kind == "license_auction_close",
            ~ScheduledEvent.executed))).all()
    out = []
    for e in events:
        params = e.params or {}
        my_bid = await db.scalar(
            select(LicenseBid.amount).where(
                LicenseBid.world_id == world.id,
                LicenseBid.auction_id == params.get("auction_id", ""),
                LicenseBid.player_id == player.id))
        out.append({"auction_id": params.get("auction_id"), "good": params.get("good"),
                    "licenses": params.get("licenses"), "closes_day": e.world_day,
                    "my_bid": my_bid})
    return out


async def ring_view(db: AsyncSession, world: World, player: Player) -> dict:
    """The Ring's front page: bells left, the cart on the clock (if any), the
    player's recent carts with their reveals, what the class has been up to,
    what a bell could bring, and any open Crown licence auction. Pure read."""
    from . import shops

    now = now_ms()
    live = world.state in LIVE_STATES
    today = await _carts_today(db, world, player)
    per_day = bells_per_day(player)
    used = len(today)
    recent = list((await db.scalars(
        select(RingCart).where(
            RingCart.world_id == world.id, RingCart.player_id == player.id,
            RingCart.world_day >= world.world_day - 1)
        .order_by(RingCart.world_day.desc(), RingCart.ordinal.desc())
        .limit(RECENT_MINE + 1))).all())
    open_cart = next((c for c in recent if c.status == "open"), None)
    town_rows = (await db.execute(
        select(RingCart, Player).join(Player, Player.id == RingCart.player_id)
        .where(RingCart.world_id == world.id, RingCart.status == "done",
               RingCart.player_id != player.id,
               RingCart.world_day >= world.world_day - 1)
        .order_by(RingCart.world_day.desc(), RingCart.started_ms.desc())
        .limit(RECENT_TOWN))).all()
    going = await shops.going_map(db, world) if live else {}
    held = await _holdings(db, world, player)
    offer = {}
    for kind in ("buy", "sell"):
        rows = await offers(db, world, player, kind, going, held, today) if live else []
        side = "market_asks" if kind == "buy" else "market_pays"
        offer[kind] = [{**{k: o[k] for k in ("good_id", "name", "going", "held", "why")},
                        "rare": bool(o.get("rare")),
                        # the one live Market number on the right side (numbers round)
                        "market_side": side,
                        "market_ref": (going.get(o["good_id"]) or {}).get(side)}
                       for o in rows if o["weight"] > 0][:8]
    return {
        "day": world.world_day,
        "open": live,
        "bells": {"per_day": per_day, "used": used, "left": max(0, per_day - used) if live else 0,
                  "more": _next_bell(player)},
        "limits": {"max_units": MAX_UNITS, "one_cart_at_a_time": True,
                   "one_direction_per_good": True},
        "cart": await view(db, world, player, open_cart, now=now) if open_cart else None,
        "recent": [await view(db, world, player, c, now=now)
                   for c in recent if c.status == "done"][:RECENT_MINE],
        "around": [{
            "who": _me_face(owner), "kind": c.kind, "good_id": c.good_id,
            "good_name": T.GOODS[c.good_id].name, "host": _host_face(c), "day": c.world_day,
            "units": c.units, "took": c.mine_qty,
            "price": (c.reveal or {}).get("last_price"), "stars": c.stars,
            "verdict": (c.reveal or {}).get("verdict"),
        } for c, owner in town_rows],
        "offers": offer,
        "barred": {"buy": sorted(_barred(today, "buy")), "sell": sorted(_barred(today, "sell"))},
        "licence_auctions": await _licence_auctions(db, world, player),
        # Stage 5: the week's prize cart (None in week 1 or a world not trading).
        "prize": await prize_view(db, world, player, now=now) if live else None,
        # ... and what the next cart will be worth to this ringer, for the lobby
        # (the share is drawn at the bell, so this is the range).
        "stake": await stake_preview(db, world, player) if live else None,
    }


async def stake_preview(db: AsyncSession, world: World, player: Player) -> dict:
    """{"avg_rush", "floor", "lo", "hi", "line"}: what a cart rung now would be
    worth, as a range (the exact share is dealt with the cart)."""
    avg = await avg_rush(db, world, player)
    floor = STAKE_FLOOR[max(0, min(len(STAKE_FLOOR) - 1, _rank_index(player)))]
    lo = max(floor, round(avg * STAKE_SHARE[0]))
    hi = max(floor, round(avg * STAKE_SHARE[1]))
    line = (f"Your next cart will be worth about {lo:,} to {hi:,} coppers." if hi > lo
            else f"Your next cart will be worth about {lo:,} coppers.")
    return {"avg_rush": avg, "floor": floor, "lo": lo, "hi": hi, "line": line}


# -- the weekly prize cart (stage 5) ------------------------------------------------------
# Once a week the Crier announces a prize cart: one kit piece at Fine grade,
# or (in the last week) the Ringmaster's Bell, a keepsake only the Ring sells.
# Each merchant gets ONE go at it that week. The price falls from above what
# the prize is worth toward a hidden floor; two or three well-off townsfolk
# are after it too, each with a hidden price, and the first whose price comes
# up takes it. So waiting is a real gamble with a real prize, and the tells
# are the only information.
#
# It is the merchant against the town: the cart's coppers leave the game, the
# piece comes from the registry (services/shopkit), and no classmate's row is
# touched, so the shared gate and the acting player's lock are enough. The
# clock is the server's. A GET never writes: a cart whose rival has jumped
# reads as lost from the clock alone, and the row catches up on the next POST.

PRIZE_ALTS = ("bench", "window_box", "bunting", "display_stand", "scales", "awning_gold",
              "cart", "stall_gold", "peacock")
PRIZE_TROPHY = "bell_ring"
PRIZE_TROPHY_WORTH = 6000            # ... for the richest shops: the top of the range
PRIZE_TROPHY_FLOOR = 1500            # ... and the least it is ever worth
PRIZE_TROPHY_RUSHES = 3              # between them: this many of the merchant's average rushes
PRIZE_GRADE = 1
PRIZE_OPEN_OVER = 1.20               # the price opens this far over what it is worth
PRIZE_FLOOR = (0.45, 0.62)           # the hidden floor, as a share of worth
PRIZE_STEPS = 30
PRIZE_WALK_MS = (18_000, 24_000)
PRIZE_RIVALS = (2, 3)
PRIZE_FIRST_RIVAL = (0.70, 0.95)     # the keenest rival's price, as a share of worth
PRIZE_BIDDERS = ("folk:nobleman", "folk:merchant", "folk:tourist", "folk:scholar",
                 "folk:clockmaker", "folk:dandy")
PRIZE_STAR_TIGHT, PRIZE_STAR_FAIR = 0.04, 0.10


def prize_seed(world: World, player: Player, week: int) -> str:
    raw = f"ring-prize:{seed_root(world)}:{player.id}:{week}"
    return "prize:" + hashlib.sha256(raw.encode("utf-8")).hexdigest()[:40]


async def _prize_row(db: AsyncSession, world: World, player: Player, week: int,
                     *, lock: bool = False) -> RingPrize | None:
    q = select(RingPrize).where(RingPrize.world_id == world.id,
                                RingPrize.player_id == player.id, RingPrize.week == week)
    if lock:
        q = q.with_for_update()
    return await db.scalar(q)


async def prize_of_the_week(db: AsyncSession, world: World, player: Player) -> dict | None:
    """What this week's prize cart carries FOR THIS MERCHANT: {"kind",
    "piece_id", "grade", "worth", "owned"}. The week names a piece; a merchant
    who already has it at Fine or better is offered the next one down the
    list, so the cart is never a thing they cannot use. None in week 1."""
    from . import shopkit

    week = int(world.current_week or 1)
    named = T.RING_PRIZES.get(week)
    if named is None:
        return None
    owned = await shopkit.owned_rows(db, player)
    if named == PRIZE_TROPHY and PRIZE_TROPHY not in owned:
        # The last week's keepsake is sized to the merchant, like every other
        # stake at the Ring: three of their average rushes, so the bottom of
        # the class can win the honour too and the top still pays 6,000.
        mine = await avg_rush(db, world, player)
        worth = max(PRIZE_TROPHY_FLOOR,
                    min(PRIZE_TROPHY_WORTH, int(round(PRIZE_TROPHY_RUSHES * mine / 100.0)) * 100))
        return {"kind": "trophy", "piece_id": PRIZE_TROPHY, "grade": 0,
                "worth": worth, "owned": False}
    for pid in (named, *PRIZE_ALTS):
        piece = shopkit.PIECES.get(pid)
        if piece is None or piece["earned_by"] or piece["price"] is None:
            continue
        row = owned.get(pid)
        if row is not None and int(row.grade or 0) >= PRIZE_GRADE:
            continue
        worth = shopkit.grade_price(piece, PRIZE_GRADE) + (0 if row is not None
                                                          else int(piece["price"]))
        return {"kind": "piece", "piece_id": pid, "grade": PRIZE_GRADE, "worth": int(worth),
                "owned": row is not None}
    return None


def _prize_piece(piece_id: str, grade: int) -> dict:
    from . import shopkit

    p = shopkit.PIECES[piece_id]
    return {"id": piece_id, "name": p["name"], "grade": int(grade),
            "grade_name": shopkit.GRADE_NAMES[int(grade)], "icon": p["icon"],
            "layer": p["layer"], "slot": p["slot"], "where": p["where"],
            "perk_text": shopkit.perk_text(p, int(grade)), "blurb": p["blurb"]}


def _prize_line(prize: dict) -> str:
    piece = _prize_piece(prize["piece_id"], prize["grade"])
    if prize["kind"] == "trophy":
        return (f"This week's prize cart: the {piece['name']}, a keepsake only the Ring "
                "sells. The price falls until somebody takes it.")
    if prize["owned"]:
        return (f"This week's prize cart: your {piece['name']} raised to Fine. The price "
                "falls until somebody takes it.")
    return (f"This week's prize cart: a Fine {piece['name']}. The price falls until "
            "somebody takes it.")


def deal_prize(rng: random.Random, worth: int) -> dict:
    """The price walk and the rivals for one go at a prize worth `worth`."""
    worth = max(10, int(worth))
    open_ = int(math.ceil(worth * PRIZE_OPEN_OVER / 10.0)) * 10
    floor = int(round(worth * rng.uniform(*PRIZE_FLOOR)))
    step = max(1, round((open_ - floor) / PRIZE_STEPS))
    n_steps = max(2, math.ceil((open_ - floor) / step))
    step_ms = max(STEP_MS_MIN, round(rng.uniform(*PRIZE_WALK_MS) / n_steps))
    k_min = math.ceil(RIVAL_FIRST_MS / step_ms)
    n = rng.randint(*PRIZE_RIVALS)
    faces = rng.sample(PRIZE_BIDDERS, n)
    top = worth * rng.uniform(*PRIZE_FIRST_RIVAL)
    wants = sorted([top] + [rng.uniform(floor, top) for _ in range(n - 1)], reverse=True)
    rivals = []
    for pid, want in zip(faces, wants):
        k = max(k_min, min(n_steps, math.ceil((open_ - want) / step)))
        rivals.append({"persona": pid, "k": int(k), "price": int(max(floor, open_ - step * k))})
    rivals.sort(key=lambda r: r["k"])
    return {"open": open_, "floor": floor, "step": step, "step_ms": step_ms,
            "n_steps": n_steps, "rivals": rivals}


def prize_reach(worth: int) -> int:
    """The least a purse must hold to have any chance at a prize cart: the
    lowest price the keenest rival is ever dealt (PRIZE_FIRST_RIVAL), so a
    purse under it could never finish the cart."""
    return int(math.floor(int(worth) * PRIZE_FIRST_RIVAL[0]))


def _prize_price(row: RingPrize, k: int) -> int:
    k = max(0, min(int(k), row.n_steps))
    return max(row.floor_price, row.open_price - row.step * k)


def _prize_k(row: RingPrize, now: int) -> int:
    if now <= row.started_ms:
        return 0
    return min(row.n_steps, (now - row.started_ms) // max(1, row.step_ms))


def _prize_lost_at(row: RingPrize) -> int:
    """The step at which the keenest rival takes it (the walk's last step when
    nobody would: the cart rolls on)."""
    return min((int(r["k"]) for r in (row.rivals or [])), default=row.n_steps)


def _prize_status(row: RingPrize, now: int) -> str:
    """won | lost | open, from the row and the server's clock (a pure read)."""
    if row.status in ("won", "lost"):
        return row.status
    return "lost" if _prize_k(row, now) >= _prize_lost_at(row) else "open"


def _prize_reveal(row: RingPrize, paid: int | None) -> dict:
    rivals = [{"who": _rival_face(r["persona"]), "price": int(r["price"])}
              for r in (row.rivals or [])]
    first = rivals[0] if rivals else None
    out = {"worth": int(row.worth), "floor": int(row.floor_price), "rivals": rivals,
           "taken_by": None, "saved": None, "verdict": None, "verdict_line": None}
    if paid is None:
        out["taken_by"] = first
        out["verdict"] = "rival"
        if first:
            out["verdict_line"] = (f"{first['who']['name']} took it at {first['price']:,}. "
                                   "One step sooner and it was yours.")
        return out
    out["saved"] = int(row.worth) - int(paid)
    if paid > row.worth:
        out["verdict"] = "over_worth"
        out["verdict_line"] = (f"You paid {paid - row.worth:,} over what it costs at the "
                               "Boutique. Yours all the same, but there are no stars in it.")
    elif first:
        out["verdict"] = "beat_rival"
        gap = max(0, int(paid) - int(first["price"]))
        out["verdict_line"] = (f"You took it {gap:,} coppers before {first['who']['name']} "
                               f"would have, and {row.worth - paid:,} under the Boutique.")
    else:
        out["verdict"] = "under_worth"
        out["verdict_line"] = f"You took it {row.worth - paid:,} under the Boutique."
    return out


def _prize_cart(row: RingPrize, player: Player, now: int) -> dict:
    """One go at the prize cart, as its ringer may see it. Nothing hidden
    leaves the server while it is open: not the floor, not a rival's price."""
    status = _prize_status(row, now)
    k = _prize_k(row, now)
    out = {
        "id": str(row.id), "kind": "prize", "week": row.week, "status": status,
        "piece": _prize_piece(row.piece_id, row.grade), "worth": int(row.worth),
        "open_price": int(row.open_price), "step": int(row.step), "step_ms": int(row.step_ms),
        "started_ms": int(row.started_ms), "now_ms": int(now),
        "price_now": _prize_price(row, k) if status == "open" else None,
        "next_step_in_ms": (row.step_ms - (max(0, now - row.started_ms) % row.step_ms)
                            if status == "open" else None),
        "rivals": [], "rivals_total": len(row.rivals or []),
        "can_afford": None, "coins": int(player.coins or 0),
        "paid": int(row.paid) if status == "won" else None,
        "stars": int(row.stars or 0), "renown": int(row.renown or 0), "reveal": None,
        "taken_by": None,
    }
    if status == "open":
        price = out["price_now"]
        out["can_afford"] = int(player.coins or 0) >= price
        for r in (row.rivals or []):
            rr = random.Random(f"{row.seed}:tell:{r['persona']}")
            hot = rr.randint(1, 2)
            eye = hot + rr.randint(2, 4)
            say_eye, say_hot = rr.choice(SAY_EYE), rr.choice(SAY_HOT)
            steps = int(r["k"]) - k
            tell, say = (2, say_hot) if steps <= hot else (1, say_eye) if steps <= eye else (0, None)
            key = hashlib.sha256(f"{row.seed}:{r['persona']}".encode()).hexdigest()[:10]
            out["rivals"].append({"key": key, "who": _rival_face(r["persona"]), "wants": 1,
                                  "tell": tell, "say": say})
    else:
        out["reveal"] = dict(row.reveal) if row.reveal else _prize_reveal(
            row, int(row.paid) if status == "won" else None)
        # who took it and at what price, when a rival did (also inside `reveal`)
        out["taken_by"] = out["reveal"].get("taken_by")
    return out


async def prize_view(db: AsyncSession, world: World, player: Player, *,
                     now: int | None = None) -> dict | None:
    """The `prize` block of GET /ring. A pure read."""
    if world.state not in LIVE_STATES:
        return None
    now = now_ms() if now is None else now
    week = int(world.current_week or 1)
    row = await _prize_row(db, world, player, week)
    if row is not None:
        cart = _prize_cart(row, player, now)
        status = "running" if cart["status"] == "open" else cart["status"]
        kind = "trophy" if row.piece_id == PRIZE_TROPHY else "piece"
        return {"week": week, "status": status, "kind": kind, "piece": cart["piece"],
                "worth": int(row.worth), "open_price": int(row.open_price),
                "line": _prize_line({"kind": kind, "piece_id": row.piece_id,
                                     "grade": row.grade, "owned": False}),
                "mine": cart}
    prize = await prize_of_the_week(db, world, player)
    if prize is None:
        return None
    open_ = int(math.ceil(prize["worth"] * PRIZE_OPEN_OVER / 10.0)) * 10
    need = prize_reach(prize["worth"])
    short = max(0, need - int(player.coins or 0))
    return {"week": week, "status": "open", "kind": prize["kind"],
            "piece": _prize_piece(prize["piece_id"], prize["grade"]),
            "worth": prize["worth"], "open_price": open_, "line": _prize_line(prize),
            "mine": None,
            # Trust round: a purse that could never finish the cart cannot
            # spend the week's go on it. `need` is the least any rival has
            # ever been known to stop at, a public figure, not this cart's.
            "can_call": short == 0, "need": need, "short": short,
            "save_line": (None if short == 0 else
                          f"You hold {int(player.coins or 0):,}. The town's bidders never "
                          f"let it go under about {need:,}: save {short:,} more first, "
                          "and your go waits for you.")}


async def prize_bell(db: AsyncSession, world: World, player: Player) -> dict:
    """POST /ring/prize: ring for the week's prize cart. Costs no bell; one go
    a week. Returns the cart on the clock."""
    if world.state not in LIVE_STATES:
        raise GameError("The Ring is quiet: this world is not trading.")
    now = now_ms()
    week = int(world.current_week or 1)
    row = await _prize_row(db, world, player, week, lock=True)
    if row is not None:
        if _prize_status(row, now) == "open":
            return _prize_cart(row, player, now)         # a second tap: the same cart
        raise GameError("You have had your go at this week's prize cart. "
                        "Another rolls in next week.")
    prize = await prize_of_the_week(db, world, player)
    if prize is None:
        raise GameError("There is no prize cart this week. The Crier will say when one "
                        "rolls in.")
    need = prize_reach(prize["worth"])
    if int(player.coins or 0) < need:
        raise GameError(f"The town's bidders never let this one go under about {need:,}, "
                        f"and you hold {int(player.coins or 0):,}. Save "
                        f"{need - int(player.coins or 0):,} more first: your go for the "
                        "week is still yours.")
    seed = prize_seed(world, player, week)
    spec = deal_prize(random.Random(seed), prize["worth"])
    row = RingPrize(
        world_id=world.id, player_id=player.id, week=week, world_day=world.world_day,
        piece_id=prize["piece_id"], grade=prize["grade"], status="open", seed=seed,
        worth=prize["worth"], open_price=spec["open"], floor_price=spec["floor"],
        step=spec["step"], step_ms=spec["step_ms"], n_steps=spec["n_steps"],
        started_ms=now, rivals=spec["rivals"], paid=0, stars=0, renown=0)
    db.add(row)
    await db.flush()
    player.last_active_day = world.world_day
    await emit(db, world, "ring_prize_bell",
               {"cart": str(row.id), "piece": row.piece_id, "week": week,
                "worth": int(row.worth)}, actor=player.id)
    return _prize_cart(row, player, now)


async def _prize_mine(db: AsyncSession, world: World, player: Player, cart_id: str,
                      *, lock: bool) -> RingPrize:
    try:
        cid = uuid.UUID(str(cart_id))
    except ValueError:
        raise GameError("cart not found") from None
    q = select(RingPrize).where(RingPrize.id == cid, RingPrize.world_id == world.id,
                                RingPrize.player_id == player.id)
    if lock:
        q = q.with_for_update()
    row = await db.scalar(q)
    if row is None:
        raise GameError("cart not found")
    return row


async def prize_cart_view(db: AsyncSession, world: World, player: Player,
                          cart_id: str) -> dict:
    row = await _prize_mine(db, world, player, cart_id, lock=False)
    return _prize_cart(row, player, now_ms())


async def _prize_close_lost(db: AsyncSession, world: World, player: Player,
                            row: RingPrize) -> None:
    if row.status != "open":
        return
    row.status = "lost"
    row.finished_at = datetime.now(timezone.utc)
    row.reveal = _prize_reveal(row, None)
    first = (row.rivals or [{}])[0]
    await emit(db, world, "ring_prize_lost",
               {"cart": str(row.id), "piece": row.piece_id,
                "to": T.FOLK[first["persona"]].name if first.get("persona") else None,
                "price": first.get("price")}, actor=player.id)


async def prize_grab(db: AsyncSession, world: World, player: Player, cart_id: str,
                     price: int | None = None) -> dict:
    """POST /ring/prize/{id}/grab: take the prize at the price on the server's
    clock. `price` is the price on the player's screen; the deal is refused
    (with the current price) only when the server's price is HIGHER than that,
    which a falling clock never is unless the screen is from another cart."""
    from . import shopkit

    now = now_ms()
    row = await _prize_mine(db, world, player, cart_id, lock=True)
    if row.status == "won":
        return {"won": True, "paid": int(row.paid), "coins": player.coins,
                "piece": _prize_piece(row.piece_id, row.grade),
                "reveal": dict(row.reveal or {}), "stars": int(row.stars),
                "renown": int(row.renown), "cart": _prize_cart(row, player, now)}
    if _prize_status(row, now) == "lost":
        await _prize_close_lost(db, world, player, row)
        reveal = dict(row.reveal or {})
        return {"won": False, "reason": "rival", "taken_by": reveal.get("taken_by"),
                "reveal": reveal, "coins": player.coins,
                "cart": _prize_cart(row, player, now)}
    current = _prize_price(row, _prize_k(row, now))
    if price is not None and current > int(price):
        return {"won": False, "reason": "stale_price", "price": current,
                "coins": player.coins, "cart": _prize_cart(row, player, now)}
    if player.coins < current:
        raise GameError(f"The prize stands at {current:,} coppers and your purse holds "
                        f"{int(player.coins):,}. It is still falling.")
    adjust_coins(player, -current)
    reveal = _prize_reveal(row, current)
    stars = 0
    if current <= row.worth:
        first = (row.rivals or [None])[0]
        margin = max(0, current - int(first["price"])) if first else current - row.floor_price
        stars = (3 if margin <= max(row.step, row.worth * PRIZE_STAR_TIGHT)
                 else 2 if margin <= max(2 * row.step, row.worth * PRIZE_STAR_FAIR) else 1)
    grant = await renown_svc.award(db, world, player, RENOWN_FOR_STARS.get(stars, 0), "ring")
    got = await shopkit.award_piece(db, world, player, row.piece_id, row.grade, "ring_prize")
    row.status = "won"
    row.paid = current
    row.stars = stars
    row.renown = grant["amount"]
    row.finished_at = datetime.now(timezone.utc)
    row.reveal = reveal
    player.last_active_day = world.world_day
    await emit(db, world, "ring_prize_won",
               {"cart": str(row.id), "piece": row.piece_id, "grade": int(row.grade),
                "paid": current, "worth": int(row.worth), "stars": stars,
                "equipped": bool(got.get("equipped"))}, actor=player.id)
    return {"won": True, "paid": current, "coins": player.coins,
            "piece": _prize_piece(row.piece_id, row.grade), "equipped": bool(got.get("equipped")),
            "reveal": reveal, "stars": stars, "renown": grant["amount"],
            "rank_up": grant["rank_up"], "cart": _prize_cart(row, player, now)}
