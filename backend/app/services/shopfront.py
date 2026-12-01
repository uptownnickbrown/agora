"""Read models and Shop Row purchases for the shop screens.

`front_view` is everything the shop screen needs in one call; `row_view` is
Shop Row (classmates' shops); `visit_buy` is a classmate buying from another's
shelf at the posted tag, moving coins and goods through the ledger.
"""
from __future__ import annotations

import uuid

from sqlalchemy import select
from sqlalchemy.exc import DBAPIError
from sqlalchemy.ext.asyncio import AsyncSession

from .. import template as T
from ..models import EconEvent, Inventory, Player, PlayerCosmetic, ShopListing, World
from . import profile as profile_svc
from . import renown as renown_svc
from . import rush as rush_svc
from . import shopkit
from .common import GameError, adjust_coins, adjust_goods, emit, get_inventory
from .shops import going_map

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
        })
    out.sort(key=lambda r: (not r["open"], -r["renown"], r["name"]))
    for r in out:
        r.pop("renown")
    return out


async def visit_buy(db: AsyncSession, world: World, buyer: Player, seller_id: str,
                    good_id: str, qty: int) -> dict:
    """Buy `qty` of `good_id` from a classmate's shelf at their tag. The buyer's
    row is already locked (it is the acting player); the seller's row and the
    listing are locked next, so two buyers cannot take the last unit."""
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
                "seller": seller.merchant_name}, actor=seller.id)
    # The buyer's side of the same deal, on the buyer's own log (the errand
    # "buy something on Shop Row" and the buyer's dawn read it).
    await emit(db, world, "shop_visit_bought",
               {"good": good_id, "qty": qty, "price": price, "total": total,
                "seller": seller.merchant_name, "shop": seller_face["name"]},
               actor=buyer.id)
    inv = await get_inventory(db, world.id, buyer.id, good_id)
    return {"bought": {"good_id": good_id, "qty": qty, "price": price, "total": total},
            "coins": buyer.coins, "inventory_qty": inv.qty, "seller": seller_face,
            "shelf": {"good_id": good_id, "price": price, "qty": listing.qty}}
