# ECONOMY V2

The contract for the market the new UI is built on: how the town trades, what the numbers are, and the
exact JSON of every endpoint this slice added or changed. All JSON below was captured from a live server
running the working tree.

Code map: `backend/app/engine/flow.py` (pure planner, shared with the sim) · `services/townsfolk.py`
(persistence, tick, pulse, shifts) · `services/market.py` (matching, fills, board, lane) ·
`services/faces.py` (who is behind an order) · `services/production.py` (meals, gather rolls, works) ·
`api/market.py`, `api/catalog.py` · `template.py` (every number) · `sim/classroom.py` (evidence) ·
`tests/test_economy_v2.py`, `tests/test_scenarios.py`, `tests/test_semester.py`.

---------------------------------------------------------------------------------------------------

## 1. The mechanism

**Two agents, two curves per good.** The Townsfolk only buy; the Caravans only sell. Each good has a
constant-elasticity demand curve and a supply curve expressed as a FLOW (units per world day), scaled by
`expected_students` (minimum 8):

    townsfolk  Qd(p) = demand_q * n * (p / anchor) ** -elasticity          (+ the pedlar at the scrap price)
    caravans   Qs(p) = supply_q * n * (p / (anchor * supply_ref)) ** +supply_elasticity,  p >= anchor * supply_floor

**A long-tailed ladder.** Each curve is cut into rungs 6% apart, from 0.15x to 2.5x the anchor for buyers
and up to 3x for sellers. A rung is a bucket: it holds at most one day of its own flow, is drained by
fills and refills as time passes. Demand grows without bound as the price falls, so the low rungs are
deep: a glut slides down the curve instead of stalling, and the last rung is Old Fennick the pedlar, who
buys anything at scrap (0.15x anchor).

**Shading at the touch (the going price is real).** Nobody rests a bid far above the going price just
because they would have paid more. Every buyer at or above the side's touch joins one eager crowd bidding
the touch itself; sellers mirror it. The crowd holds at most half a day of its flow. The touch moves only
for that side's own reasons:

- it walks toward the other side while its crowd stands unserved (20% a day, compounding);
- it drops to the deepest rung reached when a seller sells through the whole crowd (and the mirror for
  buyers lifting the caravans).

It never chases somebody else's trade, so buying up the stalls cannot drag the buyers' price up after it,
and two students trading with each other cannot move the town at all.

**No crossed book, no free money.** Because the two ladders belong to different players they clear
against each other through the ordinary matching engine; the townsfolk and caravans trade with each other
at the curves' intersection even when no student is online, and `best_buy < best_sell` always. v1 used
one NPC for both sides, which skipped its own orders and left bids resting above asks.

**Idempotent ticks.** `townsfolk.tick(db, world, dt)` is a function of elapsed time. It reads what the
town has resting, works out what was taken since last time, refills each rung by `flow * dt` up to its
cap, and posts or cancels only the difference, through the same `Book.submit` path students use. Two
ticks with no time between them change nothing. (v1's fast tick re-posted the whole day on every call.)
RNG (which side speaks first on a tick) is seeded from `world.config["rng_seed"]`.

**Who ticks.**

| caller | when | flow credited |
|---|---|---|
| worker `fast_tick` | every 5 minutes | real time since the last tick |
| `POST /market/pulse` | any open market screen, at most once per 60 s per world | real time since the last tick |
| daily close (`npc.refresh_npc_orders` -> `townsfolk.open_day`) | start of each world day | tops the day up to 1.0, at most the 0.30 night (ticks tally what they credit in `market_tick.d`; a world ticked all day gets about 0, the harness's 0.70 gets 0.30, a close with no ticks gets 0.30) |
| world creation, `advance_week` | new goods open with full ladders | none |
| seeders / bots (`tests/bots.class_day`) | between sittings | explicit `dt` (0.175 day x 4) |

One tick never credits more than 0.25 day, so a world nobody visited for a week does not wake up to a
week of stock. `services.npc.market_tick(db, world, dt=None)` is the stable name for other modules.

**What a tick writes.** Deals between the town's two agents write NO trade row and NO event (trade rows
stay "a student was involved", which is what the analytics assume); they live in the ladder state and
show up in the lane's `recent` tape, `today` numbers and the official close. A tick that fills a student's
resting order writes a normal trade row plus an `order_filled` event for that student.

### Shocks and decrees

| beat / intervention | what it does to the curves |
|---|---|
| `demand_shock` (festival, quiet spell) | townsfolk curve: `price_mult`, `qty_mult` for N days; the bid walks up or thins out, it does not jump |
| `supply_shock` (drought) | caravan curve dearer and thinner; `downstream` goods get half the price shift; the class's own gathering and fields yield `gather_mult` (0.45) while it lasts |
| `price_ceiling` / `price_floor` | binds the whole book at once: student stalls above a ceiling are packed up (goods returned, `ask_suppressed` event with `swept: true`), student bids above it are re-chalked at the legal price and refunded the difference; caravans who will not meet the price leave; the townsfolk queue at the ceiling. `anchor: "pre_shock"` pins it at the last close before the drought |
| `tax` / `subsidy` | caravans pass it on coin for coin (their whole ladder and touch move by it); student sellers receive `price - tax` on every fill. A subsidy is paid ONCE, to whoever MAKES a unit (`gather`, `craft`, a facility's daily run: `production.pay_production_subsidy`, recorded as `subsidy` in the `gathered` / `crafted` / `production` event), never on a sale, so wash trades and town round trips earn nothing. `per_unit` is 0..anchor (0 repeals). The lane shows it as `subsidy_per_made`; `rules.subsidy` is always 0 |
| pause (`townsfolk.set_paused`) | that curve leaves the square at the next tick |

`unfilled_demand` in the daily snapshot now means a shortage in the textbook sense: townsfolk who stood
at a binding ceiling and went home empty-handed (plus students' own serious unfilled bids). With a free
price an unserved crowd is a rising price, not a shortage, and is not counted.

---------------------------------------------------------------------------------------------------

## 2. Parameters (`template.py`)

Anchors (the price a good typically clears at with a class playing):

| raw | | processed | | finished | |
|---|---|---|---|---|---|
| grain 8 | wood 7 | flour 70 | lumber 60 | bread 150 | garments 160 |
| wool 8 | fish 45 | cloth 70 | medicine 150 | tapestries 260 | tools 270 |
| herbs 22 | ore 24 | iron 110 | | glowdye 400 | |

Flow classes, per student of expected roster per world day:

| class | goods | demand_q | elasticity | supply_q | supply at | supply elast. | caravan floor | pedlar |
|---|---|---|---|---|---|---|---|---|
| raw | grain, wood, wool | 5.0 | 1.0 | 1.5 | 1.25x | 2.0 | 0.90x | 10.0 |
| dug | herbs, ore | 1.5 | 1.0 | 1.2 | 1.15x | 2.0 | 0.90x | 3.0 |
| fish | fish | 2.0 | 1.0 | 1.6 | 1.20x | 3.0 | 1.00x | 2.0 |
| processed | flour, lumber, cloth, medicine, iron | 1.0 | 1.2 | 0.8 | 1.10x | 2.5 | 0.95x | 1.0 |
| finished | bread, garments, tapestries, tools, glowdye | 1.5 | 1.3 | 1.2 | 1.20x | 3.0 | 1.05x | 0.5 |

Overrides: demand elasticity bread 0.9, medicine 0.4, tapestries 2.5, glowdye 1.6; demand_q medicine 0.6,
iron 0.5, tapestries 0.5, tools 0.6, glowdye 0.5.

Ladder: rung step 6%; buyers 0.15x to 2.5x anchor; sellers up to 3.0x; a rung holds 1.0 day of its flow;
the crowd at the touch holds 0.5 day; creep 1.2 per day; a night is 0.30 day; a tick credits at most
0.25 day; pulse interval 60 s.

`demand_q * anchor` is the copper a class can earn from the town per student per day at the anchor price
(bread 225, garments 240, raws 40 each). Those pools are what bound coin growth.

### Balance

Recipes (changed from v1: one processed good per finished good, first steps open in week 1):

| output | inputs | effort | unlock week |
|---|---|---|---|
| flour / lumber / cloth | 2 grain / 2 wood / 2 wool | 2 | 1 |
| bread / garments | 1 flour / 1 cloth | 2 | 2 |
| medicine | 2 herbs | 3 | 3 |
| tapestries | 2 cloth | 3 | 3 |
| iron | 2 ore | 2 | 4 |
| tools | 1 iron + 1 lumber | 3 | 4 |
| glowdye | 2 herbs + 1 ore | 4 | 5 (licence) |

Coppers per effort for a specialist at anchor prices (v1 paid 90 to gather and 5 to craft):

| | raw | first step | finished |
|---|---|---|---|
| grain chain | 24.0 | flour 26.2 | bread 32.1 |
| wool chain | 24.0 | cloth 26.2 | garments 34.3 (tapestries 31.2) |
| wood chain | 21.0 | lumber 22.5 | tools in week 4 |

Works (build / output per day / upkeep per day, tiers 1-3). Upkeep is real now, so a slump can put a
processor under water. Tier 1 pays back in 1.4 to 1.9 days at anchor prices.

| class | works | build | output | upkeep |
|---|---|---|---|---|
| field | farm, pasture, woodlot | 120 / 360 / 900 | 12 / 30 / 54 | 12 / 36 / 80 |
| dig | herb garden, mine | 120 / 360 / 900 | 4 / 10 / 18 | 12 / 36 / 80 |
| processor | mill, loom, smelter | 300 / 900 / 2200 | 4 / 10 / 18 | 60 / 150 / 270 |
| finisher | bakery, tailor | 400 / 1200 / 3000 | 4 / 10 / 18 | 100 / 250 / 450 |
| advanced | apothecary, atelier, smithy | 500 / 1500 / 3600 | 4 / 10 / 18 | 130 / 320 / 580 |
| crown | dyeworks | 900 / 2700 / 6000 | 4 / 10 / 18 | 300 / 750 / 1350 |

Works fixes: inputs are no longer consumed when the owner cannot pay upkeep (v1 ate them and then idled);
an idle works emits `facility_idle` with the reason; a works short of inputs runs at what it has and says
what it was short of.

Meals: one bread or one fish = +5 effort (clamped to the 40 cap), 2 per world day.
Gathering: the plain path is unchanged (effort x 1, x3 with aptitude). With `roll: true` each unit of
effort is its own seeded draw with an 8% chance of a double; expected yield is about 8% above plain.

---------------------------------------------------------------------------------------------------

## 3. Evidence

`cd backend && .venv/bin/python -m sim.classroom` : the same scripted students (same seeds, same sessions,
same "sell now, then leave a hopeful stall" habit) under each regime, 14 days, mean of 5 seeds.
`v1+tick` is what v1 production really did (its fast tick stacked the day's orders every 5 minutes).

| class of 30 | v1 | v1+tick | v2 | v2 + meals (ships) |
|---|---|---|---|---|
| units traded per student per day | 2.2 | 31.0 | 25.4 | 30.1 |
| tape prints per hour, whole market | 1.5 | 29.0 | 21.2 | 22.3 |
| book two-sided (share of good-ticks) | 20% | 66% | 100% | 100% |
| good-ticks the book rested crossed | 881 | 2794 | 0 | 0 |
| "sell now" units that filled | 27% | 93% | 100% | 99% |
| students who sold in their first session | 19% | 82% | 99% | 99% |
| students who never sold in 14 days | 5.2 | 0 | 0 | 0 |
| median hours, first session to first sale | 52.1 | 0 | 0 | 0 |
| day-1 market revenue per student | 53 | 1123 | 383 | 446 |
| coins per student at day 14 (start 200) | 2451 | 14570 | 5225 | 5607 |
| coppers per effort, students who climb the chain | 35.3 | 61.3 | 24.7 | 23.3 |
| coppers per effort, students who only gather | 58.0 | 90.6 | 21.6 | 19.4 |
| effort put to use per student per day (of 20) | 7.0 | 13.9 | 15.5 | 19.8 |

| class of 12 | v1 | v1+tick | v2 | v2 + meals |
|---|---|---|---|---|
| units traded per student per day | 2.4 | 28.8 | 22.5 | 26.2 |
| book two-sided | 29% | 66% | 100% | 100% |
| good-ticks the book rested crossed | 1258 | 2842 | 0 | 0 |
| "sell now" units that filled | 33% | 94% | 96% | 94% |
| students who sold in their first session | 35% | 90% | 100% | 100% |
| coins per student at day 14 | 2875 | 14472 | 4911 | 5181 |
| coppers per effort, chain / gather only | 36.4 / 66.2 | 68.0 / 91.2 | 24.9 / 18.0 | 23.8 / 15.9 |

In the sim the students trade almost entirely with the town (97-98% of their volume): they have no reason
to buy from each other yet. Classmate-to-classmate trade is a UI and errand question, not a liquidity one.

The semester proof (`tests/test_semester.py`, 12 service-layer bots, 49 days, the real close): about 300
student-involved units a day. Garments close 164-184 before the festival and 221 at its peak. Bread
closes 154-177 in an ordinary week, 237 at the festival and 272 when the drought lands; the decree then
pins it at 154 for three days with 4, 11 and 11 loaves of recorded shortage (and three loaves of stalls
packed up the day it is read out); the day after the repeal it trades at 234, then 263 and 274, and
falls back to 154-173 when the rains return. The fishery dips and recovers, the cartel is detected, and
coins per student average 1.3k at day 7, 3.2k at day 14 and 16k at day 49 (median 13.9k).

Arbitrage: `tests/test_economy_v2.py::test_no_riskless_arbitrage_against_the_town` runs round trips at the
open, mid-day, across a close, pump-and-dump and dump-and-rebuy, on every good, and every one loses money.
Two 150-episode random-strategy fuzzes (market and limit orders, ticks, closes, a stake of a million)
never saw a crossed book. Taking prices never paid (best episode +9 coppers, from a resting order).

What does pay, a little, is keeping shop between the two: with no students the town's own spread
breathes between under 1% and about 13% (mean 4-6% on bread and garments, one copper on grain), and a
student who quotes inside it buys from the caravans as their price walks down and sells to the townsfolk
as theirs walks up. The best maker episode in the fuzz made 71 coppers. The pie is the town's own
cross-trade times that spread (about 300 coppers a day on bread for a class of 30, shared by everyone
who tries, and competed away as they outbid each other), and it carries inventory through every shock.
That is the merchant's margin the lane is meant to teach, not a pump.

Two things worth knowing about an EMPTY world: with nobody selling, raw goods drift from their anchor up
to the town's own crossing point (grain 8 -> 13 over a day), so the first sellers into a world that has
sat open do well and then watch the price fall as the class arrives; and flows are sized by
`expected_students`, so an under-enrolled section earns more per head.

---------------------------------------------------------------------------------------------------

## 4. Endpoints

All under the API root, bearer token as elsewhere. Errors are `400 {"detail": "<plain sentence>"}`.
GETs are pure reads.

### GET /worlds/{wid}/market/board

```json
{"day": 17, "week": 3,
 "goods": [
  {"id": "bread", "name": "Bread", "tier": "finished",
   "going": 209, "last_close": 158, "change_pct": 32.3,
   "spark": [154, 167, 167, 154, 137, 158, 196, 251, 167, 158],
   "best_buy": 194, "best_sell": 209,
   "held": 3, "my_stalls": 0, "tags": ["drought"], "volume_today": 9}
 ],
 "news": [{"kind": "market_report", "title": "Day 16 Market Close: Medicine tumbles to 142!", "day": 16},
          {"kind": "news", "title": "Drought!", "day": 16}]}
```

- `goods`: every good unlocked this week, in template order (sort "in your pack first" client-side).
- `going`: the best estimate of what a unit changes hands for right now: the last print today (else the
  last close, else the anchor), pulled inside the live touch so it is never staler than the lane. Always
  `best_buy <= going <= best_sell`. The plain middle of the touch is NOT used: caravans are a dear
  back-stop by design, so the middle overstates what a seller gets.
- `last_close`: null until the good's first close. `change_pct`: `going` vs `last_close`, one decimal, 0
  when there is no close. Raw goods cost 3 to 12 coppers, so one copper is a big percentage; show the
  copper change for cheap goods.
- `spark`: up to the last 14 closes, oldest first (week-1 goods start with three pre-opening days).
- `best_buy`: the keenest buyer's price; `best_sell`: the cheapest stall; either can be null (a paused
  lane, or caravans under a ceiling).
- `my_stalls`: how many open SELL orders the viewer has in that good.
- `tags`: any of `festival`, `lull`, `drought`, `bumper`, `ceiling`, `floor`, `tax`, `subsidy`.
- `volume_today`: units dealt today, the town's own deals included.
- `news`: the four latest Crier posts, newest first.

### GET /worlds/{wid}/markets/{good}/lane

```json
{"good_id": "bread", "name": "Bread", "tier": "finished",
 "going": 209, "last_close": 158, "change_pct": 32.3, "best_buy": 194, "best_sell": 209,
 "stalls": [
  {"owner": {"id": "ed23ecc0-4bf8-41a7-9cb1-659c927c0be4", "name": "Lena F.", "kind": "player",
             "portrait": "avatars/a05", "mine": false}, "price": 209, "qty": 4},
  {"owner": {"id": "caravan:vex", "name": "Grandmother Vex", "kind": "caravan",
             "portrait": "npc/caravan_vex", "mine": false}, "price": 230, "qty": 1}
 ],
 "buyers": [
  {"owner": {"id": "folk:monk", "name": "Father Quill", "kind": "townsfolk",
             "portrait": "folk/monk", "mine": false}, "price": 194, "qty": 1}
 ],
 "curve": {"asks": [[209, 4], [230, 1], [244, 1]], "bids": [[194, 1], [173, 1], [154, 1]]},
 "my_orders": [{"id": "73df8b91-9b8e-4016-b488-cbe0434496a2", "side": "sell", "price": 184,
                "remaining": 1, "expires_day": 25}],
 "held": 3,
 "today": {"volume": 9, "high": 209, "low": 173, "last": 209},
 "rules": {"ceiling": null, "floor": null, "tax": 0, "subsidy": 0},
 "tags": ["drought"],
 "recent": [{"price": 209, "qty": 2, "secs_ago": 3}, {"price": 173, "qty": 4, "secs_ago": 3}],
 "history": [{"day": 15, "close": 167, "volume": 4}, {"day": 16, "close": 158, "volume": 0}]}
```

- `stalls`: the sell side, cheapest first, one row per owner and price (two orders by one owner at one
  price are one stall), at most 14. `buyers`: the buy side, keenest first, same shape, at most 14.
- `owner.kind`: `player` (a classmate; `id` is the player id, `name` the merchant name, `portrait` an
  `avatars/aNN` slot; `mine` is true for the viewer's own), `townsfolk` or `caravan` (`id` is a stable
  persona id such as `folk:baker` or `caravan:tam`; the same stall at the same price is the same face on
  every poll; neighbouring rungs differ). Portrait slots: `folk/<id>` is a `.webp`, `npc/caravan_*` a
  `.png`, under `/assets/`. The last buyer in every queue is Old Fennick at the scrap price.
- `curve`: the whole visible book as `[price, units]` levels (up to 40 a side, asks ascending, bids
  descending) for "See the curves" and for previewing an instant deal. It includes the viewer's own
  orders, which the engine skips when matching: subtract `my_orders` before previewing.
- `my_orders`: the viewer's open orders in this good, both sides. `held`: units in the viewer's pack.
- `today`: `volume` and the high / low / last print of the world day so far (nulls before the first deal).
- `recent`: up to 12 deals, newest first, no names (third-party deals stay anonymous).
- `history`: up to 30 closes, oldest first; `close` can be null on a day nothing printed; `volume` counts
  only units a student bought or sold.
- 400 for a good that does not exist or is not unlocked yet.

The old anonymous views are unchanged: `GET /markets/{good}/book` `{"good_id","bids":[[p,q]],"asks":[[p,q]]}`,
`/history` `[{"day","open","high","low","close","volume","unfilled_demand"}]`, `/tape` `[{"price","qty","day"}]`.

### POST /worlds/{wid}/orders

Request unchanged: `{"good_id": "grain", "side": "sell"|"buy", "qty": 3, "price": 13|null, "ttl_days": 1|2}`.
`price: null` deals at whatever is there and never rests.

```json
{"order_id": null,
 "trades": [{"good_id": "grain", "price": 7, "qty": 3}],
 "status": "filled",
 "fills": [{"price": 7, "qty": 3,
            "with": {"name": "Big Osk", "kind": "townsfolk", "portrait": "folk/docker"}}],
 "filled_qty": 3,
 "coins_delta": 21}
```

- `fills` (new): consecutive fills at one price with one counterparty are merged. `with.kind` is
  `player`, `townsfolk` or `caravan`.
- `filled_qty` (new): units dealt right now. `coins_delta` (new): the change in the purse from this call,
  proceeds net of any tax for a sale; for a buy the cost of what filled plus the escrow of what rests.
- `status`: `filled` (nothing rests; a `price: null` order that only partly filled is also `filled`, check
  `filled_qty`), `open` (a remainder rests; `order_id` is set and `filled_qty` may be > 0), `unfilled`
  (a `price: null` order found nobody), `suppressed` (the price breaks a ceiling or floor on the selling /
  buying side; nothing happened).
- New refusal (400): a priced order that would cross the player's own resting order, with a sentence
  containing "yourself" ("your own stall is selling bread at 160: offering 170 would be buying from
  yourself. Pack up the stall first, or offer less than 160."). Without it the remainder would rest across
  their own stall and the lane would show a buyer above a seller.

Resting a stall: `{"order_id": "df71fa5e-...", "trades": [], "status": "open", "fills": [], "filled_qty": 0, "coins_delta": 0}`.
`DELETE /worlds/{wid}/orders/{order_id}` is unchanged (`{"cancelled": true}`); its `order_cancelled`
event now carries the good, side, price and units.

### POST /worlds/{wid}/market/pulse

No body. Any enrolled player. `{"ticked": true, "next_in": 60}` when this call moved the world,
`{"ticked": false, "next_in": 37}` when somebody already did (seconds until a pulse can tick again).
Call it on a timer while a market screen is open and refetch the lane or board when `ticked` is true.
World time is real time, so one pulse moves little (bread demand for a class of 12 is a loaf every 80
minutes); the screen's life comes from classmates and from what built up since the student last looked.

### GET /worlds/{wid}/meal, POST /worlds/{wid}/meal

```json
GET  -> {"meals_today": 0, "meals_left": 2, "meals_per_day": 2, "effort_per_meal": 5,
         "effort": 30, "effort_cap": 40, "goods": ["bread", "fish"], "held": {"bread": 3, "fish": 2}}
POST {"good_id": "fish"}
     -> {"good_id": "fish", "effort_gained": 5, "effort": 35, "meals_today": 1, "meals_left": 1}
```

400 when: not bread or fish; none in the pack; two meals already today ("...the next sitting is
tomorrow"); effort already at the cap (the food is not consumed).

### POST /worlds/{wid}/gather (route owned by the game slice; service here)

Request `{"good_id": "grain", "effort": 3, "roll": true}` (`roll` optional, default false).

```json
{"gathered": 10, "good_id": "grain", "effort_left": 17, "rolls": [3, 3, 6], "bumpers": 1}
```

`rolls[i]` is what the i-th unit of effort brought in (they sum to `gathered`); a bumper is a doubled
roll. Without `roll` the result is exactly `effort x yield` as before and `rolls` is the even split.
During a drought a roll can be 0.

### GET /worlds/{wid}/catalog

Any enrolled user. Replaces the hand-kept `RECIPES` / `FACILITIES` mirror in the frontend.

```json
{"template": "agora-standard-7wk/2", "week": 3, "day": 17,
 "goods": [{"id": "bread", "name": "Bread", "tier": "finished", "unlock_week": 2, "unlocked": true,
            "anchor": 150, "gatherable": false, "license_required": false, "meal": true}],
 "recipes": [{"output": "bread", "inputs": {"flour": 1}, "effort": 2, "out_qty": 1,
              "unlock_week": 2, "unlocked": true, "license_required": false}],
 "facilities": [{"id": "bakery", "name": "Bakery", "output": "bread", "unlock_week": 2,
                 "unlocked": true, "max_tier": 3, "smog_per_unit": 1, "license_required": false,
                 "inputs": {"flour": 1},
                 "tiers": [{"tier": 1, "build_cost": 400, "output_per_day": 4, "upkeep": 100,
                            "output_by_workers": [4, 5, 6, 6, 6, 7, 7, 7, 7, 8, 8, 8, 8]}]}],
 "balance": {"starting_coins": 200, "effort_per_day": 20, "effort_cap": 40,
             "gather_yield_per_effort": 1, "aptitude_multiplier": 3, "order_max_ttl_days": 2,
             "worker_wage_per_day": 12, "scrubber_cost": 250, "scrubber_emission_mult": 0.25,
             "smog_efficiency_threshold": 200, "smog_efficiency_floor": 0.5,
             "fishing_effort_cost": 3, "fresh_start_coins": 120, "starting_endowment_qty": 30,
             "meal_effort": 5, "meals_per_day": 2, "gather_bumper_chance_bp": 800,
             "gather_bumper_mult": 2, "pulse_min_seconds": 60, "meal_goods": ["bread", "fish"],
             "max_workers": 12, "upgrade_unlock_week": 4, "hire_unlock_week": 4,
             "scrubber_unlock_week": 6, "days_per_week": 7},
 "aptitude_goods": ["grain", "wool", "wood"],
 "faces": {"folk:docker": {"name": "Big Osk", "kind": "townsfolk", "portrait": "folk/docker"},
           "caravan:tam": {"name": "Old Tam", "kind": "caravan", "portrait": "npc/caravan_tam"}}}
```

`unlocked` flags are for this world's current week. `facilities[].inputs` is what one unit of output
consumes at the close (empty for fields and digs). `tiers[].output_by_workers[w]` is daily output with
`w` hired hands (index 0 = none). `faces` lists all 21 personas (16 townsfolk, 5 caravan sellers).

### Websocket

`{"type": "trade", "good_id", "price", "qty"}` as before. Messages that come from a pulse also carry
`"town": true` when both sides were the town and `false` when the tick filled a student's resting order.

---------------------------------------------------------------------------------------------------

## 5. Events (for the dawn report, errands, analytics)

| kind | actor | payload |
|---|---|---|
| `trade` | the player who placed the order (never the town) | `good, price, qty, buyer, seller` (ids) + `buyer_name, seller_name` |
| `order_filled` | the player whose RESTING order was filled (by a classmate or by a town tick) | `good, side` (of the resting order)`, price, qty, order, remaining, coins` (+proceeds / -cost)`, by: {name, kind, portrait}, buyer_name, seller_name` |
| `order_placed` | the placer | `good, side, qty, price, filled` |
| `order_cancelled` | the owner | `order, good, side, price, qty` |
| `ask_suppressed` / `bid_suppressed` | the owner | `good, price, qty` (+ `swept: true` when a new decree packed up an existing order) |
| `meal` | the eater | `good, effort` (gained) |
| `gathered` | the gatherer | `good, qty, effort` (+ `bumpers`) |
| `production` | the owner | `kind, facility, good, qty, upkeep, wages, emissions, planned` (+ `short_of`, `smog_tax`) |
| `facility_idle` | the owner | `kind, facility, reason: "no_inputs"\|"no_coins", planned` (+ `missing` or `need, have`) |

Constants: `services.production.MEAL_EVENT_KIND`, `IDLE_EVENT_KIND`.

---------------------------------------------------------------------------------------------------

## 6. For builders

- A market screen: fetch the board or lane, call pulse every 60 s (`next_in`), refetch when it ticked or
  when a websocket `trade` for the good arrives.
- Instant-deal preview ("Sell 2 now +298"): walk `curve.bids` from the top for a sale, `curve.asks` for a
  purchase. The server is the authority; show the real `fills` when the order returns.
- "Open a stall at 156": any price above `best_buy` rests. A stall just above the going price does sell:
  the townsfolk's unserved crowd walks its price up to it (about 20% a day).
- Small classes have thin lanes. With 12 students the town wants about 18 loaves a day at 150, so a queue
  of one-loaf buyers stepping down in price is normal; selling four at once costs about 30% on the last
  one. Deeper lanes need more students or classmates' own signs.
- Student copy never says bid, ask, limit or order book; the fields here are named for stalls and buyers.
- Seeding: `tests/bots.class_day(db, world, bots, day, week)` plays a day in four sittings with ticks
  between them; `scripts/seed_midcourse.py` uses it and leaves the current day's morning open, so the
  lanes hold classmates' stalls and today has deals on the tape.
- A dev "tick" button should call `services.npc.market_tick(db, world, dt=0.05)`: with `dt=None` only
  real elapsed time is credited, which is nothing a moment after the last tick.
- Migration `e5a1c3f7b9d2` (npc_schedules curve columns + state, trades.seq). A v1 world is upgraded in
  place on its first tick: the two agents are created and the old Countryside orders are pulled.
- The canned demo playbook and brief (`pedagogy/demo_artifacts.py`) quote v1 prices and shortage numbers
  and need regenerating against a v2 demo world.
