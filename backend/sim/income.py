"""The income curve: a class living all seven weeks through the REAL service
layer, shops included, with every copper of income and spending booked.

`sim/classroom.py` measures the market design on the bare engine (weeks 1-2,
no shops). Balance v3 needs the other half: what a casual, an engaged and a
top student actually EARN per day in each week once they stock a shop, run
the rush, sell overnight, do errands and open the chest, and what is left in
the purse after they spend like students. Prices and rewards in template.py
are set from this table (BALANCE.md quotes it).

    python -m sim.income                    # 24 students, 49 days, the table
    python -m sim.income --n 12 --days 25   # a shorter look
    python -m sim.income --no-spend         # income only: nobody buys anything
    python -m sim.income --skilled 2        # two of the class play like the playtesters

Operating income for a day = the change in the purse + what was spent that
day on things that last (kit, fronts, works, scrubbers, licences, the town
project). Upkeep, wages, rent and inputs are running costs and stay netted.
"""
from __future__ import annotations

import argparse
import asyncio
import os
import random
import statistics
import sys

os.environ.setdefault("AGORA_ENV", "test")
os.environ.setdefault("AGORA_DEV_TOOLS", "true")

from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app import template as T
from app.db import Base
from app.models import EconEvent, Player, User, World
from app.services import worlds as worlds_svc
from app.services.close import run_daily_close
from app.services.npc import refresh_npc_orders
from tests.bots import PERSONAS, Bot, class_day, form_cartel

# Coins that left the purse for something that lasts: {event kind: payload key}.
CAPITAL_EVENTS = {
    "kit_bought": "price", "facility_built": "cost", "facility_upgraded": "cost",
    "scrubber_fitted": "cost", "license_granted": "price", "project_contribution": "coins",
    "kit_graded": "price", "patron_endowed": "coins", "ring_prize_won": "paid",
}
# Coins that arrived from outside the market, by faucet (for the breakdown).
FAUCET_EVENTS = {
    "forecast_reward": ("forecast", "coins"), "daily_bonus": ("streak", "coins"),
    "merchant_completed": ("caravan", "reward"), "rent_paid": ("rent", "coins"),
}
ENGAGEMENT = ("top", "engaged", "engaged", "casual")     # dealt round-robin


TIER_ORDER = ("casual", "engaged", "top", "skilled")


async def build(n: int, seed: str, *, shopkeeper: bool = True, skilled: int = 0):
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    factory = async_sessionmaker(engine, expire_on_commit=False)
    async with factory() as db:
        async with db.begin():
            prof = User(email="prof@sim.edu", display_name="Prof. Sim", is_instructor=True)
            db.add(prof)
            await db.flush()
            world = await worlds_svc.create_world(
                db, prof, "Econ 101", "Sim",
                {"expected_students": n, "pacing": "calendar", "rng_seed": seed})
            bots: list[Bot] = []
            for i in range(n):
                persona = PERSONAS[i % len(PERSONAS)]
                u = User(email=f"sim{i}@sim.edu", display_name=f"{persona.title()} {i}")
                db.add(u)
                await db.flush()
                player = await worlds_svc.join_world(db, u, world.join_code)
                bot = Bot(player_id=player.id, persona=persona, shopkeeper=shopkeeper,
                          rng=random.Random(i * 7))
                if hasattr(bot, "engagement"):
                    bot.engagement = ENGAGEMENT[(i // len(PERSONAS) + i) % len(ENGAGEMENT)]
                bots.append(bot)
            # The skilled players take seats spread through the class (one of
            # each specialty first), so they are not all bakers.
            step = max(1, n // max(1, skilled)) if skilled else 0
            for k in range(min(skilled, n)):
                bots[(k * step + 1) % n].engagement = "skilled"
            tycoons = [b for b in bots if b.persona == "tycoon"]
            if tycoons:
                tycoons[0].auction = "glowdye-1"
            if len(tycoons) > 1:
                tycoons[1].auction = "glowdye-2"
            await refresh_npc_orders(db, world)
            return engine, factory, world.id, bots


async def run(n: int = 24, days: int = 49, seed: str = "income-curve", *,
              spend: bool = True, shopkeeper: bool = True, each=None,
              skilled: int = 0) -> dict:
    """Play `days` days. Returns {"days": [{pid: {"coins", "income", "capital",
    "faucets": {...}}}], "bots": [...], "final": {pid: {...}}}."""
    from sim.wants import wants as wants_of

    engine, factory, world_id, bots = await build(n, seed, shopkeeper=shopkeeper,
                                                  skilled=skilled)
    for b in bots:
        if hasattr(b, "spender"):
            b.spender = spend
    by_pid = {b.player_id: b for b in bots}
    out_days: list[dict] = []
    cartel = False
    last_event = 0
    for day in range(1, days + 1):
        async with factory() as db:
            async with db.begin():
                world = await db.get(World, world_id)
                week = world.current_week
                before = {p.id: p.coins for p in (await db.scalars(
                    select(Player).where(Player.world_id == world_id,
                                         Player.is_npc.is_(False)))).all()}
                if week >= 7 and not cartel:
                    await form_cartel(db, world, bots)
                    cartel = True
                await class_day(db, world, bots, day, week, each=each)
                await run_daily_close(db, world)
                after = {p.id: p for p in (await db.scalars(
                    select(Player).where(Player.world_id == world_id,
                                         Player.is_npc.is_(False)))).all()}
                rows = (await db.execute(
                    select(EconEvent.id, EconEvent.kind, EconEvent.actor_player_id,
                           EconEvent.payload).where(
                        EconEvent.world_id == world_id, EconEvent.id > last_event,
                        EconEvent.kind.in_([*CAPITAL_EVENTS, *FAUCET_EVENTS, "shop_sale",
                                            "errand_chest", "chest_opened", "errand_chest_claimed"])))).all()
                rec = {pid: {"coins": p.coins, "capital": 0, "faucets": {},
                             "renown": int(p.renown or 0), "week": week}
                       for pid, p in after.items()}
                for eid, kind, actor, payload in rows:
                    last_event = max(last_event, eid)
                    r = rec.get(actor)
                    if r is None:
                        continue
                    payload = payload or {}
                    f = r["faucets"]
                    if kind == "scrubber_fitted":
                        r["capital"] += int(payload.get("cost") or T.BALANCE["scrubber_cost"])
                    elif kind in CAPITAL_EVENTS:
                        r["capital"] += int(payload.get(CAPITAL_EVENTS[kind]) or 0)
                    elif kind in FAUCET_EVENTS:
                        name, key = FAUCET_EVENTS[kind]
                        f[name] = f.get(name, 0) + int(payload.get(key) or 0)
                    elif kind == "shop_sale":
                        via = payload.get("via") or "shop"
                        coins = int(payload.get("qty") or 0) * int(payload.get("price") or 0)
                        f[via] = f.get(via, 0) + coins
                        if payload.get("tip"):
                            f["tips"] = f.get("tips", 0) + int(payload["tip"])
                    elif payload.get("kind") == "coins":
                        f["chest"] = f.get("chest", 0) + int(payload.get("gained") or 0)
                for pid, r in rec.items():
                    r["income"] = r["coins"] - before.get(pid, 0) + r["capital"]
                # What is left to want, for the skilled players (section A's
                # acceptance test): read after the close, like the morning after.
                for b in bots:
                    if b.engagement == "skilled":
                        rec[b.player_id]["wants"] = await wants_of(db, world, after[b.player_id])
                out_days.append(rec)
    final = {}
    async with factory() as db:
        from app.services import stats as stats_svc

        world = await db.get(World, world_id)
        for b in bots:
            p = await db.get(Player, b.player_id)
            try:
                worth = await stats_svc.net_worth(db, world, p)
            except Exception:           # the signature is not ours to pin here
                worth = None
            final[p.id] = {"coins": p.coins, "renown": int(p.renown or 0), "worth": worth}
    await engine.dispose()
    return {"days": out_days, "bots": bots, "final": final, "by_pid": by_pid}


def _pct(xs: list[int], q: float) -> int:
    if not xs:
        return 0
    xs = sorted(xs)
    return xs[min(len(xs) - 1, max(0, round(q * (len(xs) - 1))))]


def table(result: dict) -> str:
    """Income per day by week and engagement tier, the faucet split, and the
    purse distribution on the seeded days (weeks 2, 4 and 6)."""
    days, by_pid = result["days"], result["by_pid"]
    tiers = sorted({getattr(b, "engagement", "engaged") for b in by_pid.values()},
                   key=lambda t: TIER_ORDER.index(t) if t in TIER_ORDER else 9)
    lines = ["INCOME PER DAY (median student of each tier; coppers, capital spending added back)",
             "week  " + "  ".join(f"{t:>8}" for t in tiers) + "   class median   class p90"]
    weeks = sorted({next(iter(d.values()))["week"] for d in days})
    for w in weeks:
        wdays = [d for d in days if next(iter(d.values()))["week"] == w]
        per: dict = {}
        for pid in by_pid:
            per[pid] = sum(d[pid]["income"] for d in wdays) / len(wdays)
        cells = []
        for t in tiers:
            xs = [v for pid, v in per.items()
                  if getattr(by_pid[pid], "engagement", "engaged") == t]
            cells.append(f"{statistics.median(xs):8.0f}" if xs else f"{'-':>8}")
        allv = list(per.values())
        lines.append(f"{w:>4}  " + "  ".join(cells)
                     + f"   {statistics.median(allv):12.0f}   {_pct([round(v) for v in allv], 0.9):9d}")
    lines.append("")
    lines.append("FAUCETS (coppers per student per day, class mean)")
    names = sorted({k for d in days for r in d.values() for k in r["faucets"]})
    lines.append("week  " + "  ".join(f"{k:>9}" for k in names))
    for w in weeks:
        wdays = [d for d in days if next(iter(d.values()))["week"] == w]
        tot = {k: 0 for k in names}
        for d in wdays:
            for r in d.values():
                for k, v in r["faucets"].items():
                    tot[k] += v
        denom = len(wdays) * len(by_pid)
        lines.append(f"{w:>4}  " + "  ".join(f"{tot[k] / denom:9.1f}" for k in names))
    lines.append("")
    lines.append("PURSES (coppers in hand at the close of the day)")
    lines.append("day (week)      min     p25  median     p75     max   capital spent so far (median)")
    for day in (11, 25, 39, 49):
        if day > len(days):
            continue
        d = days[day - 1]
        xs = [r["coins"] for r in d.values()]
        cap = [sum(dd[pid]["capital"] for dd in days[:day]) for pid in by_pid]
        lines.append(f"{day:>3} ({(day - 1) // 7 + 1})   {min(xs):7d} {_pct(xs, .25):7d} "
                     f"{_pct(xs, .5):7d} {_pct(xs, .75):7d} {max(xs):7d}   {_pct(cap, .5):7d}")
    lines.append("")
    lines.append("RENOWN (median / top) by day: " + ", ".join(
        f"d{day}: {_pct([r['renown'] for r in days[day - 1].values()], .5)}"
        f"/{max(r['renown'] for r in days[day - 1].values())}"
        for day in (7, 14, 21, 28, 35, 42, 49) if day <= len(days)))
    # The ladder, as the class finishes on it (final fix round: is the top
    # rank and a star within a term's reach?).
    from app.services import renown as renown_svc

    lines.append("RENOWN p75 by day: " + ", ".join(
        f"d{day}: {_pct([r['renown'] for r in days[day - 1].values()], .75)}"
        for day in (7, 14, 21, 28, 35, 42, 49) if day <= len(days)))
    for day in (35, 49):
        if day > len(days):
            continue
        xs = sorted((r["renown"] for r in days[day - 1].values()), reverse=True)
        ranks: dict[str, int] = {}
        for x in xs:
            name = renown_svc.rank_of(x).name
            ranks[name] = ranks.get(name, 0) + 1
        stars = [renown_svc.prestige_stars(x) for x in xs]
        lines.append(f"RANKS at day {day}: " + ", ".join(
            f"{n} {ranks[n]}" for n in (r.name for r in renown_svc.RANKS) if n in ranks)
            + f"; prestige stars held: {sorted((s for s in stars if s), reverse=True) or 'none'}")
    sk = skilled_table(result)
    if sk:
        lines += ["", sk]
    return "\n".join(lines)


def skilled_stats(result: dict) -> list[dict]:
    """Per week, for the skilled players: rush takings a day (median and
    best day), income a day, the purse at the week's last close, and the
    stage-5 acceptance test (things wanted and out of reach; things within two
    days' reach)."""
    days, by_pid = result["days"], result["by_pid"]
    pids = [pid for pid, b in by_pid.items() if b.engagement == "skilled"]
    if not pids:
        return []
    out = []
    weeks = sorted({next(iter(d.values()))["week"] for d in days})
    for w in weeks:
        idx = [i for i, d in enumerate(days) if next(iter(d.values()))["week"] == w]
        rush, income, purse, cannot, reach, fails, strict = [], [], [], [], [], 0, 0
        for i in idx:
            for pid in pids:
                r = days[i][pid]
                f = r["faucets"]
                rush.append(f.get("rush", 0) + f.get("tips", 0))
                income.append(r["income"])
                recent = [days[j][pid]["income"] for j in range(max(0, i - 2), i + 1)]
                per_day = max(0, sum(recent) / len(recent))
                wants = r.get("wants") or []
                c = sum(1 for x in wants if x["price"] > r["coins"])
                k = sum(1 for x in wants if x["price"] <= r["coins"] + 2 * per_day)
                cannot.append(c)
                reach.append(k)
                if i + 1 >= 8 and (c < 2 or k < 1):
                    fails += 1
                # the stricter reading: only things buyable today in one tap
                # (the NEXT grade, the NEXT fixture), nothing further up a ladder
                c1 = sum(1 for x in wants if x.get("next") and x["price"] > r["coins"])
                if i + 1 >= 8 and (c1 < 2 or k < 1):
                    strict += 1
        renown = []
        for pid in pids:
            purse.append(days[idx[-1]][pid]["coins"])
            renown.append(days[idx[-1]][pid]["renown"])
        out.append({"week": w, "rush_median": statistics.median(rush), "rush_best": max(rush),
                    "renown_max": max(renown),
                    "income_median": statistics.median(income),
                    "purse_median": statistics.median(purse), "purse_max": max(purse),
                    "cannot_min": min(cannot), "cannot_median": statistics.median(cannot),
                    "reach_min": min(reach), "fail_days": fails, "fail_days_strict": strict,
                    "player_days": len(idx) * len(pids)})
    return out


def skilled_table(result: dict) -> str:
    rows = skilled_stats(result)
    if not rows:
        return ""
    lines = ["THE SKILLED PLAYER (tags at the sweet spot, reads tells, rings every bell)",
             "week  rush/day median   best day  income/day   purse median      max"
             "   wants out of reach (min/median)  within 2 days (min)  days failing"
             "  (next steps only)  renown"]
    for r in rows:
        lines.append(
            f"{r['week']:>4}  {r['rush_median']:15.0f}  {r['rush_best']:9.0f}  "
            f"{r['income_median']:10.0f}  {r['purse_median']:13.0f}  {r['purse_max']:7.0f}"
            f"   {r['cannot_min']:>10} / {r['cannot_median']:<6.0f}              "
            f"{r['reach_min']:>8}          {r['fail_days']:>3} of {r['player_days']}"
            f"     {r['fail_days_strict']:>3}           {r['renown_max']:>6}")
    return "\n".join(lines)


def main(argv: list[str]) -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--n", type=int, default=24)
    ap.add_argument("--days", type=int, default=49)
    ap.add_argument("--seed", default="income-curve")
    ap.add_argument("--no-spend", action="store_true")
    ap.add_argument("--no-shops", action="store_true")
    ap.add_argument("--skilled", type=int, default=0,
                    help="how many of the class play like the playtesters")
    a = ap.parse_args(argv)
    result = asyncio.run(run(a.n, a.days, a.seed, spend=not a.no_spend,
                             shopkeeper=not a.no_shops, skilled=a.skilled))
    print(table(result))


if __name__ == "__main__":
    main(sys.argv[1:])
