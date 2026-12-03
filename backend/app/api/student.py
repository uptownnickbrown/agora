"""Student-facing routes: world state, inventory, actions, shop, facilities,
fun layer, tutor. All world-scoped under /worlds/{world_id}/...
"""
from __future__ import annotations

import uuid

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import func, select

from .. import template as T
from ..deps import DB, CurrentPlayer, CurrentUser, WorldDep
from ..models import (
    CheckAttempt,
    CrierPost,
    DbOrder,
    EconEvent,
    Facility,
    GuildLoan,
    HaggleSession,
    Inventory,
    License,
    PlayerAchievement,
    PlayerCosmetic,
    PuzzleAttempt,
    ShopListing,
    Streak,
    Team,
)
from ..pedagogy import recap as recap_svc
from ..pedagogy import tutor as tutor_svc
from ..services import forecast as forecast_svc
from ..services import caravan as caravan_svc
from ..services import compacts as compacts_svc
from ..services import dawn as dawn_svc
from ..services import errands as errands_svc
from ..services import fun as fun_svc
from ..services import licenses as lic_svc
from ..services import patron as patron_svc
from ..services import production as prod_svc
from ..services import profile as profile_svc
from ..services import renown as renown_svc
from ..services import ring as ring_svc
from ..services import yields as yields_svc
from ..services import shops as shops_svc
from ..services import stats as stats_svc
from ..services import worlds as worlds_svc
from ..services.common import GameError, adjust_coins, emit

router = APIRouter(tags=["student"])


class JoinIn(BaseModel):
    join_code: str


@router.post("/join")
async def join(body: JoinIn, db: DB, user: CurrentUser):
    # [instructor] behind the optional class roster (services/roster.py);
    # with the roster open this is worlds_svc.join_world, unchanged.
    from ..services import roster as roster_svc

    player = await roster_svc.join_world(db, user, body.join_code)
    return {"world_id": str(player.world_id), "player_id": str(player.id),
            "merchant": player.merchant_name, "aptitude": player.aptitude_good}


# Effort this close to the cap is about to be wasted at the next dawn.
EFFORT_BRIMMING_MARGIN = 5


async def _streaks(db, world, player) -> dict:
    """Live streak counts for the HUD. A streak that skipped a day reads 0."""
    rows = (
        await db.scalars(select(Streak).where(Streak.player_id == player.id))
    ).all()
    out = {"login": 0, "puzzle": 0, "login_best": 0, "puzzle_best": 0}
    for s in rows:
        if s.kind not in ("login", "puzzle"):
            continue
        alive = s.last_day >= world.world_day - 1
        out[s.kind] = s.count if alive else 0
        out[f"{s.kind}_best"] = s.best
    return out


async def _badges(db, world, player, *, orders, loan, check, errands, dawn) -> dict:
    """What the town hub should light up. Everything here is a cheap read."""
    today = world.world_day
    puzzle_finished = await db.scalar(
        select(PuzzleAttempt.finished).where(
            PuzzleAttempt.world_id == world.id, PuzzleAttempt.player_id == player.id,
            PuzzleAttempt.world_day == today)
    )
    stocked = await db.scalar(
        select(func.count()).select_from(ShopListing).where(
            ShopListing.world_id == world.id, ShopListing.player_id == player.id,
            ShopListing.qty > 0)
    )
    return {
        "crier_unread": await dawn_svc.crier_unread(db, world, player),
        "puzzle_open": not puzzle_finished,
        # Pip has a question AND you have not answered one today: the badge
        # clears for the day once you do.
        "check_ready": check is not None,   # today's letter is waiting (None once answered)
        # a visitor is at the stall, due, or (for a Trader) a second one is at the gate
        "haggle_open": await caravan_svc.badge_open(db, world, player),
        "open_stalls": sum(1 for o in orders if o.side == "sell"),
        "open_bids": sum(1 for o in orders if o.side == "buy"),
        "shop_empty": not stocked,
        "effort_brimming": player.effort >= T.BALANCE["effort_cap"] - EFFORT_BRIMMING_MARGIN,
        "loan": loan is not None,
        "errands_collectable": errands["collectable"],
        "chest_ready": errands["claimable"],
        "dawn_pending": dawn["pending"],
        # Call It: there is a question today and this student has not called it.
        "forecast_open": await forecast_svc.is_open_for(db, world, player),
        # The Auction Ring: "ring" = bells left today, "ring_cart_open" = a
        # cart of yours is on the clock.
        **(await ring_svc.badge(db, world, player)),
        # The Caravan's weekly grand order, while it wants an answer or a delivery.
        "grand_order": await _grand_order_badge(db, world, player),
    }


async def _grand_order_badge(db, world, player) -> str | None:
    view = await caravan_svc.grand_order_view(db, world, player)
    status = (view or {}).get("status")
    return status if status in ("offered", "accepted") else None


@router.get("/worlds/{world_id}/state")
async def world_state(db: DB, world: WorldDep, player: CurrentPlayer):
    # The one write this GET is allowed (pinned by tests): the daily streak
    # chest. On the first visit of a world day it takes the world's shared
    # gate and the player row lock, as a POST would, and re-reads the row
    # before paying (fun.login_streak); every other poll is a pure read. Keep
    # it first: nothing may be pending on the player when it re-reads.
    # Everything added below it is a pure read.
    daily_bonus = await fun_svc.login_streak(db, world, player)
    invs = (
        await db.scalars(
            select(Inventory).where(Inventory.world_id == world.id,
                                    Inventory.player_id == player.id, Inventory.qty > 0)
        )
    ).all()
    facilities = (
        await db.scalars(
            select(Facility).where(Facility.world_id == world.id,
                                   Facility.player_id == player.id)
        )
    ).all()
    orders = (
        await db.scalars(
            select(DbOrder).where(DbOrder.world_id == world.id,
                                  DbOrder.player_id == player.id,
                                  DbOrder.status == "open")
        )
    ).all()
    achievements = (
        await db.scalars(
            select(PlayerAchievement).where(PlayerAchievement.player_id == player.id)
        )
    ).all()
    cosmetics = (
        await db.scalars(
            select(PlayerCosmetic).where(PlayerCosmetic.player_id == player.id)
        )
    ).all()
    loan = await db.scalar(
        select(GuildLoan).where(GuildLoan.world_id == world.id,
                                GuildLoan.player_id == player.id,
                                GuildLoan.outstanding > 0)
    )
    nudge = await tutor_svc.get_nudge(db, world, player)
    licenses = (
        await db.scalars(
            select(License).where(License.world_id == world.id,
                                  License.player_id == player.id,
                                  ~License.revoked)
        )
    ).all()
    check = await tutor_svc.next_check(db, world, player)
    # -- game layer: identity, rank, standing, the day's errands, hub badges --
    team = await db.get(Team, player.team_id) if player.team_id else None
    standing = await stats_svc.standing(db, world, player)
    errands = await errands_svc.summary(db, world, player)
    dawn = await dawn_svc.dawn_pending(db, world, player)
    badges = await _badges(db, world, player, orders=orders, loan=loan, check=check,
                           errands=errands, dawn=dawn)
    goods = [
        {"id": g.id, "name": g.name, "tier": g.tier,
         "gatherable": g.gatherable, "license_required": g.license_required,
         "aptitude": g.id == player.aptitude_good,
         **({"yield": yields_svc.good_yield(world, player, g.id)} if g.gatherable else {})}
        for g in T.GOODS.values() if g.unlock_week <= world.current_week
    ]
    return {
        "world": {"id": str(world.id), "week": world.current_week,
                  "day": world.world_day, "state": world.state,
                  "market_rules": world.market_rules,
                  "fishing_rules": world.fishing_rules,
                  "smog": world.smog if world.current_week >= 6 else None,
                  "demo": bool((world.config or {}).get("is_demo")),
                  **await dawn_svc.world_extras(db, world)},
        "player": {"id": str(player.id), "merchant": player.merchant_name,
                   "coins": player.coins, "effort": player.effort,
                   "aptitude": player.aptitude_good,
                   "renown": int(player.renown or 0),
                   "rank": renown_svc.rank_view(player.renown or 0),
                   "house": profile_svc.house_view(team),
                   "shop_name": profile_svc.shop_name_of(player),
                   "portrait": profile_svc.portrait_of(player),
                   "profile_set": {"shop_name": player.shop_name is not None,
                                   "portrait": player.portrait is not None},
                   "net_worth": standing["net_worth"],
                   # the reader's plaque on the Patrons' Wall, or None
                   "patron": await patron_svc.brief(db, world, player),
                   "standing": {"pos": standing["pos"], "of": standing["of"],
                                "ahead": standing["ahead"],
                                "behind": standing["behind"]}},
        "goods": goods,
        "inventory": {i.good_id: i.qty for i in invs},
        "facilities": [{"id": str(f.id), "kind": f.kind, "tier": f.tier,
                        "workers": f.workers, "scrubber": f.scrubber,
                        "name": T.FACILITIES[f.kind].name,
                        "output": T.FACILITIES[f.kind].output,
                        "output_per_day": T.FACILITIES[f.kind].output_per_day[
                            min(f.tier, T.FACILITIES[f.kind].max_tier) - 1],
                        "upkeep": T.FACILITIES[f.kind].upkeep[
                            min(f.tier, T.FACILITIES[f.kind].max_tier) - 1]}
                       for f in facilities],
        "open_orders": [{"id": str(o.id), "good_id": o.good_id, "side": o.side,
                         "qty": o.qty, "remaining": o.remaining, "price": o.price,
                         "expires_day": o.expires_day} for o in orders],
        "achievements": [{"id": a.achievement_id,
                          "name": fun_svc.achievement_name(a.achievement_id),
                          "trophy": a.achievement_id.startswith("trophy:"),
                          "day": a.world_day}
                         for a in achievements],
        "cosmetics": [c.cosmetic_id for c in cosmetics],
        "cosmetics_equipped": [c.cosmetic_id for c in cosmetics if c.equipped],
        "loan": {"outstanding": loan.outstanding} if loan else None,
        "nudge": nudge,
        "licenses": sorted({l.good_id for l in licenses}),
        # today's letter is waiting: false once it is answered (practice stays in the Study)
        "check_available": check is not None,
        "daily_bonus": daily_bonus,
        "effort_cap": T.BALANCE["effort_cap"],
        "effort_per_day": T.BALANCE["effort_per_day"],
        "streaks": await _streaks(db, world, player),
        "errands": errands,
        "badges": badges,
        "dawn": dawn,
    }


# -- actions ---------------------------------------------------------------------

class GatherIn(BaseModel):
    good_id: str
    effort: int = Field(gt=0, le=40)
    roll: bool = False


@router.post("/worlds/{world_id}/gather")
async def gather(body: GatherIn, db: DB, world: WorldDep, player: CurrentPlayer):
    qty = await prod_svc.gather(db, world, player, body.good_id, body.effort, roll=body.roll)
    return {"gathered": int(qty), "good_id": body.good_id, "effort_left": player.effort,
            "rolls": qty.rolls, "bumpers": qty.bumpers}


class CraftIn(BaseModel):
    output: str
    runs: int = Field(default=1, gt=0, le=100)


@router.post("/worlds/{world_id}/craft")
async def craft(body: CraftIn, db: DB, world: WorldDep, player: CurrentPlayer):
    qty = await prod_svc.craft(db, world, player, body.output, body.runs)
    return {"crafted": qty, "good_id": body.output, "effort_left": player.effort}


class BuildIn(BaseModel):
    kind: str


@router.post("/worlds/{world_id}/facilities")
async def build(body: BuildIn, db: DB, world: WorldDep, player: CurrentPlayer):
    fac = await prod_svc.build_facility(db, world, player, body.kind)
    return {"facility_id": str(fac.id), "kind": fac.kind, "tier": fac.tier}


@router.post("/worlds/{world_id}/facilities/{facility_id}/upgrade")
async def upgrade(facility_id: uuid.UUID, db: DB, world: WorldDep, player: CurrentPlayer):
    fac = await prod_svc.upgrade_facility(db, world, player, facility_id)
    return {"facility_id": str(fac.id), "tier": fac.tier}


class HireIn(BaseModel):
    workers: int = Field(ge=0, le=12)


@router.post("/worlds/{world_id}/facilities/{facility_id}/workers")
async def hire(facility_id: uuid.UUID, body: HireIn, db: DB, world: WorldDep,
               player: CurrentPlayer):
    fac = await prod_svc.hire_workers(db, world, player, facility_id, body.workers)
    return {"facility_id": str(fac.id), "workers": fac.workers}


@router.post("/worlds/{world_id}/facilities/{facility_id}/scrubber")
async def scrubber(facility_id: uuid.UUID, db: DB, world: WorldDep, player: CurrentPlayer):
    fac = await prod_svc.buy_scrubber(db, world, player, facility_id)
    return {"facility_id": str(fac.id), "scrubber": True}


# -- shop --------------------------------------------------------------------------

class ListingIn(BaseModel):
    good_id: str
    price: int = Field(gt=0)
    qty: int = Field(ge=0)


@router.post("/worlds/{world_id}/shop")
async def set_listing(body: ListingIn, db: DB, world: WorldDep, player: CurrentPlayer):
    listing = await shops_svc.set_listing(db, world, player, body.good_id,
                                          body.price, body.qty)
    return {"good_id": listing.good_id, "price": listing.price, "qty": listing.qty,
            "sold_total": listing.sold_total}


@router.get("/worlds/{world_id}/shop")
async def my_shop(db: DB, world: WorldDep, player: CurrentPlayer):
    listings = (
        await db.scalars(
            select(ShopListing).where(ShopListing.world_id == world.id,
                                      ShopListing.player_id == player.id)
        )
    ).all()
    # Last night's till, from the event log — the player's own demand curve.
    sales = (
        await db.scalars(
            select(EconEvent.payload).where(
                EconEvent.world_id == world.id,
                EconEvent.actor_player_id == player.id,
                EconEvent.kind == "shop_sale",
                EconEvent.world_day == world.world_day - 1)
        )
    ).all()
    # `sold_yesterday` is what the overnight shoppers bought after the keeper
    # left (the badge on the shelf); a rush is already in the purse when its
    # bell rings and is reported apart, as `rush_yesterday`.
    ysold: dict[str, int] = {}
    yrush: dict[str, int] = {}
    for pl in sales:
        book = yrush if pl.get("via") == "rush" else ysold
        book[pl["good"]] = book.get(pl["good"], 0) + int(pl.get("qty") or 0)
    return [{"good_id": l.good_id, "price": l.price, "qty": l.qty,
             "sold_total": l.sold_total,
             "sold_yesterday": ysold.get(l.good_id, 0),
             "rush_yesterday": yrush.get(l.good_id, 0)} for l in listings]


# -- guild loan (anti-ruin) -----------------------------------------------------------

@router.post("/worlds/{world_id}/fresh-start")
async def fresh_start(db: DB, world: WorldDep, player: CurrentPlayer):
    if player.coins >= 30:
        raise GameError("the Guild only lends to the truly broke (under 30 coppers)")
    existing = await db.scalar(
        select(GuildLoan).where(GuildLoan.world_id == world.id,
                                GuildLoan.player_id == player.id,
                                GuildLoan.outstanding > 0)
    )
    if existing:
        raise GameError("you already carry a Guild loan")
    amount = T.BALANCE["fresh_start_coins"]
    db.add(GuildLoan(world_id=world.id, player_id=player.id, principal=amount,
                     outstanding=amount, rate_bp_per_day=T.BALANCE["fresh_start_rate_bp"]))
    adjust_coins(player, amount)
    player.bankrupt_resets += 1
    await emit(db, world, "loan_taken", {"amount": amount}, actor=player.id)
    return {"granted": amount, "message": "The Guild believes in second acts. "
                                          "Interest is gentle but real — mind it."}


# -- crier, leaderboards, compacts, licenses, recap ------------------------------------

@router.get("/worlds/{world_id}/crier")
async def crier(db: DB, world: WorldDep, player: CurrentPlayer, limit: int = 20):
    posts = (
        await db.scalars(
            select(CrierPost).where(CrierPost.world_id == world.id)
            .order_by(CrierPost.world_day.desc(), CrierPost.created_at.desc())
            .limit(min(limit, 50))
        )
    ).all()
    return [{"day": p.world_day, "kind": p.kind, "title": p.title, "body": p.body}
            for p in posts]


@router.get("/worlds/{world_id}/leaderboards")
async def leaderboards(db: DB, world: WorldDep, player: CurrentPlayer):
    return await stats_svc.leaderboards(db, world, viewer=player)


@router.get("/worlds/{world_id}/compacts")
async def list_compacts(db: DB, world: WorldDep, player: CurrentPlayer):
    return await compacts_svc.list_compacts(db, world)


class CompactIn(BaseModel):
    name: str
    kind: str
    terms: dict = {}


@router.post("/worlds/{world_id}/compacts")
async def create_compact(body: CompactIn, db: DB, world: WorldDep, player: CurrentPlayer):
    compact = await compacts_svc.create_compact(db, world, player, body.name,
                                                body.kind, body.terms)
    return {"compact_id": str(compact.id)}


@router.post("/worlds/{world_id}/compacts/{compact_id}/join")
async def join_compact(compact_id: uuid.UUID, db: DB, world: WorldDep,
                       player: CurrentPlayer):
    await compacts_svc.join_compact(db, world, player, compact_id)
    return {"joined": True}


@router.post("/worlds/{world_id}/compacts/{compact_id}/leave")
async def leave_compact(compact_id: uuid.UUID, db: DB, world: WorldDep,
                        player: CurrentPlayer):
    await compacts_svc.leave_compact(db, world, player, compact_id)
    return {"left": True}


class BidIn(BaseModel):
    auction_id: str
    amount: int = Field(gt=0)


@router.post("/worlds/{world_id}/license-bids")
async def bid_license(body: BidIn, db: DB, world: WorldDep, player: CurrentPlayer):
    await lic_svc.submit_bid(db, world, player, body.auction_id, body.amount)
    return {"bid": body.amount, "auction": body.auction_id,
            "note": "Sealed. Not even Pip knows the other bids."}


@router.get("/worlds/{world_id}/license-auctions")
async def open_auctions(db: DB, world: WorldDep, player: CurrentPlayer):
    """Open sealed-bid auctions (the Crier announces them; this lists them)."""
    from ..models import LicenseBid, ScheduledEvent

    events = (
        await db.scalars(
            select(ScheduledEvent).where(
                ScheduledEvent.world_id == world.id,
                ScheduledEvent.kind == "license_auction_close",
                ~ScheduledEvent.executed,
            )
        )
    ).all()
    out = []
    for e in events:
        my_bid = await db.scalar(
            select(LicenseBid.amount).where(
                LicenseBid.world_id == world.id,
                LicenseBid.auction_id == e.params.get("auction_id", ""),
                LicenseBid.player_id == player.id,
            )
        )
        out.append({"auction_id": e.params.get("auction_id"),
                    "good": e.params.get("good"),
                    "licenses": e.params.get("licenses"),
                    "closes_day": e.world_day, "my_bid": my_bid})
    return out


@router.get("/worlds/{world_id}/recap")
async def my_recap(db: DB, world: WorldDep, player: CurrentPlayer):
    if world.state not in ("epilogue", "archived") and world.current_week < 7:
        raise HTTPException(403, "recaps unlock in the epilogue")
    return await recap_svc.your_economic_story(db, world, player)
