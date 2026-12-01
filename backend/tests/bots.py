"""Scripted student bots for the full-semester simulation.

Personas mirror real class archetypes: traders, producers, anglers, tycoons
(license bidders), and cartelists. Bots act through the same service layer the
API uses — no shortcuts past validation, escrow, or effort scarcity.
"""
from __future__ import annotations

import random
import uuid
from dataclasses import dataclass, field

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app import template as T
from app.models import Inventory, Player, World
from app.services import compacts as compacts_svc
from app.services import fun as fun_svc
from app.services import licenses as lic_svc
from app.services import market as market_svc
from app.services import production as prod_svc
from app.services import shops as shops_svc
from app.services import townsfolk as town_svc
from app.services.common import GameError

# A school day in the harness: the class drifts in over this many sittings and
# the market ticks after each one, so the town's flow arrives through the day
# the way the worker's fast tick and open market screens deliver it live. The
# night's share is credited by the daily close (FLOW_LADDER["overnight_days"]).
CLASS_ROUNDS = 4


@dataclass
class Bot:
    player_id: object
    persona: str          # trader | producer | angler | tycoon | cartelist
    facility_plan: str | None = None
    has_license: bool = False
    auction: str | None = None  # which sealed-bid auction this tycoon enters
    in_cartel: bool = False
    defector: bool = False
    # v2 shop life (stocked shelves, a daily rush, kit bought from the till).
    # Off by default so the balance harness (test_semester) plays the economy
    # it was tuned on; the seeders and the dev kit's class day turn it on.
    shopkeeper: bool = False
    rng: random.Random = field(default_factory=lambda: random.Random(0))


PERSONAS = ["trader", "producer", "angler", "tycoon", "cartelist", "tycoon",
            "producer", "angler", "cartelist", "producer", "trader", "cartelist"]
FACILITY_PLANS = {"producer": ["farm", "loom", "bakery"], "tycoon": ["smelter"]}


async def _inv(db: AsyncSession, world: World, pid, good: str) -> int:
    row = await db.scalar(select(Inventory).where(
        Inventory.world_id == world.id, Inventory.player_id == pid,
        Inventory.good_id == good))
    return row.qty if row else 0


async def _close_or(db, world, good, default):
    return await market_svc.last_close(db, world, good) or default


async def _ask_price(db, world, good: str, rng) -> int:
    """Sellers take the standing bid when there is one — the harness lesson:
    anchoring asks to a stale close deadlocks a shocked market."""
    bid = await market_svc.best_bid(db, world, good)
    if bid:
        return max(2, bid)
    ref = await _close_or(db, world, good, T.GOODS[good].anchor)
    return max(2, round(ref * rng.uniform(0.9, 1.0)))


async def _try(coro):
    try:
        return await coro
    except GameError:
        return None


async def sell(db, world, player, good: str, qty: int, rng, *, floor: float = 0.85,
               stall: tuple[float, float] = (1.0, 1.12)) -> None:
    """How a student sells in v2: deal with whoever is paying a fair price
    right now ("sell now"), then leave what is left on a stall a little over
    the going price for the day's buyers to find."""
    if qty <= 0:
        return
    ref = await _close_or(db, world, good, T.GOODS[good].anchor)
    out = await _try(market_svc.place_order(
        db, world, player, good, "sell", qty, max(1, round(ref * floor)), ttl_days=1))
    if not out or not out["order_id"]:
        return
    await _try(market_svc.cancel_order(db, world, player, uuid.UUID(out["order_id"])))
    left = qty - out["filled_qty"]
    if left > 0:
        await _try(market_svc.place_order(
            db, world, player, good, "sell", left,
            max(2, round(ref * rng.uniform(*stall))), ttl_days=2))


async def class_day(db: AsyncSession, world: World, bots: list["Bot"], day: int,
                    week: int, *, rounds: int = CLASS_ROUNDS,
                    sittings: int | None = None, first: int = 0, each=None) -> None:
    """One day of class: every bot plays once, in `rounds` sittings, and the
    town's flow ticks in between (a day's worth in all, counting the night the
    close credits). Call before run_daily_close.

    `sittings` stops early (a morning: the seeders use it so "today" already
    has deals and stalls when somebody logs in); `first` skips sittings that
    were already played (the dev kit finishes a day whose morning the seed
    played); `each` is an optional
    `async (bot) -> None` run after each bot's turn."""
    dt = (1.0 - T.FLOW_LADDER["overnight_days"]) / rounds
    order = list(bots)
    random.Random(f"class:{day}").shuffle(order)
    for r in range(first, rounds if sittings is None else min(rounds, sittings)):
        for bot in order[r::rounds]:
            await bot_day(db, world, bot, day, week)
            if each is not None:
                await each(bot)
        await town_svc.tick(db, world, dt)


async def bot_day(db: AsyncSession, world: World, bot: Bot, day: int, week: int) -> None:
    player = await db.get(Player, bot.player_id)
    rng = bot.rng

    # Everyone: gather the aptitude good and sell surplus into the market.
    # (Cartelists drop day-trading in week 7 — the ring is a full-time job.)
    if player.effort >= 10 and player.aptitude_good \
            and not (bot.persona == "cartelist" and week >= 7):
        await _try(prod_svc.gather(db, world, player, player.aptitude_good, 8))
        held = await _inv(db, world, player.id, player.aptitude_good)
        if held > 10:
            await sell(db, world, player, player.aptitude_good, held - 10, rng)

    if bot.persona == "producer" and week >= 2:
        plan = FACILITY_PLANS["producer"]
        from app.models import Facility

        built = (await db.scalars(select(Facility).where(
            Facility.world_id == world.id, Facility.player_id == player.id))).all()
        built_kinds = {f.kind for f in built}
        for kind in plan:
            fdef = T.FACILITIES[kind]
            if kind not in built_kinds and fdef.unlock_week <= week \
                    and player.coins > fdef.build_cost[0] + 60:
                await _try(prod_svc.build_facility(db, world, player, kind))
                break
        # buy inputs for processing facilities, sell finished output
        for kind in built_kinds:
            recipe = T.RECIPES.get(T.FACILITIES[kind].output)
            if recipe:
                for good, need in recipe.inputs.items():
                    have = await _inv(db, world, player.id, good)
                    if have < need * 6 and player.coins > 50:
                        ref = await _close_or(db, world, good, T.GOODS[good].anchor)
                        await _try(market_svc.place_order(
                            db, world, player, good, "buy", need * 6 - have,
                            max(2, round(ref * 1.1)), ttl_days=2))
        for raw, out in (("wool", "cloth"), ("cloth", "garments"),
                         ("grain", "flour"), ("flour", "bread")):
            held = await _inv(db, world, player.id, raw)
            recipe = T.RECIPES[out]
            runs = held // recipe.inputs[raw]
            if runs and recipe.unlock_week <= week:
                await _try(prod_svc.craft(db, world, player, out, min(runs, 5)))
        for good in ("bread", "cloth", "garments", "flour"):
            held = await _inv(db, world, player.id, good)
            if held >= 2:
                price = await _ask_price(db, world, good, rng)
                await _try(market_svc.place_order(
                    db, world, player, good, "sell", held - _window(bot, held), price,
                    ttl_days=2))

    if bot.persona == "angler" or (week == 6 and bot.persona in ("trader", "cartelist")):
        casts = 6 if week == 6 else 2  # week 6: everyone descends on the commons
        for _ in range(casts):
            if player.effort < T.BALANCE["fishing_effort_cost"]:
                break
            await _try(fun_svc.cast_line(db, world, player))
        fish = await _inv(db, world, player.id, "fish")
        if fish > 3:
            price = await _ask_price(db, world, "fish", rng)
            await _try(market_svc.place_order(db, world, player, "fish", "sell",
                                              fish - 1 - _window(bot, fish), price,
                                              ttl_days=2))

    if bot.persona == "tycoon" and week >= 4:
        from app.models import Facility

        built = {f.kind for f in (await db.scalars(select(Facility).where(
            Facility.world_id == world.id, Facility.player_id == player.id))).all()}
        for kind in ("mine", "smelter"):
            fdef = T.FACILITIES[kind]
            if kind not in built and player.coins > fdef.build_cost[0] + 80:
                await _try(prod_svc.build_facility(db, world, player, kind))
                break
        iron = await _inv(db, world, player.id, "iron")
        if iron > 1:
            ref = await _close_or(db, world, "iron", T.GOODS["iron"].anchor)
            await _try(market_svc.place_order(db, world, player, "iron", "sell",
                                              iron - _window(bot, iron), max(2, round(ref)),
                                              ttl_days=2))

    if bot.persona == "tycoon" and week >= 5:
        if not bot.has_license:
            bid = min(player.coins - 20, 120 + rng.randint(0, 80))
            if bid > 0 and bot.auction:
                await _try(lic_svc.submit_bid(db, world, player, bot.auction, bid))
            bot.has_license = await lic_svc.player_has_license(db, world, player.id, "glowdye")
        else:
            # monopolist production: gather inputs, craft, sell dear
            if player.effort >= 10:
                await _try(prod_svc.gather(db, world, player, "herbs", 4))
                await _try(prod_svc.gather(db, world, player, "ore", 4))
            herbs = await _inv(db, world, player.id, "herbs")
            ore = await _inv(db, world, player.id, "ore")
            runs = min(herbs // 2, ore, 2)
            if runs and player.effort >= 4 * runs:
                await _try(prod_svc.craft(db, world, player, "glowdye", runs))
            dye = await _inv(db, world, player.id, "glowdye")
            if dye:
                ref = await _close_or(db, world, "glowdye", 600)
                holders = await _count_license_holders(db, world)
                # entry pressure: more rivals -> undercut harder
                price = max(150, round(ref * (1.0 - 0.06 * max(0, holders - 1))
                                       * rng.uniform(0.96, 1.02)))
                await _try(market_svc.place_order(db, world, player, "glowdye",
                                                  "sell", dye, price, ttl_days=2))

    if bot.persona == "cartelist" and week >= 7:
        if player.effort >= 10:
            await _try(prod_svc.gather(db, world, player, "wool", 6))
        wool = await _inv(db, world, player.id, "wool")
        runs = min(wool // 2, player.effort // 2, 4)
        if runs:
            await _try(prod_svc.craft(db, world, player, "cloth", runs))
        cloth = await _inv(db, world, player.id, "cloth")
        gruns = min(cloth // 2, player.effort // 2, 2)
        if gruns:
            await _try(prod_svc.craft(db, world, player, "garments", gruns))
        garments = await _inv(db, world, player.id, "garments")
        if garments:
            accord_price = 180  # the ring pins garments well above cost
            if bot.defector and day % 7 >= 5:  # late-tournament betrayal
                price = 150
            elif bot.in_cartel:
                price = accord_price
            else:
                price = await _ask_price(db, world, "garments", rng)
            await _try(market_svc.place_order(db, world, player, "garments", "sell",
                                              garments, max(2, price), ttl_days=2))

    # Shopkeeping: producers stock the posted-price shelf (week 2+) so the
    # retail channel — and the shop UI — has life.
    if bot.persona == "producer" and week >= 2 and rng.random() < 0.5:
        for good in ("bread", "garments", "cloth"):
            held = await _inv(db, world, player.id, good)
            if held >= 3:
                ref = await _close_or(db, world, good, T.GOODS[good].anchor)
                await _try(shops_svc.set_listing(db, world, player, good,
                                                 max(3, round(ref * 1.25)), 2))
                break

    if bot.shopkeeper:
        await keep_shop(db, world, bot, player, week)

    # The coin sink at work: comfortable merchants buy boutique swagger.
    if week >= 3 and player.coins > 500 and rng.random() < 0.08:
        for cid, price in (("peacock", 900), ("fountain_small", 400),
                           ("sign_gilt", 150), ("awning_striped", 80)):
            if player.coins > price + 300:
                await _try(fun_svc.buy_cosmetic(db, world, player, cid))
                break

    # everyone occasionally plays the daily puzzle for streaks
    if rng.random() < 0.6:
        state = await fun_svc.get_puzzle_state(db, world, player)
        if not state["finished"]:
            groups = fun_svc.puzzle_of_the_day(world)["groups"]
            plan = rng.choice([0, 0, 0, 1, 1, 2, 9])  # 9 = a bad day (fail out)
            if plan >= 4:
                for i in range(4):  # one term from each group: always wrong
                    wrong = [groups[j]["terms"][i] for j in range(4)]
                    out = await fun_svc.guess_puzzle(db, world, player, wrong)
                    if out["finished"]:
                        break
            else:
                finished = False
                for i in range(plan):  # a few near-misses for flavor
                    near = groups[i]["terms"][:3] + [groups[i + 1]["terms"][i]]
                    out = await fun_svc.guess_puzzle(db, world, player, near)
                    if out["finished"]:
                        finished = True
                        break
                if not finished:
                    for g in groups:
                        out = await fun_svc.guess_puzzle(db, world, player,
                                                         list(g["terms"]))
                        if out["finished"]:
                            break


# -- v2 shop life (Bot.shopkeeper) -------------------------------------------------------

def _window(bot: "Bot", held: int) -> int:
    """How many of a made good a merchant keeps back from the Market. The
    balance harness keeps one (as it always has); a shopkeeper keeps about
    half, up to six, for the shop window."""
    if not bot.shopkeeper:
        return 1
    return max(1, min(6, held // 2))


# What a shopkeeper with no works makes by hand for the window: the first
# step and, once its recipe unlocks, the finished good.
WINDOW_CHAINS = {"wool": ("cloth", "garments"), "grain": ("flour", "bread"),
                 "wood": ("lumber", None)}


async def make_for_window(db: AsyncSession, world: World, bot: "Bot", player: Player,
                          week: int) -> None:
    """Spend what is left of the day's effort turning a little of the
    specialty into something worth a shelf (two or three pieces), so Shop Row
    sells bread, garments and lumber and not only sacks of grain."""
    chain = WINDOW_CHAINS.get(player.aptitude_good or "")
    if chain is None or bot.persona == "producer":
        return                      # producers already make goods at their works
    first, second = chain
    if await _inv(db, world, player.id, second or first) >= 4:
        return                      # the window is already full
    raw = await _inv(db, world, player.id, player.aptitude_good)
    need = T.RECIPES[first].inputs[player.aptitude_good]
    runs = min(raw // need, player.effort // T.RECIPES[first].effort, 3)
    if runs < 1:
        return
    if not await _try(prod_svc.craft(db, world, player, first, runs)):
        return
    if second and T.RECIPES[second].unlock_week <= week:
        runs2 = min(await _inv(db, world, player.id, first),
                    player.effort // T.RECIPES[second].effort, 3)
        if runs2 >= 1:
            await _try(prod_svc.craft(db, world, player, second, runs2))


RUSH_SKILL = {"trader": 0.9, "producer": 0.8, "angler": 0.65, "tycoon": 0.85,
              "cartelist": 0.6}
# What a merchant with coins to spare hangs next, cheapest first.
KIT_LADDER = ("sign_plain", "doormat", "awning_striped", "window_box", "lantern",
              "awning_green", "bunting", "cat", "weather_vane", "olive_tree",
              "display_stand", "awning_gold", "cart", "fountain_small")


async def keep_shop(db: AsyncSession, world: World, bot: Bot, player: Player,
                    week: int) -> None:
    """A classmate's shop day: restock two or three shelves at a tag near the
    going price, open for the rush most days (and answer Pip afterwards), and
    now and then spend the till on a piece of kit or a better front."""
    from app.models import ShopListing
    from app.services import rush as rush_svc
    from app.services import shopkit

    rng = bot.rng
    await make_for_window(db, world, bot, player, week)
    invs = (await db.scalars(select(Inventory).where(
        Inventory.world_id == world.id, Inventory.player_id == player.id,
        Inventory.qty > 0))).all()
    held = {i.good_id: i.qty for i in invs}
    shelves = {l.good_id: l for l in (await db.scalars(select(ShopListing).where(
        ShopListing.world_id == world.id, ShopListing.player_id == player.id))).all()}
    # Dearest goods first: a shop window wants the good stuff in it.
    wanted = sorted(set(held) | {g for g, l in shelves.items() if l.qty > 0},
                    key=lambda g: (-T.GOODS[g].anchor, g))
    # Each merchant has a temperament: some price keen, some dear, all wobble.
    temper = 0.92 + (hash_of(player.merchant_name) % 30) / 100.0     # 0.92 .. 1.21
    stocked = 0
    for good in wanted:
        if stocked >= 3:
            break
        on_shelf = shelves[good].qty if good in shelves else 0
        spare = held.get(good, 0) - (4 if T.GOODS[good].tier == "raw" else 0)
        if on_shelf + max(0, spare) < 2:
            continue
        ref = await _close_or(db, world, good, T.GOODS[good].anchor)
        target = min(on_shelf + max(0, spare), on_shelf + 12, 16)
        price = max(2, round(ref * temper * rng.uniform(0.94, 1.08)))
        if await _try(shops_svc.set_listing(db, world, player, good, price, target)):
            stocked += 1

    if stocked and rng.random() < 0.7:
        out = await _try(rush_svc.start(db, world, player))
        guard, sid = 0, None
        while out and not out.get("done") and out.get("customer") and guard < 60:
            guard += 1
            cust = out["customer"]
            kind = cust["opening"]["kind"]
            if kind == "buy":
                action = "ring"
            elif kind == "offer":
                action = rng.choice(("take", "halfway", "halfway", "firm"))
            elif kind == "rival":
                action = rng.choice(("match", "halfway", "firm"))
            else:
                action = "next"
            sid = out.get("session_id") or sid
            out = await _try(rush_svc.act(db, world, player, sid, cust["i"], action))
        if guard:
            reveal = await _try(rush_svc.finish_session(db, world, player, sid))
            q = (reveal or {}).get("question")
            if q and (reveal or {}).get("answered") is None:
                session = await rush_svc.get_session(db, world, player, sid)
                right = int(session.question["answer"])
                skill = RUSH_SKILL.get(bot.persona, 0.7)
                choice = right if rng.random() < skill else (right + 1) % len(q["choices"])
                await _try(rush_svc.answer(db, world, player, sid, choice))

    # The till pays for the shop: a better front when rank allows, else one more piece.
    if player.coins > 400 and rng.random() < 0.25:
        dress = await shopkit.dressing(db, player)
        owned = await shopkit.owned_rows(db, player)
        for fid in shopkit.FRONT_ORDER[1:]:
            if fid not in owned and player.coins > shopkit.FRONTS[fid]["price"] + 600:
                if await _try(shopkit.buy_front(db, world, player, fid)):
                    return
                break
        if dress["slots"]["used"] < dress["slots"]["open"]:
            taken = {shopkit.PIECES[e]["slot"] for e in dress["equipped"]}
            for pid in KIT_LADDER:
                piece = shopkit.PIECES[pid]
                if pid in owned or piece["slot"] in taken:
                    continue
                if player.coins > piece["price"] + 300 and \
                        await _try(shopkit.buy(db, world, player, pid)):
                    break


def hash_of(text: str) -> int:
    """A stable small hash (Python's own is salted per process)."""
    return sum((i + 1) * ord(c) for i, c in enumerate(text))


async def _count_license_holders(db: AsyncSession, world: World) -> int:
    from app.models import License

    rows = (await db.scalars(select(License).where(
        License.world_id == world.id, License.good_id == "glowdye",
        ~License.revoked))).all()
    return len({r.player_id for r in rows})


async def form_cartel(db: AsyncSession, world: World, bots: list[Bot]) -> None:
    cartelists = [b for b in bots if b.persona == "cartelist"]
    if len(cartelists) < 2:
        return
    founder = await db.get(Player, cartelists[0].player_id)
    compact = await compacts_svc.create_compact(
        db, world, founder, "The Garment Ring", "price_accord",
        {"good": "garments", "price": 180})
    cartelists[0].in_cartel = True
    for b in cartelists[1:]:
        member = await db.get(Player, b.player_id)
        await compacts_svc.join_compact(db, world, member, compact.id)
        b.in_cartel = True
    cartelists[-1].defector = True  # someone always cracks
