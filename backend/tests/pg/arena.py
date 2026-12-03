"""The harness behind the Postgres concurrency suite: one world on a real
Postgres, driven through the real ASGI app, plus a ledger to check it with."""
from __future__ import annotations

import asyncio
import random
import time
import uuid

from sqlalchemy import func, select, update

from app import models as M
from tests.conftest import hdr, join, make_world, register


class Arena:
    """One world on a real Postgres, driven through the real ASGI app."""

    def __init__(self, engine, factory, client):
        self.engine, self.factory, self.client = engine, factory, client
        self.instructor: dict = {}
        self.wid: str = ""
        self.students: list[dict] = []

    # -- setup ------------------------------------------------------------------

    async def open_world(self, students: int, *, quiet: bool = True, week: int = 2) -> "Arena":
        self.instructor = await register(self.client, name="Prof. Marshall")
        world = await make_world(self.client, self.instructor["token"],
                                 expected_students=max(8, students))
        self.wid = world["world_id"]
        for i in range(students):
            s = await register(self.client, name=f"Student {i}")
            j = await join(self.client, s["token"], world["join_code"])
            self.students.append({**s, **j})
        for _ in range(week - 1):
            r = await self.post_instructor("advance-week")
            assert r.status_code == 200, r.text
        if quiet:
            await self.quiet_town()
        return self

    @property
    def world_id(self) -> uuid.UUID:
        return uuid.UUID(self.wid)

    async def quiet_town(self) -> None:
        async with self.factory() as db, db.begin():
            await db.execute(update(M.NPCSchedule).where(
                M.NPCSchedule.world_id == self.world_id).values(paused=True))
            npcs = (await db.scalars(select(M.Player.id).where(
                M.Player.world_id == self.world_id, M.Player.is_npc))).all()
            await db.execute(update(M.DbOrder).where(
                M.DbOrder.world_id == self.world_id, M.DbOrder.player_id.in_(npcs),
                M.DbOrder.status == "open").values(status="cancelled"))

    async def wake_town(self) -> None:
        async with self.factory() as db, db.begin():
            await db.execute(update(M.NPCSchedule).where(
                M.NPCSchedule.world_id == self.world_id).values(paused=False, state=None))

    async def tick_due(self, ago: float = 3600.0) -> None:
        """Make the world's pulse stamp stale, so the next pulse must tick."""
        async with self.factory() as db, db.begin():
            world = await db.get(M.World, self.world_id)
            clock = dict((world.config or {}).get("market_tick") or {})
            clock["at"] = time.time() - ago
            world.config = {**(world.config or {}), "market_tick": clock}

    async def grant(self, student: dict, *, coins: int | None = None,
                    effort: int | None = None, goods: dict[str, int] | None = None) -> None:
        """Set a student's coins / effort and ADD goods, straight in the DB."""
        pid = uuid.UUID(student["player_id"])
        async with self.factory() as db, db.begin():
            p = await db.get(M.Player, pid)
            if coins is not None:
                p.coins = coins
            if effort is not None:
                p.effort = effort
            for good, qty in (goods or {}).items():
                inv = await db.scalar(select(M.Inventory).where(
                    M.Inventory.world_id == self.world_id, M.Inventory.player_id == pid,
                    M.Inventory.good_id == good))
                if inv is None:
                    db.add(M.Inventory(world_id=self.world_id, player_id=pid,
                                       good_id=good, qty=qty))
                else:
                    inv.qty += qty

    # -- requests ---------------------------------------------------------------

    def url(self, path: str) -> str:
        return f"/worlds/{self.wid}/{path.lstrip('/')}"

    async def post(self, student: dict, path: str, json: dict | None = None):
        return await self.client.post(self.url(path), headers=hdr(student["token"]),
                                      json=json if json is not None else {})

    async def get(self, student: dict, path: str):
        return await self.client.get(self.url(path), headers=hdr(student["token"]))

    async def delete(self, student: dict, path: str):
        return await self.client.delete(self.url(path), headers=hdr(student["token"]))

    async def post_instructor(self, path: str, json: dict | None = None):
        return await self.client.post(self.url(f"instructor/{path}"),
                                      headers=hdr(self.instructor["token"]),
                                      json=json if json is not None else {})

    async def order(self, student: dict, good: str, side: str, qty: int,
                    price: int | None, ttl_days: int = 1):
        return await self.post(student, "orders", {
            "good_id": good, "side": side, "qty": qty, "price": price,
            "ttl_days": ttl_days})

    # -- the ledger -------------------------------------------------------------

    async def player(self, student: dict) -> M.Player:
        async with self.factory() as db:
            return await db.get(M.Player, uuid.UUID(student["player_id"]))

    async def held(self, student: dict, good: str) -> int:
        async with self.factory() as db:
            return int(await db.scalar(select(M.Inventory.qty).where(
                M.Inventory.world_id == self.world_id,
                M.Inventory.player_id == uuid.UUID(student["player_id"]),
                M.Inventory.good_id == good)) or 0)

    async def world(self) -> M.World:
        async with self.factory() as db:
            return await db.get(M.World, self.world_id)

    async def ledger(self, good: str = "grain") -> dict:
        """What the humans of this world own, escrow included: coins + coins
        escrowed in open bids, and `good` loose + escrowed in open asks. Also
        the net units of `good` and net coins that came from the town."""
        w = self.world_id
        async with self.factory() as db:
            humans = set((await db.scalars(select(M.Player.id).where(
                M.Player.world_id == w, ~M.Player.is_npc))).all())
            coins = int(await db.scalar(select(func.coalesce(func.sum(M.Player.coins), 0))
                                        .where(M.Player.id.in_(humans))))
            bids = (await db.execute(select(M.DbOrder.price, M.DbOrder.remaining).where(
                M.DbOrder.world_id == w, M.DbOrder.side == "buy", M.DbOrder.status == "open",
                M.DbOrder.player_id.in_(humans)))).all()
            loose = int(await db.scalar(select(func.coalesce(func.sum(M.Inventory.qty), 0)).where(
                M.Inventory.world_id == w, M.Inventory.good_id == good,
                M.Inventory.player_id.in_(humans))))
            asks = int(await db.scalar(select(func.coalesce(func.sum(M.DbOrder.remaining), 0)).where(
                M.DbOrder.world_id == w, M.DbOrder.good_id == good, M.DbOrder.side == "sell",
                M.DbOrder.status == "open", M.DbOrder.player_id.in_(humans))))
            trades = (await db.scalars(select(M.DbTrade).where(M.DbTrade.world_id == w))).all()
            town_goods = town_coins = 0
            for t in trades:
                buyer_h, seller_h = t.buyer_player_id in humans, t.seller_player_id in humans
                if buyer_h and not seller_h:
                    town_coins -= t.price * t.qty
                    town_goods += t.qty if t.good_id == good else 0
                elif seller_h and not buyer_h:
                    town_coins += t.price * t.qty
                    town_goods -= t.qty if t.good_id == good else 0
            # a student's order that was closed as expired/cancelled AFTER it had
            # been filled: the tell-tale of an escrow refunded on top of a fill
            ghosts = int(await db.scalar(select(func.count()).select_from(M.DbOrder).where(
                M.DbOrder.world_id == w, M.DbOrder.status.in_(["expired", "cancelled"]),
                M.DbOrder.remaining == 0, M.DbOrder.player_id.in_(humans))))
            town_ghosts = int(await db.scalar(select(func.count()).select_from(M.DbOrder).where(
                M.DbOrder.world_id == w, M.DbOrder.status.in_(["expired", "cancelled"]),
                M.DbOrder.remaining == 0, M.DbOrder.player_id.not_in(humans))))
        return {"coins": coins + sum(p * r for p, r in bids),
                "goods": loose + asks, "town_coins": town_coins, "town_goods": town_goods,
                "ghosts": ghosts, "town_ghosts": town_ghosts}

    async def events(self, kind: str, student: dict | None = None) -> list[M.EconEvent]:
        async with self.factory() as db:
            q = select(M.EconEvent).where(M.EconEvent.world_id == self.world_id,
                                          M.EconEvent.kind == kind)
            if student is not None:
                q = q.where(M.EconEvent.actor_player_id == uuid.UUID(student["player_id"]))
            return list((await db.scalars(q)).all())


async def together(*coros, jitter: float = 0.0):
    """Run coroutines at once (optionally each after a small random delay)."""
    async def late(c):
        if jitter:
            await asyncio.sleep(random.uniform(0, jitter))
        return await c

    return await asyncio.gather(*[late(c) for c in coros])
