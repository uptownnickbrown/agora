"""Dressing the shop: the kit registry, ownership, slots and perks.

Every piece is painted on the shopfront (or carried by its owner) AND carries
a small perk that the Shop Rush and the overnight shoppers really use, so
decorating is a decision, not a skin. Ownership lives in `player_cosmetics`
(its `equipped` flag is the dressing); the two upgraded shopfronts are rows
there too, with ids `front_fine` and `front_grand`.

The four old boutique ids (and the earned keepsakes) keep working and appear
here as ordinary pieces; their prices still come from `fun.COSMETICS`.
"""
from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from ..models import Player, PlayerCosmetic, World
from . import renown as renown_svc
from .common import GameError, adjust_coins, emit
from .fun import COSMETICS

FRONTS: dict[str, dict] = {
    "front_base": {"name": "Humble Front", "price": 0, "rank": "peddler",
                   "slots": 0, "walk_ins": 0,
                   "blurb": "Plank door, one good window and a lot of promise."},
    "front_fine": {"name": "Fine Front", "price": 600, "rank": "shopkeeper",
                   "slots": 1, "walk_ins": 1,
                   "blurb": "Fresh paint, a proper cornice and room for one more piece."},
    "front_grand": {"name": "Grand Front", "price": 2500, "rank": "merchant",
                    "slots": 2, "walk_ins": 2,
                    "blurb": "Carved stone and brass. The whole street looks up."},
}
FRONT_ORDER = ("front_base", "front_fine", "front_grand")

# Dressing slots by rank: one table, kept on the rank ladder itself.
RANK_SLOTS = {r.id: r.slots for r in renown_svc.RANKS}

PERK_ZERO = {"walk_ins": 0, "patience": 0, "duration": 0, "tip_pct": 0, "streak_start": 3,
             "overnight_pct": 0, "charm": 0, "flush": 0, "stretch_pct": 0, "regulars": 0,
             "caravan": 0, "forecast": False}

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
       icon=None, where="front", place=None, earned_by=None, blurb=""):
    return {"id": pid, "name": name, "slot": slot, "layer": layer or pid, "icon": icon,
            "where": where, "place": place, "price": price, "earned_by": earned_by,
            "rank": rank, "perk": {"kind": perk_kind, "value": perk_value}, "blurb": blurb}


_BOUTIQUE = COSMETICS["boutique"]
_EARNED = {c["id"]: (ach, c["name"]) for ach, c in COSMETICS["earned"].items()}

PIECES: dict[str, dict] = {
    p["id"]: p for p in [
        _p("awning_striped", _BOUTIQUE["awning_striped"]["name"], "awning", "walk_ins", 2,
           price=_BOUTIQUE["awning_striped"]["price"], layer="awning_terracotta",
           icon="cosmetics/awning_striped",
           blurb="Stripes catch the eye from the far end of the street."),
        _p("awning_green", "Green Awning", "awning", "walk_ins", 2, price=140, rank="hawker",
           blurb="Forest stripes. The same pull, a calmer look."),
        _p("awning_blue", "Slate Awning", "awning", "walk_ins", 2, price=140, rank="hawker",
           blurb="Harbour blue and cream."),
        _p("awning_gold", "Gilded Awning", "awning", "walk_ins", 3, price=320, rank="shopkeeper",
           blurb="Gold stripes. Three more people wander in."),
        _p("bunting", "Festival Bunting", "eaves", "streak_start", 2, price=180, rank="hawker",
           blurb="Pennants make a crowd feel like a party. Stars come sooner."),
        _p("sign_plain", "Painted Sign", "sign", "charm", 2, price=60,
           blurb="Your name over the door. Shoppers trust a shop with a name."),
        _p("sign_gilt", _BOUTIQUE["sign_gilt"]["name"], "sign", "flush", 1,
           price=_BOUTIQUE["sign_gilt"]["price"], icon="cosmetics/sign_gilt",
           blurb="Gold leaf draws a big spender every rush."),
        _p("lantern", "Brass Lantern", "doorside", "duration", 10, price=120,
           blurb="Ten more seconds of light, and trade."),
        _p("window_box", "Geranium Window Box", "sill", "stretch_pct", 3, price=100,
           blurb="Pretty enough that shoppers forgive a few coppers."),
        _p("doormat", "Wheat-Sheaf Doormat", "step", "regulars", 1, price=60,
           blurb="A regular who remembers you pops in every day."),
        _p("cat", "Biscuit the Shop Cat", "pet", "patience", 3, price=200, rank="hawker",
           blurb="Nobody walks out while the cat is being stroked."),
        _p("olive_tree", "Olive Tree", "corner", "tip_pct", 8, price=260, rank="shopkeeper",
           blurb="Cheerful customers leave a little extra."),
        _p("weather_vane", "Pigeon Weather Vane", "roof", "forecast", True, price=220,
           rank="hawker", blurb="Points toward tomorrow's mood in town."),
        _p("display_stand", "Pavement Display Stand", "pavement", "overnight_pct", 15,
           price=240, rank="shopkeeper",
           blurb="Goods on show sell while you sleep."),
        _p("bench", "Customers' Bench", "pavement", "patience", 4, price=150, rank="hawker",
           blurb="Somewhere to sit while they make up their minds."),
        _p("easel", "Chalkboard Easel", "pavement_left", "walk_ins", 1, price=90,
           blurb="Today's specials in chalk. One more passer-by stops to read."),
        _p("cart", "Old Tam's Supplier Cart", "yard", "caravan", 1, price=350, rank="shopkeeper",
           blurb="The caravans park here. One more big buyer every rush."),
        _p("fountain_small", _BOUTIQUE["fountain_small"]["name"], "yard", "walk_ins", 3,
           price=_BOUTIQUE["fountain_small"]["price"], layer=None,
           icon="cosmetics/fountain_small",
           place={"x": 0.86, "y": 0.985, "w": 0.30, "anchor": "bottom", "z": 9},
           blurb="Water music and a place to rest. Three more walk-ins."),
        _p("peacock", _BOUTIQUE["peacock"]["name"], "pet", "tip_pct", 15,
           price=_BOUTIQUE["peacock"]["price"], layer=None, icon="cosmetics/peacock",
           place={"x": 0.14, "y": 0.985, "w": 0.24, "anchor": "bottom", "z": 10},
           blurb="Customers adore it and pay for the privilege."),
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
    ]
}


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
    out = dict(PERK_ZERO)
    out["walk_ins"] += FRONTS[front]["walk_ins"]
    for pid in equipped:
        perk = PIECES[pid]["perk"]
        kind, value = perk["kind"], perk["value"]
        if kind == "forecast":
            out["forecast"] = True
        elif kind == "streak_start":
            out["streak_start"] = min(out["streak_start"], value)
        else:
            out[kind] += value
    return out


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
        return "Earned, not bought"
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
            "price": p["price"], "earned_by": p["earned_by"], "rank": p["rank"],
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
                       "owned": has, "current": fid == front, "locked": locked,
                       "affordable": player.coins >= f["price"],
                       "perk_text": ", ".join(bits) or "where everyone starts",
                       "blurb": f["blurb"]})
    return {"pieces": pieces, "slots": slots_of(player, front, eq), "front": front,
            "fronts": fronts, "equipped": eq, "perks": perks_of(eq, front)}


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


# -- seeds and the dev kit: a believable kit without a shopping trip -------------------------

# Hung first when there is room: the pieces that read from across the street.
SHOWCASE = ("awning_gold", "sign_gilt", "bunting", "lantern", "window_box", "olive_tree",
            "weather_vane", "display_stand", "fountain_small", "peacock", "cat", "doormat",
            "cart", "awning_striped", "sign_plain", "awning_green", "awning_blue", "easel")


def best_front_for(player: Player) -> str:
    """The grandest front the player's rank allows."""
    rank_id = renown_svc.rank_of(int(player.renown or 0)).id
    best = "front_base"
    for fid in FRONT_ORDER:
        if rank_index(rank_id) >= rank_index(FRONTS[fid]["rank"]):
            best = fid
    return best


async def outfit(db: AsyncSession, world: World, player: Player, *,
                 own: list[str] | None = None, hang: list[str] | None = None,
                 front: str | None = None, rng=None, fill: float = 1.0) -> dict:
    """Give a player kit and hang it, for seeds, the demo visitor and dev
    presets. Nothing is charged: this dresses a life that is meant to look
    already lived, it is not a purchase.

    `own` lists pieces to own (default: what the player's rank could have
    bought, in SHOWCASE order, shuffled a little by `rng`); `hang` lists the
    ones to equip, in order of preference (default: the owned ones). Slot rules
    are the real ones: one piece per slot, never more than the open slots.
    `fill` (0..1) leaves some slots empty so a street of shops is not uniform.
    Safe to call again; pieces already owned are kept."""
    owned = await owned_rows(db, player)
    rank_id = renown_svc.rank_of(int(player.renown or 0)).id
    front = front or front_of(owned)
    if front not in FRONTS:
        front = "front_base"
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
        for pid in own:
            if len(eq) + len(own_hung) >= room:
                break
            if PIECES[pid]["slot"] in taken:
                continue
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
