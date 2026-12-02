"""The playtest kit (bible section 10): jump straight to the deep game.

Dev and test only. api/dev.py mounts these behind `settings.env in
("dev", "test")` and guards every handler again; nothing here is reachable in
production.

- grant: hand the acting player coins, effort, renown, goods, cosmetics,
  achievements.
- presets: rewrite the acting player into a stage of life (fresh, apprentice,
  shopkeeper, tycoon): purse, pack, works with workers, stocked shelves with
  price tags, owned and equipped dressing, achievements and trophies, streaks,
  a mastery profile, a shop name and a portrait.
- close N days, tick the market, jump the week, stage a town scene.

Coins and goods still move through the ledger helpers and every action leaves
a dev_* event, so a playtest world stays auditable.
"""
from __future__ import annotations

import importlib
import inspect
import random
import re
import uuid

from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from .. import template as T
from ..models import (
    CrierPost,
    DailyErrand,
    DbOrder,
    Facility,
    GuildLoan,
    Intervention,
    Inventory,
    License,
    MasteryEstimate,
    Player,
    PlayerAchievement,
    PlayerCosmetic,
    ShopListing,
    Streak,
    World,
)
from ..models import FishingCatch, Forecast, ForecastPick
from ..pedagogy.bank import LEARNING_OBJECTIVES
from . import fun as fun_svc
from . import profile as profile_svc
from . import renown as renown_svc
from .common import GameError, adjust_coins, adjust_goods, emit, get_inventory

EFFORT_MAX = 999
COINS_MAX = 10_000_000
_SLUG_RE = re.compile(r"^[A-Za-z0-9_:.' -]{1,60}$")


# -- catalog helpers ---------------------------------------------------------------

def known_cosmetics() -> list[str]:
    """Every cosmetic id: the old boutique and earned pieces plus the whole
    shop kit (a kit piece is a PlayerCosmetic row; see services/shopkit)."""
    from . import shopkit

    catalog = fun_svc.COSMETICS
    ids = (list(catalog.get("boutique", {}))
           + [c["id"] for c in catalog.get("earned", {}).values()])
    return ids + [pid for pid in shopkit.PIECES if pid not in ids]


def known_achievements() -> list[str]:
    return list(fun_svc.ACHIEVEMENTS) + [f"trophy:{name}" for _, name in fun_svc.TROPHIES]


def _chain(aptitude: str | None) -> dict[str, str | None]:
    """raw -> processed -> finished for an aptitude good, discovered from the
    template so a rebalance cannot leave the presets pointing at nothing."""
    raw = aptitude if aptitude in T.GOODS else "grain"
    processed = next((r.output for r in T.RECIPES.values()
                      if set(r.inputs) == {raw}), None)
    finished = next((r.output for r in T.RECIPES.values()
                     if processed and processed in r.inputs
                     and T.GOODS[r.output].tier == "finished"), None)
    return {"raw": raw, "processed": processed, "finished": finished}


def _facility_for(good: str | None) -> str | None:
    return next((f.id for f in T.FACILITIES.values() if f.output == good), None)


def _unlocked(world: World, good: str | None) -> bool:
    return bool(good) and good in T.GOODS and T.GOODS[good].unlock_week <= world.current_week


def _facility_ok(world: World, kind: str | None) -> bool:
    return bool(kind) and kind in T.FACILITIES \
        and T.FACILITIES[kind].unlock_week <= world.current_week


# -- grant -------------------------------------------------------------------------

async def grant(db: AsyncSession, world: World, player: Player, *,
                coins: int = 0, effort: int = 0, renown: int = 0,
                goods: dict[str, int] | None = None,
                cosmetics: list[str] | None = None,
                achievements: list[str] | None = None,
                catch_species: int = 0, forecast_days: int = 0,
                bell_tokens: int = 0) -> dict:
    """Add to (or, with negatives, take from) the acting player. Balances
    floor at zero rather than erroring: this is a tester's tool.
    `catch_species` adds that many species the player has not caught to the
    Docks book; `forecast_days` fills that many past days of Call It history
    the player has not called (followups)."""
    goods = goods or {}
    cosmetics = cosmetics or []
    achievements = achievements or []
    for good_id in goods:
        if good_id not in T.GOODS:
            raise GameError(f"unknown good {good_id}")
    for ident in (*cosmetics, *achievements):
        if not _SLUG_RE.match(ident or ""):
            raise GameError(f"that id will not do: {ident!r}")

    if coins:
        delta = max(-int(player.coins), min(int(coins), COINS_MAX - int(player.coins)))
        adjust_coins(player, delta)
    if effort:
        player.effort = max(0, min(EFFORT_MAX, player.effort + int(effort)))
    rank_up = None
    if renown > 0:
        rank_up = (await renown_svc.award(db, world, player, renown, "dev_grant"))["rank_up"]
    changed_goods: dict[str, int] = {}
    for good_id, qty in goods.items():
        inv = await get_inventory(db, world.id, player.id, good_id)
        delta = max(-inv.qty, int(qty))
        await adjust_goods(db, world.id, player, good_id, delta)
        changed_goods[good_id] = inv.qty

    # Achievements first: an earned one can bring its own cosmetic with it.
    before = int(player.renown or 0)
    for achievement_id in achievements:
        prize = fun_svc.COSMETICS.get("earned", {}).get(achievement_id)
        held = await db.scalar(select(PlayerAchievement.id).where(
            PlayerAchievement.player_id == player.id,
            PlayerAchievement.achievement_id == achievement_id))
        if prize and held is None:
            # fun.award adds the prize cosmetic itself; drop a copy granted
            # earlier so the two cannot collide on the unique constraint.
            await db.execute(delete(PlayerCosmetic).where(
                PlayerCosmetic.player_id == player.id,
                PlayerCosmetic.cosmetic_id == prize["id"]))
        await fun_svc.award(db, world, player, achievement_id)
    if int(player.renown or 0) != before and rank_up is None:
        old, new = renown_svc.rank_of(before), renown_svc.rank_of(player.renown)
        if old.id != new.id:
            rank_up = {"from": {"id": old.id, "name": old.name},
                       "to": {"id": new.id, "name": new.name, "slots": new.slots,
                              "perk": new.perk}}
    await db.flush()
    owned = set((await db.scalars(select(PlayerCosmetic.cosmetic_id).where(
        PlayerCosmetic.player_id == player.id))).all())
    catalog = set(known_cosmetics())
    unknown = []
    for cosmetic_id in cosmetics:
        if cosmetic_id not in catalog:
            unknown.append(cosmetic_id)
        if cosmetic_id not in owned:
            db.add(PlayerCosmetic(world_id=world.id, player_id=player.id,
                                  cosmetic_id=cosmetic_id))
            owned.add(cosmetic_id)
    await db.flush()
    extra: dict = {}
    if bell_tokens > 0:
        from . import rush as rush_svc   # late: rush imports half the game

        extra["bell_tokens"] = await rush_svc.grant_bell_token(
            db, world, player, "dev_grant", n=int(bell_tokens))
    if catch_species > 0:
        extra["catch_book"] = await add_catch_species(db, world, player, int(catch_species))
    if forecast_days > 0:
        extra["forecast_history"] = await seed_forecast_history(
            db, world, player, {"days": min(30, int(forecast_days)), "skill": 0.6},
            random.Random(f"grant-hist:{player.merchant_name}:{world.world_day}"),
            keep_streaks=True)
    await emit(db, world, "dev_grant",
               {"coins": coins, "effort": effort, "renown": renown, "goods": goods,
                "cosmetics": cosmetics, "achievements": achievements,
                "catch_species": catch_species, "forecast_days": forecast_days},
               actor=player.id)
    return {**extra, **{
        "coins": player.coins, "effort": player.effort,
        "renown": int(player.renown or 0),
        "rank": renown_svc.rank_view(player.renown or 0), "rank_up": rank_up,
        "inventory": changed_goods,
        "cosmetics": sorted((await db.scalars(select(PlayerCosmetic.cosmetic_id).where(
            PlayerCosmetic.player_id == player.id))).all()),
        "achievements": sorted((await db.scalars(
            select(PlayerAchievement.achievement_id).where(
                PlayerAchievement.player_id == player.id))).all()),
        "unknown_cosmetics": unknown,
    }}


# -- presets -----------------------------------------------------------------------
#
# Goods and works are written against the aptitude chain ("raw", "processed",
# "finished") so each preset fits whichever specialty the player drew. Shelf
# prices are multiples of the good's going price.

PRESETS: dict[str, dict] = {
    "fresh": {
        "label": "Fresh off the cart",
        "blurb": "Day one: 200 coppers, a pack of your specialty, a bare stall "
                 "and no name over the door yet.",
        "min_week": 1,
        "coins": T.BALANCE["starting_coins"], "effort": T.BALANCE["effort_per_day"],
        "renown": 0,
        "goods": {"raw": T.BALANCE["starting_endowment_qty"]},
        "works": [], "shelves": [], "cosmetics": [], "equipped": [], "front": None,
        "achievements": [], "streaks": None, "mastery": None,
        "shop_name": None, "portrait": None, "license": False,
    },
    "apprentice": {
        "label": "Apprentice",
        "blurb": "A week in: first works built, two goods on the shelf, an awning, "
                 "a painted sign and a doormat out, a streak begun. Hawker rank.",
        "min_week": 2,
        "coins": 420, "effort": 26, "renown": 140,
        "goods": {"raw": 24, "processed": 6, "fish": 3},
        "works": [("raw", 1, 0)],
        "shelves": [("raw", 1.0, 8, 14), ("processed", 1.1, 3, 5)],
        "cosmetics": ["awning_striped", "sign_plain", "doormat", "hat_wayfarer"],
        "equipped": ["awning_striped", "sign_plain", "doormat"], "front": None,
        "achievements": ["traveling_merchant", "first_trade"],
        "streaks": {"login": (3, 3), "puzzle": (2, 2)},
        "mastery": "early",
        "shop_name": "The Lucky Sheaf", "portrait": "avatars/a05", "license": False,
        # followups: the Docks' catch book and Pip's Roost history of a merchant this far in
        "catch_book": {"species": 3, "released": 1, "trophies": 0},
        "forecast_history": {"days": 3, "skill": 0.5},
        # stage 5: a bell token on the rope (ring it with bare shelves for a
        # supplier's crate) and two rushes behind them, so stakes are sized
        "tokens": 1, "rushes": [260, 340],
    },
    "shopkeeper": {
        "label": "Shopkeeper",
        "blurb": "Mid-course: a three-step works chain with hired hands, four "
                 "priced shelves, a dressed shopfront, a trophy fish. Shopkeeper rank.",
        "min_week": 4,
        "coins": 1400, "effort": 32, "renown": 520,
        "goods": {"raw": 30, "processed": 14, "finished": 8, "fish": 4, "bread": 5,
                  "herbs": 6, "ore": 4},
        "works": [("raw", 2, 2), ("processed", 2, 1), ("finished", 1, 0)],
        "shelves": [("finished", 1.12, 6, 41), ("processed", 1.08, 8, 58),
                    ("raw", 1.0, 10, 96), ("fish", 1.15, 3, 12)],
        "cosmetics": ["awning_gold", "awning_striped", "sign_gilt", "bunting", "lantern",
                      "window_box", "cat", "hat_wayfarer", "quill_sage"],
        "equipped": ["awning_gold", "sign_gilt", "bunting", "lantern", "window_box"],
        "front": "front_fine",
        "achievements": ["traveling_merchant", "first_trade", "silver_tongue",
                         "arbitrage_artist", "puzzle_week",
                         "trophy:A Remarkably Smug Trout"],
        "streaks": {"login": (9, 12), "puzzle": (7, 9)},
        "mastery": "mid",
        "shop_name": "Thimble & Thread", "portrait": "avatars/a09", "license": False,
        "catch_book": {"species": 6, "released": 3, "trophies": 1},
        "forecast_history": {"days": 8, "skill": 0.65},
        # stage 5: two Fine pieces, a street lamp on the Patrons' Wall, a token,
        # and a rush history that makes a Ring cart worth about 300
        "grades": {"awning_gold": 1, "lantern": 1}, "patron": (1, 0),
        "tokens": 1, "rushes": [980, 1240, 1110],
    },
    "tycoon": {
        "label": "Tycoon",
        "blurb": "Late game: top-tier works with crews and scrubbers, a full "
                 "pantry across every tier, every piece of shop dressing, every "
                 "trophy, a Crown licence. Magnate rank.",
        "min_week": 6,
        # balance v3: the richest purse in a seeded week 6 is 6-8 thousand (the
        # wealth is in the works and the kit); 3,200 renown is Magnate with one
        # prestige star, so the Trophy Shelf is on the wall.
        "coins": 6000, "effort": 40, "renown": 3200,
        "goods": {"raw": 60, "processed": 40, "finished": 24, "fish": 12, "bread": 14,
                  "garments": 10, "herbs": 20, "ore": 18, "medicine": 8, "iron": 10,
                  "tapestries": 6, "tools": 8, "glowdye": 5, "lumber": 12,
                  "flour": 12, "cloth": 12},
        "works": [("raw", 3, 4), ("processed", 3, 4), ("finished", 3, 3),
                  ("tapestries", 2, 2), ("tools", 2, 2), ("iron", 2, 2),
                  ("glowdye", 2, 2)],
        "shelves": [("finished", 1.15, 12, 318), ("processed", 1.1, 14, 402),
                    ("raw", 1.0, 16, 655), ("tapestries", 1.2, 4, 87),
                    ("tools", 1.12, 5, 104), ("glowdye", 1.25, 3, 39)],
        # Owns the whole wardrobe; hangs the ten that fill a Magnate's Grand Front.
        "cosmetics": "*",
        "equipped": ["awning_gold", "sign_gilt", "bunting", "lantern", "window_box",
                     "olive_tree", "weather_vane", "display_stand", "fountain_small",
                     "peacock"],
        "front": "front_grand", "achievements": "*",
        "streaks": {"login": (21, 30), "puzzle": (14, 19)},
        "mastery": "late",
        "shop_name": "The Gilded Ledger", "portrait": "avatars/a12", "license": True,
        # every species in the book, every trophy, a fortnight of calls
        "catch_book": {"species": "*", "released": 12, "trophies": "*"},
        "forecast_history": {"days": 14, "skill": 0.8},
        # Stage 5: a tycoon still has things to want. The whole wardrobe is
        # owned, but only three pieces are raised (one Gilded, two Fine), so
        # there are two dozen grades left to buy, most of them out of a 6,000
        # purse's reach; the Patrons' Wall stands at the well, with the clock
        # (9,000) and the statue (15,000) ahead and the title to defend; and
        # the rushes behind them take about 4,600, so a Ring cart is worth
        # well over a thousand.
        "grades": {"awning_gold": 2, "sign_gilt": 1, "fountain_small": 1},
        "patron": (3, 0), "tokens": 2, "rushes": [4310, 4643, 4890],
    },
}


# -- the catch book and the forecast history (followups) ---------------------------------------

async def add_catch_species(db: AsyncSession, world: World, player: Player, n: int) -> dict:
    """Add up to `n` species the player has not yet caught to the Docks book."""
    seen: set[str] = set()
    for fish in (await db.scalars(select(FishingCatch.fish).where(
            FishingCatch.player_id == player.id))).all():
        seen |= {f.get("species_id") for f in (fish or [])}
    rng = random.Random(f"grant-book:{player.merchant_name}:{len(seen)}")
    return await seed_catch_book(db, world, player, {"species": n, "released": 0, "trophies": 0},
                                 rng, exclude=seen) or {"species": 0}


async def seed_catch_book(db: AsyncSession, world: World, player: Player, spec: dict | None,
                          rng: random.Random, exclude: set[str] | frozenset = frozenset()
                          ) -> dict | None:
    """Fill the player's Docks book: `species` different fish (`"*"` = the whole
    case) over outings spread across the days so far, some of them let go, and
    `trophies` trophy-weight fish (`"*"` = every trophy). Existing catches are
    cleared by the caller. Rows only: no fish enter any pack."""
    if not spec:
        return None
    species = [sp for sp in fun_svc.SPECIES if sp["id"] not in exclude]
    rng.shuffle(species)
    want = len(species) if spec.get("species") == "*" else int(spec.get("species") or 0)
    species = species[:max(0, min(want, len(species)))]
    trophies = [n for _, n in fun_svc.TROPHIES]
    if spec.get("trophies") != "*":
        trophies = trophies[:int(spec.get("trophies") or 0)]
    to_release = int(spec.get("released") or 0)
    last = max(0, world.world_day - 1)
    rows: list[FishingCatch] = []
    for i, sp in enumerate(species):
        water = "deep" if sp["odds"]["deep"] > sp["odds"]["shallows"] else "shallows"
        lo, hi = sp["range"]
        trophy = trophies.pop(0) if trophies and i >= len(species) - 3 else None
        weight = rng.randint(lo // 10, hi // 10) * 10
        if trophy:
            weight = max(weight, hi)
        # Releases are spread over the outings (a catch can hold several fish of
        # the one species), so the preset's release count is true even when it
        # is larger than the number of species.
        left_after = len(species) - i
        let_go = min(to_release, -(-to_release // left_after)) if to_release > 0 else 0
        fish = [fun_svc.fish_row(sp, weight, trophy)]
        fish += [fun_svc.fish_row(sp, max(lo, weight - 10 * k)) for k in range(1, let_go)]
        for f in fish[:let_go]:
            f["released"] = True
        to_release -= let_go
        rows.append(FishingCatch(
            world_id=world.id, player_id=player.id, world_day=max(0, last - (i % max(1, last + 1))),
            fish_qty=len(fish), weight=weight, trophy=trophy, water=water, fish=fish,
            released_qty=let_go))
    for row in rows:
        db.add(row)
    await db.flush()
    return {"species": len(species), "released": sum(r.released_qty for r in rows),
            "trophies": [r.trophy for r in rows if r.trophy]}


async def seed_forecast_history(db: AsyncSession, world: World, player: Player,
                                spec: dict | None, rng: random.Random,
                                keep_streaks: bool = False) -> dict | None:
    """Give the player a record at Pip's Roost: calls on the last `days` closed
    days, right about `skill` of the time, a sound reason most of the time, and
    the call and right-call streaks that go with it. Days with no question get
    a made-up resolved one (quiet-day shape, real thresholds), so a young dev
    world still has a ledger. Only the log is written: no coppers or renown
    move (the preset sets those)."""
    if not spec:
        return None
    from types import SimpleNamespace

    from . import forecast as fc

    today = world.world_day
    days = [d for d in range(max(0, today - int(spec["days"])), today)]
    if not days:
        return {"calls": 0, "right": 0, "days": []}
    skill = float(spec.get("skill") or 0.5)
    goods = [g for g in T.GOODS.values() if g.unlock_week <= world.current_week and g.gatherable] \
        or list(T.GOODS.values())[:3]
    tpl = fc.BY_KEY["quiet_close"]
    made = right = 0
    streak = right_streak = best = best_right = 0
    for d in days:
        row = await db.scalar(select(Forecast).where(Forecast.world_id == world.id,
                                                     Forecast.world_day == d))
        if row is None:
            g = goods[d % len(goods)]
            base = max(6, g.anchor + rng.randint(-2, 2))
            series = [max(2, base + rng.randint(-2, 2)) for _ in range(5)] + [base]
            facts = SimpleNamespace(
                day=d, week=min(7, d // T.DAYS_PER_WEEK + 1), total_volume=20, smog=0,
                fish_stock=300, fish_cap=480, quota=None,
                goods={g.id: SimpleNamespace(id=g.id, close=base, volume=9, series=series,
                                             move=0.0)})
            built = fc.build_spec(facts, tpl, {"good": g.id}, random.Random(f"dev-hist:{d}"))
            actual = rng.choice([built["down_at"], base, built["up_at"], base + 1])
            opt = fc.option_for(actual, built["up_at"], built["down_at"])
            labels = {o["id"]: o["label"] for o in built["options"]}
            row = Forecast(
                world_id=world.id, world_day=d, template=built["template"], lo_id=built["lo_id"],
                good_id=g.id, state="resolved", spec=built,
                outcome={"option": opt, "label": labels[opt], "actual": actual, "base": base,
                         "explanation": f"{fc._actual_line(built, actual)} {built['explain'][opt]}"})
            db.add(row)
            await db.flush()
        out = row.outcome or {}
        if row.state != "resolved" or not out.get("option"):
            continue
        if await db.scalar(select(ForecastPick.id).where(
                ForecastPick.forecast_id == row.id, ForecastPick.player_id == player.id)):
            continue                      # already called: leave it be
        key = row.spec.get("key") or {}
        correct = rng.random() < skill
        wrong = [o for o in ("up", "same", "down") if o != out["option"]]
        pick = out["option"] if correct else rng.choice(wrong)
        sound = sorted((cid for cid, k in key.items() if k.get("supports") == pick),
                       key=lambda cid: (-key[cid].get("score", 0), cid))
        any_chip = sorted(key)
        chip = sound[0] if sound and rng.random() < 0.7 else rng.choice(any_chip)
        confidence = rng.choice([1, 2, 2, 3])
        made += 1
        streak += 1
        right_streak = right_streak + 1 if correct else 0
        best, best_right = max(best, streak), max(best_right, right_streak)
        score = fc.reason_score(row.spec, chip, pick)
        db.add(ForecastPick(
            world_id=world.id, forecast_id=row.id, player_id=player.id, world_day=d,
            pick=pick, confidence=confidence, reason=chip, because=None, revisions=0,
            correct=correct,
            reward={"coins": fc.COINS_RIGHT[confidence] if correct else 0,
                    "renown": fc.RENOWN_CALLED + (fc.RENOWN_RIGHT[confidence] if correct else 0),
                    "reason_score": score,
                    "reason_note": "sound" if score >= 80 else "partial" if score >= 40
                    else "tempting",
                    "because_score": None, "streak": streak, "right_streak": right_streak}))
        right += 1 if correct else 0
    for kind, count, top in (() if keep_streaks else
                             (("forecast", streak, best), ("fc_right", right_streak, best_right))):
        db.add(Streak(world_id=world.id, player_id=player.id, kind=kind, count=count,
                      best=top, last_day=days[-1]))
    await db.flush()
    return {"calls": made, "right": right, "days": days}


async def seed_rush_history(db: AsyncSession, world: World, player: Player,
                            takings: list[int]) -> list[int]:
    """Finished rushes on the days just gone that took `takings` (newest
    last), so the Ring, the Caravan and the chest size their stakes to a shop
    with a history (stats.avg_rush) and nobody mid-course is offered a
    tutored grand opening. Bookkeeping only: no coppers move and no sale is
    logged. Returns the takings actually written."""
    from datetime import datetime, timezone

    from ..models import RushSession

    written: list[int] = []
    for back, coins in enumerate(reversed([int(t) for t in takings if int(t) > 0]), start=1):
        day = world.world_day - back
        if day < 0:
            break
        db.add(RushSession(
            world_id=world.id, player_id=player.id, world_day=day, ordinal=1,
            status="finished", started_at=datetime.now(timezone.utc),
            finished_at=datetime.now(timezone.utc), duration_s=60,
            seed=f"history:{player.id}:{day}", perks={}, customers=[], results=[],
            stock_start={}, tag_log=[], context={"history": True}, idx=0, streak=0,
            best_streak=0, stars=1, revenue=coins, units=max(1, coins // 120), walked=0,
            tips=0, renown=0, reason="no_more"))
        written.append(coins)
    await db.flush()
    return list(reversed(written))


def presets_catalog() -> list[dict]:
    out = []
    for name, p in PRESETS.items():
        out.append({
            "name": name, "label": p["label"], "blurb": p["blurb"],
            "min_week": p["min_week"], "coins": p["coins"], "effort": p["effort"],
            "renown": p["renown"], "rank": renown_svc.rank_brief(p["renown"]),
            "works": len(p["works"]), "shelves": len(p["shelves"]),
            "cosmetics": (len(known_cosmetics()) if p["cosmetics"] == "*"
                          else len(p["cosmetics"])),
            "achievements": (len(known_achievements()) if p["achievements"] == "*"
                             else len(p["achievements"])),
            "shop_name": p["shop_name"], "portrait": p["portrait"],
        })
    return out


def _resolve(chain: dict, key: str) -> str | None:
    return chain.get(key) if key in ("raw", "processed", "finished") else key


def _mastery_profile(stage: str | None, week: int, rng: random.Random) -> dict[str, float]:
    """Percent mastery per learning objective for a stage of life. Always one
    honest wobble so the Study has something to practise."""
    if stage is None:
        return {}
    cfg = {"early": (min(week, 2), 0.6, 62, 12, 40, 92, (30, 40)),
           "mid": (week, 0.82, 70, 13, 42, 96, (26, 38)),
           "late": (week, 0.96, 86, 8, 58, 99, (44, 54))}[stage]
    max_week, coverage, mean, spread, lo, hi, wobble = cfg
    profile: dict[str, float] = {}
    for obj in LEARNING_OBJECTIVES.values():
        if obj.week > max_week:
            continue
        # The current week's objectives are mostly still ahead of the student.
        chance = coverage * (0.45 if obj.week == week and stage != "late" else 1.0)
        if rng.random() > chance:
            continue
        profile[obj.id] = max(lo + rng.uniform(0, 6), min(hi, rng.gauss(mean, spread)))
    if profile:
        profile[rng.choice(sorted(profile))] = rng.uniform(*wobble)
    return profile


async def apply_preset(db: AsyncSession, world: World, player: Player, name: str,
                       set_week: bool = True) -> dict:
    """Rewrite the acting player into a stage of life. Everything the player
    owned is replaced. With `set_week` (default) the world is moved forward to
    the preset's minimum week so its works and goods exist; it never moves
    the world backwards."""
    preset = PRESETS.get(name)
    if preset is None:
        raise GameError(f"unknown preset {name}; try one of {', '.join(PRESETS)}")
    week_before = world.current_week
    if set_week and world.current_week < preset["min_week"]:
        await set_week_to(db, world, preset["min_week"])

    from . import market as market_svc

    # -- clear the old life: stalls come home, shelves and works go ----------------
    open_orders = (
        await db.scalars(select(DbOrder).where(
            DbOrder.world_id == world.id, DbOrder.player_id == player.id,
            DbOrder.status == "open"))
    ).all()
    for order in open_orders:
        await market_svc.cancel_order(db, world, player, order.id)
    from ..models import GrandOrder, PatronEndowment, RingPrize, RushSession, ShopBell

    for model in (ShopListing, Facility, GuildLoan, PlayerCosmetic,
                  PlayerAchievement, MasteryEstimate, Streak,
                  # stage 5: plaques, the week's prize cart and grand order, and
                  # the rush history the stakes are sized from
                  PatronEndowment, RingPrize, GrandOrder, RushSession):
        await db.execute(delete(model).where(model.world_id == world.id,
                                             model.player_id == player.id))
    await db.execute(delete(ShopBell).where(ShopBell.player_id == player.id))
    await db.execute(delete(License).where(License.world_id == world.id,
                                           License.player_id == player.id))
    await db.execute(delete(DailyErrand).where(
        DailyErrand.world_id == world.id, DailyErrand.player_id == player.id,
        DailyErrand.world_day == world.world_day))
    await db.flush()

    chain = _chain(player.aptitude_good)
    rng = random.Random(f"preset:{name}:{player.merchant_name}")

    # -- purse and pack ----------------------------------------------------------------
    adjust_coins(player, int(preset["coins"]) - int(player.coins))
    player.effort = int(preset["effort"])
    target: dict[str, int] = {}
    for key, qty in preset["goods"].items():
        good = _resolve(chain, key)
        if _unlocked(world, good):
            target[good] = target.get(good, 0) + int(qty)
    invs = (
        await db.scalars(select(Inventory).where(
            Inventory.world_id == world.id, Inventory.player_id == player.id))
    ).all()
    for good in {i.good_id for i in invs} | set(target):
        inv = await get_inventory(db, world.id, player.id, good)
        delta = target.get(good, 0) - inv.qty
        if delta:
            await adjust_goods(db, world.id, player, good, delta)

    # -- a Crown licence for the tycoon (before the works that need it) -----------------
    licensed = []
    if preset["license"]:
        for good in T.GOODS.values():
            if good.license_required and _unlocked(world, good.id):
                db.add(License(world_id=world.id, good_id=good.id, player_id=player.id,
                               source="grant", price_paid=0))
                licensed.append(good.id)

    # -- works: tiers and crews -----------------------------------------------------------
    built = []
    for key, tier, workers in preset["works"]:
        kind = _facility_for(_resolve(chain, key))
        # One of each works: a chain can name the same one twice (a wood
        # merchant's finished good is tools); the first, grander entry wins.
        if not _facility_ok(world, kind) or any(b["kind"] == kind for b in built):
            continue
        fdef = T.FACILITIES[kind]
        if T.GOODS[fdef.output].license_required and fdef.output not in licensed:
            continue
        tier = max(1, min(int(tier), fdef.max_tier))
        scrubber = bool(fdef.smog_per_unit) and name == "tycoon"
        db.add(Facility(world_id=world.id, player_id=player.id, kind=kind, tier=tier,
                        workers=int(workers), scrubber=scrubber, active=True))
        built.append({"kind": kind, "tier": tier, "workers": int(workers)})

    # -- shelves: stock, a price tag, a sales history ---------------------------------------
    from . import stats as stats_svc

    prices = await stats_svc.price_table(db, world)
    stocked = []
    seen_goods: set[str] = set()
    for key, mult, qty, sold_total in preset["shelves"]:
        good = _resolve(chain, key)
        if not _unlocked(world, good) or good in seen_goods:
            continue
        seen_goods.add(good)
        price = max(1, round(prices.get(good, T.GOODS[good].anchor) * float(mult)))
        db.add(ShopListing(world_id=world.id, player_id=player.id, good_id=good,
                           price=price, qty=int(qty), sold_total=int(sold_total)))
        stocked.append({"good": good, "price": price, "qty": int(qty)})

    # -- dressing (the shop kit: real slot rules, a front tier), achievements, trophies -------
    from . import shopkit

    player.renown = int(preset["renown"])       # slots follow rank, so rank comes first
    cosmetics = known_cosmetics() if preset["cosmetics"] == "*" else preset["cosmetics"]
    wanted = cosmetics if preset["equipped"] == "*" else preset["equipped"]
    for cosmetic_id in cosmetics:
        if cosmetic_id not in shopkit.PIECES:   # an old boutique id with no kit piece
            db.add(PlayerCosmetic(world_id=world.id, player_id=player.id,
                                  cosmetic_id=cosmetic_id, equipped=False))
    await db.flush()
    dressed = await shopkit.outfit(
        db, world, player, own=[c for c in cosmetics if c in shopkit.PIECES],
        hang=list(wanted), front=preset.get("front"),
        grades=preset.get("grades"), spots=int(preset.get("spots") or 0))
    equipped = dressed["equipped"]
    # -- stage 5: plaques, a rush history and a bell token ---------------------------------
    from . import patron as patron_svc

    player.shop_name = preset["shop_name"]            # the brass is cast with the shop's name
    tiers, stone = preset.get("patron") or (0, 0)
    endowed = await patron_svc.seed_endow(db, world, player, tiers, stone) if tiers else 0
    rushes = await seed_rush_history(db, world, player, preset.get("rushes") or [])
    tokens = 0
    if preset.get("tokens"):
        from . import rush as rush_svc   # late: rush imports half the game

        tokens = (await rush_svc.grant_bell_token(
            db, world, player, "dev_preset", n=int(preset["tokens"])))["tokens"]
    achievements = (known_achievements() if preset["achievements"] == "*"
                    else preset["achievements"])
    earned_day = max(0, world.world_day - 1)
    for achievement_id in achievements:
        db.add(PlayerAchievement(world_id=world.id, player_id=player.id,
                                 achievement_id=achievement_id, world_day=earned_day))

    # -- streaks (already counted today, so /state will not pay the chest twice) ------------
    for kind, (count, best) in (preset["streaks"] or {}).items():
        db.add(Streak(world_id=world.id, player_id=player.id, kind=kind,
                      count=count, best=best, last_day=world.world_day))

    # -- the Docks' catch book and Pip's Roost history (followups) ---------------------------------
    await db.execute(delete(FishingCatch).where(FishingCatch.world_id == world.id,
                                                FishingCatch.player_id == player.id))
    await db.execute(delete(ForecastPick).where(ForecastPick.world_id == world.id,
                                                ForecastPick.player_id == player.id,
                                                ForecastPick.world_day < world.world_day))
    book = await seed_catch_book(db, world, player, preset.get("catch_book"), rng)
    history = await seed_forecast_history(db, world, player, preset.get("forecast_history"), rng)

    # -- what the Study remembers -----------------------------------------------------------------
    mastery = _mastery_profile(preset["mastery"], world.current_week, rng)
    for lo_id, pct in mastery.items():
        db.add(MasteryEstimate(world_id=world.id, player_id=player.id, lo_id=lo_id,
                               score=round(pct * 10), attempts=2 + rng.randrange(0, 5)))

    # -- identity and standing ------------------------------------------------------------------------
    player.renown = int(preset["renown"])
    player.shop_name = preset["shop_name"]
    if player.shop_name:
        # Two testers on the same preset should not share a sign.
        clash = (await db.scalars(select(Player.id).where(
            Player.world_id == world.id, Player.id != player.id,
            Player.shop_name == player.shop_name))).first()
        if clash is not None:
            player.shop_name = None
    player.portrait = preset["portrait"]
    if name == "fresh":
        player.crier_read_count = 0
        player.dawn_seen_day = -1
    player.bankrupt_resets = 0
    player.last_active_day = world.world_day
    await db.flush()
    await emit(db, world, "dev_preset", {"name": name}, actor=player.id)

    return {
        "preset": name, "label": preset["label"],
        "week": world.current_week, "week_changed": world.current_week != week_before,
        "coins": player.coins, "effort": player.effort,
        "renown": int(player.renown or 0),
        "rank": renown_svc.rank_view(player.renown or 0),
        "shop_name": profile_svc.shop_name_of(player),
        "portrait": profile_svc.portrait_of(player),
        "inventory": dict(sorted(target.items())),
        "facilities": built, "shop": stocked,
        "cosmetics": list(cosmetics), "equipped": list(equipped),
        "front": dressed["front"], "slots": dressed["slots"],
        "grades": dressed.get("grades") or {}, "patron_total": endowed,
        "rush_history": rushes, "bell_tokens": tokens,
        "achievements": list(achievements),
        "licenses": licensed,
        "streaks": {k: v[0] for k, v in (preset["streaks"] or {}).items()},
        "mastery_objectives": len(mastery),
        "catch_book": book, "forecast_history": history,
    }


# -- world controls -----------------------------------------------------------------

# The seeded class (scripts/seed_midcourse.py) leaves its roster in
# world.config so a dev close can let those classmates play the day first.
# Without it a closed day is a ghost town: no classmate bought from your stall,
# nobody ran a rush, and the dawn report has nothing true to say.
CLASS_KEY = "class_bots"
CLASS_PLAYED_KEY = "class_played"      # {"day": world_day, "rounds": sittings done}
_BOT_FIELDS = ("persona", "facility_plan", "has_license", "auction", "in_cartel",
               "defector", "engagement")


def class_roster_of(bots) -> list[dict]:
    """The storable form of a list of tests.bots.Bot."""
    return [{"player_id": str(b.player_id), **{f: getattr(b, f) for f in _BOT_FIELDS}}
            for b in bots]


def remember_class(world: World, bots, *, rounds_played: int | None = None) -> None:
    cfg = dict(world.config or {})
    cfg[CLASS_KEY] = class_roster_of(bots)
    if rounds_played is not None:
        cfg[CLASS_PLAYED_KEY] = {"day": world.world_day, "rounds": rounds_played}
    world.config = cfg


def _bots_module():
    """tests/bots.py when it is on the path (a dev checkout; it is not shipped
    in the production image, where the dev kit is off anyway)."""
    try:
        from tests import bots as bots_mod
        return bots_mod
    except Exception:
        return None


async def play_class(db: AsyncSession, world: World, *, actor: Player | None = None,
                     sittings: int | None = None) -> int:
    """Let the seeded classmates play (the rest of) today through the real
    service layer. The acting player is left alone: their day is theirs.
    Returns how many classmates took a turn (0 when the world has no seeded
    class or the bots are not importable)."""
    roster = (world.config or {}).get(CLASS_KEY)
    bots_mod = _bots_module()
    if not roster or bots_mod is None:
        return 0
    played = (world.config or {}).get(CLASS_PLAYED_KEY) or {}
    first = int(played.get("rounds", 0)) if played.get("day") == world.world_day else 0
    last = bots_mod.CLASS_ROUNDS if sittings is None else min(bots_mod.CLASS_ROUNDS, sittings)
    if first >= last:
        return 0
    seed = (world.config or {}).get("rng_seed", world.id)
    bots, everyone = [], []
    for i, row in enumerate(roster):
        try:
            pid = uuid.UUID(row["player_id"])
        except (KeyError, ValueError):
            continue
        bot = bots_mod.Bot(player_id=pid, shopkeeper=True,
                           rng=random.Random(f"class:{seed}:{i}:{world.world_day}:{first}"),
                           **{f: row.get(f) for f in _BOT_FIELDS if f in row})
        everyone.append(bot)
        if actor is not None and pid == actor.id:
            continue
        if await db.get(Player, pid) is None:
            continue
        bots.append(bot)
    await bots_mod.class_day(db, world, bots, world.world_day + 1, world.current_week,
                             sittings=sittings, first=first,
                             each=lambda bot: _class_call(db, world, bot))
    await db.flush()
    remember_class(world, everyone, rounds_played=last)
    turns = sum(len(bots[r::bots_mod.CLASS_ROUNDS]) for r in range(first, last))
    return turns


async def _class_call(db: AsyncSession, world: World, bot) -> None:
    """A classmate makes today's Call It forecast (most days), so the class
    split and the streak board are alive on a dev-driven world too."""
    from . import forecast as forecast_svc

    if bot.rng.random() > 0.8:
        return
    try:
        async with db.begin_nested():
            row = await forecast_svc.ensure_forecast(db, world)
            if row is None or row.state != "open":
                return
            player = await db.get(Player, bot.player_id)
            if player is None:
                return
            chips = sorted(row.spec["key"].items(),
                           key=lambda kv: (-kv[1]["score"], kv[0]))
            cid, key = chips[0] if bot.rng.random() < 0.7 else bot.rng.choice(chips)
            await forecast_svc.submit(db, world, player, key["supports"],
                                      bot.rng.choice([1, 2, 2, 3]), cid, None)
    except Exception:  # noqa: BLE001 - a classmate's call must never break a dev close
        return


async def close_days(db: AsyncSession, world: World, days: int, *,
                     actor: Player | None = None, play: bool = True) -> dict:
    """Run the real daily close `days` times in a row. With `play` (default)
    and a seeded class, the classmates finish each day before it closes and
    play the new day's morning afterwards, so the dawn report and the Market
    board are true of a town with people in it."""
    from .close import run_daily_close

    if not 1 <= days <= 30:
        raise GameError("close between 1 and 30 days at a time")
    reports = []
    for _ in range(days):
        turns = await play_class(db, world, actor=actor) if play else 0
        r = await run_daily_close(db, world)
        await db.flush()
        reports.append({"closed_day": r.get("world_day"),
                        "produced": r.get("produced", {}),
                        "retail_sold": r.get("retail_sold", 0),
                        "volume": r.get("volume", 0),
                        "moments": r.get("moments", 0),
                        "class_turns": turns})
    morning = await play_class(db, world, actor=actor, sittings=2) if play else 0
    if play and morning:
        # Half the class has been in; the other half at least unlocks the door,
        # so Shop Row is a street of open shops the moment the day starts.
        from .demo_seed import open_for_business

        await open_for_business(db, world, skip={actor.id} if actor else ())
    return {"closed": len(reports), "day": world.world_day,
            "week": world.current_week, "state": world.state, "reports": reports,
            "class_morning_turns": morning}


# Where the economy slice's market tick might live, most specific first. The
# old once-a-day NPC refresh is the fallback.
DEV_TICK_DAYS = 0.05
_TICK_CANDIDATES = (
    ("app.services.townsfolk", "tick"),
    ("app.services.townsfolk", "market_tick"),
    ("app.services.townsfolk", "pulse"),
    ("app.services.npc", "market_tick"),
    ("app.services.npc", "tick"),
    ("app.services.flow", "tick"),
    ("app.services.market", "pulse"),
)


def _find_tick():
    for module_name, attr in _TICK_CANDIDATES:
        try:
            module = importlib.import_module(module_name)
        except Exception:  # noqa: BLE001 - absent or mid-edit module: try the next
            continue
        fn = getattr(module, attr, None)
        if callable(fn):
            return fn, f"{module_name.rsplit('.', 1)[-1]}.{attr}"
    from .npc import refresh_npc_orders

    return refresh_npc_orders, "npc.refresh_npc_orders"


async def tick(db: AsyncSession, world: World) -> dict:
    """Advance the market one beat: the economy slice's tick if it exists,
    else the old NPC refresh. A forced tick ignores any client rate limit."""
    fn, source = _find_tick()
    kwargs = {}
    try:
        params = inspect.signature(fn).parameters
    except (TypeError, ValueError):
        params = {}
    for flag in ("force", "forced"):
        if flag in params:
            kwargs[flag] = True
    if "dt" in params:
        # real time would not have passed between two dev clicks: credit a
        # fixed slice of a world day so the town visibly moves
        kwargs["dt"] = DEV_TICK_DAYS
    result = fn(db, world, **kwargs)
    if inspect.isawaitable(result):
        result = await result
    await db.flush()
    summary = result if isinstance(result, (int, float, str, bool, dict, list)) \
        or result is None else str(result)
    return {"ticked": True, "via": source, "result": summary, "day": world.world_day}


async def set_week_to(db: AsyncSession, world: World, week: int) -> dict:
    """Jump the course week (unlocks goods, recipes, works). Scripted beats
    are keyed on world days, not weeks: use close to walk the calendar."""
    if not 1 <= week <= 7:
        raise GameError("weeks run from 1 to 7")
    before = world.current_week
    world.current_week = week
    if world.state in ("draft", "onboarding") and week > 1:
        world.state = "active"
    if week != before:
        await emit(db, world, "week_advanced", {"week": week, "from": before,
                                                "dev": True})
        # Goods the new week unlocks open with the town already in their
        # lanes (as worlds.advance_week does), not empty until the next pulse.
        if world.state in ("onboarding", "active", "tournament"):
            from .townsfolk import tick   # lazy: townsfolk -> market -> worlds

            await tick(db, world, 0.0, keep_clock=True)
    return {"week": world.current_week, "from": before, "state": world.state,
            "day": world.world_day}


SCENES = ("festival", "drought", "smog", "tournament", "finale", "clear")


async def scene(db: AsyncSession, world: World, variant: str) -> dict:
    """Put the world into a condition so the town repaints (world.variant) and
    the event card can be staged: festival, drought, smog, tournament, or
    clear to put everything back."""
    from . import interventions as int_svc

    if variant not in SCENES:
        raise GameError(f"unknown scene {variant}; try one of {', '.join(SCENES)}")
    unlocked = [g.id for g in T.GOODS.values() if g.unlock_week <= world.current_week]
    if variant == "festival":
        goods = [g for g in ("garments", "bread") if g in unlocked] or unlocked[:2]
        await int_svc.execute(db, world, "demand_shock",
                              {"goods": goods, "price_mult": 1.7, "qty_mult": 1.8,
                               "days": 3, "dev": True},
                              headline="The Lantern Festival begins!")
    elif variant == "drought":
        await int_svc.execute(db, world, "supply_shock",
                              {"good": "grain", "price_mult": 1.6, "qty_mult": 0.45,
                               "days": 5, "dev": True},
                              headline="Drought! The fields crack and the grain withers.")
    elif variant == "smog":
        world.smog = max(int(world.smog or 0), 260)
        db.add(CrierPost(world_id=world.id, world_day=world.world_day, kind="news",
                         title="Gray skies over the district",
                         body="The chimneys never stop. The famous Agora light is dimming."))
    elif variant == "tournament":
        world.state = "tournament"
        db.add(CrierPost(world_id=world.id, world_day=world.world_day, kind="event",
                         title="The Market Wars begin!",
                         body="Four days. Every system. House against house."))
    elif variant == "finale":
        # The last weeks of term in one tap: week five or later (the lighthouse
        # fund is open from week five), the town project announced and the
        # Market Wars begun, both through their own services so the Guild
        # Hall, the Crier and the dawn report have the real thing to show.
        if world.current_week < 5:
            await set_week_to(db, world, 5)
        from . import project as project_svc
        from . import tournament as tournament_svc

        await project_svc.announce(db, world)
        if world.state != "tournament":
            await tournament_svc.start(db, world)
    else:
        # clear: end the shocks, lift the smog, stand the tournament down.
        shocks = (
            await db.scalars(select(Intervention).where(
                Intervention.world_id == world.id,
                Intervention.kind.in_(("demand_shock", "supply_shock"))))
        ).all()
        try:
            from .npc import shift_schedule
        except Exception:  # noqa: BLE001
            shift_schedule = None
        for iv in shocks:
            params = dict(iv.params or {})
            days = int(params.get("days", 3) or 0)
            if not (iv.world_day <= world.world_day < iv.world_day + days):
                continue
            iv.params = {**params, "days": 0}   # reassigned: JSON change tracking
            goods = params.get("goods") or [params.get("good")]
            side = "buy" if iv.kind == "demand_shock" else "sell"
            if shift_schedule is not None:
                for good in [g for g in goods if g]:
                    await shift_schedule(db, world, good, side, price_mult=1.0,
                                         qty_mult=1.0, revert_after_days=None)
        world.smog = 0
        if world.state == "tournament":
            world.state = "active"
    await db.flush()
    await emit(db, world, "dev_scene", {"variant": variant})
    from . import dawn as dawn_svc

    active = await dawn_svc.conditions(db, world)
    return {"scene": variant, "variant": dawn_svc.variant_of(active),
            "conditions": active}
