"""Scripted student bots for the full-semester simulation.

Personas mirror real class archetypes: traders, producers, anglers, tycoons
(license bidders), and cartelists. Bots act through the same service layer the
API uses — no shortcuts past validation, escrow, or effort scarcity.
"""
from __future__ import annotations

import os
import random
import uuid
from dataclasses import dataclass, field

from sqlalchemy import func, select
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
    # How often and how hard this student plays (shopkeepers only):
    #   steady   the default: in every day, plays at the middling rates. No
    #            seeded days off, so tests that count turns stay deterministic.
    #   casual   turns up about half the days, one rush in three, few errands
    #   engaged  most days, the rush most days, some errands and the chest
    #   top      every day, every rush the bell allows, every errand, spends
    #            every last effort
    #   skilled  a real player who has learned the game (stage 5): stocks the
    #            dearest goods the shop can make or buy, deep enough for the
    #            whole queue, tags at the reveal's sweet spot, reads the tells
    #            (pushes on a deep purse, offers two for less), rings every
    #            free rush and every bell token while there is stock
    # The seeders and sim/income.py deal casual / engaged / top so a seeded
    # class has a real spread of purses.
    engagement: str = "steady"
    # Spend like a student (balance v3): kit, fronts and works bought from the
    # purse as soon as they tempt, so a seeded class holds hundreds to a few
    # thousand coppers, not the whole term's takings. Off = hoard (the income
    # curve is measured both ways).
    spender: bool = True
    rng: random.Random = field(default_factory=lambda: random.Random(0))
    # What a skilled player remembers between days (tag ratios learned from the
    # reveal's sweet spot), keyed by good.
    memo: dict = field(default_factory=dict)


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
            if bot.shopkeeper and not _turns_up(bot, day):
                continue                    # a casual student's day off
            await bot_day(db, world, bot, day, week)
            if each is not None:
                await each(bot)
        await town_svc.tick(db, world, dt)


# Share of days a student of each kind plays at all.
ATTENDANCE = {"casual": 0.5, "engaged": 0.88, "top": 1.0, "skilled": 1.0}


def _turns_up(bot: "Bot", day: int) -> bool:
    share = ATTENDANCE.get(bot.engagement, 1.0)
    if share >= 1.0 or day <= 1:        # everybody is there on day one
        return True
    # the bot's own seeded stream (not its player id, which is new on every
    # seed run): a pinned-seed world replays the same days off every time
    return bot.rng.random() < share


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
        await work_the_day_out(db, world, bot, player, week)
        if bot.spender:
            await spend_like_a_student(db, world, bot, player, week)
        await run_errands(db, world, bot, player)

    # The coin sink at work: comfortable merchants buy boutique swagger (the
    # balance harness's old habit; shopkeepers spend through the ladder above).
    if not bot.shopkeeper and week >= 3 and player.coins > 500 and rng.random() < 0.08:
        from app.services import shopkit

        for cid in ("peacock", "fountain_small", "sign_gilt", "awning_striped"):
            if player.coins > shopkit.PIECES[cid]["price"] + 300:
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
    if bot.engagement == "skilled":
        await keep_shop_skilled(db, world, bot, player, week)
        return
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

    rushes = {"casual": 0.35, "engaged": 0.75, "top": 1.0}.get(bot.engagement, 0.7)
    # A top student rings the bell as often as the day allows (a second rush
    # from Trader; the rush slice refuses the one too many).
    for _ in range(2 if bot.engagement == "top" else 1):
        if not (stocked and rng.random() < rushes):
            break
        out = await _try(rush_svc.start(db, world, player))
        if not out:
            break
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


# -- the skilled player (stage 5, section A) ---------------------------------------------
# What the playtesters did that the class bots never do. Measured by
# sim/income.py beside the casual, engaged and top curves; BALANCE.md section 10.

# Purse tells, by how much room they promise above the tag (rushfolk.PURSE_TELLS).
TELL_DEEP = {"fat_purse", "no_glance", "coins_spilling"}
TELL_PLENTY = {"jingling_purse", "eyes_wandering", "purse_open", "ledger_out"}
TELL_SOME = {"weighing_purse", "second_look"}
TELL_TOUCHY = {"foot_tapping", "one_eye_on_door", "chin_up"}
TELL_FIRM = {"still_reaching", "has_not_left"}
TELL_MIDDLE = {"half_reaching", "chewing_lip"}
SKILLED_SHELVES = 2          # the two dearest goods, stocked deep
SKILLED_DEPTH = 16           # units a shelf, enough for a dressed shop's queue
SKILLED_STOCK_SHARE = 0.7    # of the purse a skilled player will put into stock


def skilled_action(cust: dict) -> tuple[str, int | None]:
    """(action, price) for one customer, read from what the counter shows:
    the opening, the tells and the offers. Never anything hidden."""
    op = cust["opening"]
    kind = op["kind"]
    tells = {t["id"] for t in cust.get("tells") or []}
    acts = cust.get("actions") or []
    if kind == "buy":
        touchy = bool(tells & TELL_TOUCHY)
        push = op.get("push") or {}
        if "push" in acts and push:
            if tells & TELL_DEEP or op.get("mood") == "steal":
                return "push", int(push["nudge"] if touchy else push["bold"])
            if tells & TELL_PLENTY and not touchy:
                return "push", int(push["nudge"])
        if "upsell" in acts and op.get("upsell"):
            return "upsell", None
        if "push" in acts and push and tells & TELL_SOME and not touchy:
            return "push", int(push["nudge"])
        return "ring", None
    if kind == "offer":
        if tells & TELL_FIRM:
            return "firm", None
        return ("halfway" if tells & TELL_MIDDLE or not tells else "take"), None
    if kind == "rival":
        if tells & TELL_FIRM:
            return "firm", None
        return ("halfway" if tells & TELL_MIDDLE else "match"), None
    return "next", None


async def _buy_now(db, world, player, good: str, qty: int, limit: int) -> int:
    """Buy up to `qty` from whoever is selling at `limit` or better, right
    now; nothing is left resting. Returns the units bought."""
    if qty <= 0 or limit <= 0:
        return 0
    qty = min(qty, max(0, player.coins // max(1, limit)))
    if qty <= 0:
        return 0
    out = await _try(market_svc.place_order(db, world, player, good, "buy", qty, limit,
                                            ttl_days=1))
    if not out:
        return 0
    if out.get("order_id"):
        await _try(market_svc.cancel_order(db, world, player, uuid.UUID(out["order_id"])))
    return int(out.get("filled_qty") or 0)


async def stock_like_a_pro(db: AsyncSession, world: World, bot: "Bot", player: Player,
                           week: int) -> dict[str, int]:
    """Fill the two dearest shelves the shop can fill: make what the day's
    effort allows from inputs held or bought in the lane, then buy finished
    goods outright while the lane's ask still leaves a retail margin. Returns
    {good: units ready to shelve}."""
    from app.models import ShopListing

    going = await shops_svc.going_map(db, world)
    shelves = {l.good_id: l for l in (await db.scalars(select(ShopListing).where(
        ShopListing.world_id == world.id, ShopListing.player_id == player.id))).all()}

    async def have(good: str) -> int:
        return await _inv(db, world, player.id, good) + (
            shelves[good].qty if good in shelves else 0)

    wanted = []
    for g, info in going.items():
        good = T.GOODS[g]
        if good.tier == "raw" or good.license_required:
            continue
        wanted.append((int(info["going"]), g))
    wanted.sort(reverse=True)
    budget = int(player.coins * SKILLED_STOCK_SHARE)
    purse_before = int(player.coins)
    ready: dict[str, int] = {}
    for price, g in wanted:
        if len(ready) >= SKILLED_SHELVES:
            break
        short = SKILLED_DEPTH - await have(g)
        recipe = T.RECIPES.get(g)
        # 1. make it: inputs from the pack, topped up in the lane
        if short > 0 and recipe and recipe.unlock_week <= week:
            runs = min(short, player.effort // recipe.effort)
            for inp, need in recipe.inputs.items():
                lack = runs * need - await _inv(db, world, player.id, inp)
                if lack > 0 and inp in going:
                    cap = round(going[inp]["going"] * 1.2)
                    spend = min(lack, budget // max(1, cap))
                    got = await _buy_now(db, world, player, inp, spend, cap)
                    budget -= got * cap
                runs = min(runs, await _inv(db, world, player.id, inp) // need)
            if runs > 0 and await _try(prod_svc.craft(db, world, player, g, runs)):
                short -= runs
        # 2. buy it outright while the ask leaves a margin under the tag
        if short > 0:
            cap = round(price * 1.12)
            got = await _buy_now(db, world, player, g, min(short, budget // max(1, cap)), cap)
            budget -= got * cap
        n = await have(g)
        if n >= 3:
            ready[g] = n
    # A skilled player keeps a float for tomorrow's stock before treating the
    # purse as spending money (spend_like_a_student reads it).
    spent = max(0, purse_before - int(player.coins))
    bot.memo["float"] = max(spent, int(bot.memo.get("float", 0) * 0.7))
    return ready


async def keep_shop_skilled(db: AsyncSession, world: World, bot: "Bot", player: Player,
                            week: int) -> None:
    from app.services import rush as rush_svc
    from app.services import rushfolk
    from app.services.dawn import conditions

    ready = await stock_like_a_pro(db, world, bot, player, week)
    if not ready:
        return
    going = await shops_svc.going_map(db, world)
    conds = await conditions(db, world)
    # AGORA_SIM_PIP_TAG=1: the skilled player simply takes Pip's tag for the
    # day (shops.day_tag), so sim/income.py can measure the one recommendation.
    pip = (await shops_svc.day_tag(db, world, player, list(ready))
           if os.environ.get("AGORA_SIM_PIP_TAG") == "1" else {})
    for g, n in ready.items():
        ref = int(going[g]["going"])
        suggest = rushfolk.sensible_tag(ref, g, rushfolk.mood_of(conds, g))
        ratio = bot.memo.get(("tag", g))
        tag = max(suggest, round(ref * ratio)) if ratio else suggest
        if g in pip:
            tag = int(pip[g]["tag"])
        await _try(shops_svc.set_listing(db, world, player, g, max(2, tag), n))
    for _ in range(6):                        # free rushes first, then bell tokens
        out = await _try(rush_svc.start(db, world, player))
        if not out:
            out = await _try(rush_svc.start(db, world, player, use_token=True))
        if not out or out.get("done"):
            break
        sid = out.get("session_id")
        guard = 0
        while out and not out.get("done") and out.get("customer") and guard < 80:
            guard += 1
            cust = out["customer"]
            action, price = skilled_action(cust)
            nxt = await _try(rush_svc.act(db, world, player, sid, cust["i"], action,
                                          price=price))
            if nxt is None:
                nxt = await _try(rush_svc.act(db, world, player, sid, cust["i"], "next"))
            out = nxt
        reveal = await _try(rush_svc.finish_session(db, world, player, sid))
        for g, cv in ((reveal or {}).get("curves") or {}).items():
            sweet, ref = (cv.get("sweet_spot") or {}).get("price"), cv.get("going")
            if sweet and ref:
                old = bot.memo.get(("tag", g))
                bot.memo[("tag", g)] = (sweet / ref) if old is None else (old + sweet / ref) / 2
        q = (reveal or {}).get("question")
        if q and (reveal or {}).get("answered") is None:
            session = await rush_svc.get_session(db, world, player, sid)
            await _try(rush_svc.answer(db, world, player, sid, int(session.question["answer"])))
        from app.models import ShopListing

        left = int(await db.scalar(select(func.coalesce(func.sum(ShopListing.qty), 0)).where(
            ShopListing.world_id == world.id, ShopListing.player_id == player.id)) or 0)
        if left <= 0:
            break


# -- spending like a student (balance v3) -----------------------------------------------

# What each specialty builds, in order: the field that feeds the chain, the
# works up the chain, and then (the students with coppers left over) a second
# line that their own goods feed.
WORKS_PLAN = {"grain": ("farm", "mill", "bakery", "herb_garden", "apothecary"),
              "wool": ("pasture", "loom", "tailor", "atelier"),
              "wood": ("woodlot", "mine", "smelter", "smithy")}
# Coppers a student keeps back for stock and tomorrow's rent before buying.
RESERVE = {"casual": 80, "engaged": 150, "top": 250, "skilled": 400}
SHOP_URGE = {"casual": 0.45, "engaged": 0.7, "top": 0.9, "skilled": 1.0}
# Chance, on a day they shop, that a student looks at the Patrons' Wall (a
# status good: the keen and the rich care, the casual do not).
PATRON_TASTE = {"casual": 0.0, "engaged": 0.2, "top": 0.5, "skilled": 0.8}
# Purchases a day: a skilled player with a full purse does not stop at two.
BUYS_A_DAY = {"skilled": 4}


async def _wishes(db: AsyncSession, world: World, bot: Bot, player: Player,
                  week: int) -> list[dict]:
    """Everything this student could buy next, dearest first: the next front,
    a piece for a free spot (or a better piece for a taken one), the next
    works or the next tier. Each wish is {"what", "price", "buy": coroutine fn}."""
    from app.models import Facility
    from app.services import renown as renown_svc
    from app.services import shopkit

    owned = await shopkit.owned_rows(db, player)
    dress = await shopkit.dressing(db, player)
    rank = renown_svc.rank_of(int(player.renown or 0)).id
    ok = lambda need: shopkit.rank_index(rank) >= shopkit.rank_index(need or "peddler")  # noqa: E731
    wishes: list[dict] = []
    for fid in shopkit.FRONT_ORDER[1:]:
        if fid not in owned:
            if ok(shopkit.FRONTS[fid]["rank"]):
                wishes.append({"what": fid, "price": shopkit.FRONTS[fid]["price"],
                               "buy": lambda fid=fid: shopkit.buy_front(db, world, player, fid)})
            break
    hung = {shopkit.PIECES[e]["slot"]: e for e in dress["equipped"]}
    free = dress["slots"]["open"] - dress["slots"]["used"]
    for pid, piece in shopkit.PIECES.items():
        if pid in owned or piece["earned_by"] or not ok(piece["rank"]):
            continue
        now = hung.get(piece["slot"])
        if now is None and free <= 0:
            continue                 # nowhere to hang it: not tempting
        if now is not None and (shopkit.PIECES[now]["price"] or 0) * 1.5 > piece["price"]:
            continue                 # not enough of a step up to swap for

        async def buy_piece(pid=pid):
            out = await shopkit.buy(db, world, player, pid)
            await shopkit.equip(db, world, player, pid, True)
            return out

        wishes.append({"what": pid, "price": piece["price"], "buy": buy_piece})
    # Stage 5: the rungs past the ladder. A grade on a piece that is hanging, the
    # next dressing spot once every spot is full, and (for the students with a
    # taste for standing) the next fixture on the Patrons' Wall.
    grades = dress.get("grades") or {}
    for pid in dress["equipped"]:
        piece = shopkit.PIECES[pid]
        g = int(grades.get(pid, 0))
        if g < shopkit.max_grade(piece):
            wishes.append({"what": f"{pid}:grade{g + 1}",
                           "price": shopkit.grade_price(piece, g + 1),
                           "buy": lambda pid=pid: shopkit.grade_up(db, world, player, pid)})
    spot = dress["slots"].get("next_spot")
    if spot and free <= 0:
        wishes.append({"what": f"spot_{spot['n']}", "price": int(spot["price"]),
                       "buy": lambda: shopkit.buy_spot(db, world, player)})
    if bot.rng.random() < PATRON_TASTE.get(bot.engagement, 0.0):
        from app.services import patron as patron_svc

        nxt = await patron_svc.next_for(db, world, player)
        if nxt:
            if nxt["tier"] == patron_svc.STONE:
                steps = max(1, min(5, (player.coins - RESERVE.get(bot.engagement, 150)) // 4000))
                wishes.append({"what": "patron:stone", "price": steps * patron_svc.STONE_STEP,
                               "buy": lambda steps=steps: patron_svc.endow(
                                   db, world, player, coins=steps * patron_svc.STONE_STEP)})
            else:
                wishes.append({"what": f"patron:{nxt['tier']}", "price": int(nxt["price"]),
                               "buy": lambda t=nxt["tier"]: patron_svc.endow(
                                   db, world, player, tier=t)})
    plan = WORKS_PLAN.get(player.aptitude_good or "", ())
    if bot.persona in FACILITY_PLANS or not plan:
        plan = ()                    # producers and tycoons build to their own plan
    built = {f.kind: f for f in (await db.scalars(select(Facility).where(
        Facility.world_id == world.id, Facility.player_id == player.id))).all()}
    for kind in plan:
        fdef = T.FACILITIES[kind]
        if kind not in built:
            if fdef.unlock_week <= week:
                wishes.append({"what": kind, "price": fdef.build_cost[0],
                               "buy": lambda kind=kind: prod_svc.build_facility(
                                   db, world, player, kind)})
            break
    if week >= 4:
        for kind, fac in built.items():
            fdef = T.FACILITIES[kind]
            if fac.tier < fdef.max_tier:
                wishes.append({"what": f"{kind}:{fac.tier + 1}",
                               "price": fdef.build_cost[fac.tier],
                               "buy": lambda fac=fac: prod_svc.upgrade_facility(
                                   db, world, player, fac.id)})
    return sorted(wishes, key=lambda w: -w["price"])


async def spend_like_a_student(db: AsyncSession, world: World, bot: Bot, player: Player,
                               week: int) -> None:
    """Most days a student with coppers looks in the Boutique. They buy the
    best thing they can afford, unless something they want more is nearly in
    reach, in which case they save for it. Up to two purchases a day."""
    rng = bot.rng
    if rng.random() > SHOP_URGE.get(bot.engagement, 0.7):
        return
    reserve = max(RESERVE.get(bot.engagement, 150), int(bot.memo.get("float", 0) * 1.5))
    await give_to_the_town(db, world, bot, player, reserve)
    for _ in range(BUYS_A_DAY.get(bot.engagement, 2)):
        wishes = await _wishes(db, world, bot, player, week)
        purse = player.coins - reserve
        can = [w for w in wishes if w["price"] <= purse]
        if not can:
            return
        # Saving up: the dearest wish within about two more days of income
        # beats a small treat today, most of the time.
        dream = next((w for w in wishes if w["price"] > purse), None)
        if dream is not None and dream["price"] <= purse * 1.6 + 400 and rng.random() < 0.6:
            return
        pick = can[0] if rng.random() < 0.7 else rng.choice(can)
        if await _try(pick["buy"]()) is None:
            return


# Share of students who put something in the town project on a day it is open
# (a public good: the keen give, the casual mostly ride free).
PUBLIC_SPIRIT = {"casual": 0.05, "engaged": 0.15, "top": 0.3, "skilled": 0.3}


# A fund in sight of its target on its last days pulls a class together: the
# keen are this many times likelier to give, and give more of what they can spare.
RALLY = 3.0
RALLY_WITHIN = 0.30      # of the target still missing
RALLY_DAYS = 2
HOLD_BACK_PCT = 10       # of the target left for the Guild's match day


async def give_to_the_town(db: AsyncSession, world: World, bot: Bot, player: Player,
                           reserve: int) -> None:
    """While the lighthouse fund is open some students give: up to a fair
    share over the fortnight, never more than a third of the spare purse. On
    the last days, with the target in sight (and the Guild matching gifts),
    the class rallies: more of them give, and up to half of what they can spare."""
    if world.current_week < 5:
        return
    try:
        from app.services import project as project_svc
    except ImportError:
        return
    proj = await project_svc.current(db, world)
    if proj is None or getattr(proj, "state", None) != "open":
        # draw anyway, so a bot's later choices do not depend on the fund's state
        bot.rng.random()
        return
    spirit = PUBLIC_SPIRIT.get(bot.engagement, 0.1)
    remaining = max(0, int(proj.target) - int(proj.raised))
    days_left = int(proj.deadline_day) - int(world.world_day) + 1
    rally = (RALLY > 1 and days_left <= RALLY_DAYS
             and remaining <= int(proj.target) * RALLY_WITHIN)
    if rally:
        spirit = min(0.95, spirit * RALLY)
    if bot.rng.random() > spirit:
        return
    spare = player.coins - reserve
    gift = min(spare // 2, 600) if rally else min(spare // 3, 400)
    terms = project_svc.match_terms(proj, world.world_day)
    if terms["on"] and world.world_day < terms["from_day"]:
        # The last tenth is cheaper on the Guild's match day: a class that can
        # read the notice leaves it for then.
        gift = min(gift, int(proj.target) * (100 - HOLD_BACK_PCT) // 100 - int(proj.raised))
    if gift >= 20:
        await _try(project_svc.contribute(db, world, player, gift // 10 * 10))


async def rally_to_finish(db: AsyncSession, world: World, bots: list[Bot],
                          within: float = RALLY_WITHIN, upto_pct: int = 100,
                          from_day_before: int = 0) -> int:
    """The class pulls together on the fund's last day: while it is open and
    within `within` of its target, the keenest merchants put in what it still
    needs from their spare coppers (through the real gift route), up to
    `upto_pct` of the target. `from_day_before=2` starts two days before the
    deadline. Seeds call this so a world seeded just before the deadline shows
    a fund in sight of its target, and one seeded past it shows the lighthouse
    lit; returns the coppers given."""
    from app.services import project as project_svc

    proj = await project_svc.current(db, world)
    if proj is None or proj.state != "open":
        return 0
    if not (proj.deadline_day - from_day_before <= world.world_day <= proj.deadline_day):
        return 0
    goal = int(proj.target) * upto_pct // 100
    if goal - int(proj.raised) <= 0 or int(proj.target) - int(proj.raised) > int(proj.target) * within:
        return 0
    given = 0
    rank = ("top", "engaged", "steady", "casual")
    order = sorted(bots, key=lambda b: rank.index(b.engagement) if b.engagement in rank else 3)
    for share in (2, 1):                 # half of what each can spare, then all of it
        for bot in order:
            proj = await project_svc.current(db, world)
            if proj.state != "open" or int(proj.raised) >= goal:
                return given
            player = await db.get(Player, bot.player_id)
            terms = project_svc.match_terms(proj, world.world_day)
            need = project_svc.gift_needed(goal - int(proj.raised), terms)
            spare = max(0, player.coins - RESERVE.get(bot.engagement, 150))
            gift = min(need, spare // share)
            if gift >= min(project_svc.MIN_GIFT, need) and gift > 0:
                out = await _try(project_svc.contribute(db, world, player, int(gift)))
                if out:
                    given += int(out["taken"])
    return given


async def work_the_day_out(db: AsyncSession, world: World, bot: Bot, player: Player,
                           week: int) -> None:
    """A top student leaves no effort on the table (the rest of the specialty
    gathered and sold), and nobody lets made goods pile up past what the
    window holds: the overflow goes to the Market."""
    if bot.engagement == "skilled":
        return                       # a skilled player spent the effort on the shop
    if bot.engagement == "top" and player.aptitude_good and player.effort >= 4:
        await _try(prod_svc.gather(db, world, player, player.aptitude_good,
                                   player.effort - 1))
        held = await _inv(db, world, player.id, player.aptitude_good)
        if held > 10:
            await sell(db, world, player, player.aptitude_good, held - 10, bot.rng)
    if bot.persona == "producer":
        return                       # producers already sell what their works make
    invs = (await db.scalars(select(Inventory).where(
        Inventory.world_id == world.id, Inventory.player_id == player.id,
        Inventory.qty > 16))).all()
    for inv in invs:
        if T.GOODS[inv.good_id].tier != "raw":
            await sell(db, world, player, inv.good_id, inv.qty - 12, bot.rng)


ERRAND_HABIT = {"casual": 0.25, "engaged": 0.6, "top": 1.0, "skilled": 1.0}


async def run_errands(db: AsyncSession, world: World, bot: Bot, player: Player) -> None:
    """Collect whatever errands the day's play finished and, when all three
    are done, open a crate."""
    from app.services import errands as errands_svc

    if bot.rng.random() > ERRAND_HABIT.get(bot.engagement, 0.6):
        return
    out = await _try(errands_svc.collect(db, world, player))
    if not out:
        return
    view = await errands_svc.view(db, world, player)
    chest = view.get("chest") or {}
    if view.get("done") == view.get("of") and not chest.get("claimed"):
        await _try(errands_svc.claim(db, world, player, bot.rng.randrange(3)))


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
