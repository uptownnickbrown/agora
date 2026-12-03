"""The town's clock and news, and the Dawn Report.

Two jobs live here, both strictly read-only:

1. What the shell needs to dress the town: seconds until the nightly close,
   which repaint to show (festival, drought, smog, tournament), the Crier's
   lead headline, the active conditions, and the next PUBLIC beat to tease.
2. `report`: everything that happened to one merchant at the last close,
   rebuilt from econ_events, trades, orders, price_snapshots,
   player_day_stats, crier_posts and achievements. The close itself knows
   nothing about this module.

Events the economy slice is adding (named fills, idle facilities, shop
walk-outs, meals) are read when present and quietly skipped when absent.
"""
from __future__ import annotations

import re
import uuid
from datetime import datetime, timedelta, timezone

from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from .. import template as T
from ..models import (
    CrierPost,
    DbOrder,
    DbTrade,
    EconEvent,
    Facility,
    Intervention,
    Inventory,
    Player,
    PlayerAchievement,
    PlayerDayStat,
    PriceSnapshot,
    ScheduledEvent,
    ShopListing,
    Streak,
    Team,
    World,
)
from . import errands as errands_svc
from . import forecast as forecast_svc
from . import faces
from . import profile as profile_svc
from . import renown as renown_svc
from .common import GameError

# The worker's cron (worker.WorkerSettings): the nightly close runs at 04:59 UTC.
CLOSE_HOUR_UTC = 4
CLOSE_MINUTE_UTC = 59
LIVE_STATES = ("onboarding", "active", "tournament")

SMOG_VARIANT_FLOOR = 80     # smog level at which the town repaints gray
MAX_ROWS = 12               # cap for sale / purchase lists in the report
MAX_MOVERS = 8
MAX_NAMES = 3


def dev_enabled() -> bool:
    """Whether to tell the shell to draw the dev drawer: the playtest kit's
    own switch (config.dev_tools_enabled), so the drawer never appears on a
    server where every /dev route would answer 404."""
    from ..config import dev_tools_enabled

    return dev_tools_enabled()


# -- the clock -----------------------------------------------------------------

def next_close_at(world: World, now: datetime | None = None) -> datetime | None:
    """When the worker will next close this world, or None if it never will
    (ended worlds, demo candidates mid-seed)."""
    config = world.config or {}
    if world.state not in LIVE_STATES or config.get("demo_candidate"):
        return None
    now = now or datetime.now(timezone.utc)
    close = now.replace(hour=CLOSE_HOUR_UTC, minute=CLOSE_MINUTE_UTC,
                        second=0, microsecond=0)
    if now >= close:
        close += timedelta(days=1)
    # The cron skips a world that was already closed that calendar day (a
    # manual close stamps the same date), so its turn comes a day later.
    if config.get("last_close_date") == close.date().isoformat():
        close += timedelta(days=1)
    return close


def secs_to_close(world: World, now: datetime | None = None) -> int | None:
    now = now or datetime.now(timezone.utc)
    close = next_close_at(world, now)
    return None if close is None else max(0, int((close - now).total_seconds()))


# -- art for a headline (ported from frontend/src/town.tsx eventArt) ----------------

_ART_RULES: tuple[tuple[re.Pattern, str], ...] = tuple(
    (re.compile(pattern), slot) for pattern, slot in (
        # First: a Market Wars headline names houses ("House Lantern leads"),
        # and must not be painted as the Lantern Festival.
        (r"tournament|market wars|\bwars?\b", "events/market_wars"),
        (r"festival|lantern", "events/festival"),
        (r"drought|withers|blight", "events/drought"),
        (r"decree|ceiling|crown.*(price|bread)|repeal", "events/decree"),
        (r"traveling merchant|caravan", "events/merchant"),
        (r"charter", "events/charter"),
        (r"licen[sc]e|auction", "events/auction"),
        (r"smog|gray skies|soot|levy", "events/gray_skies"),
        (r"fishery|quota|fish", "events/fishery_collapse"),
    )
)
_FESTIVAL_RE = re.compile(r"festival|lantern|revel|feast|\bfair\b", re.I)
_REPORT_PREFIX_RE = re.compile(r"^Day \d+ Market Close:\s*")


def event_art(title: str | None) -> str | None:
    """The painted event slot a headline maps to, or None."""
    t = (title or "").lower()
    for pattern, slot in _ART_RULES:
        if pattern.search(t):
            return slot
    return None


# -- headline --------------------------------------------------------------------

_KIND_ORDER = {"event": 0, "news": 1, "market_report": 2}
# Within one edition and kind, the bigger story leads. (Posts written by one
# close share a timestamp, so "newest" alone cannot break the tie.)
_ART_ORDER = ("events/market_wars", "events/festival", "events/drought",
              "events/decree", "events/auction", "events/gray_skies",
              "events/fishery_collapse", "events/merchant", "events/charter")


def _lead_key(post: CrierPost) -> tuple:
    art = event_art(post.title)
    return (_KIND_ORDER.get(post.kind, 1),
            _ART_ORDER.index(art) if art in _ART_ORDER else len(_ART_ORDER))


def _post_view(post: CrierPost, with_body: bool = False) -> dict:
    title = post.title
    if post.kind == "market_report":
        title = _REPORT_PREFIX_RE.sub("", title) or title
    out = {"title": title, "kind": post.kind, "day": post.world_day,
           "art": event_art(post.title)}
    if with_body:
        out["body"] = post.body
    return out


async def headline(db: AsyncSession, world: World, day: int | None = None,
                   with_body: bool = False) -> dict | None:
    """The Crier's lead story: on the newest edition (or the edition of
    `day`), an event beats news beats the market report, and a story with a
    painting beats one without."""
    q = select(CrierPost).where(CrierPost.world_id == world.id)
    if day is not None:
        q = q.where(CrierPost.world_day == day)
    posts = (
        await db.scalars(q.order_by(CrierPost.world_day.desc(),
                                    CrierPost.created_at.desc()).limit(12))
    ).all()
    if not posts:
        return None
    newest = posts[0].world_day
    edition = [p for p in posts if p.world_day == newest]
    # Stable: sorted() keeps the newest-first order among equals.
    lead = sorted(edition, key=_lead_key)[0]
    return _post_view(lead, with_body)


async def crier_posts(db: AsyncSession, world: World) -> int:
    return await db.scalar(
        select(func.count()).select_from(CrierPost).where(
            CrierPost.world_id == world.id)
    ) or 0


async def crier_unread(db: AsyncSession, world: World, player: Player) -> int:
    """Editions printed since this player last opened the paper (one paper is
    one unread thing, however many items it carries)."""
    from . import crier as crier_svc   # late: crier imports this module

    return await crier_svc.unread(db, world, player)


# -- active conditions and the town repaint ---------------------------------------

def _first_sentence(text: str | None) -> str:
    text = (text or "").strip()
    for sep in ("! ", ". "):
        if sep in text:
            return text.split(sep, 1)[0] + sep.strip()
    return text


def _short_copy(text: str | None, limit: int = 90) -> str:
    """A Crier line as a card title: all of it if it is short, else its
    first sentence."""
    text = (text or "").strip()
    return text if len(text) <= limit else _first_sentence(text)


def _good_name(good_id: str | None) -> str:
    good = T.GOODS.get(good_id or "")
    return good.name.lower() if good else str(good_id or "goods")


async def conditions(db: AsyncSession, world: World) -> list[dict]:
    """What is in force in the world right now, newest first. Each entry:
    {"kind","title","goods","since_day","until_day","art"}. Built from the
    intervention log, the rule books and the world state; never from beats
    that have not fired yet."""
    today = world.world_day
    out: list[dict] = []

    if world.state == "tournament":
        end = await db.scalar(
            select(func.min(ScheduledEvent.world_day)).where(
                ScheduledEvent.world_id == world.id,
                ScheduledEvent.kind == "tournament_end",
                ~ScheduledEvent.executed)
        )
        out.append({"kind": "tournament", "title": "The Market Wars are on",
                    "goods": [], "since_day": None, "until_day": end,
                    "art": "events/market_wars"})

    shocks = (
        await db.scalars(
            select(Intervention).where(
                Intervention.world_id == world.id,
                Intervention.kind.in_(("demand_shock", "supply_shock")),
                Intervention.world_day >= today - 30)
            .order_by(Intervention.world_day.desc(), Intervention.created_at.desc())
        )
    ).all()
    for iv in shocks:
        params = iv.params or {}
        try:
            days = int(params.get("days", 3))
        except (TypeError, ValueError):
            days = 3
        if not (iv.world_day <= today < iv.world_day + days):
            continue
        copy = iv.crier_copy or ""
        if iv.kind == "demand_shock":
            goods = list(params.get("goods") or [params.get("good")])
            hot = float(params.get("price_mult", 1.5) or 1.0) >= 1.0
            kind = ("festival" if hot and _FESTIVAL_RE.search(copy)
                    else "boom" if hot else "slump")
        else:
            goods = [params.get("good")]
            scarce = float(params.get("qty_mult", 0.5) or 1.0) < 1.0
            kind = "drought" if scarce else "glut"
        out.append({"kind": kind, "title": _short_copy(copy),
                    "goods": [g for g in goods if g],
                    "since_day": iv.world_day,
                    "until_day": iv.world_day + days - 1,
                    "art": event_art(copy) or (
                        "events/festival" if kind == "festival"
                        else "events/drought" if kind == "drought" else None)})

    rules = world.market_rules or {}
    for good, price in (rules.get("ceilings") or {}).items():
        out.append({"kind": "ceiling", "goods": [good], "since_day": None,
                    "until_day": None, "art": "events/decree", "price": price,
                    "title": f"By decree, {_good_name(good)} may not sell "
                             f"above {price} coppers"})
    for good, price in (rules.get("floors") or {}).items():
        out.append({"kind": "floor", "goods": [good], "since_day": None,
                    "until_day": None, "art": "events/decree", "price": price,
                    "title": f"The Crown guarantees {_good_name(good)} at "
                             f"{price} coppers or more"})
    for good, per_unit in (rules.get("taxes") or {}).items():
        out.append({"kind": "tax", "goods": [good], "since_day": None,
                    "until_day": None, "art": None, "per_unit": per_unit,
                    "title": f"A levy of {per_unit} coppers on every "
                             f"{_good_name(good)} sold"})
    for good, per_unit in (rules.get("subsidies") or {}).items():
        out.append({"kind": "subsidy", "goods": [good], "since_day": None,
                    "until_day": None, "art": None, "per_unit": per_unit,
                    "title": f"The Crown adds {per_unit} coppers to every "
                             f"{_good_name(good)} sold"})
    if rules.get("smog_tax_per_unit"):
        per_unit = rules["smog_tax_per_unit"]
        out.append({"kind": "soot_levy", "goods": [], "since_day": None,
                    "until_day": None, "art": "events/gray_skies",
                    "per_unit": per_unit,
                    "title": f"A soot levy of {per_unit} coppers per measure of smoke"})
    fishing = world.fishing_rules or {}
    if fishing.get("closed"):
        out.append({"kind": "fishery_closed", "goods": ["fish"], "since_day": None,
                    "until_day": None, "art": "events/fishery_collapse",
                    "title": "The fishery is closed until the stocks recover"})
    elif fishing.get("quota") is not None:
        out.append({"kind": "fishing_quota", "goods": ["fish"], "since_day": None,
                    "until_day": None, "art": "events/fishery_collapse",
                    "quota": fishing["quota"],
                    "title": f"Fishing quota: {fishing['quota']} fish per "
                             "merchant per day"})
    # Smog only accumulates from week 6, so the level alone is the test.
    if (world.smog or 0) >= SMOG_VARIANT_FLOOR:
        out.append({"kind": "smog", "goods": [], "since_day": None,
                    "until_day": None, "art": "events/gray_skies",
                    "level": world.smog,
                    "title": "Gray skies hang over the district"})
    # The town project, once lit (services/project.py writes the perks into
    # World.config at the lighting, so this costs no query).
    town = (world.config or {}).get("town_perks") or {}
    if town.get("source") == "lighthouse":
        out.append({"kind": "lighthouse", "goods": [], "since_day": None,
                    "until_day": None, "art": None,
                    "effort": int(town.get("effort") or 0),
                    "title": "The lighthouse is lit"})
    return out


_VARIANT_PRIORITY = ("tournament", "festival", "drought", "smog")


def variant_of(active: list[dict]) -> str | None:
    """Which town repaint to show: "festival" | "drought" | "smog" |
    "tournament" | None. One at a time, rarest first."""
    kinds = {c["kind"] for c in active}
    for variant in _VARIANT_PRIORITY:
        if variant in kinds:
            return variant
    return None


# -- the teaser: the next beat the town already knows about -----------------------

def _when(in_days: int) -> str:
    if in_days <= 0:
        return "today"
    if in_days == 1:
        return "tomorrow"
    return f"in {in_days} days"


def _tonight(in_nights: int) -> str:
    if in_nights <= 0:
        return "tonight"
    if in_nights == 1:
        return "tomorrow night"
    return f"in {in_nights} days"


async def teaser(db: AsyncSession, world: World) -> dict | None:
    """The next PUBLIC beat, or None. A beat is public only if the town has
    been told: a festival the Crier announced, an auction that is open, a
    tournament under way, a beat flagged `public` in its params, or (under
    calendar pacing) next week's arrivals. Secret beats are never returned."""
    today = world.world_day
    pending = (
        await db.scalars(
            select(ScheduledEvent).where(
                ScheduledEvent.world_id == world.id,
                ~ScheduledEvent.executed,
                ScheduledEvent.world_day >= today,
                ScheduledEvent.world_day <= today + 10)
            .order_by(ScheduledEvent.world_day)
        )
    ).all()
    candidates: list[tuple[int, int, dict]] = []   # (in_days, priority, teaser)

    festival_announced = None
    if any(_FESTIVAL_RE.search(str((e.params or {}).get("headline", "")))
           for e in pending):
        festival_announced = await db.scalar(
            select(func.count()).select_from(CrierPost).where(
                CrierPost.world_id == world.id,
                CrierPost.world_day >= today - 14,
                or_(func.lower(CrierPost.title).like("%festival%"),
                    func.lower(CrierPost.title).like("%lantern%")))
        )

    for e in pending:
        params = e.params or {}
        head = str(params.get("headline") or params.get("title") or "")
        nights = e.world_day - today          # it fires at the close of that day
        if params.get("public"):
            candidates.append((nights + 1, 0, {
                "kind": e.kind, "day": e.world_day + 1, "in_days": nights + 1,
                "title": str(params.get("teaser") or _first_sentence(head)),
                "detail": "", "art": event_art(head)}))
        elif (e.kind == "demand_shock" and festival_announced
              and _FESTIVAL_RE.search(head)):
            goods = " and ".join(_good_name(g) for g in (params.get("goods") or []))
            candidates.append((nights + 1, 1, {
                "kind": "festival", "day": e.world_day + 1, "in_days": nights + 1,
                "title": f"The Lantern Festival opens {_when(nights + 1)}",
                "detail": (f"Revelers will want {goods}. Stock up before they do."
                           if goods else "The town will be in a spending mood."),
                "art": "events/festival"}))
        elif e.kind == "license_auction_close":
            good = _good_name(params.get("good"))
            candidates.append((nights, 2, {
                "kind": "auction", "day": e.world_day, "in_days": nights,
                "title": f"Sealed bids for the {good} licences close "
                         f"{_tonight(nights)}",
                "detail": f"{params.get('licenses', 'A few')} licences, "
                          "highest bids win. Bid at the Guild Hall.",
                "art": "events/auction"}))
        elif e.kind == "tournament_end" and world.state == "tournament":
            candidates.append((nights, 3, {
                "kind": "tournament", "day": e.world_day, "in_days": nights,
                "title": f"The Market Wars end {_tonight(nights)}",
                "detail": "Renown, rush stars, errands, forecasts and fish put back "
                          "all score for your house. Coppers do not.",
                "art": "events/market_wars"}))

    # The town project (services/project.py): public from its announcement.
    from . import project as project_svc

    proj = await project_svc.current(db, world)
    if proj is not None and proj.state == "open" and today <= proj.deadline_day:
        nights = proj.deadline_day - today
        left = max(0, proj.target - proj.raised)
        candidates.append((nights, 3, {
            "kind": "project", "day": proj.deadline_day, "in_days": nights,
            "title": f"The lighthouse fund closes {_tonight(nights)}",
            "detail": f"{left} coppers still to find. Everyone gets the light, "
                      "whoever pays for it.",
            "art": None}))
    elif proj is not None and proj.state == "funded":
        light_day = int((proj.params or {}).get("light_day") or today)
        nights = max(0, light_day - today)
        candidates.append((nights, 3, {
            "kind": "project", "day": light_day, "in_days": nights,
            "title": f"The lighthouse will be lit {_tonight(nights)}",
            "detail": "The fund is full. The light will shine on every shop alike.",
            "art": None}))

    if (world.config or {}).get("pacing") == "calendar" and world.current_week < 7 \
            and world.state in LIVE_STATES:
        days_left = T.DAYS_PER_WEEK - (today % T.DAYS_PER_WEEK)
        if days_left <= 2:
            nxt = world.current_week + 1
            arriving = [g.name.lower() for g in T.GOODS.values() if g.unlock_week == nxt]
            detail = ("New to market: " + ", ".join(arriving[:4]) + "."
                      if arriving else "New rules and new chances.")
            candidates.append((days_left, 4, {
                "kind": "new_week", "day": today + days_left, "in_days": days_left,
                "title": f"Week {nxt} opens {_when(days_left)}",
                "detail": detail, "art": None}))

    if not candidates:
        return None
    candidates.sort(key=lambda c: (c[0], c[1]))
    return candidates[0][2]


async def ended_conditions(db: AsyncSession, world: World) -> list[dict]:
    """Supply and demand shocks that ended in the last two days, newest first:
    {"kind","title","goods","ended_day"}. `conditions` lists only what is in
    force now, so a client that wants to say "the rains are back" reads this
    (additive; it never feeds the variant or any trigger). A pure read."""
    today = world.world_day
    shocks = (await db.scalars(
        select(Intervention).where(
            Intervention.world_id == world.id,
            Intervention.kind.in_(("demand_shock", "supply_shock")),
            Intervention.world_day >= today - 30)
        .order_by(Intervention.world_day.desc(), Intervention.created_at.desc()))).all()
    out: list[dict] = []
    for iv in shocks:
        params = iv.params or {}
        try:
            days = int(params.get("days", 3))
        except (TypeError, ValueError):
            days = 3
        ended = iv.world_day + days            # the first day the shock is no longer in force
        if not 0 <= today - ended <= 1 or days <= 0:
            continue
        copy = iv.crier_copy or ""
        if iv.kind == "demand_shock":
            goods = list(params.get("goods") or [params.get("good")])
            hot = float(params.get("price_mult", 1.5) or 1.0) >= 1.0
            kind = "festival" if hot and _FESTIVAL_RE.search(copy) else "boom" if hot else "slump"
        else:
            goods = [params.get("good")]
            kind = "drought" if float(params.get("qty_mult", 0.5) or 1.0) < 1.0 else "glut"
        out.append({"kind": kind, "title": _short_copy(copy),
                    "goods": [g for g in goods if g], "ended_day": ended})
    return out


async def world_extras(db: AsyncSession, world: World) -> dict:
    """The world block additions for /state."""
    active = await conditions(db, world)
    return {
        "secs_to_close": secs_to_close(world),
        "dev": dev_enabled(),
        "variant": variant_of(active),
        "headline": await headline(db, world),
        "conditions": active,
        "ended_conditions": await ended_conditions(db, world),
        # Stage 5: the nights left in the term and what each works returns in them.
        "term": _term(world),
    }


def _term(world: World) -> dict:
    from . import production as production_svc     # late: production imports the market

    return production_svc.term_view(world)


# -- the Dawn Report ---------------------------------------------------------------

def latest_closed_day(world: World) -> int | None:
    return world.world_day - 1 if world.world_day > 0 else None


async def dawn_pending(db: AsyncSession, world: World, player: Player) -> dict:
    """{"day","pending"} for /state: is there a closed day this merchant lived
    through and has not watched yet?"""
    day = latest_closed_day(world)
    if day is None:
        return {"day": None, "pending": False}
    seen = player.dawn_seen_day if player.dawn_seen_day is not None else -1
    if seen >= day:
        return {"day": day, "pending": False}
    was_there = await db.scalar(
        select(func.count()).select_from(PlayerDayStat).where(
            PlayerDayStat.player_id == player.id, PlayerDayStat.world_day == day)
    )
    return {"day": day, "pending": bool(was_there)}


async def mark_seen(db: AsyncSession, world: World, player: Player,
                    day: int | None = None) -> int:
    latest = latest_closed_day(world)
    if latest is None:
        return player.dawn_seen_day if player.dawn_seen_day is not None else -1
    day = latest if day is None else max(0, min(day, latest))
    current = player.dawn_seen_day if player.dawn_seen_day is not None else -1
    if day > current:
        player.dawn_seen_day = day
    return player.dawn_seen_day


def _facility_name(kind: str) -> str:
    fdef = T.FACILITIES.get(kind)
    return fdef.name if fdef else kind.replace("_", " ").title()


def _merge(rows: list[dict], keys: tuple[str, ...]) -> list[dict]:
    """Collapse rows that share `keys`, summing qty and coins."""
    merged: dict[tuple, dict] = {}
    for r in rows:
        k = tuple(r.get(key) for key in keys)
        if k in merged:
            merged[k]["qty"] += r["qty"]
            merged[k]["coins"] += r["coins"]
        else:
            merged[k] = dict(r)
    return sorted(merged.values(), key=lambda r: (-r["coins"], r["good"]))


def _capped(rows: list[dict]) -> tuple[list[dict], int]:
    return rows[:MAX_ROWS], max(0, len(rows) - MAX_ROWS)


async def _events(db: AsyncSession, world: World, player: Player, day: int,
                  kinds: tuple[str, ...]) -> list[tuple[str, dict]]:
    rows = (
        await db.execute(
            select(EconEvent.kind, EconEvent.payload).where(
                EconEvent.world_id == world.id,
                EconEvent.actor_player_id == player.id,
                EconEvent.world_day == day,
                EconEvent.kind.in_(kinds))
            .order_by(EconEvent.id)
        )
    ).all()
    return [(kind, payload or {}) for kind, payload in rows]


_IDLE_KINDS = ("facility_idle", "production_idle", "idle")
_WALKOUT_KINDS = ("shop_walkout", "shop_walkaway", "shop_turned_away")
_IDLE_COPY = {
    "no_inputs": "sat idle with nothing to work on",
    "no_coins": "could not cover its upkeep",
    "smog": "choked on the smog",
    "idle": "sat idle",
}


def _idle_reason(payload: dict) -> str:
    reason = str(payload.get("reason") or "idle")
    if reason in ("inputs", "no_input", "missing_inputs"):
        return "no_inputs"
    if reason in ("coins", "upkeep", "no_upkeep", "unaffordable"):
        return "no_coins"
    return reason


def _idle_row(kind: str, reason: str) -> dict:
    """One idle works: a reason code, a line of copy, and (when it starved)
    what one unit of output needs, for the UI to draw."""
    fdef = T.FACILITIES.get(kind)
    detail = _IDLE_COPY.get(reason, _IDLE_COPY["idle"])
    needs: dict[str, int] = {}
    if reason == "no_inputs" and fdef is not None:
        recipe = T.RECIPES.get(fdef.output)
        if recipe:
            needs = dict(recipe.inputs)
            detail = "sat idle for want of " + " and ".join(
                _good_name(g) for g in needs)
    return {"facility": kind, "name": _facility_name(kind), "reason": reason,
            "needs": needs,
            "detail": f"Your {_facility_name(kind)} {detail}."}


async def _till(db: AsyncSession, world: World, player: Player, day: int) -> dict:
    sales, walked, saw_walkout = [], 0, False
    bare, to_rival = 0, 0
    rush = {"total": 0, "units": 0, "tips": 0, "supplier": 0, "supplier_name": None}
    levy = {"coins": 0, "rush": 0}
    for kind, p in await _events(db, world, player, day,
                                 ("shop_sale", *_WALKOUT_KINDS)):
        if kind == "shop_sale":
            qty, price = int(p.get("qty") or 0), int(p.get("price") or 0)
            # The Crown's levy on a taxed good: `coins` is what the night's
            # sales paid (it is why the purse rose by less than `total`),
            # `rush` what yesterday's rush already paid at the counter.
            levy["rush" if p.get("via") == "rush" else "coins"] += int(p.get("tax") or 0)
            if p.get("via") == "rush":
                # Rush money was banked on the spot, yesterday, and the player
                # watched it land: the morning till is what sold AFTER they
                # left, so it never counts the same coppers twice.
                rush["total"] += qty * price
                rush["units"] += qty
                rush["tips"] += int(p.get("tip") or 0)
                # a consignment crate's wholesale, paid to its supplier as it
                # sold: never the shop's takings (trust round, directive 5)
                rush["supplier"] += int(p.get("supplier_cut") or 0)
            elif qty > 0:
                sales.append({"good": p.get("good"), "qty": qty, "price": price,
                              "coins": qty * price})
            if "turned_away" in p:
                saw_walkout = True
                walked += int(p.get("turned_away") or 0)       # the tag was over their budget
                bare += int(p.get("sold_out") or 0)            # could pay; the shelf was empty
                to_rival += int(p.get("lost_to_rival") or 0)   # could pay; a neighbour looked cheaper
        else:
            saw_walkout = True
            walked += int(p.get("qty") or 1)
    rows = _merge(sales, ("good", "price"))
    from .shopfront import rent_line   # late: shopfront imports the rush

    if rush["supplier"]:
        for _k, p in await _events(db, world, player, day, ("consignment_settled",)):
            rush["supplier_name"] = p.get("supplier") or rush["supplier_name"]
    rush["kept"] = rush["total"] - rush["supplier"]
    overnight = sum(r["coins"] for r in rows)
    return {"sales": rows, "total": overnight,
            # THE one takings figure for the day (the rush's own part net of a
            # crate's supplier share, plus the overnight shelf): the same base
            # the landlord's share is billed on (shopfront.takings_by_day)
            "takings": rush["kept"] + overnight,
            "units": sum(r["qty"] for r in rows),
            # Three different mornings: `walked` found the tag too dear (price it
            # down), `turned_away` found the shelf bare (stock more), `lost_to_rival`
            # bought next door. All None when the night left no record.
            "walked": walked if saw_walkout else None,
            "turned_away": bare if saw_walkout else None,
            "lost_to_rival": to_rival if saw_walkout else None,
            # already in the purse before the close (shown for the record only)
            "rush": rush,
            # what the Crown's levy took of shop sales (None when nothing was taxed)
            "levy": levy if (levy["coins"] or levy["rush"]) else None,
            # the fixed cost of the shop, taken at the close (None: no rent that night)
            "rent": await rent_line(db, world, player, day)}


async def _ledger(db: AsyncSession, world: World, player: Player, day: int, till: dict,
                  works: dict, stalls: dict, purchases: dict,
                  coins_at_close: int | None) -> dict:
    """THE night's ledger (numbers round, directive 2): one line per source,
    each at most once, and a net that equals the purse after the close minus
    the purse after the close before. The dawn prints it and computes nothing.
    {"lines": [{"key", "label", "amount"}], "net", "purse_before",
    "purse_after"}. `other` is everything the named lines do not cover
    (Market buys and open orders, errands, kit, the Ring, the Caravan...)."""
    rush, levy, rent = till["rush"], till.get("levy") or {}, till.get("rent")
    # what the crate's supplier was paid in all: taken sale by sale, plus any
    # balance settled when the crate went back (the settled event's `paid`)
    settled = [int(p.get("paid") or 0)
               for _k, p in await _events(db, world, player, day, ("consignment_settled",))]
    supplier = sum(settled) if settled else int(rush.get("supplier") or 0)
    lines: list[dict] = []

    def add(key: str, label: str, amount: int) -> None:
        if amount:
            lines.append({"key": key, "label": label, "amount": int(amount)})

    add("rush", "Sales over the counter in your rush", int(rush.get("total") or 0))
    add("tips", "Tips, on top of those sales (no rent on tips)", int(rush.get("tips") or 0))
    if supplier:
        who = rush.get("supplier_name") or "The supplier"
        add("supplier", f"{who}'s share of the crate", -supplier)
    add("overnight", "Overnight shoppers", int(till.get("total") or 0))
    add("market_sold", "Sold at the Market", int(stalls.get("total") or 0))
    add("market_bought", "Bought at the Market", -int(purchases.get("total") or 0))
    add("levy", "The Crown's levy on those sales",
        -(int(levy.get("coins") or 0) + int(levy.get("rush") or 0)))
    if rent:
        add("rent", rent.get("line") or "Rent", -int(rent.get("coins") or 0))
    up, wages = int(works.get("upkeep_only") or 0), int(works.get("wages") or 0)
    if up + wages == int(works.get("upkeep") or 0):
        add("upkeep", "Upkeep at your works (owed whether they run or not)", -up)
        add("wages", "Wages at your works (only when they run)", -wages)
    else:
        add("works", "Upkeep and wages at your works", -int(works.get("upkeep") or 0))
    before = None
    if day >= 1:
        before = await db.scalar(
            select(PlayerDayStat.coins).where(PlayerDayStat.player_id == player.id,
                                              PlayerDayStat.world_day == day - 1))
    after = coins_at_close
    named = sum(l["amount"] for l in lines)
    if before is not None and after is not None:
        add("other", "Everything else (errands, kit, the Ring, the Caravan, orders still open)",
            int(after) - int(before) - named)
        net = int(after) - int(before)
    else:
        net = named
    return {"lines": lines, "net": net,
            "purse_before": int(before) if before is not None else None,
            "purse_after": int(after) if after is not None else None}


async def _works(db: AsyncSession, world: World, player: Player, day: int,
                 is_latest: bool, coins_at_close: int | None) -> dict:
    produced, idle, upkeep = [], [], 0
    split = {"upkeep": 0, "wages": 0}
    ran: dict[str, int] = {}
    for kind, p in await _events(db, world, player, day,
                                 ("production", *_IDLE_KINDS)):
        fac = str(p.get("kind") or p.get("facility") or "")
        if kind == "production":
            fdef = T.FACILITIES.get(fac)
            cost = int(p.get("upkeep") or 0) + int(p.get("wages") or 0)
            upkeep += cost
            split["upkeep"] += int(p.get("upkeep") or 0)
            split["wages"] += int(p.get("wages") or 0)
            ran[fac] = ran.get(fac, 0) + 1
            produced.append({"facility": fac, "name": _facility_name(fac),
                             "good": p.get("good") or (fdef.output if fdef else None),
                             "qty": int(p.get("qty") or 0), "upkeep": cost})
        else:
            idle.append(_idle_row(fac, _idle_reason(p)))
    if not idle and is_latest:
        # No idle events in the log: infer from what the merchant owns. Only
        # safe for the day that just closed (the works list is today's).
        built_after = {}
        for _, p in await _events(db, world, player, day + 1, ("facility_built",)):
            k = str(p.get("kind") or "")
            built_after[k] = built_after.get(k, 0) + 1
        owned: dict[str, list[Facility]] = {}
        for fac in (
            await db.scalars(select(Facility).where(
                Facility.world_id == world.id, Facility.player_id == player.id,
                Facility.active))
        ).all():
            owned.setdefault(fac.kind, []).append(fac)
        for kind, facs in sorted(owned.items()):
            missing = len(facs) - built_after.get(kind, 0) - ran.get(kind, 0)
            fdef = T.FACILITIES.get(kind)
            for _ in range(max(0, missing)):
                has_inputs = fdef is not None and fdef.output in T.RECIPES
                cost = fdef.upkeep[0] if fdef else 0
                broke = coins_at_close is not None and coins_at_close < cost
                idle.append(_idle_row(
                    kind, "no_inputs" if has_inputs and not broke else "no_coins"))
    # numbers round: the shutdown lesson reads off the morning report, so the
    # cost owed run or idle (upkeep) and the cost only a run incurs (wages) are apart
    return {"produced": produced, "upkeep": upkeep, "idle": idle,
            "upkeep_only": split["upkeep"], "wages": split["wages"]}


async def _stalls(db: AsyncSession, world: World, player: Player,
                  day: int) -> tuple[dict, dict]:
    """(stalls, purchases): what sold at the Market and to whom, what came
    back unsold; and what this merchant bought and from whom."""
    trades = (
        await db.scalars(
            select(DbTrade).where(
                DbTrade.world_id == world.id, DbTrade.world_day == day,
                or_(DbTrade.seller_player_id == player.id,
                    DbTrade.buyer_player_id == player.id))
        )
    ).all()
    ids = ({t.buyer_player_id for t in trades}
           | {t.seller_player_id for t in trades}) - {player.id}
    others = {
        p.id: p for p in (
            await db.scalars(select(Player).where(Player.id.in_(ids)))
        ).all()
    } if ids else {}

    def who(pid: uuid.UUID, good: str, side: str, price: int) -> dict:
        """The face on the other side: a classmate, or the named townsperson
        or caravan seller the lane showed at that price (never the bare NPC
        account name)."""
        other = others.get(pid)
        if other is None:
            return {"name": "someone", "kind": "player", "portrait": None}
        return faces.counterparty(other, good, side, price)

    # A deal at the Auction Ring settles against the town's account, so the
    # ladder would name whoever stands at that price in the lane. The cart had
    # a host of its own: say her name.
    ring_hosts: dict[tuple, list] = {}
    for payload in (await db.scalars(
            select(EconEvent.payload).where(
                EconEvent.world_id == world.id, EconEvent.world_day == day,
                EconEvent.kind == "ring_deal", EconEvent.actor_player_id == player.id)
            .order_by(EconEvent.id))).all():
        key = (payload.get("kind"), payload.get("good"), payload.get("price"))
        ring_hosts.setdefault(key, []).append([payload.get("host"), int(payload.get("qty") or 0)])
    folk_by_name = {f.name: f for f in T.FOLK.values()}

    def ring_face(kind: str, good: str, price: int, qty: int) -> dict | None:
        for slot in ring_hosts.get((kind, good, price), []):
            if slot[1] >= qty and slot[0] in folk_by_name:
                slot[1] -= qty
                f = folk_by_name[slot[0]]
                return {"name": f.name, "kind": f.kind, "portrait": f.portrait}
        return None

    sold, bought = [], []
    for t in trades:
        if t.seller_player_id == player.id:
            by = (ring_face("sell", t.good_id, t.price, t.qty)
                  or who(t.buyer_player_id, t.good_id, "buy", t.price))
            sold.append({"good": t.good_id, "qty": t.qty, "price": t.price,
                         "to": by["name"], "kind": by["kind"],
                         "portrait": by["portrait"], "coins": t.qty * t.price})
        if t.buyer_player_id == player.id:
            by = (ring_face("buy", t.good_id, t.price, t.qty)
                  or who(t.seller_player_id, t.good_id, "sell", t.price))
            bought.append({"good": t.good_id, "qty": t.qty, "price": t.price,
                           "from": by["name"], "kind": by["kind"],
                           "portrait": by["portrait"], "coins": t.qty * t.price})
    sold_rows, sold_more = _capped(_merge(sold, ("good", "price", "to")))
    bought_rows, bought_more = _capped(_merge(bought, ("good", "price", "from")))

    expired = (
        await db.scalars(
            select(DbOrder).where(
                DbOrder.world_id == world.id, DbOrder.player_id == player.id,
                DbOrder.status == "expired", DbOrder.expires_day == day,
                DbOrder.remaining > 0)
        )
    ).all()
    returned: dict[str, int] = {}
    refunded = 0
    for o in expired:
        if o.side == "sell":
            returned[o.good_id] = returned.get(o.good_id, 0) + o.remaining
        else:
            refunded += o.remaining * o.price
    stalls = {
        "sold": sold_rows, "more": sold_more,
        "returned": [{"good": g, "qty": q} for g, q in sorted(returned.items())],
        "refunded": refunded,
        "total": sum(r["coins"] for r in sold),
        "units": sum(r["qty"] for r in sold),
    }
    purchases = {"bought": bought_rows, "more": bought_more,
                 "total": sum(r["coins"] for r in bought),
                 "units": sum(r["qty"] for r in bought)}
    return stalls, purchases


async def _holdings(db: AsyncSession, world: World, player: Player) -> dict[str, int]:
    """Goods this merchant has anywhere: pack, shelves and open stalls."""
    held: dict[str, int] = {}
    for good, qty in (
        await db.execute(select(Inventory.good_id, Inventory.qty).where(
            Inventory.world_id == world.id, Inventory.player_id == player.id,
            Inventory.qty > 0))
    ).all():
        held[good] = held.get(good, 0) + qty
    for good, qty in (
        await db.execute(select(ShopListing.good_id, ShopListing.qty).where(
            ShopListing.world_id == world.id, ShopListing.player_id == player.id,
            ShopListing.qty > 0))
    ).all():
        held[good] = held.get(good, 0) + qty
    for good, qty in (
        await db.execute(select(DbOrder.good_id, DbOrder.remaining).where(
            DbOrder.world_id == world.id, DbOrder.player_id == player.id,
            DbOrder.status == "open", DbOrder.side == "sell"))
    ).all():
        held[good] = held.get(good, 0) + qty
    return held


async def _movers(db: AsyncSession, world: World, player: Player, day: int,
                  is_latest: bool) -> list[dict]:
    snaps = (
        await db.execute(
            select(PriceSnapshot.good_id, PriceSnapshot.world_day, PriceSnapshot.close)
            .where(PriceSnapshot.world_id == world.id,
                   PriceSnapshot.world_day <= day,
                   PriceSnapshot.world_day >= day - 28,
                   PriceSnapshot.close.is_not(None))
            .order_by(PriceSnapshot.world_day)
        )
    ).all()
    today_close: dict[str, int] = {}
    prev_close: dict[str, int] = {}
    for good, d, close in snaps:
        if d == day:
            today_close[good] = close
        else:
            prev_close[good] = close   # ordered by day: the last one wins
    held = await _holdings(db, world, player) if is_latest else {}
    # One price of record (stage 5, services/prices.py): the day price Call It
    # is judged on rides along on every row, for the day and the day before,
    # so the morning's movers and the Roost never show two "yesterdays".
    record: dict = {}
    try:
        from . import prices as prices_svc    # late: prices imports the market

        record = await prices_svc.record(db, world, max(0, day - 14), day)
    except Exception:  # noqa: BLE001 - a second figure, never a reason to lose the dawn
        record = {}
    rows = []
    for good in set(today_close) | set(held):
        if good not in T.GOODS:
            continue
        close = today_close.get(good)
        prev = prev_close.get(good)
        traded = close is not None
        if close is None:
            close = prev if prev is not None else T.GOODS[good].anchor
        change = close - prev if prev else 0
        pct = round(100 * change / prev, 1) if prev else 0.0
        qty = held.get(good, 0)
        days = record.get(good) or {}
        before = [d for d in days if d < day]
        rows.append({"good": good, "name": T.GOODS[good].name, "close": close,
                     "prev": prev, "change": change, "change_pct": pct,
                     "held": qty, "value_change": qty * change, "traded": traded,
                     "day_price": (days.get(day) or {}).get("price"),
                     "day_price_yesterday": (days[max(before)]["price"] if before else None)})
    top = sorted((r for r in rows if r["change"] != 0),
                 key=lambda r: -abs(r["change_pct"]))[:4]
    keep = {r["good"] for r in top} | {r["good"] for r in rows if r["held"] > 0}
    picked = [r for r in rows if r["good"] in keep]
    picked.sort(key=lambda r: (-abs(r["value_change"]), -abs(r["change_pct"]),
                               r["good"]))
    return picked[:MAX_MOVERS]


async def _standings(db: AsyncSession, world: World, player: Player,
                     day: int) -> tuple[dict, dict, dict | None]:
    """(worth, standing, house) from the day-stat projection for `day` and the
    day before. Other demo visitors are left out, as on the boards."""
    stats = (
        await db.execute(
            select(PlayerDayStat.player_id, PlayerDayStat.world_day,
                   PlayerDayStat.net_worth)
            .where(PlayerDayStat.world_id == world.id,
                   PlayerDayStat.world_day.in_((day, day - 1)))
        )
    ).all()
    players = {
        p.id: p for p in (
            await db.scalars(select(Player).where(Player.world_id == world.id,
                                                  ~Player.is_npc))
        ).all() if not p.is_visitor or p.id == player.id
    }
    now = {pid: w for pid, d, w in stats if d == day and pid in players}
    prev = {pid: w for pid, d, w in stats if d == day - 1 and pid in players}

    def order(worths: dict) -> list[uuid.UUID]:
        return sorted(worths, key=lambda pid: (-worths[pid],
                                               players[pid].merchant_name, str(pid)))

    now_order, prev_order = order(now), order(prev)
    mine_now, mine_prev = now.get(player.id), prev.get(player.id)
    worth = {"now": mine_now, "prev": mine_prev,
             "delta": (mine_now - mine_prev
                       if mine_now is not None and mine_prev is not None else None)}

    pos = now_order.index(player.id) + 1 if player.id in now else None
    prev_pos = prev_order.index(player.id) + 1 if player.id in prev else None
    passed, passed_by = [], []
    if pos is not None and prev_pos is not None:
        ahead_before = set(prev_order[:prev_pos - 1])
        ahead_now = set(now_order[:pos - 1])
        behind_before = set(prev_order[prev_pos:])
        passed = [players[pid].merchant_name for pid in now_order
                  if pid in ahead_before and pid not in ahead_now and pid != player.id]
        passed_by = [players[pid].merchant_name for pid in now_order
                     if pid in ahead_now and pid in behind_before]
    # Numbers round: one sorted list, real ties only (equal worth, equal
    # place), and one gap to the leader for every line that needs it.
    def rank(pid: uuid.UUID) -> int:
        return 1 + sum(1 for w in now.values() if w > now[pid])

    by_name = {players[pid].merchant_name: pid for pid in now_order}
    standing = {"pos": pos, "prev_pos": prev_pos, "of": len(now_order),
                "passed": passed[:MAX_NAMES], "passed_by": passed_by[:MAX_NAMES],
                "rank": rank(player.id) if player.id in now else None,
                "tied": (sum(1 for w in now.values() if w == mine_now) > 1
                         if mine_now is not None else False),
                "passed_rows": [{"merchant": n, "rank": rank(by_name[n]),
                                 "net_worth": int(now[by_name[n]])}
                                for n in passed[:MAX_NAMES]],
                "passed_by_rows": [{"merchant": n, "rank": rank(by_name[n]),
                                    "net_worth": int(now[by_name[n]])}
                                   for n in passed_by[:MAX_NAMES]],
                "leader": None, "ahead": None, "behind": None}
    if now_order and mine_now is not None:
        top = now_order[0]
        standing["leader"] = {"merchant": players[top].merchant_name,
                              "shop_name": profile_svc.shop_name_of(players[top]),
                              "net_worth": int(now[top]),
                              "gap": max(0, int(now[top]) - int(mine_now)),
                              "me": top == player.id}
    if pos is not None:
        # The neighbours as this close saw them: the same snapshot as `pos`
        # and the passed lists, so the report tells one story.
        def neighbour(pid: uuid.UUID) -> dict:
            p = players[pid]
            return {"merchant": p.merchant_name, "shop_name": profile_svc.shop_name_of(p),
                    "portrait": profile_svc.portrait_of(p), "net_worth": int(now[pid]),
                    "gap": abs(int(now[pid]) - int(mine_now))}

        if pos > 1:
            standing["ahead"] = neighbour(now_order[pos - 2])
        if pos < len(now_order):
            standing["behind"] = neighbour(now_order[pos])

    house = None
    if player.team_id is not None:
        teams = await profile_svc.teams_by_id(db, world)
        team: Team | None = teams.get(player.team_id)
        if team is not None:
            def totals(worths: dict) -> dict:
                out = {tid: 0 for tid in teams}
                for pid, w in worths.items():
                    tid = players[pid].team_id
                    if tid in out:
                        out[tid] += w
                return out

            def place(tot: dict) -> int:
                ranked = sorted(tot, key=lambda tid: (-tot[tid], teams[tid].name))
                return ranked.index(team.id) + 1

            now_tot = totals(now)
            prev_tot = totals(prev) if prev else None
            house = {**profile_svc.house_view(team),
                     "pos": place(now_tot) if now else None,
                     "prev_pos": place(prev_tot) if prev_tot else None,
                     "of": len(teams),
                     "net_worth": now_tot.get(team.id, 0) if now else None,
                     "delta": (now_tot[team.id] - prev_tot[team.id]
                               if now and prev_tot else None)}
    return worth, standing, house


async def _streak(db: AsyncSession, world: World, player: Player, day: int,
                  is_latest: bool) -> dict | None:
    """The login streak the morning after `day`: what the chest paid (from
    the daily_bonus event) or, before /state has opened it, what it will pay."""
    for _, p in await _events(db, world, player, day + 1, ("daily_bonus",)):
        return {"count": int(p.get("streak") or 0), "coins": int(p.get("coins") or 0)}
    if not is_latest:
        return None
    streak = await db.scalar(
        select(Streak).where(Streak.player_id == player.id, Streak.kind == "login")
    )
    if streak is None:
        return None
    if streak.last_day == world.world_day:
        return {"count": streak.count, "coins": 0}      # day one of a streak
    if streak.last_day == world.world_day - 1:
        nxt = streak.count + 1
        return {"count": nxt, "coins": min(25, 5 + 3 * nxt) if nxt >= 2 else 0}
    return {"count": 0, "coins": 0}


async def _edition(db: AsyncSession, world: World, day: int) -> dict | None:
    """The Crier's edition for the day that closed: just the front-page lead,
    enough for the morning to say what the paper is shouting about. Read-only
    (an edition from before the paper existed is built in memory)."""
    try:
        from . import crier as crier_svc

        data, _ = await crier_svc.edition_data(db, world, day)
        lead = (data or {}).get("lead")
        if not lead:
            return None
        return {"day": day, "headline": lead.get("headline"), "lede": lead.get("lede"),
                "art": lead.get("art"), "good": lead.get("good"),
                "items": len((data or {}).get("items") or [])}
    except Exception:  # noqa: BLE001 - the paper never stops the morning
        return None


async def _call(db: AsyncSession, world: World, player: Player) -> dict | None:
    """Today's Call It question, if one is on the slate, and whether this
    merchant has called it."""
    try:
        row = await forecast_svc.forecast_for(db, world, world.world_day)
        if row is None or row.state != "open":
            return None
        return {"prompt": row.spec.get("prompt"), "kicker": row.spec.get("kicker"),
                "good": row.good_id,
                "called": not await forecast_svc.is_open_for(db, world, player)}
    except Exception:  # noqa: BLE001
        return None


def _harbour(world: World) -> dict | None:
    try:
        from . import docks as docks_svc

        hv = docks_svc.harbour_view(world)
        rules = world.fishing_rules or {}
        return {"share": hv["share"], "band": hv["band"], "direction": hv["direction"],
                "hint": hv["hint"], "closed": bool(rules.get("closed")),
                "quota": rules.get("quota")}
    except Exception:  # noqa: BLE001
        return None


def _empty_report(world: World) -> dict:
    return {
        "day": None, "week": world.current_week, "today": world.world_day,
        "latest": True, "seen": True,
        "till": {"sales": [], "total": 0, "takings": 0, "units": 0, "walked": None,
                 "rush": {"total": 0, "units": 0, "tips": 0, "supplier": 0,
                          "supplier_name": None, "kept": 0},
                 "levy": None, "rent": None},
        "works": {"produced": [], "upkeep": 0, "idle": [], "upkeep_only": 0, "wages": 0},
        "ledger": {"lines": [], "net": 0, "purse_before": None, "purse_after": None},
        "stalls": {"sold": [], "more": 0, "returned": [], "refunded": 0,
                   "total": 0, "units": 0},
        "purchases": {"bought": [], "more": 0, "total": 0, "units": 0},
        "movers": [],
        "worth": {"now": None, "prev": None, "delta": None},
        "standing": {"pos": None, "prev_pos": None, "of": 0,
                     "passed": [], "passed_by": []},
        "house": None, "headline": None, "achievements": [],
        "renown": {"earned": 0, "total": 0, "rank": renown_svc.rank_view(0),
                   "rank_up": None},
        "streak": None, "teaser": None, "errands": None, "effort": None,
        "forecast": None, "edition": None, "call": None, "harbour": None,
        "tournament": None, "project": None, "patrons": None, "caravan_order": None,
    }


async def report(db: AsyncSession, world: World, player: Player,
                 day: int | None = None) -> dict:
    """GET /dawn. Read-only. `day` defaults to the most recently closed day;
    an older closed day can be asked for (sections that only make sense the
    morning after, such as the teaser, are then null)."""
    latest = latest_closed_day(world)
    if latest is None:
        if day is not None:
            raise GameError("no day has closed in this world yet")
        out = _empty_report(world)
        out["renown"]["total"] = int(player.renown or 0)
        out["renown"]["rank"] = renown_svc.rank_view(player.renown or 0)
        return out
    if day is None:
        day = latest
    if day < 0 or day > latest:
        raise GameError("that day has not closed yet")
    is_latest = day == latest

    till = await _till(db, world, player, day)
    stalls, purchases = await _stalls(db, world, player, day)
    worth, standing, house = await _standings(db, world, player, day)
    coins_at_close = await db.scalar(
        select(PlayerDayStat.coins).where(PlayerDayStat.player_id == player.id,
                                          PlayerDayStat.world_day == day)
    )
    works = await _works(db, world, player, day, is_latest, coins_at_close)
    ledger = await _ledger(db, world, player, day, till, works, stalls, purchases,
                           coins_at_close)
    movers = await _movers(db, world, player, day, is_latest)

    earned = (
        await db.scalars(select(PlayerAchievement).where(
            PlayerAchievement.player_id == player.id,
            PlayerAchievement.world_day == day))
    ).all()
    from .fun import achievement_name   # late: fun imports renown

    achievements = [{"id": a.achievement_id,
                     "name": achievement_name(a.achievement_id),
                     "trophy": a.achievement_id.startswith("trophy:"),
                     "renown": renown_svc.achievement_renown(a.achievement_id)}
                    for a in earned]

    renown_earned, ranked_up = 0, None
    for _, p in await _events(db, world, player, day, ("renown",)):
        # Back-filled standing (a seeded classmate, the demo visitor, a dev
        # grant) is history, not something yesterday earned.
        if p.get("reason") in ("seed", "demo_furnish", "dev", "dev_grant", "dev_preset"):
            continue
        # `unscored` is renown bought on the Patrons' Wall (renown.award)
        renown_earned += int(p.get("amount") or 0) + int(p.get("unscored") or 0)
        ranked_up = p.get("rank_up") or ranked_up
    renown_block = {"earned": renown_earned, "total": int(player.renown or 0),
                    "rank": renown_svc.rank_view(player.renown or 0),
                    "rank_up": ranked_up}

    errands_block = None
    if is_latest:
        today = await errands_svc.view(db, world, player)
        errands_block = {
            "day": today["day"], "done": today["done"], "of": today["of"],
            "items": [{"id": i["id"], "kind": i["kind"], "title": i["title"],
                       "go": i["go"], "renown": i["renown"], "done": i["done"]}
                      for i in today["items"]]}

    seen = (player.dawn_seen_day if player.dawn_seen_day is not None else -1) >= day
    return {
        "day": day,
        "week": (world.current_week if is_latest
                 else min(world.current_week, day // T.DAYS_PER_WEEK + 1)),
        "today": world.world_day,
        "latest": is_latest,
        "seen": seen,
        "till": till,
        # the night's one ledger: print it, compute nothing (numbers round)
        "ledger": ledger,
        "works": works,
        "stalls": stalls,
        "purchases": purchases,
        "movers": movers,
        "worth": worth,
        "standing": standing,
        "house": house,
        "headline": await headline(db, world, day=day, with_body=True),
        "achievements": achievements,
        "renown": renown_block,
        "streak": await _streak(db, world, player, day, is_latest),
        "teaser": await teaser(db, world) if is_latest else None,
        "forecast": await forecast_svc.dawn_block(db, world, player, day),
        "edition": await _edition(db, world, day),
        "call": await _call(db, world, player) if is_latest else None,
        "harbour": _harbour(world) if is_latest else None,
        "errands": errands_block,
        "effort": ({"now": player.effort, "cap": T.BALANCE["effort_cap"],
                    "per_day": T.BALANCE["effort_per_day"]} if is_latest else None),
        # The finale: the Market Wars race and the town project, each None on
        # a day they did not touch (services/tournament.py, services/project.py).
        "tournament": await _finale_block("tournament", db, world, player, day),
        "project": await _finale_block("project", db, world, player, day),
        # Stage 5: yesterday on the Patrons' Wall (None on a quiet day).
        "patrons": await _patrons_block(db, world, player, day),
        # The Caravan's weekly grand order: arrived, due today, or missed last night.
        "caravan_order": await _caravan_order(db, world, player) if is_latest else None,
    }


async def _caravan_order(db: AsyncSession, world: World, player: Player) -> dict | None:
    from . import caravan as caravan_svc     # late: caravan imports half the town

    return await caravan_svc.order_dawn(db, world, player)


async def _patrons_block(db: AsyncSession, world: World, player: Player,
                         day: int) -> dict | None:
    from . import patron as patron_svc      # late: patron imports profile and renown

    return await patron_svc.dawn_block(db, world, player, day)


async def _finale_block(which: str, db: AsyncSession, world: World, player: Player,
                        day: int) -> dict | None:
    """A finale card for the dawn report. Late imports: both services import
    the profile and renown modules this one does."""
    if which == "tournament":
        from . import tournament as tournament_svc

        return await tournament_svc.dawn_block(db, world, player, day)
    from . import project as project_svc

    return await project_svc.dawn_block(db, world, player, day)
