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
                   "rent_share_pct": T.SHOP_RENT_SHARE_PCT["front_base"],
                   "blurb": "Plank door, one good window and a lot of promise."},
    "front_fine": {"name": "Fine Front", "price": 1800, "rank": "hawker",
                   "slots": 1, "walk_ins": 1, "rent": T.SHOP_RENT["front_fine"],
                   "rent_share_pct": T.SHOP_RENT_SHARE_PCT["front_fine"],
                   "blurb": "Fresh paint, a proper cornice and room for one more piece."},
    "front_grand": {"name": "Grand Front", "price": 7500, "rank": "shopkeeper",
                    "slots": 2, "walk_ins": 2, "rent": T.SHOP_RENT["front_grand"],
                    "rent_share_pct": T.SHOP_RENT_SHARE_PCT["front_grand"],
                    "blurb": "Carved stone and brass. The whole street looks up."},
}
FRONT_ORDER = ("front_base", "front_fine", "front_grand")

# Dressing slots by rank: one table, kept on the rank ladder itself.
RANK_SLOTS = {r.id: r.slots for r in renown_svc.RANKS}

PERK_ZERO = {"walk_ins": 0, "patience": 0, "duration": 0, "tip_pct": 0, "streak_start": 3,
             "overnight_pct": 0, "charm": 0, "flush": 0, "stretch_pct": 0, "regulars": 0,
             "caravan": 0, "forecast": False}

# The most any dressing can add, however many spots are open (ten pieces at
# most, one per spot). `perks_of` clamps to these, so the rush and the
# overnight shoppers never see more. Stage 5 raised each cap by a quarter so
# the last grades still count (a Gilded piece does about twice what a Plain
# one does): at the very most 10 more walk-ins, 3 big spenders, 4 regulars and
# 3 caravan traders dealt into a queue of at most 24; 10 seconds more
# patience; 20 seconds on the clock (four closing-time customers); shoppers
# stretching 8% further; tips of 31%; 50% more overnight shoppers who see the
# tag 10% cheaper than it is.
PERK_CAPS = {"walk_ins": 10, "flush": 3, "regulars": 4, "caravan": 3, "patience": 10,
             "duration": 20, "stretch_pct": 8, "tip_pct": T.RETAIL["tip_pct_cap"],
             "overnight_pct": 50, "charm": 10}
STREAK_START_FLOOR = 2

_PERK_TEXT = {
    "walk_ins": "+{v} walk-ins every rush",
    "flush": "+{v} big spender every rush",
    "patience": "customers wait {v} seconds longer",
    "duration": "+{v} seconds on the rush clock, and {c} closing-time customer{cs}",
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
        # The Auction Ring's own trophy (stage 5): the last week's prize cart
        # carries it and nothing else sells it. A keepsake, drawn from `icon`.
        _p("bell_ring", "Ringmaster's Bell", "bell", "caravan", 1, layer=None,
           where="owner", icon="ui/bell", earned_by="ring_prize",
           earn_hint="Take the prize cart at the Auction Ring in the last week",
           blurb="The bell that opens the Ring. The caravans know its sound, and one "
                 "more of them stops at your door."),
        # Market Wars (services/tournament.py hands it to the winning house at
        # the final bell): the champions' banner, painted in art pass 3
        # (assets/shopkit/banner_wars.webp, placed by shopkit/kit.json).
        _p("banner_wars", "Market Wars Banner", "banner", "regulars", 1, layer="banner_wars",
           icon="ui/icon_banner_wars", earned_by="market_wars_champion",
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


# -- grades (stage 5) ------------------------------------------------------------------
# Every piece that is for sale can be raised twice. A grade belongs to the
# piece (player_cosmetics.grade) and is kept when it is taken down. Fine costs
# twice the list price and Gilded five times, so a full gilded shop of ten is
# well over 100,000 coppers: nobody finishes, everybody has a next rung.
GRADE_NAMES = ("Plain", "Fine", "Gilded")
GRADE_COST_MULT = (1, 2, 5)
MAX_GRADE = 2
# Two pieces carry a perk that cannot grow (stars from two sales is the floor;
# the vane either shows tomorrow or does not), so their grades add a small
# second perk of a kind the caps already bound: (kind, (at Fine, at Gilded)).
GRADE_PERKS = {"bunting": ("patience", (1, 2)), "weather_vane": ("charm", (2, 4))}
# Bought dressing spots (stage 5): two, for coppers, on top of rank and front,
# never past the ten spots the art supports. Owned as player_cosmetics rows.
SPOT_PRICES = (2000, 5000)
SPOT_IDS = tuple(f"spot_{n}" for n in range(1, len(SPOT_PRICES) + 1))
MAX_SLOTS = 10


def graded_value(value: int, grade: int) -> int:
    """A perk's size at a grade: about 1.5x at Fine and 2x at Gilded, and
    always at least one more than the grade below (so +1 goes 1, 2, 3)."""
    value, grade = int(value), max(0, min(MAX_GRADE, int(grade or 0)))
    if grade == 0:
        return value
    fine = max(value + 1, -(-value * 3 // 2))
    return fine if grade == 1 else max(fine + 1, value * 2)


def max_grade(piece: dict) -> int:
    return 0 if piece.get("earned_by") or piece.get("price") is None else MAX_GRADE


def grade_price(piece: dict, grade: int) -> int:
    """What raising `piece` TO `grade` costs (grade 0 is the list price)."""
    return int(piece["price"] or 0) * GRADE_COST_MULT[max(0, min(MAX_GRADE, int(grade)))]


def perk_at(piece: dict, grade: int = 0) -> dict:
    """The piece's own perk at a grade."""
    kind, value = piece["perk"]["kind"], piece["perk"]["value"]
    if kind in ("forecast", "streak_start") or grade <= 0:
        return {"kind": kind, "value": value}
    return {"kind": kind, "value": graded_value(value, grade)}


def grade_perk_at(piece_id: str, grade: int) -> dict | None:
    """The small second perk a graded bunting or weather vane carries."""
    extra = GRADE_PERKS.get(piece_id)
    if not extra or grade <= 0:
        return None
    return {"kind": extra[0], "value": extra[1][min(MAX_GRADE, int(grade)) - 1]}


def _text(kind: str, value) -> str:
    c = int(value) // 5 if kind == "duration" else 0
    return _PERK_TEXT[kind].format(v=value, c=c, cs="" if c == 1 else "s")


def perk_text(piece: dict, grade: int = 0) -> str:
    perk = perk_at(piece, grade)
    text = _text(perk["kind"], perk["value"])
    extra = grade_perk_at(piece["id"], grade)
    return f"{text}, and {_text(extra['kind'], extra['value'])}" if extra else text


def grades_of(owned: dict) -> dict[str, int]:
    """{piece id: 1 | 2} for owned pieces above Plain."""
    return {pid: int(row.grade or 0) for pid, row in owned.items()
            if pid in PIECES and int(getattr(row, "grade", 0) or 0) > 0}


def spots_bought(owned: dict | set | list) -> int:
    return sum(1 for sid in SPOT_IDS if sid in owned)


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
    """The shopfront in use: the grandest one owned that the merchant has not
    moved out of (stage 5: `move_front` trades down to a front already owned by
    clearing the `equipped` flag on the grander rows). A bare set of ids means
    "everything owned is in use"."""
    for fid in reversed(FRONT_ORDER):
        if fid in owned:
            row = owned[fid] if isinstance(owned, dict) else None
            if row is None or getattr(row, "equipped", True) is not False:
                return fid
    return "front_base"


def fronts_owned(owned: dict | set | list) -> list[str]:
    """Every front the merchant has paid for (the Humble Front is everyone's)."""
    return [fid for fid in FRONT_ORDER if fid == "front_base" or fid in owned]


def rent_terms(front: str) -> dict:
    """{"fixed", "share_pct", "text"}: what a night under this front costs."""
    f = FRONTS.get(front) or FRONTS["front_base"]
    fixed, pct = int(f["rent"]), int(f["rent_share_pct"])
    text = (f"{fixed} a night, plus {pct}% of the day's takings" if pct
            else f"{fixed} a night, whatever the day took")
    return {"fixed": fixed, "share_pct": pct, "text": text}


def rent_for(front: str, takings: int) -> dict:
    """{"fixed", "share_pct", "takings", "share", "due"} for one night. Integer
    coppers throughout; the share rounds down."""
    t = rent_terms(front)
    takings = max(0, int(takings or 0))
    share = takings * t["share_pct"] // 100
    return {"fixed": t["fixed"], "share_pct": t["share_pct"], "takings": takings,
            "share": share, "due": t["fixed"] + share}


def equipped_ids(owned: dict[str, PlayerCosmetic]) -> list[str]:
    return [pid for pid in PIECES if pid in owned and owned[pid].equipped]


def slots_of(player: Player, front: str, equipped: list[str],
             owned: dict | set | list | None = None) -> dict:
    """Dressing spots: rank + front + bought, never more than MAX_SLOTS. Pass
    `owned` so bought spots count (without it only rank and front do)."""
    rank = renown_svc.rank_of(int(player.renown or 0))
    by_rank, by_front = RANK_SLOTS[rank.id], FRONTS[front]["slots"]
    bought = spots_bought(owned) if owned is not None else 0
    return {"open": min(MAX_SLOTS, by_rank + by_front + bought), "used": len(equipped),
            "rank": by_rank, "front": by_front, "bought": bought, "max": MAX_SLOTS}


def next_spot(player: Player, slots: dict) -> dict | None:
    """The next spot for sale, or None (both bought, or the shop has ten)."""
    n = int(slots.get("bought") or 0)
    if n >= len(SPOT_PRICES) or slots["open"] >= MAX_SLOTS:
        return None
    price = SPOT_PRICES[n]
    return {"n": n + 1, "price": price, "affordable": player.coins >= price,
            "short": max(0, price - int(player.coins or 0))}


def perks_of(equipped: list[str], front: str = "front_base",
             grades: dict[str, int] | None = None) -> dict:
    """What the dressing adds, clamped to PERK_CAPS (the stated maximum).
    `grades` is {piece id: grade} for the pieces above Plain."""
    out = dict(PERK_ZERO)
    out["walk_ins"] += FRONTS[front]["walk_ins"]
    grades = grades or {}
    for pid in equipped:
        g = int(grades.get(pid, 0) or 0)
        perk = perk_at(PIECES[pid], g)
        kind, value = perk["kind"], perk["value"]
        if kind == "forecast":
            out["forecast"] = True
        elif kind == "streak_start":
            out["streak_start"] = max(STREAK_START_FLOOR, min(out["streak_start"], value))
        else:
            out[kind] += value
        extra = grade_perk_at(pid, g)
        if extra:
            out[extra["kind"]] += extra["value"]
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
        elif cid in SPOT_IDS:
            total += SPOT_PRICES[SPOT_IDS.index(cid)]
        elif cid in PIECES and not PIECES[cid]["earned_by"]:
            total += int(PIECES[cid]["price"] or 0)
            # grades are counted at cost too (a mapping knows them: its values
            # are the rows, or plain grade numbers)
            row = owned[cid] if isinstance(owned, dict) else None
            top = row if isinstance(row, int) else int(getattr(row, "grade", 0) or 0)
            for g in range(1, min(MAX_GRADE, int(top or 0)) + 1):
                total += grade_price(PIECES[cid], g)
    return total


def full_gilded_price(spots: int = MAX_SLOTS) -> int:
    """What the ten dearest pieces for sale cost, bought and gilded: the far
    end of the ladder, quoted on the kit screen so the top is in sight."""
    dear = sorted((int(p["price"]) for p in PIECES.values()
                   if p["price"] is not None and not p["earned_by"]), reverse=True)[:spots]
    return sum(dear) * sum(GRADE_COST_MULT)


async def dressing(db: AsyncSession, player: Player) -> dict:
    """{"front", "equipped", "grades", "perks", "slots"} for a player (pure read)."""
    owned = await owned_rows(db, player)
    front = front_of(owned)
    eq = equipped_ids(owned)
    grades = grades_of(owned)
    slots = slots_of(player, front, eq, owned)
    slots["next_spot"] = next_spot(player, slots)
    return {"front": front, "equipped": eq, "grades": grades,
            "perks": perks_of(eq, front, grades), "slots": slots}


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


_CAP_WORDS = {"walk_ins": "walk-ins", "flush": "big spenders", "regulars": "regulars",
              "caravan": "caravan traders", "patience": "patience", "duration": "seconds on the clock",
              "tip_pct": "tips", "overnight_pct": "overnight shoppers", "charm": "charm",
              "stretch_pct": "stretch"}


def _gain(before: dict, after: dict) -> dict[str, int]:
    """What a change to the dressing really adds, after the caps: {kind: +n}."""
    out: dict[str, int] = {}
    for k in PERK_ZERO:
        if k == "forecast":
            d = int(bool(after[k])) - int(bool(before[k]))
        elif k == "streak_start":
            d = int(before[k]) - int(after[k])          # an earlier first star is better
        else:
            d = int(after[k]) - int(before[k])
        if d:
            out[k] = d
    return out


def _cap_note(perk: dict, now: dict) -> str:
    kind = perk.get("kind")
    cap = PERK_CAPS.get(kind)
    if cap is not None and int(now.get(kind, 0)) >= cap:
        return (f"Adds nothing: {_CAP_WORDS.get(kind, kind)} are already at the cap of "
                f"{cap}.")
    return "Adds nothing to what your shop already has."


def _grade_ladder(piece: dict) -> list[dict]:
    return [{"grade": g, "name": GRADE_NAMES[g], "price": grade_price(piece, g),
             "perk_text": perk_text(piece, g)} for g in range(max_grade(piece) + 1)]


async def kit_view(db: AsyncSession, player: Player) -> dict:
    owned = await owned_rows(db, player)
    front = front_of(owned)
    eq = equipped_ids(owned)
    grades = grades_of(owned)
    coins = int(player.coins or 0)
    now = perks_of(eq, front, grades)
    pieces = []
    for pid, p in PIECES.items():
        is_owned = pid in owned
        g = int(grades.get(pid, 0))
        top = max_grade(p)
        nxt = None
        if is_owned and g < top:
            cost = grade_price(p, g + 1)
            nxt = {"grade": g + 1, "name": GRADE_NAMES[g + 1], "price": cost,
                   "affordable": coins >= cost, "short": max(0, cost - coins),
                   "perk": perk_at(p, g + 1), "perk_text": perk_text(p, g + 1)}
            if pid in eq:
                # Trust round: what the next grade REALLY adds, after the caps.
                adds = _gain(now, perks_of(eq, front, {**grades, pid: g + 1}))
                nxt["adds"] = adds
                nxt["capped"] = not adds
                nxt["cap_note"] = None if adds else _cap_note(perk_at(p, g + 1), now)
        # What hanging this piece would really add (trust round): in place of
        # whatever holds its spot now, after the caps. A recolour that swaps a
        # perk for the same perk adds nothing and says whose look it copies.
        adds = recolour_of = None
        if pid not in eq:
            clash = [e for e in eq if PIECES[e]["slot"] == p["slot"]]
            trial = [e for e in eq if e not in clash] + [pid]
            adds = _gain(now, perks_of(trial, front, grades))
            if not adds and clash and PIECES[clash[0]]["perk"]["kind"] == p["perk"]["kind"]:
                recolour_of = {"id": clash[0], "name": PIECES[clash[0]]["name"]}
        pieces.append({
            "id": pid, "name": p["name"], "slot": p["slot"], "layer": p["layer"],
            "icon": p["icon"], "where": p["where"], "place": p["place"],
            "price": p["price"], "earned_by": p["earned_by"],
            "earn_hint": p.get("earn_hint"), "rank": p["rank"],
            # the piece at ITS grade (the plain piece is `base_perk`)
            "perk": perk_at(p, g), "perk_text": perk_text(p, g), "base_perk": p["perk"],
            "grade": g, "grade_name": GRADE_NAMES[g], "max_grade": top,
            "grade_perk": grade_perk_at(pid, g), "next_grade": nxt,
            # null for an equipped piece; {} when it would add nothing
            "adds": adds, "capped": adds == {},
            "cap_note": (None if adds is None or adds else
                         (f"A new look, the same perk as your {recolour_of['name']}."
                          if recolour_of else _cap_note(p["perk"], now))),
            "recolour_of": recolour_of,
            "grades": _grade_ladder(p),
            "blurb": p["blurb"],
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
                       "rent": f["rent"], "rent_share_pct": f["rent_share_pct"],
                       "rent_text": rent_terms(fid)["text"],
                       "owned": has, "current": fid == front, "locked": locked,
                       "affordable": player.coins >= f["price"],
                       "perk_text": ", ".join(bits) or "where everyone starts",
                       "blurb": f["blurb"]})
    slots = slots_of(player, front, eq, owned)
    slots["next_spot"] = next_spot(player, slots)
    return {"pieces": pieces, "slots": slots, "front": front,
            "fronts": fronts, "equipped": eq, "grades": grades,
            "perks": perks_of(eq, front, grades),
            "perk_caps": dict(PERK_CAPS), "rent": FRONTS[front]["rent"],
            "rent_terms": rent_terms(front),
            "kit_value": {"spent": list_price(owned), "full_gilded": full_gilded_price()}}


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
    if not clash and len(eq) < slots_of(player, front, eq, owned)["open"]:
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
        if len(eq) >= slots_of(player, front, eq, owned)["open"]:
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


async def grade_up(db: AsyncSession, world: World, player: Player, piece_id: str) -> dict:
    """Raise an owned piece one grade: Plain to Fine (2x list), Fine to Gilded
    (5x list). The grade stays with the piece when it is taken down."""
    piece = PIECES.get(piece_id)
    if piece is None:
        raise GameError("That is not in your kit.")
    owned = await owned_rows(db, player)
    row = owned.get(piece_id)
    if row is None:
        raise GameError("You do not own that yet.")
    if max_grade(piece) == 0:
        raise GameError("That one is earned, and stays as it is.")
    g = int(row.grade or 0)
    if g >= MAX_GRADE:
        raise GameError("It is already gilded. There is no finer.")
    price = grade_price(piece, g + 1)
    adjust_coins(player, -price)
    row.grade = g + 1
    player.last_active_day = world.world_day
    await emit(db, world, "kit_graded",
               {"id": piece_id, "name": piece["name"], "grade": g + 1,
                "grade_name": GRADE_NAMES[g + 1], "price": price}, actor=player.id)
    return {"graded": piece_id, "grade": g + 1, "grade_name": GRADE_NAMES[g + 1],
            "paid": price, "coins": player.coins}


async def buy_spot(db: AsyncSession, world: World, player: Player) -> dict:
    """Buy the next extra dressing spot (two for sale, never past ten spots)."""
    owned = await owned_rows(db, player)
    front = front_of(owned)
    slots = slots_of(player, front, equipped_ids(owned), owned)
    nxt = next_spot(player, slots)
    if nxt is None:
        raise GameError("Your shop has every spot the street allows.")
    price = int(nxt["price"])
    adjust_coins(player, -price)
    sid = SPOT_IDS[nxt["n"] - 1]
    db.add(PlayerCosmetic(world_id=world.id, player_id=player.id, cosmetic_id=sid,
                          equipped=False))
    player.last_active_day = world.world_day
    await emit(db, world, "kit_bought", {"id": sid, "price": price, "spot": True},
               actor=player.id)
    return {"bought_spot": nxt["n"], "paid": price, "coins": player.coins}


async def move_front(db: AsyncSession, world: World, player: Player, front_id: str) -> dict:
    """Trade down (or back up) to a front the merchant already owns. Nothing
    is bought or refunded; the dressing must fit the smaller front first. The
    landlord bills a day at the grandest front the shop stood under that day
    (services/shopfront.charge_rent reads the `front_moved` events), so a move
    just before the close saves nothing tonight."""
    if front_id not in FRONTS:
        raise GameError("There is no such shopfront.")
    owned = await owned_rows(db, player)
    if front_id != "front_base" and front_id not in owned:
        raise GameError(f"You do not own the {FRONTS[front_id]['name']} yet.")
    was = front_of(owned)
    if front_id == was:
        raise GameError(f"Your shop is already under the {FRONTS[front_id]['name']}.")
    eq = equipped_ids(owned)
    room = slots_of(player, front_id, eq, owned)["open"]
    if len(eq) > room:
        raise GameError(f"Take a piece down first: the {FRONTS[front_id]['name']} has room "
                        f"for {room}.")
    target = FRONT_ORDER.index(front_id)
    for fid in FRONT_ORDER[1:]:
        if fid in owned:
            owned[fid].equipped = FRONT_ORDER.index(fid) <= target
    player.last_active_day = world.world_day
    await emit(db, world, "front_moved", {"from": was, "to": front_id}, actor=player.id)
    return {"moved": front_id, "from": was}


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
    if not clash and len(eq) < slots_of(player, front, eq, owned)["open"]:
        row.equipped = True
    await emit(db, world, "kit_earned",
               {"id": piece_id, "name": piece["name"], "reason": reason,
                "equipped": bool(row.equipped)}, actor=player.id)
    return {"id": piece_id, "name": piece["name"], "equipped": bool(row.equipped)}


async def award_piece(db: AsyncSession, world: World, player: Player, piece_id: str,
                      grade: int, reason: str) -> dict:
    """Hand over a piece AT A GRADE (the Ring's prize cart): a piece not owned
    arrives at that grade, hung when its slot and a spot are free; a piece
    already owned is raised to it (never lowered). Nothing is charged here:
    the caller has already been paid through the ledger."""
    piece = PIECES[piece_id]
    owned = await owned_rows(db, player)
    row = owned.get(piece_id)
    if row is None:
        await grant_piece(db, world, player, piece_id, reason)
        await db.flush()
        row = (await owned_rows(db, player))[piece_id]
    grade = max(0, min(max_grade(piece), int(grade)))
    if grade > int(row.grade or 0):
        row.grade = grade
        await emit(db, world, "kit_graded",
                   {"id": piece_id, "name": piece["name"], "grade": grade,
                    "grade_name": GRADE_NAMES[grade], "price": 0, "reason": reason},
                   actor=player.id)
    return {"id": piece_id, "grade": int(row.grade or 0), "equipped": bool(row.equipped)}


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
                 budget: int | None = None, grades: dict[str, int] | None = None,
                 spots: int = 0) -> dict:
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
    `grades` ({piece id: 1 | 2}) raises owned pieces; `spots` owns that many
    bought dressing spots. Safe to call again; pieces already owned are kept."""
    owned = await owned_rows(db, player)
    for sid in SPOT_IDS[:max(0, int(spots))]:
        if sid not in owned:
            row = PlayerCosmetic(world_id=world.id, player_id=player.id, cosmetic_id=sid,
                                 equipped=False)
            db.add(row)
            owned[sid] = row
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
    room = slots_of(player, front, eq, owned)["open"]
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
    for pid, g in (grades or {}).items():
        if pid in owned and pid in PIECES:
            owned[pid].grade = max(int(owned[pid].grade or 0), min(max_grade(PIECES[pid]), int(g)))
    await db.flush()
    return {"front": front, "owned": [pid for pid in PIECES if pid in owned], "equipped": eq,
            "grades": grades_of(owned), "slots": slots_of(player, front, eq, owned)}
