"""The Shop Rush: a short, server-authoritative burst of customers.

Opening the shop deals a seeded queue of named townsfolk, each with a hidden
per-unit budget (services/rushfolk). The student sees one customer at a time
and answers with a tag-aware action; the server decides whether the sale
happens, settles it through the ledger and deals the next opening. The 60
second clock is theatre plus a server cap; budgets are revealed only when the
rush ends, as a demand curve, followed by ONE question built from the numbers
(services/rush_questions) that is recorded as mastery evidence.

Stage 4 makes every customer a decision. A customer who can pay the tag can
be rung up, PUSHED for a named higher price (it lands only inside the hidden
budget; a miss costs the streak, and a touchy customer walks) or offered TWO
FOR A LITTLE LESS. Each customer carries TELLS, small visible cues about the
purse and the temper, and the people treated fairly come back on later days
as REGULARS who remember. A merchant's first rush is a tutored GRAND OPENING
with a second rush free straight after; beyond the day's free rushes, extra
ones are rung with BELL TOKENS that the rest of the town hands out.

Nothing hidden reaches the client before the reveal: not a budget, not a
temper, and never whether a push would land. Push prices come from the tag
alone.

Layout of the state kept on `RushSession`:
  customers  the dealt queue, hidden budgets included
  current    the opening on the counter: {i, tag, kind, offer, rival, mood, line, ...}
  results    one row per customer met (bought | walked | bare)
  context    going prices, rivals, the Market's instant price, grand / token flags
"""
from __future__ import annotations

import contextvars
import hashlib
import math
import random
import uuid
from datetime import datetime, timezone

from sqlalchemy import func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from .. import template as T
from ..models import (
    DailyErrand,
    EconEvent,
    Player,
    RushSession,
    ShopBell,
    ShopListing,
    ShopRegular,
    Streak,
    World,
)
from . import renown as renown_svc
from . import rushfolk, shopkit
from . import rush_questions as rq
from .common import GameError, adjust_coins, emit
from .shops import collect_due, edge_pct, going_map, market_quotes, ref_of
from .worlds import seed_root

BASE_DURATION_S = 60
GRACE_S = 8
BASE_CUSTOMERS = 10
CUSTOMER_CAP = 24            # stage 5: eight new townsfolk, so 21 faces and five caravans
RENOWN_PER_STAR = 3
RENOWN_COMPLETE = 2          # a rush with at least one sale
RENOWN_DAILY_CAP = 24
STEAL_BELOW = 0.75           # tag under this share of the budget: "that is a steal"
STEAL_GUSH_P = 0.08          # chance a customer with no such room still says "that cheap?"
SESSION_CAP_PER_DAY = {"default": 1, "trader": 2}

# Bell tokens: each rings one rush beyond the day's free ones. A merchant can
# hold only a few and ring only a couple a day, so they are a treat the rest
# of the town feeds and never a faucet.
BELL_TOKEN_CAP = 3
BELL_TOKENS_PER_DAY = 2
BELL_KEYS_KEPT = 60
BELL_CHEST_DAYS = 3          # an opened chest's token waits this long at the shop door
BELL_STREAK_FIRST = 3        # login-streak milestones: day 3, then every 7th day
BELL_STREAK_EVERY = 7
GRAND_OPENING_RUSHES = 2     # the day of a merchant's first rush: one more, free
QUESTION_KEEP_DAYS = 2       # a deferred post-rush question waits this many days
# Stage 5. Every +5 seconds of clock perk also brings one closing-time
# customer, so the clock pieces bind (the rush used to end when the queue did).
CLOSING_EVERY_S = 5
# The grand opening does not run the clock while a coached customer waits:
# the held seconds are added back, up to these bounds (so a tab left open
# cannot keep a session alive for a day).
HOLD_MAX_S = 120             # for one coached customer
HOLD_TOTAL_S = 360
VOID = "void"                # RushSession.reason of a grand opening nobody was served in
# A token that will not fit on a full rope is not lost: it turns into this
# much effort, or renown when the merchant is already rested.
TOKEN_OVERFLOW = 5
# A bell token rung with bare shelves brings a consignment crate: a named
# supplier leaves a crate of a good the shop usually sells, at wholesale,
# settled from the till when that rush ends (what did not sell goes back).
CONSIGN_UNITS = (4, 12)              # by what the good costs: cheap goods come by the sack
CONSIGN_VALUE = 1200                 # coppers of goods a crate aims to hold, at wholesale
# Numbers round, directive 5: the crate is the safety net, never the better
# deal. The supplier's wholesale is the larger of a fifth under today's going
# price and CONSIGN_TAG_SHARE of the day's one tag, so a crate that sells out
# at the tag keeps at most a quarter of what it rings up, and the crate is smaller
# (4 to 12 units): measured in BALANCE.md, a crate rush now keeps clearly less
# than the merchant's own average rush.
CONSIGN_WHOLESALE = 0.80             # of today's going price
CONSIGN_TAG_SHARE = 0.75             # of the day's one tag


def crate_wholesale(going: int, tag: int, asks: int | None = None) -> int:
    """The supplier's price a unit (see CONSIGN_TAG_SHARE). Always under the tag.
    The tag's share never asks more than the stalls sell the good at (`asks`,
    when the Market names it): a day's tag built on a few fat purses must not
    make the supplier dearer than the Market, or a tag lowered mid-rush would
    sell each crate unit at a loss."""
    share = int(round(tag * CONSIGN_TAG_SHARE))
    if asks:
        share = min(share, int(asks))
    w = max(1, int(round(going * CONSIGN_WHOLESALE)), share)
    return max(1, min(w, int(tag) - 1)) if tag > 1 else 1
CONSIGN_LOOKBACK_DAYS = 14
CONSIGN_PACK_SHARE = 8               # no crate while the pack holds an eighth of one's worth
_CONVERTING: contextvars.ContextVar[bool] = contextvars.ContextVar("bell_converting",
                                                                    default=False)

# Regulars: who comes back, how often, and what being liked is worth.
REGULAR_RETURNS = 2          # from the book, per rush (the doormat adds one)
REGULAR_RETURN_P = {1: 0.55, 2: 0.75, 3: 0.90}
WARY_RETURN_P = 0.35
REGULAR_BONUS = 0.04         # purse bonus per point of standing
WARY_PURSE = 0.95
FOND_TIP_PCT = 5             # a fond regular (standing 2+) rounds the bill up
STANDING_MIN, STANDING_MAX = -2, 3


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _aware(dt: datetime) -> datetime:
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def rush_limit(player: Player) -> int:
    """Free rushes on an ordinary day."""
    rank = renown_svc.rank_of(int(player.renown or 0))
    if shopkit.rank_index(rank.id) >= shopkit.rank_index("trader"):
        return SESSION_CAP_PER_DAY["trader"]
    return SESSION_CAP_PER_DAY["default"]


def _seed_root(world: World) -> str:
    # The world's server-side secret (services/worlds.py), never a public id:
    # the queue and every hidden budget are dealt from it.
    return seed_root(world)


def session_seed(world: World, player: Player, ordinal: int) -> str:
    """The seed one rush is dealt from. A digest, not the raw string, because
    it is stored on the session row: the world's secret itself never is."""
    raw = f"rush:{_seed_root(world)}:{player.id}:{world.world_day}:{ordinal}"
    return "rush:" + hashlib.sha256(raw.encode("utf-8")).hexdigest()[:40]


# -- bell tokens -----------------------------------------------------------------------

async def _bell(db: AsyncSession, player: Player, *, lock: bool = False,
                create: bool = False) -> ShopBell | None:
    q = select(ShopBell).where(ShopBell.player_id == player.id)
    if lock:
        q = q.with_for_update()
    row = await db.scalar(q)
    if row is None and create:
        row = ShopBell(player_id=player.id, world_id=player.world_id, tokens=0, earned=0,
                       spent=0, keys=[])
        try:
            async with db.begin_nested():
                db.add(row)
                await db.flush()
        except IntegrityError:          # another request made the rope first
            row = await db.scalar(q)
    return row


def streak_milestone(count: int) -> int | None:
    """The latest login-streak milestone a streak of `count` days has passed:
    day 3, then every 7th day."""
    count = int(count or 0)
    if count >= BELL_STREAK_EVERY:
        return count - count % BELL_STREAK_EVERY
    return BELL_STREAK_FIRST if count >= BELL_STREAK_FIRST else None


async def _waiting(db: AsyncSession, world: World, player: Player,
                   row: ShopBell | None) -> list[tuple[str, str]]:
    """Tokens the town has earned this merchant that are not on the rope yet,
    as (key, reason): an errands chest opened in the last few days, and the
    latest login-streak milestone of a live streak. A pure read.

    The chest and the streak may also call `grant_bell_token` themselves, with
    these same keys (`chest:<day>`, `streak:<days>`); a key pays once whichever
    side gets there first, so the rush never depends on that wiring."""
    keys = set(row.keys or []) if row else set()
    out: list[tuple[str, str]] = []
    days = (await db.scalars(
        select(DailyErrand.world_day).where(
            DailyErrand.world_id == world.id, DailyErrand.player_id == player.id,
            DailyErrand.chest_claimed.is_(True),
            DailyErrand.world_day > world.world_day - BELL_CHEST_DAYS)
        .order_by(DailyErrand.world_day))).all()
    out += [(f"chest:{d}", "chest") for d in days if f"chest:{d}" not in keys]
    streak = (await db.execute(
        select(Streak.count, Streak.last_day).where(
            Streak.player_id == player.id, Streak.kind == "login"))).first()
    if streak and int(streak.last_day or 0) >= world.world_day - 1:
        mark = streak_milestone(streak.count)
        if mark and f"streak:{mark}" not in keys:
            out.append((f"streak:{mark}", "streak"))
    return out


async def bell_tokens(db: AsyncSession, player: Player, world: World | None = None) -> dict:
    """{"held", "cap", "per_day"}: a pure read of the merchant's bell rope.
    With `world`, `held` counts the tokens waiting at the shop door too (the
    next rush start puts them on the rope), and `waiting` names why."""
    row = await _bell(db, player)
    held = int(row.tokens) if row else 0
    out = {"held": held, "cap": BELL_TOKEN_CAP, "per_day": BELL_TOKENS_PER_DAY}
    if world is not None and not player.is_npc:
        waiting = await _waiting(db, world, player, row)
        fit = waiting[:max(0, BELL_TOKEN_CAP - held)]
        out["held"] = held + len(fit)
        out["waiting"] = [reason for _key, reason in fit]
    return out


async def collect_waiting(db: AsyncSession, world: World, player: Player) -> list[dict]:
    """Put the tokens waiting at the door on the rope. Call under the acting
    player's lock (the rush start does). Each is keyed, so nothing pays twice."""
    grants = []
    for key, reason in await _waiting(db, world, player, await _bell(db, player)):
        grants.append(await grant_bell_token(db, world, player, reason, key=key))
    return grants


async def grant_bell_token(db: AsyncSession, world: World, player: Player, reason: str,
                           key: str | None = None, n: int = 1) -> dict:
    """Hand a merchant `n` bell tokens (each rings one extra rush). THE entry
    point for the systems that feed the rush: the errands chest, a streak
    milestone, a rank-up, the dev kit.

    Call it inside the acting player's own locked request (or the close).
    `key` makes a grant idempotent: the same key never pays twice. Held
    tokens are capped at BELL_TOKEN_CAP, so the answer may be `granted: 0,
    capped: True`; the caller decides what to say about a full rope.
    Returns {"granted", "tokens", "cap", "capped", "reason"}."""
    n = max(0, min(int(n), BELL_TOKEN_CAP))
    if player.is_npc or n <= 0:
        return {"granted": 0, "tokens": 0, "cap": BELL_TOKEN_CAP, "capped": False,
                "reason": reason}
    row = await _bell(db, player, lock=True, create=True)
    keys = list(row.keys or [])
    if key is not None and key in keys:
        return {"granted": 0, "tokens": int(row.tokens), "cap": BELL_TOKEN_CAP,
                "capped": False, "reason": reason, "repeat": True}
    granted = max(0, min(n, BELL_TOKEN_CAP - int(row.tokens)))
    if key is not None:
        row.keys = (keys + [key])[-BELL_KEYS_KEPT:]
    if granted > 0:
        row.tokens = int(row.tokens) + granted
        row.earned = int(row.earned) + granted
        await emit(db, world, "bell_token",
                   {"reason": str(reason)[:24], "granted": granted, "tokens": int(row.tokens),
                    "key": key}, actor=player.id)
    out = {"granted": granted, "tokens": int(row.tokens), "cap": BELL_TOKEN_CAP,
           "capped": granted < n, "reason": reason}
    if granted < n:
        out["converted"] = await _convert_overflow(db, world, player, n - granted, reason, key)
    return out


async def _convert_overflow(db: AsyncSession, world: World, player: Player, tokens: int,
                            reason: str, key: str | None) -> dict:
    """A token earned with the rope full turns into effort (up to the effort
    cap) and, for what effort cannot hold, renown: never into nothing. Renown
    is skipped only when this grant is itself the result of a renown award
    made by an earlier conversion (so two milestones cannot feed each other)."""
    worth = TOKEN_OVERFLOW * max(1, int(tokens))
    cap = int(T.BALANCE["effort_cap"])
    effort = max(0, min(worth, cap - int(player.effort or 0)))
    if effort:
        player.effort = int(player.effort or 0) + effort
    renown = 0
    if worth - effort > 0 and not _CONVERTING.get():
        token = _CONVERTING.set(True)
        try:
            grant = await renown_svc.award(db, world, player, worth - effort, "bell_overflow",
                                           scores=False)
            renown = int(grant["amount"])
        finally:
            _CONVERTING.reset(token)
    kind = "effort" if effort and not renown else "renown" if renown and not effort else "both"
    bits = ([f"{effort} effort"] if effort else []) + ([f"{renown} renown"] if renown else [])
    line = ("Your rope is full, so the token became " + " and ".join(bits) + "."
            if bits else "Your rope is full.")
    await emit(db, world, "bell_token_converted",
               {"reason": str(reason)[:24], "tokens": int(tokens), "effort": effort,
                "renown": renown, "key": key}, actor=player.id)
    return {"kind": kind, "amount": effort or renown, "effort": effort, "renown": renown,
            "line": line}


# -- reads -------------------------------------------------------------------------------

async def _today(db: AsyncSession, world: World, player: Player) -> list[RushSession]:
    return list((await db.scalars(
        select(RushSession).where(
            RushSession.world_id == world.id, RushSession.player_id == player.id,
            RushSession.world_day == world.world_day)
        .order_by(RushSession.ordinal))).all())


async def _first_rush_day(db: AsyncSession, world: World, player: Player) -> int | None:
    """The day of the merchant's first rush that counted, or None when the
    next one is their grand opening. A grand opening nobody was served in is
    void and does not count. A shop that already has regulars in its book (a
    seeded mid-course life, the demo visitor) is not a new shop: it answers
    -1, "long ago", so nobody is offered a tutored opening in week four."""
    first = await db.scalar(
        select(func.min(RushSession.world_day)).where(
            RushSession.world_id == world.id, RushSession.player_id == player.id,
            or_(RushSession.reason.is_(None), RushSession.reason != VOID)))
    if first is None:
        known = await db.scalar(select(ShopRegular.id).where(
            ShopRegular.player_id == player.id).limit(1))
        if known is not None:
            return -1
        # a demo visitor dropped into a mid-course town keeps a shop with a
        # history: never "your grand opening" in week four (findings-shop #29)
        if player.is_visitor and int(world.current_week or 1) > 1:
            return -1
    return first


def _allowance(player: Player, today: list[RushSession], first_day: int | None,
               world_day: int, held: int) -> dict:
    """How many rushes are left today, free and by token."""
    base = rush_limit(player)
    grand = first_day is None                       # the next rush is the grand opening
    opening_day = grand or first_day == world_day
    free = max(base, GRAND_OPENING_RUSHES) if opening_day else base
    today = [s for s in today if s.reason != VOID]  # a void grand opening used nothing
    token_used = sum(1 for s in today if (s.context or {}).get("token"))
    free_left = max(0, free - (len(today) - token_used))
    can_token = held > 0 and token_used < BELL_TOKENS_PER_DAY
    return {"base": base, "free": free, "free_left": free_left, "grand": grand,
            "opening_day": opening_day, "token_used": token_used, "can_token": can_token,
            "held": held}


def _no_rush_reason(a: dict) -> str:
    if a["token_used"] >= BELL_TOKENS_PER_DAY:
        return ("You have had your rush for today and rung two bell tokens. "
                "The rope rests until tomorrow.")
    if a["free"] == 1:
        return ("You have had your rush for today. Tomorrow brings fresh faces, and a bell "
                "token from the errands chest rings an extra one.")
    return "You have had both rushes for today. A bell token rings an extra one."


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


def _shelves(listings: list[ShopListing], context: dict | None = None) -> list[dict]:
    """The shelves as the counter sees them, with the day's one tag
    recommendation (`suggest`, the same object as the shelf card: numbers
    round) and the Market's two numbers as the bell rang."""
    tags = (context or {}).get("tags") or {}
    live = (context or {}).get("live") or {}
    return [{"good_id": l.good_id, "price": l.price, "qty": l.qty,
             "suggest": tags.get(l.good_id),
             "market_pays": (live.get(l.good_id) or {}).get("market_pays"),
             "market_asks": (live.get(l.good_id) or {}).get("market_asks")}
            for l in listings if l.qty > 0]


def _held_s(s: RushSession, now: datetime) -> float:
    """Seconds the clock has stood still: every coached customer of a grand
    opening already answered, plus the one on the counter right now."""
    held = float((s.context or {}).get("held_s") or 0.0)
    cur = s.current if s.status == "open" else None
    if cur and cur.get("hold") and cur.get("shown_at"):
        held += max(0.0, min(HOLD_MAX_S, now.timestamp() - float(cur["shown_at"])))
    return min(HOLD_TOTAL_S, held)


# A request that waited on the server (a busy database, another world's close)
# never costs the player clock: the time it spent waiting before it was
# handled is given back to the rush as `paused_s` (numbers round; findings-
# server #1). Only waits longer than STALL_S count, up to STALL_TOTAL_S a rush.
STALL_S = 1.5
STALL_TOTAL_S = 30.0


def _elapsed(s: RushSession, now: datetime | None = None) -> float:
    now = now or _now()
    paused = float((s.context or {}).get("paused_s") or 0.0)
    return max(0.0, (now - _aware(s.started_at)).total_seconds() - _held_s(s, now) - paused)


def _credit_stall(s: RushSession, arrived: float | None, now: datetime) -> float:
    """Give the rush back the seconds this request waited before it was
    handled (see STALL_S). Returns the seconds given back."""
    if arrived is None:
        return 0.0
    waited = now.timestamp() - float(arrived)
    if waited <= STALL_S:
        return 0.0
    ctx = dict(s.context or {})
    before = float(ctx.get("paused_s") or 0.0)
    after = min(STALL_TOTAL_S, before + waited)
    if after > before:
        s.context = {**ctx, "paused_s": round(after, 2)}
    return after - before


def _expired(s: RushSession, now: datetime | None = None) -> bool:
    return _elapsed(s, now) > s.duration_s + GRACE_S


def _last_summary(s: RushSession) -> dict:
    reveal = s.reveal or {}
    crate = (s.context or {}).get("consign") or {}
    return {"session_id": str(s.id), "revenue": s.revenue, "units": s.units,
            # what the shop kept of it (a crate's supplier took the rest)
            "kept": int(s.revenue) - int(crate.get("paid") or 0),
            "stars": s.stars, "best_streak": s.best_streak, "renown": s.renown,
            "walked": s.walked, "tips": s.tips,
            "grand_opening": bool((s.context or {}).get("grand")),
            "void": s.reason == VOID,
            "edge_pct": (reveal.get("market") or {}).get("edge_pct"),
            # trust round: a rush with no question has nothing left to answer
            "has_question": bool(s.question),
            "answered": s.answer_choice is not None or not s.question}


# -- regulars: the book ------------------------------------------------------------------

async def _book(db: AsyncSession, player: Player) -> list[ShopRegular]:
    return list((await db.scalars(
        select(ShopRegular).where(ShopRegular.player_id == player.id)
        .order_by(ShopRegular.standing.desc(), ShopRegular.visits.desc(),
                  ShopRegular.persona_id))).all())


def _regular_brief(row: ShopRegular) -> dict:
    persona = T.FOLK.get(row.persona_id)
    return {"persona": row.persona_id, "name": persona.name if persona else row.persona_id,
            "portrait": persona.portrait if persona else None,
            "visits": int(row.visits), "units": int(row.units),
            "standing": rushfolk.standing_word(int(row.standing)),
            "last_day": int(row.last_day), "last_good": row.last_good,
            "note": rushfolk.MEMORY_NOTE.get(row.last_note or "", "")}


async def regulars_view(db: AsyncSession, player: Player, limit: int = 8) -> list[dict]:
    """The shop's regulars, fondest first: a pure read for the shop screen."""
    return [_regular_brief(r) for r in (await _book(db, player))[:limit]]


async def status(db: AsyncSession, world: World, player: Player,
                 listings: list[ShopListing]) -> dict:
    """The `rush` block of GET /shop/front. A pure read."""
    today = await _today(db, world, player)
    first_day = await _first_rush_day(db, world, player)
    rope = await bell_tokens(db, player, world)
    held = rope["held"]
    a = _allowance(player, today, first_day, world.world_day, held)
    open_s = next((s for s in today if s.status == "open"), None)
    finished = [s for s in today if s.status == "finished"]
    stocked = sum(l.qty for l in listings)
    reason = None
    needs_token = False
    consignment = None
    if open_s is None:
        if a["free_left"] <= 0 and not a["can_token"]:
            reason = _no_rush_reason(a)
        elif stocked <= 0:
            # Bare shelves: a supplier will leave a crate. It rides on a free
            # rush while one waits (trust round: a token is never spent while
            # a free rush is left), else on a bell token.
            if a["can_token"] or a["free_left"] > 0:
                consignment = await consignment_offer(db, world, player, listings)
            if consignment is not None:
                needs_token = a["free_left"] <= 0
            else:
                # No crate: nothing to offer, or the pack has goods of its own.
                reason = ("Your shelves are bare. Stock a good and set its tag, then open "
                          "the shop.")
        elif a["free_left"] <= 0:
            needs_token = True
    # Trust round: how many walk-ins a rush rung now would bring, against what
    # is on the shelves, so a bell is never rung on a nearly bare shop
    # without a word first (`short_stock`: under a third of one each).
    perks = (await shopkit.dressing(db, player))["perks"]
    crowd = min(CUSTOMER_CAP,
                BASE_CUSTOMERS + int(perks["walk_ins"]) + int(perks["flush"])
                + int(perks["regulars"]) + int(perks["caravan"])
                + int(perks.get("duration", 0)) // CLOSING_EVERY_S)
    # Trust round: a question put off with "Answer later" is never lost: the
    # oldest one still unanswered (from the last QUESTION_KEEP_DAYS days) is
    # what the till points at, whatever rush came after it.
    waiting = await db.scalar(
        select(RushSession).where(
            RushSession.world_id == world.id, RushSession.player_id == player.id,
            RushSession.status == "finished", RushSession.question.is_not(None),
            RushSession.answer_choice.is_(None),
            RushSession.world_day >= world.world_day - QUESTION_KEEP_DAYS)
        .order_by(RushSession.world_day, RushSession.ordinal).limit(1))
    question_waiting = ({"session_id": str(waiting.id), "day": int(waiting.world_day),
                         "prompt": (waiting.question or {}).get("prompt")}
                        if waiting is not None and (waiting.question or {}).get("prompt") else None)
    return {"available": reason is None, "reason": reason,
            "question_waiting": question_waiting,
            "stocked": int(stocked), "crowd_expected": int(crowd),
            "short_stock": bool(0 < stocked and stocked * 3 < crowd),
            "used_today": sum(1 for s in today if s.reason != VOID),
            "consignment": consignment,
            "limit": a["free"], "free_left": a["free_left"], "needs_token": needs_token,
            "tokens": {"held": held, "cap": BELL_TOKEN_CAP, "per_day": BELL_TOKENS_PER_DAY,
                       "used_today": a["token_used"], "can_use": a["can_token"],
                       "waiting": rope.get("waiting", [])},
            "grand_opening": a["grand"],
            "encore": bool(today and a["free_left"] > 0),
            "open_session_id": str(open_s.id) if open_s else None,
            "open_remaining_s": (round(max(0.0, open_s.duration_s - _elapsed(open_s)), 2)
                                 if open_s else None),
            "last": _last_summary(finished[-1]) if finished else None,
            "regulars": await regulars_view(db, player)}


# -- dealing ---------------------------------------------------------------------------

def _returnees(rng: random.Random, book: list[dict], perks: dict) -> list[dict]:
    """Which regulars from the book come by today."""
    known = [b for b in book if rushfolk.PERSONA_TYPE.get(b["persona"]) not in (None, "caravan")
             and not b.get("today")]
    warm = sorted((b for b in known if b["standing"] >= 1),
                  key=lambda b: (-b["standing"], -b["visits"], b["persona"]))
    slots = REGULAR_RETURNS + int(perks.get("regulars", 0))
    back: list[dict] = []
    for b in warm:
        if len(back) >= slots:
            break
        if rng.random() < REGULAR_RETURN_P[min(3, int(b["standing"]))]:
            back.append(b)
    wary = sorted((b for b in known if b["standing"] < 0), key=lambda b: b["persona"])
    if wary and rng.random() < WARY_RETURN_P:
        back.append(rng.choice(wary))
    return back


def _regular_purse(standing: int) -> float:
    """What being known does to a purse: the fond bring a little more, the
    soured a little less."""
    return 1.0 + REGULAR_BONUS * standing if standing > 0 else WARY_PURSE


def _deal(rng: random.Random, world_ctx: dict, stock: dict[str, int], perks: dict,
          rivals: dict[str, dict], book: list[dict] | None = None,
          grand: dict | None = None, exclude: set[str] | None = None) -> list[dict]:
    """The queue: typed, named, with a hidden budget each.

    `book` is the shop's regulars as [{persona, visits, standing, note,
    last_good, today}] (`today`: already came by today). Some of the warm ones
    return on top of the day's walk-ins, and anyone else in the book who
    happens to walk in is recognised too. A face appears once in a rush while
    there are faces left. `grand` ({"tags": {good: tag}}) marks a grand
    opening: no caravans, and the first three customers are friendly ones the
    tutorial can lean on."""
    goods = sorted(g for g, q in stock.items() if q > 0)
    demand_w = {g: T.flow_spec(g).demand_q ** 0.6 for g in goods}
    # Stage 5: every +5 seconds on the clock brings a closing-time customer,
    # dealt after everyone else (they come in as the bell is about to ring).
    closing = int(perks.get("duration", 0)) // CLOSING_EVERY_S
    total = min(CUSTOMER_CAP - min(closing, CUSTOMER_CAP // 4),
                BASE_CUSTOMERS + int(perks["walk_ins"]) + int(perks["flush"])
                + int(perks["regulars"]) + int(perks["caravan"]))
    caravans = int(perks["caravan"]) + (1 if rng.random() < 0.5 and not grand else 0)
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
    if grand and total >= 3:
        # The first three are friendly: a regular, a big spender, a regular.
        # They are MOVED to the front when they were dealt; otherwise an
        # ordinary walk-in gives up the place. A customer the kit paid for (the
        # cart's caravan, the lantern's big spender) is never written over.
        rest = list(types)
        for want in ("regular", "flush", "regular"):
            j = next((m for m, (u, ret) in enumerate(rest) if u == want and not ret), None)
            if j is None:
                j = next((m for m, (u, ret) in enumerate(rest)
                          if u in ("thrifty", "shopper", "regular") and not ret), None)
            if j is None:
                j = next((m for m, (u, _r) in enumerate(rest) if u != "caravan"), 0)
            rest.pop(j)
        types = [("regular", False), ("flush", False), ("regular", False)] + rest
    # `exclude`: faces who may not be seated in this rush (the supplier whose
    # crate is on the shelf does not buy back his own goods).
    exclude = set(exclude or ())
    back = [b for b in (_returnees(rng, book or [], perks) if book and not grand else [])
            if b["persona"] not in exclude]
    taken = {b["persona"] for b in back} | exclude
    known = {b["persona"]: b for b in (book or [])}
    seen_today = {b["persona"] for b in (book or []) if b.get("today")}
    used: set[str] = set()
    out: list[dict] = []
    # One face, one visit: when a kind of customer has run out of people, the
    # extra walk-in is someone of another kind instead of the same face again.
    room = {t: len(set(rushfolk.personas_of(t)) - taken) for t in rushfolk.TYPES}
    for k, (t, ret) in enumerate(types):
        if room[t] > 0:
            room[t] -= 1
            continue
        spare = [u for u in rushfolk.TYPE_WEIGHTS if room[u] > 0]
        if not spare:
            continue                          # more customers than townsfolk: repeats it is
        u = rng.choices(spare, weights=[rushfolk.TYPE_WEIGHTS[x] for x in spare])[0]
        types[k] = (u, ret and u == "regular")
        room[u] -= 1

    def pick(typ: str, good: str):
        pool = rushfolk.personas_of(typ)
        likes = [p for p in pool if p in rushfolk.RUSH_BUYERS.get(good, ())]
        # prefer someone who has not been in today; never the same face twice
        # in one rush unless the town has run out of faces
        for avoid in (used | taken | seen_today, used | taken):
            fresh = ([p for p in (likes or pool) if p not in avoid]
                     or [p for p in pool if p not in avoid])
            if fresh:
                return T.FOLK[rng.choice(fresh)]
        return T.FOLK[rng.choice([p for p in (likes or pool) if p not in exclude]
                                 or [p for p in pool if p not in exclude] or pool)]

    def customer(typ: str, returning: bool, persona_id: str | None = None,
                 want: str | None = None, bonus: float | None = None) -> dict:
        if typ == "caravan":
            weights_g = [stock[g] for g in goods]
        else:
            weights_g = [demand_w[g] for g in goods]
        good = want if want in goods else rng.choices(goods, weights=weights_g)[0]
        memory = None
        if persona_id is None:
            persona = pick(typ, good)
            used.add(persona.id)
            b = known.get(persona.id)
            if (b and not b.get("today") and int(b["standing"]) != 0 and typ != "caravan"
                    and not grand):
                # Someone the shop knows, walking in by chance: they remember too.
                memory = b
                returning = True
                bonus = _regular_purse(int(b["standing"]))
        else:
            persona = T.FOLK[persona_id]
        qty = {"flush": 2, "caravan": rng.randint(3, 5)}.get(typ, 1)
        qty = max(1, min(qty, stock[good]))
        mood = rushfolk.mood_of(world_ctx["conditions"], good)
        ref = ref_of(world_ctx, good)
        if bonus is None:
            bonus = 1.08 if returning else 1.0
        # A named face keeps one purse character per good from day to day
        # (dealt from the world's secret; absent in the pure-function sims).
        secret = world_ctx.get("secret")
        character = (rushfolk.purse_character(secret, persona.id, good, typ)
                     if secret and typ != "caravan" else None)
        budget = rushfolk.draw_budget(rng, ref, good, typ, mood, bonus=bonus,
                                      character=character)
        lo, hi = rushfolk.LOWBALL[typ]
        s_lo, s_hi = rushfolk.STRETCH[typ]
        haggler = rng.random() < rushfolk.HAGGLE_P[typ] and persona.id not in rushfolk.NO_HAGGLE
        base_pat = {"regular": (9, 14), "thrifty": (12, 18), "flush": (8, 11),
                    "shopper": (10, 14), "caravan": (14, 20)}[typ]
        c = {
            "i": len(out), "persona": persona.id, "name": persona.name,
            "portrait": persona.portrait,
            "type": typ, "returning": returning, "good_id": good, "qty": qty,
            "budget": budget, "haggle": haggler, "lowball": round(rng.uniform(lo, hi), 3),
            "stretch": round(rng.uniform(s_lo, s_hi), 3), "stick": round(rng.uniform(0.0, 0.06), 3),
            "patience_s": rng.randint(*base_pat) + int(perks["patience"]),
            "rival": rivals.get(good) if typ == "shopper" else None,
        }
        # Stage 4: how they take a push, what a second unit is worth to them,
        # and whether "two for a little less" is worth offering.
        s2_lo, s2_hi = rushfolk.SECOND_UNIT[typ]
        c["touchy"] = rng.random() < rushfolk.TOUCHY_P[typ]
        c["second"] = round(rng.uniform(s2_lo, s2_hi), 3)
        c["upsell"] = qty == 1 and rng.random() < rushfolk.UPSELL_P[typ]
        c["regular"] = None
        if memory is not None:
            c["touchy"] = int(memory["standing"]) < 0
            c["regular"] = {"visits": int(memory["visits"]), "standing": int(memory["standing"]),
                            "note": memory.get("note")}
        return c

    for typ, returning in types:
        out.append(customer(typ, returning))
    if grand:
        for k, script in enumerate(("ring", "push", "upsell")[:len(out)]):
            c = out[k]
            ref = ref_of(world_ctx, c["good_id"])
            tag = int((grand.get("tags") or {}).get(c["good_id"]) or ref)
            # Friendly means "can pay a sensible tag with room to spare", never
            # "will pay anything": a silly tag still sends them away.
            fair_top = int(math.ceil(ref * rushfolk.RETAIL_PREMIUM * 1.15))
            lift = (1.10, 1.45, 1.22)[k]
            c["budget"] = max(int(c["budget"]), int(math.ceil(min(tag, fair_top) * lift)))
            c["touchy"] = False
            c["haggle"] = True
            c["plain"] = True                 # their tells are honest
            c["script"] = script
            if script == "upsell":
                c["upsell"] = c["qty"] == 1
                c["second"] = 0.98
    for b in back:
        if len(out) >= CUSTOMER_CAP:
            break
        typ = rushfolk.PERSONA_TYPE[b["persona"]]
        standing = int(b["standing"])
        c = customer(typ, True, persona_id=b["persona"], want=b.get("last_good"),
                     bonus=_regular_purse(standing))
        c["touchy"] = standing < 0
        c["regular"] = {"visits": int(b["visits"]), "standing": standing,
                        "note": b.get("note")}
        out.insert(rng.randint(1, len(out)), c)
    # A dressed shop can draw more walk-ins than the counter can serve in a
    # minute (the kit's perks add up to 25; the queue seats CUSTOMER_CAP). The
    # ones who cannot be seated are not lost: each comes in on the arm of
    # somebody who is, and that customer buys for two.
    # The closing-time customers: ordinary walk-ins, seated last.
    weights_c = rushfolk.TYPE_WEIGHTS
    for _ in range(closing):
        if len(out) >= CUSTOMER_CAP:
            break
        spare = [u for u in weights_c if set(rushfolk.personas_of(u)) - used - taken] \
            or list(weights_c)
        typ = rng.choices(spare, weights=[weights_c[x] for x in spare])[0]
        c = customer(typ, False)
        c["closing"] = True
        out.append(c)
    wanted = (BASE_CUSTOMERS + int(perks["walk_ins"]) + int(perks["flush"])
              + int(perks["regulars"]) + int(perks["caravan"]) + closing)
    overflow = max(0, wanted - CUSTOMER_CAP)
    if overflow and not grand:
        singles = [k for k, c in enumerate(out)
                   if c["type"] != "caravan" and int(c["qty"]) == 1
                   and stock.get(c["good_id"], 0) >= 2]
        rng.shuffle(singles)
        for k in singles[:overflow]:
            out[k]["qty"] = 2
            out[k]["upsell"] = False      # they already want two
            out[k]["friend"] = True
    for i, c in enumerate(out):
        c["i"] = i
    return out


# -- the opening: decided against the tag on the counter -------------------------------

def _cap(c: dict) -> int:
    """The most this customer will pay HERE: the purse, or for someone who
    shops around, what the cheaper shop asks plus a little loyalty."""
    budget = int(c["budget"])
    rival = c.get("rival")
    if c["type"] == "shopper" and rival:
        return min(budget, int(math.floor(rival["price"] * (1 + c["stick"]))))
    return budget


def _cap_at(c: dict, tag: int) -> int:
    """The most this customer will pay here WITH THIS TAG SHOWING. The same as
    `_cap` for everyone but the exact-change folk (Little Pim was sent with
    exactly the price on the tag): for them a tag the purse covers is the
    whole purse. So a push on them never lands, and the reveal card says the
    same thing the counter did."""
    cap = _cap(c)
    if c.get("persona") in rushfolk.EXACT_CHANGE and int(tag) <= cap:
        return int(tag)
    return cap


def opening_for(c: dict, tag: int) -> dict:
    """{"kind", "offer", "rival", "mood"} for customer `c` meeting tag `tag`."""
    budget = int(c["budget"])
    cap = _cap(c)
    rival = c.get("rival")
    if tag <= cap:
        return {"kind": "buy", "offer": None, "rival": None,
                "mood": "steal" if tag <= STEAL_BELOW * _cap_at(c, tag) else None}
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


ACTIONS = {"buy": ["ring", "push", "next"], "offer": ["take", "halfway", "firm", "next"],
           "rival": ["match", "halfway", "firm", "next"], "walk": ["next"]}


def _actions(cur: dict) -> list[str]:
    acts = list(ACTIONS[cur["kind"]])
    if cur["kind"] == "buy" and cur.get("upsell"):
        acts.insert(2, "upsell")
    if cur["kind"] == "walk" and cur.get("lower") and not cur.get("relowered"):
        acts.append("lower")             # a too-dear tag can be rescued, once
    return acts


def _line(session: RushSession, c: dict, key: str, **fmt) -> str:
    return rushfolk.line_for(key, c["type"], c["persona"], f"{session.seed}:{c['i']}",
                             name=c["name"], good=rushfolk.good_word(c["good_id"]),
                             qty=c["qty"], **fmt)


def _tells(session: RushSession, c: dict, op: dict, tag: int) -> list[dict]:
    """The visible cues for this opening. Coarse and noisy on purpose; the
    numbers behind them stay on the server."""
    seed = f"{session.seed}:{c['i']}"
    honest = bool(c.get("plain"))
    out: list[dict] = []
    reg = c.get("regular")
    if reg:
        word = rushfolk.standing_word(int(reg["standing"]))
        note = rushfolk.MEMORY_NOTE.get(reg.get("note") or "", "")
        out.append({"id": f"regular_{word}", "about": "memory",
                    "text": (f"Visit {int(reg['visits']) + 1}. Last time: {note}" if note
                             else f"Visit {int(reg['visits']) + 1}.")})
    kind = op["kind"]
    if kind == "buy":
        out.append(rushfolk.purse_tell(c["type"], c["persona"],
                                       rushfolk.room_bucket(tag, _cap(c)), seed, honest))
        temper = rushfolk.temper_tell(c["type"], bool(c.get("touchy")), seed, honest)
        if temper:
            out.append(temper)
    elif kind in ("offer", "rival"):
        cap = _cap(c) if kind == "rival" else int(c["budget"])
        low = int(op["offer"]) if kind == "offer" else int(op["rival"]["price"])
        if tag <= cap * (1 + c["stretch"]):
            bucket = "firm"
        elif int(math.ceil((tag + low) / 2)) <= cap:
            bucket = "middle"
        else:
            bucket = "floor"
        out.append(rushfolk.haggle_tell(c["type"], bucket, seed, honest))
    return out


def _coach(session: RushSession, c: dict, op: dict, tag: int) -> str | None:
    """Pip's line for this customer, on a grand opening only."""
    if not (session.context or {}).get("grand"):
        return None
    kind = op["kind"]
    script = c.get("script")
    if script:
        if kind != "buy":
            return rushfolk.COACH["steep"]
        if script == "upsell" and not c.get("upsell"):
            return rushfolk.COACH["buy"]
        return rushfolk.COACH[script]
    seen = {r.get("kind") for r in (session.results or [])}
    if kind in ("offer", "rival", "walk") and kind not in seen:
        if kind == "offer":
            # read the tell on the card, never a rule of thumb it contradicts
            # (findings-shop #3: "halfway" lost a customer with arms folded)
            shown = {t.get("id") for t in (session.current or {}).get("tells") or []}
            if c.get("_tells_now"):
                shown = set(c["_tells_now"])
            floor = {cue for cue, _ in rushfolk.HAGGLE_TELLS["floor"]}
            firm = {cue for cue, _ in rushfolk.HAGGLE_TELLS["firm"]}
            if shown & floor:
                return rushfolk.COACH["offer_floor"]
            if shown & firm:
                return rushfolk.COACH["offer_firm"]
        return rushfolk.COACH[kind]
    return None


def _shown_mood(session: RushSession, c: dict, op: dict) -> str | None:
    """The mood the customer lets show. "That cheap?" is a tell like the
    others: some bargain-finders keep a straight face and some gushers say it
    at any price, so the line hints at room and never promises a push lands.
    The tutored grand opening ("plain" customers) shows the true mood."""
    mood = op.get("mood")
    if op["kind"] != "buy" or c.get("plain"):
        return mood
    rng = random.Random(f"{session.seed}:{c['i']}:mood")
    u = rng.random()
    if mood == "steal":
        return mood if u <= rushfolk.READ_P[c["type"]] else None
    return "steal" if u < STEAL_GUSH_P else mood


CALLBACK_BUCKETS = (("close", 0.90), ("middle", 0.75), ("far", 0.0))
# Where the suggested price sits for each read: about a third of the way up
# its bucket, so a callback on an honest read lands about two times in three.
CALLBACK_SUGGEST = {"close": 0.92, "middle": 0.78, "far": 0.55}
CALLBACK_TELLS = {
    "close": ("They linger at the door with the purse still out. A small cut may do it.",
              "good"),
    "middle": ("They count their coins twice and frown. It would take a real cut.", "even"),
    "far": ("They are already halfway down the street. Only a deep cut might turn them.",
            "long"),
}


def _callback_floor(session: RushSession, good_id: str) -> int:
    """Under this a callback is not offered: what the Market pays a seller
    right now (live, kept on the session at the bell), else the going price."""
    ctx = session.context or {}
    live = ((ctx.get("live") or {}).get(good_id) or {}).get("market_pays")
    if live:
        return int(live)
    return int((ctx.get("going") or {}).get(good_id) or 0)


def _lower_to(session: RushSession, c: dict, tag: int) -> dict | None:
    """The callback for a too-dear tag (trust round, directive 3): a GAMBLE.
    The customer takes the price only if it is within their own limit, and a
    refusal loses them. The suggestion is a read, not their limit: a tell
    (noisy like every tell, honest on the coached grand opening) hints at how
    far off they are, and the suggestion sits inside that read, so about one
    callback in three is refused. No callback for someone who could not pay
    even what the Market pays (that sale belongs at the Market)."""
    floor = max(1, _callback_floor(session, c["good_id"]))
    cap = _cap(c)
    tag = int(tag)
    if cap < floor or tag - 1 < floor:
        return None
    room = cap / max(1, tag)
    bucket = next(b for b, at in CALLBACK_BUCKETS if room >= at)
    rng = random.Random(f"{session.seed}:{c['i']}:callback")
    shown = bucket
    if not c.get("plain") and rng.random() > rushfolk.READ_P[c["type"]]:
        shown = rng.choice([b for b, _ in CALLBACK_BUCKETS if b != bucket])
    suggest = max(floor, min(tag - 1, int(round(tag * CALLBACK_SUGGEST[shown]))))
    text, odds = CALLBACK_TELLS[shown]
    return {"suggest": suggest, "min": 1, "sure": False, "shelf_tag_moves": False,
            "odds": odds, "tell": text}


def _give(session: RushSession, c: dict) -> float:
    """The customer's hidden give for an ask over the tag (rushfolk.PUSH_GIVE),
    dealt from the session's seed (itself from the world's secret). The
    tutored grand opening's customers and the exact-change folk have none: a
    push on them is judged against the purse alone. A pinned `give` on the
    customer (tests, seeded scenes) wins."""
    if "give" in c:
        return float(c["give"])
    if c.get("plain") or c.get("persona") in rushfolk.EXACT_CHANGE:
        return 1.0
    return rushfolk.push_give(bool(c.get("touchy")), f"{session.seed}:{c['i']}")


def _push_reach(c: dict, cur: dict) -> int:
    """The most this customer pays when asked for more than the tag: their
    limit here times their give. Someone who knows a cheaper shop never
    stretches past it, and exact change is exact."""
    tag = int(cur["tag"])
    cap = _cap_at(c, tag)
    give = float(cur.get("give", 1.0))
    if (c["type"] == "shopper" and c.get("rival")) or c.get("persona") in rushfolk.EXACT_CHANGE:
        give = min(give, 1.0)
    return int(math.floor(cap * give + 0.5))          # to the nearest copper


def _make_current(session: RushSession, c: dict, tag: int, shelf_qty: int | None = None,
                  relowered: bool = False) -> dict:
    op = opening_for(c, tag)
    op["shown_mood"] = _shown_mood(session, c, op)
    kind = op["kind"]
    fmt = {"tag": tag, "offer": op["offer"] or "",
           "rival": (op["rival"] or {}).get("name", ""),
           "rival_price": (op["rival"] or {}).get("price", "")}
    key = {"buy": "open_steal" if op["shown_mood"] == "steal" else "open_buy", "offer": "open_offer",
           "rival": "open_rival", "walk": "open_walk"}[kind]
    reg = c.get("regular")
    if reg and kind == "buy":
        key = "memory_" + {"new": "warm"}.get(rushfolk.standing_word(int(reg["standing"])),
                                              rushfolk.standing_word(int(reg["standing"])))
    line = _line(session, c, key, **fmt)
    noticed = None
    notice = c.get("notice")
    if notice and kind == "buy" and not reg:
        # The one customer who notices something the shopkeeper did.
        noticed = notice["kind"]
        line = rushfolk.notice_line(noticed, f"{session.seed}:{c['i']}",
                                    good=rushfolk.good_word(c["good_id"]), **notice["fmt"])
    cur = {"i": c["i"], "tag": tag, **op, "line": line, "noticed": noticed}
    # Nobody is shown wanting more than the shelf holds (the buttons price it).
    if shelf_qty is not None and shelf_qty > 0:
        cur["qty"] = max(1, min(int(c["qty"]), int(shelf_qty)))
    # The coached customers of a grand opening hold the clock while they wait.
    if c.get("script"):
        cur["hold"] = True
        cur["shown_at"] = _now().timestamp()
    if kind == "walk":
        callback = None if relowered else _lower_to(session, c, tag)
        if callback is not None:
            # Not `sure`: a read and a gamble. `shelf_tag_moves` False: the
            # price is for this customer; the tag on the shelf stays.
            cur["lower"] = callback
    if relowered:
        cur["relowered"] = True
    if kind == "buy":
        cur["push"] = rushfolk.push_prices(tag)          # from the tag alone
        # Pushfix: how far an ask over the tag can go with them (hidden, on
        # the server's copy of the counter only; `_public` never sends it).
        cur["give"] = _give(session, c)
        each = rushfolk.upsell_price(tag)
        if (c.get("upsell") and int(c["qty"]) == 1 and each is not None
                and (shelf_qty is None or shelf_qty >= 2)):
            cur["upsell"] = {"qty": 2, "price": each, "total": 2 * each}
    cur["tells"] = _tells(session, c, op, tag)
    cur["coach"] = _coach(session, {**c, "_tells_now": [t.get("id") for t in cur["tells"]]},
                          op, tag)
    return cur


def _public_regular(c: dict) -> dict | None:
    reg = c.get("regular")
    if not reg:
        return None
    return {"visits": int(reg["visits"]),
            "standing": rushfolk.standing_word(int(reg["standing"])),
            "note": rushfolk.MEMORY_NOTE.get(reg.get("note") or "", "")}


def _public(session: RushSession, c: dict, cur: dict) -> dict:
    # The shown mood, never the true one (that would say whether a push lands).
    opening = {"kind": cur["kind"], "line": cur["line"],
               "mood": cur.get("shown_mood", cur.get("mood"))}
    if cur["kind"] == "buy":
        opening["push"] = cur.get("push") or rushfolk.push_prices(cur["tag"])
        if cur.get("upsell"):
            opening["upsell"] = cur["upsell"]
    if cur["kind"] == "offer":
        opening["offer"] = cur["offer"]
        opening["halfway"] = int(math.ceil((cur["tag"] + cur["offer"]) / 2))
    if cur["kind"] == "rival":
        opening["rival"] = cur["rival"]
        opening["halfway"] = int(math.ceil((cur["tag"] + cur["rival"]["price"]) / 2))
    if cur["kind"] == "walk" and cur.get("lower") and not cur.get("relowered"):
        opening["lower"] = cur["lower"]
    if cur["kind"] == "walk" and not opening.get("lower"):
        # Trust round: a customer who walks with no choice to offer says why.
        floor = _callback_floor(session, c["good_id"])
        word = rushfolk.good_word(c["good_id"])
        opening["why"] = (f"Their purse stops short of the {floor} the Market pays for {word}, "
                          "so that sale is better made at the Market. Your streak is safe."
                          if floor and _cap(c) < floor else
                          f"Your tag of {cur['tag']} is past their purse and there is no room "
                          "under it worth offering. Your streak is safe.")
    opening["noticed"] = cur.get("noticed")
    n = max(1, len(session.customers))
    return {"i": c["i"], "name": c["name"], "portrait": c["portrait"], "type": c["type"],
            "type_label": rushfolk.TYPE_LABEL[c["type"]], "returning": c["returning"],
            "regular": _public_regular(c),
            "good_id": c["good_id"], "qty": int(cur.get("qty") or c["qty"]),
            "patience_s": c["patience_s"],
            # Stage 5: a coached customer holds the clock; a closing-time
            # customer was brought by the clock pieces; `arrive_s` spreads the
            # queue over the clock for a client that wants to pace it (the
            # server never makes anyone wait).
            "hold_clock": bool(cur.get("hold")), "closing": bool(c.get("closing")),
            "arrive_s": round(c["i"] * session.duration_s * 0.9 / n, 1),
            "relowered": bool(cur.get("relowered")),
            # True when this customer is buying for a friend who could not be
            # seated (a dressed shop draws more walk-ins than the queue holds).
            "friend": bool(c.get("friend")),
            "tag": cur["tag"], "opening": opening, "tells": cur.get("tells") or [],
            "coach": cur.get("coach"), "actions": _actions(cur)}


def _tag_of(listings: dict[str, ShopListing], good_id: str) -> int:
    return int(listings[good_id].price)


def _progress(session: RushSession, listings: list[ShopListing], now: datetime | None = None) -> dict:
    return {"streak": session.streak, "stars": session.stars, "revenue": session.revenue,
            "units": session.units, "walked": session.walked,
            "shelves": _shelves(listings, session.context),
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
    good = customers[j]["good_id"]
    session.current = _make_current(session, customers[j], _tag_of(listings, good),
                                    int(listings[good].qty))
    return session.current


def _start_payload(session: RushSession, listings: list[ShopListing], resumed: bool) -> dict:
    cur = session.current
    customer = _public(session, session.customers[session.idx], cur) if cur else None
    ctx = session.context or {}
    grand = bool(ctx.get("grand"))
    return {"session_id": str(session.id), "resumed": resumed, "duration_s": session.duration_s,
            "customers_total": len(session.customers),
            "elapsed_s": max(0, int(_elapsed(session))), "perks": session.perks,
            "grand_opening": grand, "token_spent": bool(ctx.get("token")),
            "coach": rushfolk.COACH["welcome"] if grand else None,
            "closing_customers": sum(1 for c in session.customers if c.get("closing")),
            "pace_s": round(session.duration_s * 0.9 / max(1, len(session.customers)), 2),
            "consignment": _consign_public(ctx.get("consign")),
            **_progress(session, listings), "customer": customer}


# -- consignment crates (stage 5) --------------------------------------------------------

def _consign_public(c: dict | None) -> dict | None:
    if not c:
        return None
    sup = T.FOLK[c["supplier"]]
    name = T.GOODS[c["good_id"]].name
    return {"supplier": {"id": sup.id, "name": sup.name, "portrait": sup.portrait},
            "good_id": c["good_id"], "name": name, "qty": int(c["qty"]),
            "wholesale": int(c["wholesale"]), "suggest_tag": int(c["tag"]),
            "tag": int(c["tag"]),
            "owed_if_all_sell": int(c["qty"]) * int(c["wholesale"]),
            "line": (f"{sup.name} will leave a crate of {c['qty']} {name.lower()} at "
                     f"{c['wholesale']} each. Sell what you can; the rest goes back.")}


async def _usual_good(db: AsyncSession, world: World, player: Player,
                      listings: list[ShopListing], goings: dict) -> str | None:
    """The good this shop usually sells: what its rushes took most coppers
    for lately; failing that the dearest shelf it has ever kept; failing
    that the dearest thing its specialty makes."""
    ok = lambda g: (g in goings and g in T.GOODS and not T.GOODS[g].license_required  # noqa: E731
                    and T.GOOD_SELLERS.get(g))
    took: dict[str, int] = {}
    for payload, in (await db.execute(
            select(EconEvent.payload).where(
                EconEvent.world_id == world.id, EconEvent.actor_player_id == player.id,
                EconEvent.kind == "shop_sale",
                EconEvent.world_day >= world.world_day - CONSIGN_LOOKBACK_DAYS))).all():
        p = payload or {}
        if p.get("via") == "rush" and ok(p.get("good")):
            took[p["good"]] = took.get(p["good"], 0) + int(p.get("qty") or 0) * int(p.get("price") or 0)
    if took:
        return max(sorted(took), key=lambda g: took[g])
    kept = [l.good_id for l in listings if ok(l.good_id)]
    if kept:
        return max(sorted(kept), key=lambda g: int(goings[g]["going"]))
    from .caravan import CHAINS      # late: the caravan imports half the town

    chain = [g for g in CHAINS.get(player.aptitude_good or "", ()) if ok(g)
             and (g not in T.RECIPES or T.RECIPES[g].unlock_week <= int(world.current_week or 1))]
    return max(chain, key=lambda g: int(goings[g]["going"])) if chain else None


async def consignment_offer(db: AsyncSession, world: World, player: Player,
                            listings: list[ShopListing]) -> dict | None:
    """What a supplier would leave a bare shop that rings a bell token:
    {"supplier", "good_id", "qty", "wholesale", "tag", ...}. A pure read; the
    same answer until the price or the shop's habits change."""
    goings = await going_map(db, world)
    good = await _usual_good(db, world, player, listings, goings)
    if good is None:
        return None
    going = int(goings[good]["going"])
    from .dawn import conditions
    from .shops import suggest_for

    # THE recommendation (shops.day_tag): the crate ships at the day's one tag,
    # the number the shelf card shows, and the supplier's price follows it.
    tip = (await suggest_for(db, world, player, {good: 1})).get(good) or {}
    tag = int(tip.get("tag") or rushfolk.recommend_tag(
        going, good, rushfolk.mood_of(await conditions(db, world), good))["tag"])
    wholesale = crate_wholesale(going, tag, tip.get("market_asks"))
    qty = max(CONSIGN_UNITS[0], min(CONSIGN_UNITS[1], round(CONSIGN_VALUE / wholesale)))
    # A crate is for a shop with nothing of its own to sell. Goods in the pack
    # worth a real share of the crate go on the shelf first (they are free to
    # ring, and all of the takings are the shop's).
    from ..models import Inventory

    pack = sum(int(q) * int(goings[g]["going"]) for g, q in (await db.execute(
        select(Inventory.good_id, Inventory.qty).where(
            Inventory.world_id == world.id, Inventory.player_id == player.id,
            Inventory.qty > 0))).all() if g in goings)
    if pack * CONSIGN_PACK_SHARE >= qty * wholesale:
        return None
    return _consign_public({"supplier": T.GOOD_SELLERS[good][0], "good_id": good, "qty": qty,
                            "wholesale": wholesale,
                            # today's walk-in recommendation, never the shelf's old
                            # tag: a stale greedy price would send the crate back unsold
                            "tag": max(tag, wholesale + 1)})


def _consign_take(player: Player, s: RushSession, good_id: str, units: int) -> int:
    """The supplier's cut of a sale, taken the moment the coppers land: the
    wholesale price of each crate unit just sold, out of that sale's proceeds.
    Settling as the rush sells means the purse cannot be emptied (into a
    resting bid, a kit piece, a plaque) before the supplier is paid."""
    ctx = dict(s.context or {})
    c = ctx.get("consign")
    if not c or c.get("settled") or c["good_id"] != good_id or units <= 0:
        return 0
    left = int(c["qty"]) - int(c.get("units_live") or 0)
    units = max(0, min(int(units), left))
    cut = max(0, min(units * int(c["wholesale"]), int(player.coins or 0)))
    if cut:
        adjust_coins(player, -cut)
    s.context = {**ctx, "consign": {**c, "units_live": int(c.get("units_live") or 0) + units,
                                    "paid_live": int(c.get("paid_live") or 0) + cut}}
    return cut


async def _settle_consignment(db: AsyncSession, world: World, player: Player,
                              s: RushSession, listing_rows: list[ShopListing]) -> dict | None:
    """The end of a consignment rush: what did not sell goes back on the
    supplier's cart, and the supplier is paid wholesale for the rest out of
    the till. Once. The coppers go through the ledger helper; if the purse
    cannot cover what is owed the supplier takes what is there (`short`)."""
    ctx = dict(s.context or {})
    c = ctx.get("consign")
    if not c or c.get("settled"):
        return None
    listing = next((l for l in listing_rows if l.good_id == c["good_id"]), None)
    took = sum(int(r["paid"]) for r in (s.results or [])
               if r["outcome"] == "bought" and r["good_id"] == c["good_id"])
    on_shelf = int(listing.qty) if listing is not None else 0
    returned = max(0, min(on_shelf, int(c["qty"])))
    if listing is not None and returned:
        listing.qty = on_shelf - returned
    gone = int(c["qty"]) - returned
    owed = gone * int(c["wholesale"])
    # Most of it was taken sale by sale (`_consign_take`); what is left (a
    # unit sold under wholesale) comes out of the purse now, and a purse
    # parked in resting bids is called in to cover it.
    already = min(owed, int(c.get("paid_live") or 0))
    paid = already + await collect_due(db, world, player, owed - already)
    sup = T.FOLK[c["supplier"]]
    c = {**c, "settled": True, "sold": gone, "returned": returned, "owed": owed, "paid": paid}
    s.context = {**ctx, "consign": c}
    await emit(db, world, "consignment_settled",
               {"session": str(s.id), "good": c["good_id"], "qty": int(c["qty"]), "sold": gone,
                "returned": returned, "wholesale": int(c["wholesale"]), "owed": owed,
                "paid": paid, "short": owed - paid, "supplier": sup.name}, actor=player.id)
    name = T.GOODS[c["good_id"]].name.lower()
    kept = took - paid
    line = (f"{gone} sold. {sup.name} took {paid:,} for them"
            + (f" and {returned} went back on the cart" if returned else "")
            + f". You kept {kept:,}." if gone else
            f"None sold, so all {returned} {name} went back on {sup.name}'s cart. Nothing owed.")
    return {**_consign_public(c), "sold": gone, "returned": returned, "owed": owed,
            "paid": paid, "short": owed - paid, "kept": kept, "line": line}


async def consigned_good(db: AsyncSession, world: World, player: Player) -> str | None:
    """The good on a supplier's crate in this merchant's open rush, if any
    (its shelf is not the merchant's to take down until the rush is settled)."""
    for s in await _today(db, world, player):
        c = (s.context or {}).get("consign")
        if s.status == "open" and c and not c.get("settled"):
            return c["good_id"]
    return None


async def settle_consignments_for_close(db: AsyncSession, world: World) -> int:
    """The daily close: a consignment rush left open is finished (and the
    crate settled) before the overnight shoppers arrive, so a supplier's
    goods never sell overnight as if they were the shop's. Call with every
    human row held (the close does)."""
    rows = (await db.scalars(select(RushSession).where(
        RushSession.world_id == world.id, RushSession.status == "open"))).all()
    done = 0
    for s in rows:
        if not (s.context or {}).get("consign"):
            continue
        player = await db.get(Player, s.player_id)
        if player is not None:
            await finish(db, world, player, s, "bell")
            done += 1
    return done


# -- what a customer might notice (stage 5) -----------------------------------------------

NOTICE_DAYS = 3


async def _notice(db: AsyncSession, world: World, player: Player, seed: str) -> dict | None:
    """One thing a customer could remark on today: {"kind", "fmt"}. The newest
    news first (a grade, a new piece, a new front, a plaque), else the shop's
    own name once the merchant has given it one. A pure read."""
    from . import patron as patron_svc
    from .profile import shop_name_of

    rows = (await db.execute(
        select(EconEvent.kind, EconEvent.payload).where(
            EconEvent.world_id == world.id, EconEvent.actor_player_id == player.id,
            EconEvent.world_day >= world.world_day - NOTICE_DAYS,
            EconEvent.kind.in_(("kit_graded", "kit_bought", "patron_endowed")))
        .order_by(EconEvent.id.desc()).limit(12))).all()
    options: list[dict] = []
    for kind, payload in rows:
        p = payload or {}
        pid = p.get("id")
        if kind == "kit_graded" and pid in shopkit.PIECES and int(p.get("grade") or 0) > 0:
            options.append({"kind": "grade", "fmt": {
                "piece": shopkit.PIECES[pid]["name"],
                "grade": shopkit.GRADE_NAMES[min(2, int(p["grade"]))].lower()}})
        elif kind == "kit_bought" and p.get("front") and pid in shopkit.FRONTS:
            options.append({"kind": "front", "fmt": {"front": shopkit.FRONTS[pid]["name"]}})
        elif kind == "kit_bought" and pid in shopkit.PIECES \
                and shopkit.PIECES[pid]["where"] == "front":
            options.append({"kind": "piece", "fmt": {"piece": shopkit.PIECES[pid]["name"]}})
        elif kind == "patron_endowed" and p.get("fixture"):
            options.append({"kind": "plaque", "fmt": {"fixture": p["fixture"]}})
    if not options:
        brief = await patron_svc.brief(db, world, player)
        if brief:
            options.append({"kind": "plaque", "fmt": {"fixture": brief["best"]["fixture"]}})
        if player.shop_name:
            options.append({"kind": "name", "fmt": {"shop": shop_name_of(player)}})
    if not options:
        return None
    rng = random.Random(f"{seed}:notice-pick")
    return options[0] if rng.random() < 0.7 else rng.choice(options)


def _place_notice(customers: list[dict], notice: dict | None, seed: str) -> None:
    """Hand the remark to one customer: somebody who is not coached, not a
    caravan trader and not a regular with a memory line of their own."""
    if not notice:
        return
    pool = [c for c in customers if c["type"] != "caravan" and not c.get("script")
            and not c.get("regular")]
    if pool:
        random.Random(f"{seed}:notice-who").choice(pool)["notice"] = notice


# -- start -----------------------------------------------------------------------------

async def start(db: AsyncSession, world: World, player: Player,
                use_token: bool = False, consign: bool = False) -> dict:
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
    first_day = await _first_rush_day(db, world, player)
    await collect_waiting(db, world, player)       # the chest's and the streak's tokens
    bell = await _bell(db, player, lock=True)
    a = _allowance(player, today, first_day, world.world_day, int(bell.tokens) if bell else 0)
    stock = {l.good_id: l.qty for l in listings_list if l.qty > 0}
    crate = None
    if consign:
        # A bell token rung with bare shelves: a supplier leaves a crate.
        if stock:
            raise GameError("A crate is for a bare shop. You have goods on the shelf: ring "
                            "the bell on your own stock.")
        if not a["can_token"] and a["free_left"] <= 0:
            raise GameError("A supplier leaves a crate for a bell token, and you have none "
                            "to ring today." if a["held"] <= 0 else _no_rush_reason(a))
        offer = await consignment_offer(db, world, player, listings_list)
        if offer is None:
            raise GameError("No supplier leaves a crate while you have goods of your own to "
                            "sell. Stock a shelf from your pack and ring the bell on that.")
        shelf = next((l for l in listings_list if l.good_id == offer["good_id"]), None)
        if shelf is None:
            shelf = ShopListing(world_id=world.id, player_id=player.id,
                                good_id=offer["good_id"], price=offer["tag"], qty=0)
            db.add(shelf)
            listings_list.append(shelf)
            listings_list.sort(key=lambda l: l.good_id)
        shelf.price = int(offer["tag"])
        shelf.qty = int(shelf.qty or 0) + int(offer["qty"])
        await db.flush()
        crate = {"supplier": offer["supplier"]["id"], "good_id": offer["good_id"],
                 "qty": int(offer["qty"]), "wholesale": int(offer["wholesale"]),
                 "tag": int(offer["tag"])}
        stock = {offer["good_id"]: int(offer["qty"])}
        await emit(db, world, "consignment_left",
                   {"good": crate["good_id"], "qty": crate["qty"],
                    "wholesale": crate["wholesale"], "supplier": offer["supplier"]["name"]},
                   actor=player.id)
    if a["free_left"] <= 0 and not a["can_token"]:
        raise GameError(_no_rush_reason(a))
    if not stock:
        raise GameError("Your shelves are bare. Stock a good and set its tag, then open the shop.")
    spend_token = a["free_left"] <= 0
    if spend_token and not use_token and crate is None:
        raise GameError("You have had your free rush for today. Ring a bell token to open "
                        f"again: you hold {a['held']}.")
    dress = await shopkit.dressing(db, player)
    from . import project as project_svc       # late: project imports renown

    # A lit lighthouse sends every shop in town two more walk-ins (finale).
    perks = project_svc.with_town_perks(world, dress["perks"])
    goings = await going_map(db, world)
    from .dawn import conditions

    ctx = {"going": goings, "conditions": await conditions(db, world),
           "secret": _seed_root(world)}
    near = await classmate_rivals(db, world, player, sorted(stock), limit=1)
    rivals: dict[str, dict] = {}
    for g in stock:
        # "Match the Market" means the cheapest stall, live (trust round,
        # directive 1): what this shopper could walk over and buy at now.
        # With no stall selling, the Market is no rival at all.
        stall = (goings.get(g) or {}).get("market_asks")
        cm = (near.get(g) or [None])[0]
        if cm and (stall is None or cm["price"] < stall):
            rivals[g] = {"name": cm["name"], "price": int(cm["price"])}
        elif stall is not None:
            rivals[g] = {"name": "the Market", "price": int(stall)}
    ordinal = len(today) + 1
    seed = session_seed(world, player, ordinal)
    rng = random.Random(seed)
    book = [{"persona": r.persona_id, "visits": int(r.visits), "standing": int(r.standing),
             "note": r.last_note, "last_good": r.last_good,
             "today": int(r.last_day) >= world.world_day}
            for r in await _book(db, player)]
    tags = {l.good_id: int(l.price) for l in listings_list if l.qty > 0}
    customers = _deal(rng, ctx, stock, perks, {g: r for g, r in rivals.items() if r}, book=book,
                      grand={"tags": tags} if a["grand"] else None,
                      exclude={crate["supplier"]} if crate else None)
    _place_notice(customers, await _notice(db, world, player, seed), seed)
    duration = BASE_DURATION_S + int(perks["duration"])
    quotes = await market_quotes(db, world, player, stock)
    from .shops import suggest_for

    # The day's one tag per good (numbers round): fixed for the day, so the
    # counter shows exactly what the shelf card showed before the bell.
    day_tags = await suggest_for(db, world, player, dict(stock), ctx)
    if spend_token:
        bell.tokens = int(bell.tokens) - 1
        bell.spent = int(bell.spent) + 1
    session = RushSession(
        world_id=world.id, player_id=player.id, world_day=world.world_day, ordinal=ordinal,
        status="open", started_at=now, duration_s=duration, seed=seed, perks=perks,
        customers=customers, results=[], current=None, stock_start=dict(stock),
        tag_log=[{"i": -1, "good_id": l.good_id, "price": int(l.price)}
                 for l in listings_list if l.qty > 0],
        context={"going": {g: ref_of(ctx, g) for g in stock}, "rivals": rivals,
                 "live": {g: {"market_pays": (goings.get(g) or {}).get("market_pays"),
                              "market_asks": (goings.get(g) or {}).get("market_asks")}
                          for g in stock},
                 "conditions": [c["kind"] for c in ctx["conditions"]],
                 "market": {g: {"unit": q["unit"], "best": q["best"], "filled": q["filled"]}
                            for g, q in quotes.items()},
                 "grand": bool(a["grand"]), "token": bool(spend_token),
                 "consign": crate, "held_s": 0.0, "levy": 0, "tags": day_tags},
        idx=0, streak=0, best_streak=0, stars=0, revenue=0, units=0, walked=0, tips=0,
        renown=0)
    db.add(session)
    await db.flush()
    by_good = {l.good_id: l for l in listings_list}
    _advance(session, by_good, 0)
    player.last_active_day = world.world_day
    await emit(db, world, "rush_started",
               {"session": str(session.id), "customers": len(customers),
                "duration_s": duration, "grand": bool(a["grand"]), "token": bool(spend_token),
                "consign": bool(crate)},
               actor=player.id)
    if session.current is None:                      # nothing servable (cannot happen with stock)
        await finish(db, world, player, session, "no_more")
        raise GameError("Nobody came by this time. Try again with something on the shelves.")
    out = _start_payload(session, listings_list, False)
    out["tokens"] = {"held": int(bell.tokens) if bell else 0, "cap": BELL_TOKEN_CAP}
    return out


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

def _resolve(c: dict, cur: dict, action: str, perks: dict, price: int | None = None) -> dict:
    """What the action does to this customer: {sold, unit, mood} plus, for a
    push or an upsell, how it went."""
    tag, kind = cur["tag"], cur["kind"]
    budget = int(c["budget"])
    stretch = c["stretch"] + perks["stretch_pct"] / 100.0
    rival = cur.get("rival")
    cap = _cap(c)
    if action == "next":
        return {"sold": False, "unit": 0, "mood": "walk"}
    if kind == "buy":
        if action == "push":
            prices = cur.get("push") or rushfolk.push_prices(tag)
            ask = int(price if price is not None else prices.get("nudge", tag + 1))
            bold = ask >= int(prices["bold"])
            # Pushfix: judged against the purse times the customer's hidden
            # give (rushfolk.PUSH_GIVE), so a bold ask can land past a purse
            # the tag already sits on, and a prickly customer may refuse one
            # the purse could cover.
            reach = _push_reach(c, cur)
            if not bold and not c.get("touchy"):
                reach = max(reach, _cap_at(c, tag))  # easygoing: a little more the purse covers
            out = {"ask": ask, "reach": reach}
            if ask <= reach:
                return {"sold": True, "unit": ask, "mood": "happy", "push": "landed", **out}
            if bold:
                warned = any(t.get("id") in rushfolk.WARN_TELL_IDS
                             for t in cur.get("tells") or [])
                if c.get("touchy") and warned and ask > _cap_at(c, tag):
                    # a prickly customer who warned you, asked past the purse
                    return {"sold": False, "unit": 0, "mood": "walk", "push": "walked", **out}
                knock = rushfolk.knocked_price(tag)
                if c.get("haggle") and reach < int(prices["nudge"]) and knock < tag:
                    # a haggler who would not even have paid a little more
                    # squeezes back, by what a little more would have added
                    return {"sold": True, "unit": knock, "mood": "grumble", "push": "missed",
                            "knocked": True, **out}
            # "a little more", refused (or a bold ask most customers refuse):
            # they pay the tag, never less, and never walk over a small ask
            return {"sold": True, "unit": tag, "mood": "grumble", "push": "missed", **out}
        if action == "upsell":
            each = int(cur["upsell"]["price"])
            # The second unit costs them (2 x each - tag) more than buying one
            # at the tag; they take the pair only if it is worth that to them.
            if (c.get("persona") not in rushfolk.EXACT_CHANGE
                    and cap * float(c.get("second", 0.7)) >= 2 * each - tag):
                return {"sold": True, "unit": each, "mood": "happy", "upsell": "took", "qty": 2}
            return {"sold": True, "unit": tag, "mood": "happy", "upsell": "declined"}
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
              action: str, tag: dict | None = None, price: int | None = None,
              arrived: float | None = None) -> dict:
    s = await get_session(db, world, player, session_id, lock=True)
    if s.status != "open":
        raise GameError("This rush is already over.")
    now = _now()
    _credit_stall(s, arrived, now)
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
    if action not in _actions(cur):
        raise GameError("That is not an option with this customer.")
    if cur.get("hold") and cur.get("shown_at"):
        # The coached customer has been answered: bank the seconds they held.
        waited = max(0.0, min(HOLD_MAX_S, now.timestamp() - float(cur["shown_at"])))
        ctx_now = dict(s.context or {})
        ctx_now["held_s"] = min(HOLD_TOTAL_S, float(ctx_now.get("held_s") or 0.0) + waited)
        s.context = ctx_now
        cur = {**cur, "hold": False}
        s.current = cur
    callback = None
    if action == "lower":
        # The callback for a too-dear tag (trust round): name a price for THIS
        # customer and it is settled on the spot. Within their limit they buy
        # at exactly that price (no ask round after it); over it they walk.
        # The tag on the shelf never moves either way.
        if (not isinstance(price, int) or isinstance(price, bool)
                or not 1 <= price < int(cur["tag"])):
            raise GameError(f"Name a lower price: between 1 and {int(cur['tag']) - 1} coppers.")
        callback = "took" if int(price) <= _cap(c) else "refused"
    ask = None
    if action == "push":
        limits = cur.get("push") or rushfolk.push_prices(cur["tag"])
        ask = limits["nudge"] if price is None else price
        if (not isinstance(ask, int) or isinstance(ask, bool)
                or not cur["tag"] < ask <= limits["max"]):
            raise GameError(f"Name a price between {cur['tag'] + 1} and {limits['max']} coppers.")
    perks = s.perks
    if callback == "took":
        out = {"sold": True, "unit": int(price), "mood": "grumble", "callback": "took"}
    elif callback == "refused":
        out = {"sold": False, "unit": 0, "mood": "walk", "callback": "refused"}
    else:
        out = _resolve(c, cur, action, perks, ask)
    reach = out.get("reach")             # what an ask over the tag could get (hidden)
    listing = by_good[c["good_id"]]
    want = int(out.get("qty") or cur.get("qty") or c["qty"])
    if out.get("upsell") == "took" and listing.qty < 2:
        # Only one left after all (a classmate bought from the shelf meanwhile):
        # one unit, at the tag, and no hard feelings.
        out = {"sold": True, "unit": cur["tag"], "mood": "happy", "upsell": "declined"}
        want = 1
    qty = min(want, listing.qty) if out["sold"] else 0
    unit = int(out["unit"])
    coins = unit * qty
    tip = 0
    star = False
    pushed = out.get("push")
    upsold = out.get("upsell")
    reg = c.get("regular") or {}
    if out["sold"] and qty > 0:
        if out["mood"] in ("happy", "steal") and pushed is None:
            tip_pct = min(int(T.RETAIL["tip_pct_cap"]) + FOND_TIP_PCT,
                          int(perks["tip_pct"])
                          + (FOND_TIP_PCT if int(reg.get("standing") or 0) >= 2 else 0))
            if tip_pct > 0:
                tip = max(1, int(round(coins * tip_pct / 100.0)))
        listing.qty -= qty
        listing.sold_total += qty
        # A per-unit levy on this good is paid on shop sales as on Market
        # ones (the Crown takes it from the seller: a sink, like a fill's tax).
        per_unit = int(((world.market_rules or {}).get("taxes") or {}).get(c["good_id"], 0) or 0)
        levy = max(0, min(coins, per_unit * qty))
        adjust_coins(player, coins + tip - levy)
        if levy:
            ctx_now = dict(s.context or {})
            ctx_now["levy"] = int(ctx_now.get("levy") or 0) + levy
            s.context = ctx_now
        supplier_cut = _consign_take(player, s, c["good_id"], qty)
        s.revenue += coins
        s.tips += tip
        s.units += qty
        if pushed == "missed":
            s.streak = 0                    # they paid the tag, but the mood is gone
        else:
            s.streak += 1
            s.best_streak = max(s.best_streak, s.streak)
            start_at = int(perks["streak_start"])
            if s.streak >= start_at and (s.streak - start_at) % 2 == 0:
                s.stars += 1
                star = True
        sale = {"good": c["good_id"], "qty": qty, "price": unit, "via": "rush", "tip": tip}
        if levy:
            sale["tax"] = sale["levy"] = levy      # `levy`: the name Pip's context reads
            sale["tax_per_unit"] = per_unit
        if pushed:
            sale["push"] = pushed
        if upsold == "took":
            sale["upsell"] = True
        if supplier_cut:
            sale["supplier_cut"] = supplier_cut
        await emit(db, world, "shop_sale", sale, actor=player.id)
        if callback:
            key = "callback_took"
        elif pushed:
            key = ("push_landed" if pushed == "landed"
                   else "push_knocked" if out.get("knocked") else "push_missed")
        elif upsold:
            key = "upsell_took" if upsold == "took" else "upsell_declined"
        else:
            key = {"steal": "sold_steal", "happy": "sold_happy",
                   "grumble": "sold_grumble"}[out["mood"]]
        line = _line(s, c, key, paid=unit, tag=cur["tag"], ask=ask or "", each=unit)
        outcome = "bought"
    else:
        out = {"sold": False, "unit": 0, "mood": "walk"}
        levy = per_unit = 0
        # A walk-out with no choice to offer (no callback) never breaks the
        # streak: there was nothing to play (trust round).
        if not (cur["kind"] == "walk" and action == "next" and not cur.get("lower")):
            s.streak = 0
        s.walked += 1
        rv = cur.get("rival") or c.get("rival") or {}
        line = _line(s, c, ("callback_refused" if callback else
                            "push_walked" if pushed == "walked" else "walked"),
                     rival=rv.get("name", "the Market"),
                     rival_price=rv.get("price", ""), tag=cur["tag"], ask=ask or "",
                     paid=price if callback else "")
        outcome = "walked"
    s.results = list(s.results) + [{
        "i": c["i"], "good_id": c["good_id"], "qty": qty if outcome == "bought" else c["qty"],
        "outcome": outcome, "paid": coins, "unit": unit if outcome == "bought" else 0,
        "action": action, "kind": cur["kind"], "tag": cur["tag"],
        "rival": cur.get("rival"), "tip": tip, "mood": out["mood"],
        "ask": ask, "push": pushed, "upsell": upsold, "reach": reach,
        "upsell_offered": bool(cur.get("upsell")),
        "relowered": bool(cur.get("relowered") or callback), "levy": levy,
        "callback": callback, "offered": int(price) if callback else None,
        "tells": [t["text"] for t in cur.get("tells") or []]}]
    # a new tag applies from the next customer on
    if tag:
        gid = str(tag.get("good_id") or "")
        new_price = tag.get("price")
        if gid not in by_good:
            raise GameError("You are not selling that.")
        if (not isinstance(new_price, int) or isinstance(new_price, bool) or new_price <= 0
                or new_price > 1_000_000):
            raise GameError("That tag is out of range.")
        if new_price != by_good[gid].price:
            by_good[gid].price = new_price
            s.tag_log = list(s.tag_log) + [{"i": c["i"], "good_id": gid, "price": new_price}]
    player.last_active_day = world.world_day
    nxt = _advance(s, by_good, s.idx + 1)
    done, reason = False, None
    if sum(l.qty for l in listing_rows) <= 0:
        done, reason = True, "sold_out"
    elif nxt is None:
        done, reason = True, "no_more"
    sold = outcome == "bought" and qty > 0
    result = {"sold": sold, "qty": qty if outcome == "bought" else 0,
              "price": unit if outcome == "bought" else 0, "coins": coins, "mood": out["mood"],
              "line": line, "tip": tip, "star": star,
              "push": pushed, "asked": ask,
              "extra": ((unit - int(cur["tag"])) * qty
                        if pushed == "landed" or out.get("knocked") else 0),
              # a refused bold ask on a haggler: they paid a little UNDER the
              # tag (`extra` is negative; rushfolk.knocked_price)
              "knocked": bool(out.get("knocked")),
              "upsell": upsold, "streak_broken": pushed in ("missed", "walked"),
              # an accepted callback is a sale at exactly the agreed price
              # ("took"); a refused one lost the customer ("refused")
              "callback": callback, "offered": int(price) if callback else None,
              "tag": int(cur["tag"]),
              # what the Crown took of this sale (None when the good is not taxed)
              "levy": {"per_unit": per_unit, "coins": levy} if levy else None}
    body = {"result": result, **_progress(s, listing_rows, now),
            "customer": None if done else _public(s, s.customers[s.idx], s.current),
            "done": done, "reason": reason}
    if done:
        await finish(db, world, player, s, reason)
    return body


# -- finish and reveal -----------------------------------------------------------------

def _facts(session: RushSession, final_tags: dict[str, int], stock_end: dict[str, int],
           equipped: list[tuple], reason: str | None = None) -> dict:
    by_i = {c["i"]: c for c in session.customers}
    met = []
    for r in session.results:
        c = by_i[r["i"]]
        # `budget` is what they would pay HERE (a shopper-around's is held
        # down by the cheaper shop), so every claim about "who could pay"
        # agrees with what happened at the counter.
        met.append({"i": c["i"], "name": c["name"], "type": c["type"], "good_id": c["good_id"],
                    "qty": c["qty"],
                    "budget": _cap_at(c, r["tag"]) if r["kind"] == "buy" else _cap(c),
                    "purse": int(c["budget"]),
                    "outcome": r["outcome"], "sold_qty": r["qty"] if r["outcome"] == "bought" else 0,
                    "paid": r["paid"], "action": r["action"], "kind": r["kind"],
                    "tag": r["tag"], "rival": r.get("rival"),
                    "ask": r.get("ask"), "push": r.get("push"), "upsell": r.get("upsell"),
                    "second": c.get("second"), "returning": bool(c.get("returning"))})
    consign = (session.context or {}).get("consign")
    tags: dict[str, list[int]] = {}
    for e in session.tag_log:
        tags.setdefault(e["good_id"], []).append(e["price"])
    for g, p in final_tags.items():
        if not tags.get(g) or tags[g][-1] != p:
            tags.setdefault(g, []).append(p)
    return {"customers": met, "stock_start": session.stock_start, "stock_end": stock_end,
            "tags": tags, "going": session.context.get("going", {}),
            "names": {g: T.GOODS[g].name for g in T.GOODS}, "perks": session.perks,
            "equipped": equipped, "reason": reason,
            # what each unit sold owed somebody else: a crate's wholesale price
            "cost": ({consign["good_id"]: int(consign["wholesale"])} if consign else {}),
            "unmet": max(0, len(session.customers) - len(session.results))}


def _curves(facts: dict, final_tags: dict[str, int], market: dict | None = None) -> dict:
    curves: dict = {}
    for good in sorted({c["good_id"] for c in facts["customers"]}):
        met = [c for c in facts["customers"] if c["good_id"] == good]
        stock = facts["stock_start"].get(good, 0)
        cost = rq.cost_of(facts, good)
        # Numbers round: the best steady tag is compared like with like, what
        # it would have rung up against what you rang up (gross for gross),
        # from the same dots the chart draws. On a crate the tag that KEEPS
        # most after the supplier's price is reported beside it (`steady_kept`).
        price, revenue = rq.sweet_spot(met, stock, 0)
        k_price, k_revenue = rq.sweet_spot(met, stock, cost) if cost else (0, 0)
        # Trust round: no sweet spot is claimed from fewer than five customers
        # who wanted the good, or for a shelf of fewer than four units. The
        # recommendation (`suggest_next`) is then the only number to show.
        thin = not rq.sweet_ok(met, stock)
        if thin:
            price = revenue = 0
        if thin:
            k_price = k_revenue = 0
        budgets = sorted((c["budget"] for c in met), reverse=True)
        units = sum(c["sold_qty"] for c in met)
        took = sum(c["paid"] for c in met)
        spot_units = min(stock, rq.wanted(met, price)) if price else 0
        k_units = min(stock, rq.wanted(met, k_price)) if k_price else 0
        curves[good] = {"budgets": budgets, "your_tag": final_tags.get(good),
                        "sweet_spot": {"price": price, "revenue": revenue,
                                       "units": spot_units,
                                       "kept": revenue - cost * spot_units,
                                       # "walked out in their purses" is true
                                       # only when this is set
                                       "above_tag": bool(price and final_tags.get(good)
                                                         and price > final_tags[good])},
                        "sweet_reason": "too_few" if thin else None,
                        # the one sentence "would a steady tag have beaten you":
                        # the same dots, gross for gross (None when too few)
                        "steady": ({"price": price, "revenue": revenue, "units": spot_units,
                                    "beats_you": revenue > took} if price else None),
                        "steady_kept": ({"price": k_price, "units": k_units,
                                         "kept": k_revenue - cost * k_units,
                                         "your_kept": took - cost * units,
                                         "beats_you": (k_revenue - cost * k_units)
                                         > (took - cost * units)}
                                        if (cost and k_price) else None),
                        "cost": cost or None,
                        "your_kept": took - cost * units,
                        "stock_start": stock,
                        # reading customers one by one can beat the best single tag
                        "beat_single_tag": bool(revenue and took > revenue),
                        "your_revenue": took, "your_units": units,
                        "your_unit": int(round(took / units)) if units else None,
                        "going": (facts.get("going") or {}).get(good),
                        "market_unit": ((market or {}).get(good) or {}).get("unit") or None}
    return curves


def _treatment(r: dict, known: bool) -> tuple[str, int] | None:
    """(note, change in standing) for how one customer was treated, or None
    when a stranger leaves no trace."""
    if r["outcome"] == "bought":
        if r.get("callback") == "took":
            return "found_price", 1          # sold under the tag, just for them
        if r.get("push") == "landed":
            return "pushed", 0
        if r.get("push") == "missed":
            return "soured", -1
        if r.get("upsell") == "took":
            return "pair", 1
        if r.get("action") in ("take", "halfway", "firm", "match"):
            return "haggled", 0
        return ("treat" if r.get("mood") == "steal" else "fair"), 1
    if r["outcome"] == "walked":
        if r.get("push") == "walked":
            return "stormed", -2
        if not known:
            return None
        if r.get("action") == "next" and r.get("kind") == "buy":
            return "snubbed", -1
        return "too_dear", -1
    # A regular who finds the shelf bare remembers it, but does not hold it
    # against the shop.
    return ("bare", 0) if known else None


async def _remember(db: AsyncSession, world: World, player: Player, s: RushSession) -> list[dict]:
    """Write this rush into the shop's book of regulars. Returns the people
    whose feelings about the shop changed, for the reveal."""
    rows = {r.persona_id: r for r in await _book(db, player)}
    by_i = {c["i"]: c for c in s.customers}
    before: dict[str, int | None] = {}
    visited: set[str] = set()
    for r in s.results:
        c = by_i[r["i"]]
        pid = c["persona"]
        if rushfolk.PERSONA_TYPE.get(pid) in (None, "caravan"):
            continue
        row = rows.get(pid)
        how = _treatment(r, row is not None)
        if how is None:
            continue
        note, delta = how
        if note == "too_dear" and (row is None or int(row.standing or 0) <= 0):
            delta = 0                       # a dear tag cools the fond; it sours nobody
        if row is None:
            row = ShopRegular(world_id=world.id, player_id=player.id, persona_id=pid, visits=0,
                              units=0, spent=0, standing=0, last_day=world.world_day)
            db.add(row)
            rows[pid] = row
            before.setdefault(pid, None)
        else:
            before.setdefault(pid, int(row.standing))
        row.standing = max(STANDING_MIN, min(STANDING_MAX, int(row.standing or 0) + delta))
        if pid not in visited:
            row.visits = int(row.visits or 0) + 1
            visited.add(pid)
        if r["outcome"] == "bought":
            row.units = int(row.units or 0) + int(r["qty"])
            row.spent = int(row.spent or 0) + int(r["paid"])
        row.last_day = world.world_day
        row.last_good = r["good_id"]
        # A bare shelf is remembered only when there is nothing better to
        # remember (testers found every regular recalling the one bare day).
        if note != "bare" or not row.last_note:
            row.last_note = note
    await db.flush()
    changed = []
    for pid, was in before.items():
        row = rows[pid]
        word = rushfolk.standing_word(int(row.standing))
        was_word = None if was is None else rushfolk.standing_word(was)
        if was is None and int(row.standing) == 0:
            continue                         # met, bought, no strong feelings yet
        if was_word == word and was is not None:
            continue
        changed.append({**_regular_brief(row), "was": was_word,
                        "change": ("new" if was is None else
                                   "up" if int(row.standing) > was else "down")})
    return changed


def _tally(s: RushSession, facts: dict) -> dict:
    """Push and upsell totals, and the surplus the buyers kept."""
    pushes = {"tried": 0, "landed": 0, "missed": 0, "walked": 0, "extra": 0}
    upsells = {"offered": 0, "tried": 0, "took": 0}
    for r in s.results:
        if r.get("push"):
            pushes["tried"] += 1
            pushes[r["push"]] += 1
            if r["push"] == "landed":
                pushes["extra"] += (int(r["unit"]) - int(r["tag"])) * int(r["qty"])
        if r.get("upsell_offered"):
            upsells["offered"] += 1
        if r.get("upsell"):
            upsells["tried"] += 1
            upsells["took"] += int(r["upsell"] == "took")
    kept = 0
    for c in facts["customers"]:
        if c["outcome"] == "bought" and c["sold_qty"] > 0:
            unit = c["paid"] // max(1, c["sold_qty"])
            # every unit sold, as the chart counts them (rush_questions.wanted)
            kept += max(0, c["budget"] - unit) * int(c["sold_qty"])
    return {"pushes": pushes, "upsells": upsells, "surplus_left": kept}


def _market_compare(s: RushSession, facts: dict) -> dict:
    """What the Market's waiting buyers would have paid for the units this
    rush sold, at the price they were bidding when the bell rang."""
    market = (s.context or {}).get("market") or {}
    live = (s.context or {}).get("live") or {}
    would = 0
    priced_units = priced_revenue = 0
    for c in facts["customers"]:
        q = market.get(c["good_id"]) or {}
        # Numbers round, directive 3: the board's own "Market pays" as the bell
        # rang (the one quotes helper), never a walk down the bid book the
        # board does not show. Older sessions fall back to the walked figure.
        pays = (live.get(c["good_id"]) or {}).get("market_pays")
        unit = int(pays) if pays else int(q.get("unit") or 0)
        if c["sold_qty"] > 0 and unit > 0:
            would += unit * c["sold_qty"]
            priced_units += c["sold_qty"]
            priced_revenue += c["paid"]
    if would <= 0:
        return {"would_pay": 0, "took": 0, "units": 0, "edge": None, "edge_pct": None}
    # The Market's figure is net of any levy (shops.market_quotes), so the
    # shop's is too: like against like.
    priced_revenue -= min(priced_revenue, int((s.context or {}).get("levy") or 0))
    return {"would_pay": would, "took": priced_revenue, "units": priced_units,
            "edge": priced_revenue - would, "edge_pct": edge_pct(priced_revenue, would),
            "priced_at": "market_pays",
            "line": (f"At what the Market paid when the bell rang, those {priced_units} "
                     f"would have fetched {would:,}. Your counter took {priced_revenue:,}.")}


async def finish(db: AsyncSession, world: World, player: Player, s: RushSession,
                 reason: str) -> dict:
    """Close the session (once), settle renown and events, build the reveal."""
    if s.status == "finished":
        return public_reveal(s)
    listing_rows = await listings_of(db, world, player)
    grand_now = bool((s.context or {}).get("grand"))
    # A grand opening that timed out with nobody served is void: the merchant
    # stepped away, the doors are still open, and the grand opening is theirs
    # to have again. Never "counted" as a rush that sold nothing.
    void = bool(grand_now and reason == "bell" and s.units == 0
                and not any(r.get("action") for r in (s.results or []))
                and _elapsed(s) >= s.duration_s)        # the clock ran out: nobody chose this
    final_tags = {l.good_id: int(l.price) for l in listing_rows if l.good_id in s.stock_start}
    stock_end = {l.good_id: int(l.qty) for l in listing_rows if l.good_id in s.stock_start}
    # The crate is settled AFTER the shelf is read: what went back to the
    # supplier was still unsold stock as far as Pip's question is concerned
    # (a crate that half sold did not "sell out").
    consignment = await _settle_consignment(db, world, player, s, listing_rows)
    owned = await shopkit.owned_rows(db, player)
    grades = shopkit.grades_of(owned)
    equipped = []
    for p in shopkit.equipped_ids(owned):
        perk = shopkit.perk_at(shopkit.PIECES[p], grades.get(p, 0))
        equipped.append((shopkit.PIECES[p]["name"], perk["kind"], perk["value"]))
    # Customers not reached are not part of the story: they never came in.
    facts = _facts(s, final_tags, stock_end, equipped, reason)
    # Renown: stars pay, bounded per day.
    prior = int(await db.scalar(
        select(func.coalesce(func.sum(RushSession.renown), 0)).where(
            RushSession.world_id == world.id, RushSession.player_id == player.id,
            RushSession.world_day == world.world_day, RushSession.id != s.id)) or 0)
    want = s.stars * RENOWN_PER_STAR + (RENOWN_COMPLETE if s.units > 0 else 0)
    gained = max(0, min(want, RENOWN_DAILY_CAP - prior))
    held_before = (await bell_tokens(db, player))["held"]
    award = await renown_svc.award(db, world, player, gained, "rush")
    bell_token = None
    if award.get("rank_up"):
        # A new rank rings the bell once more. The key keeps it to one token
        # whether the renown service has already granted this milestone
        # (services/renown.py does, with the same key) or not.
        await grant_bell_token(db, world, player, "rank_up",
                               key=f"rank:{award['rank_up']['to']['id']}")
        await db.flush()
        held_now = (await bell_tokens(db, player))["held"]
        if held_now > held_before:
            bell_token = {"granted": held_now - held_before, "tokens": held_now,
                          "cap": BELL_TOKEN_CAP, "reason": "rank_up"}
    s.renown = gained
    s.status = "finished"
    s.finished_at = _now()
    s.reason = VOID if void else reason
    s.current = None
    walked_by_good: dict[str, int] = {}
    for r in s.results:
        if r["outcome"] == "walked":
            walked_by_good[r["good_id"]] = walked_by_good.get(r["good_id"], 0) + 1
    for good, n in sorted(walked_by_good.items()):
        await emit(db, world, "shop_walkout",
                   {"good": good, "qty": n, "price": final_tags.get(good, 0), "via": "rush"},
                   actor=player.id)
    regulars = await _remember(db, world, player, s)
    prev = await db.scalar(
        select(RushSession).where(
            RushSession.world_id == world.id, RushSession.player_id == player.id,
            RushSession.id != s.id, RushSession.question.is_not(None))
        .order_by(RushSession.created_at.desc()).limit(1))
    avoid = (prev.question or {}).get("shape") if prev is not None else None
    # The generator checks its own inputs and returns None when this rush
    # cannot honestly illustrate anything (services/rush_questions.py).
    question = (None if void else
                rq.build_question(facts, s.seed, str(s.id)[:8], avoid=avoid, grand=grand_now,
                                  week=int(world.current_week or 1)))
    s.question = question
    by_i = {c["i"]: c for c in s.customers}
    tally = _tally(s, facts)
    market = _market_compare(s, facts)
    grand = bool((s.context or {}).get("grand"))
    today = await _today(db, world, player)
    first_day = await _first_rush_day(db, world, player)
    held = (await bell_tokens(db, player))["held"]
    a = _allowance(player, today, first_day, world.world_day, held)
    cust_rows = []
    for r, f in zip(s.results, facts["customers"]):
        c = by_i[r["i"]]
        unit = (r["paid"] // max(1, r["qty"])) if r["outcome"] == "bought" and r["qty"] else 0
        cust_rows.append({
            "i": r["i"], "name": c["name"], "portrait": c["portrait"], "type": c["type"],
            "good_id": r["good_id"], "qty": c["qty"], "budget": f["budget"],
            "outcome": r["outcome"], "paid": r["paid"],
            "sold_qty": f["sold_qty"], "unit": unit,
            # a push that landed past the purse left no room (never negative)
            "room": max(0, f["budget"] - unit) if r["outcome"] == "bought" else None,
            "ask": r.get("ask"), "push": r.get("push"), "upsell": r.get("upsell"),
            # pushfix: the most an ask over the tag could have got from them
            # (their purse times their give), shown once the rush is over
            "reach": r.get("reach") if r.get("push") else None,
            "returning": bool(c.get("returning")), "touchy": bool(c.get("touchy")),
            "tells": r.get("tells") or []})
    s.reveal = {
        "session_id": str(s.id), "revenue": s.revenue, "units": s.units, "walked": s.walked,
        "stars": s.stars, "best_streak": s.best_streak, "tips": s.tips, "reason": reason,
        "renown": {"gained": gained, "total": award["renown"], "rank": award["rank"],
                   "rank_up": award["rank_up"]},
        "customers": cust_rows,
        "curves": await _with_suggestions(
            db, world, player, s,
            _curves(facts, final_tags, {
                g: {**q, "unit": ((((s.context or {}).get("live") or {}).get(g) or {})
                                  .get("market_pays") or q.get("unit"))}
                for g, q in ((s.context or {}).get("market") or {}).items()}),
            listing_rows),
        "pushes": tally["pushes"], "upsells": tally["upsells"],
        "surplus_left": tally["surplus_left"],
        "market": market,
        "regulars": regulars,
        "grand_opening": grand,
        "encore": bool(a["free_left"] > 0),
        "bell_token": bell_token,
        "unmet": facts["unmet"],
        # Stage 5
        "void": void,
        "void_line": ("You stepped away, and the doors are still open. Your grand opening "
                      "is waiting whenever you are ready." if void else None),
        "consignment": consignment,
        "levy": _levy_block(s),
        "closing_customers": sum(1 for c in s.customers if c.get("closing")),
    }
    await emit(db, world, "rush_finished",
               {"session": str(s.id), "revenue": s.revenue, "units": s.units, "stars": s.stars,
                "best_streak": s.best_streak, "tips": s.tips, "renown": gained,
                "reason": reason, "pushes": tally["pushes"]["landed"], "grand": grand},
               actor=player.id)
    player.last_active_day = world.world_day
    return public_reveal(s)


def _levy_block(s: RushSession) -> dict | None:
    """What the Crown took of this rush's sales, by good (None when nothing
    sold was taxed)."""
    total = int((s.context or {}).get("levy") or 0)
    if total <= 0:
        return None
    per: dict[str, int] = {}
    for r in s.results or []:
        if int(r.get("levy") or 0) > 0 and int(r.get("qty") or 0) > 0:
            per[r["good_id"]] = int(r["levy"]) // int(r["qty"])
    return {"coins": total, "per_unit": per,
            "line": f"{total:,} coppers of these sales went to the Crown's levy."}


async def _with_suggestions(db: AsyncSession, world: World, player: Player, s: RushSession,
                            curves: dict, listing_rows: list[ShopListing]) -> dict:
    """Add `suggest_next` to each good's curve: TODAY's one recommendation
    (shops.day_tag), unchanged by the rush just played. The reveal issues no
    new tag: tomorrow's will take this crowd into account."""
    from .shops import suggest_for

    try:
        tips = await suggest_for(db, world, player, {g: 1 for g in curves})
    except Exception:  # noqa: BLE001 - a hint, never a reason to lose the reveal
        tips = {}
    for g, cv in curves.items():
        cv["suggest_next"] = tips.get(g)
        cv["tomorrow_line"] = "Tomorrow's tag will take this crowd into account."
    return curves


def public_question(s: RushSession) -> dict | None:
    q = s.question
    if not q:
        return None
    return {"id": q["id"], "lo_id": q["lo_id"], "shape": q["shape"], "prompt": q["prompt"],
            "choices": q["choices"], "context": q["context"]}


def _marked(q: dict, choice: int) -> dict:
    """What Pip says about a pick: the key, the explanation, and the note on
    the option they tapped (BANK_API `why_wrong`: null when right, and null
    on a question stored before the notes existed)."""
    correct = choice == q["answer"]
    notes = q.get("why_wrong") or []
    why = None if correct else ((notes[choice] if 0 <= choice < len(notes) else "") or None)
    feedback = q["explanation"]
    if not correct:
        right = q["choices"][q["answer"]]
        feedback = ("Not quite. " + (why + " " if why else "")
                    + f'The answer: "{right}". ' + q["explanation"])
    return {"correct": correct, "correct_index": q["answer"], "explanation": q["explanation"],
            "why_wrong": why, "feedback": feedback}


def public_reveal(s: RushSession) -> dict:
    out = dict(s.reveal or {})
    out["question"] = public_question(s)
    # Once answered, the key and Pip's note ride along, so a reveal reopened on
    # another device can show them. Never before: the answer is one-shot.
    out["answered"] = (None if s.answer_choice is None or not s.question else
                       {"choice": s.answer_choice, **_marked(s.question, int(s.answer_choice))})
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
    marked = _marked(q, choice)
    correct = marked["correct"]
    s.answer_choice = choice
    s.answer_correct = correct
    mastery = await record_evidence(db, world, player, q["lo_id"], 100 if correct else 0,
                                    "shop_rush", q["id"])
    player.last_active_day = world.world_day
    return {**marked, "lo_id": q["lo_id"], "mastery": mastery}


# -- what Pip knows about the last rush --------------------------------------------------

def describe_reveal(s: RushSession, today: int | None = None) -> dict:
    """The last rush as Pip may talk about it: only numbers that are on the
    reveal card, so chat can never contradict it. Finished sessions only (an
    open rush's budgets are still hidden, from Pip too)."""
    reveal = s.reveal or {}
    names = {g: T.GOODS[g].name.lower() for g in T.GOODS}
    when = f"day {s.world_day}" + (", today" if today is not None and s.world_day == today else "")
    bits = [f"Last rush ({when}): {s.revenue} coppers from {s.units} units"
            + (f" plus {s.tips} in tips" if s.tips else "")
            + f", {s.stars} stars, {s.walked} walked out."]
    goods = []
    for good, cv in sorted((reveal.get("curves") or {}).items()):
        sweet = cv.get("sweet_spot") or {}
        row = {"good_id": good, "tag": cv.get("your_tag"), "took": cv.get("your_revenue"),
               "customers": len(cv.get("budgets") or []),
               "best_tag": sweet.get("price"), "best_take": sweet.get("revenue"),
               "beat_single_tag": bool(cv.get("beat_single_tag"))}
        goods.append(row)
        if row["customers"] and row["tag"]:
            line = (f"{names.get(good, good).capitalize()}: tagged {row['tag']}, took "
                    f"{row['took']} from {row['customers']} customers met.")
            if row["best_tag"] and row["best_take"]:
                if row["beat_single_tag"]:
                    line += (f" The card says the best single tag for those customers was "
                             f"{row['best_tag']}, for {row['best_take']}: by pushing, matching "
                             "and haggling customer by customer the shop took more than any "
                             "one tag could.")
                elif row["best_tag"] == row["tag"]:
                    line += " The card says that tag was the best single tag for those customers."
                else:
                    line += (f" The card says one tag of {row['best_tag']} for everyone would "
                             f"have taken {row['best_take']} from the same customers.")
            bits.append(line)
    pushes = reveal.get("pushes") or {}
    if pushes.get("tried"):
        bits.append(f"Pushes: {pushes['tried']} tried, {pushes['landed']} landed for "
                    f"{pushes['extra']} extra coppers, {pushes['missed']} missed, "
                    f"{pushes['walked']} walked out over it.")
    ups = reveal.get("upsells") or {}
    if ups.get("tried"):
        bits.append(f"Two-for-less offers: {ups['tried']} made, {ups['took']} taken.")
    market = reveal.get("market") or {}
    if market.get("would_pay"):
        bits.append(f"The Market would have paid {market['would_pay']} for the units sold "
                    f"(the shop took {market['took']}).")
    q = s.question or {}
    if q:
        state = ("not answered yet" if s.answer_choice is None else
                 "answered correctly" if s.answer_correct else "answered wrongly")
        bits.append(f"Pip's question after it was about {q.get('lo_id')}: {state}.")
    return {"day": s.world_day, "revenue": s.revenue, "units": s.units, "stars": s.stars,
            "walked": s.walked, "tips": s.tips, "goods": goods,
            "pushes": pushes or None, "market": market or None, "text": " ".join(bits)}


async def pip_summary(db: AsyncSession, world: World, player: Player) -> dict | None:
    """The newest FINISHED rush, described for Pip's context (a pure read)."""
    s = await db.scalar(
        select(RushSession).where(RushSession.world_id == world.id,
                                  RushSession.player_id == player.id,
                                  RushSession.status == "finished")
        .order_by(RushSession.world_day.desc(), RushSession.ordinal.desc()).limit(1))
    return describe_reveal(s, world.world_day) if s is not None else None
