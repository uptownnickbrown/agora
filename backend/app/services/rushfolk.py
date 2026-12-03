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

# The crowd that comes in for a rush pays a clear retail premium over the
# Market's going price: at a tag of about 1.2x going, six walk-ins in ten can
# pay it, so the units a rush sells fetch about a fifth more than the same
# units sold instantly at the Market (STAGE4 F, "the shop must pay"). The
# overnight shoppers are the bargain hunters who are left: they keep the old,
# thinner premium, and so does the Shop Row band (services/shops.py).
# One source for both numbers: template.RETAIL (balance v3).
RETAIL_PREMIUM = float(T.RETAIL["premium"])
OVERNIGHT_PREMIUM = float(T.RETAIL["overnight_premium"])
SENSIBLE_SHARE = 0.60     # the suggested tag: the dearest most walk-ins can pay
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
    # art pass 3 (stage 5): two more of each kind but the caravans
    "folk:lamplighter": "regular", "folk:stable_lad": "regular",
    "folk:mother": "thrifty", "folk:ratcatcher": "thrifty",
    "folk:clockmaker": "flush", "folk:dandy": "flush",
    "folk:beekeeper": "shopper", "folk:painter": "shopper",
    "caravan:tam": "caravan", "caravan:mirela": "caravan", "caravan:sable": "caravan",
    "caravan:alms": "caravan", "caravan:vex": "caravan",
}
NO_HAGGLE = {"folk:nobleman"}                 # "will not haggle"
EXACT_CHANGE = {"folk:child"}                 # a small purse, spent exactly


# What the eight new faces come in for. The lanes keep template.GOOD_BUYERS
# (who bids at the Market); a counter also sees these.
NEW_FOLK_BUYS = {
    "folk:beekeeper": ("herbs", "wood", "cloth", "tools"),
    "folk:lamplighter": ("bread", "fish", "iron", "tools"),
    "folk:mother": ("bread", "flour", "medicine", "cloth"),
    "folk:painter": ("glowdye", "cloth", "lumber", "tapestries"),
    "folk:stable_lad": ("iron", "tools", "grain", "bread"),
    "folk:ratcatcher": ("fish", "bread", "wood", "herbs"),
    "folk:clockmaker": ("iron", "ore", "tools", "medicine"),
    "folk:dandy": ("garments", "tapestries", "glowdye", "cloth"),
}
RUSH_BUYERS: dict[str, tuple[str, ...]] = {
    g: tuple(T.GOOD_BUYERS.get(g, ())) + tuple(p for p, goods in NEW_FOLK_BUYS.items()
                                               if g in goods)
    for g in T.GOODS
}


def personas_of(typ: str) -> list[str]:
    return [p for p, t in PERSONA_TYPE.items() if t == typ]


def pick_persona(rng: random.Random, typ: str, good_id: str, used: set[str]) -> T.Persona:
    pool = personas_of(typ)
    likes = [p for p in pool if p in RUSH_BUYERS.get(good_id, ())]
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


def budget_median(ref: float, typ: str, mood: dict | None = None,
                  premium: float | None = None) -> float:
    mood = mood or {"crowd": 1.0, "flush": 1.0}
    m = ref * (RETAIL_PREMIUM if premium is None else premium) * TYPE_MEDIAN[typ] * mood["crowd"]
    if typ == "flush":
        m *= mood["flush"] / mood["crowd"] if mood["crowd"] else 1.0
    return m


# Stage 5: a named townsperson keeps ONE purse character for each good from day
# to day (Big Osk is always easy about bread and tight about tools), so
# learning the street pays off. The crowd's spread is unchanged: it is split
# into a lasting part (the character, dealt once per world from its secret)
# and a small daily wobble, whose variances add up to the old single draw.
CHARACTER_SHARE = 0.86     # of the spread that is who they are
DAILY_SHARE = 0.51         # ... and what is left for the day (0.86^2 + 0.51^2 = 1)


def purse_character(secret: str, persona_id: str, good_id: str, typ: str) -> float:
    """This persona's lasting multiplier on the median purse for this good."""
    rng = random.Random(f"purse:{secret}:{persona_id}:{good_id}")
    return math.exp(rng.gauss(0.0, sigma_for(good_id) * TYPE_SIGMA[typ] * CHARACTER_SHARE))


def draw_budget(rng: random.Random, ref: float, good_id: str, typ: str,
                mood: dict | None = None, bonus: float = 1.0,
                premium: float | None = None, character: float | None = None) -> int:
    """One customer's per-unit budget in whole coppers (at least 1). With a
    `character` (a named face's lasting purse for this good) the day only
    wobbles it a little; without one it is a single draw from the whole spread."""
    sigma = sigma_for(good_id) * TYPE_SIGMA[typ]
    if character is None:
        b = budget_median(ref, typ, mood, premium) * bonus * math.exp(rng.gauss(0.0, sigma))
    else:
        b = (budget_median(ref, typ, mood, premium) * bonus * character
             * math.exp(rng.gauss(0.0, sigma * DAILY_SHARE)))
    return max(1, int(round(b)))


def draw_shopper_budget(rng: random.Random, ref: float, good_id: str,
                        mood: dict | None = None) -> int:
    """An overnight shopper: the rush's crowd minus caravans, on the thinner
    overnight premium (the keen ones came by during the day)."""
    typ = rng.choices(list(TYPE_WEIGHTS), weights=list(TYPE_WEIGHTS.values()))[0]
    return draw_budget(rng, ref, good_id, typ, mood, premium=OVERNIGHT_PREMIUM)


def _cdf(z: float) -> float:
    return 0.5 * (1.0 + math.erf(z / math.sqrt(2.0)))


def share_who_can_pay(price: float, ref: float, good_id: str, mood: dict | None = None) -> float:
    """Of the ordinary walk-ins (regulars, penny-pinchers, big spenders), the
    share whose budget reaches `price`. Shoppers-around are left out: they
    follow the cheapest tag in town whatever their purse says."""
    if price <= 0 or ref <= 0:
        return 1.0
    total = got = 0.0
    for typ in ("regular", "thrifty", "flush"):
        w = TYPE_WEIGHTS[typ]
        sigma = sigma_for(good_id) * TYPE_SIGMA[typ]
        total += w
        got += w * _cdf(math.log(budget_median(ref, typ, mood) / price) / sigma)
    return got / total


def sensible_tag(ref: float, good_id: str, mood: dict | None = None) -> int:
    """The tag the shop screen suggests: the dearest whole-copper price that
    about six ordinary walk-ins in ten can still pay. Always at least the
    going price, so the shop never suggests selling under the Market."""
    ref = max(1.0, float(ref))
    p = max(1, int(math.ceil(ref)))
    top = int(math.ceil(ref * 3)) + 1
    while p + 1 <= top and share_who_can_pay(p + 1, ref, good_id, mood) >= SENSIBLE_SHARE:
        p += 1
    return p


def recommend_tag(ref: float, good_id: str, mood: dict | None = None,
                  units: int | None = None, crowd: float | None = None) -> dict:
    """THE tag recommendation, for a shelf of `units` facing about `crowd`
    customers who want this good: {"tag", "can_pay_pct", "why"}. One function
    for the shelf sheet, the pre-open check, GET /shop/pays and the reveal, so
    they can never disagree.

    With plenty on the shelf it is the sensible tag (the dearest that about
    six walk-ins in ten can pay). With FEWER units than buyers the shelf only
    needs its `units` keenest customers, so the tag climbs to the dearest
    price that still leaves about that many able to pay (never fewer than one
    walk-in in three: the crowd is a draw). Never under the sensible tag."""
    base = sensible_tag(ref, good_id, mood)
    out = {"tag": base, "why": "most"}
    if units and crowd and crowd > 0 and units < crowd * SENSIBLE_SHARE:
        need = max(0.33, min(SENSIBLE_SHARE, units / crowd))
        refp = max(1.0, float(ref))
        p, top = base, int(math.ceil(refp * 3)) + 1
        while p + 1 <= top and share_who_can_pay(p + 1, refp, good_id, mood) >= need:
            p += 1
        if p > base:
            out = {"tag": p, "why": "scarce"}
    out["can_pay_pct"] = int(round(100 * share_who_can_pay(out["tag"], max(1.0, float(ref)),
                                                           good_id, mood)))
    return out


# -- lines ---------------------------------------------------------------------------
# Placeholders: {name} {good} {qty} {tag} {offer} {rival} {rival_price} {paid} {ask} {each}.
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
                "You are cheaper than the Market. I noticed.",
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
# Trust round: a callback is settled at once, so its lines are the server's.
CALLBACK_TOOK = {
    "regular": ["{paid}? Now that I can do. Thank you.", "{paid}, just for me? Wrap it up, then.",
                "Oh, go on then. {paid} it is."],
    "thrifty": ["{paid}. I knew patience would pay.", "{paid}? Done, before you change your mind."],
    "flush": ["{paid}? How kind. I shall tell my friends.", "Very well, {paid}. You charm me."],
    "shopper": ["{paid} I can do. The tag stays dear, mind.", "{paid}. That is a fair price at last."],
    "caravan": ["{paid}. We shake on it.", "{paid} each. Load it up."],
}
CALLBACK_REFUSED = {
    "regular": ["{paid}? Kind of you to try. Still more than I have.",
                "Even {paid} is past my purse today. Another time."],
    "thrifty": ["{paid}? Still too rich for me. Good day.", "Not even at {paid}. Sorry."],
    "flush": ["{paid}? No, the moment has passed. Good day.", "Not today, even at {paid}."],
    "shopper": ["{paid}? I will still do better elsewhere.", "No, {paid} is not enough of a cut."],
    "caravan": ["{paid}? The caravan cannot wait for that. Farewell.", "No. We move on."],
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
    # Stage 5: every named face has two or three lines nobody else says.
    ("folk:docker", "open_buy"): ["Shift's over and I could eat a horse. The {good}, quick as you like.",
                                  "Big Osk pays his way. {tag}, was it? Here."],
    ("folk:docker", "sold_happy"): ["Good. That'll see me through to the night tide."],
    ("folk:docker", "open_walk"): ["Not on a docker's wage. I'll come back when my purse is feeling braver."],
    ("folk:thrifty", "open_buy"): ["Old Fennick has been saving for this since the spring. One {good}."],
    ("folk:thrifty", "open_offer"): ["{tag}? In my day that bought the shop. {offer}, and be glad of it."],
    ("folk:thrifty", "sold_grumble"): ["Robbery. Polite robbery, but robbery."],
    ("folk:farmer", "open_buy"): ["Marta's been up since four. The {good}, and no chat."],
    ("folk:farmer", "sold_happy"): ["Fair's fair. I'll tell them at the gate you're honest."],
    ("folk:apprentice", "open_buy"): ["Master sent me for the {good}. I think. Yes. The {good}."],
    ("folk:apprentice", "sold_happy"): ["Thanks! If it's the wrong one I was never here."],
    ("folk:apprentice", "open_walk"): ["Oh. Master only gave me so much. I'd better ask."],
    ("folk:child", "sold_steal"): ["I have a copper LEFT. I am going to be rich."],
    ("folk:minstrel", "open_buy"): ["A {good} for a song? No? Coppers, then. Finch pays in both."],
    ("folk:minstrel", "sold_happy"): ["You'll be in the next verse. A flattering one."],
    ("folk:minstrel", "open_walk"): ["Alas, the purse of a poet. I'll write you a sad one instead."],
    ("folk:tourist", "sold_happy"): ["Wait until they hear about this at home. So authentic!"],
    ("folk:merchant", "open_buy"): ["Master Aldous knows a sound {good} when he sees one. Ring it up."],
    ("folk:merchant", "open_offer"): ["I buy and sell for a living, friend. {offer}, between colleagues."],
    ("folk:merchant", "sold_happy"): ["A clean trade. I may send my clerk round."],
    ("folk:baker", "open_buy"): ["The ovens are waiting and so am I. The {good}, dear."],
    ("folk:baker", "sold_happy"): ["Bless you. There's a bun in it for you tomorrow."],
    ("folk:baker", "open_offer"): ["I know what {good} costs to the copper, dear. {offer}."],
    ("folk:fishwife", "open_buy"): ["Bess Brine wants the {good} and wants it now, before the catch turns."],
    ("folk:fishwife", "sold_grumble"): ["Fine! But I'm telling the whole quay what you charge."],
    ("folk:herbalist", "open_buy"): ["Just the {good}, dear. It is for a poultice, not for me."],
    ("folk:herbalist", "sold_happy"): ["Kind of you. Drink something hot tonight, you look tired."],
    ("folk:miner", "open_buy"): ["Dusty Col. Mind the boots. The {good}, and I'll be out of your way."],
    ("folk:miner", "sold_happy"): ["Solid. Like good rock."],
    ("folk:miner", "open_walk"): ["That's a seam too deep for me. Another day."],
    ("folk:monk", "open_buy"): ["A {good} for the abbey table. The brothers will remember you at supper."],
    ("folk:monk", "sold_happy"): ["Go in peace. And keep the shelf stocked on feast days."],
    ("folk:nobleman", "open_buy"): ["Lord Pettibone does not ask the price. He is told it. {tag}? Very well."],
    ("folk:nobleman", "sold_happy"): ["Have it sent up to the house. No, I shall carry it. How novel."],
    ("folk:scholar", "sold_happy"): ["Fascinating. I must write down what I paid. Now, where is my pen."],
    ("folk:scholar", "open_offer"): ["By my reckoning, and I have reckoned, it is worth {offer}."],
    ("folk:weaver", "open_buy"): ["Master Thrum can tell good work with his eyes shut. The {good}."],
    ("folk:weaver", "open_rival"): ["{rival} has the same weave at {rival_price}. I counted the threads."],
    ("folk:weaver", "sold_grumble"): ["Tight as a good warp. Done."],
    # the eight faces of art pass 3
    ("folk:beekeeper", "open_buy"): ["Now that is a fair {good}, honey. {tag} it is."],
    ("folk:beekeeper", "open_offer"): ["Bees work all summer for what you're asking, dear. {offer}?"],
    ("folk:beekeeper", "open_rival"): ["{rival} has it at {rival_price}, honey. I do like you better, mind."],
    ("folk:lamplighter", "open_buy"): ["Evening, or is it morning... a {good}, if you please. {tag}, very good."],
    ("folk:lamplighter", "open_walk"): ["Too dear for a man who works by candlelight. Good night."],
    ("folk:lamplighter", "sold_happy"): ["Much obliged. I'll leave your lamp lit a little longer."],
    ("folk:mother", "open_buy"): ["Shh, he's asleep. One {good}, quickly please. {tag}."],
    ("folk:mother", "open_offer"): ["I have counted it twice. {offer}, and not a copper more."],
    ("folk:mother", "sold_happy"): ["Thank you. Quietly. Thank you."],
    ("folk:painter", "open_buy"): ["Oh, the colour of that {good}! Like wet ochre. {tag}? Yes."],
    ("folk:painter", "open_rival"): ["{rival} has {good} for {rival_price}, though theirs is a duller shade."],
    ("folk:painter", "sold_happy"): ["I shall paint it before I use it. Possibly instead."],
    ("folk:stable_lad", "open_buy"): ["Morning, missus! The farrier wants a {good}. {tag}, he said that'd be about right."],
    ("folk:stable_lad", "sold_happy"): ["Thanks! I'll run it straight back, honest."],
    ("folk:stable_lad", "open_walk"): ["Oh no. He only gave me so much. I'll have to run back and ask!"],
    ("folk:ratcatcher", "open_offer"): ["Between you and me, Pepper thinks {offer} is generous. Don't you, Pepper?"],
    ("folk:ratcatcher", "walked"): ["Come on, Pepper. We know where we're not wanted."],
    ("folk:ratcatcher", "open_buy"): ["Pepper says the {good}. Pepper's never wrong. {tag}, then."],
    ("folk:clockmaker", "open_buy"): ["Eleven minutes past. A {good}, please. {tag} exactly? Good."],
    ("folk:clockmaker", "open_walk"): ["I have spent ninety seconds here. That is quite enough."],
    ("folk:clockmaker", "sold_happy"): ["Precisely what I came for. Good day, to the minute."],
    ("folk:dandy", "open_buy"): ["Divine. Simply divine. Wrap the {good}, I shan't look at the tag."],
    ("folk:dandy", "open_walk"): ["Dreary. I'd sooner wear a sack. Good day."],
    ("folk:dandy", "sold_happy"): ["It suits me. Everything does, but this especially."],
}

# One customer a rush notices something the shopkeeper did (stage 5). {shop},
# {piece}, {front}, {grade} and {fixture} are filled by services/rush.py.
NOTICE_LINES = {
    "name": ["So this is {shop}! The name is all over town. The {good}, please.",
             "{shop}. I like the sound of it. I'll take the {good}."],
    "piece": ["Is that a new {piece}? It suits the place. The {good}, please.",
              "I came in to look at the {piece}, if I'm honest. I'll take the {good} while I'm here."],
    "front": ["The {front}! You've come up in the world. The {good}, please.",
              "I nearly walked past. It's the {front} now, is it? Very grand. The {good}."],
    "grade": ["A {grade} {piece}, no less. Somebody is doing well. The {good}, please.",
              "They said your {piece} had gone {grade}. They were right. The {good}."],
    "plaque": ["I saw your name on {fixture} this morning. Good of you. The {good}, please.",
               "{fixture}. My mother sat there yesterday. I'll take the {good}."],
}
NOTICE_KINDS = tuple(NOTICE_LINES)


def notice_line(kind: str, seed: str, **fmt) -> str:
    rng = random.Random(f"{seed}:notice")
    text = rng.choice(NOTICE_LINES[kind])
    try:
        return text.format(**fmt)
    except (KeyError, IndexError):
        return text


# -- pushing, upselling and memory -----------------------------------------------------
# {ask} is the price the shopkeeper named, {tag} the tag, {each} the two-for price.

PUSH_LANDED = {
    "regular": ["{ask}? Oh, go on then.", "A touch more than the tag says. Fine, it is worth it."],
    "thrifty": ["{ask}... I will allow it. Once.", "You saw me hesitate and asked anyway. {ask} it is."],
    "flush": ["{ask}? Of course. I was not counting.", "Add it on. I like a shopkeeper with nerve."],
    "shopper": ["{ask}. Still better than the walk across town.", "Cheeky. But yes, {ask}."],
    "caravan": ["{ask} each. You know your worth. Done.", "The wagons can carry {ask}. Load it."],
}
PUSH_MISSED = {
    "regular": ["{ask}? The tag says {tag}, and {tag} is what you get.",
                "No, no. {tag}, like it says. And I will remember that."],
    "thrifty": ["{ask}?! I can read, you know. {tag}. Not a copper more.",
                "The tag says {tag}. I will pay {tag}, and I will sulk about it."],
    "flush": ["Ha. No. The tag will do nicely.", "I pay the tag, friend. I am rich, not silly."],
    "shopper": ["{ask}? I saw the tag. {tag}, or I walk.", "Nice try. {tag}."],
    "caravan": ["We read tags for a living. {tag} each.", "{tag}, as posted. Do not test the caravan."],
}
PUSH_KNOCKED = {
    "regular": ["{ask}? Then I will have it for {paid}, and we will call it even.",
                "That is a cheeky price. {paid}, and I am doing you a favour."],
    "thrifty": ["{ask}?! For that I want it at {paid}. Take it or I go.",
                "You asked too much, so now I ask less. {paid}."],
    "flush": ["Sized me up, did you? {paid}, and count yourself lucky.",
              "I will pay {paid} for the cheek of it."],
    "shopper": ["{ask}? Across town it is less. {paid}, final.", "Now I want a deal. {paid}."],
    "caravan": ["Squeeze a caravan and it squeezes back. {paid} each.",
                "{paid}, or the wagons roll on."],
}
PUSH_WALKED = {
    "regular": ["{ask}? When the tag says {tag}? Good day to you.",
                "I do not shop where the price climbs while I stand here."],
    "thrifty": ["{ask}?! The cheek. I am leaving, and I am telling the neighbours.",
                "Well! I have never. Good DAY."],
    "flush": ["I dislike being sized up. Good day.", "No. And I had such a nice purse for you."],
    "shopper": ["That settles it. Off to {rival}.", "And there it is. I will buy elsewhere."],
    "caravan": ["The caravan does not get squeezed. We ride on.", "Wrong wagon to try that on. Farewell."],
}
UPSELL_TOOK = {
    "regular": ["Two at {each}? You have talked me into it.", "Go on, I will take the pair."],
    "thrifty": ["Two for less each? Now THAT is my kind of sum.", "A discount! I will take both and gloat."],
    "flush": ["Two? Make it two. I shall give one away.", "The pair, yes. Wrap neither."],
    "shopper": ["Two at {each} beats anyone in town. Both, please.", "That is a proper offer. Two."],
    "caravan": ["More at a better price. That is how the caravan likes it."],
}
UPSELL_DECLINED = {
    "regular": ["Just the one, thanks. One is plenty.", "Kind of you, but one will do me."],
    "thrifty": ["Two? I can barely justify one. Just the one.", "One. A second would only tempt me."],
    "flush": ["One is all I can carry today. Just the one.", "Tempting, but no. The one."],
    "shopper": ["One will do. I only came for the one.", "No need. Just the one, at the tag."],
    "caravan": ["We have what we came for."],
}
MEMORY_FOND = ["Back again! You have always been fair with me.",
               "My favourite shop. You never try anything clever.",
               "I told my sister about this place. Same as ever, please."]
MEMORY_WARM = ["You were fair with me last time, so here I am again.",
               "I came back. Last time was a square deal.",
               "Me again. The price was honest, so the walk is worth it."]
MEMORY_WARY = ["I remember last time. You asked for more than the tag.",
               "Back, against my better judgement. The tag is the price today, yes?",
               "I nearly went elsewhere after last time. Let us see."]
MEMORY_NOTE = {
    "fair": "You rang them up at the tag.",
    "treat": "They got a bargain and knew it.",
    "pushed": "They paid a little over the tag.",
    "soured": "You asked for more than they had.",
    "stormed": "They walked out over a push.",
    "haggled": "You settled after a haggle.",
    "snubbed": "You sent them away.",
    "too_dear": "Your tag was over their purse.",
    "bare": "They found the shelf bare.",
    "pair": "They took two for a little less.",
    "found_price": "You found them a price.",
}

# How a customer feels about a failed push: the touchy ones walk out, the
# rest pay the tag and grumble. Dealt per customer, hinted by a temper tell.
TOUCHY_P = {"regular": 0.20, "thrifty": 0.55, "flush": 0.10, "shopper": 0.60, "caravan": 0.35}
# What a second unit is worth to them, as a share of the first (it is always
# worth less: that is the whole lesson of "two for a little less").
SECOND_UNIT = {"regular": (0.50, 0.95), "thrifty": (0.35, 0.80), "flush": (0.70, 1.00),
               "shopper": (0.45, 0.90), "caravan": (0.80, 1.00)}
UPSELL_P = {"regular": 0.40, "thrifty": 0.30, "flush": 0.45, "shopper": 0.30, "caravan": 0.0}
UPSELL_CUT = 0.10            # "two for a little less": this much off each
PUSH_NUDGE, PUSH_BOLD, PUSH_MAX = 0.06, 0.18, 0.50

# -- tells -----------------------------------------------------------------------------
# A tell is a small visible cue: what the customer is doing with their purse
# (how much room there is above the tag) and how they hold themselves (whether
# a failed push would send them out of the door). Tells are honest most of the
# time, one step off now and then, and sometimes there is nothing to read, so
# reading the room is a skill and never a readout of the hidden budget.

ROOM_STEPS = (0.05, 0.15, 0.35)          # tight | some | plenty | deep
ROOM_NAMES = ("tight", "some", "plenty", "deep")
PURSE_TELLS = {
    "tight": [("counting_coins", "Counts the coppers out one at a time."),
              ("fist_of_coins", "Has the exact coins ready in one fist."),
              ("purse_clutched", "Holds the purse shut with both hands.")],
    "some": [("weighing_purse", "Weighs the purse in one hand, thinking."),
             ("second_look", "Looks at the tag, then at the purse, then at the tag.")],
    "plenty": [("jingling_purse", "The purse jingles with every step."),
               ("eyes_wandering", "Is already eyeing what else you have."),
               ("purse_open", "Has the purse open before you say a word.")],
    "deep": [("fat_purse", "A fat purse, worn where everyone can see it."),
             ("no_glance", "Did not so much as glance at the tag."),
             ("coins_spilling", "Coins spill onto the counter. They do not pick them all up.")],
    "blank": [("poker_face", "Gives nothing away."),
              ("hands_hidden", "Hands behind the back, purse out of sight.")],
}
PURSE_TELLS_BY_TYPE = {
    ("thrifty", "tight"): [("counting_coins", "Counts the coins twice, lips moving."),
                           ("purse_knot", "Unpicks a knot in a very small purse.")],
    ("flush", "plenty"): [("jingling_purse", "Jingles a festival purse and beams at everything.")],
    ("flush", "deep"): [("fat_purse", "A purse the size of a loaf, and a servant to carry it.")],
    ("caravan", "plenty"): [("ledger_out", "Has a ledger out and a pencil that is not worried.")],
    ("caravan", "tight"): [("ledger_frown", "Frowns at a ledger with very little left on the page.")],
    # Stage 5: the chip never contradicts the hands. A penny-pincher with room
    # in the purse still looks like a penny-pincher, and a big spender on a
    # thin day still looks like one: the cue says both things at once.
    ("thrifty", "plenty"): [("purse_deeper_than_it_looks",
                             "A very small purse, and it clinks more than a small purse should.")],
    ("thrifty", "deep"): [("eyeing_dear_shelf",
                           "Keeps glancing at your dearest shelf. That purse is not as thin as it looks.")],
    ("flush", "tight"): [("light_pocket",
                          "Pats a pocket and frowns. The big purse stayed at home today.")],
}
# For these the typed cue is always used (a generic one would contradict the chip).
TYPED_ONLY = {("thrifty", "plenty"), ("thrifty", "deep"), ("flush", "tight")}
# The cues that read as a deep purse.
DEEP_TELL_IDS = frozenset({cue for cue, _ in PURSE_TELLS["deep"]}
                          | {cue for (_t, b), rows in PURSE_TELLS_BY_TYPE.items()
                             if b == "deep" for cue, _ in rows})
# Pushfix: how a customer takes being asked for more than the tag. Each one
# has a hidden GIVE, a share of their purse that is the most they will pay
# when asked (dealt per customer from the world's secret, so it cannot be
# rerolled). An easygoing customer may stretch past the purse for a cheeky
# ask, or balk short of it; a prickly one (the temper tell hints which) gives
# less for being pushed. The purse tell reads the purse and the temper tell
# reads the give, so both are worth reading. "A little more" from an
# easygoing customer is never refused while the purse covers it. Measured at
# Pip's tag in
# BALANCE.md: a bold push lands about half the time with neither a deep nor a
# tight purse tell, most of the time on a deep one, rarely on a tight one.
PUSH_GIVE = {False: (0.80, 1.30), True: (0.60, 0.88)}     # easygoing | prickly
# A refused bold ask: who walks out, and who squeezes back. Only a prickly
# customer who warned you (a temper tell, or a regular who remembers the last
# ask) walks, and only when the ask was past their purse. A haggler who would
# not even have paid "a little more" knocks the price under the tag by what a
# little more would have added. Everyone else pays the tag; the streak breaks.
# (WARN_TELL_IDS, below the temper tells.)
HAGGLE_TELLS = {
    # how close an over-budget customer is to paying what you ask
    "firm": [("still_reaching", "Still has a hand on the goods."),
             ("has_not_left", "Talks about leaving. Has not moved an inch.")],
    "middle": [("half_reaching", "Half reaching for the purse already."),
               ("chewing_lip", "Chews a lip, doing sums.")],
    "floor": [("arms_folded", "Arms folded. That offer is close to all they have."),
              ("purse_away", "Has put the purse away while they wait.")],
    "blank": [("poker_face", "Gives nothing away.")],
}
TEMPER_TELLS = {
    True: [("foot_tapping", "Taps a foot. In no mood for games."),
           ("one_eye_on_door", "Keeps one eye on the door."),
           ("chin_up", "Chin up, daring you to try something.")],
    False: [("easy_smile", "Easy smile. In no hurry at all."),
            ("leaning_on_counter", "Leans on the counter for a chat."),
            ("humming", "Hums a tune while they wait.")],
}
# The tells that warn a bold ask may send them out of the door.
WARN_TELL_IDS = frozenset({cue for cue, _ in TEMPER_TELLS[True]} | {"regular_wary"})
READ_P = {"regular": 0.78, "thrifty": 0.84, "flush": 0.78, "shopper": 0.70, "caravan": 0.55}
OFF_BY_ONE_P = 0.12
TEMPER_SHOWN_P = 0.75


def room_bucket(tag: int, cap: int) -> str:
    """How far the customer's limit sits above the tag, as one of four words."""
    room = (cap - tag) / max(1, tag)
    for name, step in zip(ROOM_NAMES, ROOM_STEPS):
        if room < step:
            return name
    return ROOM_NAMES[-1]


def purse_tell(typ: str, persona_id: str, bucket: str, seed: str,
               honest: bool = False) -> dict:
    """The purse cue for a true `bucket`, with the noise described above
    (`honest` switches the noise off: the tutored grand opening)."""
    rng = random.Random(f"{seed}:purse")
    u = 0.0 if honest else rng.random()
    shown = bucket
    if persona_id in EXACT_CHANGE:
        shown = "tight"                     # a child's fistful of coppers never lies
    elif u > READ_P[typ] + OFF_BY_ONE_P:
        shown = "blank"
    elif u > READ_P[typ] and bucket in ROOM_NAMES:
        k = ROOM_NAMES.index(bucket)
        near = [j for j in (k - 1, k + 1) if 0 <= j < len(ROOM_NAMES)]
        shown = ROOM_NAMES[rng.choice(near)]
    pool = PURSE_TELLS_BY_TYPE.get((typ, shown)) or PURSE_TELLS[shown]
    if ((typ, shown) in PURSE_TELLS_BY_TYPE and (typ, shown) not in TYPED_ONLY
            and rng.random() < 0.4):
        pool = PURSE_TELLS[shown]
    cue, text = rng.choice(pool)
    return {"id": cue, "about": "purse", "text": text}


def haggle_tell(typ: str, bucket: str, seed: str, honest: bool = False) -> dict:
    rng = random.Random(f"{seed}:haggle")
    shown = bucket if honest or rng.random() <= READ_P[typ] else "blank"
    cue, text = rng.choice(HAGGLE_TELLS[shown])
    return {"id": cue, "about": "purse", "text": text}


def temper_tell(typ: str, touchy: bool, seed: str, honest: bool = False) -> dict | None:
    rng = random.Random(f"{seed}:temper")
    if not honest and rng.random() > TEMPER_SHOWN_P:
        return None
    cue, text = rng.choice(TEMPER_TELLS[bool(touchy)])
    return {"id": cue, "about": "temper", "text": text}


def push_prices(tag: int) -> dict:
    """The prices a shopkeeper can name above the tag. From the tag alone:
    nothing here may depend on the customer."""
    tag = max(1, int(tag))
    nudge = max(tag + 1, int(math.ceil(tag * (1 + PUSH_NUDGE))))
    bold = max(nudge + 1, int(math.ceil(tag * (1 + PUSH_BOLD))))
    top = max(bold, int(math.floor(tag * (1 + PUSH_MAX))))
    return {"nudge": nudge, "bold": bold, "max": top}


def push_give(touchy: bool, seed: str) -> float:
    """This customer's hidden give (PUSH_GIVE), from the session's seed."""
    lo, hi = PUSH_GIVE[bool(touchy)]
    return round(random.Random(f"{seed}:give").uniform(lo, hi), 3)


def knocked_price(tag: int) -> int:
    """What a haggler who squeezes back pays: the tag less what "a little
    more" would have added (100 -> 94, 9 -> 8). Never under one copper."""
    tag = max(1, int(tag))
    return max(1, tag - (push_prices(tag)["nudge"] - tag))


def upsell_price(tag: int) -> int | None:
    """Per-unit price of "two for a little less", or None when the tag is too
    small to shave a whole copper off."""
    each = int(math.floor(int(tag) * (1 - UPSELL_CUT)))
    return each if 1 <= each < int(tag) else None


def standing_word(standing: int) -> str:
    return "fond" if standing >= 2 else "warm" if standing == 1 else "wary" if standing < 0 else "new"


# -- Pip at your elbow: the grand opening ------------------------------------------------
COACH = {
    "welcome": "Your grand opening! I will stand at your elbow for this one. Watch their hands, not just their words.",
    "ring": "Easy one to start. Your tag is inside their purse, so ring it up.",
    "push": "See that purse? There is room in it. Try asking for a little more than the tag.",
    "upsell": "This one might take two if you shave the price. More sold, a little less on each.",
    "offer": "Your tag is over their purse, so they are haggling. Read their hands before you answer.",
    "offer_floor": "Arms folded, purse away: that offer is close to all they have. Take it, or let them go.",
    "offer_firm": "Still reaching for it: they can stretch. Hold your price, or meet them halfway.",
    "rival": "They have seen it cheaper elsewhere. Match the price to keep the sale, or let them go.",
    "walk": "Too dear for this one, and that is fine. You can nudge the tag for the next customer.",
    "steep": "That tag is well above what the town pays. Bring it down a step and watch who stays.",
    "buy": "Ring it up, or read the purse and ask for a little more. Your call, every time.",
}


_SENTENCE_START = __import__("re").compile(r"(^|[.!?] )([a-z])")


def _bank(bank, typ: str) -> list[str]:
    if isinstance(bank, list):
        return bank
    return bank.get(typ) or bank.get("regular") or ["..."]


def line_for(key: str, typ: str, persona_id: str, seed: str, **fmt) -> str:
    """A seeded line for (key, type, persona). `seed` makes it stable across
    polls; two customers in one rush draw independently."""
    banks = {"open_buy": OPEN_BUY, "open_steal": OPEN_STEAL, "open_offer": OPEN_OFFER,
             "open_rival": OPEN_RIVAL, "open_walk": OPEN_WALK, "sold_happy": SOLD_HAPPY,
             "sold_steal": SOLD_STEAL, "sold_grumble": SOLD_GRUMBLE, "walked": WALKED,
             "push_landed": PUSH_LANDED, "push_missed": PUSH_MISSED, "push_knocked": PUSH_KNOCKED, "push_walked": PUSH_WALKED,
             "upsell_took": UPSELL_TOOK, "upsell_declined": UPSELL_DECLINED,
             "memory_fond": MEMORY_FOND, "memory_warm": MEMORY_WARM,
             "memory_wary": MEMORY_WARY,
             "callback_took": CALLBACK_TOOK, "callback_refused": CALLBACK_REFUSED}
    rng = random.Random(f"{seed}:{key}")
    own = PERSONA_LINES.get((persona_id, key))
    pool = list(own or []) + _bank(banks[key], typ) * (1 if own is None else 0)
    if own and rng.random() < 0.45:
        pool = _bank(banks[key], typ)       # personas keep some of their own voice
    text = rng.choice(pool)
    fmt.setdefault("rival", "the Market")
    for k in ("rival_price", "tag", "offer", "paid", "ask", "each"):
        fmt.setdefault(k, "")
    try:
        text = text.format(**fmt)
    except (KeyError, IndexError):
        return text
    # a name dropped in at the start of a sentence still gets its capital
    return _SENTENCE_START.sub(lambda m: m.group(1) + m.group(2).upper(), text)


def good_word(good_id: str) -> str:
    g = T.GOODS.get(good_id)
    return g.name.lower() if g else good_id
