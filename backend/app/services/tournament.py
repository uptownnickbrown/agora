"""The Market Wars: week seven's four-day race between the houses.

Rules (all of it public, and shown at the Guild Hall):

* A house scores from what its members DO on the tournament days: renown
  earned, rush stars, errands completed, forecasts called right and fish put
  back at the docks. Each source has a points value and a per-merchant daily
  cap, so no single trick wins the week.
* Every day has a HOUSE OBJECTIVE (a seeded deal from a small pool, fixed when
  the Wars begin). A house that reaches the day's target together earns a
  bonus.
* Houses are not all the same size, so each day's points are scaled by
  (largest house / this house): a house of four that works as hard as a house
  of five scores the same.
* When the last day has settled the Crier names the champion house (a banner
  for every member's shop and a title) and three individual honours: the best
  rush, the best forecaster and the best steward.

Nothing here is stored as a running total. The schedule lives in the
`tournament_start` event's payload; the race is RECOMPUTED from econ_events
on every read (renown, rush_finished, errand_done, forecast_reward,
forecast_called, fishing_release), so it is stable under re-computation and
can be audited from the log. The daily and final tallies the close emits
(`tournament_day`, `tournament_final`) are snapshots of that same function;
events written after the final bell never count.

Reads never write. The only writers are the scripted beats (`start`,
`mark_end`) and `close_hook`, all of which run inside the daily close, under
the world's exclusive gate with every human player locked.
"""
from __future__ import annotations

import math
import random
import uuid
from dataclasses import dataclass, field

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from ..models import (
    CrierPost,
    EconEvent,
    Player,
    PlayerAchievement,
    ScheduledEvent,
    Team,
    World,
)
from . import profile as profile_svc
from .common import emit
from .worlds import seed_root

TITLE = "The Market Wars"
DEFAULT_DAYS = 4

# -- what scores ---------------------------------------------------------------------
# key -> (label, points per unit, units that count per merchant per day)
SOURCES: dict[str, dict] = {
    "renown": {"label": "Renown earned", "unit": "renown", "points": 1, "cap": 120,
               "where": "guild"},
    "stars": {"label": "Rush stars", "unit": "stars", "points": 6, "cap": 15,
              "where": "shop"},
    "errands": {"label": "Errands done", "unit": "errands", "points": 10, "cap": 3,
                "where": "guild"},
    "calls": {"label": "Forecasts called right", "unit": "calls", "points": 25, "cap": 1,
              "where": "roost"},
    "steward": {"label": "Fish put back", "unit": "fish", "points": 5, "cap": 5,
                "where": "docks"},
}
# Counted for the "Weather Eyes" objective only: a call placed, right or wrong.
PLACED = {"label": "Forecasts placed", "unit": "forecasts", "points": 0, "cap": 1,
          "where": "roost"}
_COUNTS = {**SOURCES, "placed": PLACED}

BONUS_PER_MEMBER = 40
OBJECTIVES: dict[str, dict] = {
    "stars": {
        "title": "Ring the Bells", "source": "stars", "per_member": 2.0,
        "blurb": "Open the shutters. Every rush star earned on the Row today counts "
                 "for your house."},
    "errands": {
        "title": "The Town's Business", "source": "errands", "per_member": 1.5,
        "blurb": "The Guild has errands for everyone. Tick them off together."},
    "calls": {
        "title": "Weather Eyes", "source": "placed", "per_member": 0.5,
        "blurb": "Call tomorrow at Pip's Roost. Every forecast placed counts, right "
                 "or wrong."},
    "steward": {
        "title": "Mind the Harbour", "source": "steward", "per_member": 0.5,
        "blurb": "Put fish back at the Docks. The house that looks after the water "
                 "earns the day's bonus."},
    "renown": {
        "title": "Make a Name", "source": "renown", "per_member": 40.0,
        "blurb": "Earn renown any way you like. The house that is talked about wins "
                 "the day."},
}

# -- prizes --------------------------------------------------------------------------
CHAMPION_ACHIEVEMENT = "market_wars_champion"
BANNER_COSMETIC = "banner_wars"
HONOURS: dict[str, dict] = {
    "best_rush": {"achievement": "wars_best_rush", "title": "Bell of the Wars",
                  "label": "Best rush", "unit": "stars"},
    "best_forecaster": {"achievement": "wars_best_forecaster", "title": "Oracle of the Wars",
                        "label": "Best forecaster", "unit": "calls right"},
    "best_steward": {"achievement": "wars_best_steward", "title": "Keeper of the Harbour",
                     "label": "Best steward", "unit": "fish put back", "min": 3},
}
TITLES: dict[str, str] = {
    CHAMPION_ACHIEVEMENT: "Champion of the Market Wars",
    **{h["achievement"]: h["title"] for h in HONOURS.values()},
}
# What the achievement lists call them (api/finale.py registers these with
# fun.ACHIEVEMENTS at startup; otherwise the ids would be title-cased).
ACHIEVEMENT_NAMES: dict[str, str] = {
    CHAMPION_ACHIEVEMENT: "Market Wars Champion",
    **{h["achievement"]: h["title"] for h in HONOURS.values()},
}

_EVENT_KINDS = ("renown", "rush_finished", "errand_done", "forecast_reward",
                "forecast_called", "fishing_release")
# Renown that was handed out, not earned: never scores.
# patron and bell_overflow renown is already granted unscored; listed as belt and braces.
_SKIP_REASONS = frozenset({"seed", "demo_furnish", "dev", "dev_grant", "dev_preset",
                           "patron", "bell_overflow",
                           # numbers round, directive 4: renown that coppers set off.
                           "project_gift"})
# Achievements whose trigger is a purchase with coppers: their renown lifts rank
# like any other but never scores for a house (a 1,200-copper lamp earned
# "Patron of the Town" and moved Quill up a place). Patrons' Wall plaques, the
# lighthouse gifts and a licence bought at the Crown's auction. Kit, fronts,
# spots and grades grant no achievement or renown at all
# (tests/test_numbers_backend.py buys each during the Wars).
BOUGHT_ACHIEVEMENTS = frozenset({"patron", "first_patron", "lighthouse_patron",
                                 "lighthouse_founder", "monopolist"})


# =============================================================================
# the window: when the Wars run, and with which objectives
# =============================================================================

@dataclass
class Window:
    first_day: int
    last_day: int
    objectives: list[str]
    sizes: dict[str, int] | None       # team id -> members when the Wars began (frozen)
    start_id: int | None               # the tournament_start event, None when derived
    final_id: int | None = None
    final: dict | None = None
    ending: bool = False               # the tournament_end beat has fired
    derived: bool = False              # no start event: a stage set by hand (dev scene)

    @property
    def days(self) -> list[int]:
        return list(range(self.first_day, self.last_day + 1))

    @property
    def of(self) -> int:
        return self.last_day - self.first_day + 1

    def index(self, day: int) -> int:
        """1-based tournament day for a world day, clamped to the window."""
        return max(1, min(self.of, day - self.first_day + 1))

    def objective_on(self, day: int) -> str:
        keys = self.objectives or list(OBJECTIVES)
        return keys[(self.index(day) - 1) % len(keys)]


def deal_objectives(world: World, first_day: int, n_days: int) -> list[str]:
    """The day-by-day objectives: a seeded shuffle of the pool, so every class
    gets its own order and nobody can read it off a world id."""
    rng = random.Random(f"wars:{seed_root(world)}:{first_day}")
    pool = sorted(OBJECTIVES)
    rng.shuffle(pool)
    return [pool[i % len(pool)] for i in range(max(1, n_days))]


async def _latest(db: AsyncSession, world: World, kind: str, after_id: int | None = None):
    q = select(EconEvent).where(EconEvent.world_id == world.id, EconEvent.kind == kind)
    if after_id is not None:
        q = q.where(EconEvent.id > after_id)
    return await db.scalar(q.order_by(EconEvent.id.desc()).limit(1))


async def window(db: AsyncSession, world: World) -> Window | None:
    """The most recent Market Wars of this world, or None if there has never
    been one. Read-only."""
    start = await _latest(db, world, "tournament_start")
    if start is not None:
        p = start.payload or {}
        first = int(p.get("first_day") or start.world_day + 1)
        last = p.get("last_day")
        if last is None:
            # A start event written before the schedule rode in its payload.
            last = await db.scalar(select(func.min(ScheduledEvent.world_day)).where(
                ScheduledEvent.world_id == world.id,
                ScheduledEvent.kind == "tournament_end",
                ScheduledEvent.world_day >= first))
        last = int(last) if last is not None and int(last) >= first else first + DEFAULT_DAYS - 1
        win = Window(first_day=first, last_day=last,
                     objectives=list(p.get("objectives") or
                                     deal_objectives(world, first, last - first + 1)),
                     sizes=({str(k): int(v) for k, v in p["sizes"].items()}
                            if p.get("sizes") else None),
                     start_id=start.id)
        final = await _latest(db, world, "tournament_final", after_id=start.id)
        if final is not None:
            win.final_id, win.final = final.id, dict(final.payload or {})
            ended = win.final.get("last_day")
            if ended is not None and first <= int(ended) < win.last_day:
                win.last_day = int(ended)          # the bell rang early
        win.ending = (await _latest(db, world, "tournament_end", after_id=start.id)) is not None
        return win
    if world.state != "tournament":
        return None
    # The stage was set by hand (the playtest kit's scene, or a state flip):
    # the Wars run from that day for the usual four.
    scene = await db.scalar(
        select(EconEvent).where(EconEvent.world_id == world.id, EconEvent.kind == "dev_scene")
        .order_by(EconEvent.id.desc()).limit(1))
    first = world.world_day
    if scene is not None and (scene.payload or {}).get("variant") == "tournament":
        first = int(scene.world_day)
    last = first + DEFAULT_DAYS - 1
    win = Window(first_day=first, last_day=last,
                 objectives=deal_objectives(world, first, DEFAULT_DAYS),
                 sizes=None, start_id=None, derived=True)
    if scene is not None:
        final = await _latest(db, world, "tournament_final", after_id=scene.id)
        if final is not None:
            win.final_id, win.final = final.id, dict(final.payload or {})
    return win


def status_of(world: World, win: Window | None) -> str:
    """idle (never begun, or stood down) | active | over."""
    if win is None:
        return "idle"
    if win.final is not None:
        return "over"
    return "active" if world.state == "tournament" else "idle"


# =============================================================================
# the tally: a pure function of the event log
# =============================================================================

@dataclass
class Tally:
    win: Window
    players: dict[uuid.UUID, Player]
    teams: dict[uuid.UUID, Team]
    sizes: dict[uuid.UUID, int]
    handicap: int
    # units[player][day][count key], already capped
    units: dict[uuid.UUID, dict[int, dict[str, int]]] = field(default_factory=dict)
    best_rush: dict[uuid.UUID, tuple] = field(default_factory=dict)   # (stars, revenue, -id)
    released: dict[uuid.UUID, int] = field(default_factory=dict)      # uncapped, for the honour

    # -- merchants ---------------------------------------------------------
    def counts(self, player: Player) -> bool:
        """Does this merchant score for a house? Demo drop-ins play but do not."""
        return (not player.is_npc and not player.is_visitor and player.team_id is not None
                and self.sizes.get(player.team_id, 0) > 0)

    def units_of(self, pid: uuid.UUID, day: int, key: str) -> int:
        return self.units.get(pid, {}).get(day, {}).get(key, 0)

    def points_of(self, pid: uuid.UUID, day: int) -> int:
        row = self.units.get(pid, {}).get(day, {})
        return sum(row.get(k, 0) * SOURCES[k]["points"] for k in SOURCES)

    def total_of(self, pid: uuid.UUID) -> int:
        return sum(self.points_of(pid, d) for d in self.win.days)

    def members(self, team_id: uuid.UUID) -> list[Player]:
        return [p for p in self.players.values() if p.team_id == team_id and self.counts(p)]

    # -- houses ------------------------------------------------------------
    def objective(self, team_id: uuid.UUID, day: int) -> dict:
        key = self.win.objective_on(day)
        spec = OBJECTIVES[key]
        size = self.sizes.get(team_id, 0)
        target = max(1, math.ceil(spec["per_member"] * size))
        progress = sum(self.units_of(p.id, day, spec["source"]) for p in self.members(team_id))
        met = size > 0 and progress >= target
        return {"key": key, "title": spec["title"], "blurb": spec["blurb"],
                "source": spec["source"], "unit": _COUNTS[spec["source"]]["unit"],
                "where": _COUNTS[spec["source"]]["where"],
                "target": target, "progress": min(progress, target) if met else progress,
                "met": met, "bonus": BONUS_PER_MEMBER * size}

    def house_day(self, team_id: uuid.UUID, day: int) -> dict:
        size = self.sizes.get(team_id, 0)
        raw = sum(self.points_of(p.id, day) for p in self.members(team_id))
        obj = self.objective(team_id, day)
        bonus = obj["bonus"] if obj["met"] else 0
        score = ((raw + bonus) * self.handicap) // size if size else 0
        return {"day": day, "raw": raw, "bonus": bonus, "score": score, "met": obj["met"]}

    def board(self, through_day: int | None = None) -> list[dict]:
        """Houses in race order. `through_day` limits the tally to the days up
        to and including it (the close's daily snapshot)."""
        days = [d for d in self.win.days if through_day is None or d <= through_day]
        rows = []
        for team_id, size in self.sizes.items():
            if size <= 0 or team_id not in self.teams:
                continue
            per_day = [self.house_day(team_id, d) for d in days]
            rows.append({"team_id": team_id, "team": self.teams[team_id], "members": size,
                         "days": per_day, "score": sum(d["score"] for d in per_day),
                         "objectives_met": sum(1 for d in per_day if d["met"])})
        rows.sort(key=lambda r: (-r["score"], -r["objectives_met"], r["team"].name))
        # A dead heat (same score, same objectives met) shares its place: the
        # alphabet orders the table, it never decides the race.
        for i, row in enumerate(rows):
            prev = rows[i - 1] if i else None
            same = prev is not None and (prev["score"], prev["objectives_met"]) == \
                (row["score"], row["objectives_met"])
            row["pos"] = prev["pos"] if same else i + 1
        return rows

    @staticmethod
    def champions(board: list[dict]) -> list[dict]:
        """Every house in first place with points on the board (a shared crown
        when the top is a dead heat); empty when nobody scored."""
        return [r for r in board if r["pos"] == 1 and r["score"] > 0]

    # -- honours -----------------------------------------------------------
    def _best(self, value) -> tuple[Player, int] | None:
        ranked = sorted(
            ((value(p), self.total_of(p.id), p) for p in self.players.values() if self.counts(p)),
            key=lambda t: (-t[0], -t[1], t[2].merchant_name, str(t[2].id)))
        if not ranked or ranked[0][0] <= 0:
            return None
        return ranked[0][2], ranked[0][0]

    def honours(self) -> list[dict]:
        out = []
        rush = sorted(((v, p) for p in self.players.values() if self.counts(p)
                       for v in [self.best_rush.get(p.id)] if v and v[0] > 0),
                      key=lambda t: (-t[0][0], -t[0][1], -t[0][2], str(t[1].id)))
        if rush:
            out.append({"key": "best_rush", "player": rush[0][1], "value": rush[0][0][0],
                        "revenue": rush[0][0][1]})
        calls = self._best(lambda p: sum(self.units_of(p.id, d, "calls") for d in self.win.days))
        if calls:
            out.append({"key": "best_forecaster", "player": calls[0], "value": calls[1]})
        steward = self._best(lambda p: self.released.get(p.id, 0))
        # Findings-guild 15: one fish put back won Keeper of the Harbour by
        # default. An honour needs a real showing.
        if steward and steward[1] >= HONOURS["best_steward"]["min"]:
            out.append({"key": "best_steward", "player": steward[0], "value": steward[1]})
        return out


def _units(kind: str, payload: dict) -> tuple[str, int] | None:
    """(count key, units) one event is worth, or None if it does not score."""
    if kind == "renown":
        reason = str(payload.get("reason") or "")
        if reason in _SKIP_REASONS or reason.startswith(("achievement:wars_",
                                                         f"achievement:{CHAMPION_ACHIEVEMENT}")):
            return None
        if reason.startswith("achievement:") and reason[len("achievement:"):] in BOUGHT_ACHIEVEMENTS:
            return None
        return "renown", int(payload.get("amount") or 0)
    if kind == "rush_finished":
        return "stars", int(payload.get("stars") or 0)
    if kind == "errand_done":
        return "errands", 1
    if kind == "forecast_reward":
        return "calls", 1
    if kind == "forecast_called":
        return "placed", 1
    if kind == "fishing_release":
        return "steward", int(payload.get("qty") or 0)
    return None


async def tally(db: AsyncSession, world: World, win: Window) -> Tally:
    """Recompute the whole race from the event log. Read-only and
    deterministic: the same log gives the same tally, whoever asks."""
    players = {p.id: p for p in (await db.scalars(
        select(Player).where(Player.world_id == world.id, Player.is_npc.is_(False)))).all()}
    teams = await profile_svc.teams_by_id(db, world)
    if win.sizes is not None:
        sizes = {tid: int(win.sizes.get(str(tid), 0)) for tid in teams}
    else:
        sizes = {tid: 0 for tid in teams}
        for p in players.values():
            if not p.is_visitor and p.team_id in sizes:
                sizes[p.team_id] += 1
    t = Tally(win=win, players=players, teams=teams, sizes=sizes,
              handicap=max([s for s in sizes.values() if s > 0] or [1]))

    q = (select(EconEvent.id, EconEvent.kind, EconEvent.world_day,
                EconEvent.actor_player_id, EconEvent.payload)
         .where(EconEvent.world_id == world.id, EconEvent.kind.in_(_EVENT_KINDS),
                EconEvent.world_day >= win.first_day, EconEvent.world_day <= win.last_day)
         .order_by(EconEvent.id))
    if win.final_id is not None:
        q = q.where(EconEvent.id < win.final_id)      # nothing after the final bell
    for eid, kind, day, pid, payload in (await db.execute(q)).all():
        if pid not in players:
            continue
        scored = _units(kind, payload or {})
        if scored is None or scored[1] <= 0:
            continue
        key, n = scored
        row = t.units.setdefault(pid, {}).setdefault(day, {})
        row[key] = min(_COUNTS[key]["cap"], row.get(key, 0) + n)
        if kind == "rush_finished":
            cand = (n, int((payload or {}).get("revenue") or 0), -int(eid))
            if cand > t.best_rush.get(pid, (0, 0, 0)):
                t.best_rush[pid] = cand
        elif kind == "fishing_release":
            t.released[pid] = t.released.get(pid, 0) + n
    return t


# =============================================================================
# views
# =============================================================================

def rules_view() -> dict:
    return {
        "sources": [{"key": k, "label": s["label"], "unit": s["unit"], "points": s["points"],
                     "cap": s["cap"], "where": s["where"]} for k, s in SOURCES.items()],
        "bonus_per_member": BONUS_PER_MEMBER,
        "lines": [
            "Everything you do on the four days scores for your house: renown, rush stars, "
            "errands, forecasts called right and fish put back at the Docks.",
            "Each day has a house objective. Reach it together and the house earns a bonus.",
            "Smaller houses score at a handicap, so every house races on level ground.",
            "Coppers do not score. A rich house cannot buy the Wars.",
        ],
        "prizes": {
            "house": {"cosmetic": BANNER_COSMETIC, "name": "Market Wars Banner",
                      "title": TITLES[CHAMPION_ACHIEVEMENT],
                      "achievement": CHAMPION_ACHIEVEMENT},
            "honours": [{"key": k, "label": h["label"], "title": h["title"],
                         "achievement": h["achievement"], "min": h.get("min", 1),
                         "unit": h["unit"]} for k, h in HONOURS.items()],
        },
    }


def _objective_public(key: str) -> dict:
    spec = OBJECTIVES[key]
    return {"key": key, "title": spec["title"], "blurb": spec["blurb"],
            "source": spec["source"], "unit": _COUNTS[spec["source"]]["unit"],
            "where": _COUNTS[spec["source"]]["where"]}


def _house_row(row: dict, viewer_team: uuid.UUID | None, leader_score: int) -> dict:
    return {"house": profile_svc.house_view(row["team"]), "pos": row["pos"],
            "score": row["score"], "members": row["members"],
            "days": [d["score"] for d in row["days"]],
            "objectives_met": row["objectives_met"],
            "behind": leader_score - row["score"],
            "you": viewer_team is not None and row["team_id"] == viewer_team}


def standing_of(board: list[dict], team_id: uuid.UUID | None, as_of: str) -> dict | None:
    """THE rank and gap a house is shown during the Wars, on every screen:
    its place of all houses in the race, and the gap to the leader (or, in
    first place, its lead over the house below); `above` is the house directly
    above, for "what it takes to pass". Screens
    showed "2nd, 52 behind Lantern", "3rd, 72 behind Anchor" and "3rd, 2
    behind Lantern" within minutes, from snapshots, the leader and the house
    above. `as_of` names when it was true ("now", or "at the close of day
    N" for the dawn's snapshot). Pure."""
    if not board or team_id is None:
        return None
    i = next((k for k, r in enumerate(board) if r["team_id"] == team_id), None)
    if i is None:
        return None
    me = board[i]
    above = next((r for r in reversed(board[:i]) if r["score"] > me["score"]), None)
    below = next((r for r in board[i + 1:] if r["score"] < me["score"]), None)
    out = {"pos": me["pos"], "of": len(board), "score": me["score"], "as_of": as_of,
           "tied": sum(1 for r in board if r["pos"] == me["pos"]) > 1,
           "above": ({**profile_svc.house_view(above["team"]), "score": above["score"],
                      "gap": above["score"] - me["score"]} if above else None),
           "below": ({**profile_svc.house_view(below["team"]), "score": below["score"],
                      "lead": me["score"] - below["score"]} if below else None)}
    # Numbers round, directive 2: ONE gap on every Wars surface, to the leader
    # (the shell's ribbon, hub, dawn and final bell already say "149 behind
    # Anchor"). `above` stays for "what it takes to pass" the next house up.
    top = board[0]
    out["leader"] = ({**profile_svc.house_view(top["team"]), "score": top["score"],
                      "gap": top["score"] - me["score"]}
                     if top["score"] > me["score"] else None)
    name = me["team"].name
    place = _ordinal(me["pos"]) + (" (shared)" if out["tied"] else "")
    if out["leader"]:
        out["line"] = (f"{name} is {place} of {len(board)}, {out['leader']['gap']} behind "
                       f"{out['leader']['name']}")
    elif out["below"]:
        out["line"] = (f"{name} is {place} of {len(board)}, {out['below']['lead']} ahead of "
                       f"{out['below']['name']}")
    else:
        out["line"] = f"{name} is {place} of {len(board)}"
    return out


def _ordinal(n: int) -> str:
    return f"{n}{'th' if 10 <= n % 100 <= 20 else {1: 'st', 2: 'nd', 3: 'rd'}.get(n % 10, 'th')}"


def _sources_view(t: Tally, pid: uuid.UUID, day: int) -> list[dict]:
    return [{"key": k, "label": s["label"], "unit": s["unit"],
             "units": t.units_of(pid, day, k), "cap": s["cap"],
             "points": t.units_of(pid, day, k) * s["points"], "where": s["where"]}
            for k, s in SOURCES.items()]


def _honours_view(t: Tally, viewer: Player | None) -> list[dict]:
    out = []
    for h in t.honours():
        spec = HONOURS[h["key"]]
        p = h["player"]
        out.append({"key": h["key"], "label": spec["label"], "title": spec["title"],
                    "unit": spec["unit"], "value": h["value"],
                    **profile_svc.identity_view(p, t.teams),
                    "you": viewer is not None and p.id == viewer.id})
    return out


async def titles_for(db: AsyncSession, player: Player) -> list[dict]:
    """The Market Wars titles a merchant holds: [{"id","title"}]."""
    rows = (await db.scalars(select(PlayerAchievement.achievement_id).where(
        PlayerAchievement.player_id == player.id,
        PlayerAchievement.achievement_id.in_(tuple(TITLES))))).all()
    return [{"id": a, "title": TITLES[a]} for a in TITLES if a in set(rows)]


async def _starts(db: AsyncSession, world: World) -> dict | None:
    """When the Wars begin, once the town may know (from week six, when the
    Guild posts the rules)."""
    if world.current_week < 6:
        return None
    day = await db.scalar(select(func.min(ScheduledEvent.world_day)).where(
        ScheduledEvent.world_id == world.id, ScheduledEvent.kind == "tournament_start",
        ~ScheduledEvent.executed))
    if day is None:
        return None
    first = int(day) + 1                 # the beat fires at that day's close
    return {"day": first, "in_days": max(0, first - world.world_day)}


async def view(db: AsyncSession, world: World, player: Player) -> dict:
    """GET /tournament: the race, today's objective, my contribution and the
    schedule. Read-only."""
    win = await window(db, world)
    status = status_of(world, win)
    out: dict = {
        "status": status, "title": TITLE, "today": world.world_day,
        "day": None, "of": None, "first_day": None, "last_day": None,
        "starts": None, "schedule": [], "objective": None, "race": [],
        "handicap": None, "me": None, "house": [], "honours": [], "final": None,
        "standing": None,
        "rules": rules_view(), "titles": await titles_for(db, player),
    }
    if status == "idle" or win is None:
        out["starts"] = await _starts(db, world)
        return out

    t = await tally(db, world, win)
    today = min(max(world.world_day, win.first_day), win.last_day)
    board = t.board()
    leader_score = board[0]["score"] if board else 0
    out.update({
        "day": win.index(today) if status == "active" else win.of, "of": win.of,
        "first_day": win.first_day, "last_day": win.last_day,
        "schedule": [{"day": d, "index": win.index(d),
                      "state": ("done" if (status == "over" or d < world.world_day)
                                else "today" if d == world.world_day else "ahead"),
                      "objective": _objective_public(win.objective_on(d))}
                     for d in win.days],
        "race": [_house_row(r, player.team_id, leader_score) for r in board],
        "standing": standing_of(board, player.team_id, "now"),
        "handicap": {"largest": t.handicap,
                     "note": "A day's points are multiplied by the largest house's size "
                             "and divided by your own."},
        "honours": _honours_view(t, player),
    })

    team = t.teams.get(player.team_id) if player.team_id else None
    counts = t.counts(player)
    if team is not None and t.sizes.get(team.id, 0) > 0:
        out["objective"] = {**t.objective(team.id, today), "day": today,
                            "index": win.index(today)} if status == "active" else None
        mates = sorted(t.members(team.id), key=lambda p: (-t.total_of(p.id), p.merchant_name,
                                                          str(p.id)))
        out["house"] = [{**profile_svc.identity_view(p, t.teams), "points": t.total_of(p.id),
                         "today": t.points_of(p.id, today), "you": p.id == player.id}
                        for p in mates]
        rank = next((i for i, p in enumerate(mates, start=1) if p.id == player.id), None)
    else:
        rank = None
    out["me"] = {
        "house": profile_svc.house_view(team), "counts": counts,
        "points": t.total_of(player.id),
        "today": {"day": today, "points": t.points_of(player.id, today),
                  "sources": _sources_view(t, player.id, today)},
        "days": [{"day": d, "points": t.points_of(player.id, d)} for d in win.days],
        "house_rank": rank, "house_of": t.sizes.get(player.team_id, 0) if player.team_id else 0,
    }
    if win.final is not None:
        out["final"] = _final_view(t, win, board, player)
    return out


def _final_view(t: Tally, win: Window, board: list[dict], player: Player | None) -> dict:
    champs = Tally.champions(board)
    crowned = [{**profile_svc.house_view(c["team"]), "score": c["score"]} for c in champs]
    return {
        "day": win.last_day,
        # `champion` is the first of `champions` (kept for older clients);
        # `champions` has more than one house only after a dead heat at the top.
        "champion": crowned[0] if crowned else None,
        "champions": crowned,
        "won": bool(player is not None and t.counts(player)
                    and any(player.team_id == c["team_id"] for c in champs)),
        "banner": BANNER_COSMETIC, "title": TITLES[CHAMPION_ACHIEVEMENT],
        "standings": [{"house": profile_svc.house_view(r["team"]), "pos": r["pos"],
                       "score": r["score"]} for r in board],
        "honours": _honours_view(t, player),
    }


async def instructor_view(db: AsyncSession, world: World) -> dict:
    """House scores and every enrolled merchant's contribution, for the
    instructor. Demo visitors are left out. Read-only."""
    win = await window(db, world)
    status = status_of(world, win)
    out: dict = {"status": status, "today": world.world_day, "first_day": None,
                 "last_day": None, "houses": [], "merchants": [], "honours": [],
                 "schedule": [], "rules": rules_view()}
    if win is None or status == "idle":
        return out
    t = await tally(db, world, win)
    board = t.board()
    out.update({
        "first_day": win.first_day, "last_day": win.last_day,
        "schedule": [{"day": d, "index": win.index(d),
                      "objective": _objective_public(win.objective_on(d))} for d in win.days],
        "houses": [{"house": r["team"].name, "pos": r["pos"], "score": r["score"],
                    "members": r["members"], "objectives_met": r["objectives_met"],
                    "days": [{"day": d["day"], "points": d["raw"], "bonus": d["bonus"],
                              "score": d["score"], "objective_met": d["met"]}
                             for d in r["days"]]} for r in board],
        "honours": [{"key": h["key"], "label": HONOURS[h["key"]]["label"],
                     "merchant": h["player"].merchant_name, "value": h["value"]}
                    for h in t.honours()],
    })
    rows = []
    for p in t.players.values():
        if not t.counts(p):
            continue
        totals = {k: sum(t.units_of(p.id, d, k) for d in win.days) for k in SOURCES}
        rows.append({"player_id": str(p.id), "merchant": p.merchant_name,
                     "house": t.teams[p.team_id].name, "points": t.total_of(p.id),
                     "active_days": sum(1 for d in win.days if t.points_of(p.id, d) > 0),
                     **totals})
    rows.sort(key=lambda r: (-r["points"], r["merchant"]))
    out["merchants"] = rows
    return out


# =============================================================================
# the beats and the close hook (writers; all inside the daily close)
# =============================================================================

async def start(db: AsyncSession, world: World, headline: str | None = None) -> dict:
    """The `tournament_start` beat. Fires at a close, so the first tournament
    day is tomorrow. The schedule, the dealt objectives and the house sizes
    are frozen into the event: the race is read back from there."""
    world.state = "tournament"
    first = world.world_day + 1
    end = await db.scalar(select(func.min(ScheduledEvent.world_day)).where(
        ScheduledEvent.world_id == world.id, ScheduledEvent.kind == "tournament_end",
        ScheduledEvent.world_day >= first))
    last = int(end) if end is not None else first + DEFAULT_DAYS - 1
    objectives = deal_objectives(world, first, last - first + 1)
    sizes: dict[str, int] = {}
    for team_id in (await db.scalars(select(Player.team_id).where(
            Player.world_id == world.id, Player.is_npc.is_(False),
            Player.is_visitor.is_(False), Player.team_id.is_not(None)))).all():
        sizes[str(team_id)] = sizes.get(str(team_id), 0) + 1
    opener = OBJECTIVES[objectives[0]]
    n = last - first + 1
    db.add(CrierPost(
        world_id=world.id, world_day=world.world_day, kind="event",
        title=headline or "The Market Wars begin!",
        body=(f"For {n} days the houses race. Renown, rush stars, errands, forecasts called "
              "right and fish put back at the Docks all score for your house, and coppers "
              "do not.\n"
              f"Tomorrow's house objective is {opener['title']}. {opener['blurb']}\n"
              "The Guild Hall keeps the tally. The winning house hangs a banner on every "
              "member's shop.")))
    payload = {"first_day": first, "last_day": last, "objectives": objectives, "sizes": sizes}
    await emit(db, world, "tournament_start", payload)
    return payload


async def mark_end(db: AsyncSession, world: World, headline: str | None = None) -> None:
    """The `tournament_end` beat. It fires at the START of the last day's
    close, before that day's forecasts and errands have settled, so it only
    rings the bell: `close_hook` tallies and awards once the day is whole."""
    await emit(db, world, "tournament_end", {"day": world.world_day,
                                             **({"headline": headline} if headline else {})})


def _board_payload(board: list[dict]) -> list[dict]:
    return [{"team": str(r["team_id"]), "house": r["team"].name, "pos": r["pos"],
             "score": r["score"], "day_score": r["days"][-1]["score"] if r["days"] else 0,
             "met": bool(r["days"] and r["days"][-1]["met"]),
             "objectives_met": r["objectives_met"], "members": r["members"]} for r in board]


async def close_hook(db: AsyncSession, world: World) -> dict | None:
    """Daily close, after the day's forecasts, errands and achievements have
    settled: file the day's standings (an event and the Crier's lead), and on
    the last day name the champion and hand out the prizes."""
    if world.state != "tournament":
        return None
    win = await window(db, world)
    if win is None or win.final is not None:
        return None
    day = world.world_day
    if day < win.first_day:
        return None                       # the close that began the Wars
    t = await tally(db, world, win)
    board = t.board(through_day=day)
    idx = win.index(day)
    last = day >= win.last_day or win.ending
    obj = win.objective_on(day)
    snapshot = {"day": day, "index": idx, "of": win.of, "objective": obj,
                "board": _board_payload(board), "final": last}
    await emit(db, world, "tournament_day", snapshot)

    if not last:
        if board:
            lead = board[0]
            gap = lead["score"] - board[1]["score"] if len(board) > 1 else lead["score"]
            met = [r["team"].name for r in board if r["days"] and r["days"][-1]["met"]]
            nxt = OBJECTIVES[win.objective_on(day + 1)]
            level = [r["team"].name for r in board if r["score"] == lead["score"]]
            if lead["score"] <= 0:
                title = (f"Market Wars, day {idx} of {win.of}: "
                         "the houses are still lacing their boots")
            elif len(level) > 1:
                title = (f"Market Wars, day {idx} of {win.of}: {_names(level)} "
                         f"level on {lead['score']}")
            else:
                title = f"Market Wars, day {idx} of {win.of}: {lead['team'].name} leads by {gap}"
            lines = [f"{r['pos']}. {r['team'].name}: {r['score']} points" for r in board]
            body = (f"{OBJECTIVES[obj]['title']} was the day's objective. "
                    + (f"{_names(met)} reached it." if met else "No house reached it.")
                    + f"\nTomorrow: {nxt['title']}. {nxt['blurb']}\n" + "\n".join(lines))
            db.add(CrierPost(world_id=world.id, world_day=day, kind="event",
                             title=title, body=body))
        return snapshot
    return await _finalize(db, world, win, t, board, snapshot)


def _names(names: list[str]) -> str:
    if len(names) <= 1:
        return "".join(names)
    return ", ".join(names[:-1]) + " and " + names[-1]


async def _finalize(db: AsyncSession, world: World, win: Window, t: Tally,
                    board: list[dict], snapshot: dict) -> dict:
    from . import fun as fun_svc      # late: fun imports half the game
    from . import shopkit

    honours = t.honours()
    champs = Tally.champions(board)
    champ = champs[0] if champs else None
    crowned = [{"team": str(c["team_id"]), "house": c["team"].name, "score": c["score"]}
               for c in champs]
    final = {
        "first_day": win.first_day, "last_day": world.world_day,
        "champion": crowned[0] if crowned else None,
        "champions": crowned,
        "standings": _board_payload(board),
        "honours": [{"key": h["key"], "player": str(h["player"].id),
                     "merchant": h["player"].merchant_name, "value": h["value"]}
                    for h in honours],
    }
    # The final bell. Everything below is written AFTER it, and the tally
    # never reads past it, so the prizes cannot change the score they reward.
    await emit(db, world, "tournament_final", final)
    await db.flush()
    world.state = "active"

    for p in [m for c in champs for m in t.members(c["team_id"])]:
        # The banner is an earned shop-kit piece: hung at once when a spot is free.
        await shopkit.grant_piece(db, world, p, BANNER_COSMETIC, "market_wars")
        await fun_svc._award(db, world, p, CHAMPION_ACHIEVEMENT)
    for h in honours:
        await fun_svc._award(db, world, h["player"], HONOURS[h["key"]]["achievement"])

    lines = [f"{r['pos']}. {r['team'].name}: {r['score']} points" for r in board]
    for h in honours:
        spec = HONOURS[h["key"]]
        lines.append(f"{spec['label']}: {h['player'].merchant_name} "
                     f"({h['value']} {spec['unit']}), now {spec['title']}.")
    names = _names([c["team"].name for c in champs])
    if len(champs) > 1:
        title = f"The Market Wars conclude in a dead heat: {names} share the crown!"
        lede = (f"{names} finish level on {champ['score']} points, so the Wars have more than "
                "one champion. Every member of each hangs the Market Wars Banner and may sign "
                "as Champion of the Market Wars.")
    elif champ:
        title = f"The Market Wars conclude: {names} triumphant!"
        lede = (f"{names} takes the Wars with {champ['score']} points. Every member "
                "hangs the Market Wars Banner and may sign as Champion of the Market Wars.")
    else:
        title = "The Market Wars conclude, and nobody much noticed"
        lede = "No house put a point on the board. The banner stays in its box."
    db.add(CrierPost(world_id=world.id, world_day=world.world_day, kind="event",
                     title=title, body=lede + "\n" + "\n".join(lines)))
    return {**snapshot, "final": True, "champion": final["champion"],
            "champions": final["champions"]}


async def close_hook_safe(db: AsyncSession, world: World) -> dict | None:
    """`close_hook` in its own savepoint: the Wars must never stop the close."""
    import logging

    try:
        async with db.begin_nested():
            return await close_hook(db, world)
    except Exception:  # noqa: BLE001 - the day goes on
        logging.getLogger("agora.tournament").exception(
            "tournament: could not settle day %s of world %s", world.world_day, world.id)
        # The rolled-back savepoint expired what it touched: re-read the world
        # and the players the rest of the close goes on to settle.
        from . import locking

        await db.refresh(world)
        await locking.lock_world_humans(db, world)
        return None


# =============================================================================
# the dawn report and the Crier
# =============================================================================

async def dawn_block(db: AsyncSession, world: World, player: Player, day: int) -> dict | None:
    """What the Wars did on closed day `day`, for one merchant: None on a day
    the Wars did not touch. Read-only."""
    win = await window(db, world)
    if win is None:
        return None
    if day == win.first_day - 1 and not win.derived:
        key = win.objective_on(win.first_day)
        return {"day": day, "index": 0, "of": win.of, "opening": True, "final": False,
                "objective": _objective_public(key), "house": None, "leader": None,
                "race": [], "me": None, "champion": None, "champions": [], "honours": [],
                "won": False, "standing": None}
    if not (win.first_day <= day <= win.last_day):
        return None
    snap = await db.scalar(
        select(EconEvent).where(EconEvent.world_id == world.id,
                                EconEvent.kind == "tournament_day",
                                EconEvent.world_day == day)
        .order_by(EconEvent.id.desc()).limit(1))
    if snap is None:
        return None
    t = await tally(db, world, win)
    board = t.board(through_day=day)
    leader_score = board[0]["score"] if board else 0
    mine = next((r for r in board if r["team_id"] == player.team_id), None)
    final = bool((snap.payload or {}).get("final")) and win.final is not None
    out = {
        "day": day, "index": win.index(day), "of": win.of, "opening": False, "final": final,
        "objective": ({**_objective_public(win.objective_on(day)),
                       "met": mine["days"][-1]["met"], "bonus": mine["days"][-1]["bonus"]}
                      if mine else _objective_public(win.objective_on(day))),
        "house": ({**profile_svc.house_view(mine["team"]), "pos": mine["pos"],
                   "of": len(board), "day_score": mine["days"][-1]["score"],
                   "score": mine["score"], "behind": leader_score - mine["score"]}
                  if mine else None),
        "leader": ({**profile_svc.house_view(board[0]["team"]), "score": leader_score}
                   if board else None),
        "race": [{"house": profile_svc.house_view(r["team"]), "pos": r["pos"],
                  "score": r["score"], "day_score": r["days"][-1]["score"],
                  "you": r["team_id"] == player.team_id} for r in board],
        "standing": standing_of(board, player.team_id, f"at the close of day {day}"),
        "me": {"points": t.points_of(player.id, day), "counts": t.counts(player),
               "sources": [s for s in _sources_view(t, player.id, day) if s["units"]]},
        "next": (_objective_public(win.objective_on(day + 1))
                 if not final and day < win.last_day else None),
        "champion": None, "champions": [], "honours": [], "won": False,
    }
    if final:
        fv = _final_view(t, win, t.board(), player)
        out.update({"champion": fv["champion"], "champions": fv["champions"],
                    "honours": fv["honours"], "won": fv["won"],
                    "banner": BANNER_COSMETIC, "title": TITLES[CHAMPION_ACHIEVEMENT]})
    return out


async def crier_facts(db: AsyncSession, world: World, day: int) -> dict | None:
    """The day's Wars as plain data for the Crier's composer: the leading
    house and the merchant who scored most. None off the tournament days."""
    win = await window(db, world)
    if win is None or not (win.first_day <= day <= win.last_day):
        return None
    t = await tally(db, world, win)
    board = t.board(through_day=day)
    if not board:
        return None
    top = max((p for p in t.players.values() if t.counts(p)),
              key=lambda p: (t.points_of(p.id, day), p.merchant_name, str(p.id)), default=None)
    top_points = t.points_of(top.id, day) if top is not None else 0
    return {
        "index": win.index(day), "of": win.of,
        "leader": profile_svc.house_view(board[0]["team"])["short"],
        # every house level with the leader (more than one: the race is tied at the top)
        "leaders": [profile_svc.house_view(r["team"])["short"] for r in board
                    if r["score"] == board[0]["score"]],
        "leader_score": board[0]["score"],
        "gap": board[0]["score"] - board[1]["score"] if len(board) > 1 else board[0]["score"],
        "top_id": top.id if top is not None and top_points > 0 else None,
        "top_points": top_points,
        "top_house": (profile_svc.house_view(t.teams[top.team_id])["short"]
                      if top is not None and top_points > 0 else None),
        "final": day >= win.last_day,
        # The three individual honours, for the final edition only.
        "honours": ([{"key": h["key"], "title": HONOURS[h["key"]]["title"],
                      "label": HONOURS[h["key"]]["label"], "unit": HONOURS[h["key"]]["unit"],
                      "value": int(h["value"]), "player_id": h["player"].id}
                     for h in t.honours()] if day >= win.last_day else []),
    }
