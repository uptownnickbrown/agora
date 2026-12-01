"""The Shop Rush: a short, server-authoritative burst of customers.

Opening the shop deals a seeded queue of named townsfolk, each with a hidden
per-unit budget (services/rushfolk). The student sees one customer at a time
and answers with a tag-aware action; the server decides whether the sale
happens, settles it through the ledger and deals the next opening. The 60
second clock is theatre plus a server cap; budgets are revealed only when the
rush ends, as a demand curve, followed by ONE question built from the numbers
(services/rush_questions) that is recorded as mastery evidence.

Layout of the state kept on `RushSession`:
  customers  the dealt queue, hidden budgets included
  current    the opening on the counter: {i, tag, kind, offer, rival, mood, line}
  results    one row per customer met (bought | walked | bare)
"""
from __future__ import annotations

import math
import random
import uuid
from datetime import datetime, timezone

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from .. import template as T
from ..models import Player, RushSession, ShopListing, World
from . import renown as renown_svc
from . import rushfolk, shopkit
from . import rush_questions as rq
from .common import GameError, adjust_coins, emit
from .shops import going_map, ref_of

BASE_DURATION_S = 60
GRACE_S = 8
BASE_CUSTOMERS = 10
CUSTOMER_CAP = 18
RENOWN_PER_STAR = 3
RENOWN_COMPLETE = 2          # a rush with at least one sale
RENOWN_DAILY_CAP = 24
STEAL_BELOW = 0.75           # tag under this share of the budget: "that is a steal"
SESSION_CAP_PER_DAY = {"default": 1, "trader": 2}


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _aware(dt: datetime) -> datetime:
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def rush_limit(player: Player) -> int:
    rank = renown_svc.rank_of(int(player.renown or 0))
    if shopkit.rank_index(rank.id) >= shopkit.rank_index("trader"):
        return SESSION_CAP_PER_DAY["trader"]
    return SESSION_CAP_PER_DAY["default"]


def _seed_root(world: World) -> str:
    return str((world.config or {}).get("rng_seed", world.id))


# -- reads -------------------------------------------------------------------------------

async def _today(db: AsyncSession, world: World, player: Player) -> list[RushSession]:
    return list((await db.scalars(
        select(RushSession).where(
            RushSession.world_id == world.id, RushSession.player_id == player.id,
            RushSession.world_day == world.world_day)
        .order_by(RushSession.ordinal))).all())


async def listings_of(db: AsyncSession, world: World, player: Player) -> list[ShopListing]:
    return list((await db.scalars(
        select(ShopListing).where(ShopListing.world_id == world.id,
                                  ShopListing.player_id == player.id)
        .order_by(ShopListing.good_id))).all())


async def classmate_rivals(db: AsyncSession, world: World, player: Player,
                           good_ids: list[str] | None = None, limit: int = 3) -> dict[str, list[dict]]:
    """{good: [{name, portrait, price, player_id}]}: the cheapest classmate tags
    on shelves with stock. Never yourself, never NPCs or demo visitors."""
    from .profile import portrait_of, shop_name_of

    q = (select(ShopListing, Player).join(Player, Player.id == ShopListing.player_id)
         .where(ShopListing.world_id == world.id, ShopListing.qty > 0,
                Player.id != player.id, Player.is_npc.is_(False),
                Player.is_visitor.is_(False)))
    if good_ids is not None:
        q = q.where(ShopListing.good_id.in_(good_ids))
    out: dict[str, list[dict]] = {}
    for l, p in (await db.execute(q.order_by(ShopListing.price, Player.id))).all():
        rows = out.setdefault(l.good_id, [])
        if len(rows) < limit:
            rows.append({"name": shop_name_of(p), "portrait": portrait_of(p),
                         "price": l.price, "player_id": str(p.id)})
    return out


def _shelves(listings: list[ShopListing]) -> list[dict]:
    return [{"good_id": l.good_id, "price": l.price, "qty": l.qty}
            for l in listings if l.qty > 0]


def _elapsed(s: RushSession, now: datetime | None = None) -> float:
    return ((now or _now()) - _aware(s.started_at)).total_seconds()


def _expired(s: RushSession, now: datetime | None = None) -> bool:
    return _elapsed(s, now) > s.duration_s + GRACE_S


def _last_summary(s: RushSession) -> dict:
    return {"session_id": str(s.id), "revenue": s.revenue, "units": s.units,
            "stars": s.stars, "best_streak": s.best_streak, "renown": s.renown,
            "answered": s.answer_choice is not None}


async def status(db: AsyncSession, world: World, player: Player,
                 listings: list[ShopListing]) -> dict:
    """The `rush` block of GET /shop/front."""
    today = await _today(db, world, player)
    limit = rush_limit(player)
    open_s = next((s for s in today if s.status == "open"), None)
    finished = [s for s in today if s.status == "finished"]
    stocked = sum(l.qty for l in listings)
    reason = None
    if open_s is None and len(today) >= limit:
        reason = ("You have had your rush for today. Tomorrow brings fresh faces."
                  if limit == 1 else "You have had both rushes for today.")
    elif open_s is None and stocked <= 0:
        reason = "Your shelves are bare. Stock a good and set its tag, then open the shop."
    return {"available": reason is None, "reason": reason, "used_today": len(today),
            "limit": limit, "open_session_id": str(open_s.id) if open_s else None,
            "last": _last_summary(finished[-1]) if finished else None}


# -- dealing ---------------------------------------------------------------------------

def _deal(rng: random.Random, world_ctx: dict, stock: dict[str, int], perks: dict,
          rivals: dict[str, dict]) -> list[dict]:
    """The queue: typed, named, with a hidden budget each."""
    goods = sorted(g for g, q in stock.items() if q > 0)
    demand_w = {g: T.flow_spec(g).demand_q ** 0.6 for g in goods}
    total = min(CUSTOMER_CAP, BASE_CUSTOMERS + int(perks["walk_ins"]) + int(perks["flush"])
                + int(perks["regulars"]) + int(perks["caravan"]))
    caravans = int(perks["caravan"]) + (1 if rng.random() < 0.5 else 0)
    types: list[tuple[str, bool]] = ([("flush", False)] * int(perks["flush"])
                                     + [("caravan", False)] * caravans
                                     + [("regular", True)] * int(perks["regulars"]))
    types = types[:total]
    weights = rushfolk.TYPE_WEIGHTS
    while len(types) < total:
        types.append((rng.choices(list(weights), weights=list(weights.values()))[0], False))
    rng.shuffle(types)
    for k, (t, ret) in enumerate(types):          # ease in: the first customer is friendly
        if t in ("caravan", "shopper") and k == 0:
            j = next((m for m, (u, _) in enumerate(types) if u in ("regular", "flush")), None)
            if j is not None:
                types[0], types[j] = types[j], types[0]
            break
    used: set[str] = set()
    out: list[dict] = []
    for i, (typ, returning) in enumerate(types):
        if typ == "caravan":
            weights_g = [stock[g] for g in goods]
        else:
            weights_g = [demand_w[g] for g in goods]
        good = rng.choices(goods, weights=weights_g)[0]
        persona = rushfolk.pick_persona(rng, typ, good, used)
        used.add(persona.id)
        if len(used) >= len(rushfolk.personas_of(typ)):
            used.clear()
        qty = {"flush": 2, "caravan": rng.randint(3, 5)}.get(typ, 1)
        qty = max(1, min(qty, stock[good]))
        mood = rushfolk.mood_of(world_ctx["conditions"], good)
        ref = ref_of(world_ctx, good)
        budget = rushfolk.draw_budget(rng, ref, good, typ, mood, bonus=1.08 if returning else 1.0)
        lo, hi = rushfolk.LOWBALL[typ]
        s_lo, s_hi = rushfolk.STRETCH[typ]
        haggler = rng.random() < rushfolk.HAGGLE_P[typ] and persona.id not in rushfolk.NO_HAGGLE
        base_pat = {"regular": (9, 14), "thrifty": (12, 18), "flush": (8, 11),
                    "shopper": (10, 14), "caravan": (14, 20)}[typ]
        out.append({
            "i": i, "persona": persona.id, "name": persona.name, "portrait": persona.portrait,
            "type": typ, "returning": returning, "good_id": good, "qty": qty,
            "budget": budget, "haggle": haggler, "lowball": round(rng.uniform(lo, hi), 3),
            "stretch": round(rng.uniform(s_lo, s_hi), 3), "stick": round(rng.uniform(0.0, 0.06), 3),
            "patience_s": rng.randint(*base_pat) + int(perks["patience"]),
            "rival": rivals.get(good) if typ == "shopper" else None,
        })
    return out


# -- the opening: decided against the tag on the counter -------------------------------

def opening_for(c: dict, tag: int) -> dict:
    """{"kind", "offer", "rival", "mood"} for customer `c` meeting tag `tag`."""
    budget = int(c["budget"])
    cap = budget
    rival = c.get("rival")
    if c["type"] == "shopper" and rival:
        cap = min(budget, int(math.floor(rival["price"] * (1 + c["stick"]))))
    if tag <= cap:
        return {"kind": "buy", "offer": None, "rival": None,
                "mood": "steal" if tag <= STEAL_BELOW * cap else None}
    if c["type"] == "shopper" and rival:
        if rival["price"] < tag and rival["price"] <= budget:
            return {"kind": "rival", "offer": None,
                    "rival": {"name": rival["name"], "price": int(rival["price"])}, "mood": None}
        return {"kind": "walk", "offer": None, "rival": None, "mood": None}
    reach = rushfolk.HAGGLE_REACH[c["type"]]
    if c["haggle"] and tag <= budget * reach:
        offer = max(1, min(tag - 1, int(round(budget * c["lowball"]))))
        return {"kind": "offer", "offer": offer, "rival": None, "mood": None}
    return {"kind": "walk", "offer": None, "rival": None, "mood": None}


ACTIONS = {"buy": ["ring", "next"], "offer": ["take", "halfway", "firm", "next"],
           "rival": ["match", "halfway", "firm", "next"], "walk": ["next"]}


def _line(session: RushSession, c: dict, key: str, **fmt) -> str:
    return rushfolk.line_for(key, c["type"], c["persona"], f"{session.seed}:{c['i']}",
                             name=c["name"], good=rushfolk.good_word(c["good_id"]),
                             qty=c["qty"], **fmt)


def _make_current(session: RushSession, c: dict, tag: int) -> dict:
    op = opening_for(c, tag)
    kind = op["kind"]
    fmt = {"tag": tag, "offer": op["offer"] or "",
           "rival": (op["rival"] or {}).get("name", ""),
           "rival_price": (op["rival"] or {}).get("price", "")}
    key = {"buy": "open_steal" if op["mood"] == "steal" else "open_buy", "offer": "open_offer",
           "rival": "open_rival", "walk": "open_walk"}[kind]
    line = _line(session, c, key, **fmt)
    return {"i": c["i"], "tag": tag, **op, "line": line}


def _public(session: RushSession, c: dict, cur: dict) -> dict:
    opening = {"kind": cur["kind"], "line": cur["line"], "mood": cur.get("mood")}
    if cur["kind"] == "offer":
        opening["offer"] = cur["offer"]
        opening["halfway"] = int(math.ceil((cur["tag"] + cur["offer"]) / 2))
    if cur["kind"] == "rival":
        opening["rival"] = cur["rival"]
        opening["halfway"] = int(math.ceil((cur["tag"] + cur["rival"]["price"]) / 2))
    return {"i": c["i"], "name": c["name"], "portrait": c["portrait"], "type": c["type"],
            "type_label": rushfolk.TYPE_LABEL[c["type"]], "returning": c["returning"],
            "good_id": c["good_id"], "qty": c["qty"], "patience_s": c["patience_s"],
            "tag": cur["tag"], "opening": opening, "actions": ACTIONS[cur["kind"]]}


def _tag_of(listings: dict[str, ShopListing], good_id: str) -> int:
    return int(listings[good_id].price)


def _progress(session: RushSession, listings: list[ShopListing], now: datetime | None = None) -> dict:
    return {"streak": session.streak, "stars": session.stars, "revenue": session.revenue,
            "units": session.units, "walked": session.walked, "shelves": _shelves(listings),
            "time_left_s": max(0, int(math.ceil(session.duration_s - _elapsed(session, now)))),
            "remaining_s": round(max(0.0, session.duration_s - _elapsed(session, now)), 2)}


def _advance(session: RushSession, listings: dict[str, ShopListing], start: int) -> dict | None:
    """Move to the first customer from index `start` whose good is still on
    the shelf; customers whose good is gone are recorded as bare. Returns the
    new `current` or None when the queue is spent."""
    customers = session.customers
    results = list(session.results)
    j = start
    while j < len(customers):
        c = customers[j]
        l = listings.get(c["good_id"])
        if l is None or l.qty <= 0:
            results.append({"i": j, "good_id": c["good_id"], "qty": c["qty"], "outcome": "bare",
                            "paid": 0, "unit": 0, "action": None, "kind": None,
                            "tag": int(l.price) if l else 0, "rival": c.get("rival"),
                            "tip": 0})
            j += 1
            continue
        break
    session.results = results
    session.idx = j
    if j >= len(customers):
        session.current = None
        return None
    session.current = _make_current(session, customers[j], _tag_of(listings, customers[j]["good_id"]))
    return session.current


def _start_payload(session: RushSession, listings: list[ShopListing], resumed: bool) -> dict:
    cur = session.current
    customer = _public(session, session.customers[session.idx], cur) if cur else None
    return {"session_id": str(session.id), "resumed": resumed, "duration_s": session.duration_s,
            "customers_total": len(session.customers),
            "elapsed_s": max(0, int(_elapsed(session))), "perks": session.perks,
            **_progress(session, listings), "customer": customer}


# -- start -----------------------------------------------------------------------------

async def start(db: AsyncSession, world: World, player: Player) -> dict:
    now = _now()
    today = await _today(db, world, player)
    open_s = next((s for s in today if s.status == "open"), None)
    listings_list = await listings_of(db, world, player)
    if open_s is not None:
        if not _expired(open_s, now):
            return _start_payload(open_s, listings_list, True)
        # The old rush ran out its clock unattended: close it (so the reveal and
        # question are waiting) and hand that back. Starting a new one is a
        # second call, so a refusal there can never undo this close.
        reveal = await finish(db, world, player, open_s, "bell")
        return {"done": True, "reason": "bell", "session_id": str(open_s.id), "reveal": reveal}
    limit = rush_limit(player)
    if len(today) >= limit:
        raise GameError("You have had your rush for today. Tomorrow brings fresh faces."
                        if limit == 1 else "You have had both rushes for today.")
    stock = {l.good_id: l.qty for l in listings_list if l.qty > 0}
    if not stock:
        raise GameError("Your shelves are bare. Stock a good and set its tag, then open the shop.")
    dress = await shopkit.dressing(db, player)
    perks = dress["perks"]
    goings = await going_map(db, world)
    from .dawn import conditions

    ctx = {"going": goings, "conditions": await conditions(db, world)}
    near = await classmate_rivals(db, world, player, sorted(stock), limit=1)
    rivals: dict[str, dict] = {}
    for g in stock:
        going = ref_of(ctx, g)
        cm = (near.get(g) or [None])[0]
        if cm and cm["price"] < going:
            rivals[g] = {"name": cm["name"], "price": int(cm["price"])}
        else:
            rivals[g] = {"name": "the market stalls", "price": int(going)}
    ordinal = len(today) + 1
    seed = f"rush:{_seed_root(world)}:{player.id}:{world.world_day}:{ordinal}"
    rng = random.Random(seed)
    customers = _deal(rng, ctx, stock, perks, rivals)
    duration = BASE_DURATION_S + int(perks["duration"])
    session = RushSession(
        world_id=world.id, player_id=player.id, world_day=world.world_day, ordinal=ordinal,
        status="open", started_at=now, duration_s=duration, seed=seed, perks=perks,
        customers=customers, results=[], current=None, stock_start=dict(stock),
        tag_log=[{"i": -1, "good_id": l.good_id, "price": int(l.price)}
                 for l in listings_list if l.qty > 0],
        context={"going": {g: ref_of(ctx, g) for g in stock}, "rivals": rivals,
                 "conditions": [c["kind"] for c in ctx["conditions"]]},
        idx=0, streak=0, best_streak=0, stars=0, revenue=0, units=0, walked=0, tips=0,
        renown=0)
    db.add(session)
    await db.flush()
    by_good = {l.good_id: l for l in listings_list}
    _advance(session, by_good, 0)
    player.last_active_day = world.world_day
    await emit(db, world, "rush_started",
               {"session": str(session.id), "customers": len(customers),
                "duration_s": duration}, actor=player.id)
    if session.current is None:                      # nothing servable (cannot happen with stock)
        await finish(db, world, player, session, "no_more")
        raise GameError("Nobody came by this time. Try again with something on the shelves.")
    return _start_payload(session, listings_list, False)


async def get_session(db: AsyncSession, world: World, player: Player,
                      session_id: uuid.UUID | str, lock: bool = False) -> RushSession:
    try:
        sid = uuid.UUID(str(session_id))
    except ValueError:
        raise GameError("That rush could not be found.")
    q = select(RushSession).where(RushSession.id == sid, RushSession.world_id == world.id,
                                  RushSession.player_id == player.id)
    if lock:
        q = q.with_for_update()
    s = await db.scalar(q)
    if s is None:
        raise GameError("That rush could not be found.")
    return s


async def view(db: AsyncSession, world: World, player: Player,
               session_id: str) -> dict:
    """Pure read for resuming after a reload."""
    s = await get_session(db, world, player, session_id)
    if s.status == "finished":
        return {"done": True, "reason": s.reason, "reveal": public_reveal(s)}
    if _expired(s):
        return {"done": True, "reason": "bell", "reveal": None}
    return _start_payload(s, await listings_of(db, world, player), True)


# -- act -------------------------------------------------------------------------------

def _resolve(c: dict, cur: dict, action: str, perks: dict) -> dict:
    """What the action does to this customer: {sold, unit, mood}."""
    tag, kind = cur["tag"], cur["kind"]
    budget = int(c["budget"])
    stretch = c["stretch"] + perks["stretch_pct"] / 100.0
    rival = cur.get("rival")
    cap = budget
    if c["type"] == "shopper" and c.get("rival"):
        cap = min(budget, int(math.floor(c["rival"]["price"] * (1 + c["stick"]))))
    if action == "next":
        return {"sold": False, "unit": 0, "mood": "walk"}
    if kind == "buy":
        return {"sold": True, "unit": tag, "mood": "steal" if cur.get("mood") == "steal" else "happy"}
    if kind == "offer":
        offer = int(cur["offer"])
        if action == "take":
            return {"sold": True, "unit": offer, "mood": "grumble"}
        if action == "halfway":
            mid = int(math.ceil((tag + offer) / 2))
            return ({"sold": True, "unit": mid, "mood": "grumble"} if mid <= budget
                    else {"sold": False, "unit": 0, "mood": "walk"})
        return ({"sold": True, "unit": tag, "mood": "grumble"} if tag <= budget * (1 + stretch)
                else {"sold": False, "unit": 0, "mood": "walk"})
    if kind == "rival":
        r = int(rival["price"])
        if action == "match":
            return {"sold": True, "unit": r, "mood": "grumble"}
        if action == "halfway":
            mid = int(math.ceil((tag + r) / 2))
            return ({"sold": True, "unit": mid, "mood": "grumble"} if mid <= cap
                    else {"sold": False, "unit": 0, "mood": "walk"})
        return ({"sold": True, "unit": tag, "mood": "grumble"} if tag <= cap * (1 + stretch)
                else {"sold": False, "unit": 0, "mood": "walk"})
    return {"sold": False, "unit": 0, "mood": "walk"}


async def act(db: AsyncSession, world: World, player: Player, session_id: str, i: int,
              action: str, tag: dict | None = None) -> dict:
    s = await get_session(db, world, player, session_id, lock=True)
    if s.status != "open":
        raise GameError("This rush is already over.")
    now = _now()
    listing_rows = await listings_of(db, world, player)
    by_good = {l.good_id: l for l in listing_rows}
    if _expired(s, now):
        await finish(db, world, player, s, "bell")
        return {"result": None, **_progress(s, listing_rows, now), "customer": None,
                "done": True, "reason": "bell"}
    cur = s.current
    if cur is None or int(i) != int(cur["i"]) or int(i) != s.idx:
        raise GameError("That customer has already moved on.")
    c = s.customers[s.idx]
    if action not in ACTIONS[cur["kind"]]:
        raise GameError("That is not an option with this customer.")
    perks = s.perks
    out = _resolve(c, cur, action, perks)
    listing = by_good[c["good_id"]]
    qty = min(c["qty"], listing.qty) if out["sold"] else 0
    unit = int(out["unit"])
    coins = unit * qty
    tip = 0
    star = False
    if out["sold"] and qty > 0:
        if out["mood"] in ("happy", "steal") and perks["tip_pct"] > 0:
            tip = max(1, int(round(coins * perks["tip_pct"] / 100.0)))
        listing.qty -= qty
        listing.sold_total += qty
        adjust_coins(player, coins + tip)
        s.revenue += coins
        s.tips += tip
        s.units += qty
        s.streak += 1
        s.best_streak = max(s.best_streak, s.streak)
        start_at = int(perks["streak_start"])
        if s.streak >= start_at and (s.streak - start_at) % 2 == 0:
            s.stars += 1
            star = True
        await emit(db, world, "shop_sale",
                   {"good": c["good_id"], "qty": qty, "price": unit, "via": "rush", "tip": tip},
                   actor=player.id)
        line = _line(s, c, {"steal": "sold_steal", "happy": "sold_happy",
                            "grumble": "sold_grumble"}[out["mood"]],
                     paid=unit, tag=cur["tag"])
        outcome = "bought"
    else:
        out = {"sold": False, "unit": 0, "mood": "walk"}
        s.streak = 0
        s.walked += 1
        rv = cur.get("rival") or c.get("rival") or {}
        line = _line(s, c, "walked", rival=rv.get("name", "the market stalls"),
                     rival_price=rv.get("price", ""), tag=cur["tag"])
        outcome = "walked"
    s.results = list(s.results) + [{
        "i": c["i"], "good_id": c["good_id"], "qty": qty if outcome == "bought" else c["qty"],
        "outcome": outcome, "paid": coins, "unit": unit if outcome == "bought" else 0,
        "action": action, "kind": cur["kind"], "tag": cur["tag"],
        "rival": cur.get("rival"), "tip": tip}]
    # a new tag applies from the next customer on
    if tag:
        gid = str(tag.get("good_id") or "")
        price = tag.get("price")
        if gid not in by_good:
            raise GameError("You are not selling that.")
        if not isinstance(price, int) or isinstance(price, bool) or price <= 0 or price > 1_000_000:
            raise GameError("That tag is out of range.")
        if price != by_good[gid].price:
            by_good[gid].price = price
            s.tag_log = list(s.tag_log) + [{"i": c["i"], "good_id": gid, "price": price}]
    player.last_active_day = world.world_day
    nxt = _advance(s, by_good, s.idx + 1)
    done, reason = False, None
    if sum(l.qty for l in listing_rows) <= 0:
        done, reason = True, "sold_out"
    elif nxt is None:
        done, reason = True, "no_more"
    result = {"sold": outcome == "bought" and qty > 0, "qty": qty if outcome == "bought" else 0,
              "price": unit if outcome == "bought" else 0, "coins": coins, "mood": out["mood"],
              "line": line, "tip": tip, "star": star}
    body = {"result": result, **_progress(s, listing_rows, now),
            "customer": None if done else _public(s, s.customers[s.idx], s.current),
            "done": done, "reason": reason}
    if done:
        await finish(db, world, player, s, reason)
    return body


# -- finish and reveal -----------------------------------------------------------------

def _facts(session: RushSession, final_tags: dict[str, int], stock_end: dict[str, int],
           equipped: list[tuple]) -> dict:
    by_i = {c["i"]: c for c in session.customers}
    met = []
    for r in session.results:
        c = by_i[r["i"]]
        met.append({"i": c["i"], "name": c["name"], "type": c["type"], "good_id": c["good_id"],
                    "qty": c["qty"], "budget": c["budget"], "outcome": r["outcome"],
                    "paid": r["paid"], "action": r["action"], "kind": r["kind"],
                    "tag": r["tag"], "rival": r.get("rival")})
    tags: dict[str, list[int]] = {}
    for e in session.tag_log:
        tags.setdefault(e["good_id"], []).append(e["price"])
    for g, p in final_tags.items():
        if not tags.get(g) or tags[g][-1] != p:
            tags.setdefault(g, []).append(p)
    return {"customers": met, "stock_start": session.stock_start, "stock_end": stock_end,
            "tags": tags, "going": session.context.get("going", {}),
            "names": {g: T.GOODS[g].name for g in T.GOODS}, "perks": session.perks,
            "equipped": equipped}


def _curves(facts: dict, final_tags: dict[str, int]) -> dict:
    curves: dict = {}
    for good in sorted({c["good_id"] for c in facts["customers"]}):
        met = [c for c in facts["customers"] if c["good_id"] == good]
        stock = facts["stock_start"].get(good, 0)
        price, revenue = rq.sweet_spot(met, stock)
        budgets = sorted((c["budget"] for c in met), reverse=True)
        curves[good] = {"budgets": budgets, "your_tag": final_tags.get(good),
                        "sweet_spot": {"price": price, "revenue": revenue},
                        "your_revenue": sum(c["paid"] for c in met)}
    return curves


async def finish(db: AsyncSession, world: World, player: Player, s: RushSession,
                 reason: str) -> dict:
    """Close the session (once), settle renown and events, build the reveal."""
    if s.status == "finished":
        return public_reveal(s)
    listing_rows = await listings_of(db, world, player)
    final_tags = {l.good_id: int(l.price) for l in listing_rows if l.good_id in s.stock_start}
    stock_end = {l.good_id: int(l.qty) for l in listing_rows if l.good_id in s.stock_start}
    owned = await shopkit.owned_rows(db, player)
    equipped = [(shopkit.PIECES[p]["name"], shopkit.PIECES[p]["perk"]["kind"],
                 shopkit.PIECES[p]["perk"]["value"]) for p in shopkit.equipped_ids(owned)]
    # Customers not reached are not part of the story: they never came in.
    seen = {r["i"] for r in s.results}
    facts = _facts(s, final_tags, stock_end, equipped)
    # Renown: stars pay, bounded per day.
    prior = int(await db.scalar(
        select(func.coalesce(func.sum(RushSession.renown), 0)).where(
            RushSession.world_id == world.id, RushSession.player_id == player.id,
            RushSession.world_day == world.world_day, RushSession.id != s.id)) or 0)
    want = s.stars * RENOWN_PER_STAR + (RENOWN_COMPLETE if s.units > 0 else 0)
    gained = max(0, min(want, RENOWN_DAILY_CAP - prior))
    award = await renown_svc.award(db, world, player, gained, "rush")
    s.renown = gained
    s.status = "finished"
    s.finished_at = _now()
    s.reason = reason
    s.current = None
    walked_by_good: dict[str, int] = {}
    for r in s.results:
        if r["outcome"] == "walked":
            walked_by_good[r["good_id"]] = walked_by_good.get(r["good_id"], 0) + 1
    for good, n in sorted(walked_by_good.items()):
        await emit(db, world, "shop_walkout",
                   {"good": good, "qty": n, "price": final_tags.get(good, 0), "via": "rush"},
                   actor=player.id)
    prev = await db.scalar(
        select(RushSession).where(
            RushSession.world_id == world.id, RushSession.player_id == player.id,
            RushSession.id != s.id, RushSession.question.is_not(None))
        .order_by(RushSession.created_at.desc()).limit(1))
    avoid = (prev.question or {}).get("shape") if prev is not None else None
    question = None
    if len(seen) >= 4:
        question = rq.build_question(facts, s.seed, str(s.id)[:8], avoid=avoid)
    s.question = question
    by_i = {c["i"]: c for c in s.customers}
    s.reveal = {
        "session_id": str(s.id), "revenue": s.revenue, "units": s.units, "walked": s.walked,
        "stars": s.stars, "best_streak": s.best_streak, "tips": s.tips, "reason": reason,
        "renown": {"gained": gained, "total": award["renown"], "rank": award["rank"],
                   "rank_up": award["rank_up"]},
        "customers": [{"i": r["i"], "name": by_i[r["i"]]["name"],
                       "portrait": by_i[r["i"]]["portrait"], "type": by_i[r["i"]]["type"],
                       "good_id": r["good_id"], "qty": by_i[r["i"]]["qty"],
                       "budget": by_i[r["i"]]["budget"], "outcome": r["outcome"],
                       "paid": r["paid"]} for r in s.results],
        "curves": _curves(facts, final_tags),
    }
    await emit(db, world, "rush_finished",
               {"session": str(s.id), "revenue": s.revenue, "units": s.units, "stars": s.stars,
                "best_streak": s.best_streak, "tips": s.tips, "renown": gained,
                "reason": reason}, actor=player.id)
    player.last_active_day = world.world_day
    return public_reveal(s)


def public_question(s: RushSession) -> dict | None:
    q = s.question
    if not q:
        return None
    return {"id": q["id"], "lo_id": q["lo_id"], "shape": q["shape"], "prompt": q["prompt"],
            "choices": q["choices"], "context": q["context"]}


def public_reveal(s: RushSession) -> dict:
    out = dict(s.reveal or {})
    out["question"] = public_question(s)
    out["answered"] = (None if s.answer_choice is None else
                       {"choice": s.answer_choice, "correct": bool(s.answer_correct)})
    return out


async def finish_session(db: AsyncSession, world: World, player: Player,
                         session_id: str) -> dict:
    s = await get_session(db, world, player, session_id, lock=True)
    if s.status == "finished":
        return public_reveal(s)
    return await finish(db, world, player, s, "bell")


async def answer(db: AsyncSession, world: World, player: Player, session_id: str,
                 choice: int) -> dict:
    from ..pedagogy.evidence import record_evidence

    s = await get_session(db, world, player, session_id, lock=True)
    if s.status != "finished":
        raise GameError("Finish the rush first, then Pip has a question.")
    q = s.question
    if not q:
        raise GameError("There is no question for this rush.")
    if s.answer_choice is not None:
        raise GameError("You have already answered this one.")
    if not isinstance(choice, int) or isinstance(choice, bool) or not 0 <= choice < len(q["choices"]):
        raise GameError("Pick one of the choices.")
    correct = choice == q["answer"]
    s.answer_choice = choice
    s.answer_correct = correct
    mastery = await record_evidence(db, world, player, q["lo_id"], 100 if correct else 0,
                                    "shop_rush", q["id"])
    player.last_active_day = world.world_day
    return {"correct": correct, "correct_index": q["answer"], "explanation": q["explanation"],
            "lo_id": q["lo_id"], "mastery": mastery}
