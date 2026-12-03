"""The post-rush question: Pip asks ONE thing, built from the rush's own numbers.

Pure module. `build_question(facts, seed)` picks a shape the rush actually
supports (a tag to compare, a shopper who walked to a rival, a push that
landed, a pair that sold...), fills it with the real figures, shuffles the
choices with the seed, and returns the whole item including the answer key.
The caller shows everything but `answer` and `explanation` until the student
answers.

Every shape checks its own inputs and returns None when this rush cannot
honestly illustrate it: no elasticity from one unit or one price, no "surplus
on the shelf" when the bell cut the queue short, no claim about "your tag"
when the tag moved. When no data shape is ready Pip asks a sound question
about the reveal card itself, and when even that has nothing to stand on he
asks nothing.

`facts` (all built by services/rush.py from the finished session):
    customers: [{i, name, type, good_id, qty, budget, outcome, sold_qty, paid,
                 action, kind, tag, rival: {name, price} | None,
                 ask, push, upsell, second}]   customers MET
        `budget` is what the customer would pay at THIS shop (for someone who
        shops around: held down by the cheaper shop), the same number the
        reveal card plots.
    stock_start / stock_end: {good: qty}
    tags: {good: [tag, ...]}  the tags in force during the rush
    going: {good: coppers}
    names: {good: display name}
    perks: the dressing perks; equipped: [(piece_name, perk_kind, value)]
    reason: why the rush ended; unmet: customers dealt but never reached

Each shape maps to one learning objective in pedagogy/bank.py.
"""
from __future__ import annotations

import math
import random

# Shapes and the learning objective each one is evidence for.
SHAPES = {
    "revenue_test": "ch5-total-revenue",
    "elasticity_two_tags": "ch5-elasticity-def",
    "lowball_surplus": "ch2-opportunity-cost",
    "walkout_substitutes": "ch5-determinants",
    "sold_out_cheap": "ch3-shortage-surplus",
    "left_on_shelf": "ch3-shortage-surplus",
    "willingness_to_pay": "ch3-demand-vs-qd",
    "second_unit": "ch2-marginal-thinking",
    "demand_dots": "ch3-demand-vs-qd",
    "dressing_differentiation": "ch10-differentiation",
    # Stage 5: stock left because few people came (not because of the tag),
    # and the grand opening's plain recall of who paid and who would not.
    "few_buyers": "ch3-demand-vs-qd",
    "counter_recall": "ch3-demand-vs-qd",
}
# Asked only when no shape built from this rush's own decisions is ready.
FALLBACK_SHAPES = ("demand_dots", "dressing_differentiation")

MIN_MET = 3              # customers served or lost at the counter before Pip asks anything
MIN_CROWD = 4            # customers for one good before a claim about "your customers"
MIN_SWEET_CROWD = 5      # customers who wanted the good before a "best single tag" is claimed
MIN_SWEET_STOCK = 4      # units on the shelf before a "best single tag" is claimed
MIN_ELASTIC_CROWD = 5    # ... before an elasticity
MIN_ELASTIC_UNITS = 3    # units wanted at the lower price before an elasticity
MIN_PRICE_GAP = 0.05     # two prices closer than this are one price
MIN_SURPLUS = 3          # coppers a haggle must have left on the table to be worth a question
MIN_SURPLUS_SHARE = 0.03 # ... and this share of the price paid


# -- small helpers ---------------------------------------------------------------------

def _met(facts: dict, good: str) -> list[dict]:
    return [c for c in facts["customers"] if c["good_id"] == good]


def _served(facts: dict) -> list[dict]:
    """Customers who reached the counter (a bare shelf is not a meeting)."""
    return [c for c in facts["customers"] if c.get("outcome") != "bare"]


def wanted(met: list[dict], price: int) -> int:
    """Units wanted at a posted `price`: every customer whose budget reaches it."""
    return sum(c["qty"] for c in met if c["budget"] >= price)


def sweet_spot(met: list[dict], stock: int, cost: int = 0) -> tuple[int, int]:
    """(price, revenue) of the single tag that would have earned most from these
    customers, selling at most `stock` units to the highest budgets first.
    With a `cost` on every unit sold (a consignment crate's wholesale price)
    "earned most" means what the shop KEEPS, (price - cost) x units: the tag
    that takes most over the counter is not the best one when each sale owes
    a supplier."""
    cost = max(0, int(cost or 0))
    best = (0, 0)
    best_kept = 0
    for p in sorted({c["budget"] for c in met}):
        units = min(stock, wanted(met, p))
        kept = (p - cost) * units
        if kept > best_kept or (kept == best_kept and kept > 0 and p > best[0]):
            best, best_kept = (p, p * units), kept
    return best


def sweet_ok(met: list[dict], stock: int) -> bool:
    """Trust round: a sweet spot (the best single tag) is claimed only from
    at least MIN_SWEET_CROWD customers who wanted the good and a shelf of at
    least MIN_SWEET_STOCK units. Under that, scarcity or two deep purses set it."""
    return len(met) >= MIN_SWEET_CROWD and int(stock or 0) >= MIN_SWEET_STOCK


def cost_of(facts: dict, good: str) -> int:
    """What each unit of `good` sold in this rush owed somebody else (the
    supplier of a consignment crate), or 0 for the shop's own stock."""
    return max(0, int((facts.get("cost") or {}).get(good) or 0))


def _focus_good(facts: dict, at_least: int = MIN_CROWD) -> str | None:
    """The good with the most customers met (enough of them to say anything)."""
    counts: dict[str, int] = {}
    for c in facts["customers"]:
        counts[c["good_id"]] = counts.get(c["good_id"], 0) + 1
    if not counts:
        return None
    good = max(sorted(counts), key=lambda g: counts[g])
    return good if counts[good] >= at_least else None


def _final_tag(facts: dict, good: str) -> int | None:
    tags = facts["tags"].get(good) or []
    return tags[-1] if tags else None


def _one_tag(facts: dict, good: str) -> bool:
    """True when the good carried a single tag for the whole rush, so "your
    tag" means one number."""
    return len(set(facts["tags"].get(good) or [])) == 1


def _name(facts: dict, good: str) -> str:
    return str(facts["names"].get(good, good)).lower()


def _pct(x: float) -> int:
    return int(round(abs(x) * 100))


def _far_enough(a: int, b: int) -> bool:
    return a != b and abs(a - b) / max(1, min(a, b)) >= MIN_PRICE_GAP


# -- shape builders (each returns a dict or None) ----------------------------------------

def _two_prices(facts: dict, good: str) -> tuple[int, int] | None:
    """Your tag and the tag that would have earned most (or, failing that, 25%
    above yours), so the pair always says something."""
    met = _met(facts, good)
    tag = _final_tag(facts, good)
    if not met or not tag:
        return None
    stock = facts["stock_start"].get(good, 0)
    if not sweet_ok(met, stock):
        return None                      # never a question from a thin sample
    sweet, _ = sweet_spot(met, stock, cost_of(facts, good))
    other = sweet if sweet and sweet != tag else int(round(tag * 1.25))
    if other == tag:
        other = tag + 1
    return tag, other


def revenue_test(facts: dict, rng: random.Random) -> dict | None:
    good = _focus_good(facts)
    pair = _two_prices(facts, good) if good else None
    if not pair:
        return None
    met = _met(facts, good)
    stock = facts["stock_start"].get(good, 0)
    a, b = pair
    qa, qb = min(stock, wanted(met, a)), min(stock, wanted(met, b))
    ra, rb = a * qa, b * qb
    if qa == qb:
        # both tags sell the same units: a sum, not a lesson about demand
        return None
    cost = cost_of(facts, good)
    if cost:
        # Every unit owed a supplier: the question is what the shop KEEPS.
        return _kept_test(facts, good, cost, (a, qa, ra), (b, qb, rb))
    # Two different prices, two different takings, and at least a couple of
    # units behind the comparison: otherwise there is nothing to compare.
    if ra == rb or max(qa, qb) < 2 or a == b:
        return None
    win, lose = ((a, qa, ra), (b, qb, rb)) if ra > rb else ((b, qb, rb), (a, qa, ra))
    higher_wins = win[0] > lose[0]
    why = ("each sale is worth more, and the sales you lose cost less than that"
           if higher_wins else
           "the extra buyers more than make up for the smaller price on each")
    name = _name(facts, good)
    wrong_why = ("more customers always means more revenue" if higher_wins else
                 "each sale is worth more")
    return {
        "prompt": (f"Look at the {len(met)} {name} customers you met. At {a} coppers, {qa} "
                   f"units would have sold, for {ra} in all. At {b} coppers, {qb} would have "
                   f"sold, for {rb}. Which tag earns more, and why?"),
        "choices": [f"The {win[0]} tag: {why}",
                    f"The {lose[0]} tag: {wrong_why}",
                    "They earn the same, because revenue is always price times quantity",
                    "You cannot tell without knowing what the goods cost to make"],
        "explanation": (f"Revenue is price times quantity: {win[0]} x {win[1]} = {win[2]} beats "
                        f"{lose[0]} x {lose[1]} = {lose[2]}."),
        "why_wrong": ["",
                      ("More customers is not the same as more money, because a lower price "
                       "takes something off every sale. Multiply each tag by its units and "
                       "compare the two totals." if higher_wins else
                       "A bigger price on each sale only helps if enough sales survive it. "
                       "Multiply each tag by its units and compare the two totals."),
                      "Revenue is price times quantity at both tags, but the prices and the "
                      "quantities differ, so the two products can differ too. Work both out.",
                      "Cost matters for profit, not for revenue. Revenue is only what comes in "
                      "over the counter: the tag times the units sold."],
        "context": {"good_id": good, "tag_a": a, "units_a": qa, "revenue_a": ra,
                    "tag_b": b, "units_b": qb, "revenue_b": rb},
    }


def _kept_test(facts: dict, good: str, cost: int, one: tuple[int, int, int],
               two: tuple[int, int, int]) -> dict | None:
    """The two-tag comparison for a consignment crate: each unit sold owes the
    supplier `cost`, so the tag that earns more is the one that leaves more
    after that, (tag - cost) x units, whichever rings up more."""
    (a, qa, ra), (b, qb, rb) = one, two
    ka, kb = (a - cost) * qa, (b - cost) * qb
    if ka == kb or max(qa, qb) < 2 or a == b:
        return None
    win, lose = ((a, qa, ra, ka), (b, qb, rb, kb)) if ka > kb else ((b, qb, rb, kb), (a, qa, ra, ka))
    name = _name(facts, good)
    met = _met(facts, good)
    rings_more = lose[2] > win[2]
    lose_why = ("it rings up more over the counter" if rings_more else
                "it sells more of them" if lose[1] > win[1] else "each sale keeps more")
    return {
        "prompt": (f"Look at the {len(met)} {name} customers you met. The supplier takes {cost} "
                   f"coppers for every one you sell. At a tag of {a}, {qa} would have sold: "
                   f"{ra} over the counter, {ka} left for you. At {b}, {qb} would have sold: "
                   f"{rb} over the counter, {kb} left for you. Which tag earns you more, and why?"),
        "choices": [f"The {win[0]} tag: you keep {win[0] - cost} on each of {win[1]} sales, "
                    f"which is the larger sum",
                    f"The {lose[0]} tag: {lose_why}",
                    "They earn you the same, because the supplier takes the same from every sale",
                    "Whichever rings up more over the counter, because the supplier is paid "
                    "either way"],
        "explanation": (f"What you keep is the tag less the supplier's {cost}, times the units: "
                        f"({win[0]} - {cost}) x {win[1]} = {win[3]} beats "
                        f"({lose[0]} - {cost}) x {lose[1]} = {lose[3]}. What comes in over the "
                        "counter is revenue; what is left after the cost of each unit is yours."),
        "why_wrong": ["",
                      (f"It does ring up more, {lose[2]} against {win[2]}, but {cost} of every "
                       "sale goes to the supplier. Take that off each unit first, then multiply."
                       if rings_more else
                       f"Take the supplier's {cost} off each tag first, then multiply by the "
                       "units and compare the two sums."),
                      f"The supplier's {cost} is the same on every unit, but the two tags leave "
                      "different amounts above it and sell different numbers of units.",
                      "The supplier is paid for every unit either way, so more units sold means "
                      "more owed. Compare what is left after the supplier, not what comes in."],
        "context": {"good_id": good, "tag_a": a, "units_a": qa, "revenue_a": ra,
                    "tag_b": b, "units_b": qb, "revenue_b": rb, "cost": cost,
                    "kept_a": ka, "kept_b": kb},
    }


def _elastic_pair(met: list[dict], tag: int) -> tuple[int, int] | None:
    """Two prices (low, high), one of them the tag, with enough units wanted at
    each to compute an elasticity from: at least MIN_ELASTIC_UNITS at the low
    price and one at the high price."""
    budgets = sorted({c["budget"] for c in met})
    up = max(tag + 1, int(round(tag * 1.25)))
    down = min(tag - 1, int(round(tag * 0.8)))
    pairs: list[tuple[int, int]] = [(tag, up)]
    # the dearest price above the tag that still keeps one customer
    above = [b for b in budgets if tag < b < up and _far_enough(tag, b)]
    if above:
        pairs.append((tag, above[-1]))
    if down >= 1:
        pairs.append((down, tag))
    for lo, hi in pairs:
        if (_far_enough(lo, hi) and wanted(met, lo) >= MIN_ELASTIC_UNITS
                and wanted(met, hi) >= 1):
            return lo, hi
    return None


# What went wrong when a student picks each label and it is not the one the
# numbers give (BANK_API `why_wrong`: about the option picked, never the answer).
_ELASTIC_NOTES = {
    "elastic": ("Elastic means the quantity moved by a clearly bigger percentage than the price. "
                "Set the two percentages in the question side by side and check which is bigger."),
    "inelastic": ("Inelastic means the quantity did move, but by a clearly smaller percentage than "
                  "the price. Set the two percentages in the question side by side and check both "
                  "halves of that."),
    "unit elastic": ("Unit elastic is the knife edge where the two percentages match. Set the two "
                     "in the question side by side: they are too far apart for that."),
    "perfectly inelastic": ("Perfectly inelastic means not one customer dropped out when the price "
                            "rose. The question shows the quantity did move."),
}


def elasticity_two_tags(facts: dict, rng: random.Random) -> dict | None:
    good = _focus_good(facts, MIN_ELASTIC_CROWD)
    tag = _final_tag(facts, good) if good else None
    if not tag:
        return None
    met = _met(facts, good)
    pair = _elastic_pair(met, tag)
    if not pair:
        return None
    p1, p2 = pair
    q1, q2 = wanted(met, p1), wanted(met, p2)
    dq = (q2 - q1) / ((q1 + q2) / 2)
    dp = (p2 - p1) / ((p1 + p2) / 2)
    e = abs(dq / dp)
    if q1 == q2:
        kind = "perfectly inelastic"
    elif e > 1.1:
        kind = "elastic"
    elif e < 0.9:
        kind = "inelastic"
    else:
        kind = "unit elastic"
    name = _name(facts, good)
    labels = {
        "elastic": "Elastic: quantity fell by a bigger percentage than the price rose",
        "inelastic": "Inelastic: quantity fell by a smaller percentage than the price rose",
        "unit elastic": "Unit elastic: the two percentages match, so revenue would not move",
        "perfectly inelastic": "Perfectly inelastic: nobody changed what they bought",
    }
    moved = (f"the quantity fell about {_pct(dq)}%" if q2 < q1 else
             "the quantity did not change")
    return {
        "prompt": (f"Your {name} customers wanted {q1} units at {p1} coppers and {q2} at {p2}. "
                   f"From one price to the other the price rose about {_pct(dp)}% and {moved} "
                   "(both measured against the midpoint). Between those two tags, demand was:"),
        "choices": [labels[kind]] + [labels[k] for k in labels if k != kind],
        "explanation": (f"Elasticity is the percentage change in quantity over the percentage change "
                        f"in price: about {_pct(dq)}% over {_pct(dp)}%, so demand was {kind}."),
        "why_wrong": [""] + [_ELASTIC_NOTES[k] for k in labels if k != kind],
        "context": {"good_id": good, "price_a": p1, "units_a": q1, "price_b": p2, "units_b": q2,
                    "price_pct": _pct(dp), "qty_pct": _pct(dq)},
    }


def lowball_surplus(facts: dict, rng: random.Random) -> dict | None:
    best = None
    for c in facts["customers"]:
        if c["outcome"] == "bought" and c.get("action") in ("take", "halfway"):
            unit = c["paid"] // max(1, c.get("sold_qty") or c["qty"])
            gap = c["budget"] - unit
            # A copper or two is rounding, not a lesson: the gap has to be
            # big enough to be worth naming.
            if gap >= max(MIN_SURPLUS, int(math.ceil(unit * MIN_SURPLUS_SHARE))) and (
                    best is None or gap > best[0]):
                best = (gap, c, unit)
    if not best:
        return None
    gap, c, unit = best
    name = _name(facts, c["good_id"])
    return {
        "prompt": (f"{c['name']} paid you {unit} for the {name}. They would have gone as high as "
                   f"{c['budget']}. The {gap} coppers in between is best described as:"),
        "choices": [f"Surplus the buyer kept: what they would have paid minus what they paid",
                    "Your profit on the sale",
                    "A cost the buyer carries for you",
                    "Nothing, because money you never asked for was never yours"],
        "explanation": (f"The gap between what a buyer would pay and what they do pay is theirs. "
                        f"Settling early left {gap} coppers a unit on the table, but holding firm "
                        "might have lost the sale, so the next-best choice has a price too."),
        "why_wrong": ["",
                      "Profit is what you keep after your costs, and these coppers never reached "
                      "your till. Ask who ended the sale better off by that amount.",
                      "The buyer did not pay these coppers to anyone. They were ready to part "
                      "with them and did not have to, which is a gain for them, not a cost.",
                      "The gap is real even though no coin moved: someone valued the goods above "
                      "what they paid for them. Economists count that gain and give it a name."],
        "context": {"customer": c["name"], "good_id": c["good_id"], "paid": unit,
                    "budget": c["budget"], "gap": gap},
    }


def walkout_substitutes(facts: dict, rng: random.Random) -> dict | None:
    pick = next((c for c in facts["customers"]
                 if c["outcome"] == "walked" and c.get("rival")
                 and int(c["rival"]["price"]) < int(c["tag"])), None)
    if not pick:
        return None
    r = pick["rival"]
    name = _name(facts, pick["good_id"])
    return {
        "prompt": (f"{pick['name']} saw your {pick['tag']} tag on the {name} and walked off to "
                   f"{r['name']}, who had it for {r['price']}. What does that say about demand "
                   f"for your {name}?"),
        "choices": ["It is more elastic: with a close substitute down the street, shoppers switch over a small gap",
                    "It is inelastic: shoppers are loyal and will pay whatever you ask",
                    "Demand shifted right: more people want it than before",
                    "It is a shortage: there is not enough to go around"],
        "explanation": ("The more close substitutes a good has, the more elastic its demand: "
                        "a small price gap sends shoppers to the rival."),
        "why_wrong": ["",
                      "A loyal shopper would have stayed and paid. This one left over a gap in "
                      "price, which is the opposite of paying whatever you ask.",
                      "A shift right would mean more people wanting the good at every price. "
                      "Here one shopper weighed your price against a rival's, which is a response "
                      "to price, not a change in how many want it.",
                      "A shortage is when buyers want more than is for sale at the price. There "
                      "was stock on your shelf; the shopper simply chose the cheaper one."],
        "context": {"customer": pick["name"], "good_id": pick["good_id"], "tag": pick["tag"],
                    "rival": r["name"], "rival_price": r["price"]},
    }


def _shelf_numbers(facts: dict) -> tuple[str, int, int, int, int] | None:
    good = _focus_good(facts)
    tag = _final_tag(facts, good) if good else None
    # "At your tag" has to mean one tag: a shelf repriced mid-rush has no
    # single quantity demanded to set against the quantity supplied.
    if not tag or not _one_tag(facts, good):
        return None
    met = _met(facts, good)
    # ... and every unit has to have gone at the tag or above it. Units let go
    # for less (a haggle, a matched rival, two for a little less) sold to
    # people the tag itself would have turned away, so "wanted at your tag"
    # would contradict the units the card shows sold.
    for c in met:
        sold = int(c.get("sold_qty") or (c["qty"] if c["outcome"] == "bought" else 0))
        if c["outcome"] == "bought" and sold > 0 and c["paid"] // sold < tag:
            return None
    qd = wanted(met, tag)
    qs = facts["stock_start"].get(good, 0)
    left = facts["stock_end"].get(good, 0)
    return good, tag, qd, qs, left


def sold_out_cheap(facts: dict, rng: random.Random) -> dict | None:
    n = _shelf_numbers(facts)
    if not n:
        return None
    good, tag, qd, qs, left = n
    if left > 0 or qd <= qs or qs <= 0:
        return None
    name = _name(facts, good)
    return {
        "prompt": (f"You brought {qs} {name} and sold out at {tag} coppers. The customers you "
                   f"met wanted {qd} units at that tag. What does that mean?"),
        "choices": ["A shortage at your price: they wanted more than you supplied, so a higher tag could still sell out",
                    "A surplus at your price: you supplied more than they wanted",
                    "Equilibrium: supply and demand matched exactly",
                    "Perfectly elastic demand"],
        "explanation": (f"Quantity demanded ({qd}) was above quantity supplied ({qs}) at {tag}: "
                        "a shortage, which is the market telling you the tag was too low."),
        "why_wrong": ["",
                      "A surplus leaves goods on the shelf at the end, and yours was bare. Compare "
                      "the two numbers in the question: what they wanted and what you brought.",
                      "At equilibrium the quantity wanted equals the quantity for sale. Compare "
                      "the two numbers in the question: they are not equal.",
                      "Perfectly elastic demand would mean every buyer vanishes the moment the tag "
                      "rises by a copper. Nothing here tests that: the question sets how much was "
                      "wanted against how much you had."],
        "context": {"good_id": good, "tag": tag, "demanded": qd, "supplied": qs},
    }


def left_on_shelf(facts: dict, rng: random.Random) -> dict | None:
    n = _shelf_numbers(facts)
    if not n:
        return None
    good, tag, qd, qs, left = n
    # Only when everyone who was coming did come: if the bell cut the queue
    # short, stock is left because time ran out, not because of the tag.
    if left <= 0 or qd >= qs or int(facts.get("unmet") or 0) > 0:
        return None
    # ... and only when a lower tag really would have sold more: somebody who
    # came was priced out. If every customer who walked in could already pay,
    # the stock is left because few people came, and "cut the tag" would be a
    # wrong lesson drawn from the game's own numbers (`few_buyers` asks that).
    met = _met(facts, good)
    most = max((wanted(met, p) for p in range(1, tag)), default=qd)
    if most <= qd:
        return None
    clears = most >= qs
    remedy = "would clear it" if clears else "would sell more of it"
    name = _name(facts, good)
    return {
        "prompt": (f"You brought {qs} {name} and ended with {left} still on the shelf. At your "
                   f"{tag} tag, the customers who came wanted only {qd} units. What does that mean?"),
        "choices": [f"A surplus at your price: you supplied more than they wanted, and a lower tag {remedy}",
                    "A shortage at your price: they wanted more than you supplied",
                    "Equilibrium: nothing needs to change",
                    "Perfectly inelastic demand"],
        "explanation": (f"Quantity supplied ({qs}) was above quantity demanded ({qd}) at {tag}: "
                        "a surplus, which pushes a seller to cut the tag."
                        + ("" if clears else
                           f" Here the customers you met would have taken {most} at most, so a "
                           "lower tag sells more without emptying the shelf.")),
        "why_wrong": ["",
                      "A shortage sends buyers home empty-handed. Here it was goods that were left "
                      "over. Compare what they wanted with what you brought.",
                      "At equilibrium nothing is left over and nobody is turned away. You ended "
                      "with stock on the shelf, so something does need to change.",
                      "Perfectly inelastic demand means buyers take the same amount at any price. "
                      "Nothing here tests that: the question sets what was wanted against what you "
                      "brought, at one tag."],
        "context": {"good_id": good, "tag": tag, "demanded": qd, "supplied": qs, "left": left},
    }


def few_buyers(facts: dict, rng: random.Random) -> dict | None:
    """Stock left over although everyone who came could pay: the limit was the
    number of buyers, not the tag. The surplus question's honest twin."""
    n = _shelf_numbers(facts)
    if not n:
        return None
    good, tag, qd, qs, left = n
    if left <= 0 or qd >= qs or int(facts.get("unmet") or 0) > 0:
        return None
    met = _met(facts, good)
    most = max((wanted(met, p) for p in range(1, tag)), default=qd)
    if most > qd or qd <= 0:
        return None                      # somebody was priced out: `left_on_shelf` asks
    came = len(met)
    name = _name(facts, good)
    return {
        "prompt": (f"{came} people came in for {name} and every one of them could pay your "
                   f"{tag} tag. You brought {qs} and {left} are still on the shelf. Would a "
                   "lower tag have sold the rest?"),
        "choices": ["No: everyone who came already bought. A lower tag changes how much the people in the shop buy, not how many people walk in",
                    "Yes: a low enough tag always empties the shelf",
                    "Yes: stock left over is a shortage, and a lower tag ends a shortage",
                    "No: because demand for it is perfectly elastic"],
        "explanation": (f"The dots on the card are the {came} people who came for {name}, and all "
                        f"of them could pay {tag}. Cutting the tag would have given them a "
                        "bargain and sold no more. The shelf was too full for the day's crowd: "
                        "that is about how many buyers there were, not about the price."),
        "why_wrong": ["",
                      "A lower tag only helps when somebody was put off by the price. Look at the "
                      "card: nobody who came was.",
                      "A shortage is when buyers go home empty-handed. Here it was goods that "
                      "were left over, and nobody went without.",
                      "Perfectly elastic demand would mean buyers vanish the moment the tag "
                      "rises by a copper. Nothing here tests that. Count the people who came "
                      "against the units you brought."],
        "context": {"good_id": good, "tag": tag, "demanded": qd, "supplied": qs, "left": left,
                    "came": came},
    }


def counter_recall(facts: dict, rng: random.Random) -> dict | None:
    """The grand opening's question: a plain recall of what just happened at
    the counter, read as willingness to pay. No arithmetic, no chart."""
    served = [c for c in _served(facts) if c.get("kind") in ("buy", "walk", "offer", "rival")]
    paid_tag = [c for c in served if c["outcome"] == "bought" and c.get("kind") == "buy"
                and c.get("sold_qty") and c["paid"] // max(1, c["sold_qty"]) >= c["tag"]]
    if not paid_tag:
        return None
    # Trust round: the premise says what really happened. Someone who paid
    # exactly the tag is the cleanest example; a pushed sale is told as one.
    paid_tag.sort(key=lambda c: c["paid"] // max(1, c["sold_qty"]) != c["tag"])
    a = paid_tag[0]
    good, tag = a["good_id"], int(a["tag"])
    name = _name(facts, good)
    unit = a["paid"] // max(1, a["sold_qty"])
    paid_words = (f"paid your {tag} tag for {name}" if unit == tag else
                  f"paid {unit} for {name}, over your {tag} tag,")
    balked = [c for c in served if c["good_id"] == good and c["tag"] == tag
              and c.get("kind") in ("walk", "offer", "rival") and c["name"] != a["name"]]
    if balked:
        b = balked[0]
        return {
            "prompt": (f"{a['name']} {paid_words.rstrip(',')}. {b['name']} looked at the "
                       "same tag and would not. What is the simplest reading of that?"),
            "choices": [f"{name.capitalize()} was worth {tag} or more to {a['name']}, and less than {tag} to {b['name']}",
                        f"{b['name']} wanted it more than {a['name']} did",
                        f"It was worth exactly {tag} to both of them",
                        "The tag had nothing to do with who bought"],
            "explanation": ("Each customer has their own most-they-would-pay. A tag sells to "
                            "everyone whose number is at or above it and loses everyone below "
                            "it. That line of customers, sorted by their number, is your "
                            "demand curve."),
            "why_wrong": ["",
                          "Wanting it more shows up as being willing to pay more, and the one "
                          "who paid is the one who was.",
                          "If it were worth exactly the tag to both, both would have done the "
                          "same thing. One paid and one did not.",
                          "The tag is exactly what sorted them: one was at or above it, the "
                          "other below."],
            "context": {"good_id": good, "tag": tag, "paid": a["name"], "balked": b["name"]},
        }
    n = sum(1 for c in paid_tag if c["good_id"] == good and c["tag"] == tag)
    return {
        "prompt": (f"{a['name']} {paid_words.rstrip(',')} without a murmur"
                   + (f", and so did {n - 1} more" if n > 1 else "")
                   + ". What does that tell you about the tag?"),
        "choices": [f"It was at or below what each of them would pay, so a slightly higher tag might still have sold",
                    "It was above what they wanted to pay",
                    "It was exactly the most anyone in town would pay",
                    "Nothing: a tag and what people will pay are unrelated"],
        "explanation": ("Someone who pays without a murmur was willing to pay at least the tag, "
                        "and maybe more. The only way to find where their limit is: ask a "
                        "little more and watch who stays."),
        "why_wrong": ["",
                      "People do not pay a tag that is above what the thing is worth to them. "
                      "They paid.",
                      "A sale tells you the tag was not too high. It cannot tell you it was the "
                      "highest that would have worked.",
                      "A tag decides who buys: everyone whose own limit is at or above it."],
        "context": {"good_id": good, "tag": tag, "paid": a["name"], "balked": None},
    }


def willingness_to_pay(facts: dict, rng: random.Random) -> dict | None:
    """A push that landed, set against someone who would not pay even the tag."""
    best = None
    for c in facts["customers"]:
        if c["outcome"] == "bought" and c.get("push") == "landed" and c.get("ask"):
            over = int(c["ask"]) - int(c["tag"])
            if over > 0 and int(c["budget"]) >= int(c["ask"]) and (best is None or over > best[0]):
                best = (over, c)
    if not best:
        return None
    _over, c = best
    other = next((o for o in facts["customers"]
                  if o["good_id"] == c["good_id"] and o["i"] != c["i"]
                  and o.get("outcome") != "bare" and int(o["budget"]) < int(c["tag"])), None)
    name = _name(facts, c["good_id"])
    if other:
        lead = (f"Your tag on the {name} said {c['tag']}. You asked {c['name']} for {c['ask']} "
                f"and they paid; {other['name']} would not go past {other['budget']}.")
    else:
        lead = (f"Your tag on the {name} said {c['tag']}. You asked {c['name']} for {c['ask']} "
                f"and they paid; the card shows they would have gone to {c['budget']}.")
    return {
        "prompt": (lead + " Each customer has a highest price of their own. Lined up from "
                   "highest to lowest, those prices are:"),
        "choices": ["Your demand curve: at any tag, the quantity demanded is how many of those prices reach it",
                    "Your supply curve: at any tag, how many units you are willing to sell",
                    "A shift in demand: the customers changed their minds during the rush",
                    "The equilibrium price: the one tag where everyone is content"],
        "explanation": ("Every dot on the card is one customer's highest price. Together they are "
                        "the demand curve, and a push that lands is you charging one customer "
                        "nearer to their own dot."),
        "why_wrong": ["",
                      "Supply is about you, the seller, and what you will part with at each price. "
                      "These highest prices belong to the buyers.",
                      "Nobody changed their mind: each customer walked in with a highest price and "
                      "kept it. A shift would move those prices; you only found out where they were.",
                      "An equilibrium is one price. This is a whole row of different prices, one "
                      "for each customer, and that spread is the point."],
        "context": {"customer": c["name"], "good_id": c["good_id"], "tag": c["tag"],
                    "asked": c["ask"], "budget": c["budget"],
                    "other": other["name"] if other else None,
                    "other_budget": other["budget"] if other else None},
    }


def second_unit(facts: dict, rng: random.Random) -> dict | None:
    """Two for a little less: the second unit is bought only if it is worth
    its extra cost."""
    took = next((c for c in facts["customers"]
                 if c["outcome"] == "bought" and c.get("upsell") == "took"
                 and int(c.get("sold_qty") or 0) == 2), None)
    said_no = next((c for c in facts["customers"]
                    if c["outcome"] == "bought" and c.get("upsell") == "declined"
                    and int(c.get("sold_qty") or 0) == 1), None)
    c = took or said_no
    if not c:
        return None
    tag = int(c["tag"])
    name = _name(facts, c["good_id"])
    if took:
        each = c["paid"] // 2
        extra = 2 * each - tag
        if extra <= 0 or each >= tag:
            return None
        return {
            "prompt": (f"{c['name']} could have had one {name} for {tag}. You offered two at "
                       f"{each} each, {2 * each} in all, and they took both. So the second one "
                       f"cost them {extra} more. What does taking it tell you?"),
            "choices": [f"The second one was worth at least {extra} to them: they weighed the extra benefit against the extra cost",
                        f"The second one was worth exactly {each} to them, the price of each",
                        "The second one was worth more to them than the first",
                        "Nothing: people take whatever is offered"],
            "explanation": (f"Thinking at the margin: one more {name} cost {extra} more, and they "
                            f"took it, so it was worth at least {extra} to them. You gave up "
                            f"{tag - each} on the first to sell the second."),
            "why_wrong": ["",
                          "The price of each is an average over the pair. They could have had one "
                          "at the tag, so what the second had to be worth is only what it added "
                          "to the bill.",
                          "Usually the first one is worth the most and each further one a little "
                          "less. Taking a second shows only that it was worth what it added to "
                          "the bill, which was less than the first one cost.",
                          "People turn offers down all the time, and some of your customers did. "
                          "Choosing to pay more for more says something about what the extra one "
                          "was worth."],
            "context": {"customer": c["name"], "good_id": c["good_id"], "tag": tag, "each": each,
                        "extra": extra, "took": True},
        }
    each = int(round(tag * 0.9))                 # the offer they turned down (rushfolk.UPSELL_CUT)
    each = min(each, tag - 1) if tag > 1 else 0
    extra = 2 * each - tag
    if each <= 0 or extra <= 0:
        return None
    return {
        "prompt": (f"{c['name']} bought one {name} at {tag}. You offered a second for "
                   f"{extra} more and they said no. What does that tell you?"),
        "choices": [f"A second one was worth less than {extra} to them: the extra benefit did not cover the extra cost",
                    f"They could not afford {tag}",
                    "Their demand is perfectly inelastic",
                    "They did not want any at all"],
        "explanation": (f"Thinking at the margin: they paid {tag} for the first, so they could "
                        f"afford it. A second was simply worth less than the {extra} more it cost."),
        "why_wrong": ["",
                      "They paid the tag for the first one, so they could afford it. The offer "
                      "they refused was about one more, at an extra cost.",
                      "Elasticity describes how a whole crowd's buying answers a change in price. "
                      "This is one person deciding whether one more is worth what it adds to the bill.",
                      "They bought one, so they wanted it. Think about what a second was worth to "
                      "them next to what it would have added to the bill."],
        "context": {"customer": c["name"], "good_id": c["good_id"], "tag": tag,
                    "extra": extra, "took": False},
    }


def demand_dots(facts: dict, rng: random.Random) -> dict | None:
    """A sound question about the reveal card itself: two tags, two quantities,
    one set of customers."""
    good = _focus_good(facts, MIN_MET)
    tag = _final_tag(facts, good) if good else None
    if not tag:
        return None
    met = _met(facts, good)
    n = len(met)
    at_tag = sum(1 for c in met if c["budget"] >= tag)
    other = None
    for p in sorted({c["budget"] for c in met}, reverse=True):
        if _far_enough(p, tag) and sum(1 for c in met if c["budget"] >= p) != at_tag:
            other = p
            break
    if other is None:
        return None
    at_other = sum(1 for c in met if c["budget"] >= other)
    name = _name(facts, good)
    return {
        "prompt": (f"The card plots the {n} {name} customers you met. At {tag} coppers, {at_tag} "
                   f"of them could pay. At {other}, {at_other} could. Moving the tag from "
                   f"{tag} to {other} is:"),
        "choices": ["A movement along your demand curve: the same customers, a different quantity demanded",
                    "A shift of your demand curve: the customers themselves change",
                    "A change in supply: you have more or less to sell",
                    "No change at all: what people buy does not depend on the tag"],
        "explanation": ("The customers and their highest prices stay put, so demand has not "
                        "shifted. A different tag just picks a different point on the same "
                        "curve: the quantity demanded changes."),
        "why_wrong": ["",
                      "A shift means the customers themselves change: more of them, richer, keener. "
                      "The same people with the same highest prices stood at your counter; only "
                      "the tag moved.",
                      "Supply is what you bring to sell. The counts in the question are of customers "
                      "who could pay, and changing the tag does not change your stock.",
                      "The two counts in the question differ, so the tag clearly matters. Ask what "
                      "it is that changes when the same customers face a different tag."],
        "context": {"good_id": good, "tag": tag, "can_pay": at_tag, "other": other,
                    "can_pay_other": at_other, "customers": n},
    }


def dressing_differentiation(facts: dict, rng: random.Random) -> dict | None:
    pulls = [e for e in facts.get("equipped", [])
             if e[1] in ("walk_ins", "flush", "regulars", "caravan", "charm", "tip_pct")]
    if not pulls:
        return None
    piece = pulls[0][0]
    return {
        "prompt": (f"Your {piece} pulls people in even when your tags match your neighbours'. "
                   "A shop that looks different from its rivals and wins a little loyalty is an "
                   "example of:"),
        "choices": ["Differentiation: a little pricing power even with many rivals nearby",
                    "Perfect competition: every seller offers exactly the same thing",
                    "A price ceiling: the Crown caps what you may charge",
                    "Deadweight loss: trades that never happen"],
        "explanation": ("Differentiation means buyers see your shop as not quite the same as the "
                        "next, so you can charge a touch more or sell a touch more at the same tag."),
        "why_wrong": ["",
                      "Under perfect competition every shop is interchangeable, so none could pull "
                      "customers at the same tag. Yours pulls them because it is not interchangeable.",
                      "A price ceiling is a legal cap on the price. Nothing here limits your tag; "
                      "the question is why shoppers pick your shop at the same one.",
                      "Deadweight loss is the value of trades that never happen. This is about "
                      "trades that do happen, at your shop instead of next door."],
        "context": {"piece": piece},
    }


_BUILDERS = {
    "revenue_test": revenue_test,
    "elasticity_two_tags": elasticity_two_tags,
    "lowball_surplus": lowball_surplus,
    "walkout_substitutes": walkout_substitutes,
    "sold_out_cheap": sold_out_cheap,
    "left_on_shelf": left_on_shelf,
    "few_buyers": few_buyers,
    "willingness_to_pay": willingness_to_pay,
    "second_unit": second_unit,
    "demand_dots": demand_dots,
    "dressing_differentiation": dressing_differentiation,
}


def ready_shapes(facts: dict, seed: str = "") -> list[tuple[str, dict]]:
    """Every shape this rush can honestly illustrate, in builder order."""
    if len(_served(facts)) < MIN_MET:
        return []
    rng = random.Random(f"q:{seed}")
    ready: list[tuple[str, dict]] = []
    for shape, fn in _BUILDERS.items():
        item = fn(facts, rng)
        if item:
            ready.append((shape, item))
    return ready


# Shapes that use a term of art are not asked before the week that teaches it
# (a day-0 shop was asked to classify demand as "unit elastic").
TAUGHT_FROM_WEEK = {"elasticity_two_tags": 3}


def build_question(facts: dict, seed: str, session_key: str,
                   avoid: str | None = None, grand: bool = False,
                   week: int | None = None) -> dict | None:
    """The one question for this rush, with the answer key, or None if the rush
    was too thin to ask anything honest (fewer than three customers at the
    counter, or no shape whose inputs hold up). `grand` is a merchant's first,
    tutored rush: its question is a plain recall of what happened at the
    counter (`counter_recall`), never a chart or a sum."""
    rng = random.Random(f"q:{seed}")
    recall = (counter_recall(facts, rng)
              if grand and len(_served(facts)) >= MIN_MET else None)
    ready = ready_shapes(facts, seed)
    if week is not None:
        ready = [r for r in ready if TAUGHT_FROM_WEEK.get(r[0], 0) <= int(week)]
    if recall is None and not ready:
        return None
    rng = random.Random(f"q:{seed}")
    if recall is not None:
        shape, item = "counter_recall", recall
    else:
        main = [r for r in ready if r[0] not in FALLBACK_SHAPES]
        spare = [r for r in ready if r[0] in FALLBACK_SHAPES]
        # A shape built from this rush's own decisions first, then a sound
        # question about the card, and never the same shape twice in a row
        # while there is another to ask.
        pool = ([r for r in main if r[0] != avoid] or [r for r in spare if r[0] != avoid]
                or main or spare)
        shape, item = pool[rng.randrange(len(pool))]
    correct_text = item["choices"][0]
    order = list(range(len(item["choices"])))
    rng.shuffle(order)
    choices = [item["choices"][i] for i in order]
    notes = item.get("why_wrong") or []
    # One note per wrong option, keyed by the option as authored so the shuffle
    # never changes which note a pick gets; "" for the right one. Server-side
    # only (rush.public_question does not send it).
    why_wrong = [(notes[i] if i < len(notes) else "") for i in order]
    return {
        "id": f"rq:{shape}:{session_key}",
        "shape": shape,
        "lo_id": SHAPES[shape],
        "prompt": item["prompt"],
        "choices": choices,
        "context": item["context"],
        "answer": choices.index(correct_text),
        "explanation": item["explanation"],
        "why_wrong": why_wrong,
    }
