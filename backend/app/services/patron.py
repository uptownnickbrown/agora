"""The Patrons' Wall (stage 5): an open-ended, public way to turn coppers into
standing.

A merchant endows town fixtures in rising tiers (a street lamp, a bench, a
well, the market clock's upkeep, a statue) and then adds to their stone in
steps of a thousand, without limit. Every endowment is permanent, named after
the shop ("The Rosy Loaf Bench") and public: a wall of brass plaques in the
Guild Hall, a ranking by total endowed, and the title FIRST PATRON for the
top giver, which changes hands.

It is a status good and says so. Endowing pays renown (one for every hundred
coppers, so a rich merchant can buy their way toward prestige stars and the
Trophy Shelf) and nothing else: no Market Wars points (the renown is granted
`scores=False`), no rush perk, no customers. The coppers leave the game.

Locking: `endow` runs inside the acting player's own locked POST and writes
only that player's rows plus inserts, so the shared world gate is enough. The
title is derived from the totals on every read; nobody else's row is touched
when it changes hands.

GETs are pure reads.
"""
from __future__ import annotations

import uuid

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from ..models import CrierPost, EconEvent, PatronEndowment, Player, World
from . import profile as profile_svc
from . import renown as renown_svc
from .common import GameError, adjust_coins, emit

# (id, name, price, blurb). In order: each comes after the one before.
TIERS: tuple[tuple[str, str, int, str], ...] = (
    ("lamp", "Street Lamp", 1200,
     "A lamp on Shop Row with your shop's name on the post."),
    ("bench", "Bench", 2500,
     "Somewhere for the town to sit, with a brass plate on the back."),
    ("well", "Well", 5000,
     "Clean water in the square, and your name cut into the rim."),
    ("clock", "Market Clock", 9000,
     "A year of winding and oil for the market clock. It keeps your time now."),
    ("statue", "Statue", 15000,
     "A likeness in the square, on a stone that can always be made taller."),
)
TIER_IDS = tuple(t[0] for t in TIERS)
TIER = {t[0]: {"id": t[0], "name": t[1], "price": t[2], "blurb": t[3]} for t in TIERS}
STONE = "stone"
STONE_STEP = 1000
STONE_MAX = 50_000            # in one gift; there is no limit on how many
RENOWN_PER = 100              # coppers for one renown
CRIER_FROM = "well"           # a tier this dear (or dearer) makes the paper
RANKING_ROWS = 50
PIP = ("A plaque buys no customers and no Wars points. It buys standing: your name on "
       "the town, for good.")
ACHIEVEMENT_FIRST = "patron"
ACHIEVEMENT_TITLE = "first_patron"


def renown_for(coins: int) -> int:
    return max(0, int(coins)) // RENOWN_PER


def fixture_name(player: Player, tier: str) -> str:
    """What the brass says: the shop's name and the fixture."""
    return f"{profile_svc.shop_name_of(player)} {TIER[tier]['name']}"[:120]


# -- reads -------------------------------------------------------------------------------

async def _rows(db: AsyncSession, world: World) -> list[PatronEndowment]:
    return list((await db.scalars(
        select(PatronEndowment).where(PatronEndowment.world_id == world.id)
        .order_by(PatronEndowment.seq, PatronEndowment.created_at,
                  PatronEndowment.id))).all())


def _totals(rows: list[PatronEndowment]) -> dict[uuid.UUID, dict]:
    """{player id: {"total", "plaques", "best", "last_seq", "rows"}}."""
    out: dict[uuid.UUID, dict] = {}
    for r in rows:
        t = out.setdefault(r.player_id, {"total": 0, "plaques": 0, "best": None,
                                         "last_seq": 0, "rows": []})
        t["total"] += int(r.coins or 0)
        t["plaques"] += 1
        t["last_seq"] = max(t["last_seq"], int(r.seq or 0))
        t["rows"].append(r)
        if t["best"] is None or TIER_IDS.index(r.tier) > TIER_IDS.index(t["best"].tier):
            t["best"] = r
    return out


def _leader(totals: dict[uuid.UUID, dict], hidden: set[uuid.UUID] | None = None
            ) -> uuid.UUID | None:
    """The First Patron: the largest total; on a tie, whoever got there first."""
    pool = [(pid, t) for pid, t in totals.items()
            if t["total"] > 0 and pid not in (hidden or set())]
    if not pool:
        return None
    return min(pool, key=lambda kv: (-kv[1]["total"], kv[1]["last_seq"], str(kv[0])))[0]


def _brief(t: dict | None, first: bool) -> dict | None:
    if not t or t["total"] <= 0:
        return None
    best = t["best"]
    return {"total": int(t["total"]), "plaques": int(t["plaques"]), "first_patron": bool(first),
            "best": {"tier": best.tier, "fixture": best.fixture}}


async def _people(db: AsyncSession, world: World, ids) -> dict[uuid.UUID, Player]:
    ids = list(ids)
    if not ids:
        return {}
    return {p.id: p for p in (await db.scalars(
        select(Player).where(Player.world_id == world.id, Player.id.in_(ids)))).all()}


async def briefs(db: AsyncSession, world: World) -> dict[uuid.UUID, dict]:
    """{player id: the plaque line for Shop Row} for every patron in the world
    (two queries). Demo visitors are never the First Patron for anyone else."""
    totals = _totals(await _rows(db, world))
    people = await _people(db, world, totals)
    hidden = {pid for pid, p in people.items() if p.is_visitor or p.is_npc}
    lead = _leader(totals, hidden)
    return {pid: b for pid, t in totals.items()
            if (b := _brief(t, pid == lead)) is not None}


async def brief(db: AsyncSession, world: World, player: Player) -> dict | None:
    """One merchant's plaque line ({"total", "plaques", "first_patron",
    "best"}) or None when they have endowed nothing."""
    return (await briefs(db, world)).get(player.id)


def _next(player: Player, mine: dict | None) -> dict:
    """The one thing this merchant can endow next."""
    coins = int(player.coins or 0)
    have = {r.tier for r in (mine or {}).get("rows", [])}
    for tid in TIER_IDS:
        if tid not in have:
            t = TIER[tid]
            return {"tier": tid, "name": t["name"], "price": t["price"],
                    "renown": renown_for(t["price"]), "affordable": coins >= t["price"],
                    "short": max(0, t["price"] - coins),
                    "fixture": fixture_name(player, tid)}
    return {"tier": STONE, "name": "Add to your stone", "price": STONE_STEP,
            "renown": renown_for(STONE_STEP), "affordable": coins >= STONE_STEP,
            "short": max(0, STONE_STEP - coins), "step": STONE_STEP,
            "fixture": next(r.fixture for r in mine["rows"] if r.tier == "statue")}


def path_past(have: set[str], my_total: int, target: int) -> dict | None:
    """The real gifts, in the order they can be made, that take `my_total`
    past `target` (ties go to the earlier gift, so passing means more):
    {"coins", "gifts": [names], "line"} or None when it is already past.
    Numbers round: never a "1 more from you" a merchant cannot give."""
    if my_total > target:
        return None
    gifts, coins = [], 0
    for tid in TIER_IDS:
        if tid in have:
            continue
        gifts.append(TIER[tid]["name"])
        coins += TIER[tid]["price"]
        if my_total + coins > target:
            break
    if my_total + coins <= target:
        steps = (target - my_total - coins) // STONE_STEP + 1
        coins += steps * STONE_STEP
        gifts.append(f"{steps:,} {'step' if steps == 1 else 'steps'} on your stone")
    parts = [g if g[0].isdigit() else f"the {g}" for g in gifts]
    names = (" and ".join(parts) if len(parts) <= 2
             else ", ".join(parts[:-1]) + " and " + parts[-1])
    names = names[:1].upper() + names[1:]
    return {"coins": coins, "gifts": gifts,
            "line": (f"{names}, {coins:,} in all, would do it." if len(gifts) > 1
                     else f"{names}, {coins:,}, would do it.")}


async def next_for(db: AsyncSession, world: World, player: Player) -> dict | None:
    """What the merchant could endow next (for the sim's "things to want")."""
    if player.is_npc:
        return None
    return _next(player, _totals(await _rows(db, world)).get(player.id))


def _plaque(r: PatronEndowment, owner: Player | None, me: Player) -> dict:
    return {"id": str(r.id), "tier": r.tier, "tier_name": TIER[r.tier]["name"],
            "fixture": r.fixture,
            "shop_name": profile_svc.shop_name_of(owner) if owner else None,
            "name": owner.merchant_name if owner else None,
            "portrait": profile_svc.portrait_of(owner) if owner else None,
            "player_id": str(r.player_id), "coins": int(r.coins or 0),
            "day": int(r.world_day or 0), "me": r.player_id == me.id}


async def view(db: AsyncSession, world: World, me: Player) -> dict:
    """GET /patrons: the tiers, the wall, the ranking and where `me` stands."""
    rows = await _rows(db, world)
    totals = _totals(rows)
    people = await _people(db, world, totals)
    # A demo visitor's plaques are theirs alone to see (like their shop).
    hidden = {pid for pid, p in people.items()
              if p.is_npc or (p.is_visitor and pid != me.id)}
    lead = _leader(totals, {pid for pid, p in people.items() if p.is_npc or p.is_visitor})
    teams = await profile_svc.teams_by_id(db, world)
    mine = totals.get(me.id)
    have = {r.tier for r in (mine or {}).get("rows", [])}
    nxt = _next(me, mine)
    tiers = []
    for tid in TIER_IDS:
        t = TIER[tid]
        tiers.append({**t, "renown": renown_for(t["price"]), "icon": f"ui/icon_patron_{tid}",
                      "state": ("owned" if tid in have else
                                "next" if nxt["tier"] == tid else "later")})
    ranked = sorted(((pid, t) for pid, t in totals.items()
                     if pid not in hidden and t["total"] > 0),
                    key=lambda kv: (-kv[1]["total"], kv[1]["last_seq"], str(kv[0])))
    ranking = []
    for i, (pid, t) in enumerate(ranked[:RANKING_ROWS]):
        p = people[pid]
        ranking.append({
            "rank": i + 1, "player_id": str(pid), "name": p.merchant_name,
            "shop_name": profile_svc.shop_name_of(p), "portrait": profile_svc.portrait_of(p),
            "house": profile_svc.house_view(teams.get(p.team_id)),
            "total": int(t["total"]), "plaques": int(t["plaques"]),
            "best": {"tier": t["best"].tier, "fixture": t["best"].fixture},
            "first_patron": pid == lead, "me": pid == me.id})
    my_rank = next((i + 1 for i, (pid, _t) in enumerate(ranked) if pid == me.id), None)
    # the place above, and the real gifts that would pass it (numbers round)
    above = None
    if my_rank is not None and my_rank > 1:
        pid_up, t_up = ranked[my_rank - 2]
        above = {"rank": my_rank - 1, "name": people[pid_up].merchant_name,
                 "shop_name": profile_svc.shop_name_of(people[pid_up]),
                 "total": int(t_up["total"]),
                 "tied": int(t_up["total"]) == int((mine or {}).get("total") or 0),
                 "path": path_past(have, int((mine or {}).get("total") or 0),
                                   int(t_up["total"]))}
    top = totals[lead]["total"] if lead is not None else 0
    first = None
    if lead is not None:
        p = people[lead]
        first = {"player_id": str(lead), "name": p.merchant_name,
                 "shop_name": profile_svc.shop_name_of(p),
                 "portrait": profile_svc.portrait_of(p), "total": int(top),
                 "since_day": await _title_since(db, world, lead)}
    my_total = int(mine["total"]) if mine else 0
    wall = [_plaque(r, people.get(r.player_id), me)
            for r in sorted(rows, key=lambda r: (-int(r.seq or 0), str(r.id)))
            if r.player_id not in hidden]
    return {
        "tiers": tiers,
        "stone": {"step": STONE_STEP, "renown_per_step": renown_for(STONE_STEP),
                  "open": nxt["tier"] == STONE, "max_coins": STONE_MAX},
        "me": {"total": my_total, "rank": my_rank, "of": len(ranked),
               "first_patron": lead == me.id,
               "plaques": [_plaque(r, me, me) for r in (mine or {}).get("rows", [])],
               "best": (_brief(mine, lead == me.id) or {}).get("best"),
               "next": nxt,
               # coppers more than the First Patron's total it would take to hold the title
               "to_first": (0 if lead == me.id else max(0, top - my_total) + 1) if lead else 0,
               # the real gifts that take the title (None when it is yours)
               "to_first_path": (None if (lead is None or lead == me.id)
                                 else path_past(have, my_total, int(top))),
               "above": above,
               "tie_rule": "Ties go to the earlier gift."},
        "first_patron": first,
        "wall": wall, "ranking": ranking, "pip": PIP,
    }


async def _title_since(db: AsyncSession, world: World, holder: uuid.UUID) -> int | None:
    day = await db.scalar(
        select(func.max(EconEvent.world_day)).where(
            EconEvent.world_id == world.id, EconEvent.kind == "patron_title",
            EconEvent.actor_player_id == holder))
    return int(day) if day is not None else None


# -- the gift ----------------------------------------------------------------------------

def _face(p: Player | None) -> dict | None:
    if p is None:
        return None
    return {"name": p.merchant_name, "shop_name": profile_svc.shop_name_of(p)}


async def endow(db: AsyncSession, world: World, player: Player, *, tier: str | None = None,
                coins: int | None = None) -> dict:
    """POST /patrons/endow. `tier` names the next fixture; `coins` adds to the
    stone once the statue stands. The acting player's row is locked by the
    route. Coppers move through the ledger helper and leave the game."""
    if player.is_npc:
        raise GameError("Only merchants endow the town.")
    rows = await _rows(db, world)
    before = _totals(rows)
    people = await _people(db, world, set(before) | {player.id})
    outsiders = {pid for pid, p in people.items() if p.is_npc or p.is_visitor}
    lead_before = _leader(before, outsiders)
    mine = before.get(player.id)
    nxt = _next(player, mine)
    seq = max((int(r.seq or 0) for r in rows), default=0) + 1

    if tier is None and coins is None:
        tier = nxt["tier"]
    if tier == STONE or (tier is None and coins is not None):
        if nxt["tier"] != STONE:
            raise GameError(f"The stone comes with the statue. The {nxt['name'].lower()} "
                            "is next.")
        amount = STONE_STEP if coins is None else coins
        if (not isinstance(amount, int) or isinstance(amount, bool) or amount < STONE_STEP
                or amount % STONE_STEP or amount > STONE_MAX):
            raise GameError(f"Your stone grows in steps of {STONE_STEP:,} coppers, up to "
                            f"{STONE_MAX:,} at a time.")
        adjust_coins(player, -amount)
        row = next(r for r in mine["rows"] if r.tier == "statue")
        row.coins = int(row.coins or 0) + amount
        row.seq = seq
        tier_id, kind = "statue", STONE
    else:
        if tier not in TIER:
            raise GameError("The Guild keeps no such fixture.")
        if nxt["tier"] == STONE:
            raise GameError("You have endowed every fixture. Add to your stone instead.")
        if tier != nxt["tier"]:
            have = {r.tier for r in (mine or {}).get("rows", [])}
            if tier in have:
                raise GameError(f"The {TIER[tier]['name'].lower()} already carries your name.")
            raise GameError(f"The {TIER[tier]['name'].lower()} comes after the "
                            f"{nxt['name'].lower()}. One fixture at a time.")
        amount = int(TIER[tier]["price"])
        adjust_coins(player, -amount)
        row = PatronEndowment(world_id=world.id, player_id=player.id, tier=tier,
                              fixture=fixture_name(player, tier), coins=amount,
                              world_day=world.world_day, seq=seq)
        db.add(row)
        tier_id, kind = tier, tier
    await db.flush()
    gained = renown_for(amount)
    grant = await renown_svc.award(db, world, player, gained, "patron", scores=False)
    player.last_active_day = world.world_day

    after = _totals(await _rows(db, world))
    lead_after = _leader(after, outsiders)
    total = int(after[player.id]["total"])
    await emit(db, world, "patron_endowed",
               {"tier": kind, "fixture": row.fixture, "coins": amount, "total": total,
                "renown": gained, "shop": profile_svc.shop_name_of(player)},
               actor=player.id)
    from . import fun as fun_svc        # late: fun imports half the town

    if mine is None:
        await fun_svc.award(db, world, player, ACHIEVEMENT_FIRST)
    title = None
    if lead_after == player.id and lead_before != player.id and not player.is_visitor:
        was = people.get(lead_before) if lead_before else None
        line = f"{profile_svc.shop_name_of(player)} is First Patron of Agora."
        title = {"moved": True, "to": _face(player), "from": _face(was), "line": line}
        await emit(db, world, "patron_title",
                   {"to": player.merchant_name, "shop": profile_svc.shop_name_of(player),
                    "from": was.merchant_name if was else None,
                    "from_shop": profile_svc.shop_name_of(was) if was else None,
                    "total": total}, actor=player.id)
        await fun_svc.award(db, world, player, ACHIEVEMENT_TITLE)
        db.add(CrierPost(
            world_id=world.id, world_day=world.world_day, kind="news",
            title="A new First Patron of Agora",
            body=(f"{profile_svc.shop_name_of(player)} has now endowed {total:,} coppers of "
                  "lamps, benches and stone, more than any shop in town"
                  + (f", and takes the title from {profile_svc.shop_name_of(was)}." if was
                     else ", and is the first to hold the title.")
                  + " The plaques are on the Patrons' Wall in the Guild Hall.")))
    elif (kind != STONE and TIER_IDS.index(kind) >= TIER_IDS.index(CRIER_FROM)
          and not player.is_visitor):
        db.add(CrierPost(
            world_id=world.id, world_day=world.world_day, kind="news",
            title=f"The town has a new {TIER[kind]['name'].lower()}",
            body=(f"{player.merchant_name} of {profile_svc.shop_name_of(player)} paid "
                  f"{amount:,} coppers for it. The brass reads \"{row.fixture}\".")))
    await db.flush()
    return {
        "endowed": {"id": str(row.id), "tier": kind, "tier_name":
                    ("Stone" if kind == STONE else TIER[kind]["name"]),
                    "fixture": row.fixture, "coins": amount, "day": world.world_day},
        "paid": amount, "coins": player.coins,
        "renown_gained": int(grant["amount"]), "renown": int(player.renown or 0),
        "rank": grant["rank"], "rank_up": grant["rank_up"],
        "prestige_up": grant.get("prestige_up"),
        "title": title,
        "patrons": await view(db, world, player),
    }


# -- the morning after -------------------------------------------------------------------

async def dawn_block(db: AsyncSession, world: World, player: Player, day: int) -> dict | None:
    """What happened on the Patrons' Wall on `day`, for the dawn report:
    {"news": [...], "first_patron": {...}} or None on a quiet day."""
    events = (await db.execute(
        select(EconEvent.kind, EconEvent.actor_player_id, EconEvent.payload).where(
            EconEvent.world_id == world.id, EconEvent.world_day == day,
            EconEvent.kind.in_(("patron_endowed", "patron_title")))
        .order_by(EconEvent.id))).all()
    if not events:
        return None
    people = await _people(db, world, {a for _k, a, _p in events if a})
    news = []
    for kind, actor, payload in events:
        p = payload or {}
        who = people.get(actor)
        if who is None or (who.is_visitor and actor != player.id):
            continue
        shop = profile_svc.shop_name_of(who)
        mine = actor == player.id
        if kind == "patron_title":
            news.append({"kind": "title", "shop_name": shop, "mine": mine,
                         "line": f"{shop} is First Patron of Agora."})
        elif p.get("tier") == STONE:
            news.append({"kind": "endowed", "tier": STONE, "fixture": p.get("fixture"),
                         "shop_name": shop, "mine": mine, "coins": int(p.get("coins") or 0),
                         "line": (f"{shop} added {int(p.get('coins') or 0):,} coppers to "
                                  "their stone.")})
        else:
            name = TIER.get(p.get("tier"), {}).get("name", "fixture").lower()
            article = "the upkeep of the" if p.get("tier") == "clock" else "a"
            news.append({"kind": "endowed", "tier": p.get("tier"), "fixture": p.get("fixture"),
                         "shop_name": shop, "mine": mine, "coins": int(p.get("coins") or 0),
                         "line": f"{shop} endowed {article} {name}."})
    if not news:
        return None
    totals = _totals(await _rows(db, world))
    everyone = await _people(db, world, totals)
    lead = _leader(totals, {pid for pid, p in everyone.items() if p.is_npc or p.is_visitor})
    first = None
    if lead is not None:
        p = everyone[lead]
        first = {"name": p.merchant_name, "shop_name": profile_svc.shop_name_of(p),
                 "total": int(totals[lead]["total"]), "mine": lead == player.id}
    # The latest six, newest first: on a busy day the last change of title is
    # the news, not the first lamp of the morning.
    return {"news": news[::-1][:6], "first_patron": first}


# -- seeds and the dev kit ---------------------------------------------------------------

async def seed_endow(db: AsyncSession, world: World, player: Player, tiers: int,
                     stone: int = 0, day: int | None = None) -> int:
    """Give a seeded merchant the first `tiers` fixtures (and `stone` coppers
    on the statue) as if they had been endowed over the term. Nothing is
    charged and no renown is paid: like `shopkit.outfit`, this dresses a life
    that is meant to look already lived. Returns the total now on the wall."""
    rows = await _rows(db, world)
    have = {r.tier: r for r in rows if r.player_id == player.id}
    seq = max((int(r.seq or 0) for r in rows), default=0)
    for tid in TIER_IDS[:max(0, min(len(TIER_IDS), int(tiers)))]:
        if tid in have:
            continue
        seq += 1
        row = PatronEndowment(world_id=world.id, player_id=player.id, tier=tid,
                              fixture=fixture_name(player, tid), coins=TIER[tid]["price"],
                              world_day=world.world_day if day is None else day, seq=seq)
        db.add(row)
        have[tid] = row
    if stone and "statue" in have:
        have["statue"].coins = int(have["statue"].coins or 0) + int(stone) // STONE_STEP * STONE_STEP
    await db.flush()
    return sum(int(r.coins or 0) for r in have.values())
