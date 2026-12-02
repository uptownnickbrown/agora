"""The class roster and the second-account check (instructor tools).

Registration is open: anyone holding the class join code can make another
account, join again and pass that account's starting purse and goods to a main
account through Shop Row or a lane. Shop Row's band and the pair cap bound
how fast; they do not stop it. Two instructor tools close the gap:

1. An optional ROSTER the instructor switches on. `mode` is one of
   - "open"   (the default): the class join code is enough, as before;
   - "emails": only accounts whose address is on the allow-list may join;
   - "codes":  every student gets a personal seat code and joins with
               "<class code>-<seat>", typed into the same join box. A seat
               admits one account.
   People who are already in the class stay in it when the roster is switched
   on; `view` lists them as unlisted so the instructor can see who they are.
2. `suspected_alts`: a read-only pass over the trade record that names
   accounts which look like a second account feeding a first.

The roster lives in `World.config["roster"]` (JSON, reassigned, never mutated
in place). The instructor's routes write it under the exclusive world gate.
The one other writer is a seat being claimed at join, which takes the world
row (`locking.lock_world_row`) and re-reads the config before it stamps the
seat, the same short write the manual Monday Brief uses.
"""
from __future__ import annotations

import re
import secrets
import uuid

from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from .. import template as T
from ..models import (
    Course,
    DbTrade,
    EconEvent,
    Player,
    Section,
    User,
    World,
)
from . import locking
from . import worlds as worlds_svc
from .common import GameError

MODES = ("open", "emails", "codes")
MAX_ROSTER = 400                 # entries; a lecture hall, not a mailing list
SEAT_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"   # no 0/O, 1/I/L
SEAT_LENGTH = 6
_EMAIL = re.compile(r"^[^@\s,;<>]+@[^@\s,;<>]+\.[^@\s,;<>]+$")


# -- reading the config -----------------------------------------------------------

def roster_of(world: World) -> dict:
    """The stored roster, normalised: {"mode", "emails": [...], "seats": {code:
    {"label", "player_id"}}}. Anything malformed reads as open."""
    raw = (world.config or {}).get("roster") or {}
    mode = raw.get("mode") if raw.get("mode") in MODES else "open"
    emails = [str(e) for e in raw.get("emails") or [] if isinstance(e, str)]
    seats = {str(k): {"label": str((v or {}).get("label") or ""),
                      "player_id": (v or {}).get("player_id")}
             for k, v in (raw.get("seats") or {}).items()}
    return {"mode": mode, "emails": emails, "seats": seats}


def _store(world: World, roster: dict) -> None:
    world.config = {**(world.config or {}), "roster": roster}


def split_code(raw: str) -> tuple[str, str | None]:
    """"23687ba5-K7Q2M9" -> ("23687ba5", "K7Q2M9"); a bare class code has no
    seat. Spaces are forgiven and the seat is case-insensitive."""
    text = "".join(str(raw or "").split())
    if "-" not in text:
        return text, None
    code, seat = text.split("-", 1)
    return code, (seat.replace("-", "").upper() or None)


def parse_emails(text: str | list[str]) -> tuple[list[str], list[str]]:
    """A pasted column of addresses (commas, semicolons, spaces or new lines)
    -> (clean lower-cased unique addresses in the order given, rejects)."""
    parts = text if isinstance(text, list) else re.split(r"[\s,;]+", str(text or ""))
    good: list[str] = []
    bad: list[str] = []
    seen: set[str] = set()
    for part in parts:
        addr = str(part).strip().strip("<>").lower()
        if not addr:
            continue
        if not _EMAIL.match(addr) or len(addr) > 254:
            bad.append(str(part)[:80])
        elif addr not in seen:
            seen.add(addr)
            good.append(addr)
    return good, bad


_EMAIL_ANYWHERE = re.compile(r"[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}")


def extract_emails(text: str) -> list[str]:
    """Every address in a block of text (a CSV export, a pasted table), lower
    case, in order, once each."""
    out: list[str] = []
    seen: set[str] = set()
    for raw in _EMAIL_ANYWHERE.findall(str(text or "")[:2_000_000]):
        addr = raw.strip(".").lower()
        if addr not in seen and _EMAIL.match(addr) and len(addr) <= 254:
            seen.add(addr)
            out.append(addr)
    return out


def _new_seat(taken: set[str]) -> str:
    while True:
        code = "".join(secrets.choice(SEAT_ALPHABET) for _ in range(SEAT_LENGTH))
        if code not in taken:
            return code


# -- the instructor's side --------------------------------------------------------

async def _enrolled(db: AsyncSession, world: World) -> list[tuple[Player, User | None]]:
    rows = (await db.execute(
        select(Player, User).outerjoin(User, User.id == Player.user_id)
        .where(Player.world_id == world.id, ~Player.is_npc, ~Player.is_visitor)
        .order_by(Player.merchant_name))).all()
    return [(p, u) for p, u in rows]


async def view(db: AsyncSession, world: World) -> dict:
    """What the instructor's roster panel shows. Read-only."""
    roster = roster_of(world)
    members = await _enrolled(db, world)
    listed = set(roster["emails"])
    by_player = {str(p.id): (p, u) for p, u in members}
    seat_of = {s["player_id"]: code for code, s in roster["seats"].items() if s["player_id"]}
    joined = {(u.email or "").lower() for _, u in members if u}

    def member(p: Player, u: User | None) -> dict:
        email = (u.email if u else "") or ""
        if roster["mode"] == "emails":
            on = email.lower() in listed
        elif roster["mode"] == "codes":
            on = str(p.id) in seat_of
        else:
            on = True
        return {"player_id": str(p.id), "merchant": p.merchant_name, "email": email,
                "listed": on, "seat": seat_of.get(str(p.id))}

    rows = [member(p, u) for p, u in members]
    seats = []
    for code, s in roster["seats"].items():
        holder = by_player.get(s["player_id"] or "")
        seats.append({"seat": code, "join_with": f"{world.join_code}-{code}",
                      "label": s["label"], "claimed": bool(s["player_id"]),
                      "merchant": holder[0].merchant_name if holder else None})
    return {
        "mode": roster["mode"],
        "join_code": world.join_code,
        "emails": [{"email": e, "joined": e in joined} for e in roster["emails"]],
        "seats": seats,
        "members": rows,
        "unlisted": [r for r in rows if not r["listed"]],
        "counts": {"members": len(rows), "listed_emails": len(roster["emails"]),
                   "emails_joined": sum(1 for e in roster["emails"] if e in joined),
                   "seats": len(seats),
                   "seats_claimed": sum(1 for s in seats if s["claimed"]),
                   "unlisted": sum(1 for r in rows if not r["listed"])},
    }


async def update(db: AsyncSession, world: World, *, mode: str | None = None,
                 add_emails: str | list[str] | None = None,
                 remove_emails: list[str] | None = None,
                 list_current: bool = False,
                 new_seats: int = 0, seat_label: str = "",
                 revoke_seats: list[str] | None = None,
                 import_text: str | None = None,
                 allow_empty: bool = False) -> dict:
    """One call for every change the panel makes; the caller (an instructor
    route) already holds the world's exclusive gate and a fresh world."""
    roster = roster_of(world)
    emails = list(roster["emails"])
    seats = {k: dict(v) for k, v in roster["seats"].items()}
    rejected: list[str] = []

    if mode is not None:
        if mode not in MODES:
            raise GameError("roster mode must be open, emails or codes")
        roster["mode"] = mode
    if list_current:
        # "Add everyone already in the class": the usual first click.
        for _, u in await _enrolled(db, world):
            if u and u.email and u.email.lower() not in emails:
                emails.append(u.email.lower())
    if add_emails:
        good, rejected = parse_emails(add_emails)
        emails += [e for e in good if e not in emails]
    imported = None
    if import_text:
        # A roster file from an LMS or the registrar (CSV or anything else):
        # every address in it is taken, and names, ids and headers are ignored.
        found = extract_emails(import_text)
        fresh = [e for e in found if e not in emails]
        emails += fresh
        imported = {"found": len(found), "added": len(fresh)}
    if remove_emails:
        drop = {str(e).strip().lower() for e in remove_emails}
        emails = [e for e in emails if e not in drop]
    if revoke_seats:
        for code in revoke_seats:
            seat = seats.get(str(code).upper())
            # A claimed seat is a student's place in the class; removing the
            # code would not remove the student, so it is left alone.
            if seat is not None and not seat["player_id"]:
                del seats[str(code).upper()]
    try:
        new_seats = int(new_seats or 0)
    except (TypeError, ValueError):
        raise GameError("the number of seat codes must be a whole number") from None
    if new_seats < 0:
        raise GameError("the number of seat codes must be a whole number")
    if len(emails) > MAX_ROSTER or len(seats) + new_seats > MAX_ROSTER:
        raise GameError(f"a roster holds at most {MAX_ROSTER} entries")
    label = " ".join(str(seat_label or "").split())[:40]
    for _ in range(new_seats):
        seats[_new_seat(set(seats))] = {"label": label, "player_id": None}
    # One tap must never close the class by accident: a roster with nobody on
    # it blocks every new student, so turning one on empty needs a plain yes.
    if mode is not None and not allow_empty:
        if mode == "emails" and not emails:
            raise GameError("The allow-list is empty, so turning it on would stop every new "
                            "student from joining. Add the class's addresses first, or "
                            "confirm that you want joining closed.")
        if mode == "codes" and not seats:
            raise GameError("There are no personal codes yet, so turning them on would stop "
                            "every new student from joining. Generate the codes first, or "
                            "confirm that you want joining closed.")

    _store(world, {"mode": roster["mode"], "emails": emails, "seats": seats})
    out = await view(db, world)
    out["rejected"] = rejected
    out["imported"] = imported
    return out


# -- the student's side: joining ---------------------------------------------------

NOT_LISTED = ("This class uses a roster and {email} is not on it. Sign in with "
              "your university address, or ask your instructor to add this one.")
NOT_VERIFIED = ("This class uses a roster, so we need to know {email} is yours. "
                "Sign in with the link we email you, then join the class.")
NEEDS_SEAT = ("This class hands out personal join codes. Enter the whole code "
              "your instructor gave you: the class code, a dash, then your own "
              "six characters.")
BAD_SEAT = "That personal code is not on this class's list. Check it with your instructor."
SEAT_TAKEN = ("That personal code has already been used by another account. "
              "Ask your instructor for a new one.")


async def _instructor_id(db: AsyncSession, world: World) -> uuid.UUID | None:
    section = await db.get(Section, world.section_id)
    course = await db.get(Course, section.course_id) if section else None
    return course.instructor_id if course else None


async def join_world(db: AsyncSession, user: User, raw_code: str) -> Player:
    """`worlds.join_world` behind the roster. With the roster open (every world
    until an instructor switches it on) this is the old join, unchanged."""
    code, seat = split_code(raw_code)
    world = await db.scalar(select(World).where(World.join_code == code))
    if world is None:
        # Not a "<class>-<seat>" pair we know: let the ordinary join answer
        # (it says "no world with that join code").
        return await worlds_svc.join_world(db, user, str(raw_code or "").strip())
    roster = roster_of(world)
    if roster["mode"] == "open" or (world.config or {}).get("is_demo"):
        return await worlds_svc.join_world(db, user, code)
    existing = await db.scalar(
        select(Player).where(Player.world_id == world.id, Player.user_id == user.id))
    if existing is not None or user.is_platform_admin \
            or await _instructor_id(db, world) == user.id:
        return await worlds_svc.join_world(db, user, code)

    if roster["mode"] == "emails":
        if (user.email or "").lower() not in set(roster["emails"]):
            raise GameError(NOT_LISTED.format(email=user.email))
        # On the list is not enough: registering takes any address on trust, so
        # a listed address only opens the door once its owner has signed in
        # with a link mailed to it.
        from . import auth as auth_svc

        if not await auth_svc.email_verified(db, user):
            raise GameError(NOT_VERIFIED.format(email=user.email))
        return await worlds_svc.join_world(db, user, code)

    # Personal seat codes. Two accounts may try the same seat at once, so the
    # claim is decided under the world row and from a re-read config.
    if not seat:
        raise GameError(NEEDS_SEAT)
    await locking.lock_world_row(db, world)
    roster = roster_of(world)
    entry = roster["seats"].get(seat)
    if entry is None:
        raise GameError(BAD_SEAT)
    if entry["player_id"]:
        raise GameError(SEAT_TAKEN)
    player = await worlds_svc.join_world(db, user, code)
    seats = {k: dict(v) for k, v in roster["seats"].items()}
    seats[seat] = {**entry, "player_id": str(player.id)}
    _store(world, {**roster, "seats": seats})
    return player


# -- suspected second accounts -----------------------------------------------------

# A pair is worth a look when nearly all of one account's dealing with
# classmates is with ONE classmate, the amount is more than pocket change, and
# the account does little else: it has answered nothing, or it has been emptied.
ALT_MIN_SHARE = 0.8
ALT_MIN_DEALS = 3
ALT_DRAINED_SHARE = 0.3          # of what a new account is handed (net worth)
# Fewer deals are enough when they are a round trip at a loss: the account
# bought a good from its partner and sold the same good back for less (or the
# reverse). Inside the Shop Row band that is how a purse is handed over, and
# two deals do it. The loss must be more than a rounding of a new account's
# worth to count.
ALT_ROUND_TRIP_SHARE = 0.1       # of what a new account is handed


def _start_value() -> int:
    """What a new account is handed: the purse plus the endowment at anchor."""
    coins = int(T.BALANCE["starting_coins"])
    qty = int(T.BALANCE.get("starting_endowment_qty", 0))
    cheapest = min((g.anchor for g in T.GOODS.values() if g.gatherable and g.unlock_week <= 1),
                   default=0)
    return coins + qty * cheapest


async def suspected_alts(db: AsyncSession, world: World) -> list[dict]:
    """Accounts that look like a second account passing wealth to a first.
    Read-only; evidence, not proof, and worded that way."""
    members = await _enrolled(db, world)
    if len(members) < 2:
        return []
    ids = {p.id for p, _ in members}
    by_id = {p.id: (p, u) for p, u in members}

    # value[a][b]: coppers of dealing between a and b (either direction);
    # paid[a][b]: coppers a paid b; deals / days likewise.
    value: dict[uuid.UUID, dict[uuid.UUID, int]] = {i: {} for i in ids}
    paid: dict[uuid.UUID, dict[uuid.UUID, int]] = {i: {} for i in ids}
    deals: dict[uuid.UUID, dict[uuid.UUID, int]] = {i: {} for i in ids}
    days: dict[tuple[uuid.UUID, uuid.UUID], list[int]] = {}
    # bought[(buyer, seller, good)] = [coppers, units]: for the round-trip check.
    bought: dict[tuple[uuid.UUID, uuid.UUID, str], list[int]] = {}

    def add(buyer: uuid.UUID, seller: uuid.UUID, coppers: int, n: int, day_lo: int,
            day_hi: int, good: str = "", units: int = 0) -> None:
        if buyer not in ids or seller not in ids or buyer == seller:
            return
        for a, b in ((buyer, seller), (seller, buyer)):
            value[a][b] = value[a].get(b, 0) + coppers
            deals[a][b] = deals[a].get(b, 0) + n
            span = days.setdefault((a, b), [day_lo, day_hi])
            span[0], span[1] = min(span[0], day_lo), max(span[1], day_hi)
        paid[buyer][seller] = paid[buyer].get(seller, 0) + coppers
        if good and units > 0:
            leg = bought.setdefault((buyer, seller, good), [0, 0])
            leg[0] += coppers
            leg[1] += units

    lane = (await db.execute(
        select(DbTrade.buyer_player_id, DbTrade.seller_player_id, DbTrade.good_id,
               func.sum(DbTrade.price * DbTrade.qty), func.count(DbTrade.id),
               func.min(DbTrade.world_day), func.max(DbTrade.world_day),
               func.sum(DbTrade.qty))
        .where(DbTrade.world_id == world.id,
               DbTrade.buyer_player_id.in_(ids), DbTrade.seller_player_id.in_(ids))
        .group_by(DbTrade.buyer_player_id, DbTrade.seller_player_id,
                  DbTrade.good_id))).all()
    for buyer, seller, good, coppers, n, lo, hi, units in lane:
        add(buyer, seller, int(coppers or 0), int(n or 0), int(lo or 0), int(hi or 0),
            str(good or ""), int(units or 0))

    row = (await db.execute(
        select(EconEvent.actor_player_id, EconEvent.payload, EconEvent.world_day)
        .where(EconEvent.world_id == world.id, EconEvent.kind == "shop_visit_bought",
               EconEvent.actor_player_id.in_(ids)))).all()
    for buyer, payload, day in row:
        try:
            seller = uuid.UUID(str((payload or {}).get("seller_id")))
            total = int((payload or {}).get("total") or 0)
            units = int((payload or {}).get("qty") or 0)
        except (TypeError, ValueError):
            continue
        add(buyer, seller, total, 1, int(day or 0), int(day or 0),
            str((payload or {}).get("good") or ""), units)

    def round_trip(a: uuid.UUID, b: uuid.UUID) -> tuple[int, dict | None]:
        """(coppers a lost, the worst case) buying goods from b dearer than b
        bought the same goods back, over the units that made the round trip."""
        lost, worst = 0, None
        for (buyer, seller, good), (cost, units) in bought.items():
            if buyer != a or seller != b:
                continue
            back = bought.get((b, a, good))
            if not back or not back[1] or not units:
                continue
            dear, cheap = cost / units, back[0] / back[1]
            if dear <= cheap:
                continue
            loss = int(round((dear - cheap) * min(units, back[1])))
            lost += loss
            if worst is None or loss > worst["loss"]:
                worst = {"good": good, "bought_at": int(round(dear)),
                         "sold_at": int(round(cheap)), "loss": loss}
        return lost, worst

    answered = {pid: int(n) for pid, n in (await db.execute(
        select(EconEvent.actor_player_id, func.count(EconEvent.id))
        .where(EconEvent.world_id == world.id,
               or_(EconEvent.kind == "evidence_recorded", EconEvent.kind == "check_answered"),
               EconEvent.actor_player_id.in_(ids))
        .group_by(EconEvent.actor_player_id))).all()}

    from .stats import world_net_worths   # lazy: stats imports half the town

    worth = await world_net_worths(db, world)
    start = _start_value()
    floor = max(60, start // 3)
    listed = set(roster_of(world)["emails"]) if roster_of(world)["mode"] == "emails" else None
    out: list[dict] = []
    for pid in ids:
        total = sum(value[pid].values())
        if not total:
            continue
        other, with_other = max(value[pid].items(), key=lambda kv: kv[1])
        share = with_other / total
        if share < ALT_MIN_SHARE or with_other < floor:
            continue
        lost, trip = round_trip(pid, other)
        handed_over = lost >= max(20, int(start * ALT_ROUND_TRIP_SHARE))
        if deals[pid][other] < ALT_MIN_DEALS and not handed_over:
            continue
        player, user = by_id[pid]
        idle = answered.get(pid, 0) == 0
        # Net worth, not the purse: a student who spent the purse on the shop
        # still owns the shop; an emptied feeder account owns nothing.
        net = int(worth.get(pid, player.coins))
        drained = net <= start * ALT_DRAINED_SHARE
        if not (idle or drained):
            continue
        # The feeder is the one who is idle or emptied; if the other side of
        # the pair fits the same description better, it will be listed itself.
        partner, partner_user = by_id[other]
        sent = paid[pid].get(other, 0)
        back = paid[other].get(pid, 0)
        lo, hi = days[(pid, other)]
        reasons = [f"{share:.0%} of its dealing with classmates is with "
                   f"{partner.merchant_name} ({with_other:,} coppers over "
                   f"{deals[pid][other]} deals, "
                   + (f"day {lo}" if lo == hi else f"days {lo} to {hi}") + ")"]
        if handed_over and trip:
            name = T.GOODS[trip["good"]].name.lower() if trip["good"] in T.GOODS else trip["good"]
            reasons.append(f"it bought {name} from {partner.merchant_name} at "
                           f"{trip['bought_at']} coppers and sold {name} back at "
                           f"{trip['sold_at']} ({lost:,} coppers handed over that way)")
        if idle:
            reasons.append("it has answered no check, rush question or forecast")
        if drained:
            reasons.append(f"it is worth {net:,} coppers now "
                           f"(a new account starts with about {start:,})")
        email = (user.email if user else "") or ""
        if listed is not None and email.lower() not in listed:
            reasons.append("its address is not on the class roster")
        out.append({
            "player_id": str(pid), "merchant": player.merchant_name, "email": email,
            "counterpart": {"player_id": str(other), "merchant": partner.merchant_name,
                            "email": (partner_user.email if partner_user else "") or ""},
            "share": round(share, 2), "coppers": with_other, "deals": deals[pid][other],
            "paid": sent, "received": back, "day_lo": lo, "day_hi": hi,
            "round_trip_loss": lost if handed_over else 0,
            "severity": "alert" if idle and drained else "notable",
            "reasons": reasons,
            "summary": (f"{player.merchant_name} may be a second account for "
                        f"{partner.merchant_name}: " + "; ".join(reasons) + "."),
        })
    # Each of two accounts that deal only with each other fits the pattern
    # when neither has answered anything. Wealth moves one way in such a
    # pair, so only the poorer of the two is listed as the feeder (both, if
    # they are worth exactly the same).
    flagged = {r["player_id"]: r for r in out}

    def _net(pid: str) -> int:
        return int(worth.get(uuid.UUID(pid), by_id[uuid.UUID(pid)][0].coins))

    def _is_the_richer_half(r: dict) -> bool:
        mirror = flagged.get(r["counterpart"]["player_id"])
        return (mirror is not None and mirror["counterpart"]["player_id"] == r["player_id"]
                and _net(r["player_id"]) > _net(mirror["player_id"]))

    out = [r for r in out if not _is_the_richer_half(r)]
    out.sort(key=lambda r: (r["severity"] != "alert", -r["coppers"], r["merchant"]))
    return out
