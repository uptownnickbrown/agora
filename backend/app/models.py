"""Persistent entities (spec §12.5, DECISIONS.md).

Conventions:
- Tenancy: every World-scoped row carries world_id; queries always filter by it.
- Money is integer coppers, quantities integer units. No floats in economic state.
- Template definitions (goods tree, facility defs, recipes, question bank,
  achievements, cosmetics) live in code (app/template.py, app/pedagogy/bank.py)
  and are referenced by string id — the DB stores instances only.
- econ_events is the append-only source of truth; other tables are projections.
"""
from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import (
    JSON,
    BigInteger,
    Boolean,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
    func,
)
from sqlalchemy.orm import Mapped, mapped_column

from .db import Base

BigIntPK = BigInteger().with_variant(Integer, "sqlite")


def uuid_pk() -> Mapped[uuid.UUID]:
    return mapped_column(primary_key=True, default=uuid.uuid4)


class TimestampMixin:
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )


# -- identity & tenancy -------------------------------------------------------

class Institution(TimestampMixin, Base):
    __tablename__ = "institutions"
    id: Mapped[uuid.UUID] = uuid_pk()
    name: Mapped[str] = mapped_column(String(255))


class User(TimestampMixin, Base):
    __tablename__ = "users"
    id: Mapped[uuid.UUID] = uuid_pk()
    institution_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("institutions.id"))
    email: Mapped[str] = mapped_column(String(320), unique=True)
    display_name: Mapped[str] = mapped_column(String(120))
    password_hash: Mapped[str | None] = mapped_column(String(255))
    is_platform_admin: Mapped[bool] = mapped_column(Boolean, default=False)
    is_instructor: Mapped[bool] = mapped_column(Boolean, default=False)


class AuthSession(TimestampMixin, Base):
    __tablename__ = "auth_sessions"
    token: Mapped[str] = mapped_column(String(64), primary_key=True)
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"), index=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class MagicToken(TimestampMixin, Base):
    __tablename__ = "magic_tokens"
    token: Mapped[str] = mapped_column(String(64), primary_key=True)
    email: Mapped[str] = mapped_column(String(320), index=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    used: Mapped[bool] = mapped_column(Boolean, default=False)


class Course(TimestampMixin, Base):
    __tablename__ = "courses"
    id: Mapped[uuid.UUID] = uuid_pk()
    institution_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("institutions.id"))
    instructor_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    title: Mapped[str] = mapped_column(String(255))


class Section(TimestampMixin, Base):
    __tablename__ = "sections"
    id: Mapped[uuid.UUID] = uuid_pk()
    course_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("courses.id"))
    name: Mapped[str] = mapped_column(String(120))


# World.state: draft | onboarding | active | tournament | epilogue | archived
class World(TimestampMixin, Base):
    """One section's isolated economy with its own logical clock."""

    __tablename__ = "worlds"
    id: Mapped[uuid.UUID] = uuid_pk()
    section_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("sections.id"), unique=True)
    state: Mapped[str] = mapped_column(String(16), default="draft")
    join_code: Mapped[str] = mapped_column(String(12), unique=True)
    current_week: Mapped[int] = mapped_column(Integer, default=1)
    world_day: Mapped[int] = mapped_column(Integer, default=0)
    timezone: Mapped[str] = mapped_column(String(64), default="America/New_York")
    config: Mapped[dict] = mapped_column(JSON, default=dict)        # knobs, grade weights
    market_rules: Mapped[dict] = mapped_column(JSON, default=dict)  # ceilings/floors/taxes
    smog: Mapped[int] = mapped_column(Integer, default=0)
    fish_stock: Mapped[int] = mapped_column(Integer, default=1000)
    fishing_rules: Mapped[dict] = mapped_column(JSON, default=dict)  # quota, closed_season


class Team(TimestampMixin, Base):
    __tablename__ = "teams"
    id: Mapped[uuid.UUID] = uuid_pk()
    world_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("worlds.id"), index=True)
    name: Mapped[str] = mapped_column(String(80))
    banner: Mapped[str] = mapped_column(String(40), default="plain")


class Player(TimestampMixin, Base):
    __tablename__ = "players"
    __table_args__ = (UniqueConstraint("world_id", "user_id"),)
    id: Mapped[uuid.UUID] = uuid_pk()
    world_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("worlds.id"), index=True)
    user_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))  # None for NPCs
    team_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("teams.id"))
    merchant_name: Mapped[str] = mapped_column(String(80))
    coins: Mapped[int] = mapped_column(BigInteger, default=0)
    effort: Mapped[int] = mapped_column(Integer, default=20)
    aptitude_good: Mapped[str | None] = mapped_column(String(40))
    is_npc: Mapped[bool] = mapped_column(Boolean, default=False)
    # Demo drop-ins: they play like students but stay out of the instructor's
    # roster, heatmap, and gradebook, which show the curated seeded class.
    is_visitor: Mapped[bool] = mapped_column(Boolean, default=False,
                                             server_default="false")
    bankrupt_resets: Mapped[int] = mapped_column(Integer, default=0)
    last_active_day: Mapped[int] = mapped_column(Integer, default=0)
    # -- game layer (identity, renown, read cursors) ---------------------------
    # shop_name / portrait are NULL until the student chooses; services/profile
    # derives the defaults ("<first name>'s", a seeded avatar) on read.
    shop_name: Mapped[str | None] = mapped_column(String(40))
    portrait: Mapped[str | None] = mapped_column(String(40))  # "avatars/a03"
    # Renown is game-only XP that climbs the rank ladder. NEVER a grade input.
    renown: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    # How many Crier posts this player has seen (posts are append-only, so
    # unread = total posts - this). A count, not a day: editions can gain
    # posts mid-day and the close files under the same day number.
    crier_read_count: Mapped[int] = mapped_column(Integer, default=0,
                                                  server_default="0")
    # Last closed day whose dawn report this player has watched; -1 = never.
    dawn_seen_day: Mapped[int] = mapped_column(Integer, default=-1,
                                               server_default="-1")


# -- economy: holdings, markets ----------------------------------------------

class Inventory(Base):
    __tablename__ = "inventories"
    __table_args__ = (UniqueConstraint("world_id", "player_id", "good_id"),)
    id: Mapped[uuid.UUID] = uuid_pk()
    world_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("worlds.id"), index=True)
    player_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("players.id"), index=True)
    good_id: Mapped[str] = mapped_column(String(40))
    qty: Mapped[int] = mapped_column(Integer, default=0)


# Order.status: open | filled | cancelled | expired
class DbOrder(TimestampMixin, Base):
    __tablename__ = "orders"
    __table_args__ = (Index("ix_orders_book", "world_id", "good_id", "status"),)
    id: Mapped[uuid.UUID] = uuid_pk()
    world_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("worlds.id"), index=True)
    player_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("players.id"), index=True)
    good_id: Mapped[str] = mapped_column(String(40))
    side: Mapped[str] = mapped_column(String(4))  # buy | sell
    qty: Mapped[int] = mapped_column(Integer)
    remaining: Mapped[int] = mapped_column(Integer)
    price: Mapped[int] = mapped_column(Integer)  # limit price (market orders never rest)
    status: Mapped[str] = mapped_column(String(12), default="open")
    placed_day: Mapped[int] = mapped_column(Integer)
    expires_day: Mapped[int] = mapped_column(Integer)  # expires at close of this day
    seq: Mapped[int] = mapped_column(BigInteger, default=0)  # time priority within world


class DbTrade(TimestampMixin, Base):
    __tablename__ = "trades"
    __table_args__ = (Index("ix_trades_tape", "world_id", "good_id", "world_day"),)
    id: Mapped[uuid.UUID] = uuid_pk()
    world_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("worlds.id"), index=True)
    good_id: Mapped[str] = mapped_column(String(40))
    buyer_player_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("players.id"))
    seller_player_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("players.id"))
    price: Mapped[int] = mapped_column(Integer)
    qty: Mapped[int] = mapped_column(Integer)
    world_day: Mapped[int] = mapped_column(Integer)
    # Economy v2: insertion order (a monotonic microsecond stamp). created_at
    # is the TRANSACTION start, so the fills of one order all share it and
    # "the last trade" was ambiguous. NULL on rows written before v2.
    seq: Mapped[int | None] = mapped_column(BigInteger)


class PriceSnapshot(Base):
    __tablename__ = "price_snapshots"
    __table_args__ = (UniqueConstraint("world_id", "good_id", "world_day"),)
    id: Mapped[uuid.UUID] = uuid_pk()
    world_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("worlds.id"), index=True)
    good_id: Mapped[str] = mapped_column(String(40))
    world_day: Mapped[int] = mapped_column(Integer)
    open: Mapped[int | None] = mapped_column(Integer)
    high: Mapped[int | None] = mapped_column(Integer)
    low: Mapped[int | None] = mapped_column(Integer)
    close: Mapped[int | None] = mapped_column(Integer)
    volume: Mapped[int] = mapped_column(Integer, default=0)
    unfilled_demand: Mapped[int] = mapped_column(Integer, default=0)
    suppressed_asks: Mapped[int] = mapped_column(Integer, default=0)


class NPCSchedule(Base):
    """Piecewise-linear supply/demand schedule driving one NPC trader's flow.
    Interventions work by mutating price_mult / qty_mult (optionally temporarily)."""

    __tablename__ = "npc_schedules"
    __table_args__ = (UniqueConstraint("world_id", "good_id", "side"),)
    id: Mapped[uuid.UUID] = uuid_pk()
    world_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("worlds.id"), index=True)
    npc_player_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("players.id"))
    good_id: Mapped[str] = mapped_column(String(40))
    side: Mapped[str] = mapped_column(String(4))
    p_low: Mapped[int] = mapped_column(Integer)
    p_high: Mapped[int] = mapped_column(Integer)
    qty_per_day: Mapped[int] = mapped_column(Integer)
    price_mult: Mapped[float] = mapped_column(Float, default=1.0)
    qty_mult: Mapped[float] = mapped_column(Float, default=1.0)
    revert_day: Mapped[int | None] = mapped_column(Integer)  # auto-revert multipliers
    paused: Mapped[bool] = mapped_column(Boolean, default=False)
    # -- economy v2: the row is one FlowCurve (engine/flow.py) plus its ladder
    # state. All NULL on a v1 row; services/townsfolk.ensure_curves upgrades
    # those in place the first time the world ticks.
    ref: Mapped[float | None] = mapped_column(Float)          # reference price, coppers
    flow: Mapped[float | None] = mapped_column(Float)         # units/day at ref (class-scaled)
    elasticity: Mapped[float | None] = mapped_column(Float)
    lo: Mapped[float | None] = mapped_column(Float)           # ladder extent, multiples of ref
    hi: Mapped[float | None] = mapped_column(Float)
    floor_flow: Mapped[float | None] = mapped_column(Float)   # the Pedlar's units/day
    # Ladder state between ticks (bucket levels, touch, what is posted, the
    # day's town-to-town prints). Reassigned whole, never mutated in place.
    state: Mapped[dict | None] = mapped_column(JSON)


# -- production ----------------------------------------------------------------

class Facility(TimestampMixin, Base):
    __tablename__ = "facilities"
    id: Mapped[uuid.UUID] = uuid_pk()
    world_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("worlds.id"), index=True)
    player_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("players.id"), index=True)
    kind: Mapped[str] = mapped_column(String(40))  # FacilityDef id in template
    tier: Mapped[int] = mapped_column(Integer, default=1)
    workers: Mapped[int] = mapped_column(Integer, default=0)  # hired NPC labor
    scrubber: Mapped[bool] = mapped_column(Boolean, default=False)
    active: Mapped[bool] = mapped_column(Boolean, default=True)


class ShopListing(TimestampMixin, Base):
    """Posted-price retail channel; NPC retail demand sampled at daily close."""

    __tablename__ = "shop_listings"
    __table_args__ = (UniqueConstraint("world_id", "player_id", "good_id"),)
    id: Mapped[uuid.UUID] = uuid_pk()
    world_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("worlds.id"), index=True)
    player_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("players.id"), index=True)
    good_id: Mapped[str] = mapped_column(String(40))
    price: Mapped[int] = mapped_column(Integer)
    qty: Mapped[int] = mapped_column(Integer, default=0)  # stocked into the shop
    sold_total: Mapped[int] = mapped_column(Integer, default=0)


class GuildLoan(TimestampMixin, Base):
    __tablename__ = "guild_loans"
    id: Mapped[uuid.UUID] = uuid_pk()
    world_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("worlds.id"), index=True)
    player_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("players.id"), index=True)
    principal: Mapped[int] = mapped_column(Integer)
    outstanding: Mapped[int] = mapped_column(Integer)
    rate_bp_per_day: Mapped[int] = mapped_column(Integer, default=20)  # basis points


# -- week 5/7 market structure --------------------------------------------------

class License(TimestampMixin, Base):
    __tablename__ = "licenses"
    id: Mapped[uuid.UUID] = uuid_pk()
    world_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("worlds.id"), index=True)
    good_id: Mapped[str] = mapped_column(String(40))
    player_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("players.id"))
    source: Mapped[str] = mapped_column(String(20), default="auction")  # auction | grant
    price_paid: Mapped[int] = mapped_column(Integer, default=0)
    revoked: Mapped[bool] = mapped_column(Boolean, default=False)


class LicenseBid(TimestampMixin, Base):
    __tablename__ = "license_bids"
    __table_args__ = (UniqueConstraint("auction_id", "player_id"),)
    id: Mapped[uuid.UUID] = uuid_pk()
    world_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("worlds.id"), index=True)
    auction_id: Mapped[str] = mapped_column(String(60))  # e.g. "glowdye-1"
    player_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("players.id"))
    amount: Mapped[int] = mapped_column(Integer)


class Compact(TimestampMixin, Base):
    """Week 7: visible terms, zero enforcement. Defection is always possible."""

    __tablename__ = "compacts"
    id: Mapped[uuid.UUID] = uuid_pk()
    world_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("worlds.id"), index=True)
    name: Mapped[str] = mapped_column(String(120))
    kind: Mapped[str] = mapped_column(String(30))  # price_accord | supply | alliance
    terms: Mapped[dict] = mapped_column(JSON)
    created_day: Mapped[int] = mapped_column(Integer)
    dissolved_day: Mapped[int | None] = mapped_column(Integer)


class CompactMember(Base):
    __tablename__ = "compact_members"
    __table_args__ = (UniqueConstraint("compact_id", "player_id"),)
    id: Mapped[uuid.UUID] = uuid_pk()
    compact_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("compacts.id"), index=True)
    player_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("players.id"))
    joined_day: Mapped[int] = mapped_column(Integer)
    left_day: Mapped[int | None] = mapped_column(Integer)


# -- events, interventions, narration -------------------------------------------

class EconEvent(Base):
    __tablename__ = "econ_events"
    __table_args__ = (Index("ix_econ_events_world", "world_id", "id"),)
    id: Mapped[int] = mapped_column(BigIntPK, primary_key=True, autoincrement=True)
    world_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("worlds.id"))
    world_day: Mapped[int] = mapped_column(Integer, default=0)
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    kind: Mapped[str] = mapped_column(String(40), index=True)
    actor_player_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("players.id"))
    payload: Mapped[dict] = mapped_column(JSON, default=dict)


class ScheduledEvent(Base):
    """World-day-scheduled script beats and instructor-scheduled interventions."""

    __tablename__ = "scheduled_events"
    id: Mapped[uuid.UUID] = uuid_pk()
    world_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("worlds.id"), index=True)
    world_day: Mapped[int] = mapped_column(Integer)
    kind: Mapped[str] = mapped_column(String(40))
    params: Mapped[dict] = mapped_column(JSON, default=dict)
    executed: Mapped[bool] = mapped_column(Boolean, default=False)


class Intervention(TimestampMixin, Base):
    __tablename__ = "interventions"
    id: Mapped[uuid.UUID] = uuid_pk()
    world_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("worlds.id"), index=True)
    kind: Mapped[str] = mapped_column(String(40))
    params: Mapped[dict] = mapped_column(JSON, default=dict)
    world_day: Mapped[int] = mapped_column(Integer)
    crier_copy: Mapped[str | None] = mapped_column(Text)


class CrierPost(TimestampMixin, Base):
    __tablename__ = "crier_posts"
    __table_args__ = (Index("ix_crier_world_day", "world_id", "world_day"),)
    id: Mapped[uuid.UUID] = uuid_pk()
    world_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("worlds.id"))
    world_day: Mapped[int] = mapped_column(Integer)
    kind: Mapped[str] = mapped_column(String(30))  # market_report | news | event
    title: Mapped[str] = mapped_column(String(200))
    body: Mapped[str] = mapped_column(Text)


class DetectedMoment(TimestampMixin, Base):
    __tablename__ = "detected_moments"
    id: Mapped[uuid.UUID] = uuid_pk()
    world_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("worlds.id"), index=True)
    world_day: Mapped[int] = mapped_column(Integer)
    kind: Mapped[str] = mapped_column(String(40))
    severity: Mapped[str] = mapped_column(String(10), default="info")  # info|notable|alert
    summary: Mapped[str] = mapped_column(Text)
    payload: Mapped[dict] = mapped_column(JSON, default=dict)
    endorsed: Mapped[bool] = mapped_column(Boolean, default=False)


class EmailLog(TimestampMixin, Base):
    """Audit trail for outbound email (digests, magic links, alerts).

    Idempotency for the weekly digest lives in world.config (digest_sent_week);
    this table is audit + dev-mode inspection, so re-sends are allowed.
    """
    __tablename__ = "email_log"
    id: Mapped[uuid.UUID] = uuid_pk()
    world_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("worlds.id"), index=True, nullable=True)
    to_email: Mapped[str] = mapped_column(String(320))
    kind: Mapped[str] = mapped_column(String(24))  # digest | magic_link | alert
    ref: Mapped[str] = mapped_column(String(40), default="")  # e.g. "week:3"
    subject: Mapped[str] = mapped_column(String(255))
    status: Mapped[str] = mapped_column(String(12))  # sent | failed | console
    provider_id: Mapped[str] = mapped_column(String(80), default="")
    body_text: Mapped[str] = mapped_column(Text, default="")  # console mode only


# -- fun layer -------------------------------------------------------------------

class PuzzleAttempt(Base):
    __tablename__ = "puzzle_attempts"
    __table_args__ = (UniqueConstraint("world_id", "player_id", "world_day"),)
    id: Mapped[uuid.UUID] = uuid_pk()
    world_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("worlds.id"), index=True)
    player_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("players.id"), index=True)
    world_day: Mapped[int] = mapped_column(Integer)
    guesses: Mapped[list] = mapped_column(JSON, default=list)
    solved: Mapped[bool] = mapped_column(Boolean, default=False)
    finished: Mapped[bool] = mapped_column(Boolean, default=False)


class FishingCatch(TimestampMixin, Base):
    __tablename__ = "fishing_catches"
    id: Mapped[uuid.UUID] = uuid_pk()
    world_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("worlds.id"), index=True)
    player_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("players.id"), index=True)
    world_day: Mapped[int] = mapped_column(Integer)
    fish_qty: Mapped[int] = mapped_column(Integer)
    weight: Mapped[int] = mapped_column(Integer)  # decigrams of glory
    trophy: Mapped[str | None] = mapped_column(String(60))
    # Docks v2: which water, the fish themselves (species, weight, art, whether
    # each was let go) and how many of them went back into the harbour.
    water: Mapped[str] = mapped_column(String(10), default="shallows",
                                       server_default="shallows")
    fish: Mapped[list] = mapped_column(JSON, default=list, server_default="[]")
    released_qty: Mapped[int] = mapped_column(Integer, default=0, server_default="0")


class HaggleSession(Base):
    """A caravan visitor at one merchant's stall (services/caravan.py): a
    hidden reservation price, an opening offer, up to five exchanges and a
    lesson about surplus either way. One a day, two from rank Trader (`slot`)."""

    __tablename__ = "haggle_sessions"
    __table_args__ = (UniqueConstraint("world_id", "player_id", "world_day", "slot",
                                       name="uq_haggle_sessions_day_slot"),)
    id: Mapped[uuid.UUID] = uuid_pk()
    world_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("worlds.id"), index=True)
    player_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("players.id"), index=True)
    world_day: Mapped[int] = mapped_column(Integer)
    good_id: Mapped[str] = mapped_column(String(24))
    side: Mapped[str] = mapped_column(String(12))  # npc_buys | npc_sells
    qty: Mapped[int] = mapped_column(Integer)
    reservation: Mapped[int] = mapped_column(Integer)
    visitor: Mapped[str] = mapped_column(String(60))
    portrait: Mapped[str] = mapped_column(String(24))
    offers: Mapped[list] = mapped_column(JSON, default=list)   # the player's asks, in order
    state: Mapped[str] = mapped_column(String(12), default="open")
    accepted_price: Mapped[int | None] = mapped_column(Integer)
    # Caravan v2 (stage 4). Rows dealt before it have NULL opening/current/
    # patience/going; services/caravan.py derives them on read.
    slot: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    opening: Mapped[int | None] = mapped_column(Integer)      # the visitor's first offer
    current: Mapped[int | None] = mapped_column(Integer)      # their offer as it stands
    patience: Mapped[int | None] = mapped_column(Integer)     # exchanges of goodwill left
    going: Mapped[int | None] = mapped_column(Integer)        # the Market price when dealt
    talk: Mapped[list] = mapped_column(JSON, default=list, server_default="[]")
    meta: Mapped[dict] = mapped_column(JSON, default=dict, server_default="{}")


class Streak(Base):
    __tablename__ = "streaks"
    __table_args__ = (UniqueConstraint("player_id", "kind"),)
    id: Mapped[uuid.UUID] = uuid_pk()
    world_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("worlds.id"), index=True)
    player_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("players.id"), index=True)
    kind: Mapped[str] = mapped_column(String(20))  # login | puzzle
    count: Mapped[int] = mapped_column(Integer, default=0)
    best: Mapped[int] = mapped_column(Integer, default=0)
    last_day: Mapped[int] = mapped_column(Integer, default=0)


class PlayerAchievement(Base):
    __tablename__ = "player_achievements"
    __table_args__ = (UniqueConstraint("player_id", "achievement_id"),)
    id: Mapped[uuid.UUID] = uuid_pk()
    world_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("worlds.id"), index=True)
    player_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("players.id"), index=True)
    achievement_id: Mapped[str] = mapped_column(String(60))
    world_day: Mapped[int] = mapped_column(Integer)


class PlayerCosmetic(Base):
    __tablename__ = "player_cosmetics"
    __table_args__ = (UniqueConstraint("player_id", "cosmetic_id"),)
    id: Mapped[uuid.UUID] = uuid_pk()
    world_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("worlds.id"), index=True)
    player_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("players.id"), index=True)
    cosmetic_id: Mapped[str] = mapped_column(String(60))
    equipped: Mapped[bool] = mapped_column(Boolean, default=False)
    # Stage 5: 0 Plain, 1 Fine, 2 Gilded (services/shopkit.py). Kept when the
    # piece is taken down or swapped.
    grade: Mapped[int] = mapped_column(Integer, default=0, server_default="0")


class MerchantRun(Base):
    """Week 1 'Traveling Merchant' onboarding minigame instance + result."""

    __tablename__ = "merchant_runs"
    __table_args__ = (UniqueConstraint("world_id", "player_id"),)
    id: Mapped[uuid.UUID] = uuid_pk()
    world_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("worlds.id"), index=True)
    player_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("players.id"), index=True)
    seed: Mapped[int] = mapped_column(Integer)
    completed: Mapped[bool] = mapped_column(Boolean, default=False)
    profit: Mapped[int] = mapped_column(Integer, default=0)


# -- pedagogy --------------------------------------------------------------------

class GeneratedQuestion(TimestampMixin, Base):
    """A practice question Pip wrote on the fly (LLM), grounded in one
    learning objective and the OpenStax chapter text. Kept so grading and
    review are reproducible after the fact."""

    __tablename__ = "generated_questions"
    id: Mapped[uuid.UUID] = uuid_pk()
    world_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("worlds.id"), index=True)
    player_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("players.id"), index=True)
    lo_id: Mapped[str] = mapped_column(String(40), index=True)
    world_day: Mapped[int] = mapped_column(Integer)
    prompt: Mapped[str] = mapped_column(Text)
    choices: Mapped[list] = mapped_column(JSON)
    answer: Mapped[int] = mapped_column(Integer)
    explanation: Mapped[str] = mapped_column(Text, default="")


class CheckAttempt(TimestampMixin, Base):
    __tablename__ = "check_attempts"
    id: Mapped[uuid.UUID] = uuid_pk()
    world_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("worlds.id"), index=True)
    player_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("players.id"), index=True)
    question_id: Mapped[str] = mapped_column(String(60))
    world_day: Mapped[int] = mapped_column(Integer)
    answer: Mapped[str] = mapped_column(Text)
    correct: Mapped[bool] = mapped_column(Boolean)
    score: Mapped[int] = mapped_column(Integer)  # 0-100
    feedback: Mapped[str] = mapped_column(Text, default="")


class MasteryEstimate(Base):
    __tablename__ = "mastery_estimates"
    __table_args__ = (UniqueConstraint("world_id", "player_id", "lo_id"),)
    id: Mapped[uuid.UUID] = uuid_pk()
    world_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("worlds.id"), index=True)
    player_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("players.id"), index=True)
    lo_id: Mapped[str] = mapped_column(String(40))
    score: Mapped[int] = mapped_column(Integer, default=0)  # 0-1000 fixed point
    attempts: Mapped[int] = mapped_column(Integer, default=0)


class TutorMessage(TimestampMixin, Base):
    __tablename__ = "tutor_messages"
    __table_args__ = (Index("ix_tutor_msgs", "world_id", "player_id", "id"),)
    id: Mapped[int] = mapped_column(BigIntPK, primary_key=True, autoincrement=True)
    world_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("worlds.id"))
    player_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("players.id"))
    role: Mapped[str] = mapped_column(String(10))  # user | tutor
    content: Mapped[str] = mapped_column(Text)
    world_day: Mapped[int] = mapped_column(Integer)


# -- analytics projections --------------------------------------------------------

class PlayerDayStat(Base):
    __tablename__ = "player_day_stats"
    __table_args__ = (UniqueConstraint("world_id", "player_id", "world_day"),)
    id: Mapped[uuid.UUID] = uuid_pk()
    world_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("worlds.id"), index=True)
    player_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("players.id"), index=True)
    world_day: Mapped[int] = mapped_column(Integer)
    coins: Mapped[int] = mapped_column(BigInteger)
    net_worth: Mapped[int] = mapped_column(BigInteger)
    participation: Mapped[int] = mapped_column(Integer, default=0)  # points earned today


class WorldDayStat(Base):
    __tablename__ = "world_day_stats"
    __table_args__ = (UniqueConstraint("world_id", "world_day"),)
    id: Mapped[uuid.UUID] = uuid_pk()
    world_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("worlds.id"), index=True)
    world_day: Mapped[int] = mapped_column(Integer)
    gini_bp: Mapped[int] = mapped_column(Integer, default=0)  # Gini in basis points
    total_volume: Mapped[int] = mapped_column(Integer, default=0)
    active_players: Mapped[int] = mapped_column(Integer, default=0)
    smog: Mapped[int] = mapped_column(Integer, default=0)
    fish_stock: Mapped[int] = mapped_column(Integer, default=0)


# -- game layer: daily errands (owned by services/errands.py) ---------------------

class DailyErrand(Base):
    """One row per player per world day, created by the first POST that touches
    the day's errands. `items` freezes the three errands that were dealt (id,
    kind, target, renown, params, collected); progress is never stored, it is
    recomputed from the event log. The chest can be claimed exactly once."""

    __tablename__ = "daily_errands"
    __table_args__ = (UniqueConstraint("world_id", "player_id", "world_day"),)
    id: Mapped[uuid.UUID] = uuid_pk()
    world_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("worlds.id"), index=True)
    player_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("players.id"), index=True)
    world_day: Mapped[int] = mapped_column(Integer)
    items: Mapped[list] = mapped_column(JSON, default=list)
    chest_claimed: Mapped[bool] = mapped_column(Boolean, default=False,
                                                server_default="false")
    chest_crate: Mapped[int | None] = mapped_column(Integer)   # 0..2 once claimed
    chest_reward: Mapped[dict | None] = mapped_column(JSON)    # what that crate held


# Per-player-per-day reads (errand progress, dawn report, hub badges) run on
# every /state poll; these keep them off a full scan of the world's history.
Index("ix_game_events_actor_day", EconEvent.world_id, EconEvent.actor_player_id,
      EconEvent.world_day)
Index("ix_game_trades_day", DbTrade.world_id, DbTrade.world_day)


# -- shop v2: the Shop Rush (owned by services/rush.py) -------------------------------

class RushSession(TimestampMixin, Base):
    """One Shop Rush: the customers the server dealt (with their hidden
    budgets), how far the player has got, and the revealed result. Every
    session counts against the day's rush limit, open or finished. JSON blobs
    are always reassigned, never mutated."""

    __tablename__ = "rush_sessions"
    __table_args__ = (UniqueConstraint("world_id", "player_id", "world_day", "ordinal"),)
    id: Mapped[uuid.UUID] = uuid_pk()
    world_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("worlds.id"), index=True)
    player_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("players.id"), index=True)
    world_day: Mapped[int] = mapped_column(Integer)
    ordinal: Mapped[int] = mapped_column(Integer, default=1)       # 1st, 2nd rush of the day
    status: Mapped[str] = mapped_column(String(12), default="open")  # open | finished
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    duration_s: Mapped[int] = mapped_column(Integer, default=60)
    seed: Mapped[str] = mapped_column(String(120), default="")
    perks: Mapped[dict] = mapped_column(JSON, default=dict)
    customers: Mapped[list] = mapped_column(JSON, default=list)    # hidden budgets inside
    results: Mapped[list] = mapped_column(JSON, default=list)      # one row per customer met
    current: Mapped[dict | None] = mapped_column(JSON)             # the opening on the counter
    stock_start: Mapped[dict] = mapped_column(JSON, default=dict)  # good -> qty at the bell
    tag_log: Mapped[list] = mapped_column(JSON, default=list)      # [{i, good, price}]
    context: Mapped[dict] = mapped_column(JSON, default=dict)      # going prices, rivals, mood at the bell
    idx: Mapped[int] = mapped_column(Integer, default=0)
    streak: Mapped[int] = mapped_column(Integer, default=0)
    best_streak: Mapped[int] = mapped_column(Integer, default=0)
    stars: Mapped[int] = mapped_column(Integer, default=0)
    revenue: Mapped[int] = mapped_column(Integer, default=0)
    units: Mapped[int] = mapped_column(Integer, default=0)
    walked: Mapped[int] = mapped_column(Integer, default=0)
    tips: Mapped[int] = mapped_column(Integer, default=0)
    renown: Mapped[int] = mapped_column(Integer, default=0)
    reason: Mapped[str | None] = mapped_column(String(12))
    reveal: Mapped[dict | None] = mapped_column(JSON)
    question: Mapped[dict | None] = mapped_column(JSON)            # includes the answer key
    answer_choice: Mapped[int | None] = mapped_column(Integer)
    answer_correct: Mapped[bool | None] = mapped_column(Boolean)


# -- the Crier v2: printed editions and stamps (owned by services/crier.py) ------------

class CrierEdition(TimestampMixin, Base):
    """The town paper for one closed day: lead, items, price table, standings
    and teaser as one JSON document, built by the close (deterministic from the
    world seed). `polished` flips once the optional LLM pass has rewritten the
    lead headline and lede. JSON is always reassigned, never mutated."""

    __tablename__ = "crier_editions"
    __table_args__ = (UniqueConstraint("world_id", "world_day"),)
    id: Mapped[uuid.UUID] = uuid_pk()
    world_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("worlds.id"), index=True)
    world_day: Mapped[int] = mapped_column(Integer)
    data: Mapped[dict] = mapped_column(JSON, default=dict)
    polished: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false")


class CrierStamp(TimestampMixin, Base):
    """One reaction per student per item of an edition (structured, no text)."""

    __tablename__ = "crier_stamps"
    __table_args__ = (UniqueConstraint("world_id", "world_day", "item", "player_id"),)
    id: Mapped[uuid.UUID] = uuid_pk()
    world_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("worlds.id"), index=True)
    world_day: Mapped[int] = mapped_column(Integer)
    item: Mapped[str] = mapped_column(String(16))     # "lead" | "i1".."i5" | "prices" | "standings"
    player_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("players.id"))
    stamp: Mapped[str] = mapped_column(String(12))    # cheer | laugh | gasp | clip


# -- Pip v2: Call It, the daily forecast (owned by services/forecast.py) ---------------

class Forecast(TimestampMixin, Base):
    """One question per world day, the same for the whole class, built from
    PUBLIC state at the close that opens the day and resolved at the close that
    ends it. `spec` holds the prompt, options, reason chips (with a hidden key)
    and explanations; `outcome` is filled at resolution. JSON is reassigned."""

    __tablename__ = "forecasts"
    __table_args__ = (UniqueConstraint("world_id", "world_day"),)
    id: Mapped[uuid.UUID] = uuid_pk()
    world_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("worlds.id"), index=True)
    world_day: Mapped[int] = mapped_column(Integer)
    template: Mapped[str] = mapped_column(String(40))
    lo_id: Mapped[str] = mapped_column(String(40))
    good_id: Mapped[str | None] = mapped_column(String(40))
    state: Mapped[str] = mapped_column(String(10), default="open")   # open | resolved | void
    spec: Mapped[dict] = mapped_column(JSON, default=dict)
    outcome: Mapped[dict | None] = mapped_column(JSON)


class ForecastPick(TimestampMixin, Base):
    """A student's call: option, 1-3 feathers, a reason chip and an optional
    because. Revisable until the close; rewards and evidence are written once,
    at resolution."""

    __tablename__ = "forecast_picks"
    __table_args__ = (UniqueConstraint("forecast_id", "player_id"),)
    id: Mapped[uuid.UUID] = uuid_pk()
    world_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("worlds.id"), index=True)
    forecast_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("forecasts.id"), index=True)
    player_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("players.id"), index=True)
    world_day: Mapped[int] = mapped_column(Integer)
    pick: Mapped[str] = mapped_column(String(8))         # up | same | down
    confidence: Mapped[int] = mapped_column(Integer, default=1)
    reason: Mapped[str] = mapped_column(String(8))       # chip id
    because: Mapped[str | None] = mapped_column(Text)
    because_score: Mapped[int | None] = mapped_column(Integer)
    revisions: Mapped[int] = mapped_column(Integer, default=0)
    correct: Mapped[bool | None] = mapped_column(Boolean)
    reward: Mapped[dict | None] = mapped_column(JSON)    # {coins, renown, reason_score, ...}


# -- the finale: the town project (owned by services/project.py) ------------------------

class TownProject(TimestampMixin, Base):
    """A voluntary public good the class can fund together (the lighthouse).
    `state`: open | funded | lit | failed. `raised` is the running total of
    live contributions (the rows in project_contributions are the truth; the
    column is their sum, kept under the row lock). `params` holds the effect
    sizes fixed at the announcement. JSON is reassigned, never mutated."""

    __tablename__ = "town_projects"
    __table_args__ = (UniqueConstraint("world_id", "key"),)
    id: Mapped[uuid.UUID] = uuid_pk()
    world_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("worlds.id"), index=True)
    key: Mapped[str] = mapped_column(String(40), default="lighthouse")
    state: Mapped[str] = mapped_column(String(16), default="open")
    target: Mapped[int] = mapped_column(Integer)
    raised: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    announced_day: Mapped[int] = mapped_column(Integer)
    deadline_day: Mapped[int] = mapped_column(Integer)   # the close of this day decides it
    funded_day: Mapped[int | None] = mapped_column(Integer)
    lit_day: Mapped[int | None] = mapped_column(Integer)  # first day the effect is live
    params: Mapped[dict] = mapped_column(JSON, default=dict)


class ProjectContribution(TimestampMixin, Base):
    """One gift of coppers to the town project. Public by name. `refunded`
    flips when an unfunded project hands the coppers back at its deadline."""

    __tablename__ = "project_contributions"
    id: Mapped[uuid.UUID] = uuid_pk()
    world_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("worlds.id"), index=True)
    project_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("town_projects.id"), index=True)
    player_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("players.id"), index=True)
    world_day: Mapped[int] = mapped_column(Integer)
    coins: Mapped[int] = mapped_column(Integer)
    refunded: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false")


# -- the Auction Ring (stage 4) -------------------------------------------------

class RingCart(TimestampMixin, Base):
    """One cart at the Auction Ring: a caravan's falling asking price (kind
    "buy": the ringer is buying) or a visitor's climbing offer (kind "sell").
    The schedule is dealt once from the world's secret and never changes; the
    clock is the server's (`started_ms`, epoch milliseconds). `limit_price`
    (the host's hidden floor or limit) stays on the server until the reveal.
    `takers` is the ordered log of every unit that changed hands; JSON blobs
    are always reassigned, never mutated. Every cart counts against the day's
    bells, open or done."""

    __tablename__ = "ring_carts"
    __table_args__ = (UniqueConstraint("world_id", "player_id", "world_day", "ordinal"),)
    id: Mapped[uuid.UUID] = uuid_pk()
    world_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("worlds.id"), index=True)
    player_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("players.id"), index=True)
    world_day: Mapped[int] = mapped_column(Integer)
    ordinal: Mapped[int] = mapped_column(Integer, default=1)        # bell number of the day
    kind: Mapped[str] = mapped_column(String(4))                    # buy | sell
    good_id: Mapped[str] = mapped_column(String(40))
    host: Mapped[str] = mapped_column(String(40))                   # persona id (template.FOLK)
    status: Mapped[str] = mapped_column(String(8), default="open")  # open | done
    reason: Mapped[str | None] = mapped_column(String(12))          # sold_out | left | closed
    seed: Mapped[str] = mapped_column(String(120), default="")
    units: Mapped[int] = mapped_column(Integer)
    left: Mapped[int] = mapped_column(Integer)
    going: Mapped[int] = mapped_column(Integer)                     # going price at the bell
    open_price: Mapped[int] = mapped_column(Integer)
    limit_price: Mapped[int] = mapped_column(Integer)               # hidden until the reveal
    end_price: Mapped[int] = mapped_column(Integer)                 # the far end of the dial (public)
    step: Mapped[int] = mapped_column(Integer)                      # coppers per step
    step_ms: Mapped[int] = mapped_column(Integer)
    n_steps: Mapped[int] = mapped_column(Integer)                   # steps from open to the limit
    last_call_ms: Mapped[int] = mapped_column(Integer, default=2000)
    started_ms: Mapped[int] = mapped_column(BigInteger)
    step_done: Mapped[int] = mapped_column(Integer, default=-1)     # last step posted to the lane
    takers: Mapped[list] = mapped_column(JSON, default=list)
    mine_qty: Mapped[int] = mapped_column(Integer, default=0)
    mine_coins: Mapped[int] = mapped_column(Integer, default=0)     # paid (buy) or received (sell)
    stars: Mapped[int] = mapped_column(Integer, default=0)
    renown: Mapped[int] = mapped_column(Integer, default=0)
    reveal: Mapped[dict | None] = mapped_column(JSON)
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # Stage 5: what the bell dealt besides the schedule. {"stake": {...},
    # "rare": bool, "rivals": [{persona, k, price, qty, done}]}: the townsfolk
    # rivals' trigger prices are hidden until the cart is over.
    extra: Mapped[dict | None] = mapped_column(JSON)


# -- the rush, deepened (stage 4; owned by services/rush.py) --------------------------

class ShopBell(Base):
    """A merchant's bell rope: tokens that each ring one extra Shop Rush.
    Other systems grant them through `rush.grant_bell_token` (the errands
    chest, a streak milestone, a rank-up); `keys` remembers the most recent
    grant keys so the same milestone never pays twice. Held tokens are capped,
    so a rope can never be hoarded into a faucet."""

    __tablename__ = "shop_bells"
    player_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("players.id"), primary_key=True)
    world_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("worlds.id"), index=True)
    tokens: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    earned: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    spent: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    keys: Mapped[list] = mapped_column(JSON, default=list)


class ShopRegular(TimestampMixin, Base):
    """One townsperson who knows one shop: how often they have come by and
    how they were treated last time. `standing` runs from -2 (stormed out) to
    3 (fond); the rush deals returning regulars from these rows."""

    __tablename__ = "shop_regulars"
    __table_args__ = (UniqueConstraint("player_id", "persona_id"),)
    id: Mapped[uuid.UUID] = uuid_pk()
    world_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("worlds.id"), index=True)
    player_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("players.id"), index=True)
    persona_id: Mapped[str] = mapped_column(String(40))
    visits: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    units: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    spent: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    standing: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    last_day: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    last_good: Mapped[str | None] = mapped_column(String(40))
    last_note: Mapped[str | None] = mapped_column(String(16))


# -- stage 5: things to want, things to risk ------------------------------------------

class PatronEndowment(TimestampMixin, Base):
    """One plaque on the Patrons' Wall (services/patron.py): a town fixture a
    merchant endowed. Permanent. `tier` is lamp | bench | well | clock | statue;
    coppers added to the stone later grow the statue row's `coins`. `fixture`
    is the name on the brass ("The Rosy Loaf Bench"), fixed when it was cast."""

    __tablename__ = "patron_endowments"
    __table_args__ = (UniqueConstraint("player_id", "tier"),)
    id: Mapped[uuid.UUID] = uuid_pk()
    world_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("worlds.id"), index=True)
    player_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("players.id"), index=True)
    tier: Mapped[str] = mapped_column(String(12))
    fixture: Mapped[str] = mapped_column(String(120))
    coins: Mapped[int] = mapped_column(Integer, default=0)
    world_day: Mapped[int] = mapped_column(Integer, default=0)
    seq: Mapped[int] = mapped_column(Integer, default=0)       # order of giving in the world


class RingPrize(TimestampMixin, Base):
    """A merchant's go at the week's prize cart (services/ring.py): one kit
    piece at Fine grade, or the Ring's own trophy, on a falling price with
    townsfolk rivals whose prices stay hidden until it is over. One a week."""

    __tablename__ = "ring_prizes"
    __table_args__ = (UniqueConstraint("world_id", "player_id", "week"),)
    id: Mapped[uuid.UUID] = uuid_pk()
    world_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("worlds.id"), index=True)
    player_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("players.id"), index=True)
    week: Mapped[int] = mapped_column(Integer)
    world_day: Mapped[int] = mapped_column(Integer)
    piece_id: Mapped[str] = mapped_column(String(60))
    grade: Mapped[int] = mapped_column(Integer, default=1)
    status: Mapped[str] = mapped_column(String(8), default="open")   # open | won | lost
    seed: Mapped[str] = mapped_column(String(120), default="")
    worth: Mapped[int] = mapped_column(Integer)
    open_price: Mapped[int] = mapped_column(Integer)
    floor_price: Mapped[int] = mapped_column(Integer)                # hidden until the reveal
    step: Mapped[int] = mapped_column(Integer)
    step_ms: Mapped[int] = mapped_column(Integer)
    n_steps: Mapped[int] = mapped_column(Integer)
    started_ms: Mapped[int] = mapped_column(BigInteger)
    rivals: Mapped[list] = mapped_column(JSON, default=list)         # hidden prices included
    paid: Mapped[int] = mapped_column(Integer, default=0)
    stars: Mapped[int] = mapped_column(Integer, default=0)
    renown: Mapped[int] = mapped_column(Integer, default=0)
    reveal: Mapped[dict | None] = mapped_column(JSON)
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class GrandOrder(TimestampMixin, Base):
    """The Caravan's weekly grand order (services/caravan.py): a visitor wants
    `qty` of a good the merchant makes, by the close of `deadline_day`, at
    `unit` coppers each. offered -> accepted -> filled | missed, or declined."""

    __tablename__ = "grand_orders"
    __table_args__ = (UniqueConstraint("world_id", "player_id", "week"),)
    id: Mapped[uuid.UUID] = uuid_pk()
    world_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("worlds.id"), index=True)
    player_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("players.id"), index=True)
    week: Mapped[int] = mapped_column(Integer)
    visitor: Mapped[str] = mapped_column(String(40))                 # persona id
    good_id: Mapped[str] = mapped_column(String(40))
    qty: Mapped[int] = mapped_column(Integer)
    unit: Mapped[int] = mapped_column(Integer)
    market_unit: Mapped[int] = mapped_column(Integer, default=0)     # going price when offered
    offered_day: Mapped[int] = mapped_column(Integer)
    deadline_day: Mapped[int] = mapped_column(Integer)
    status: Mapped[str] = mapped_column(String(10), default="offered")
    settled_day: Mapped[int | None] = mapped_column(Integer)
