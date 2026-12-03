"""Pushfix: "Push your luck" is a real gamble at Pip's tag, and Pip's tag stays
in reach of the Market.

1. At Pip's tag for the day (the tag most players use), over a seeded sample
   of customers dealt by the real rush code, with the tells as the player
   sees them: "a little more" lands most of the time and a miss pays the tag;
   a bold push lands about half the time with neither a deep nor a tight
   purse tell, most of the time on a deep one and rarely on a tight one; a
   refusal usually pays the tag, is sometimes knocked a little under it, and
   walks out only when a temper tell warned of it.
2. Pip's tag is worked out for a normally stocked shelf and held between what
   stalls sell at and 1.6 times that, and says so when the band set it; the
   crate ships at the same number.
"""
from __future__ import annotations

import collections
import math
import random
import uuid

import pytest

from app import template as T
from app.models import Player, RushSession, World
from app.services import rush as rush_svc
from app.services import rushfolk, shopkit
from app.services import shops as shops_svc
from tests.test_stage5 import _bare, _close, _day_one_done, _get, _pin, _post, _stock, _tokens

pytestmark = pytest.mark.anyio

GOODS = ("grain", "fish", "wool", "flour", "bread")
CUE_BUCKET = {cue: b for b, rows in rushfolk.PURSE_TELLS.items() for cue, _ in rows}
CUE_BUCKET.update({cue: b for (_t, b), rows in rushfolk.PURSE_TELLS_BY_TYPE.items()
                   for cue, _ in rows})


def _bucket(tells) -> str:
    return next((CUE_BUCKET.get(t["id"], "?") for t in tells if t.get("about") == "purse"),
                "none")


WARNINGS = {cue for cue, _ in rushfolk.TEMPER_TELLS[True]} | {"regular_wary"}


def _warned(tells) -> bool:
    """A temper tell that says "prickly", or a regular who remembers the last ask."""
    return any(t.get("id") in WARNINGS for t in tells)


async def _pips_tags(game) -> tuple[dict, dict, str]:
    """Pip's tag for each good for a brand-new merchant (the walk-in read),
    the retail context the rush deals from, and the world's seed root."""
    alice = game["students"][0]
    async with game["session_factory"]() as db:
        world = await db.get(World, uuid.UUID(game["world_id"]))
        me = await db.get(Player, uuid.UUID(alice["player_id"]))
        ctx = await shops_svc.retail_context(db, world)
        goods = [g for g in GOODS if g in ctx["going"]]
        tags = await shops_svc.day_tag(db, world, me, goods, ctx)
        root = rush_svc._seed_root(world)
    return tags, ctx, root


def _rivals(ctx, good) -> dict:
    stall = (ctx["going"].get(good) or {}).get("market_asks")
    return {good: {"name": "the Market", "price": int(stall)}} if stall else {}


def _crowd_tag(ctx, root, good, rec) -> int:
    """Pip's tag from the merchant's own crowd, as shops.day_tag builds it:
    three earlier rushes dealt by the rush code, the best steady tag for a
    normally stocked shelf, held in the Market band."""
    perks = dict(shopkit.PERK_ZERO)
    rushes = []
    for k in range(3):
        deal = rush_svc._deal(random.Random(f"crowd:{good}:{k}"), {**ctx, "secret": root},
                              {good: 12}, perks, _rivals(ctx, good))
        rushes.append({"stock": 12, "met": [{"budget": rush_svc._cap(c), "qty": int(c["qty"])}
                                            for c in deal]})
    met = [m for r in rushes for m in r["met"]]
    live = ctx["going"][good]
    asks, pays = live.get("market_asks"), live.get("market_pays")
    lo = max(int(pays or 0), int(asks or 0), 1)
    hi = max(lo, int(math.ceil((asks or live["going"]) * shops_svc.SUGGEST_BAND_TOP)))
    return max(lo, min(hi, shops_svc._best_for_crowd(met, rushes)))


def _sample(ctx, root, good, tag, seeds) -> list[dict]:
    """Every customer who can pay `tag`, with what each ask would have done."""
    perks = dict(shopkit.PERK_ZERO)
    rows = []
    for k in range(seeds):
        seed = f"pushfix:{root}:{good}:{tag}:{k}"
        s = RushSession(seed=seed, context={}, results=[], customers=[])
        deal = rush_svc._deal(random.Random(seed), {**ctx, "secret": root}, {good: 12},
                              perks, _rivals(ctx, good))
        for c in deal:
            cur = rush_svc._make_current(s, c, tag, 12)
            if cur["kind"] != "buy":
                continue
            p = cur["push"]
            nudge = rush_svc._resolve(c, cur, "push", perks, p["nudge"])
            bold = rush_svc._resolve(c, cur, "push", perks, p["bold"])
            rows.append({"bucket": _bucket(cur["tells"]), "warned": _warned(cur["tells"]),
                         "tag": tag, "nudge": nudge, "bold": bold})
    return rows


def _rates(rows) -> dict:
    n = len(rows)
    b = collections.Counter("knocked" if r["bold"].get("knocked") else r["bold"]["push"]
                            for r in rows)
    return {"n": n, "nudge": sum(r["nudge"]["push"] == "landed" for r in rows) / n,
            "landed": b["landed"] / n, "missed": b["missed"] / n, "knocked": b["knocked"] / n,
            "walked": b["walked"] / n}


async def test_push_outcomes_at_pips_tag_read_from_the_tells(game):
    tags, ctx, root = await _pips_tags(game)
    rows: list[dict] = []
    for good, rec in tags.items():
        # a brand-new merchant's tag (the walk-in read) and a merchant with a
        # crowd of their own: the two ways Pip's tag is built
        for tag in {int(rec["tag"]), _crowd_tag(ctx, root, good, rec)}:
            rows += _sample(ctx, root, good, tag, seeds=40)
    assert len(rows) > 1500
    for r in rows:
        tag = r["tag"]
        # a small ask: a miss pays the tag, never less, and never walks
        if r["nudge"]["push"] != "landed":
            assert r["nudge"]["sold"] and r["nudge"]["unit"] == tag, r
        # a bold one walks out only a customer whose temper warned of it...
        if r["bold"]["push"] == "walked":
            assert r["warned"], r
        # ...and a knock under the tag is small: what "a little more" would add
        if r["bold"].get("knocked"):
            assert tag * 0.85 <= r["bold"]["unit"] < tag, r
    everyone = _rates(rows)
    deep = _rates([r for r in rows if r["bucket"] == "deep"])
    tight = _rates([r for r in rows if r["bucket"] == "tight"])
    mid = _rates([r for r in rows if r["bucket"] not in ("deep", "tight")])
    assert min(deep["n"], tight["n"], mid["n"]) >= 200, (deep, tight, mid)
    assert 0.62 <= everyone["nudge"] <= 0.85, everyone
    assert 0.78 <= deep["landed"] <= 0.95, deep
    assert 0.06 <= tight["landed"] <= 0.25, tight
    assert 0.40 <= mid["landed"] <= 0.58, mid
    # a refused bold push usually pays the tag; a knock is the rarer outcome
    assert 0.05 <= mid["knocked"] <= 0.22, mid
    assert mid["missed"] > mid["knocked"] and mid["missed"] > mid["walked"], mid
    # the tells are worth reading: each step of purse pays off
    assert deep["landed"] > mid["landed"] > tight["landed"]
    # and the push is a choice: never the best on every customer, never the
    # worst on nearly every one (worst: less than both the tag and the nudge)
    def take(o):
        return o["unit"] if o["sold"] else 0
    best = sum(take(r["bold"]) > max(r["tag"], take(r["nudge"])) for r in rows) / len(rows)
    worst = sum(take(r["bold"]) < min(r["tag"], take(r["nudge"])) for r in rows) / len(rows)
    assert 0.35 <= best <= 0.75 and worst <= 0.35, (best, worst)


async def test_the_give_is_dealt_from_the_seed_and_never_leaves_the_server(game):
    alice = game["students"][0]
    await _stock(game, alice, good="bread", price=150, qty=12)
    s = await _post(game, alice, "shop/rush")
    sid = s["session_id"]
    async with game["session_factory"]() as db:
        row = await db.get(RushSession, uuid.UUID(sid))
        cur = dict(row.current)
        c = row.customers[row.idx]
        if cur["kind"] == "buy":
            # the same customer on the same session always has the same give
            again = rush_svc._make_current(row, c, cur["tag"], 12)
            assert again["give"] == cur["give"] == rush_svc._give(row, c)
    assert "give" not in s["customer"] and "give" not in s["customer"]["opening"]
    lo = min(v[0] for v in rushfolk.PUSH_GIVE.values())
    hi = max(v[1] for v in rushfolk.PUSH_GIVE.values())
    gives = [rushfolk.push_give(t, f"x:{k}") for t in (False, True) for k in range(200)]
    assert all(lo <= g <= hi for g in gives) and len(set(gives)) > 50
    assert rushfolk.push_give(True, "x:1") == rushfolk.push_give(True, "x:1")


# -- 2. Pip's tag stays in reach of the Market ---------------------------------------------

def test_a_thin_shelf_never_makes_the_third_keenest_purse_the_tag():
    # three rushes of three units each, a few fat purses and a steady crowd
    met = [{"budget": b, "qty": 1} for b in (500, 400, 300, 200, 200, 200, 200, 200, 200, 200)]
    rushes = [{"stock": 3, "met": met}] * 3
    # counted as a normally stocked shelf (eight units), not three
    assert shops_svc.usual_shelf(rushes) == shops_svc.NORMAL_SHELF == 8
    assert shops_svc._best_for_crowd(met, rushes) == 200
    # a merchant who usually puts out more is counted at their usual shelf
    assert shops_svc.usual_shelf([{"stock": 20, "met": met}] * 3) == 20
    assert shops_svc.tag_band(168, 150, 200) == (168, 269)
    assert shops_svc.tag_band(None, 40, 100) == (40, 160)


async def _crowd_day(game, alice):
    """A merchant with a crowd of their own for bread (five or more who
    wanted it on an earlier day), a few of them with very fat purses."""
    await _day_one_done(game, alice, qty=4)
    await _stock(game, alice, good="bread", price=40, qty=12)
    s = await _post(game, alice, "shop/rush")
    sid = s["session_id"]
    for i, b in enumerate((2000, 1800, 1600, 300, 280, 260, 240, 220)):
        cur = await _pin(game, sid, i, budget=b, good_id="bread", qty=1)
        r = await _post(game, alice, "shop/rush/act", {"session_id": sid, "i": i,
                                                       "action": "ring" if cur["kind"] == "buy"
                                                       else "next"})
        if r.get("done"):
            break
    await _post(game, alice, "shop/rush/finish", {"session_id": sid})
    await _close(game)


async def test_pips_tag_is_held_between_the_stalls_and_one_point_six_times_them(game):
    alice = game["students"][0]
    await _crowd_day(game, alice)
    async with game["session_factory"]() as db:
        async with db.begin():
            world = await db.get(World, uuid.UUID(game["world_id"]))
            me = await db.get(Player, uuid.UUID(alice["player_id"]))
            snap = (world.config or {})[shops_svc.DAY_OPEN_KEY]
            bread = snap["goods"]["bread"]
            here = (await shops_svc.day_tag(db, world, me, ["bread"]))["bread"]
            assert here["source"] == "your_crowd"
            ctx = await shops_svc.retail_context(db, world)
            for asks, pays in ((20, 15), (5000, 4000), (bread.get("asks") or 150,
                                                       bread.get("pays") or 140)):
                goods = {**snap["goods"], "bread": {**bread, "asks": asks, "pays": pays}}
                world.config = {**world.config, shops_svc.DAY_OPEN_KEY:
                                {"day": world.world_day, "goods": goods}}
                # recomputed on every read: nothing stale is kept for the day;
                # the band is the Market as the day opened, so a board that
                # moves today (any order, anyone's) does not move it
                for live in (None, {"market_asks": 3, "market_pays": 2}):
                    going = {**ctx["going"], "bread": {**ctx["going"]["bread"],
                                                       "market_asks": None, "market_pays": None,
                                                       **(live or {})}}
                    tag = (await shops_svc.day_tag(db, world, me, ["bread"],
                                                   {**ctx, "going": going}))["bread"]
                    top = int(math.ceil(asks * shops_svc.SUGGEST_BAND_TOP))
                    assert asks <= tag["tag"] <= top, (asks, tag)
                    assert tag["band"] == [asks, top]
                    if asks == 20:
                        assert tag["tag"] == top == 32
                        assert "1.6 times what stalls sold at this morning (20)" in tag["basis"]
                    if asks == 5000:
                        assert tag["tag"] == 5000
                        assert "never tags under what stalls sold at this morning (5000)" in tag["basis"]


async def test_the_crate_ships_at_pips_tag_inside_the_band(game, monkeypatch):
    alice = game["students"][0]
    await _day_one_done(game, alice, qty=4)
    monkeypatch.setattr(rush_svc, "rush_limit", lambda p: 0)
    await _bare(game, alice)
    await _tokens(game, alice, 2)
    crate = (await _get(game, alice, "shop/front"))["rush"]["consignment"]
    assert crate is not None
    async with game["session_factory"]() as db:
        world = await db.get(World, uuid.UUID(game["world_id"]))
        me = await db.get(Player, uuid.UUID(alice["player_id"]))
        rec = (await shops_svc.day_tag(db, world, me, [crate["good_id"]]))[crate["good_id"]]
    lo, hi = rec["band"]
    assert crate["tag"] == rec["tag"] and lo <= crate["tag"] <= hi
    assert crate["wholesale"] < crate["tag"]
    assert crate["good_id"] in T.GOODS
