"""Guild Hall reads that the v1 routes never had. Paths are under /worlds/{world_id}.

GET /license-auctions/results: after a Crown licence auction closes, who bid
what (sealed bids are public once the bell has rung). Read-only."""
from __future__ import annotations

from fastapi import APIRouter
from sqlalchemy import select

from ..deps import DB, CurrentPlayer, WorldDep
from ..models import License, LicenseBid, Player, ScheduledEvent
from ..services import profile as profile_svc

router = APIRouter(tags=["guild"])


@router.get("/worlds/{world_id}/license-auctions/results")
async def license_auction_results(db: DB, world: WorldDep, player: CurrentPlayer):
    """Closed auctions, newest first: `[{auction_id, good, licenses, day,
    bids: [{merchant, portrait, amount, won, you}]}]`, bids highest first."""
    closed = (
        await db.scalars(
            select(ScheduledEvent)
            .where(ScheduledEvent.world_id == world.id,
                   ScheduledEvent.kind == "license_auction_close", ScheduledEvent.executed)
            .order_by(ScheduledEvent.world_day.desc())
        )
    ).all()
    out = []
    for ev in closed:
        auction_id = ev.params.get("auction_id", "")
        good = ev.params.get("good", "")
        bids = (
            await db.scalars(
                select(LicenseBid)
                .where(LicenseBid.world_id == world.id, LicenseBid.auction_id == auction_id)
                .order_by(LicenseBid.amount.desc(), LicenseBid.created_at)
            )
        ).all()
        winners = {
            (lic.player_id, lic.price_paid)
            for lic in (
                await db.scalars(
                    select(License).where(License.world_id == world.id, License.good_id == good,
                                          License.source == "auction")
                )
            ).all()
        }
        rows = []
        for b in bids:
            bidder = await db.get(Player, b.player_id)
            if bidder is None or bidder.is_visitor:
                continue
            rows.append({"merchant": bidder.merchant_name, "portrait": profile_svc.portrait_of(bidder),
                         "amount": b.amount, "won": (b.player_id, b.amount) in winners,
                         "you": b.player_id == player.id})
        out.append({"auction_id": auction_id, "good": good, "licenses": ev.params.get("licenses"),
                    "day": ev.world_day, "bids": rows})
    return out
