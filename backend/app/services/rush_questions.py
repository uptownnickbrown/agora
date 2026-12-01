"""The post-rush question: Pip asks ONE thing, built from the rush's own numbers.

Pure module. `build_question(facts, seed)` picks a shape the rush actually
supports (a tag change to compare, a shopper who walked to a rival, a shelf
that sold out...), fills it with the real figures, shuffles the choices with
the seed, and returns the whole item including the answer key. The caller
shows everything but `answer` and `explanation` until the student answers.

`facts` (all built by services/rush.py from the finished session):
    customers: [{i, name, type, good_id, qty, budget, outcome, paid, action,
                 kind, tag, rival: {name, price} | None}]   customers MET
    stock_start / stock_end: {good: qty}
    tags: {good: [tag, ...]}  the tags in force during the rush
    going: {good: coppers}
    names: {good: display name}
    perks: the dressing perks; equipped: [(piece_name, perk_kind, value)]

Each shape maps to one learning objective in pedagogy/bank.py.
"""
from __future__ import annotations

import random

# Shapes and the learning objective each one is evidence for.
SHAPES = {
    "revenue_test": "ch5-total-revenue",
    "elasticity_two_tags": "ch5-elasticity-def",
    "lowball_surplus": "ch2-opportunity-cost",
    "walkout_substitutes": "ch5-determinants",
    "sold_out_cheap": "ch3-shortage-surplus",
    "left_on_shelf": "ch3-shortage-surplus",
    "dressing_differentiation": "ch10-differentiation",
}


# -- small helpers ---------------------------------------------------------------------

def _met(facts: dict, good: str) -> list[dict]:
    return [c for c in facts["customers"] if c["good_id"] == good]


def wanted(met: list[dict], price: int) -> int:
    """Units wanted at a posted `price`: every customer whose budget reaches it."""
    return sum(c["qty"] for c in met if c["budget"] >= price)


def sweet_spot(met: list[dict], stock: int) -> tuple[int, int]:
    """(price, revenue) of the single tag that would have earned most from these
    customers, selling at most `stock` units to the highest budgets first."""
    best = (0, 0)
    for p in sorted({c["budget"] for c in met}):
        units = min(stock, wanted(met, p))
        rev = p * units
        if rev > best[1] or (rev == best[1] and p > best[0]):
            best = (p, rev)
    return best


def _focus_good(facts: dict) -> str | None:
    """The good with the most customers met (at least four to say anything)."""
    counts: dict[str, int] = {}
    for c in facts["customers"]:
        counts[c["good_id"]] = counts.get(c["good_id"], 0) + 1
    if not counts:
        return None
    good = max(sorted(counts), key=lambda g: counts[g])
    return good if counts[good] >= 4 else None


def _final_tag(facts: dict, good: str) -> int | None:
    tags = facts["tags"].get(good) or []
    return tags[-1] if tags else None


def _name(facts: dict, good: str) -> str:
    return str(facts["names"].get(good, good)).lower()


def _pct(x: float) -> int:
    return int(round(abs(x) * 100))


# -- shape builders (each returns a dict or None) ----------------------------------------

def _two_prices(facts: dict, good: str) -> tuple[int, int] | None:
    """Your tag and the tag that would have earned most (or, failing that, 25%
    above yours), so the pair always says something."""
    met = _met(facts, good)
    tag = _final_tag(facts, good)
    if not met or not tag:
        return None
    stock = facts["stock_start"].get(good, 0)
    sweet, _ = sweet_spot(met, stock)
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
    if ra == rb:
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
        "prompt": (f"Look at your {name} again. At {a} coppers, {qa} would have been bought, "
                   f"for {ra} in all. At {b} coppers, {qb} would have been bought, for {rb}. "
                   "Which tag earns more, and why?"),
        "choices": [f"The {win[0]} tag: {why}",
                    f"The {lose[0]} tag: {wrong_why}",
                    "They earn the same, because revenue is always price times quantity",
                    "You cannot tell without knowing what the goods cost to make"],
        "explanation": (f"Revenue is price times quantity: {win[0]} x {win[1]} = {win[2]} beats "
                        f"{lose[0]} x {lose[1]} = {lose[2]}."),
        "context": {"good_id": good, "tag_a": a, "units_a": qa, "revenue_a": ra,
                    "tag_b": b, "units_b": qb, "revenue_b": rb},
    }


def elasticity_two_tags(facts: dict, rng: random.Random) -> dict | None:
    good = _focus_good(facts)
    tag = _final_tag(facts, good) if good else None
    if not tag:
        return None
    met = _met(facts, good)
    p1, p2 = tag, int(round(tag * 1.25))
    if p2 == p1:
        p2 = p1 + 1
    q1, q2 = wanted(met, p1), wanted(met, p2)
    if q1 <= 0:
        return None
    dq = (q2 - q1) / ((q1 + q2) / 2) if (q1 + q2) else 0.0
    dp = (p2 - p1) / ((p1 + p2) / 2)
    e = abs(dq / dp) if dp else 0.0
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
    return {
        "prompt": (f"Your {name} customers wanted {q1} units at {p1} coppers and {q2} at {p2}. "
                   f"The price rose about {_pct(dp)}% and the quantity moved about {_pct(dq)}%. "
                   "Between those two tags, demand was:"),
        "choices": [labels[kind]] + [labels[k] for k in labels if k != kind],
        "explanation": (f"Elasticity is the percentage change in quantity over the percentage change "
                        f"in price: about {_pct(dq)}% over {_pct(dp)}%, so demand was {kind}."),
        "context": {"good_id": good, "price_a": p1, "units_a": q1, "price_b": p2, "units_b": q2,
                    "price_pct": _pct(dp), "qty_pct": _pct(dq)},
    }


def lowball_surplus(facts: dict, rng: random.Random) -> dict | None:
    best = None
    for c in facts["customers"]:
        if c["outcome"] == "bought" and c.get("action") in ("take", "halfway"):
            unit = c["paid"] // max(1, c["qty"])
            gap = c["budget"] - unit
            if gap > 0 and (best is None or gap > best[0]):
                best = (gap, c, unit)
    if not best:
        return None
    gap, c, unit = best
    name = _name(facts, c["good_id"])
    return {
        "prompt": (f"{c['name']} paid you {unit} for the {name}. Their purse could have stretched "
                   f"to {c['budget']}. The {gap} coppers in between is best described as:"),
        "choices": [f"Surplus the buyer kept: what they would have paid minus what they paid",
                    "Your profit on the sale",
                    "A cost the buyer carries for you",
                    "Nothing, because money you never asked for was never yours"],
        "explanation": (f"The gap between what a buyer would pay and what they do pay is theirs. "
                        f"Settling early left {gap} coppers a unit on the table, but holding firm "
                        "might have lost the sale, so the next-best choice has a price too."),
        "context": {"customer": c["name"], "good_id": c["good_id"], "paid": unit,
                    "budget": c["budget"], "gap": gap},
    }


def walkout_substitutes(facts: dict, rng: random.Random) -> dict | None:
    pick = next((c for c in facts["customers"]
                 if c["outcome"] == "walked" and c.get("rival")), None)
    if not pick:
        return None
    r = pick["rival"]
    name = _name(facts, pick["good_id"])
    return {
        "prompt": (f"{pick['name']} asked {pick['tag']} for {name} and walked off to {r['name']}, "
                   f"who had it for {r['price']}. What does that say about demand for your {name}?"),
        "choices": ["It is more elastic: with a close substitute down the street, shoppers switch over a small gap",
                    "It is inelastic: shoppers are loyal and will pay whatever you ask",
                    "Demand shifted right: more people want it than before",
                    "It is a shortage: there is not enough to go around"],
        "explanation": ("The more close substitutes a good has, the more elastic its demand: "
                        "a small price gap sends shoppers to the rival."),
        "context": {"customer": pick["name"], "good_id": pick["good_id"], "tag": pick["tag"],
                    "rival": r["name"], "rival_price": r["price"]},
    }


def _shelf_numbers(facts: dict) -> tuple[str, int, int, int, int] | None:
    good = _focus_good(facts)
    tag = _final_tag(facts, good) if good else None
    if not tag:
        return None
    met = _met(facts, good)
    qd = wanted(met, tag)
    qs = facts["stock_start"].get(good, 0)
    left = facts["stock_end"].get(good, 0)
    return good, tag, qd, qs, left


def sold_out_cheap(facts: dict, rng: random.Random) -> dict | None:
    n = _shelf_numbers(facts)
    if not n:
        return None
    good, tag, qd, qs, left = n
    if left > 0 or qd <= qs:
        return None
    name = _name(facts, good)
    return {
        "prompt": (f"You brought {qs} {name} and sold out at {tag} coppers, with customers still "
                   f"asking. At that tag buyers wanted {qd} units. What does that mean?"),
        "choices": ["A shortage at your price: they wanted more than you supplied, so a higher tag could still sell out",
                    "A surplus at your price: you supplied more than they wanted",
                    "Equilibrium: supply and demand matched exactly",
                    "Perfectly elastic demand"],
        "explanation": (f"Quantity demanded ({qd}) was above quantity supplied ({qs}) at {tag}: "
                        "a shortage, which is the market telling you the tag was too low."),
        "context": {"good_id": good, "tag": tag, "demanded": qd, "supplied": qs},
    }


def left_on_shelf(facts: dict, rng: random.Random) -> dict | None:
    n = _shelf_numbers(facts)
    if not n:
        return None
    good, tag, qd, qs, left = n
    if left <= 0 or qd >= qs:
        return None
    name = _name(facts, good)
    return {
        "prompt": (f"You brought {qs} {name} and ended with {left} still on the shelf. At your "
                   f"{tag} tag, buyers wanted only {qd} units. What does that mean?"),
        "choices": ["A surplus at your price: you supplied more than they wanted, and a lower tag would clear it",
                    "A shortage at your price: they wanted more than you supplied",
                    "Equilibrium: nothing needs to change",
                    "Perfectly inelastic demand"],
        "explanation": (f"Quantity supplied ({qs}) was above quantity demanded ({qd}) at {tag}: "
                        "a surplus, which pushes a seller to cut the tag."),
        "context": {"good_id": good, "tag": tag, "demanded": qd, "supplied": qs, "left": left},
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
        "context": {"piece": piece},
    }


_BUILDERS = {
    "revenue_test": revenue_test,
    "elasticity_two_tags": elasticity_two_tags,
    "lowball_surplus": lowball_surplus,
    "walkout_substitutes": walkout_substitutes,
    "sold_out_cheap": sold_out_cheap,
    "left_on_shelf": left_on_shelf,
    "dressing_differentiation": dressing_differentiation,
}


def build_question(facts: dict, seed: str, session_key: str,
                   avoid: str | None = None) -> dict | None:
    """The one question for this rush, with the answer key, or None if the rush
    was too thin to ask anything honest (fewer than four customers met)."""
    rng = random.Random(f"q:{seed}")
    ready: list[tuple[str, dict]] = []
    for shape, fn in _BUILDERS.items():
        item = fn(facts, rng)
        if item:
            ready.append((shape, item))
    if not ready:
        return None
    # The hard-working shapes first, but never the same shape twice in a row.
    pool = [r for r in ready if r[0] != avoid] or ready
    shape, item = pool[rng.randrange(len(pool))]
    correct_text = item["choices"][0]
    order = list(range(len(item["choices"])))
    rng.shuffle(order)
    choices = [item["choices"][i] for i in order]
    return {
        "id": f"rq:{shape}:{session_key}",
        "shape": shape,
        "lo_id": SHAPES[shape],
        "prompt": item["prompt"],
        "choices": choices,
        "context": item["context"],
        "answer": choices.index(correct_text),
        "explanation": item["explanation"],
    }
