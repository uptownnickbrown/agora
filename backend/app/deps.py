"""FastAPI dependencies: DB session, auth, role guards, world scoping."""
from __future__ import annotations

import contextvars
import uuid
from typing import Annotated, AsyncIterator

from fastapi import Depends, Header, HTTPException, Path, Request
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from .db import make_engine, make_session_factory
from .models import Player, User, World
from .services import locking
from .services.auth import resolve_session
from .services.worlds import instructor_for_world

_session_factory: async_sessionmaker | None = None

# The request's session, for CommitBeforeResponse (main.py). Dependency
# teardown can run AFTER the response is sent, so committing there leaves a
# window where a client's immediate follow-up request reads stale state —
# the middleware commits before the first response byte instead.
current_db_session: contextvars.ContextVar[AsyncSession | None] = \
    contextvars.ContextVar("current_db_session", default=None)


def set_session_factory(factory: async_sessionmaker) -> None:
    global _session_factory
    _session_factory = factory


async def get_db() -> AsyncIterator[AsyncSession]:
    global _session_factory
    if _session_factory is None:
        _session_factory = make_session_factory(make_engine())
    async with _session_factory() as session:
        token = current_db_session.set(session)
        try:
            yield session
            await session.commit()  # safety net; middleware usually beat us
        except Exception:
            await session.rollback()
            raise
        finally:
            current_db_session.reset(token)


DB = Annotated[AsyncSession, Depends(get_db)]


async def current_user(db: DB, authorization: str = Header(default="")) -> User:
    if not authorization.startswith("Bearer "):
        raise HTTPException(401, "missing bearer token")
    user = await resolve_session(db, authorization.removeprefix("Bearer "))
    if user is None:
        raise HTTPException(401, "invalid or expired session")
    return user


CurrentUser = Annotated[User, Depends(current_user)]


async def world_from_path(db: DB, world_id: uuid.UUID = Path()) -> World:
    world = await db.get(World, world_id)
    if world is None:
        raise HTTPException(404, "world not found")
    return world


WorldDep = Annotated[World, Depends(world_from_path)]


# -- the world gate (see services/locking.py) -----------------------------------------
#
# Every mutating request takes its world's gate before its first row lock.
# Keys are (METHOD, route path template).

# Requests that write another player's rows (the book and its counterparties,
# a classmate's till and shelf) take the gate EXCLUSIVELY, so no other
# mutation of the world is in flight while they run: no lock-order cycles
# between two students, and nothing stale. The playtest kit (/dev/...) moves
# days and classmates around and is always exclusive.
EXCLUSIVE_ROUTES = frozenset({
    ("POST", "/worlds/{world_id}/orders"),
    ("DELETE", "/worlds/{world_id}/orders/{order_id}"),
    ("POST", "/worlds/{world_id}/shops/{player_id}/buy"),
    # The Auction Ring: every step of a cart is a sweep through the lane that
    # settles the classmates it fills, and any ring POST posts the due steps
    # of every open cart in the world (services/ring.py).
    ("POST", "/worlds/{world_id}/ring/carts"),
    ("POST", "/worlds/{world_id}/ring/carts/{cart_id}/tick"),
    ("POST", "/worlds/{world_id}/ring/carts/{cart_id}/grab"),
    ("POST", "/worlds/{world_id}/ring/carts/{cart_id}/sell"),
})
EXCLUSIVE_PREFIXES = ("/dev/",)

# Requests that must NOT take the gate or the player lock in the dependency:
# the pulse takes its own exclusive gate inside townsfolk.pulse (holding the
# shared one first would be an upgrade, and holding the caller's row while
# queueing for the tick is what used to deadlock a class of market screens);
# the two instructor routes below do no game writes and may be slow.
UNGATED_ROUTES = frozenset({
    ("POST", "/worlds/{world_id}/market/pulse"),
    ("POST", "/worlds/{world_id}/instructor/interventions/preview"),
    ("POST", "/worlds/{world_id}/instructor/digest/send"),
    # Rewrites the playbook's prose with a model and stores it in memory: no
    # game write, and it may take half a minute.
    ("POST", "/worlds/{world_id}/instructor/playbook/polish"),
})


def gate_mode(request: Request) -> str | None:
    """None (reads, and the ungated routes), "shared" or "exclusive"."""
    if request.method in ("GET", "HEAD", "OPTIONS"):
        return None
    route = request.scope.get("route")
    path = getattr(route, "path", None) or request.url.path
    key = (request.method, path)
    if key in UNGATED_ROUTES:
        return None
    if key in EXCLUSIVE_ROUTES or path.startswith(EXCLUSIVE_PREFIXES):
        return locking.EXCLUSIVE
    return locking.SHARED


async def current_player(request: Request, db: DB, world: WorldDep,
                         user: CurrentUser) -> Player:
    from sqlalchemy import select

    q = select(Player).where(Player.world_id == world.id,
                             Player.user_id == user.id)
    # Mutating requests take the world gate FIRST (shared for a request that
    # only touches its own player, exclusive for the routes above), re-read
    # the world if they had to queue for it (a close may have turned the day
    # meanwhile), and then lock the player row: coins, effort and inventory
    # all hang off it, and two simultaneous actions (double-click, two tabs)
    # must serialize rather than double-spend. Reads stay lock-free.
    mode = gate_mode(request)
    if mode is not None:
        await locking.enter_world(db, world, exclusive=mode == locking.EXCLUSIVE)
        q = q.with_for_update()
    player = await db.scalar(q)
    if player is None:
        raise HTTPException(403, "you are not enrolled in this world")
    return player


CurrentPlayer = Annotated[Player, Depends(current_player)]


async def require_instructor(request: Request, db: DB, world: WorldDep,
                             user: CurrentUser) -> User:
    if not user.is_platform_admin and await instructor_for_world(db, world) != user.id:
        raise HTTPException(403, "instructor access required")
    # An instructor's mutation (an intervention, a manual close, a week
    # advance, a settings change) rewrites the world row and often every
    # merchant: it takes the gate exclusively and works from a fresh world.
    if gate_mode(request) is not None:
        await locking.enter_world(db, world, exclusive=True)
    return user


Instructor = Annotated[User, Depends(require_instructor)]


async def require_admin(user: CurrentUser) -> User:
    if not user.is_platform_admin:
        raise HTTPException(403, "platform admin required")
    return user


Admin = Annotated[User, Depends(require_admin)]
