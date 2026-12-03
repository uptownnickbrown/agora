"""Analytics projections: net worth, Gini, participation, standings, leaderboards.

Net worth is what a merchant has built: coins, plus goods in the pack, plus
what is tied up in the game (coins escrowed in open bids, goods resting in
open stalls and on shop shelves), plus the business itself AT COST (the
shopfront, the kit bought for it, every works at what its tiers cost to build,
a fitted scrubber), minus any Guild loan. Counting the tied-up part and the
business matters: without it, opening a stall, stocking a shop, dressing it or
building a mill dropped you down the standings, which punished exactly the
play we want (balance v3: spending on the shop is never a step down the board).
Earned pieces carry no price and add nothing; rent and upkeep are running
costs and are simply gone.

Everything here is read-only except `record_day_stats`, which the daily close
calls once per day.
"""
from __future__ import annotations

import uuid

from sqlalchemy import and_, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from .. import template as T
from ..models import (
    DbOrder,
    DbTrade,
    EconEvent,
    Facility,
    FishingCatch,
    GuildLoan,
    Inventory,
    Player,
    PlayerCosmetic,
    PlayerDayStat,
    PriceSnapshot,
    ShopListing,
    Streak,
    World,
    WorldDayStat,
)
from . import profile as profile_svc

PARTICIPATION_KINDS = {
    "order_placed", "trade", "gathered", "crafted", "shop_listed", "fishing_cast",
    "puzzle_solved", "puzzle_failed", "merchant_completed", "facility_built",
    "facility_upgraded", "check_answered", "tutor_chat", "license_bid",
    "compact_created", "compact_joined", "rush_finished", "forecast_called",
    "ring_deal",   # a unit grabbed from a cart or sold to a caller at the Auction Ring
}
PARTICIPATION_DAILY_CAP = 12  # diminishing returns on raw action spam

BOARD_ROWS = 20
SHORT_BOARD_ROWS = 10


# -- prices ----------------------------------------------------------------------

async def price_table(db: AsyncSession, world: World,
                      through_day: int | None = None) -> dict[str, int]:
    """Latest official close per good (falling back to the anchor), optionally
    as of the close of `through_day`. One query for the whole table."""
    cond = [PriceSnapshot.world_id == world.id, PriceSnapshot.close.is_not(None)]
    if through_day is not None:
        cond.append(PriceSnapshot.world_day <= through_day)
    latest = (
        select(PriceSnapshot.good_id.label("g"),
               func.max(PriceSnapshot.world_day).label("d"))
        .where(*cond).group_by(PriceSnapshot.good_id).subquery()
    )
    rows = (
        await db.execute(
            select(PriceSnapshot.good_id, PriceSnapshot.close)
            .join(latest, and_(PriceSnapshot.good_id == latest.c.g,
                               PriceSnapshot.world_day == latest.c.d))
            .where(PriceSnapshot.world_id == world.id)
        )
    ).all()
    prices = {g.id: g.anchor for g in T.GOODS.values()}
    for good_id, close in rows:
        if close is not None:
            prices[good_id] = close
    return prices


def _price(prices: dict[str, int], good_id: str) -> int:
    if good_id in prices:
        return prices[good_id]
    good = T.GOODS.get(good_id)
    return good.anchor if good else 0


# -- net worth -------------------------------------------------------------------

def works_cost(kind: str, tier: int, scrubber: bool = False) -> int:
    """What a works cost to bring to `tier` (every tier's build price) plus
    its scrubber: its line in net worth."""
    fdef = T.FACILITIES.get(kind)
    if fdef is None:
        return 0
    tier = max(0, min(int(tier or 0), len(fdef.build_cost)))
    return sum(fdef.build_cost[:tier]) + (T.BALANCE["scrubber_cost"] if scrubber else 0)


def business_cost(cosmetic_ids, works) -> int:
    """The shop (front + bought kit at list price, grades and bought spots at
    cost) and the works (at build cost). `cosmetic_ids` is an iterable of ids
    or a {id: grade} mapping; `works` an iterable of (kind, tier, scrubber)."""
    from . import shopkit   # late: shopkit imports fun, which imports half the town

    return shopkit.list_price(cosmetic_ids) + sum(
        works_cost(kind, tier, scrubber) for kind, tier, scrubber in works)


async def world_net_worths(db: AsyncSession, world: World,
                           prices: dict[str, int] | None = None
                           ) -> dict[uuid.UUID, int]:
    """Net worth of every human merchant in the world, in five queries total
    (not five per player). Keys are player ids."""
    if prices is None:
        prices = await price_table(db, world)
    worth: dict[uuid.UUID, int] = {
        pid: int(coins or 0)
        for pid, coins in (
            await db.execute(select(Player.id, Player.coins).where(
                Player.world_id == world.id, ~Player.is_npc))
        ).all()
    }
    for pid, good_id, qty in (
        await db.execute(select(Inventory.player_id, Inventory.good_id, Inventory.qty)
                         .where(Inventory.world_id == world.id, Inventory.qty > 0))
    ).all():
        if pid in worth:
            worth[pid] += qty * _price(prices, good_id)
    for pid, side, good_id, remaining, price in (
        await db.execute(
            select(DbOrder.player_id, DbOrder.side, DbOrder.good_id,
                   DbOrder.remaining, DbOrder.price)
            .join(Player, Player.id == DbOrder.player_id)
            .where(DbOrder.world_id == world.id, DbOrder.status == "open",
                   ~Player.is_npc))
    ).all():
        if pid not in worth:
            continue
        # A bid holds coins at its limit; a stall holds goods.
        worth[pid] += (remaining * price if side == "buy"
                       else remaining * _price(prices, good_id))
    for pid, good_id, qty in (
        await db.execute(select(ShopListing.player_id, ShopListing.good_id,
                                ShopListing.qty)
                         .where(ShopListing.world_id == world.id, ShopListing.qty > 0))
    ).all():
        if pid in worth:
            worth[pid] += qty * _price(prices, good_id)
    for pid, owed in (
        await db.execute(select(GuildLoan.player_id, func.sum(GuildLoan.outstanding))
                         .where(GuildLoan.world_id == world.id,
                                GuildLoan.outstanding > 0)
                         .group_by(GuildLoan.player_id))
    ).all():
        if pid in worth:
            worth[pid] -= int(owed or 0)
    # The business at cost: buying a front, a piece of kit or a works moves
    # coppers from one line of net worth to another, never off the board.
    # {cosmetic id: grade}: a graded piece counts at what its grades cost too
    kit: dict[uuid.UUID, dict[str, int]] = {}
    for pid, cid, grade in (
        await db.execute(select(PlayerCosmetic.player_id, PlayerCosmetic.cosmetic_id,
                                PlayerCosmetic.grade)
                         .where(PlayerCosmetic.world_id == world.id))
    ).all():
        kit.setdefault(pid, {})[cid] = int(grade or 0)
    works: dict[uuid.UUID, list[tuple]] = {}
    for pid, kind, tier, scrubber in (
        await db.execute(select(Facility.player_id, Facility.kind, Facility.tier,
                                Facility.scrubber)
                         .where(Facility.world_id == world.id))
    ).all():
        works.setdefault(pid, []).append((kind, tier, scrubber))
    for pid in worth:
        if pid in kit or pid in works:
            worth[pid] += business_cost(kit.get(pid, {}), works.get(pid, ()))
    return worth


async def net_worth(db: AsyncSession, world: World, player: Player,
                    price_cache: dict[str, int] | None = None) -> int:
    """One merchant's net worth (same definition as `world_net_worths`).
    `price_cache` is filled on first use and can be shared across calls."""
    if price_cache is None:
        price_cache = {}
    if not price_cache:
        price_cache.update(await price_table(db, world))
    total = int(player.coins or 0)
    for good_id, qty in (
        await db.execute(select(Inventory.good_id, Inventory.qty).where(
            Inventory.world_id == world.id, Inventory.player_id == player.id,
            Inventory.qty > 0))
    ).all():
        total += qty * _price(price_cache, good_id)
    if player.is_npc:
        return total
    for side, good_id, remaining, price in (
        await db.execute(select(DbOrder.side, DbOrder.good_id, DbOrder.remaining,
                                DbOrder.price).where(
            DbOrder.world_id == world.id, DbOrder.player_id == player.id,
            DbOrder.status == "open"))
    ).all():
        total += (remaining * price if side == "buy"
                  else remaining * _price(price_cache, good_id))
    for good_id, qty in (
        await db.execute(select(ShopListing.good_id, ShopListing.qty).where(
            ShopListing.world_id == world.id, ShopListing.player_id == player.id,
            ShopListing.qty > 0))
    ).all():
        total += qty * _price(price_cache, good_id)
    owed = await db.scalar(
        select(func.coalesce(func.sum(GuildLoan.outstanding), 0)).where(
            GuildLoan.world_id == world.id, GuildLoan.player_id == player.id,
            GuildLoan.outstanding > 0)
    )
    kit = {cid: int(grade or 0) for cid, grade in (await db.execute(
        select(PlayerCosmetic.cosmetic_id, PlayerCosmetic.grade).where(
            PlayerCosmetic.player_id == player.id))).all()}
    works = (await db.execute(select(Facility.kind, Facility.tier, Facility.scrubber).where(
        Facility.world_id == world.id, Facility.player_id == player.id))).all()
    return total - int(owed or 0) + business_cost(kit, works)


def gini_bp(values: list[int]) -> int:
    vals = sorted(max(0, v) for v in values)
    n = len(vals)
    s = sum(vals)
    if n == 0 or s == 0:
        return 0
    cum = 0
    weighted = 0
    for i, v in enumerate(vals, start=1):
        weighted += i * v
        cum += v
    g = (2 * weighted) / (n * s) - (n + 1) / n
    return round(g * 10_000)


# -- the daily projection (called by the close) -----------------------------------

async def record_day_stats(db: AsyncSession, world: World) -> dict:
    players = (
        await db.scalars(select(Player).where(Player.world_id == world.id, ~Player.is_npc))
    ).all()
    # participation points today: distinct meaningful actions, capped
    rows = (
        await db.execute(
            select(EconEvent.actor_player_id, EconEvent.kind, func.count())
            .where(EconEvent.world_id == world.id,
                   EconEvent.world_day == world.world_day,
                   EconEvent.actor_player_id.is_not(None),
                   EconEvent.kind.in_(PARTICIPATION_KINDS))
            .group_by(EconEvent.actor_player_id, EconEvent.kind)
        )
    ).all()
    points: dict[uuid.UUID, int] = {}
    for actor_id, kind, count in rows:
        points[actor_id] = points.get(actor_id, 0) + min(3, count)  # diminishing per kind

    await db.flush()  # the bulk reads below must see this close's writes
    worth_by_player = await world_net_worths(db, world)
    class_worths = []   # the enrolled class: what the instructor's Gini describes
    active = 0
    for p in players:
        worth = worth_by_player.get(p.id, int(p.coins or 0))
        pts = min(PARTICIPATION_DAILY_CAP, points.get(p.id, 0))
        if not p.is_visitor:
            class_worths.append(worth)
            if p.last_active_day == world.world_day:
                active += 1
        db.add(PlayerDayStat(world_id=world.id, player_id=p.id, world_day=world.world_day,
                             coins=p.coins, net_worth=worth, participation=pts))

    volume = await db.scalar(
        select(func.coalesce(func.sum(DbTrade.qty), 0)).where(
            DbTrade.world_id == world.id, DbTrade.world_day == world.world_day)
    )
    gini = gini_bp(class_worths)
    db.add(WorldDayStat(world_id=world.id, world_day=world.world_day,
                        gini_bp=gini, total_volume=volume or 0,
                        active_players=active, smog=world.smog,
                        fish_stock=world.fish_stock))
    return {"gini_bp": gini, "volume": volume, "active": active}


# -- standings and leaderboards ---------------------------------------------------

async def roster(db: AsyncSession, world: World,
                 viewer: Player | None = None) -> list[Player]:
    """The merchants a student sees on boards: the enrolled class, plus the
    viewer themself if they are a demo visitor. Other visitors are hidden so a
    busy demo world does not bury the class under drop-ins."""
    players = (
        await db.scalars(select(Player).where(Player.world_id == world.id,
                                              ~Player.is_npc))
    ).all()
    viewer_id = viewer.id if viewer is not None else None
    return [p for p in players if not p.is_visitor or p.id == viewer_id]


def _ranked(players: list[Player], worth: dict[uuid.UUID, int]) -> list[Player]:
    # Ties break on name then id so positions never flicker between polls.
    return sorted(players, key=lambda p: (-worth.get(p.id, 0), p.merchant_name,
                                          str(p.id)))


async def standing(db: AsyncSession, world: World, viewer: Player) -> dict:
    """The viewer's place in the class by net worth: {"pos","of","net_worth"}
    plus the neighbours either side ("ahead"/"behind": name and gap)."""
    players = await roster(db, world, viewer)
    worth = await world_net_worths(db, world)
    order = _ranked(players, worth)
    ids = [p.id for p in order]
    mine = worth.get(viewer.id, int(viewer.coins or 0))
    if viewer.id not in ids:
        return {"pos": None, "of": len(order), "net_worth": mine,
                "ahead": None, "behind": None}
    i = ids.index(viewer.id)

    def neighbour(j: int) -> dict | None:
        if j < 0 or j >= len(order):
            return None
        other = order[j]
        return {"merchant": other.merchant_name,
                "gap": abs(worth.get(other.id, 0) - mine)}

    return {"pos": i + 1, "of": len(order), "net_worth": mine,
            "ahead": neighbour(i - 1), "behind": neighbour(i + 1)}


def _board(rows: list[dict], viewer_id: uuid.UUID | None, limit: int) -> list[dict]:
    """Number the rows, keep the top `limit`, and make sure the viewer's own
    row is present (appended with its true position) so "you" is always on the
    board."""
    for pos, row in enumerate(rows, start=1):
        row["pos"] = pos
    top = rows[:limit]
    if viewer_id is not None and not any(r["you"] for r in top):
        top += [r for r in rows[limit:] if r["you"]]
    for row in top:
        row.pop("_id", None)
    return top


async def leaderboards(db: AsyncSession, world: World,
                       viewer: Player | None = None) -> dict:
    """Class boards. Every merchant row carries identity (portrait, shop name,
    rank, house) and a "you" flag for the viewer; house rows flag the viewer's
    house. `viewer=None` (the close's tournament tally) flags nobody."""
    players = await roster(db, world, viewer)
    by_id = {p.id: p for p in players}
    viewer_id = viewer.id if viewer is not None else None
    teams = await profile_svc.teams_by_id(db, world)
    worth = await world_net_worths(db, world)

    def row(p: Player, **extra) -> dict:
        return {**profile_svc.identity_view(p, teams), "you": p.id == viewer_id,
                "_id": p.id, **extra}

    wealth = [row(p, net_worth=worth.get(p.id, 0)) for p in _ranked(players, worth)]

    renown_rows = [row(p, renown=int(p.renown or 0)) for p in sorted(
        players, key=lambda p: (-(p.renown or 0), p.merchant_name, str(p.id)))]

    streak_rows = (
        await db.scalars(select(Streak).where(Streak.world_id == world.id,
                                              Streak.kind == "puzzle"))
    ).all()
    streaks = [row(by_id[s.player_id], streak=s.count, best=s.best,
                   alive=s.last_day >= world.world_day - 1)
               for s in streak_rows if s.player_id in by_id]
    streaks.sort(key=lambda r: (-r["streak"], -r["best"], r["merchant"]))

    catch = (
        await db.execute(
            select(FishingCatch.player_id, func.max(FishingCatch.weight))
            .where(FishingCatch.world_id == world.id)
            .group_by(FishingCatch.player_id)
        )
    ).all()
    anglers = [row(by_id[pid], weight=weight) for pid, weight in catch
               if pid in by_id and weight]
    anglers.sort(key=lambda r: (-r["weight"], r["merchant"]))

    houses = []
    for team in teams.values():
        members = [p for p in players if p.team_id == team.id]
        view = profile_svc.house_view(team)
        houses.append({
            "house": team.name, "net_worth": sum(worth.get(m.id, 0) for m in members),
            "members": len(members),
            "renown": sum(int(m.renown or 0) for m in members),
            "id": view["id"], "key": view["key"], "color": view["color"],
            "you": viewer is not None and viewer.team_id == team.id,
        })
    houses.sort(key=lambda r: (-r["net_worth"], r["house"]))
    for pos, house in enumerate(houses, start=1):
        house["pos"] = pos

    return {"wealth": _board(wealth, viewer_id, BOARD_ROWS),
            "renown": _board(renown_rows, viewer_id, BOARD_ROWS),
            "puzzle_streaks": _board(streaks, viewer_id, SHORT_BOARD_ROWS),
            "biggest_catch": _board(anglers, viewer_id, SHORT_BOARD_ROWS),
            "houses": houses}


# -- stage 5: what a rush is worth to this merchant ----------------------------------------

async def avg_rush(db: AsyncSession, world: World, player: Player, days: int = 3) -> int:
    """Average takings of the merchant's finished rushes today and over the
    `days` days before it, tips left out; 0 when there has been none. The one
    yardstick the Ring's carts, the Caravan's lots and the errand chest's coin
    crate are sized against, so "a third of a rush" means the same everywhere.
    A pure read."""
    from ..models import RushSession

    row = (await db.execute(
        select(func.count(), func.coalesce(func.sum(RushSession.revenue), 0)).where(
            RushSession.world_id == world.id, RushSession.player_id == player.id,
            RushSession.status == "finished", RushSession.units > 0,
            RushSession.world_day >= world.world_day - int(days),
            RushSession.world_day <= world.world_day))).first()
    n, total = int(row[0] or 0), int(row[1] or 0)
    return total // n if n else 0
