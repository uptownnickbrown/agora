"""Who walks into a shop, what they will pay, and what they say about it.

Pure module (no database): the Shop Rush (services/rush.py) and the overnight
shoppers (services/shops.py) both draw their budgets from here so the two
channels agree. Everything is seeded; there is no LLM in the loop.

Budgets: a customer's per-unit willingness to pay is lognormal around the
market's going price times a retail premium and a type multiplier. The
spread comes from the good's demand elasticity (template.flow_spec), so a
necessity like medicine is forgiving of a high tag and a luxury like
tapestries is not. Active world conditions nudge the whole crowd.
"""
from __future__ import annotations

import math
import random

from .. import template as T

TYPES = ("regular", "thrifty", "flush", "shopper", "caravan")
TYPE_LABEL = {"regular": "Regular", "thrifty": "Penny-pincher", "flush": "Big spender",
              "shopper": "Shops around", "caravan": "Caravan trader"}

# Share of each day's walk-ins by type (caravans are dealt separately, see rush.py).
TYPE_WEIGHTS = {"regular": 46, "thrifty": 22, "flush": 12, "shopper": 20}

RETAIL_PREMIUM = 1.12     # a shop sells a little above the wholesale going price
TYPE_MEDIAN = {"regular": 1.00, "thrifty": 0.83, "flush": 1.25, "shopper": 0.97,
               "caravan": 1.06}
TYPE_SIGMA = {"regular": 1.0, "thrifty": 0.55, "flush": 0.9, "shopper": 0.9,
              "caravan": 0.5}
# Chance an over-budget customer haggles instead of walking, and how far over
# their budget a tag can be before they will not even try.
HAGGLE_P = {"regular": 0.30, "thrifty": 0.80, "flush": 0.15, "shopper": 0.0, "caravan": 0.90}
HAGGLE_REACH = {"regular": 1.30, "thrifty": 1.35, "flush": 1.20, "shopper": 1.0, "caravan": 1.45}
LOWBALL = {"regular": (0.84, 0.94), "thrifty": (0.78, 0.90), "flush": (0.88, 0.96),
           "shopper": (0.85, 0.95), "caravan": (0.76, 0.86)}
# How far past their budget a firm shopkeeper can push before they walk.
STRETCH = {"regular": (0.02, 0.06), "thrifty": (0.0, 0.03), "flush": (0.03, 0.08),
           "shopper": (0.02, 0.05), "caravan": (0.01, 0.03)}

# Persona -> type. A persona is dealt for its type, preferring the ones who
# shop for the wanted good (T.GOOD_BUYERS), so Mother Brioche buys the flour.
PERSONA_TYPE = {
    "folk:docker": "regular", "folk:apprentice": "regular", "folk:baker": "regular",
    "folk:miner": "regular", "folk:minstrel": "regular",
    "folk:thrifty": "thrifty", "folk:child": "thrifty", "folk:herbalist": "thrifty",
    "folk:monk": "thrifty",
    "folk:tourist": "flush", "folk:merchant": "flush", "folk:nobleman": "flush",
    "folk:scholar": "flush",
    "folk:farmer": "shopper", "folk:fishwife": "shopper", "folk:weaver": "shopper",
    "caravan:tam": "caravan", "caravan:mirela": "caravan", "caravan:sable": "caravan",
    "caravan:alms": "caravan", "caravan:vex": "caravan",
}
NO_HAGGLE = {"folk:nobleman"}                 # "will not haggle"
EXACT_CHANGE = {"folk:child"}                 # a small purse, spent exactly


def personas_of(typ: str) -> list[str]:
    return [p for p, t in PERSONA_TYPE.items() if t == typ]


def pick_persona(rng: random.Random, typ: str, good_id: str, used: set[str]) -> T.Persona:
    pool = personas_of(typ)
    likes = [p for p in pool if p in T.GOOD_BUYERS.get(good_id, ())]
    fresh = [p for p in (likes or pool) if p not in used] or [p for p in pool if p not in used]
    pid = rng.choice(fresh or likes or pool)
    return T.FOLK[pid]


# -- budgets -------------------------------------------------------------------------

def sigma_for(good_id: str) -> float:
    """Spread of willingness to pay: a stiff elasticity packs budgets close
    together (a small rise in the tag loses many buyers), a low one spreads
    them out (some will pay almost anything)."""
    e = T.flow_spec(good_id).demand_elasticity
    return max(0.16, min(0.45, 0.5 / (e + 0.3)))


# What each kind of active condition does to the whole crowd's purse, and to
# the tourists and big spenders in particular (a festival makes them overpay).
_MOOD = {
    "festival": (1.08, 1.30), "boom": (1.06, 1.10), "drought": (1.06, 1.06),
    "slump": (0.93, 0.93), "glut": (0.95, 0.95),
}


def mood_of(conditions: list[dict] | None, good_id: str) -> dict:
    """{"crowd": x, "flush": x, "kinds": [...]} for one good, from the dawn
    conditions list ({"kind","goods",...})."""
    crowd = flush = 1.0
    kinds: list[str] = []
    for c in conditions or []:
        mult = _MOOD.get(c.get("kind"))
        if not mult:
            continue
        goods = c.get("goods") or []
        if goods and good_id not in goods:
            continue
        crowd *= mult[0]
        flush *= mult[1]
        kinds.append(c["kind"])
    return {"crowd": crowd, "flush": flush, "kinds": kinds}


def budget_median(ref: float, typ: str, mood: dict | None = None) -> float:
    mood = mood or {"crowd": 1.0, "flush": 1.0}
    m = ref * RETAIL_PREMIUM * TYPE_MEDIAN[typ] * mood["crowd"]
    if typ == "flush":
        m *= mood["flush"] / mood["crowd"] if mood["crowd"] else 1.0
    return m


def draw_budget(rng: random.Random, ref: float, good_id: str, typ: str,
                mood: dict | None = None, bonus: float = 1.0) -> int:
    """One customer's per-unit budget in whole coppers (at least 1)."""
    sigma = sigma_for(good_id) * TYPE_SIGMA[typ]
    b = budget_median(ref, typ, mood) * bonus * math.exp(rng.gauss(0.0, sigma))
    return max(1, int(round(b)))


def draw_shopper_budget(rng: random.Random, ref: float, good_id: str,
                        mood: dict | None = None) -> int:
    """An overnight shopper: the same crowd as the rush, minus caravans."""
    typ = rng.choices(list(TYPE_WEIGHTS), weights=list(TYPE_WEIGHTS.values()))[0]
    return draw_budget(rng, ref, good_id, typ, mood)


# -- lines ---------------------------------------------------------------------------
# Placeholders: {name} {good} {qty} {tag} {offer} {rival} {rival_price} {paid}.
# Plain, warm and a little silly; no jargon, no em-dash chains.

OPEN_BUY = {
    "regular": ["Morning! {qty} {good}, same as always.",
                "Smells like a good day. I'll have the {good}.",
                "Just the {good} today, thanks. {tag} coppers, is it?"],
    "thrifty": ["Hm. {tag} for {good}? ...Fine. I counted twice.",
                "My purse says yes. Barely. One {good}, please.",
                "I have exactly enough. Let us not make a fuss."],
    "flush": ["Splendid! I will take {qty} of your {good}.",
              "Do not wrap it, I shall carry it proudly. The {good}, please.",
              "Money is for spending. Ring me up."],
    "shopper": ["I looked around, and yours is the one. {good}, please.",
                "You are cheaper than the market stalls. I noticed.",
                "Good tag. I did ask three other shops, you know."],
    "caravan": ["The caravan needs {qty} {good}. Name your price... ah, that one will do.",
                "We are on the road by noon. {qty} {good}, and no dawdling.",
                "A fair tag. We shall remember it."],
}
OPEN_STEAL = {
    "regular": ["Is that really the tag? I will take it before you notice!",
                "That is a lovely price. Do not tell me if it is a mistake."],
    "thrifty": ["Is that a typo? I am buying it before it gets fixed.",
                "My lucky day. I will take every {good} you will sell me."],
    "flush": ["That cheap? I might have paid twice that. Delightful."],
    "shopper": ["Cheapest in town by a mile. I will take it and run."],
    "caravan": ["At that tag I would have paid double. Do not change it."],
}
OPEN_OFFER = {
    "regular": ["{tag}? That is a bit rich for me. How about {offer}?",
                "I was thinking {offer} for the {good}. Meet me there?",
                "Come now, {offer} and we are both home for supper."],
    "thrifty": ["{tag}?! I will give you {offer} and a polite nod.",
                "My whole purse says {offer}. It is a small purse.",
                "{offer}. And I will tell the neighbours how kind you are."],
    "flush": ["Slightly steep, but I like you. {offer}?",
              "I do not usually haggle. Today I am making an exception. {offer}."],
    "shopper": ["Others have it for less. {offer}?"],
    "caravan": ["For {qty} {good}? Surely we get a trader's price. {offer} each.",
                "We buy in bulk and we are tough. {offer} a unit, and you keep the dust.",
                "{offer}. My caravan drivers will sing about it. Or sulk. Your choice."],
}
OPEN_RIVAL = {
    "shopper": ["{rival} has {good} for {rival_price}. Can you do that?",
                "I could walk to {rival}, you know. {rival_price}, they said.",
                "{rival} says {rival_price}. Your move, shopkeeper."],
}
OPEN_WALK = {
    "regular": ["Oh. That is more than I planned. Maybe another day.",
                "I will think on it. (I will not think on it.)"],
    "thrifty": ["{tag}?! I would sooner eat the sign. Good day.",
                "Ha! No. Goodbye."],
    "flush": ["Not for that. Even I have standards.",
              "I do not mind paying, I mind paying too much. Good day."],
    "shopper": ["Not when it is cheaper elsewhere. Good day."],
    "caravan": ["The caravan does not pay that. We will find another stall."],
}
SOLD_HAPPY = {
    "regular": ["Lovely. See you tomorrow!", "A pleasure doing business."],
    "thrifty": ["I suppose that was fair. Do not tell anyone.", "Hm. Good value. Good day."],
    "flush": ["Marvellous. Keep the shine on that counter.", "Worth every copper."],
    "shopper": ["You win this round. I will be back.", "Fair is fair. Thank you."],
    "caravan": ["Done. The wagons will say good things.", "A deal. Load it up."],
}
SOLD_STEAL = {
    "regular": ["Ha! You might want to look at that tag again.", "Bargain of the week!"],
    "thrifty": ["I am telling EVERYONE.", "Oh, I am framing this receipt."],
    "flush": ["I would have paid more. You know that, yes?", "You undersell yourself, friend."],
    "shopper": ["Cheapest in town and it is not close.", "I will be bringing my cousins."],
    "caravan": ["Do not change a thing. We will be back with a bigger wagon."],
}
SOLD_GRUMBLE = {
    "regular": ["Well, that is that. Sold.", "A little less than I hoped, a little more than you wanted."],
    "thrifty": ["A bargain at last. I will say it was my idea.", "You drive a gentle bargain."],
    "flush": ["Splendid. See, haggling is fun.", "Settled. I do enjoy the sport."],
    "shopper": ["Fine, I will buy it here. Do not make it a habit.", "Matched. You are a canny one."],
    "caravan": ["Hard, but fair. Load it.", "We shook on it. That is as good as ink."],
}
WALKED = {
    "regular": ["Oh well. Another day.", "I will try the baker down the road."],
    "thrifty": ["Too rich for me. Good day.", "I will take my coppers and my dignity."],
    "flush": ["Pity. I was in a spending mood.", "Not at that. Good day."],
    "shopper": ["Off to the rival it is.", "Good day. {rival} will be hearing from me."],
    "caravan": ["We are wasting daylight. Farewell.", "The caravan moves on."],
}
# A few people say the same thing their own way.
PERSONA_LINES = {
    ("folk:nobleman", "open_offer"): ["I do not haggle. The tag is {tag}. ...Though {offer} might be amusing."],
    ("folk:nobleman", "open_walk"): ["I do not haggle, and I do not pay that. Good day."],
    ("folk:child", "open_buy"): ["I have {tag} coppers. Exactly! Can I have the {good}?"],
    ("folk:child", "open_walk"): ["That is more than I have. I counted it three times."],
    ("folk:child", "sold_happy"): ["Thank you! I am going to eat it very slowly."],
    ("folk:tourist", "open_buy"): ["Oh how charming! It is all so quaint. I must have the {good}!"],
    ("folk:tourist", "open_steal"): ["Only {tag}? Back home it would be triple. I will take two!"],
    ("folk:scholar", "open_buy"): ["Hm? Oh, yes, the {good}. Where was I? Right. Take my coins."],
    ("folk:farmer", "open_rival"): ["Down the lane {rival} has {good} for {rival_price}. Just saying."],
    ("folk:fishwife", "open_rival"): ["{rival} asks {rival_price}! Are you going to let them win?"],
    ("folk:herbalist", "open_offer"): ["A gentle thought, dear: could it be {offer}?"],
    ("folk:monk", "open_offer"): ["The Lord provides, and so should you. {offer}?"],
    ("caravan:mirela", "open_offer"): ["Mirela does not argue. Mirela states: {offer} for each."],
    ("caravan:tam", "open_offer"): ["Old Tam has bought {good} since before your granddad. {offer} a piece."],
    ("caravan:sable", "open_offer"): ["{offer}. Sable does not say it twice."],
    ("caravan:vex", "open_offer"): ["Grandmother Vex is old, not foolish. {offer} each."],
    ("caravan:alms", "open_offer"): ["Brother Alms asks only for a kind price. {offer}?"],
    ("caravan:vex", "walked"): ["Hmph. Vex will remember this."],
}


def _bank(bank: dict, typ: str) -> list[str]:
    return bank.get(typ) or bank.get("regular") or ["..."]


def line_for(key: str, typ: str, persona_id: str, seed: str, **fmt) -> str:
    """A seeded line for (key, type, persona). `seed` makes it stable across
    polls; two customers in one rush draw independently."""
    banks = {"open_buy": OPEN_BUY, "open_steal": OPEN_STEAL, "open_offer": OPEN_OFFER,
             "open_rival": OPEN_RIVAL, "open_walk": OPEN_WALK, "sold_happy": SOLD_HAPPY,
             "sold_steal": SOLD_STEAL, "sold_grumble": SOLD_GRUMBLE, "walked": WALKED}
    rng = random.Random(f"{seed}:{key}")
    own = PERSONA_LINES.get((persona_id, key))
    pool = list(own or []) + _bank(banks[key], typ) * (1 if own is None else 0)
    if own and rng.random() < 0.45:
        pool = _bank(banks[key], typ)       # personas keep some of their own voice
    text = rng.choice(pool)
    fmt.setdefault("rival", "the market stalls")
    for k in ("rival_price", "tag", "offer", "paid"):
        fmt.setdefault(k, "")
    try:
        return text.format(**fmt)
    except (KeyError, IndexError):
        return text


def good_word(good_id: str) -> str:
    g = T.GOODS.get(good_id)
    return g.name.lower() if g else good_id
