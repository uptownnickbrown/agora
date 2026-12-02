"""Stage 4 seams (integrate4): the slices that landed together still agree.

- the alembic chain is the fixed linear stage-4 order with a single head;
- the caravan's starting ask never IS the hidden limit, on either side, for
  any going price (the formula's 1.35 sits inside the 1.15-1.70 range, so the
  plain number used to land on the reservation for cheap goods);
- the town project's fallback per-head matches the template's beat;
- one student can ring a Ring bell, open a haggle and run a rush on the same
  day, the close settles all of it, and every coin the close moved is an
  event (rent included).
"""
from __future__ import annotations

import pathlib
import random
import re
import uuid

import pytest
from sqlalchemy import func, select

from app import template as T
from app.models import DbOrder, DbTrade, EconEvent, HaggleSession, Player, RingCart
from app.services import caravan
from app.services import project as project_svc
from tests.conftest import hdr

pytestmark = pytest.mark.anyio

VERSIONS = pathlib.Path(__file__).resolve().parents[1] / "alembic" / "versions"
STAGE4 = [("f2b8d0e4a6c9", "d0f6b8c2e4a7"), ("a3c9e1f5b7d0", "f2b8d0e4a6c9"),
          ("b4d0f2a6c8e1", "a3c9e1f5b7d0"), ("c5e1a3b7d9f2", "b4d0f2a6c8e1"),
          ("d6f2b4c8e0a3", "c5e1a3b7d9f2")]


def _chain() -> dict[str, str | None]:
    out = {}
    for f in VERSIONS.glob("*.py"):
        src = f.read_text()
        rev = re.search(r'^revision\s*(?::\s*str)?\s*=\s*["\']([0-9a-f]+)["\']', src, re.M)
        down = re.search(r'^down_revision\s*(?::[^=]+)?=\s*(None|["\']([0-9a-f]+)["\'])', src, re.M)
        if rev:
            out[rev.group(1)] = down.group(2) if down and down.group(2) else None
    return out


def test_the_migration_chain_is_linear_with_the_stage4_order():
    chain = _chain()
    for rev, down in STAGE4:
        assert chain.get(rev) == down, (rev, chain.get(rev), down)
    downs = [d for d in chain.values() if d]
    assert len(downs) == len(set(downs)), "two revisions share a parent (a branch)"
    heads = set(chain) - set(downs)
    # stage 5 adds one revision on top of the stage-4 chain
    assert chain.get("e7a3c5d9f1b4") == "d6f2b4c8e0a3"
    assert heads == {"e7a3c5d9f1b4"}
    # every revision reaches the base
    for rev in chain:
        seen, cur = set(), rev
        while cur is not None:
            assert cur not in seen and cur in chain, cur
            seen.add(cur)
            cur = chain[cur]


@pytest.mark.parametrize("side", ["npc_buys", "npc_sells"])
def test_the_starting_ask_is_never_the_hidden_limit(side):
    rng = random.Random(f"integrate4:{side}")
    goods = list(T.GOODS)
    hits = 0
    for _ in range(4000):
        good = rng.choice(goods)
        going = rng.randint(3, 260)
        lo, hi = caravan.BUY_RANGE if side == "npc_buys" else caravan.SELL_RANGE
        reservation = max(5 if side == "npc_buys" else 3, round(going * rng.uniform(lo, hi)))
        persona = rng.choice(list(caravan.PERSONAS.values()))
        share = rng.uniform(persona.open_lo, persona.open_hi)
        opening = caravan._opening_for(persona, side, reservation, going, share)
        s = HaggleSession(id=uuid.uuid4(), good_id=good, side=side, qty=2,
                          reservation=reservation, visitor=persona.full, portrait=persona.id,
                          offers=[], state="open", opening=opening, current=opening,
                          patience=persona.patience, going=going, talk=[], meta={})
        terms = caravan.terms_of(s)
        ask = caravan._suggested(s, terms)
        assert ask != reservation, (going, reservation, opening, ask)
        assert ask >= 1
        # stable across reads (the nudge comes from the session id, not a fresh roll)
        assert caravan._suggested(s, terms) == ask
        # still on the player's side of the visitor's opening
        if side == "npc_buys":
            assert ask > opening
        else:
            hits += ask < opening
    if side == "npc_sells":
        assert hits > 3900


def test_the_project_fallback_matches_the_template_beat():
    src = pathlib.Path(T.__file__).read_text()
    per_head = {int(x) for x in re.findall(r'"key": "lighthouse", "per_head": (\d+)', src)}
    assert per_head == {project_svc.DEFAULTS["per_head"]}


async def _post(game, who, tail, body=None, expect=200):
    r = await game["client"].post(f"/worlds/{game['world_id']}/{tail}",
                                  headers=hdr(who["token"]), json=body)
    assert r.status_code == expect, (tail, r.text)
    return r.json()


async def test_ring_haggle_and_rush_on_one_day_then_the_close_balances(game):
    client, wid = game["client"], game["world_id"]
    ann = game["students"][0]
    r = await client.post(f"/dev/worlds/{wid}/grant", headers=hdr(ann["token"]),
                          json={"coins": 3000, "goods": {"grain": 20, "bread": 6}})
    assert r.status_code == 200, r.text
    # the shop: stock, tag and run the day's rush to the end
    await _post(game, ann, "shop", {"good_id": "grain", "price": 9, "qty": 8})
    rush = await _post(game, ann, "shop/rush", {})
    if rush.get("session_id"):
        await _post(game, ann, "shop/rush/finish", {"session_id": rush["session_id"]})
    # the Ring: a buy cart left open on purpose (the close must settle it)
    cart = await _post(game, ann, "ring/carts", {"kind": "buy", "good_id": "grain"})
    assert cart["status"] == "open"
    # the Caravan: open and walk
    h = await _post(game, ann, "haggle/open")
    assert h["state"] == "open" and h["reservation"] is None
    await _post(game, ann, "haggle/walk")
    st = (await client.get(f"/worlds/{wid}/state", headers=hdr(ann["token"]))).json()
    assert st["badges"]["ring_cart_open"] is True

    ledger0 = await _ledger(game)
    async with game["session_factory"]() as db:
        last_event = int(await db.scalar(select(func.max(EconEvent.id))) or 0)

    close = await client.post(f"/worlds/{wid}/instructor/close-day",
                              headers=hdr(game["instructor"]["token"]))
    assert close.status_code == 200, close.text

    ledger1 = await _ledger(game)
    async with game["session_factory"]() as db:
        row = await db.get(RingCart, uuid.UUID(cart["id"]))
        assert row.status == "done"
        evs = (await db.scalars(select(EconEvent).where(
            EconEvent.world_id == uuid.UUID(wid), EconEvent.id > last_event))).all()
        opened = (await db.scalars(select(HaggleSession).where(
            HaggleSession.player_id == uuid.UUID(ann["player_id"])))).all()
    assert all(s.state != "open" for s in opened)
    assert "ring_done" in {e.kind for e in evs}
    # every copper the close moved for the humans is a trade or an event (rent included)
    rent = sum(e.payload["coins"] for e in evs if e.kind == "rent_paid")
    overnight = sum(e.payload["qty"] * e.payload["price"] for e in evs
                    if e.kind == "shop_sale" and e.payload.get("via") == "overnight")
    bonus = sum(e.payload.get("coins", 0) for e in evs if e.kind == "daily_bonus")
    assert rent > 0
    assert ledger1["held"] - ledger0["held"] == (
        ledger1["town"] - ledger0["town"]) + overnight + bonus - rent


async def _ledger(game) -> dict:
    """Coins the humans hold (purse + escrow in open bids) and the net coins
    they have taken from the town (NPCs, townsfolk, caravans) in trades."""
    wid = uuid.UUID(game["world_id"])
    async with game["session_factory"]() as db:
        humans = set((await db.scalars(select(Player.id).where(
            Player.world_id == wid, ~Player.is_npc))).all())
        coins = int(await db.scalar(select(func.sum(Player.coins)).where(Player.id.in_(humans))))
        bids = (await db.execute(select(DbOrder.price, DbOrder.remaining).where(
            DbOrder.world_id == wid, DbOrder.side == "buy", DbOrder.status == "open",
            DbOrder.player_id.in_(humans)))).all()
        town = 0
        for t in (await db.scalars(select(DbTrade).where(DbTrade.world_id == wid))).all():
            b, s_ = t.buyer_player_id in humans, t.seller_player_id in humans
            if b and not s_:
                town -= t.price * t.qty
            elif s_ and not b:
                town += t.price * t.qty
    return {"held": coins + sum(p * q for p, q in bids), "town": town}
