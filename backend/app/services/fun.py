"""The Fun Layer: the daily puzzle, fishing, the Traveling Merchant, the
haggling caravan, streaks, achievements, cosmetics (spec §7).
Small, deliberate, important.
"""
from __future__ import annotations

import random

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from .. import template as T
from ..models import (
    FishingCatch,
    HaggleSession,
    MerchantRun,
    Player,
    PlayerAchievement,
    PlayerCosmetic,
    PuzzleAttempt,
    Streak,
    World,
)
from ..puzzles import PUZZLES
from . import caravan
from .common import GameError, adjust_coins, adjust_goods, emit, spend_effort
from .worlds import seed_root

# -- Common Threads (the Daily Ledger puzzle) ---------------------------------
#
# Connections-style: sixteen terms, four hidden groups of four, four mistakes.
# One puzzle per world day, the same for the whole class — a shared object to
# argue about. Guesses are stored as lists of terms, so a correct group is any
# stored guess that exactly matches one of today's groups.

MAX_MISTAKES = 4
PUZZLE_REWARD_EFFORT = 2
PUZZLE_FLAWLESS_BONUS = 1


def puzzle_of_the_day(world: World) -> dict:
    # Each world walks the bank from a seeded starting point, one per day.
    start = random.Random(f"puzzle-cycle:{seed_root(world)}").randrange(len(PUZZLES))
    spec = PUZZLES[(start + world.world_day) % len(PUZZLES)]
    groups = [{"name": name, "terms": terms, "tier": tier}
              for tier, (name, terms) in enumerate(spec)]
    terms = [t for g in groups for t in g["terms"]]
    # The board layout is shared too (seeded by world + day, not player).
    random.Random(f"puzzle:{seed_root(world)}:{world.world_day}").shuffle(terms)
    return {"groups": groups, "terms": terms}


def _match_group(groups: list[dict], guess: list[str]) -> dict | None:
    gset = {t.lower() for t in guess}
    for g in groups:
        if {t.lower() for t in g["terms"]} == gset:
            return g
    return None


def _puzzle_view(p: dict, attempt: PuzzleAttempt | None) -> dict:
    # Keep only guesses made on TODAY's board. Rows from the retired
    # number-guessing game (ints, not term lists) are ignored, and so is a
    # guess naming a term that is not on this board: a deploy that changes how
    # the day's board is drawn must not strand anyone who already played.
    tier_of = {t.lower(): g["tier"] for g in p["groups"] for t in g["terms"]}
    guesses: list[list[str]] = [
        g for g in (attempt.guesses if attempt else [])
        if isinstance(g, list) and all(isinstance(t, str) and t.lower() in tier_of for t in g)]
    found = [g for g in (_match_group(p["groups"], guess) for guess in guesses) if g]
    mistakes = len(guesses) - len(found)
    return {
        "guesses": guesses,
        "guess_tiers": [[tier_of[t.lower()] for t in guess] for guess in guesses],
        "found": found,
        "mistakes_left": MAX_MISTAKES - mistakes,
    }


async def _attempt_today(db: AsyncSession, world: World, player: Player) -> PuzzleAttempt | None:
    return await db.scalar(
        select(PuzzleAttempt).where(
            PuzzleAttempt.world_id == world.id,
            PuzzleAttempt.player_id == player.id,
            PuzzleAttempt.world_day == world.world_day,
        )
    )


async def puzzle_class_block(db: AsyncSession, world: World) -> dict:
    """The class's day at the Tavern, as counts only (never names): how many
    merchants solved today's ledger, how many have finished it (solved or out
    of mistakes) and how many there are. NPCs and demo visitors are not
    counted."""
    humans = (Player.world_id == world.id, Player.is_npc.is_(False),
              Player.is_visitor.is_(False))
    of = await db.scalar(select(func.count()).select_from(Player).where(*humans)) or 0
    row = (await db.execute(
        select(func.count().filter(PuzzleAttempt.solved.is_(True)),
               func.count().filter(PuzzleAttempt.finished.is_(True)))
        .join(Player, Player.id == PuzzleAttempt.player_id)
        .where(PuzzleAttempt.world_id == world.id, PuzzleAttempt.world_day == world.world_day,
               *humans))).one()
    return {"solved": int(row[0] or 0), "finished": int(row[1] or 0), "of": int(of)}


async def get_puzzle_state(db: AsyncSession, world: World, player: Player) -> dict:
    p = puzzle_of_the_day(world)
    attempt = await _attempt_today(db, world, player)
    view = _puzzle_view(p, attempt)
    streak = await db.scalar(
        select(Streak).where(Streak.player_id == player.id, Streak.kind == "puzzle")
    )
    finished = bool(attempt and attempt.finished)
    # A streak that skipped a day is over — show it as such.
    alive = bool(streak and streak.last_day >= world.world_day - 1)
    return {
        "day": world.world_day,
        "terms": p["terms"],
        "found": view["found"],
        "guesses": view["guesses"],
        "guess_tiers": view["guess_tiers"],
        "mistakes_left": view["mistakes_left"],
        "max_mistakes": MAX_MISTAKES,
        "solved": bool(attempt and attempt.solved),
        "finished": finished,
        "reveal": p["groups"] if finished else None,
        "streak": streak.count if alive else 0,
        "streak_best": streak.best if streak else 0,
        "reward_effort": PUZZLE_REWARD_EFFORT,
        "flawless_bonus": PUZZLE_FLAWLESS_BONUS,
        "class": await puzzle_class_block(db, world),
    }


async def guess_puzzle(db: AsyncSession, world: World, player: Player,
                       terms: list[str]) -> dict:
    p = puzzle_of_the_day(world)
    valid = {t.lower() for t in p["terms"]}
    guess = [t for t in terms]
    if len(guess) != 4 or len({t.lower() for t in guess}) != 4:
        raise GameError("pick exactly four different terms")
    if not all(t.lower() in valid for t in guess):
        raise GameError("those terms are not on today's board")

    attempt = await _attempt_today(db, world, player)
    if attempt is None:
        attempt = PuzzleAttempt(world_id=world.id, player_id=player.id,
                                world_day=world.world_day, guesses=[])
        db.add(attempt)
        await db.flush()
    if attempt.finished:
        raise GameError("today's ledger is closed — come back tomorrow")

    view = _puzzle_view(p, attempt)
    gset = {t.lower() for t in guess}
    found_terms = {t.lower() for g in view["found"] for t in g["terms"]}
    if gset & found_terms:
        raise GameError("some of those are already solved")
    if any({t.lower() for t in old} == gset for old in view["guesses"]):
        return {"result": "already_guessed", "mistakes_left": view["mistakes_left"],
                "solved": False, "finished": False, "effort_gained": 0}

    attempt.guesses = list(attempt.guesses) + [guess]
    group = _match_group(p["groups"], guess)
    effort_gained = 0
    one_away = False
    if group:
        solved = len(_puzzle_view(p, attempt)["found"]) == 4
        if solved:
            attempt.solved = True
            attempt.finished = True
            await _bump_streak(db, world, player, "puzzle")
            mistakes = len(_puzzle_view(p, attempt)["guesses"]) - 4
            effort_gained = PUZZLE_REWARD_EFFORT + (
                PUZZLE_FLAWLESS_BONUS if mistakes == 0 else 0)
            player.effort = min(T.BALANCE["effort_cap"], player.effort + effort_gained)
            await emit(db, world, "puzzle_solved",
                       {"mistakes": mistakes, "effort": effort_gained}, actor=player.id)
    else:
        one_away = any(
            len(gset & {t.lower() for t in g["terms"]}) == 3 for g in p["groups"])
        if _puzzle_view(p, attempt)["mistakes_left"] <= 0:
            attempt.finished = True
            await emit(db, world, "puzzle_failed", {}, actor=player.id)

    player.last_active_day = world.world_day
    view = _puzzle_view(p, attempt)
    return {
        "result": "correct" if group else "one_away" if one_away else "wrong",
        "group": group,
        "mistakes_left": view["mistakes_left"],
        "solved": attempt.solved,
        "finished": attempt.finished,
        "reveal": p["groups"] if attempt.finished else None,
        "effort_gained": effort_gained,
        "class": await puzzle_class_block(db, world),
    }


# -- Fishing at the Docks -------------------------------------------------------
#
# Two waters draw down ONE stock. The roll is server-decided and seeded; the
# bite timing, nibbles and strike window are theatre only. Every cast stores
# its fish (species, weight, art) on the catch row, so there is a collection
# log, and a fish can be let go afterwards (services/docks.release), which puts
# it back into the harbour and adds to the Steward tally.

# (roll floor out of 10,000, trophy name) — checked in order, rarest first.
# This is the DEEP table; the shallows only ever offer the last (smug) trout.
TROPHIES = [
    (9850, "The Gilded Leviathan"),
    (9400, "Old Whiskerjaw"),
    (8500, "A Remarkably Smug Trout"),
]
SHALLOW_TROPHY_FLOOR = 9450
# Which painted fish stands in for a trophy (the art is in assets/fish).
TROPHY_ART = {
    "The Gilded Leviathan": "moonlit_pike",
    "Old Whiskerjaw": "saltharbor_bream",
    "A Remarkably Smug Trout": "ledger_carp",
}

WATERS = {
    "shallows": {
        "id": "shallows", "name": "The Shallows",
        "blurb": "Calm water by the pier. Small fish, steady luck.",
        "art": "scenes/docks_water",
    },
    "deep": {
        "id": "deep", "name": "The Deep",
        "blurb": "Past the buoys. Long waits, big hauls, and the odd legend.",
        "art": "scenes/docks_water",
    },
}

# id, name, weight range (decigrams, 100 = one pound on the card), lure odds
# per water. Ids are the file names in assets/fish.
SPECIES = [
    {"id": "copper_minnow", "name": "Copper Minnow", "range": (50, 250),
     "odds": {"shallows": 30, "deep": 0},
     "note": "Permanently startled. Small change with fins."},
    {"id": "reedgill", "name": "Reedgill", "range": (200, 450),
     "odds": {"shallows": 28, "deep": 0},
     "note": "Dreamy, and not paying attention to the market."},
    {"id": "marketday_perch", "name": "Marketday Perch", "range": (300, 650),
     "odds": {"shallows": 24, "deep": 6},
     "note": "Striped, bustling, has somewhere to be."},
    {"id": "ledger_carp", "name": "Ledger Carp", "range": (500, 900),
     "odds": {"shallows": 12, "deep": 10},
     "note": "Wears spectacles. Has seen your books and has notes."},
    {"id": "saltharbor_bream", "name": "Saltharbor Bream", "range": (600, 1000),
     "odds": {"shallows": 6, "deep": 22},
     "note": "Weather-beaten scowl. Remembers when the harbour was full."},
    {"id": "moonlit_pike", "name": "Moonlit Pike", "range": (800, 1300),
     "odds": {"shallows": 0, "deep": 24},
     "note": "All teeth and sideways glances. Negotiates at night."},
    {"id": "dowager_flounder", "name": "Dowager Flounder", "range": (700, 1200),
     "odds": {"shallows": 0, "deep": 20},
     "note": "Flat, speckled and gravely unimpressed by your bait."},
    {"id": "audit_eel", "name": "The Auditing Eel", "range": (900, 1500),
     "odds": {"shallows": 0, "deep": 10},
     "note": "Narrow-eyed and slippery. Always finds the discrepancy."},
]
SPECIES_BY_ID = {s["id"]: s for s in SPECIES}
SPECIES_BY_NAME = {s["name"]: s for s in SPECIES}

MISS_FLAVOR = [
    "The hook comes back bare. The fish send their regards.",
    "A boot. A remarkably old boot. You throw it back.",
    "Seaweed. Philosophically interesting seaweed.",
    "Something enormous inspects your bait, and declines.",
    "A single indignant bubble surfaces. Nothing else.",
]
# Said instead of the above when the water really is empty.
BARE_FLAVOR = [
    "Not so much as a ripple. Where did they all go?",
    "The line comes up dry. The gulls look away politely.",
    "You can see the bottom. That is not a good sign.",
]


def _size_class(weight_dg: int) -> str:
    return "minnow" if weight_dg < 300 else "keeper" if weight_dg < 700 else "prize"


def fish_capacity(world: World) -> int:
    return (world.config or {}).get("fish_capacity", T.BALANCE["fish_capacity"])


def stock_share(world: World) -> float:
    return world.fish_stock / max(1, fish_capacity(world))


def harbour_band(ratio: float) -> str:
    if ratio >= 0.7:
        return "teeming"
    if ratio >= 0.45:
        return "steady"
    if ratio >= 0.25:
        return "thinning"
    if ratio >= 0.1:
        return "scarce"
    return "bare"


def hit_chance(water: str, ratio: float) -> float:
    """Odds a cast lands anything. The deep gives out first when the harbour
    thins, which is what makes a depleted fishery feel depleted."""
    if water == "deep":
        return min(0.85, 1.05 * ratio ** 1.3)
    return min(0.9, 1.25 * ratio)


def _haul_size(water: str, ratio: float, rng: random.Random) -> int:
    if water == "deep":
        scale = min(1.0, ratio * 1.4)
        return (1 + (1 if rng.random() < 0.75 * scale else 0)
                + (1 if rng.random() < 0.55 * scale else 0)
                + (1 if rng.random() < 0.30 * scale else 0))
    return (1 + (1 if rng.random() < ratio * 0.5 else 0)
            + (1 if rng.random() < ratio * 0.2 else 0))


def _pick_species(water: str, rng: random.Random) -> dict:
    pool = [(s, s["odds"][water]) for s in SPECIES if s["odds"][water] > 0]
    pick = rng.uniform(0, sum(w for _, w in pool))
    for s, w in pool:
        pick -= w
        if pick <= 0:
            return s
    return pool[-1][0]


def fish_row(spec: dict, weight: int, trophy: str | None = None) -> dict:
    return {"species": spec["name"], "species_id": spec["id"], "weight": weight,
            "size_class": _size_class(weight), "art": f"fish/{spec['id']}",
            "trophy": trophy, "released": False}


def clean_water(water: str | None) -> str:
    water = (water or "shallows").lower()
    if water not in WATERS:
        raise GameError("pick the shallows or the deep")
    return water


async def kept_today(db: AsyncSession, world: World, player: Player) -> int:
    """Fish the player is holding on to from today's casts (let-go fish do not
    count against a royal quota)."""
    return int(await db.scalar(
        select(func.coalesce(func.sum(FishingCatch.fish_qty - FishingCatch.released_qty), 0))
        .where(FishingCatch.world_id == world.id, FishingCatch.player_id == player.id,
               FishingCatch.world_day == world.world_day)) or 0)


async def cast_line(db: AsyncSession, world: World, player: Player,
                    water: str | None = None) -> dict:
    water = clean_water(water)
    rules = world.fishing_rules or {}
    if rules.get("closed"):
        raise GameError("the fishery is closed by royal order")
    quota = rules.get("quota")
    room = None
    if quota is not None:
        room = quota - await kept_today(db, world, player)
        if room <= 0:
            raise GameError(f"royal quota reached ({quota}/day)")
    prev_best = await db.scalar(
        select(func.coalesce(func.max(FishingCatch.weight), 0)).where(
            FishingCatch.player_id == player.id)
    )
    n_today = int(await db.scalar(
        select(func.count()).select_from(FishingCatch).where(
            FishingCatch.world_id == world.id, FishingCatch.player_id == player.id,
            FishingCatch.world_day == world.world_day)) or 0)
    seen_species = await _species_seen(db, player)
    # The harbour's stock is one number the whole class draws down, and a
    # cast holds only the SHARED gate: two anglers at once each read it, each
    # wrote "stock minus my haul", and the commons lost only one haul. Take
    # the world row and re-read it before the stock decides anything.
    from . import locking

    await locking.lock_world_row(db, world)
    spend_effort(player, T.BALANCE["fishing_effort_cost"])
    # Deterministic per world/player/day/cast: reproducible sims, no rerolls.
    # Rooted in the world's secret (worlds.seed_root), not its public id: a
    # cast cannot be previewed from values in /state.
    rng = random.Random(
        f"cast:{seed_root(world)}:{player.id}:{world.world_day}:{n_today}:{water}")
    ratio = stock_share(world)
    # Catch scales with stock: a depleted commons yields nothing (Week 6).
    qty = 0
    if rng.random() < hit_chance(water, ratio):
        qty = _haul_size(water, ratio, rng)
    qty = min(qty, world.fish_stock)  # the harbour cannot give what it lacks
    if room is not None:
        qty = min(qty, room)
    fish: list[dict] = []
    weight = 0
    trophy = None
    if qty:
        for _ in range(qty):
            spec = _pick_species(water, rng)
            lo, hi = spec["range"]
            fish.append(fish_row(spec, rng.randint(lo // 10, hi // 10) * 10))
        troll = rng.randint(0, 9999)
        if water == "deep":
            for threshold, name in TROPHIES:
                if troll >= threshold:
                    trophy = name
                    break
        elif troll >= SHALLOW_TROPHY_FLOOR:
            trophy = TROPHIES[-1][1]
        if trophy:
            # The legend is the biggest fish in the haul, made bigger, and
            # wears the painted fish that stands in for it.
            big = max(range(len(fish)), key=lambda i: fish[i]["weight"])
            spec = SPECIES_BY_ID[TROPHY_ART[trophy]]
            top = 2800 if trophy != TROPHIES[0][1] else 4000
            w = rng.randint(1500 // 10, top // 10) * 10
            fish[big] = fish_row(spec, w, trophy)
        for i, f in enumerate(fish):
            f["index"] = i
        weight = sum(f["weight"] for f in fish)
        world.fish_stock = max(0, world.fish_stock - qty)
        await adjust_goods(db, world.id, player, "fish", qty)
    new_species = []
    for f in fish:
        sid = f["species_id"]
        f["new_species"] = sid not in seen_species and sid not in new_species
        if f["new_species"]:
            new_species.append(sid)
    catch = FishingCatch(world_id=world.id, player_id=player.id, world_day=world.world_day,
                         fish_qty=qty, weight=weight, trophy=trophy, water=water,
                         fish=fish, released_qty=0)
    db.add(catch)
    await db.flush()
    if trophy:
        await _award(db, world, player, f"trophy:{trophy}")
    player.last_active_day = world.world_day
    await emit(db, world, "fishing_cast",
               {"qty": qty, "weight": weight, "trophy": trophy, "water": water},
               actor=player.id)
    # Theatre. The strike window and bite tells never reach the roll above.
    if qty == 0:
        bite = rng.choice(["light", "light", "firm"])
    elif trophy or qty >= 3:
        bite = rng.choice(["heavy", "heavy", "firm"])
    else:
        bite = rng.choice(["firm", "firm", "light"])
    after = stock_share(world)
    return {
        "catch_id": str(catch.id),
        "water": water,
        "qty": qty,
        "weight": weight,
        "fish": fish,
        "trophy": trophy,
        "new_species": new_species,
        # Choreography hints for the client: when the bite comes, how many
        # false nibbles first. Pure theater — the outcome is already decided.
        "bite_ms": rng.randint(1400, 2600) if water == "deep" else rng.randint(900, 2000),
        "nibbles": rng.randint(0, 2),
        "strike_ms": rng.randint(650, 900),
        "bite": bite,
        "personal_best": bool(qty and weight > prev_best and prev_best > 0),
        "miss_flavor": None if qty else rng.choice(MISS_FLAVOR if after >= 0.1 else BARE_FLAVOR),
        "stock_hint": _stock_hint(after),
        "harbour": {"share": round(after, 3), "band": harbour_band(after),
                    "shadows": shadow_count(world)},
        "effort": player.effort,
        "casts_today": n_today + 1,
    }


def shadow_count(world: World) -> int:
    """How many fish shadows the scene should draw: follows the real stock."""
    if world.fish_stock <= 0:
        return 0
    return max(1, min(12, round(stock_share(world) * 14)))


async def _species_seen(db: AsyncSession, player: Player) -> set[str]:
    rows = (await db.scalars(select(FishingCatch.fish).where(
        FishingCatch.player_id == player.id, FishingCatch.fish_qty > 0))).all()
    return {f.get("species_id") for fish in rows for f in (fish or [])}


def _stock_hint(ratio: float) -> str:
    if ratio > 0.7:
        return "The water boils with fish."
    if ratio > 0.4:
        return "A decent day on the water."
    if ratio > 0.15:
        return "The casts come back light. Something is wrong out there."
    return "The water is quiet. Too quiet."


FISH_LOG_DAYS = 28


def fishery_regen(world: World) -> None:
    """Logistic regrowth at daily close — the commons can recover if allowed,
    but max regrowth (~r*cap/4 ≈ 30/day) loses to a class fishing freely.
    The day's closing stock goes in the harbour log for the gauge's trend."""
    cap = fish_capacity(world)
    rate = T.BALANCE["fish_regen_rate_bp"] / 10_000
    s = world.fish_stock
    world.fish_stock = min(cap, s + max(0, round(rate * s * (1 - s / cap))))
    cfg = dict(world.config or {})
    log = {str(k): v for k, v in (cfg.get("fish_log") or {}).items()}
    log[str(world.world_day)] = {"before": s, "after": world.fish_stock}
    keep = sorted(log, key=int)[-FISH_LOG_DAYS:]
    cfg["fish_log"] = {k: log[k] for k in keep}
    world.config = cfg


# -- The Traveling Merchant (Week 1 onboarding) ----------------------------------

MERCHANT_PORTS = ["Saltharbor", "Milltown", "The Crossroads"]
MERCHANT_GOODS = ["grain", "wool", "wood", "cloth"]
MERCHANT_CAPACITY = 10
MERCHANT_BANKROLL = 100


def _merchant_instance(seed: int) -> dict:
    rng = random.Random(f"merchant:{seed}")
    prices = {
        port: {g: max(5, round(T.GOODS[g].anchor * rng.uniform(0.5, 1.6)))
               for g in MERCHANT_GOODS}
        for port in MERCHANT_PORTS
    }
    return {"ports": MERCHANT_PORTS, "goods": MERCHANT_GOODS, "prices": prices,
            "capacity": MERCHANT_CAPACITY, "bankroll": MERCHANT_BANKROLL}


def _optimal_profit(inst: dict) -> int:
    """Best possible final coins minus bankroll. Since the only state carried
    between legs is coins, and the best a leg can do never decreases with more
    coins, maximizing coins leg by leg is globally optimal."""
    coins = inst["bankroll"]
    for i in range(len(inst["ports"]) - 1):
        cur, nxt = inst["ports"][i], inst["ports"][i + 1]
        best_end = coins
        # Enumerate allocations of up to `capacity` crates among the goods.
        def alloc(goods: list[str], cap: int, spend: int, revenue: int) -> None:
            nonlocal best_end
            end = coins - spend + revenue
            if end > best_end:
                best_end = end
            if not goods or cap == 0:
                return
            g, rest = goods[0], goods[1:]
            buy_p, sell_p = inst["prices"][cur][g], inst["prices"][nxt][g]
            for q in range(0, cap + 1):
                s = spend + q * buy_p
                if s > coins:
                    break
                alloc(rest, cap - q, s, revenue + q * sell_p)
        alloc(inst["goods"], inst["capacity"], 0, 0)
        coins = best_end
    return coins - inst["bankroll"]


async def _merchant_run(db: AsyncSession, world: World, player: Player) -> MerchantRun | None:
    return await db.scalar(
        select(MerchantRun).where(MerchantRun.world_id == world.id,
                                  MerchantRun.player_id == player.id)
    )


def _merchant_seed(player: Player) -> int:
    return random.Random(str(player.id)).randint(0, 2**30)


async def merchant_state(db: AsyncSession, world: World, player: Player) -> dict:
    """GET /merchant: a pure read. The run's seed comes from the player, so
    the voyage can be shown before any row exists; the row is written by the
    first POST (`merchant_submit`), under the player's lock."""
    run = await _merchant_run(db, world, player)
    inst = _merchant_instance(run.seed if run is not None else _merchant_seed(player))
    completed = bool(run and run.completed)
    out = {**inst, "completed": completed, "profit": run.profit if run is not None else 0,
           # numbers round: the bankroll is a stake, not the player's purse
           "bankroll_line": (f"The caravan master stakes you {int(inst['bankroll']):,} "
                             "coppers for the ride. You keep the profit.")}
    if completed:
        best = _optimal_profit(inst)
        out["best_profit"] = best
        out["pct_of_best"] = round(100 * run.profit / best) if best > 0 else 100
    return out


async def merchant_submit(db: AsyncSession, world: World, player: Player,
                          legs: list[dict]) -> dict:
    """legs = [{"port": name, "buy": {good: qty}}, ...] in port order; cargo is
    sold automatically at the NEXT port. Comparative advantage, re-skinned."""
    run = await db.scalar(
        select(MerchantRun).where(MerchantRun.world_id == world.id,
                                  MerchantRun.player_id == player.id)
    )
    if run is None:
        # The first visit no longer writes (a GET never does): the run is
        # opened here, under the acting player's row lock.
        run = MerchantRun(world_id=world.id, player_id=player.id, seed=_merchant_seed(player))
        db.add(run)
        await db.flush()
    if run.completed:
        raise GameError("the Traveling Merchant has moved on")
    inst = _merchant_instance(run.seed)
    coins = inst["bankroll"]
    if len(legs) != len(inst["ports"]) - 1:
        raise GameError(f"plan exactly {len(inst['ports']) - 1} legs")
    for i, leg in enumerate(legs):
        port, next_port = inst["ports"][i], inst["ports"][i + 1]
        if leg.get("port") != port:
            raise GameError(f"leg {i + 1} must start at {port}")
        buys = leg.get("buy") or {}
        total_qty = sum(buys.values())
        if total_qty > inst["capacity"]:
            raise GameError(f"cargo hold fits {inst['capacity']} crates")
        cost = 0
        for good, qty in buys.items():
            if good not in inst["goods"] or qty < 0:
                raise GameError("unknown cargo")
            cost += inst["prices"][port][good] * qty
        if cost > coins:
            raise GameError(f"not enough coin at {port} (have {coins}, need {cost})")
        coins -= cost
        for good, qty in buys.items():
            coins += inst["prices"][next_port][good] * qty
    profit = coins - inst["bankroll"]
    run.completed = True
    run.profit = profit
    reward = max(20, min(T.BALANCE["merchant_reward_cap"], profit))
    adjust_coins(player, reward)
    await _award(db, world, player, "traveling_merchant")
    await emit(db, world, "merchant_completed", {"profit": profit, "reward": reward},
               actor=player.id)
    best = _optimal_profit(inst)
    return {"profit": profit, "reward": reward, "best_profit": best,
            "pct_of_best": round(100 * profit / best) if best > 0 else 100}


# -- The haggling caravan ---------------------------------------------------------
#
# The haggle is a conversation now and lives in services/caravan.py (visitor,
# hidden limit, concession model, line banks). These are the names the rest
# of the app and the tests already import.

HAGGLE_MAX_OFFERS = caravan.MAX_EXCHANGES
VISITORS = caravan.VISITORS


def _haggle_rng(world: World, player: Player) -> random.Random:
    # The visitor's hidden limit is dealt from the world's secret, not its id.
    return caravan.deal_rng(world, player)


async def _haggle_today(db: AsyncSession, world: World, player: Player) -> HaggleSession | None:
    return await caravan.session_today(db, world, player)


async def haggle_state(db: AsyncSession, world: World, player: Player) -> dict:
    # `_haggle_today` is looked up here, at call time, so the two-tabs test
    # (and anything else that swaps it) still sits between the look and the deal.
    return await caravan.state(db, world, player, lookup=_haggle_today)


async def haggle_offer(db: AsyncSession, world: World, player: Player, price: int) -> dict:
    return await caravan.legacy_offer(db, world, player, price)


async def haggle_walk(db: AsyncSession, world: World, player: Player) -> dict:
    return await caravan.walk(db, world, player)


# -- streaks, achievements, cosmetics ---------------------------------------------

async def _bump_streak(db: AsyncSession, world: World, player: Player, kind: str) -> Streak | None:
    streak = await db.scalar(
        select(Streak).where(Streak.player_id == player.id, Streak.kind == kind)
    )
    if streak is None:
        # Two first-ever requests can both find no row (on SQLite the player
        # lock is a no-op): the loser re-reads the winner's row instead of
        # failing the whole request on the unique key.
        try:
            async with db.begin_nested():
                streak = Streak(world_id=world.id, player_id=player.id, kind=kind,
                                count=0, best=0, last_day=-99)
                db.add(streak)
                await db.flush()
        except IntegrityError:
            streak = await db.scalar(
                select(Streak).where(Streak.player_id == player.id, Streak.kind == kind)
                .execution_options(populate_existing=True))
            if streak is None:
                raise
    if streak.last_day == world.world_day:
        return None
    streak.count = streak.count + 1 if streak.last_day == world.world_day - 1 else 1
    streak.best = max(streak.best, streak.count)
    streak.last_day = world.world_day
    return streak


ACHIEVEMENTS = {
    "traveling_merchant": "Saw the World",
    "first_trade": "Open for Business",
    "cloth_baron": "Cloth Baron",
    "master_angler": "Master Angler",
    "survived_drought": "Survived the Drought",
    "arbitrage_artist": "Arbitrage Artist",
    "monopolist": "By Royal Appointment",
    "puzzle_week": "Ledger Sage",
    "silver_tongue": "Silver Tongue",
    "harbour_steward": "Friend of the Harbour",
    # The Patrons' Wall (services/patron.py)
    "patron": "Patron of the Town",
    "first_patron": "First Patron of Agora",
}


def achievement_name(achievement_id: str) -> str:
    if achievement_id.startswith("trophy:"):
        return achievement_id[7:]
    return ACHIEVEMENTS.get(achievement_id, achievement_id.replace("_", " ").title())


COSMETICS = {
    # earned (prestige) — achievement_id -> cosmetic
    "earned": {
        "traveling_merchant": {"id": "hat_wayfarer", "name": "Wayfarer's Hat"},
        "master_angler": {"id": "rod_gilded", "name": "Gilded Rod"},
        "monopolist": {"id": "cloak_royal", "name": "Royal Charter Cloak"},
        "puzzle_week": {"id": "quill_sage", "name": "Sage's Quill"},
    },
    # boutique (coin sink, DECISIONS.md #10)
    "boutique": {
        # prices mirror services/shopkit.PIECES (balance v3 owns the ladder)
        "awning_striped": {"name": "Striped Awning", "price": 280},
        "sign_gilt": {"name": "Gilt Shop Sign", "price": 1400},
        "fountain_small": {"name": "Courtyard Fountain", "price": 3000},
        "peacock": {"name": "A Live Peacock", "price": 4200},
    },
}


# Achievements a purchase with coppers can trigger: never Market Wars points.
# Kept the same as tournament.BOUGHT_ACHIEVEMENTS (the other side of the rule).
BOUGHT_ACHIEVEMENTS = frozenset({"patron", "first_patron", "lighthouse_patron",
                                 "lighthouse_founder", "monopolist"})


async def _award(db: AsyncSession, world: World, player: Player, achievement_id: str) -> None:
    exists = await db.scalar(
        select(PlayerAchievement).where(
            PlayerAchievement.player_id == player.id,
            PlayerAchievement.achievement_id == achievement_id,
        )
    )
    if exists:
        return
    db.add(PlayerAchievement(world_id=world.id, player_id=player.id,
                             achievement_id=achievement_id, world_day=world.world_day))
    cosmetic = COSMETICS["earned"].get(achievement_id)
    if cosmetic:
        db.add(PlayerCosmetic(world_id=world.id, player_id=player.id,
                              cosmetic_id=cosmetic["id"]))
    await emit(db, world, "achievement", {"id": achievement_id}, actor=player.id)
    # Game layer: every achievement is also worth renown (rank XP, never a
    # grade input). Imported here so services/renown stays a leaf module.
    from . import renown as renown_svc

    # Numbers round, directive 4: an achievement that coppers bought (the
    # Patrons' Wall) grants its renown UNSCORED: it lifts rank like any other,
    # but no house's Market Wars score moves for it.
    await renown_svc.award(db, world, player,
                           renown_svc.achievement_renown(achievement_id),
                           f"achievement:{achievement_id}",
                           scores=achievement_id not in BOUGHT_ACHIEVEMENTS)


async def award(db, world, player, achievement_id):
    await _award(db, world, player, achievement_id)


async def buy_cosmetic(db: AsyncSession, world: World, player: Player, cosmetic_id: str) -> None:
    """The Boutique's four pieces. The kit registry (services/shopkit) owns
    pricing rules, rank gates and auto-dressing, so the old and new routes
    behave the same."""
    if cosmetic_id not in COSMETICS["boutique"]:
        raise GameError("the Boutique does not stock that")
    from . import shopkit

    await shopkit.buy(db, world, player, cosmetic_id)


# -- the daily streak chest ---------------------------------------------------------

def _daily_bonus_coins(streak_count: int, week: int = 1) -> int:
    """The login-streak bonus (template.REWARDS, balance v3): base + step per
    day of streak, capped, then scaled by the week. Week 1, day 2: 20. A
    two-week streak in week 4: 80, about an eighth of that day's income."""
    r = T.REWARDS
    base = min(r["streak_cap"], r["streak_base"] + r["streak_step"] * streak_count)
    return T.scaled(base, week)


async def login_streak(db: AsyncSession, world: World, player: Player) -> dict | None:
    """First visit of each world day: bump the login streak, and from the
    second consecutive day onward hand over a small coin bonus that grows with
    the streak. Returns the grant (once) so the UI can make a moment of it.

    This runs inside GET /state, which takes no lock. So: a cheap unlocked
    look first (a column, not the Streak entity, which would pin a stale copy
    in the session), and the common poll stays a pure read. Only on the first
    visit of a day does it do what a POST does: take the world's shared gate,
    re-read the world (the day may just have turned), lock AND re-read the
    player row, and only then read and bump the streak. The bonus is
    therefore added to the committed balance, and two first-of-day requests
    landing together pay it once. Keep this the first thing /state does: the
    refresh would drop pending changes on the player."""
    from . import locking

    seen = await db.scalar(select(Streak.last_day).where(
        Streak.player_id == player.id, Streak.kind == "login"))
    if seen == world.world_day:
        return None
    await locking.relock_actor(db, world, player)
    bumped = await _bump_streak(db, world, player, "login")
    if bumped is None or bumped.count < 2:
        return None
    coins = _daily_bonus_coins(bumped.count, world.current_week)
    adjust_coins(player, coins)
    await emit(db, world, "daily_bonus", {"streak": bumped.count, "coins": coins},
               actor=player.id)
    return {"streak": bumped.count, "coins": coins}
