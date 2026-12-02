"""The instructor's intervention catalog (spec §10.3): one-click, diegetic,
parameterized. Every intervention mutates the simulation AND publishes Crier
fiction. Students see the world act; the instructor's hand stays hidden.

Locking (services/locking.py): an intervention rewrites the world's rules
and may pay or charge any merchant, so `execute` takes the world's EXCLUSIVE
gate first and works from a re-read world; handlers that touch a player's
coins or stock lock and re-read that row before they add to it.
"""
from __future__ import annotations

import uuid

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from .. import template as T
from ..models import CrierPost, Intervention, PriceSnapshot, ScheduledEvent, World
from . import locking, townsfolk
from .common import GameError, adjust_coins, adjust_goods, emit, get_inventory
from .licenses import grant_license, open_auction, revoke_licenses
from .market import last_close
from .npc import shift_schedule

CATALOG = {
    "supply_shock": {"params": ["good", "price_mult", "qty_mult", "days"],
                     "blurb": "Drought, blight, or bumper harvest on one good."},
    "demand_shock": {"params": ["goods", "price_mult", "qty_mult", "days"],
                     "blurb": "Festival, foreign buyer, or fashion craze."},
    "price_ceiling": {"params": ["good", "price"], "blurb": "Legal maximum price."},
    "repeal_ceiling": {"params": ["good"], "blurb": "Repeal a ceiling."},
    "price_floor": {"params": ["good", "price"], "blurb": "Legal minimum price."},
    "repeal_floor": {"params": ["good"], "blurb": "Repeal a floor."},
    "tax": {"params": ["good", "per_unit"], "blurb": "Per-unit tax on sellers."},
    "subsidy": {"params": ["good", "per_unit"],
                "blurb": "Per-unit production subsidy: paid to whoever makes a unit."},
    "smog_tax": {"params": ["per_unit"], "blurb": "Pigouvian levy per unit of emissions."},
    "fishing_quota": {"params": ["per_player_per_day"], "blurb": "Daily catch quota."},
    "fishery_season": {"params": ["closed"], "blurb": "Open/close the fishery."},
    "license_auction": {"params": ["good", "auction_id", "licenses", "close_day_offset"],
                        "blurb": "Sealed-bid auction of exclusive licenses."},
    "license_grant": {"params": ["good", "player_id"], "blurb": "Grant a license directly."},
    "license_revoke": {"params": ["good", "player_id?"], "blurb": "Revoke license(s)."},
    "antitrust": {"params": ["player_id", "good", "divest_fraction", "fine"],
                  "blurb": "Forced divestiture of hoarded stock plus a fine."},
    "stimulus": {"params": ["amount"], "blurb": "Grant coins to every merchant."},
}


async def preview(kind: str, params: dict, db: AsyncSession | None = None,
                  world: World | None = None) -> str:
    """What an intervention would do, in a sentence or two for the instructor.
    Read-only and never raises: an intervention that would be refused says
    why. With `db` and `world` the figures are this world's (the good's last
    close, the rules in force, the fish stock); without them the text is
    generic."""
    p = params or {}
    if kind not in CATALOG:
        return f"Unknown intervention: {kind}."
    try:
        return await _preview(kind, p, db, world)
    except GameError as e:
        return f"This cannot run as entered: {e}."
    except (KeyError, TypeError, ValueError):
        return CATALOG[kind]["blurb"] + " Fill in every field to see its effect here."


def _good_name(good_id: object) -> str:
    good = T.GOODS.get(good_id) if isinstance(good_id, str) else None
    if good is None:
        raise GameError(f"unknown good {good_id}")
    return good.name.lower()


async def _preview(kind: str, p: dict, db: AsyncSession | None, world: World | None) -> str:
    live = db is not None and world is not None
    rules = (world.market_rules or {}) if world is not None else {}

    async def close_of(good_id: str) -> int:
        if live:
            return int(await last_close(db, world, good_id) or T.GOODS[good_id].anchor)
        return int(T.GOODS[good_id].anchor)

    if kind == "supply_shock":
        name = _good_name(p.get("good"))
        scarce = float(p.get("qty_mult", 1)) < 1
        return (f"Caravan supply of {name} {'tightens' if scarce else 'swells'} for "
                f"{int(p.get('days', 3))} days, and students gather "
                f"{'less' if scarce else 'more'} of it for as long. Expect the price to "
                f"{'rise' if scarce else 'fall'} within one or two closes "
                f"(last close: {await close_of(p['good'])} coppers).")
    if kind == "demand_shock":
        goods = p.get("goods") or ([p["good"]] if p.get("good") else [])
        if isinstance(goods, str):
            goods = [goods]
        names = ", ".join(_good_name(g) for g in goods)
        if not names:
            raise GameError("a demand shock needs at least one good")
        return (f"For {int(p.get('days', 3))} days the townsfolk will pay about "
                f"{float(p.get('price_mult', 1)):.0%} of their usual price for {names} "
                f"and buy about {float(p.get('qty_mult', 1)):.0%} of their usual quantity.")
    if kind in ("price_ceiling", "price_floor"):
        name = _good_name(p.get("good"))
        close = await close_of(p["good"])
        ceiling = kind == "price_ceiling"
        if p.get("price") in (None, ""):
            if not ceiling:
                raise GameError("a price floor needs a price")
            return (f"With no price entered, the ceiling on {name} is set at its last close "
                    f"({close} coppers), or at the close before the latest supply shock "
                    "when the lesson asks for the old price.")
        price = int(p["price"])
        if price <= 0:
            raise GameError("a price control needs a price above 0")
        binds = price < close if ceiling else price > close
        what = "ceiling" if ceiling else "floor"
        if binds and ceiling:
            effect = ("so it will bind: trades thin out, sellers withdraw stock, and the "
                      "shortage appears as unfilled demand on the price chart.")
        elif binds:
            effect = ("so it will bind: buyers thin out, volume falls, and unsold stock "
                      "accumulates with sellers.")
        else:
            effect = (f"so it will not bind unless the price "
                      f"{'rises' if ceiling else 'falls'}.")
        return (f"A {what} of {price} coppers on {name} is "
                f"{'below' if price < close else 'above' if price > close else 'equal to'} "
                f"its last close ({close}), {effect}")
    if kind in ("repeal_ceiling", "repeal_floor"):
        name = _good_name(p.get("good"))
        book = "ceilings" if kind == "repeal_ceiling" else "floors"
        what = "ceiling" if kind == "repeal_ceiling" else "floor"
        in_force = (rules.get(book) or {}).get(p["good"])
        if live and in_force is None:
            return f"No {what} is in force on {name}; this changes nothing."
        return (f"Removes the {what} on {name}"
                + (f" ({in_force} coppers)" if in_force is not None else "")
                + ". The price is free to move at the next trade.")
    if kind == "tax":
        per_unit = tax_per_unit(p)
        name = _good_name(p["good"])
        if not per_unit:
            in_force = (rules.get("taxes") or {}).get(p["good"])
            if live and in_force is None:
                return f"No tax is in force on {name}; this changes nothing."
            return f"Repeals the tax on {name}."
        close = await close_of(p["good"])
        return (f"Sellers of {name} pay {per_unit} coppers on every unit sold, about "
                f"{per_unit / max(1, close):.0%} of the last close ({close}). Expect the "
                f"price buyers pay to rise by less than {per_unit}, sellers to keep less, "
                "and volume to fall.")
    if kind == "subsidy":
        per_unit = subsidy_per_unit(p)
        name = _good_name(p["good"])
        if not per_unit:
            return f"Ends the subsidy on {name}."
        close = await close_of(p["good"])
        return (f"The Crown pays {per_unit} coppers for every unit of {name} made "
                f"(gathered, crafted or turned out by a works), about "
                f"{per_unit / max(1, close):.0%} of the last close ({close}). Expect more "
                "of it to be made and its price to fall.")
    if kind == "smog_tax":
        per_unit = _whole(p, "per_unit", "a soot levy", hi=MAX_LEVY)
        if not per_unit:
            return "Ends the soot levy."
        return (f"Every works pays {per_unit} coppers per unit of smoke at the daily close. "
                "A scrubber becomes worth buying once the levy it saves exceeds its cost.")
    if kind == "fishing_quota":
        n = _whole(p, "per_player_per_day", "a quota")
        stock = f" The stock is {world.fish_stock} now." if world is not None else ""
        return f"Each merchant may land at most {n} fish a day.{stock}"
    if kind == "fishery_season":
        stock = f" The stock is {world.fish_stock} now." if world is not None else ""
        if p.get("closed"):
            return f"Nobody can fish until the fishery is reopened, so the stock recovers.{stock}"
        return f"Reopens the fishery to every merchant.{stock}"
    if kind == "license_auction":
        name = _good_name(p.get("good"))
        return (f"Opens a sealed-bid auction for {int(p['licenses'])} exclusive {name} "
                f"licences. Bids close in {int(p.get('close_day_offset', 2))} days; only "
                "licence holders may make the good afterwards.")
    if kind == "license_grant":
        return f"Gives the chosen merchant a {_good_name(p.get('good'))} licence at no charge."
    if kind == "license_revoke":
        who = "the chosen merchant's" if p.get("player_id") else "every"
        return f"Revokes {who} {_good_name(p.get('good'))} licence."
    if kind == "antitrust":
        fraction, fine = _antitrust_terms(p)
        name = _good_name(p["good"])
        return (f"The chosen merchant must hand {fraction:.0%} of their {name} to the Crown, "
                "which pays 80% of yesterday's close for it"
                + (f", and pays a fine of {fine:,} coppers." if fine else "."))
    if kind == "stimulus":
        amount = _whole(p, "amount", "a stimulus")
        text = f"Every enrolled merchant receives {amount:,} coppers."
        if live:
            from ..models import Player

            # Everyone the handler pays (locking.lock_world_humans).
            n = int(await db.scalar(select(func.count(Player.id)).where(
                Player.world_id == world.id, Player.is_npc.is_(False))) or 0)
            text = (f"Each of the {n} merchants in this world receives {amount:,} coppers "
                    f"({amount * n:,} in all).")
        return text + " More coppers chase the same goods, so expect prices to drift up."
    return CATALOG[kind]["blurb"]


async def execute(db: AsyncSession, world: World, kind: str, params: dict,
                  headline: str | None = None) -> dict:
    if kind not in CATALOG:
        raise GameError(f"unknown intervention {kind}")
    handler = _HANDLERS[kind]
    # Exclusive gate before anything is read or locked; the caller's `world`
    # was loaded before it, so it is re-read (its rules are read-modify-write).
    await locking.enter_world(db, world, exclusive=True)
    crier_copy = await handler(db, world, params)
    if headline:
        crier_copy = headline
    db.add(Intervention(world_id=world.id, kind=kind, params=params,
                        world_day=world.world_day, crier_copy=crier_copy))
    if crier_copy:
        # First sentence is the headline; the rest is body — never echo both.
        for sep in ("! ", ". "):
            if sep in crier_copy:
                head, rest = crier_copy.split(sep, 1)
                title, body = head + sep.strip(), rest.strip()
                break
        else:
            title, body = crier_copy, ""
        db.add(CrierPost(world_id=world.id, world_day=world.world_day, kind="news",
                         title=title[:200], body=body))
    await emit(db, world, "intervention", {"kind": kind, **{k: v for k, v in params.items()
                                                            if k != "player_id"}})
    return {"kind": kind, "crier": crier_copy}


async def schedule(db: AsyncSession, world: World, kind: str, params: dict, world_day: int) -> None:
    if kind not in CATALOG:
        raise GameError(f"unknown intervention {kind}")
    if world_day <= world.world_day:
        raise GameError("schedule for a future world-day")
    # refuse now what the handler would refuse later (a beat that raises at
    # the close is skipped for good, with nobody there to read the reason)
    if kind == "subsidy":
        subsidy_per_unit(params)
    elif kind == "tax":
        tax_per_unit(params)
    elif kind == "smog_tax":
        _whole(params, "per_unit", "a soot levy", hi=MAX_LEVY)
    elif kind == "antitrust":
        _antitrust_terms(params)
    db.add(ScheduledEvent(world_id=world.id, world_day=world_day, kind=kind, params=params))


# -- handlers -------------------------------------------------------------------

async def _supply_shock(db, world, p):
    good = p["good"]
    price_mult = float(p.get("price_mult", 1.5))
    qty_mult = float(p.get("qty_mult", 0.5))
    days = int(p.get("days", 3))
    await shift_schedule(db, world, good, "sell", price_mult=price_mult,
                         qty_mult=qty_mult, revert_after_days=days)
    # The goods made from it arrive dearer and scarcer too (half the price
    # shift passes through), so the shock reaches the finished-goods lanes.
    for down in p.get("downstream") or []:
        if down in T.GOODS:
            await shift_schedule(db, world, down, "sell",
                                 price_mult=1 + (price_mult - 1) / 2,
                                 qty_mult=qty_mult, revert_after_days=days)
    # A drought is a drought for everyone: the class's own gathering (and its
    # fields) feel it for as long as the caravans do. v1 moved only the NPC.
    if T.GOODS.get(good) is not None and T.GOODS[good].gatherable:
        mult = float(p.get("gather_mult", min(1.5, max(0.3, qty_mult))))
        rules = dict(world.market_rules or {})
        yields = dict(rules.get("yields") or {})
        if abs(mult - 1.0) < 1e-9:
            yields.pop(good, None)
        else:
            yields[good] = {"mult": mult, "until": world.world_day + days}
        rules["yields"] = yields
        world.market_rules = rules
    worse = qty_mult < 1
    return (f"{'Disaster in the countryside! ' if worse else 'A bountiful season! '}"
            f"The flow of {p['good']} into the Agora "
            f"{'withers' if worse else 'swells'}.")


async def _demand_shock(db, world, p):
    goods = p.get("goods") or [p.get("good")]
    for g in goods:
        await shift_schedule(db, world, g, "buy",
                             price_mult=p.get("price_mult", 1.5),
                             qty_mult=p.get("qty_mult", 1.5),
                             revert_after_days=p.get("days", 3))
    hot = p.get("price_mult", 1.5) >= 1
    return (f"The town clamors for {', '.join(goods)}!" if hot
            else f"Demand for {', '.join(goods)} falls quiet.")


async def _pre_shock_close(db, world, good: str) -> int | None:
    """ "Its old price": the last official close on or before the day the most
    recent supply shock was decreed (that day's close was struck before the
    shock took hold). v1 used yesterday's close, i.e. the shocked price."""
    shock_day = await db.scalar(
        select(func.max(Intervention.world_day)).where(
            Intervention.world_id == world.id, Intervention.kind == "supply_shock"))
    if shock_day is None:
        return None
    return await db.scalar(
        select(PriceSnapshot.close).where(
            PriceSnapshot.world_id == world.id, PriceSnapshot.good_id == good,
            PriceSnapshot.close.is_not(None), PriceSnapshot.world_day <= shock_day)
        .order_by(PriceSnapshot.world_day.desc()).limit(1))


async def _price_ceiling(db, world, p):
    price = p.get("price")
    if price is None and p.get("anchor") == "pre_shock":
        price = await _pre_shock_close(db, world, p["good"])
    if price is None:
        price = await last_close(db, world, p["good"]) or T.GOODS[p["good"]].anchor
    rules = dict(world.market_rules or {})
    ceilings = dict(rules.get("ceilings") or {})
    ceilings[p["good"]] = int(price)
    rules["ceilings"] = ceilings
    world.market_rules = rules
    # The decree binds what is already on the book, not only new orders.
    await townsfolk.apply_price_control(db, world, p["good"])
    return (f"By royal decree: {p['good']} shall not sell above {price} coppers! "
            f"The Crown congratulates itself on its compassion.")


async def _repeal_ceiling(db, world, p):
    rules = dict(world.market_rules or {})
    ceilings = dict(rules.get("ceilings") or {})
    ceilings.pop(p["good"], None)
    rules["ceilings"] = ceilings
    world.market_rules = rules
    await townsfolk.apply_price_control(db, world, p["good"])
    return f"The price decree on {p['good']} is repealed. Merchants exhale."


async def _price_floor(db, world, p):
    rules = dict(world.market_rules or {})
    floors = dict(rules.get("floors") or {})
    floors[p["good"]] = int(p["price"])
    rules["floors"] = floors
    world.market_rules = rules
    await townsfolk.apply_price_control(db, world, p["good"])
    return f"The Crown guarantees {p['good']} shall fetch no less than {p['price']} coppers."


async def _repeal_floor(db, world, p):
    rules = dict(world.market_rules or {})
    floors = dict(rules.get("floors") or {})
    floors.pop(p["good"], None)
    rules["floors"] = floors
    world.market_rules = rules
    await townsfolk.apply_price_control(db, world, p["good"])
    return f"The price guarantee on {p['good']} is withdrawn."


MAX_LEVY = 1_000_000      # the order book's own price cap


def _whole(p: dict, key: str, what: str, *, lo: int = 0, hi: int | None = None,
           default: int | None = None) -> int:
    """A whole number of coppers (or units) from an intervention's params:
    an int, a float with nothing after the point, or digits in a string.
    Anything else, and anything outside lo..hi, is refused in a sentence.
    (`int()` alone took -5, 1.9 and True without a murmur.)"""
    raw = p.get(key, default)
    if isinstance(raw, bool) or raw is None:
        raise GameError(f"{what} needs a whole number")
    if isinstance(raw, float) and raw.is_integer():
        raw = int(raw)
    if isinstance(raw, str) and raw.strip().lstrip("-").isdigit():
        raw = int(raw.strip())
    if not isinstance(raw, int):
        raise GameError(f"{what} needs a whole number")
    if raw < lo:
        raise GameError(f"{what} cannot be less than {lo}")
    if hi is not None and raw > hi:
        raise GameError(f"{what} can be at most {hi}")
    return raw


def tax_per_unit(p: dict) -> int:
    """A tax's validated per-unit amount: a whole number of coppers, 0 (which
    repeals it) or more. Never negative: a fill pays the seller price minus
    tax, so a tax of -5 is a 5-copper top-up on EVERY fill, which two students
    passing the same goods back and forth can collect without limit (the
    reason the subsidy is paid at production and never at a fill)."""
    if not isinstance(p.get("good"), str) or p["good"] not in T.GOODS:
        raise GameError(f"unknown good {p.get('good')}")
    return _whole(p, "per_unit", "a tax", hi=MAX_LEVY)


async def _tax(db, world, p):
    per_unit = tax_per_unit(p)
    rules = dict(world.market_rules or {})
    taxes = dict(rules.get("taxes") or {})
    if per_unit:
        taxes[p["good"]] = per_unit
    else:
        taxes.pop(p["good"], None)
    rules["taxes"] = taxes
    world.market_rules = rules
    # Caravans pass the levy on: their whole ladder moves up by it.
    await townsfolk.apply_price_control(db, world, p["good"])
    if not per_unit:
        return f"The levy on {p['good']} is lifted."
    return f"A levy of {per_unit} coppers per {p['good']} sold. The Crown thanks you."


def subsidy_per_unit(p: dict) -> int:
    """A subsidy's validated per-unit amount: a whole number of coppers from
    0 (which repeals it) to the good's anchor price (the Crown paying more
    than a unit is worth to have it made is not a lesson, it is a leak)."""
    good = T.GOODS.get(p.get("good"))
    if good is None:
        raise GameError(f"unknown good {p.get('good')}")
    try:
        per_unit = int(p["per_unit"])
    except (KeyError, TypeError, ValueError):
        raise GameError("a subsidy needs a whole number of coppers per unit") from None
    if per_unit < 0:
        raise GameError("a subsidy cannot be negative (levy a tax instead)")
    if per_unit > good.anchor:
        raise GameError(f"a subsidy on {good.id} can be at most {good.anchor} coppers "
                        f"per unit (its usual price)")
    return per_unit


async def _subsidy(db, world, p):
    per_unit = subsidy_per_unit(p)
    rules = dict(world.market_rules or {})
    subsidies = dict(rules.get("subsidies") or {})
    if per_unit:
        subsidies[p["good"]] = per_unit
    else:
        subsidies.pop(p["good"], None)
    rules["subsidies"] = subsidies
    world.market_rules = rules
    # The caravans are producers too and pass it on: their ladder moves down.
    await townsfolk.apply_price_control(db, world, p["good"])
    if not per_unit:
        return f"The Crown's purse for {p['good']} makers is closed."
    # Paid once, when a unit is MADE (gathered, crafted, turned out by a
    # facility): see services/production. Never on a sale.
    return (f"The Crown will pay {per_unit} coppers for every {p['good']} made! "
            f"Gather it, craft it or run a workshop, and the purse is yours.")


async def _smog_tax(db, world, p):
    rules = dict(world.market_rules or {})
    # never negative: the close charges it per measure of smoke, so a
    # negative levy would PAY the smokiest workshops
    per_unit = _whole(p, "per_unit", "a soot levy", hi=MAX_LEVY)
    rules["smog_tax_per_unit"] = per_unit
    world.market_rules = rules
    return (f"A soot levy! {per_unit} coppers per measure of smoke. "
            f"Scrubber merchants rejoice.")


async def _fishing_quota(db, world, p):
    rules = dict(world.fishing_rules or {})
    rules["quota"] = int(p["per_player_per_day"])
    world.fishing_rules = rules
    return f"Royal fishery quota: {p['per_player_per_day']} fish per merchant per day."


async def _fishery_season(db, world, p):
    rules = dict(world.fishing_rules or {})
    rules["closed"] = bool(p.get("closed"))
    world.fishing_rules = rules
    return ("The fishery is CLOSED until the stocks recover."
            if p.get("closed") else "The fishery reopens!")


async def _license_auction(db, world, p):
    await open_auction(db, world, p["good"], p["auction_id"], p["licenses"],
                       p.get("close_day_offset", 2))
    return (f"The Crown auctions {p['licenses']} exclusive {p['good']} licenses! "
            f"Sealed bids at the Guild Hall.")


async def _license_grant(db, world, p):
    await grant_license(db, world, p["player_id"], p["good"])
    return f"The Crown grants a royal {p['good']} license."


async def _license_revoke(db, world, p):
    n = await revoke_licenses(db, world, p["good"], p.get("player_id"))
    return f"{n} {p['good']} license(s) revoked by royal displeasure."


def _antitrust_terms(p: dict) -> tuple[float, int]:
    """(divest_fraction, fine), validated: a fraction from 0 to 1 and a fine
    of 0 or more. (A negative fine was a grant; a fraction over 1 tried to
    divest stock the merchant does not hold.)"""
    if not isinstance(p.get("good"), str) or p["good"] not in T.GOODS:
        raise GameError(f"unknown good {p.get('good')}")
    raw = p.get("divest_fraction", 0.5)
    if isinstance(raw, bool) or not isinstance(raw, (int, float)) or not 0 <= raw <= 1:
        raise GameError("the share to divest is a fraction from 0 to 1")
    return float(raw), _whole(p, "fine", "a fine", hi=10_000_000, default=0)


async def _antitrust(db, world, p):
    fraction, fine = _antitrust_terms(p)
    try:
        pid = uuid.UUID(str(p["player_id"]))   # arrives as a JSON string
    except (KeyError, TypeError, ValueError):
        raise GameError("player not found") from None
    # Locked and re-read, then the stock re-read under that lock: the
    # divestiture is a fraction of what the merchant holds NOW.
    player = await locking.lock_player(db, pid)
    if player is None or player.world_id != world.id:
        raise GameError("player not found")
    await locking.fresh_inventory(db, world.id, player.id, p["good"])
    inv = await get_inventory(db, world.id, player.id, p["good"])
    divest = round(inv.qty * fraction)
    # The forced sale pays 80% of the last close. That close is only a day's
    # last print, and two accounts can print anything (corner a good, print a
    # silly close, wait to be broken up, collect), so it is held inside the
    # town's own ladder band like every other price the game pays out
    # against (shops.retail_band).
    from .market import town_states
    from .shops import clamp_retail

    price = await last_close(db, world, p["good"]) or T.GOODS[p["good"]].anchor
    price = clamp_retail(world, p["good"], int(price),
                         (await town_states(db, world)).get(p["good"]))
    if divest > 0:
        await adjust_goods(db, world.id, player, p["good"], -divest)
        adjust_coins(player, divest * max(1, round(price * 0.8)))  # forced sale, below market
    if fine:
        adjust_coins(player, -min(player.coins, fine))
    await emit(db, world, "antitrust", {"good": p["good"], "divested": divest, "fine": fine},
               actor=player.id)
    return (f"ANTITRUST! The Crown breaks up a {p['good']} concentration: "
            f"{divest} units divested at a regrettable price, plus a {fine}-copper fine.")


async def _stimulus(db, world, p):
    # Every merchant, locked in id order and re-read: the grant lands on top
    # of each committed balance.
    players = await locking.lock_world_humans(db, world)
    for pl in players:
        adjust_coins(pl, int(p["amount"]))
    return f"The Crown showers {p['amount']} coppers upon every merchant. What could go wrong?"


_HANDLERS = {
    "supply_shock": _supply_shock,
    "demand_shock": _demand_shock,
    "price_ceiling": _price_ceiling,
    "repeal_ceiling": _repeal_ceiling,
    "price_floor": _price_floor,
    "repeal_floor": _repeal_floor,
    "tax": _tax,
    "subsidy": _subsidy,
    "smog_tax": _smog_tax,
    "fishing_quota": _fishing_quota,
    "fishery_season": _fishery_season,
    "license_auction": _license_auction,
    "license_grant": _license_grant,
    "license_revoke": _license_revoke,
    "antitrust": _antitrust,
    "stimulus": _stimulus,
}


# -- lessons: one click, several related interventions --------------------------------
#
# A lesson is a short, dated sequence of ordinary interventions that together
# stage one textbook result (a shock, then the control that makes it bind,
# then the repeal). Nothing here moves a coin or a rule by itself: the first
# step runs through `execute`, the later ones are `schedule`d and fire at the
# daily close like any other scheduled intervention, so every lock, check and
# Crier line is the existing one. `lessons_view` is the preview: the exact
# steps, days and prices a click would produce, computed from the world as it
# stands and written for the instructor (plain, no fiction).

LESSON_REPEAT_DAYS = 7      # the same lesson cannot be launched twice in a week

LESSONS: dict[str, dict] = {
    "ceiling_shortage": {
        "title": "A price ceiling that binds",
        "concept": "Price ceilings and shortages (OpenStax Ch. 3), elasticity (Ch. 5)",
        "from_week": 2,
        "summary": ("A drought cuts the grain supply, bread becomes dearer, and two days "
                    "later a ceiling holds bread at its pre-drought price. The ceiling "
                    "binds: sellers withdraw and unfilled demand appears. The repeal "
                    "three days after that lets the class watch the market refill."),
        "steps": [
            {"offset": 0, "kind": "supply_shock",
             "params": {"good": "grain", "price_mult": 1.6, "qty_mult": 0.45, "days": 6,
                        "gather_mult": T.DROUGHT_GATHER_MULT,
                        "downstream": ["flour", "bread"]},
             "headline": "Drought! The fields crack and the grain withers.",
             "what": "Drought: grain supply falls for six days, and flour and bread follow."},
            {"offset": 2, "kind": "price_ceiling",
             "params": {"good": "bread", "anchor": "pre_shock"},
             "headline": "The Royal Granary decrees: bread shall not exceed its old price!",
             "what": "Ceiling on bread at its last close before the drought."},
            {"offset": 5, "kind": "repeal_ceiling", "params": {"good": "bread"},
             "headline": "The Bread Decree is repealed. The Crown is baffled by empty shelves.",
             "what": "The ceiling is repealed."},
        ],
        "watch": ["Bread's unfilled demand on the Dashboard price chart once the ceiling is in.",
                  "The Feed for seller withdrawal and shortage cards.",
                  "Call It: the class is asked to predict the close under the cap and after the repeal."],
        "debrief": ["Who got bread under the ceiling, and who went without?",
                    "What did bakers do with loaves they would not sell at the capped price?",
                    "Why did the price jump, not drift, when the ceiling was lifted?"],
    },
    "floor_surplus": {
        "title": "A price floor that binds",
        "concept": "Price floors and surpluses (OpenStax Ch. 3)",
        "from_week": 1,
        "summary": ("The Crown guarantees wool a minimum price about half again above "
                    "where it trades. Buyers thin out, sellers queue, and unsold stock "
                    "accumulates until the floor is withdrawn four days later."),
        "steps": [
            {"offset": 0, "kind": "price_floor",
             "params": {"good": "wool"}, "price_from": {"good": "wool", "mult": 1.5, "min_step": 3},
             "what": "Floor on wool at about 1.5 times its last close."},
            {"offset": 4, "kind": "repeal_floor", "params": {"good": "wool"},
             "what": "The floor is withdrawn."},
        ],
        "watch": ["Wool volume on the Dashboard: trades fall while stalls stay full.",
                  "The contrast with the bread ceiling: a surplus is the mirror of a shortage."],
        "debrief": ["Who gains from the floor: every wool seller, or only those who find a buyer?",
                    "Where did the unsold wool go, and what would the Crown have to do to clear it?"],
    },
    "tax_wedge": {
        "title": "A per-unit tax and who bears it",
        "concept": "Tax incidence and elasticity (OpenStax Ch. 5)",
        "from_week": 2,
        # Four trading days: the levy starts now and is lifted by the close that
        # ends the fourth day (offset 3). It read "four days" with offset 4,
        # which was five days of trading under the tax.
        "summary": ("A per-unit levy of roughly 15% is placed on {good} sellers for four "
                    "trading days (today and the next three) and lifted at the fourth "
                    "day's close. The class sees the price buyers pay rise by less than "
                    "the tax and can work out how the burden was shared."),
        # The good the lesson is written for, and others it works as well on
        # when something already in force would muddy the first.
        "swap": {"default": "garments",
                 "alternatives": ["cloth", "bread", "tools", "flour", "lumber", "tapestries"]},
        "steps": [
            {"offset": 0, "kind": "tax", "params": {"good": "garments"},
             "per_unit_from": {"good": "garments", "share": 0.15, "min": 2},
             "what": "Per-unit tax on {good} sellers, about 15% of the last close."},
            {"offset": 3, "kind": "tax", "params": {"good": "garments", "per_unit": 0},
             "what": "The tax is lifted."},
        ],
        "watch": ["The {good} close before, during and after the levy.",
                  "Volume: the trades that stop happening are the deadweight loss."],
        "debrief": ["The tax was collected from sellers. By how much did the buyers' price rise?",
                    "What would the split have been on a good with no close substitutes, such as medicine?"],
    },
    "commons_rescue": {
        "title": "The commons: closure, then a quota",
        "concept": "Common resources and regulation (OpenStax Ch. 12 and 13)",
        "from_week": 1,
        "summary": ("The fishery is closed for two days so the stock can recover, then "
                    "reopened under a quota of three fish per merchant per day. Compare "
                    "the stock curve before and after each rule."),
        "steps": [
            {"offset": 0, "kind": "fishery_season", "params": {"closed": True},
             "what": "The fishery is closed."},
            {"offset": 2, "kind": "fishery_season", "params": {"closed": False},
             "what": "The fishery reopens."},
            {"offset": 2, "kind": "fishing_quota", "params": {"per_player_per_day": 3},
             "what": "Quota: three fish per merchant per day."},
        ],
        "watch": ["Fish stock on the Dashboard vitals.",
                  "The fish price while the fishery is closed."],
        "debrief": ["Why did no single angler have a reason to leave fish in the water?",
                    "Is a quota per merchant fair to the students who fish for a living? What else could work?"],
    },
}


async def _resolve_step(db: AsyncSession, world: World, step: dict) -> dict:
    """A lesson step with its relative amounts turned into coppers from the
    world's current prices (read-only)."""
    params = dict(step["params"])
    note = step["what"]
    if "price_from" in step:
        spec = step["price_from"]
        base = await last_close(db, world, spec["good"]) or T.GOODS[spec["good"]].anchor
        price = max(int(round(base * spec["mult"])), int(base) + int(spec.get("min_step", 1)))
        params["price"] = price
        note = f"{note} Last close {int(base)}, so the floor is {price} coppers."
    if "per_unit_from" in step:
        spec = step["per_unit_from"]
        base = await last_close(db, world, spec["good"]) or T.GOODS[spec["good"]].anchor
        per_unit = max(int(spec.get("min", 1)), int(round(base * spec["share"])))
        params["per_unit"] = per_unit
        note = f"{note} Last close {int(base)}, so the tax is {per_unit} coppers a unit."
    if step["kind"] == "price_ceiling" and params.get("anchor") == "pre_shock":
        base = await last_close(db, world, params["good"]) or T.GOODS[params["good"]].anchor
        note = f"{note} Bread last closed at {int(base)}."
    return {"offset": int(step["offset"]), "kind": step["kind"], "params": params,
            "headline": step.get("headline"), "what": note}


def lesson_for(lesson_id: str, good: str | None = None) -> dict:
    """The lesson as it would run: its usual good, or `good` when the lesson
    allows the swap. Text placeholders are filled either way."""
    import copy

    base = LESSONS[lesson_id]
    swap = base.get("swap")
    if swap is None:
        if good:
            raise GameError("This lesson runs on its own good only.")
        return base
    use = good or swap["default"]
    if use != swap["default"] and use not in swap["alternatives"]:
        raise GameError(f"This lesson cannot be run on {_good_name(use)}.")
    lesson = copy.deepcopy(base)
    name = _good_name(use)

    def fill(text: str) -> str:
        return text.replace("{good}", name)

    lesson["good"] = use
    lesson["summary"] = fill(lesson["summary"])
    lesson["watch"] = [fill(x) for x in lesson["watch"]]
    lesson["debrief"] = [fill(x) for x in lesson["debrief"]]
    for step in lesson["steps"]:
        step["what"] = fill(step["what"])
        if step["params"].get("good") == swap["default"]:
            step["params"]["good"] = use
        for key in ("per_unit_from", "price_from"):
            if key in step and step[key].get("good") == swap["default"]:
                step[key]["good"] = use
    return lesson


def _in_flight(world: World, lesson_id: str, lesson: dict) -> bool:
    start = ((world.config or {}).get("lessons_run") or {}).get(lesson_id)
    if start is None:
        return False
    ends = int(start) + max(int(s["offset"]) for s in lesson["steps"])
    return int(start) <= world.world_day <= ends


def _lesson_conflicts(world: World, lesson: dict, lesson_id: str | None = None) -> list[str]:
    """Rules already in force that this lesson would overwrite or collide with.
    A lesson that is running owns its own rules: its tax is not a conflict."""
    if lesson_id is not None and _in_flight(world, lesson_id, lesson):
        return []
    rules = world.market_rules or {}
    out = []
    for step in lesson["steps"]:
        good = step["params"].get("good")
        if step["kind"] == "price_ceiling" and good in (rules.get("ceilings") or {}):
            out.append(f"{good.capitalize()} already has a ceiling "
                       f"({rules['ceilings'][good]} coppers); the lesson replaces it.")
        if step["kind"] == "price_floor" and good in (rules.get("floors") or {}):
            out.append(f"{good.capitalize()} already has a floor "
                       f"({rules['floors'][good]} coppers); the lesson replaces it.")
        if step["kind"] == "tax" and step["offset"] == 0 and good in (rules.get("taxes") or {}):
            out.append(f"{good.capitalize()} is already taxed "
                       f"({rules['taxes'][good]} coppers a unit); the lesson replaces it.")
    if lesson is LESSONS.get("commons_rescue") and (world.fishing_rules or {}).get("quota"):
        out.append(f"A fishing quota of {world.fishing_rules['quota']} is already in force; "
                   "the lesson replaces it.")
    return out


_CONFOUND_WORDS = {"drought": "A supply shock", "glut": "A supply shock",
                   "boom": "A demand shock", "slump": "A demand shock",
                   "festival": "A demand shock (the festival)",
                   "ceiling": "A price ceiling", "floor": "A price floor",
                   "tax": "A tax", "subsidy": "A subsidy"}
_OWN_RULE = {"price_ceiling": "ceiling", "price_floor": "floor", "tax": "tax",
             "subsidy": "subsidy"}


def _lesson_goods(lesson: dict) -> list[str]:
    seen: list[str] = []
    for step in lesson["steps"]:
        g = step["params"].get("good")
        if g and g not in seen and step["kind"] not in ("supply_shock",):
            seen.append(g)
    return seen


def lesson_confounds(conds: list[dict], lesson: dict) -> list[str]:
    """Things already moving the lesson's good for another reason: the class
    would see two causes at once and the lesson's effect could not be read."""
    own = {_OWN_RULE[s["kind"]] for s in lesson["steps"] if s["kind"] in _OWN_RULE}
    out: list[str] = []
    for good in _lesson_goods(lesson):
        for c in conds:
            kind = c.get("kind")
            if kind not in _CONFOUND_WORDS or kind in own or good not in (c.get("goods") or []):
                continue
            until = c.get("until_day")
            out.append(
                f"{_CONFOUND_WORDS[kind]} on {_good_name(good)} is still in force"
                + (f" through day {until}" if until is not None else "")
                + f". The {_good_name(good)} price would be moving for two reasons at once, "
                "so the lesson's effect could not be read cleanly.")
    return out


def lesson_alternatives(world: World, conds: list[dict], lesson_id: str) -> list[dict]:
    """Goods the lesson could run on instead, clear of anything in force."""
    swap = LESSONS[lesson_id].get("swap")
    if not swap:
        return []
    busy = {g for c in conds if c.get("kind") in _CONFOUND_WORDS for g in (c.get("goods") or [])}
    out = []
    for g in [swap["default"], *swap["alternatives"]]:
        if g in T.GOODS and g not in busy and T.GOODS[g].unlock_week <= world.current_week:
            out.append({"good": g, "name": T.GOODS[g].name})
    return out


def _lesson_block(world: World, lesson_id: str, lesson: dict) -> str | None:
    """Why this lesson cannot be launched right now, or None."""
    if world.state not in ("onboarding", "active", "tournament"):
        return "The world is not running."
    for step in lesson["steps"]:
        goods = [step["params"].get("good")] + list(step["params"].get("downstream") or [])
        for good in goods:
            if good and good in T.GOODS and T.GOODS[good].unlock_week > world.current_week:
                return (f"{T.GOODS[good].name} is not traded until week "
                        f"{T.GOODS[good].unlock_week}.")
    last = ((world.config or {}).get("lessons_run") or {}).get(lesson_id)
    if last is not None and world.world_day - int(last) < LESSON_REPEAT_DAYS:
        return (f"This lesson was launched on day {last}; its steps are still playing out. "
                f"It can be launched again from day {int(last) + LESSON_REPEAT_DAYS}.")
    return None


async def lessons_view(db: AsyncSession, world: World, start_day: int | None = None,
                       goods: dict[str, str] | None = None) -> list[dict]:
    """Every lesson with the exact preview of what one click would do now
    (or from `start_day`). `goods` is {lesson_id: good} to preview a lesson on
    another good. Read-only."""
    from .dawn import conditions as world_conditions

    start = world.world_day if start_day is None else int(start_day)
    conds = await world_conditions(db, world)
    out = []
    for lesson_id in LESSONS:
        want = (goods or {}).get(lesson_id)
        try:
            lesson = lesson_for(lesson_id, want)
        except GameError:
            lesson = lesson_for(lesson_id)
        steps = []
        for step in lesson["steps"]:
            r = await _resolve_step(db, world, step)
            day = start + r["offset"]
            steps.append({"day": day,
                          # A scheduled step fires at the close that ends its day.
                          "when": "now" if day == world.world_day
                          else f"at the close of day {day}",
                          "kind": r["kind"], "params": r["params"], "what": r["what"],
                          "crier": r["headline"]})
        block = _lesson_block(world, lesson_id, lesson)
        running = _in_flight(world, lesson_id, lesson)
        confounds = [] if running else lesson_confounds(conds, lesson)
        alts = [a for a in lesson_alternatives(world, conds, lesson_id)
                if a["good"] != lesson.get("good")] if confounds else []
        out.append({"id": lesson_id, "title": lesson["title"], "concept": lesson["concept"],
                    "from_week": lesson["from_week"], "summary": lesson["summary"],
                    "steps": steps, "ends_day": max(s["day"] for s in steps),
                    "watch": lesson["watch"], "debrief": lesson["debrief"],
                    "conflicts": _lesson_conflicts(world, lesson, lesson_id),
                    # Something else already moving this lesson's good, and
                    # the goods it could run on instead (one click each).
                    "good": lesson.get("good"), "confounds": confounds,
                    "alternatives": alts, "running": running,
                    "available": block is None, "unavailable_reason": block})
    return out


async def run_lesson(db: AsyncSession, world: World, lesson_id: str,
                     start_day: int | None = None, good: str | None = None) -> dict:
    """Launch a lesson: steps due today run now, the rest are scheduled. All
    or nothing (one transaction); refused if a step is not valid in this world."""
    if lesson_id not in LESSONS:
        raise GameError(f"unknown lesson {lesson_id}")
    lesson = lesson_for(lesson_id, good)
    await locking.enter_world(db, world, exclusive=True)
    block = _lesson_block(world, lesson_id, lesson)
    if block:
        raise GameError(block)
    start = world.world_day if start_day is None else int(start_day)
    if start < world.world_day:
        raise GameError("a lesson starts today or on a future world-day")
    executed, scheduled = [], []
    for step in lesson["steps"]:
        r = await _resolve_step(db, world, step)
        day = start + r["offset"]
        if day == world.world_day:
            out = await execute(db, world, r["kind"], r["params"], r["headline"])
            executed.append({"day": day, "kind": r["kind"], "params": r["params"],
                             "crier": out["crier"]})
        else:
            params = dict(r["params"])
            if r["headline"]:
                params["headline"] = r["headline"]
            await schedule(db, world, r["kind"], params, day)
            scheduled.append({"day": day, "kind": r["kind"], "params": r["params"]})
    config = dict(world.config or {})
    config["lessons_run"] = {**(config.get("lessons_run") or {}), lesson_id: start}
    if lesson.get("good"):
        config["lesson_goods"] = {**(config.get("lesson_goods") or {}),
                                  lesson_id: lesson["good"]}
    world.config = config
    await emit(db, world, "lesson_started", {"lesson": lesson_id, "start_day": start,
                                             "steps": len(lesson["steps"]),
                                             "good": lesson.get("good")})
    return {"lesson": lesson_id, "title": lesson["title"], "start_day": start,
            "good": lesson.get("good"), "executed": executed, "scheduled": scheduled}
