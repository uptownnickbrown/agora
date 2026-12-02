"""Dressing the shop: the kit registry, ownership, slots and perks.

Every piece is painted on the shopfront (or carried by its owner) AND carries
a small perk that the Shop Rush and the overnight shoppers really use, so
decorating is a decision, not a skin. Ownership lives in `player_cosmetics`
(its `equipped` flag is the dressing); the two upgraded shopfronts are rows
there too, with ids `front_fine` and `front_grand`.

The four old boutique ids (and the earned keepsakes) keep working and appear
here as ordinary pieces. Prices live HERE (balance v3); `fun.COSMETICS` keeps
the four boutique names and mirrors their prices for the old route.
"""
from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from .. import template as T
from ..models import Player, PlayerCosmetic, World
from . import renown as renown_svc
from .common import GameError, adjust_coins, emit
from .fun import COSMETICS

# -- THE PRICE LADDER (balance v3) ---------------------------------------------------------
# Set against the income curve sim/income.py measures (about 350 coppers a day
# in week 1, 600-650 from week 2): at every rank there is something a day or
# three of income buys and something a week or two away, and the whole kit plus
# both fronts (about 33,700) costs more than an engaged student earns all term,
# so nobody runs out of things to want. S/design/BALANCE.md has the reasoning.
FRONTS: dict[str, dict] = {
    "front_base": {"name": "Humble Front", "price": 0, "rank": "peddler",
                   "slots": 0, "walk_ins": 0, "rent": T.SHOP_RENT["front_base"],
                   "blurb": "Plank door, one good window and a lot of promise."},
    "front_fine": {"name": "Fine Front", "price": 1800, "rank": "hawker",
                   "slots": 1, "walk_ins": 1, "rent": T.SHOP_RENT["front_fine"],
                   "blurb": "Fresh paint, a proper cornice and room for one more piece."},
    "front_grand": {"name": "Grand Front", "price": 7500, "rank": "shopkeeper",
                    "slots": 2, "walk_ins": 2, "rent": T.SHOP_RENT["front_grand"],
                    "blurb": "Carved stone and brass. The whole street looks up."},
}
FRONT_ORDER = ("front_base", "front_fine", "front_grand")

# Dressing slots by rank: one table, kept on the rank ladder itself.
RANK_SLOTS = {r.id: r.slots for r in renown_svc.RANKS}

PERK_ZERO = {"walk_ins": 0, "patience": 0, "duration": 0, "tip_pct": 0, "streak_start": 3,
             "overnight_pct": 0, "charm": 0, "flush": 0, "stretch_pct": 0, "regulars": 0,
             "caravan": 0, "forecast": False}

# The most any dressing can add, however many spots are open (Magnate's eight
# plus the Grand Front's two is ten pieces, one per spot). `perks_of` clamps to
# these, so the rush and the overnight shoppers never see more. With the base
# rush of 10 customers and its hard ceiling of 18 this is, at the very most:
# 8 more walk-ins, 2 big spenders, 3 regulars and 2 caravan traders dealt into
# at most 18 customers; 8 seconds more patience; 15 seconds on the clock;
# shoppers stretching 6% further; tips of 25%; 40% more overnight shoppers who
# see the tag 8% cheaper than it is.
PERK_CAPS = {"walk_ins": 8, "flush": 2, "regulars": 3, "caravan": 2, "patience": 8,
             "duration": 15, "stretch_pct": 6, "tip_pct": T.RETAIL["tip_pct_cap"],
             "overnight_pct": 40, "charm": 8}
STREAK_START_FLOOR = 2

_PERK_TEXT = {
    "walk_ins": "+{v} walk-ins every rush",
    "flush": "+{v} big spender every rush",
    "patience": "customers wait {v} seconds longer",
    "duration": "+{v} seconds on the rush clock",
    "stretch_pct": "shoppers stretch {v}% further",
    "streak_start": "streaks earn stars from {v} sales",
    "forecast": "shows tomorrow's mood in town",
    "regulars": "+{v} returning regular every rush",
    "tip_pct": "happy customers tip {v}%",
    "overnight_pct": "+{v}% more sales overnight",
    "charm": "looks {v}% cheaper to overnight shoppers",
    "caravan": "+{v} caravan trader every rush",
}


def _p(pid, name, slot, perk_kind, perk_value, *, price=None, rank=None, layer=None,
       icon=None, where="front", place=None, earned_by=None, earn_hint=None, blurb=""):
    return {"id": pid, "name": name, "slot": slot, "layer": layer or pid, "icon": icon,
            "where": where, "place": place, "price": price, "earned_by": earned_by,
            "earn_hint": earn_hint, "rank": rank,
            "perk": {"kind": perk_kind, "value": perk_value}, "blurb": blurb}


_BOUTIQUE = COSMETICS["boutique"]
_EARNED = {c["id"]: (ach, c["name"]) for ach, c in COSMETICS["earned"].items()}

# Every painting in frontend/public/assets/shopkit/ has an entry (the test
# suite checks the folder against this table). `where` says where it is seen:
# "front" pieces hang on the shopfront (kit.json places them), "counter" pieces
# sit inside on the counter scene, "lane" pieces are the owner's stall in the
# Market lanes, "owner" pieces are keepsakes the merchant wears. One piece per
# `slot`; a dearer piece in the same slot is the upgrade.
PIECES: dict[str, dict] = {
    p["id"]: p for p in [
        # COPPERS ARE THE GATE. A rank is asked for only on the showpieces, and
        # only a rank an engaged student holds well before the price is in reach,
        # so the thing between a student and the next piece is saving for it.
        # -- week 1 (a day of play earns about 350) ----------------------------------------
        _p("basket", "Wicker Bread Basket", "counter", "stretch_pct", 2, price=90,
           where="counter",
           blurb="A heaped basket on the counter makes a firm price sound fair."),
        _p("sign_plain", "Painted Sign", "sign", "charm", 2, price=120,
           blurb="Your name over the door. Shoppers trust a shop with a name."),
        _p("doormat", "Wheat-Sheaf Doormat", "step", "regulars", 1, price=160,
           blurb="A regular who remembers you pops in every day."),
        _p("easel", "Chalkboard Easel", "pavement_left", "walk_ins", 1, price=200,
           blurb="Today's specials in chalk. One more passer-by stops to read."),
        _p("stall_terracotta", "Terracotta Market Stall", "stall", "overnight_pct", 5,
           price=220, where="lane",
           blurb="A proper canopy in the lane. People ask where your shop is."),
        _p("awning_striped", _BOUTIQUE["awning_striped"]["name"], "awning", "walk_ins", 2,
           price=280, layer="awning_terracotta", icon="cosmetics/awning_striped",
           blurb="Stripes catch the eye from the far end of the street."),
        _p("window_box", "Geranium Window Box", "sill", "stretch_pct", 3, price=300,
           blurb="Pretty enough that shoppers forgive a few coppers."),
        _p("lantern", "Brass Lantern", "doorside", "duration", 10, price=360,
           blurb="Ten more seconds of light, and trade."),
        # -- week 2 (a day earns about 600): a day or so each ---------------------------
        _p("stall_green", "Green Market Stall", "stall", "overnight_pct", 5, price=350, where="lane", blurb="The same stall under a forest canopy."),
        _p("stall_blue", "Slate Market Stall", "stall", "overnight_pct", 5, price=350, where="lane", blurb="Harbour blue over the counter."),
        _p("awning_green", "Green Awning", "awning", "walk_ins", 2, price=400,
           blurb="Forest stripes. The same pull, a calmer look."),
        _p("awning_blue", "Slate Awning", "awning", "walk_ins", 2, price=400,
           blurb="Harbour blue and cream."),
        _p("shelf", "Stockroom Shelf", "wall", "overnight_pct", 10, price=480,
           where="counter", blurb="Three more shelves of goods on show after dark."),
        _p("bench", "Customers' Bench", "pavement", "patience", 4, price=520,
           blurb="Somewhere to sit while they make up their minds."),
        _p("bunting", "Festival Bunting", "eaves", "streak_start", 2, price=640,
           blurb="Pennants make a crowd feel like a party. Stars come sooner."),
        _p("cat", "Biscuit the Shop Cat", "pet", "patience", 3, price=720,
           blurb="Nobody walks out while the cat is being stroked."),
        _p("weather_vane", "Pigeon Weather Vane", "roof", "forecast", True, price=850, blurb="Points toward tomorrow's mood in town."),
        # -- weeks 2-3: two days of income apiece (the showpieces want Hawker) ------------
        _p("olive_tree", "Olive Tree", "corner", "tip_pct", 8, price=1000,
           blurb="Cheerful customers leave a little extra."),
        _p("display_stand", "Pavement Display Stand", "pavement", "overnight_pct", 15,
           price=1150,
           blurb="Goods on show sell while you sleep."),
        _p("scales", "Gilded Merchant's Scales", "counter", "charm", 6, price=1250,
           rank="hawker", where="counter",
           blurb="Honest weights in plain view. Shoppers trust the tag."),
        _p("sign_gilt", _BOUTIQUE["sign_gilt"]["name"], "sign", "flush", 1,
           price=1400, rank="hawker", icon="cosmetics/sign_gilt",
           blurb="Gold leaf draws a big spender every rush."),
        _p("awning_gold", "Gilded Awning", "awning", "walk_ins", 3, price=1600,
           rank="hawker", blurb="Gold stripes. Three more people wander in."),
        # -- weeks 3-5: most of a week's income (Shopkeeper) -------------------------------
        _p("cart", "Old Tam's Supplier Cart", "yard", "caravan", 1, price=2000, rank="shopkeeper",
           blurb="The caravans park here. One more big buyer every rush."),
        _p("stall_gold", "Gilded Market Stall", "stall", "overnight_pct", 12, price=2400,
           rank="shopkeeper", where="lane",
           blurb="The stall the whole lane notices. They follow it home to your shop."),
        _p("fountain_small", _BOUTIQUE["fountain_small"]["name"], "yard", "walk_ins", 3,
           price=3000, rank="shopkeeper", layer="fountain", icon="cosmetics/fountain_small",
           blurb="Water music and a place to rest. Three more walk-ins."),
        # -- the late game: a week of saving (Trader) ---------------------------------------
        _p("peacock", _BOUTIQUE["peacock"]["name"], "pet", "tip_pct", 15,
           price=4200, rank="trader", layer="peacock", icon="cosmetics/peacock",
           blurb="Customers adore it and pay for the privilege."),
        # -- the finale: the last thing on the ladder (Trader) --------------------------------
        # Week 7 had nothing left to want: by day 46 the median seeded purse was
        # 4,430 and half the class could afford everything (BALANCE.md section 9).
        # At 6,500 a quarter of that class can buy it on day 46 and the median
        # student is two or three good days short, which is the week that is left.
        # A keepsake (drawn from `icon`, like the earned ones), so it needs no
        # shopfront layer.
        _p("lamp_keeper", "Keeper's Brass Lantern", "lamp", "regulars", 1, price=6500,
           rank="trader", layer=None, where="owner", icon="ui/icon_lighthouse",
           blurb="A harbour keeper's lantern for the counter. People find their way back "
                 "to a shop with a light in it: one more regular every rush."),
        # -- Earned, never sold ------------------------------------------------------------
        _p("trophy_shelf", "Trophy Shelf", "wall", "regulars", 2, where="counter",
           earned_by="prestige:1", earn_hint="Earn your first prestige star",
           blurb="Three brass cups on the wall. People come back to a shop like that."),
        _p("hat_wayfarer", _EARNED["hat_wayfarer"][1], "hat", "patience", 2, layer=None,
           where="owner", icon="cosmetics/hat_wayfarer", earned_by="traveling_merchant",
           blurb="Earned on the road. Customers wait a little longer for a well-travelled face."),
        _p("rod_gilded", _EARNED["rod_gilded"][1], "rod", "tip_pct", 5, layer=None,
           where="owner", icon="cosmetics/rod_gilded", earned_by="master_angler",
           blurb="A master angler's keepsake. Tips come easier."),
        _p("cloak_royal", _EARNED["cloak_royal"][1], "cloak", "stretch_pct", 2, layer=None,
           where="owner", icon="cosmetics/cloak_royal", earned_by="monopolist",
           blurb="A cloak that makes a firm price sound reasonable."),
        _p("quill_sage", _EARNED["quill_sage"][1], "quill", "duration", 5, layer=None,
           where="owner", icon="cosmetics/quill_sage", earned_by="puzzle_week",
           blurb="Tally faster. Five more seconds on the clock."),
        # Market Wars (services/tournament.py hands it to the winning house at
        # the final bell). It has no shopfront layer yet, so the frontend draws
        # it from `icon` like the keepsakes; the perk works either way.
        _p("banner_wars", "Market Wars Banner", "banner", "regulars", 1, layer=None,
           icon="ui/icon_banner", earned_by="market_wars_champion",
           earn_hint="Win Market Wars with your house",
           blurb="The champions' colours over the door. The town remembers who won."),
    ]
}

# Which painting in assets/shopkit/ each piece hangs (its `layer`), for the
# registry-covers-the-folder test and for anyone who needs the file.
PAINTINGS = {p["layer"]: pid for pid, p in PIECES.items() if p["layer"]}


def register_piece(pid: str, name: str, slot: str, perk_kind: str, perk_value, **kw) -> dict:
    """Add a piece to the registry at import time (another slice's earned
    piece: a house banner, an honour). The perk must be one of the kinds the
    rush and the night already honour, so the caps above still bound it."""
    if perk_kind not in _PERK_TEXT:
        raise ValueError(f"unknown perk kind {perk_kind!r}")
    PIECES[pid] = _p(pid, name, slot, perk_kind, perk_value, **kw)
    if PIECES[pid]["layer"]:
        PAINTINGS[PIECES[pid]["layer"]] = pid
    return PIECES[pid]


def perk_text(piece: dict) -> str:
    kind, value = piece["perk"]["kind"], piece["perk"]["value"]
    return _PERK_TEXT[kind].format(v=value)


def rank_index(rank_id: str) -> int:
    return [r.id for r in renown_svc.RANKS].index(rank_id)


def _rank_name(rank_id: str) -> str:
    return next(r.name for r in renown_svc.RANKS if r.id == rank_id)


# -- ownership -------------------------------------------------------------------------

async def owned_rows(db: AsyncSession, player: Player) -> dict[str, PlayerCosmetic]:
    rows = (await db.scalars(select(PlayerCosmetic).where(
        PlayerCosmetic.player_id == player.id))).all()
    return {r.cosmetic_id: r for r in rows}


def front_of(owned: dict[str, PlayerCosmetic] | set[str]) -> str:
    """The best shopfront owned (tiers only ever go up)."""
    for fid in reversed(FRONT_ORDER):
        if fid in owned:
            return fid
    return "front_base"


def equipped_ids(owned: dict[str, PlayerCosmetic]) -> list[str]:
    return [pid for pid in PIECES if pid in owned and owned[pid].equipped]


def slots_of(player: Player, front: str, equipped: list[str]) -> dict:
    rank = renown_svc.rank_of(int(player.renown or 0))
    return {"open": RANK_SLOTS[rank.id] + FRONTS[front]["slots"], "used": len(equipped)}


def perks_of(equipped: list[str], front: str = "front_base") -> dict:
    """What the dressing adds, clamped to PERK_CAPS (the stated maximum)."""
    out = dict(PERK_ZERO)
    out["walk_ins"] += FRONTS[front]["walk_ins"]
    for pid in equipped:
        perk = PIECES[pid]["perk"]
        kind, value = perk["kind"], perk["value"]
        if kind == "forecast":
            out["forecast"] = True
        elif kind == "streak_start":
            out["streak_start"] = max(STREAK_START_FLOOR, min(out["streak_start"], value))
        else:
            out[kind] += value
    for kind, cap in PERK_CAPS.items():
        out[kind] = min(out[kind], cap)
    return out


def list_price(owned: dict | set | list) -> int:
    """What a wardrobe cost at the Boutique: every bought piece and every
    front tier owned, at list price (earned pieces cost nothing). This is the
    shop's line in net worth, so dressing the shop never drops anyone down the
    standings."""
    total = 0
    for cid in owned:
        if cid in FRONTS:
            total += int(FRONTS[cid]["price"])
        elif cid in PIECES and not PIECES[cid]["earned_by"]:
            total += int(PIECES[cid]["price"] or 0)
    return total


async def dressing(db: AsyncSession, player: Player) -> dict:
    """{"front", "equipped", "perks", "slots"} for a player (pure read)."""
    owned = await owned_rows(db, player)
    front = front_of(owned)
    eq = equipped_ids(owned)
    return {"front": front, "equipped": eq, "perks": perks_of(eq, front),
            "slots": slots_of(player, front, eq)}


# -- views -------------------------------------------------------------------------------

def _locked(player: Player, piece: dict, owned: bool) -> str | None:
    if owned:
        return None
    if piece["earned_by"]:
        return piece.get("earn_hint") or "Earned, not bought"
    need = piece["rank"]
    if need and rank_index(renown_svc.rank_of(int(player.renown or 0)).id) < rank_index(need):
        return f"Needs rank {_rank_name(need)}"
    return None


async def kit_view(db: AsyncSession, player: Player) -> dict:
    owned = await owned_rows(db, player)
    front = front_of(owned)
    eq = equipped_ids(owned)
    pieces = []
    for pid, p in PIECES.items():
        is_owned = pid in owned
        pieces.append({
            "id": pid, "name": p["name"], "slot": p["slot"], "layer": p["layer"],
            "icon": p["icon"], "where": p["where"], "place": p["place"],
            "price": p["price"], "earned_by": p["earned_by"],
            "earn_hint": p.get("earn_hint"), "rank": p["rank"],
            "perk": p["perk"], "perk_text": perk_text(p), "blurb": p["blurb"],
            "owned": is_owned, "equipped": pid in eq,
            "affordable": p["price"] is not None and player.coins >= p["price"],
            "locked": _locked(player, p, is_owned),
        })
    rank_id = renown_svc.rank_of(int(player.renown or 0)).id
    fronts = []
    for fid in FRONT_ORDER:
        f = FRONTS[fid]
        has = fid == "front_base" or fid in owned
        locked = None
        if not has and rank_index(rank_id) < rank_index(f["rank"]):
            locked = f"Needs rank {_rank_name(f['rank'])}"
        bits = []
        if f["slots"]:
            bits.append(f"+{f['slots']} dressing slot" + ("s" if f["slots"] > 1 else ""))
        if f["walk_ins"]:
            bits.append(f"+{f['walk_ins']} walk-in" + ("s" if f["walk_ins"] > 1 else ""))
        fronts.append({"id": fid, "name": f["name"], "price": f["price"], "rank": f["rank"],
                       "rent": f["rent"],
                       "owned": has, "current": fid == front, "locked": locked,
                       "affordable": player.coins >= f["price"],
                       "perk_text": ", ".join(bits) or "where everyone starts",
                       "blurb": f["blurb"]})
    return {"pieces": pieces, "slots": slots_of(player, front, eq), "front": front,
            "fronts": fronts, "equipped": eq, "perks": perks_of(eq, front),
            "perk_caps": dict(PERK_CAPS), "rent": FRONTS[front]["rent"]}


# -- actions -----------------------------------------------------------------------------

async def buy(db: AsyncSession, world: World, player: Player, piece_id: str) -> dict:
    piece = PIECES.get(piece_id)
    if piece is None:
        raise GameError("the Boutique does not stock that")
    if piece["earned_by"]:
        raise GameError("That one cannot be bought. It is earned.")
    owned = await owned_rows(db, player)
    if piece_id in owned:
        raise GameError("you already own that")
    reason = _locked(player, piece, False)
    if reason:
        raise GameError(f"{reason} first.")
    price = int(piece["price"])
    adjust_coins(player, -price)      # the coin sink doing its quiet work
    row = PlayerCosmetic(world_id=world.id, player_id=player.id, cosmetic_id=piece_id,
                         equipped=False)
    db.add(row)
    owned[piece_id] = row
    front = front_of(owned)
    eq = equipped_ids(owned)
    auto = False
    clash = [e for e in eq if PIECES[e]["slot"] == piece["slot"]]
    if not clash and len(eq) < slots_of(player, front, eq)["open"]:
        row.equipped = True
        auto = True
    player.last_active_day = world.world_day
    await emit(db, world, "cosmetic_bought", {"id": piece_id, "price": price},
               actor=player.id)
    await emit(db, world, "kit_bought", {"id": piece_id, "price": price, "equipped": auto},
               actor=player.id)
    return {"bought": piece_id, "coins": player.coins, "auto_equipped": auto}


async def equip(db: AsyncSession, world: World, player: Player, piece_id: str,
                on: bool) -> dict:
    piece = PIECES.get(piece_id)
    if piece is None:
        raise GameError("That is not in your kit.")
    owned = await owned_rows(db, player)
    row = owned.get(piece_id)
    if row is None:
        raise GameError("You do not own that yet.")
    front = front_of(owned)
    eq = equipped_ids(owned)
    swapped = None
    if on and not row.equipped:
        clash = [e for e in eq if PIECES[e]["slot"] == piece["slot"] and e != piece_id]
        if clash:
            owned[clash[0]].equipped = False
            swapped = clash[0]
            eq = [e for e in eq if e != clash[0]]
        if len(eq) >= slots_of(player, front, eq)["open"]:
            if swapped:                    # undo: the refusal must not half-apply
                owned[swapped].equipped = True
            raise GameError("All your dressing slots are full. Take something down first.")
        row.equipped = True
    elif not on and row.equipped:
        row.equipped = False
    else:
        return {"swapped": None, "changed": False}
    player.last_active_day = world.world_day
    await emit(db, world, "kit_equipped", {"id": piece_id, "on": bool(on), "swapped": swapped},
               actor=player.id)
    return {"swapped": swapped, "changed": True}


async def buy_front(db: AsyncSession, world: World, player: Player, front_id: str) -> dict:
    f = FRONTS.get(front_id)
    if f is None:
        raise GameError("There is no such shopfront.")
    owned = await owned_rows(db, player)
    if front_id == "front_base" or front_id in owned:
        raise GameError("You already own that front.")
    rank_id = renown_svc.rank_of(int(player.renown or 0)).id
    if rank_index(rank_id) < rank_index(f["rank"]):
        raise GameError(f"Needs rank {_rank_name(f['rank'])} first.")
    adjust_coins(player, -f["price"])
    db.add(PlayerCosmetic(world_id=world.id, player_id=player.id, cosmetic_id=front_id,
                          equipped=True))
    player.last_active_day = world.world_day
    await emit(db, world, "kit_bought", {"id": front_id, "price": f["price"], "front": True},
               actor=player.id)
    return {"bought": front_id, "coins": player.coins}


async def grant_piece(db: AsyncSession, world: World, player: Player, piece_id: str,
                      reason: str) -> dict | None:
    """Hand a player an EARNED piece (a keepsake, the Trophy Shelf, a house
    banner). Nothing is charged. Hangs it straight away when its slot and a
    dressing spot are free. Returns None when the player already has it."""
    piece = PIECES.get(piece_id)
    if piece is None or player.is_npc:
        return None
    owned = await owned_rows(db, player)
    if piece_id in owned:
        return None
    row = PlayerCosmetic(world_id=world.id, player_id=player.id, cosmetic_id=piece_id,
                         equipped=False)
    db.add(row)
    owned[piece_id] = row
    front = front_of(owned)
    eq = equipped_ids(owned)
    clash = [e for e in eq if PIECES[e]["slot"] == piece["slot"]]
    if not clash and len(eq) < slots_of(player, front, eq)["open"]:
        row.equipped = True
    await emit(db, world, "kit_earned",
               {"id": piece_id, "name": piece["name"], "reason": reason,
                "equipped": bool(row.equipped)}, actor=player.id)
    return {"id": piece_id, "name": piece["name"], "equipped": bool(row.equipped)}


# -- seeds and the dev kit: a believable kit without a shopping trip -------------------------

# Hung first when there is room: the pieces that read from across the street.
SHOWCASE = ("awning_gold", "sign_gilt", "bunting", "lantern", "window_box", "olive_tree",
            "weather_vane", "display_stand", "fountain_small", "peacock", "cat", "doormat",
            "cart", "scales", "stall_gold", "shelf", "awning_striped", "sign_plain",
            "awning_green", "awning_blue", "easel", "bench", "basket", "stall_terracotta",
            "stall_green", "stall_blue")


# What a middling student has put into the shop (fronts and kit, not works) by
# a given day: about 150 coppers a day of play (sim/income.py; BALANCE.md).
# Seeds and the demo visitor dress a life to this budget so a furnished shop
# looks like one that was paid for out of the income curve.
SEED_SPEND_PER_DAY = 150


def seed_budget(world_day: int, keen: float = 1.0) -> int:
    """Coppers a student who has played `world_day` days has spent on the
    shop; `keen` is how much of a shop person they are (about 0.4 to 1.6)."""
    return max(0, round(SEED_SPEND_PER_DAY * max(0, int(world_day)) * keen))


def front_cost(front: str) -> int:
    """What it cost to climb to `front` (every tier on the way)."""
    if front not in FRONTS:
        return 0
    return sum(int(FRONTS[f]["price"]) for f in FRONT_ORDER[:FRONT_ORDER.index(front) + 1])


def best_front_for(player: Player, budget: int | None = None) -> str:
    """The grandest front the player's rank allows and, when a `budget` is
    given, that it pays for with at least a third left over for kit (nobody
    buys the Grand Front and then stands in a bare doorway)."""
    rank_id = renown_svc.rank_of(int(player.renown or 0)).id
    best = "front_base"
    for fid in FRONT_ORDER:
        if rank_index(rank_id) < rank_index(FRONTS[fid]["rank"]):
            break
        if budget is not None and front_cost(fid) * 1.5 > budget:
            break
        best = fid
    return best


async def outfit(db: AsyncSession, world: World, player: Player, *,
                 own: list[str] | None = None, hang: list[str] | None = None,
                 front: str | None = None, rng=None, fill: float = 1.0,
                 budget: int | None = None) -> dict:
    """Give a player kit and hang it, for seeds, the demo visitor and dev
    presets. Nothing is charged: this dresses a life that is meant to look
    already lived, it is not a purchase.

    `own` lists pieces to own (default: what the player's rank could have
    bought, in SHOWCASE order, shuffled a little by `rng`); `hang` lists the
    ones to equip, in order of preference (default: the owned ones). Slot rules
    are the real ones: one piece per slot, never more than the open slots.
    `fill` (0..1) leaves some slots empty so a street of shops is not uniform.
    `budget` (coppers; see `seed_budget`) makes the default wardrobe one the
    merchant could have paid for: the front comes out of it first (when
    `front` is not named) and each piece hung must fit in what is left.
    Safe to call again; pieces already owned are kept."""
    owned = await owned_rows(db, player)
    rank_id = renown_svc.rank_of(int(player.renown or 0)).id
    if front is None and budget is not None:
        front = best_front_for(player, budget)
        if FRONT_ORDER.index(front) < FRONT_ORDER.index(front_of(owned)):
            front = front_of(owned)
    front = front or front_of(owned)
    if front not in FRONTS:
        front = "front_base"
    left = None if budget is None else max(0, int(budget) - front_cost(front))
    for fid in FRONT_ORDER[1:FRONT_ORDER.index(front) + 1]:
        if fid not in owned:
            row = PlayerCosmetic(world_id=world.id, player_id=player.id, cosmetic_id=fid,
                                 equipped=True)
            db.add(row)
            owned[fid] = row
    if own is None:
        own = [pid for pid in SHOWCASE
               if not PIECES[pid]["earned_by"]
               and rank_index(rank_id) >= rank_index(PIECES[pid]["rank"] or "peddler")]
        if rng is not None:
            # keep the eye-catchers likely, but not the same on every door
            own = sorted(own, key=lambda pid: SHOWCASE.index(pid) + rng.uniform(0, 6))
    own = [pid for pid in own if pid in PIECES]
    wanted = [pid for pid in (hang if hang is not None else own) if pid in PIECES]
    eq = equipped_ids(owned)
    room = slots_of(player, front, eq)["open"]
    if hang is None:
        room = max(1, round(room * fill)) if own else room
        own_hung: list[str] = []
        taken = {PIECES[e]["slot"] for e in eq}
        # Two passes when there is a budget: the first keeps any one piece to
        # twice an even share of what is left (so the eye-catcher does not
        # leave the other spots bare), the second fills what is still empty
        # with anything the remainder pays for. Both keep back the price of the
        # cheapest piece for every other spot still empty, so a budget that
        # could have dressed the whole window never leaves the last slot bare.
        cheapest = min((int(PIECES[pid]["price"] or 0) for pid in own), default=0)
        for even in ((True, False) if left is not None else (False,)):
            for pid in own:
                if len(eq) + len(own_hung) >= room:
                    break
                if pid in own_hung or PIECES[pid]["slot"] in taken:
                    continue
                if left is not None and pid not in owned:
                    spots = max(1, room - len(eq) - len(own_hung))
                    price = int(PIECES[pid]["price"] or 0)
                    fits = min(spots, left // cheapest) if cheapest else 1
                    spare = left - cheapest * max(0, fits - 1)
                    if price > (min(spare, 2 * left // spots) if even else spare):
                        continue             # could not have paid for it yet
                    left -= price
                taken.add(PIECES[pid]["slot"])
                own_hung.append(pid)
        # a seeded class owns what it hangs (a wardrobe of spares is the tycoon's job)
        own, wanted = own_hung, own_hung
    for pid in own:
        if pid not in owned:
            row = PlayerCosmetic(world_id=world.id, player_id=player.id, cosmetic_id=pid,
                                 equipped=False)
            db.add(row)
            owned[pid] = row
    taken = {PIECES[e]["slot"] for e in eq}
    for pid in wanted:
        row = owned.get(pid)
        if row is None or row.equipped:
            continue
        if len(eq) >= room or PIECES[pid]["slot"] in taken:
            continue
        row.equipped = True
        eq.append(pid)
        taken.add(PIECES[pid]["slot"])
    await db.flush()
    eq = equipped_ids(owned)
    return {"front": front, "owned": [pid for pid in PIECES if pid in owned], "equipped": eq,
            "slots": slots_of(player, front, eq)}
