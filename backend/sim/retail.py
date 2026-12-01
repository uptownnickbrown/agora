"""Retail: today's rule vs a finite pool of shoppers who compare shops.

TODAY (services/shops.run_retail_demand): each listing, alone, sells
    4 * min(4, (ref/price)^2)   units at the nightly close,
whatever any other shop charges, and however many shops there are.

PROPOSED ("the High Street"): a finite pool of townsfolk shoppers per good per
day. Each has a willingness to pay (lognormal around the going price), looks at
K shops (drawn in proportion to shop appeal), feels a small private liking for
each, and buys one unit from the shop that leaves them the most surplus -- or
walks if none is worth it. Shops with empty shelves lose the sale to a rival.
"""
from __future__ import annotations

import math
import random
import statistics
from dataclasses import dataclass

ANCHOR = 150          # bread
COST = 100            # a baker's all-in unit cost


# ---- today's rule -------------------------------------------------------------

def current_expected(price: float, ref: float = ANCHOR) -> float:
    return 4.0 * min(4.0, (ref / price) ** 2)


# ---- proposed --------------------------------------------------------------------

@dataclass
class Shop:
    price: float
    stock: int = 10**6
    appeal: float = 0.0     # 0..1 from decor, a dressed clerk, tapestries, regulars
    sold: int = 0
    visits: int = 0
    walked: int = 0         # shoppers who looked and left without buying anywhere


def high_street(shops: list[Shop], shoppers: int, rng: random.Random, k: int = 3,
                wtp_median: float = ANCHOR * 1.1, wtp_sigma: float = 0.35,
                taste: float = 0.10, appeal_pull: float = 1.0, appeal_value: float = 0.15) -> None:
    """One day's shoppers for one good. `taste` is the s.d. of a shopper's private
    liking for a shop, as a share of the anchor (0 = pure Bertrand); appeal both
    draws more eyes (`appeal_pull`) and is worth a little to each shopper."""
    weights = [1.0 + appeal_pull * s.appeal for s in shops]
    for _ in range(shoppers):
        wtp = wtp_median * math.exp(rng.gauss(0, wtp_sigma))
        seen = set()
        pool = list(range(len(shops)))
        w = list(weights)
        for _ in range(min(k, len(shops))):
            j = rng.choices(pool, weights=w)[0]
            i = pool.index(j)
            pool.pop(i)
            w.pop(i)
            seen.add(j)
        best, best_u = None, 0.0
        for j in seen:
            s = shops[j]
            s.visits += 1
            if s.stock <= 0:
                continue
            u = wtp + ANCHOR * (rng.gauss(0, taste) + appeal_value * s.appeal) - s.price
            if u >= best_u:
                best, best_u = j, u
        if best is None:
            for j in seen:
                shops[j].walked += 1
        else:
            shops[best].sold += 1
            shops[best].stock -= 1


def avg_sales(prices: list[float], shoppers: int, reps: int = 300, seed: int = 1, **kw) -> list[float]:
    rng = random.Random(seed)
    tot = [0.0] * len(prices)
    appeals = kw.pop("appeals", [0.0] * len(prices))
    for _ in range(reps):
        shops = [Shop(price=p, appeal=a) for p, a in zip(prices, appeals)]
        high_street(shops, shoppers, rng, **kw)
        for i, s in enumerate(shops):
            tot[i] += s.sold
    return [t / reps for t in tot]


def equilibrium(n_shops: int, shoppers: int, taste: float, k: int, cost: float = COST) -> float:
    """Symmetric best-response price on a 2% grid (rivals fixed, one shop deviates)."""
    grid = [cost * (1 + 0.02 * i) for i in range(0, 61)]
    p = ANCHOR
    for _ in range(12):
        best_p, best_profit = p, -1.0
        for q in grid:
            sold = avg_sales([q] + [p] * (n_shops - 1), shoppers, reps=120, seed=3,
                             taste=taste, k=k)[0]
            profit = (q - cost) * sold
            if profit > best_profit:
                best_p, best_profit = q, profit
        if abs(best_p - p) < 1e-9:
            break
        p = 0.5 * p + 0.5 * best_p      # damped
    return p


if __name__ == "__main__":
    print("TODAY'S RULE -- one listing, any number of rivals at any price:")
    print("  price/ref   units/day   revenue/day   profit/day (cost 100)")
    for m in (0.5, 0.67, 0.8, 1.0, 1.2, 1.5, 2.0):
        p = ANCHOR * m
        q = current_expected(p)
        print(f"  {m:>8.2f}   {q:>9.1f}   {p*q:>11.0f}   {(p-COST)*q:>10.0f}")
    print("  -> rivals do not appear in the formula; 10 bakers each listing at the going price sell "
          f"{10*current_expected(ANCHOR):.0f} loaves and mint {10*current_expected(ANCHOR)*ANCHOR:.0f} coppers a day, "
          f"30 bakers {30*current_expected(ANCHOR):.0f} loaves and {30*current_expected(ANCHOR)*ANCHOR:.0f}. Demand scales with listings, not with the town.")

    N, SHOPPERS = 6, 45     # six bakeries, 1.5 shoppers per student in a class of 30
    print(f"\nPROPOSED -- {N} bakeries, {SHOPPERS} shoppers a day, each compares 3 shops (taste 0.10):")
    print("  my price/anchor (rivals at 1.00)   my units   rival avg units   my revenue   my profit   town total sold")
    for m in (0.8, 0.9, 1.0, 1.1, 1.2, 1.4, 1.7):
        sales = avg_sales([ANCHOR * m] + [ANCHOR] * (N - 1), SHOPPERS)
        mine, rivals = sales[0], statistics.mean(sales[1:])
        print(f"  {m:>10.2f} {'':<22} {mine:>8.1f}   {rivals:>15.1f}   {mine*ANCHOR*m:>10.0f}   "
              f"{mine*(ANCHOR*m-COST):>9.0f}   {sum(sales):>15.1f}")
    print("  rivals move too -- everyone else drops to 0.90 while I stay at 1.00:")
    sales = avg_sales([ANCHOR] + [ANCHOR * 0.9] * (N - 1), SHOPPERS)
    print(f"     my units {sales[0]:.1f} (was {avg_sales([ANCHOR]*N, SHOPPERS)[0]:.1f} when we all charged 1.00)")

    print("\n  shoppers who looked at an overpriced stall (1.40x) and where they went:")
    rng = random.Random(5)
    tot = Shop(price=0)
    for _ in range(300):
        shops = [Shop(price=ANCHOR * 1.4)] + [Shop(price=ANCHOR) for _ in range(N - 1)]
        high_street(shops, SHOPPERS, rng)
        tot.visits += shops[0].visits
        tot.sold += shops[0].sold
        tot.walked += shops[0].walked
    print(f"     per day: {tot.visits/300:.1f} looked, {tot.sold/300:.1f} bought, "
          f"{(tot.visits-tot.sold-tot.walked)/300:.1f} bought from a rival instead, {tot.walked/300:.1f} went home empty-handed")

    print("\n  equilibrium price (cost 100) by how different shops feel and how many compete:")
    print("  taste   shops  compare-k   equilibrium price   markup over cost")
    for taste, n, k in ((0.0, 6, 3), (0.05, 6, 3), (0.10, 6, 3), (0.20, 6, 3),
                        (0.10, 2, 2), (0.10, 3, 3), (0.10, 12, 3), (0.10, 6, 6), (0.10, 1, 1)):
        p = equilibrium(n, SHOPPERS, taste, k)
        print(f"  {taste:>5.2f}   {n:>5}  {k:>9}   {p:>17.0f}   {p/COST-1:>15.0%}")

    print("\n  appeal (decor, dressed clerk): same price 1.00, my appeal vs rivals at 0:")
    for a in (0.0, 0.25, 0.5, 1.0):
        sales = avg_sales([ANCHOR] * N, SHOPPERS, appeals=[a] + [0.0] * (N - 1))
        print(f"     appeal {a:.2f}: {sales[0]:.1f} units/day (rivals {statistics.mean(sales[1:]):.1f})")

    print("\n  THE RUSH -- footfall arithmetic (class of 30, 60% run a shop, 5 retail goods at 1.5 shoppers/student/day):")
    shops_open = 18
    visits = 5 * 1.5 * 30 * 3 / shops_open
    print(f"     {visits:.0f} shop-visits per stall per day; a rush that carries half of them is "
          f"{visits/2:.0f} visitors in 75 seconds = one every {75/(visits/2):.1f}s")
