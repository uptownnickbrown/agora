"""Model calls: keeping the database out of them, one request shape, one budget.

A model call can take tens of seconds. A request that awaits one with its
transaction open keeps, for all of that time, (a) the acting player's row
lock, (b) the world's gate (services/locking.py), which every order, tick and
close in that world queues behind, and (c) a pooled connection: fifteen slow
replies and unrelated worlds queue for a connection too.

So every model call in the app is bracketed the same way:

    released = await release_for_model(db)   # after ALL reads, right before the call
    try:
        reply = await ask(client, "pip_chat", world=world, system=..., messages=...)
    finally:
        if released:
            await reenter(db, world, player)  # fresh short transaction, same locks

Everything written before the call is committed by the release (a chat message
is saved even if the reply never arrives). Everything read before it is stale
afterwards: `reenter` takes the gate again, re-reads the world and locks and
re-reads the acting player, and the caller re-checks any rule it decided on
before the call (a daily cap, "already answered today").

`ask` is the one place a request is shaped. Each call site names a ROUTE (which
model setting, how much thinking, how many tokens, how long to wait); `ask`
sends it, prices it against the world's daily spend, and returns the joined
text. Anything that is not a usable answer (a refusal, a reply cut off at
max_tokens, an empty reply, an API error, a timeout) raises, and every caller
already turns an exception into its canned fallback.

The daily budget is money, not tokens: each call is priced from its model and
its usage (input, output, cache reads, cache writes) in integer micro-dollars
and counted against the world's cap for the day (`AGORA_LLM_DAILY_BUDGET_CENTS`,
or `World.config["llm_daily_budget_cents"]` for one world). An exhausted budget
means canned output until the next world day.
"""
from __future__ import annotations

import asyncio
import logging
import math
import time
from collections import deque
from dataclasses import dataclass, field

from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import SessionTransactionOrigin

from ..models import Player, World

log = logging.getLogger("agora.llm")


async def release_for_model(db: AsyncSession | None) -> bool:
    """End the session's transaction so nothing is held while a model thinks.
    Returns True when the session is now outside any transaction.

    The one case it leaves alone is a transaction the caller opened explicitly
    (`async with db.begin():`, or a savepoint): committing inside that block
    would break it. Requests and worker jobs never do that around a model
    call; scripts and tests that do are single callers with nobody to block.
    """
    if db is None:
        return False
    tx = db.sync_session.get_transaction()
    if tx is None:
        return True
    if tx.origin is not SessionTransactionOrigin.AUTOBEGIN or db.in_nested_transaction():
        return False
    await db.commit()
    return True


async def reenter(db: AsyncSession, world: World, player: Player | None = None) -> None:
    """After the model call: start the short transaction the result is written
    in. Takes the world's gate before any row (shared, like the request that
    started it), re-reads the world, and locks and re-reads the acting player
    when there is one."""
    from ..services import locking

    if player is not None:
        await locking.relock_actor(db, world, player)
    else:
        await locking.enter_world(db, world)


# -- routes -----------------------------------------------------------------------------

@dataclass(frozen=True)
class Route:
    """How one kind of call is asked. `model_setting` names the Settings field
    holding the model id. `thinking` is "off" (as little as the model allows)
    or "adaptive" (the model decides, scaled by `effort`). `max_tokens` covers
    thinking AND the reply, so it is sized for both."""
    name: str
    model_setting: str
    effort: str
    thinking: str
    max_tokens: int
    timeout_s: float
    max_retries: int = 1


ROUTES: dict[str, Route] = {r.name: r for r in (
    # Grading a written answer decides mastery, so it thinks (briefly). Measured
    # on 155 hand-labelled answers (docs/design/MODEL_EVAL.md): with thinking off,
    # 18% of wrong-but-plausible answers scored 50 or more; with adaptive
    # thinking at low effort, 1%, for about $0.00014 a call and 1.8 s.
    Route("grade", "model_grader", "low", "adaptive", 2000, 30.0),
    # Haiku: short, high-volume, latency-felt. No thinking; the reply is a line.
    Route("crier_polish", "model_classify", "low", "off", 600, 20.0),
    Route("caravan_line", "model_classify", "low", "off", 300, 2.5, max_retries=0),
    # Sonnet: the tutor. Chat and the refine/appeal loop think only when a
    # question needs it (adaptive at low effort skips thinking on most simple
    # turns); writing a fresh question thinks more.
    Route("pip_chat", "model_tutor", "low", "adaptive", 2500, 25.0),
    Route("refine", "model_tutor", "low", "adaptive", 2000, 25.0),
    Route("appeal", "model_tutor", "low", "adaptive", 2000, 25.0),
    Route("generate", "model_tutor", "medium", "adaptive", 8000, 60.0),
    Route("explain", "model_tutor", "low", "adaptive", 1500, 60.0),   # scripts/gen_explanations.py
    # Opus: the weekly lecture playbook, instructor-facing, once a week.
    Route("playbook", "model_playbook", "medium", "adaptive", 12000, 150.0),
)}


def _model_family(model: str) -> str:
    return model.removeprefix("anthropic.")


def _supports_effort(model: str) -> bool:
    """`output_config.effort` 400s on Haiku 4.5 and the 3.x line."""
    m = _model_family(model)
    return not (m.startswith("claude-haiku-4") or m.startswith("claude-3"))


def _thinking_param(route: Route, model: str) -> dict | None:
    """The `thinking` field for this route on this model, or None to omit it.
    "adaptive" is the default on every current model, so it is omitted. "off"
    is spelled per model: Haiku 5.5 (and the older models) take `disabled`,
    Sonnet 5.5 rejects `disabled` and takes `between_tools`, and Opus 5.5
    cannot turn thinking off at all (low effort is its only lever)."""
    if route.thinking != "off":
        return None
    m = _model_family(model)
    if m.startswith("claude-sonnet-5-5"):
        return {"type": "between_tools"}
    if m.startswith(("claude-opus-5-5", "claude-fable", "claude-mythos")):
        return None
    return {"type": "disabled"}


# -- prices -------------------------------------------------------------------------------

# USD per million tokens: (input, 5-minute cache write, cache read, output).
# Source: platform.claude.com/docs/en/about-claude/pricing (checked 2026-12-01).
# Because the unit is $/MTok, tokens x price is micro-dollars exactly.
PRICES: dict[str, tuple[float, float, float, float]] = {
    "claude-haiku-5-5": (0.10, 0.125, 0.01, 0.50),
    "claude-sonnet-5-5": (2.00, 2.50, 0.10, 10.00),
    "claude-opus-5-5": (4.00, 5.00, 0.20, 20.00),
    # The previous tiers, so pointing a setting back at one still prices right.
    "claude-haiku-4-5": (1.00, 1.25, 0.10, 5.00),
    "claude-sonnet-4-6": (3.00, 3.75, 0.30, 15.00),
    "claude-opus-4-8": (5.00, 6.25, 0.50, 25.00),
}
HAIKU_55_LONG_PROMPT = 100_000          # above this many prompt tokens Haiku 5.5 bills higher
HAIKU_55_LONG = (0.50, 0.625, 0.05, 2.50)
_UNKNOWN = max(PRICES.values(), key=lambda p: p[3])   # an unknown model is priced dear, never free


def price_of(model: str, prompt_tokens: int = 0) -> tuple[float, float, float, float]:
    m = _model_family(model)
    if m == "claude-haiku-5-5" and prompt_tokens > HAIKU_55_LONG_PROMPT:
        return HAIKU_55_LONG
    return PRICES.get(m, _UNKNOWN)


def cost_micros(model: str, usage: dict) -> int:
    """What one call cost, in integer micro-dollars (rounded up)."""
    inp, cw, cr, out = (int(usage.get(k) or 0) for k in
                        ("input_tokens", "cache_creation_input_tokens",
                         "cache_read_input_tokens", "output_tokens"))
    p_in, p_cw, p_cr, p_out = price_of(model, inp + cw + cr)
    return math.ceil(inp * p_in + cw * p_cw + cr * p_cr + out * p_out)


# -- the daily budget (per world, per world day) -------------------------------------------

_SPEND: dict[str, int] = {}   # f"{world_id}:{day}" -> micro-dollars (in-process)


def _day_key(world: World) -> str:
    return f"{world.id}:{world.world_day}"


def daily_cap_micros(world: World) -> int:
    """The world's cap for today in micro-dollars: the world's own knob when
    it has one, else the server default. A malformed knob falls back."""
    from ..config import get_settings

    cents = get_settings().llm_daily_budget_cents
    own = (getattr(world, "config", None) or {}).get("llm_daily_budget_cents")
    if isinstance(own, (int, float)) and not isinstance(own, bool) and own >= 0:
        cents = own
    return int(cents * 10_000)


_HELD: dict[str, int] = {}    # the same key -> micro-dollars held for calls still in flight


def spent_micros(world: World) -> int:
    """Spent today plus what is held for calls that have not come back yet, so
    a burst of simultaneous calls cannot all pass the cap before any is billed."""
    key = _day_key(world)
    return _SPEND.get(key, 0) + _HELD.get(key, 0)


def _hold_for(route: Route, model: str) -> int:
    """What a call on this route is held at until it is billed: its whole
    output allowance at the model's output price."""
    return math.ceil(route.max_tokens * price_of(model)[3])


def record_spend(world: World, micros: int) -> None:
    key = _day_key(world)
    _SPEND[key] = _SPEND.get(key, 0) + max(0, int(micros))


# -- one call ---------------------------------------------------------------------------------

class ModelUnavailable(Exception):
    """The model gave nothing usable. `reason` is refusal | truncated | empty |
    budget (the class's daily cap has no room; nothing was sent);
    API errors and timeouts arrive as their own exceptions. Callers treat all
    of them the same way: canned output."""

    def __init__(self, reason: str, reply: "Reply | None" = None):
        super().__init__(reason)
        self.reason, self.reply = reason, reply


@dataclass
class Reply:
    route: str
    model: str
    text: str
    stop_reason: str
    usage: dict = field(default_factory=dict)
    cost_micros: int = 0
    latency_s: float = 0.0


CALL_LOG: deque = deque(maxlen=200)   # recent calls (no content), for ops and the smoke test


def _usage(response) -> dict:
    u = getattr(response, "usage", None)
    if u is None:
        return {}
    return {k: int(getattr(u, k, 0) or 0) for k in
            ("input_tokens", "output_tokens", "cache_read_input_tokens",
             "cache_creation_input_tokens")}


def _text(response) -> str:
    """Every text block, joined. Thinking blocks (empty under the default
    display) and anything else are skipped; position means nothing."""
    return "".join(getattr(b, "text", "") or "" for b in (getattr(response, "content", None) or [])
                   if getattr(b, "type", "") == "text")


def _tidy(messages: list[dict]) -> list[dict]:
    """A conversation the API accepts: it starts with the student (a history
    window can begin on Pip's side) and ends with the student, never with an
    assistant turn, which would be a prefill and is rejected."""
    out = list(messages)
    while out and out[0].get("role") == "assistant":
        out.pop(0)
    if not out or out[-1].get("role") != "user":
        raise ValueError("a model request must end with a user turn")
    return out


def request_for(route: Route, model: str, *, system, messages: list[dict],
                json_schema: dict | None = None) -> dict:
    """The keyword arguments for `messages.create`. No sampling parameters,
    no budget_tokens, no prefill: all three are rejected on the 5.5 models."""
    kw: dict = {"model": model, "max_tokens": route.max_tokens,
                "system": system, "messages": _tidy(messages)}
    out_cfg: dict = {}
    if _supports_effort(model):
        out_cfg["effort"] = route.effort
    if json_schema is not None:
        out_cfg["format"] = {"type": "json_schema", "schema": json_schema}
    if out_cfg:
        kw["output_config"] = out_cfg
    thinking = _thinking_param(route, model)
    if thinking is not None:
        kw["thinking"] = thinking
    return kw


async def ask(client, route_name: str, *, world: World | None, system,
              messages: list[dict], json_schema: dict | None = None) -> Reply:
    """Send one request on `route_name` and return the reply, or raise.
    The call is priced and counted against `world`'s day whatever the
    outcome (a refused or cut-off call is still billed)."""
    from ..config import get_settings

    route = ROUTES[route_name]
    model = getattr(get_settings(), route.model_setting)
    kw = request_for(route, model, system=system, messages=messages, json_schema=json_schema)
    scoped = getattr(client, "with_options", None)
    if callable(scoped):
        client = scoped(timeout=route.timeout_s, max_retries=route.max_retries)
    # Check and hold in one step (no await between): callers check the budget
    # before they release their transaction, so several can arrive here having
    # all passed that check. The ones the cap has no room for stop here.
    key, held = None, 0
    if world is not None:
        if daily_cap_micros(world) - spent_micros(world) <= 0:
            raise ModelUnavailable("budget")
        key, held = _day_key(world), _hold_for(route, model)
        _HELD[key] = _HELD.get(key, 0) + held
    started = time.monotonic()
    try:
        response = await asyncio.wait_for(client.messages.create(**kw),
                                          timeout=route.timeout_s + 0.5)
    finally:
        if key is not None:
            left = _HELD.get(key, 0) - held
            if left > 0:
                _HELD[key] = left
            else:
                _HELD.pop(key, None)
    usage = _usage(response)
    reply = Reply(route=route.name, model=model, text=_text(response).strip(),
                  stop_reason=getattr(response, "stop_reason", None) or "end_turn",
                  usage=usage, cost_micros=cost_micros(model, usage),
                  latency_s=round(time.monotonic() - started, 3))
    if world is not None:
        record_spend(world, reply.cost_micros)
    CALL_LOG.append({"route": reply.route, "model": model, "stop_reason": reply.stop_reason,
                     **usage, "cost_micros": reply.cost_micros, "latency_s": reply.latency_s})
    log.info("llm %s model=%s stop=%s in=%s out=%s cache_read=%s cache_write=%s "
             "cost_micros=%s latency=%.2fs", reply.route, model, reply.stop_reason,
             usage.get("input_tokens"), usage.get("output_tokens"),
             usage.get("cache_read_input_tokens"), usage.get("cache_creation_input_tokens"),
             reply.cost_micros, reply.latency_s)
    # A refusal is checked before the content is read: its content can be
    # empty or a partial that must not be shown.
    if reply.stop_reason == "refusal":
        raise ModelUnavailable("refusal", reply)
    if reply.stop_reason == "max_tokens":
        raise ModelUnavailable("truncated", reply)
    if not reply.text:
        raise ModelUnavailable("empty", reply)
    return reply
