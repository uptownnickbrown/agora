"""Read models and Shop Row purchases for the shop screens.

`front_view` is everything the shop screen needs in one call; `row_view` is
Shop Row (classmates' shops); `visit_buy` is a classmate buying from another's
shelf at the posted tag, moving coins and goods through the ledger.
"""
from __future__ import annotations

import uuid

from sqlalchemy import or_, select
from sqlalchemy.exc import DBAPIError
from sqlalchemy.ext.asyncio import AsyncSession

from .. import template as T
from ..models import EconEvent, Inventory, Player, PlayerCosmetic, ShopListing, World
from . import profile as profile_svc
from . import renown as renown_svc
from . import rush as rush_svc
from . import shopkit
from .common import GameError, adjust_coins, adjust_goods, emit, get_inventory
from .shops import ROW_PAIR_UNITS_PER_DAY, going_map, row_band

HISTORY_DAYS = 14


async def history(db: AsyncSession, world: World, player: Player) -> dict[str, list[dict]]:
    """Per good, the last 14 days of the player's own tag, units sold and
    shoppers who walked: the student's demand-curve dots."""
    rows = (await db.execute(
        select(EconEvent.kind, EconEvent.world_day, EconEvent.payload).where(
            EconEvent.world_id == world.id, EconEvent.actor_player_id == player.id,
            EconEvent.kind.in_(("shop_sale", "shop_walkout")),
            EconEvent.world_day >= world.world_day - HISTORY_DAYS,
            EconEvent.world_day <= world.world_day)
        .order_by(EconEvent.id))).all()
    acc: dict[tuple[str, int], dict] = {}
    for kind, day, p in rows:
        good = p.get("good")
        if not good:
            continue
        a = acc.setdefault((good, day), {"units": 0, "coins": 0, "walked": 0})
        if kind == "shop_sale":
            q = int(p.get("qty") or 0)
            a["units"] += q
            a["coins"] += q * int(p.get("price") or 0)
            a["walked"] += int(p.get("turned_away") or 0)
            a["last_price"] = int(p.get("price") or 0)
        else:
            a["walked"] += int(p.get("qty") or 0)
            a.setdefault("last_price", int(p.get("price") or 0))
    out: dict[str, list[dict]] = {}
    for (good, day), a in sorted(acc.items(), key=lambda kv: (kv[0][0], kv[0][1])):
        price = round(a["coins"] / a["units"]) if a["units"] else a.get("last_price", 0)
        out.setdefault(good, []).append({"day": day, "price": price, "sold": a["units"],
                                         "walked": a["walked"]})
    return out


def _owner(player: Player, dress: dict) -> dict:
    return {"name": player.merchant_name, "shop_name": profile_svc.shop_name_of(player),
            "portrait": profile_svc.portrait_of(player),
            "rank": renown_svc.rank_brief(player.renown or 0),
            "renown": int(player.renown or 0)}


async def front_view(db: AsyncSession, world: World, player: Player) -> dict:
    dress = await shopkit.dressing(db, player)
    listings = await rush_svc.listings_of(db, world, player)
    goings = await going_map(db, world)
    rivals = await rush_svc.classmate_rivals(db, world, player, [l.good_id for l in listings])
    hist = await history(db, world, player)
    yday = world.world_day - 1
    shelves = []
    for l in listings:
        rows = hist.get(l.good_id, [])
        y = next((r for r in rows if r["day"] == yday), None)
        shelves.append({
            "good_id": l.good_id, "name": T.GOODS[l.good_id].name, "price": l.price,
            "qty": l.qty, "sold_total": l.sold_total,
            "going": (goings.get(l.good_id) or {}).get("going"),
            "rivals": [{k: r[k] for k in ("name", "portrait", "price")}
                       for r in rivals.get(l.good_id, [])],
            "yesterday": ({"sold": y["sold"], "walked": y["walked"], "price": y["price"]}
                          if y else {"sold": 0, "walked": 0, "price": None}),
        })
    on_shelf = {l.good_id for l in listings}
    held = (await db.execute(
        select(Inventory.good_id, Inventory.qty).where(
            Inventory.world_id == world.id, Inventory.player_id == player.id,
            Inventory.qty > 0))).all()
    stockable = [{"good_id": g, "name": T.GOODS[g].name, "held": int(q),
                  "going": (goings.get(g) or {}).get("going")}
                 for g, q in sorted(held) if g in T.GOODS and g in goings]
    forecast: list[dict] = []
    if dress["perks"]["forecast"]:
        for g in sorted(on_shelf | {s["good_id"] for s in stockable}):
            ch = (goings.get(g) or {}).get("change_pct", 0.0)
            forecast.append({"good_id": g,
                             "mood": "up" if ch > 3 else "down" if ch < -3 else "flat"})
    return {
        "owner": _owner(player, dress), "front": dress["front"], "equipped": dress["equipped"],
        "slots": dress["slots"], "perks": dress["perks"], "shelves": shelves,
        "stockable": stockable, "rush": await rush_svc.status(db, world, player, listings),
        "history": hist, "forecast": forecast,
        # the fixed cost of keeping this front open, charged at every close
        "rent": {"per_day": rent_of(dress["front"]), "front": dress["front"],
                 "starts": "when the shop first has goods on a shelf"},
    }


# -- Shop Row ---------------------------------------------------------------------------

def _visible(p: Player, me: Player) -> bool:
    return (not p.is_npc) and (p.id == me.id or not p.is_visitor)


async def row_view(db: AsyncSession, world: World, me: Player) -> list[dict]:
    players = [p for p in (await db.scalars(
        select(Player).where(Player.world_id == world.id, Player.is_npc.is_(False)))).all()
        if _visible(p, me)]
    ids = [p.id for p in players]
    listings: dict[uuid.UUID, list[ShopListing]] = {}
    for l in (await db.scalars(select(ShopListing).where(
            ShopListing.world_id == world.id, ShopListing.player_id.in_(ids))
            .order_by(ShopListing.good_id))).all():
        listings.setdefault(l.player_id, []).append(l)
    owned: dict[uuid.UUID, dict] = {}
    for c in (await db.scalars(select(PlayerCosmetic).where(
            PlayerCosmetic.player_id.in_(ids)))).all():
        owned.setdefault(c.player_id, {})[c.cosmetic_id] = c
    teams = await profile_svc.teams_by_id(db, world)
    goings = await going_map(db, world)
    traded = await pair_units_today(db, world, me, ids)

    def limits(owner: Player, rows: list[ShopListing]) -> dict:
        # What visit_buy will stamp for THIS viewer at this shop: the units left
        # of today's pair allowance, and per stocked good the tag band a
        # classmate may buy inside (a tag outside it stays on the shelf for the
        # townsfolk). Lets the Row grey a shelf out instead of failing a tap.
        left = max(0, ROW_PAIR_UNITS_PER_DAY - traded.get(owner.id, 0))
        return {"left_today": 0 if owner.id == me.id else left,
                "per_day": ROW_PAIR_UNITS_PER_DAY,
                "bands": {l.good_id: list(_band_for(goings, l.good_id))
                          for l in rows if l.qty > 0}}

    out = []
    for p in players:
        rows = listings.get(p.id, [])
        own = owned.get(p.id, {})
        out.append({
            "player_id": str(p.id), "name": p.merchant_name,
            "shop_name": profile_svc.shop_name_of(p), "portrait": profile_svc.portrait_of(p),
            "rank": renown_svc.rank_brief(p.renown or 0),
            "house": profile_svc.house_view(teams.get(p.team_id)),
            "front": shopkit.front_of(own), "equipped": shopkit.equipped_ids(own),
            "me": p.id == me.id, "open": any(l.qty > 0 for l in rows),
            "renown": int(p.renown or 0),
            "shelves": [{"good_id": l.good_id, "name": T.GOODS[l.good_id].name,
                         "price": l.price, "qty": l.qty} for l in rows if l.qty > 0],
            "limits": limits(p, rows),
        })
    out.sort(key=lambda r: (not r["open"], -r["renown"], r["name"]))
    for r in out:
        r.pop("renown")
    return out


def _band_for(goings: dict, good_id: str) -> tuple[int, int]:
    info = goings.get(good_id)
    return row_band(int(info["going"]) if info else T.GOODS[good_id].anchor)


async def pair_units_today(db: AsyncSession, world: World, me: Player,
                           others: list[uuid.UUID] | None = None) -> dict[uuid.UUID, int]:
    """{classmate id: units that changed hands between the two of us today on
    Shop Row}, counting BOTH directions (so passing goods back and forth uses
    the same allowance)."""
    rows = (await db.execute(
        select(EconEvent.actor_player_id, EconEvent.payload).where(
            EconEvent.world_id == world.id, EconEvent.world_day == world.world_day,
            EconEvent.kind == "shop_visit_bought",
            or_(EconEvent.actor_player_id == me.id,
                EconEvent.actor_player_id.in_(others) if others is not None
                else EconEvent.actor_player_id.is_not(None))))).all()
    out: dict[uuid.UUID, int] = {}
    mine = str(me.id)
    for actor, payload in rows:
        p = payload or {}
        seller = p.get("seller_id")
        try:
            qty = int(p.get("qty") or 0)
            if actor == me.id and seller:
                other = uuid.UUID(str(seller))
            elif seller == mine:
                other = actor
            else:
                continue
        except (TypeError, ValueError):
            continue
        out[other] = out.get(other, 0) + qty
    return out


async def visit_buy(db: AsyncSession, world: World, buyer: Player, seller_id: str,
                    good_id: str, qty: int) -> dict:
    """Buy `qty` of `good_id` from a classmate's shelf at their tag. The buyer's
    row is already locked (it is the acting player); the seller's row and the
    listing are locked next, so two buyers cannot take the last unit.

    Shop Row moves coins straight from one student to another, so it is bounded
    three ways: the tag must be within `row_band` of the retail going price
    (no gifts dressed as a sale, in either direction), at most
    ROW_PAIR_UNITS_PER_DAY units a day change hands between the same two
    merchants, and a Shop Row sale does not count toward the seller's
    "take in N coppers" errand (services/errands.py)."""
    try:
        sid = uuid.UUID(str(seller_id))
    except ValueError:
        raise GameError("There is no such shop.")
    if sid == buyer.id:
        raise GameError("That is your own shop. Ring your own bell with the Rush instead.")
    if not isinstance(qty, int) or isinstance(qty, bool) or qty < 1 or qty > 1000:
        raise GameError("Choose how many to buy.")
    try:
        seller = await db.scalar(select(Player).where(
            Player.id == sid, Player.world_id == world.id).with_for_update())
        listing = None
        if seller is not None:
            listing = await db.scalar(select(ShopListing).where(
                ShopListing.world_id == world.id, ShopListing.player_id == sid,
                ShopListing.good_id == good_id).with_for_update())
    except DBAPIError:
        raise GameError("That shopkeeper is busy with another customer. Try again in a moment.")
    if seller is None or seller.is_npc or seller.is_visitor:
        raise GameError("There is no such shop.")
    if listing is None or listing.qty <= 0:
        raise GameError("That shelf is bare.")
    if qty > listing.qty:
        raise GameError(f"They only have {listing.qty} left.")
    price = int(listing.price)
    lo, hi = _band_for(await going_map(db, world), good_id)
    word = T.GOODS[good_id].name.lower()
    if price > hi:
        raise GameError(f"That tag is far over what the town pays for {word}. The Guild "
                        f"stamps a sale between classmates only up to {hi} coppers, so "
                        "this one waits for a lower tag.")
    if price < lo:
        raise GameError(f"That tag is far under what the town pays for {word}. The Guild "
                        f"stamps a sale between classmates only from {lo} coppers up, "
                        "so this one is left for the townsfolk.")
    # Both rows are locked, so nobody else can add to this pair's tally now.
    done = (await pair_units_today(db, world, buyer, [seller.id])).get(seller.id, 0)
    if done + qty > ROW_PAIR_UNITS_PER_DAY:
        left = max(0, ROW_PAIR_UNITS_PER_DAY - done)
        raise GameError(
            f"The Guild stamps at most {ROW_PAIR_UNITS_PER_DAY} units a day between the "
            "same two merchants, and you two "
            + (f"have {left} left today." if left else "have used today's. Try another "
               "shop, or come back tomorrow."))
    total = price * qty
    adjust_coins(buyer, -total)                       # raises if the buyer is short
    adjust_coins(seller, total)
    listing.qty -= qty
    listing.sold_total += qty
    await adjust_goods(db, world.id, buyer, good_id, qty)
    buyer.last_active_day = world.world_day
    seller_face = {"name": profile_svc.shop_name_of(seller),
                   "portrait": profile_svc.portrait_of(seller)}
    buyer_face = {"buyer": buyer.merchant_name, "buyer_portrait": profile_svc.portrait_of(buyer)}
    await emit(db, world, "shop_sale",
               {"good": good_id, "qty": qty, "price": price, "via": "visit", **buyer_face},
               actor=seller.id)
    await emit(db, world, "shop_visit_sale",
               {"good": good_id, "qty": qty, "price": price, "total": total, **buyer_face,
                "buyer_id": str(buyer.id), "seller": seller.merchant_name},
               actor=seller.id)
    # The buyer's side of the same deal, on the buyer's own log (the errand
    # "buy something on Shop Row" and the buyer's dawn read it).
    await emit(db, world, "shop_visit_bought",
               {"good": good_id, "qty": qty, "price": price, "total": total,
                "seller": seller.merchant_name, "seller_id": str(seller.id),
                "shop": seller_face["name"]},
               actor=buyer.id)
    inv = await get_inventory(db, world.id, buyer.id, good_id)
    return {"bought": {"good_id": good_id, "qty": qty, "price": price, "total": total},
            "coins": buyer.coins, "inventory_qty": inv.qty, "seller": seller_face,
            "shelf": {"good_id": good_id, "price": price, "qty": listing.qty}}


# -- rent (balance v3) --------------------------------------------------------------------
# A small fixed cost by shopfront tier, charged at every close whether or not
# the shop sold a thing: the fixed-cost lesson, in the dawn report every
# morning. Numbers and reasoning: template.SHOP_RENT, S/design/BALANCE.md.

def rent_of(front: str) -> int:
    return int(T.SHOP_RENT.get(front, T.SHOP_RENT["front_base"]))


def shuttered(world: World, player: Player) -> bool:
    """Nobody has been home for RENT_GRACE_DAYS: the landlord does not bill a
    shop with its shutters down (a student who is away for a week does not
    come back to an emptied purse)."""
    last = player.last_active_day if player.last_active_day is not None else 0
    return world.world_day - int(last) >= T.RENT_GRACE_DAYS


async def opened_shops(db: AsyncSession, world: World) -> set[uuid.UUID]:
    """Merchants who have ever put something on a shelf. Rent starts the day a
    shop first opens: a student who has not found the shop yet owes nothing."""
    return set((await db.scalars(select(ShopListing.player_id).where(
        ShopListing.world_id == world.id).distinct())).all())


async def charge_rent(db: AsyncSession, world: World) -> dict:
    """The daily close, after the overnight shoppers: every OPEN shop owes its
    front's rent (open = it has had goods on a shelf at some point and its
    keeper has been in within RENT_GRACE_DAYS). Runs under the close's locks (every human row is
    held), pays through the ledger helper and emits one `rent_paid` per
    merchant: {coins, due, front, short}. Rent never takes a purse below zero:
    a merchant who cannot cover it pays what is in the till and `short` says
    how much the landlord let go (no debt carries over)."""
    players = (await db.scalars(select(Player).where(
        Player.world_id == world.id, Player.is_npc.is_(False)))).all()
    if not players:
        return {"paid": 0, "merchants": 0}
    fronts: dict[uuid.UUID, str] = {}
    for pid, cid in (await db.execute(
            select(PlayerCosmetic.player_id, PlayerCosmetic.cosmetic_id).where(
                PlayerCosmetic.world_id == world.id,
                PlayerCosmetic.cosmetic_id.in_(shopkit.FRONT_ORDER[1:])))).all():
        if shopkit.FRONT_ORDER.index(cid) > shopkit.FRONT_ORDER.index(
                fronts.get(pid, "front_base")):
            fronts[pid] = cid
    opened = await opened_shops(db, world)
    total = merchants = 0
    for p in players:
        if p.id not in opened or shuttered(world, p):
            continue
        front = fronts.get(p.id, "front_base")
        due = rent_of(front)
        if due <= 0:
            continue
        paid = max(0, min(due, int(p.coins or 0)))
        if paid:
            adjust_coins(p, -paid)
        total += paid
        merchants += 1
        await emit(db, world, "rent_paid",
                   {"coins": paid, "due": due, "front": front, "short": due - paid},
                   actor=p.id)
    return {"paid": total, "merchants": merchants}


async def rent_line(db: AsyncSession, world: World, player: Player, day: int) -> dict | None:
    """What the landlord took at the close of `day`, for the dawn report:
    {"coins", "due", "front", "front_name", "short"} or None (no rent that
    night: shutters down, or a day from before rent existed)."""
    row = (await db.execute(
        select(EconEvent.payload).where(
            EconEvent.world_id == world.id, EconEvent.actor_player_id == player.id,
            EconEvent.world_day == day, EconEvent.kind == "rent_paid")
        .order_by(EconEvent.id.desc()).limit(1))).first()
    if row is None:
        return None
    p = row[0] or {}
    front = p.get("front") if p.get("front") in shopkit.FRONTS else "front_base"
    return {"coins": int(p.get("coins") or 0), "due": int(p.get("due") or 0),
            "front": front, "front_name": shopkit.FRONTS[front]["name"],
            "short": int(p.get("short") or 0)}
