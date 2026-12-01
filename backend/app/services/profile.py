"""Merchant identity: the shop name over the door, the portrait, the house.

Every student is a merchant with a shopfront on Shop Row. Two things are
theirs to choose (shop name, portrait); the house is dealt at join. Until a
student chooses, sensible defaults are derived on read so nobody is ever a
blank row: "<first name>'s" and an avatar picked from their name.
"""
from __future__ import annotations

import re
import unicodedata
import zlib

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from ..models import Player, Team, World
from .common import GameError, emit
from .renown import rank_brief

# -- portraits -----------------------------------------------------------------

PORTRAIT_COUNT = 16
PORTRAITS: tuple[str, ...] = tuple(f"avatars/a{n:02d}"
                                   for n in range(1, PORTRAIT_COUNT + 1))
_PORTRAIT_RE = re.compile(r"^(?:avatars/)?(a\d{2})$")


def normalize_portrait(raw: str) -> str:
    """Accept "a03" or "avatars/a03"; return the canonical "avatars/a03"."""
    m = _PORTRAIT_RE.match((raw or "").strip().lower())
    slot = f"avatars/{m.group(1)}" if m else ""
    if slot not in PORTRAITS:
        raise GameError("pick one of the sixteen portraits (a01 to a16)")
    return slot


def _stable_index(text: str, n: int) -> int:
    # crc32, not hash(): Python salts str hashes per process.
    return zlib.crc32(text.encode("utf-8")) % n


def default_portrait(player: Player) -> str:
    key = f"{player.merchant_name}|{player.aptitude_good or ''}"
    return PORTRAITS[_stable_index(key, PORTRAIT_COUNT)]


def portrait_of(player: Player) -> str:
    return player.portrait or default_portrait(player)


# -- shop names ----------------------------------------------------------------

SHOP_NAME_MIN = 2
SHOP_NAME_MAX = 28
_ALLOWED_PUNCT = set(" '&.,!-")
_LEET = str.maketrans({"0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "7": "t"})
# A short screen for a classroom: whole words, plus a few stems that are never
# innocent. Deliberately small; this is a courtesy filter, not moderation.
_BLOCKED_WORDS = {
    "ass", "arse", "asshole", "dick", "cock", "pussy", "piss", "twat", "wank",
    "wanker", "fag", "retard", "rape", "rapist", "kike", "spic", "chink",
    "bastard", "penis", "vagina", "sex", "sexy", "boob", "boobs", "tits", "cum",
    "anal", "dildo", "hitler",
}
_BLOCKED_STEMS = ("fuck", "shit", "cunt", "nigg", "fagg", "bitch", "whore",
                  "slut", "porn", "nazi")


def first_name(merchant_name: str) -> str:
    """The first word of a display name, trimmed of trailing punctuation."""
    for word in (merchant_name or "").split():
        cleaned = "".join(c for c in word if c.isalnum() or c in "'-").strip("'-")
        if cleaned:
            return cleaned
    return "Merchant"


def default_shop_name(merchant_name: str) -> str:
    # The default sign is derived from the display name, so it gets the same
    # courtesy screen a chosen shop name does (the display name itself is the
    # student's identity and is never refused for that; see clean_person_name).
    first = first_name(merchant_name)
    if not _is_clean(first):
        first = "Merchant"
    return f"{first}'s"[:SHOP_NAME_MAX]


def shop_name_of(player: Player) -> str:
    return player.shop_name or default_shop_name(player.merchant_name)


def _is_clean(name: str) -> bool:
    tokens = re.split(r"[^a-z0-9]+", name.lower())
    for token in tokens:
        word = token.translate(_LEET)
        if word in _BLOCKED_WORDS or any(word.startswith(s) for s in _BLOCKED_STEMS):
            return False
    squashed = re.sub(r"[^a-z0-9]", "", name.lower()).translate(_LEET)
    return not any(stem in squashed for stem in _BLOCKED_STEMS)


# -- people's names and compact names ---------------------------------------------
# A display name becomes the merchant name on every stall, board and Shop Row,
# a line in the instructor's Monday Brief (markdown, then HTML email) and part
# of the context a model reads. So it is validated STRUCTURALLY where it is
# written: one line, a sane length, letters (any script), digits, spaces and
# the punctuation real names use. That leaves no character that can start a
# markdown heading, list, emphasis, link or an HTML tag, and no line break to
# smuggle a second paragraph in.
#
# It is deliberately NOT screened for rude words: "Kshitij", "Nazir" and
# "Dick" are people, and this name is the student's identity in the gradebook.
# Names stored before this rule existed are made safe where they are rendered
# (`plain_name`), never by locking their owner out.
PERSON_NAME_MIN = 1
PERSON_NAME_MAX = 40
_PERSON_PUNCT = set(" '.-")
COMPACT_NAME_MIN = 2
COMPACT_NAME_MAX = 40


def _name_char_ok(ch: str, punct: set[str]) -> bool:
    # Letters and digits of any script, plus the combining marks many scripts
    # spell names with (unicodedata category M*), plus the allowed punctuation.
    return ch in punct or ch.isdigit() or unicodedata.category(ch)[0] in ("L", "M")


def _normalise_name(raw: str) -> str:
    name = unicodedata.normalize("NFKC", raw)
    name = name.replace("’", "'").replace("‘", "'").replace("–", "-")
    return " ".join(name.split())   # also folds \n, \r, \t, U+0085, U+2028/9


def clean_person_name(raw: str) -> str:
    """Normalise and check a display name. Raises GameError with a line the UI
    can show as-is."""
    if not isinstance(raw, str):
        raise GameError("a name is a few words, nothing fancier")
    name = _normalise_name(raw)
    if len(name) < PERSON_NAME_MIN or not any(ch.isalnum() for ch in name):
        raise GameError("tell us your name: at least one letter")
    if len(name) > PERSON_NAME_MAX:
        raise GameError(f"keep your name to {PERSON_NAME_MAX} characters")
    for ch in name:
        if not _name_char_ok(ch, _PERSON_PUNCT):
            raise GameError("names use letters, numbers, spaces and ' . -")
    if not name[0].isalnum():
        raise GameError("start your name with a letter or a number")
    return name


def clean_compact_name(raw: str) -> str:
    """A compact's name: the shop-name character set and courtesy screen, a
    little longer. It is shown to the whole class and quoted in the Crier and
    the instructor's playbook."""
    if not isinstance(raw, str):
        raise GameError("a compact needs a name of a few words")
    name = _normalise_name(raw)
    if len(name) < COMPACT_NAME_MIN:
        raise GameError(f"a compact's name needs at least {COMPACT_NAME_MIN} characters")
    if len(name) > COMPACT_NAME_MAX:
        raise GameError(f"keep the compact's name to {COMPACT_NAME_MAX} characters")
    for ch in name:
        if not _name_char_ok(ch, _ALLOWED_PUNCT):
            raise GameError("compact names use letters, numbers, spaces and ' & . , ! -")
    if not name[0].isalnum():
        raise GameError("start the compact's name with a letter or a number")
    if not _is_clean(name):
        raise GameError("the Guild clerk refuses to enter that name. Try another")
    return name


def plain_name(raw: object, limit: int = PERSON_NAME_MAX) -> str:
    """A stored name made safe to drop into markdown, an email or a prompt, for
    rows written before `clean_person_name` existed: one line, only the
    characters a valid name could hold, cut to length. Never raises."""
    name = _normalise_name(str(raw or ""))
    name = "".join(ch for ch in name if _name_char_ok(ch, _PERSON_PUNCT | {",", "&", "!"}))
    return " ".join(name.split())[:limit].strip() or "A merchant"


def validate_shop_name(raw: str) -> str:
    """Normalise and check a shop name. Raises GameError with a line the UI
    can show as-is."""
    if not isinstance(raw, str):
        raise GameError("a shop name is a few words, nothing fancier")
    name = unicodedata.normalize("NFKC", raw)
    name = name.replace("’", "'").replace("‘", "'").replace("–", "-")
    name = " ".join(name.split())
    if len(name) < SHOP_NAME_MIN:
        raise GameError(f"a shop name needs at least {SHOP_NAME_MIN} characters")
    if len(name) > SHOP_NAME_MAX:
        raise GameError(f"keep the shop name to {SHOP_NAME_MAX} characters, "
                        "the sign is only so wide")
    for ch in name:
        if not (ch.isalpha() or ch.isdigit() or ch in _ALLOWED_PUNCT):
            raise GameError("shop names use letters, numbers, spaces and ' & . , ! -")
    if not name[0].isalnum():
        raise GameError("start the shop name with a letter or a number")
    if sum(1 for ch in name if ch.isalnum()) < 2:
        raise GameError("a shop name needs at least two letters")
    if not _is_clean(name):
        raise GameError("the sign painter refuses to paint that. Try another name")
    return name


async def set_profile(db: AsyncSession, world: World, player: Player,
                      shop_name: str | None = None,
                      portrait: str | None = None) -> dict:
    """Update either or both. None leaves a field alone; an empty shop name
    hands the sign back to the default."""
    changed: dict = {}
    if shop_name is not None:
        if shop_name.strip() == "":
            if player.shop_name is not None:
                player.shop_name = None
                changed["shop_name"] = None
        else:
            name = validate_shop_name(shop_name)
            taken = await db.scalar(
                select(func.count()).select_from(Player).where(
                    Player.world_id == world.id,
                    Player.id != player.id,
                    func.lower(Player.shop_name) == name.lower())
            )
            if taken:
                raise GameError("another shop on the Row already trades under that name")
            if name != player.shop_name:
                player.shop_name = name
                changed["shop_name"] = name
    if portrait is not None:
        slot = normalize_portrait(portrait)
        if slot != player.portrait:
            player.portrait = slot
            changed["portrait"] = slot
    if changed:
        await emit(db, world, "profile_set", changed, actor=player.id)
    return changed


# -- houses --------------------------------------------------------------------

# Banner colours from the painted-table palette (bible section 9).
HOUSE_COLORS = {
    "lantern": "#D9A93F",   # gold
    "anchor": "#4F7F9B",    # harbour blue
    "quill": "#B5485D",     # rose
    "bellows": "#C4633E",   # terracotta
    "compass": "#7A9460",   # sage
    "ledger": "#8A6A48",    # wood
}
_FALLBACK_COLORS = tuple(HOUSE_COLORS.values())


def house_key(team_name: str) -> str:
    short = (team_name or "").removeprefix("House ").strip()
    return re.sub(r"[^a-z0-9]+", "-", short.lower()).strip("-") or "house"


def house_view(team: Team | None) -> dict | None:
    if team is None:
        return None
    key = house_key(team.name)
    color = HOUSE_COLORS.get(key) or _FALLBACK_COLORS[
        _stable_index(key, len(_FALLBACK_COLORS))]
    return {"id": str(team.id), "key": key, "name": team.name,
            "short": team.name.removeprefix("House ").strip() or team.name,
            "color": color}


async def teams_by_id(db: AsyncSession, world: World) -> dict:
    teams = (await db.scalars(select(Team).where(Team.world_id == world.id))).all()
    return {t.id: t for t in teams}


def identity_view(player: Player, teams: dict) -> dict:
    """The face of a merchant as classmates see it (leaderboard rows, later
    Shop Row and the lane)."""
    return {
        "player_id": str(player.id),
        "merchant": player.merchant_name,
        "shop_name": shop_name_of(player),
        "portrait": portrait_of(player),
        "rank": rank_brief(player.renown or 0),
        "house": house_view(teams.get(player.team_id)),
    }


def profile_view(player: Player, team: Team | None) -> dict:
    """The acting player's own identity block."""
    return {
        "merchant": player.merchant_name,
        "shop_name": shop_name_of(player),
        "shop_name_custom": player.shop_name is not None,
        "portrait": portrait_of(player),
        "portrait_custom": player.portrait is not None,
        "house": house_view(team),
        "portraits": list(PORTRAITS),
        "limits": {"shop_name_min": SHOP_NAME_MIN, "shop_name_max": SHOP_NAME_MAX},
    }


# -- a name bank for seeded classmates and demo visitors -------------------------

SHOP_NAME_BANK: tuple[str, ...] = (
    "The Gilded Ledger", "Copper & Crumb", "Wool & Whistle", "The Honest Loaf",
    "Thimble & Thread", "The Lucky Sheaf", "Saltwind Goods", "Lantern Lane Loaves",
    "The Brass Button", "Fleece & Fancy", "The Oak Counter", "Miller's Rest",
    "The Merry Shuttle", "Plum & Pennies", "The Tidy Till", "Hearth & Barrel",
    "The Painted Awning", "Three Coppers", "Sparrow & Sons", "The Mended Kettle",
    "Barley Row", "The Velvet Bolt", "Old Mill Sundries", "The Corner Stall",
    "Pigeon Post Provisions", "The Quiet Anvil", "Honey & Harness", "The Long Table",
    "The Wren & Wheel", "The Second Sack",
)


def banked_shop_name(key: str, taken: set[str]) -> str:
    """A deterministic pick from the bank that nobody in `taken` (lowercased
    names) already uses. Adds the name to `taken`."""
    start = _stable_index(key, len(SHOP_NAME_BANK))
    for step in range(len(SHOP_NAME_BANK)):
        name = SHOP_NAME_BANK[(start + step) % len(SHOP_NAME_BANK)]
        if name.lower() not in taken:
            taken.add(name.lower())
            return name
    # Bank exhausted (a very large class): number the stalls.
    n = 2
    base = SHOP_NAME_BANK[start]
    while f"{base} {n}".lower() in taken:
        n += 1
    taken.add(f"{base} {n}".lower())
    return f"{base} {n}"
