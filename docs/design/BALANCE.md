# BALANCE v3: money must matter

Stage 4, section A (plus the kit registry of E and the section G additions for A). Every number below is in
`backend/app/template.py`, `services/shopkit.py`, `services/renown.py` or `services/shopfront.py`, and is pinned by
`backend/tests/test_balance_v3.py` (26 tests). Coppers are integers everywhere.

Reproduce: `cd backend && .venv/bin/python -m sim.income --n 24` (the curve, about three minutes),
`--no-spend` (the hoarding baseline), and a purse report over seeded weeks 2, 4 and 6.

## 1. The income curve

`backend/sim/income.py` plays a class of 24 for all 49 days through the real service layer: stocking shelves, a
daily rush at the tag the shop screen suggests, overnight retail, the Market, works, errands and the chest. Operating
income for a day is the change in the purse plus what was spent that day on things that last (kit, fronts, works).
Three kinds of student (`tests/bots.Bot.engagement`): casual (in half the days, one rush in three), engaged (most
days, the rush most days), top (every day, every rush the bell allows, every errand).

Coppers per day, median student of each kind:

| week | casual | engaged | top | class median | class p90 |
|---|---|---|---|---|---|
| 1 | 224 | 292 | 498 | 297 | 501 |
| 2 | 333 | 579 | 694 | 535 | 802 |
| 3 | 413 | 695 | 929 | 502 | 1075 |
| 4 | 385 | 722 | 1086 | 722 | 1161 |
| 5 | 484 | 586 | 1323 | 586 | 1476 |
| 6 | 457 | 628 | 1125 | 633 | 1285 |
| 7 | 506 | 555 | 642 | 569 | 877 |

Rule of thumb used for every price: **a day is about 300 coppers in week 1 and 600 to 700 from week 2; a top
student earns about 1,100.**

Where it comes from (coppers per student per day, class mean):

| week | rush | overnight | tips | rent paid |
|---|---|---|---|---|
| 1 | 119 | 36 | 1 | 11 |
| 2 | 222 | 105 | 5 | 19 |
| 3 | 355 | 117 | 13 | 29 |
| 4 | 507 | 162 | 30 | 31 |
| 5 | 641 | 182 | 52 | 34 |
| 6 | 624 | 212 | 65 | 42 |
| 7 | 514 | 234 | 55 | 44 |

The rest is the Market, works output sold in the lanes, the Caravan and the small rewards. The rush is the main
faucet from week 2, which is what section F asked for.

## 2. Purses, before and after

Same harness, old numbers (nobody had anything to spend on), against the new numbers with students who spend:

| close of day | before: min / median / max | after: min / p25 / median / p75 / max | spent on the business so far (median) |
|---|---|---|---|
| 11 (week 2) | 3,223 / 4,753 / 5,902 | 121 / 717 / 1,047 / 1,715 / 3,068 | 2,960 |
| 25 (week 4) | 7,078 / 13,928 / 16,971 | 159 / 721 / 980 / 2,166 / 5,808 | 11,070 |
| 39 (week 6) | 11,587 / 22,497 / 28,878 | 0 / 895 / 1,615 / 2,340 / 6,207 | 20,760 |

Seeded worlds (`scripts/seed_midcourse.py`, 12 students: three top, six engaged, three casual), read from the
database the live server ran on. Seeds move by a few hundred coppers from run to run.

| seed | purse min / p25 / median / p75 / max | net worth min / median / max | ranks |
|---|---|---|---|
| week 2, day 11 | 509 / 709 / 908 / 1,466 / 1,908 | 2,384 / 5,247 / 7,409 | 5 Hawker, 7 Shopkeeper |
| week 4, day 25 | 34 / 412 / 832 / 1,912 / 3,645 | 6,408 / 12,679 / 28,346 | Shopkeepers and Traders |
| week 4, the demo world | 60 / 432 / 1,332 / 1,986 / 8,712 | 5,684 / 12,306 / 28,376 | Shopkeepers and Traders |
| week 6, day 39 | 831 / 1,133 / 2,558 / 4,330 / 6,223 | 12,093 / 23,702 / 56,721 | 2 Shopkeeper, 7 Trader, 3 Merchant |

Things left to buy in those seeds, per student (pieces their rank may buy that they do not own): 17 to 22 in week 2,
16 to 21 in week 4, 15 to 21 in week 6. Nine or ten of every twelve students have a piece they cannot yet afford,
and nobody owns the whole wardrobe. The largest purses belong to students saving for the Grand Front (7,500).

The demo visitor (week 4, four dealt from the live server): purse 1,404 to 2,110, Shopkeeper, Fine Front with a
dressed window, eighth of thirteen on the board, 17 to 19 pieces affordable today, three to five to save for, the
Grand Front more than 5,000 coppers away.

## 3. Sinks

### 3.1 The shop kit: every painting, a perk, a price

`shopkit.PIECES` now holds 32 pieces: 26 for sale, 6 earned. Every `.webp` in `frontend/public/assets/shopkit/` is
the `layer` of one entry (new this stage: basket, scales, shelf, trophy_shelf, the four stalls). Coppers are the
gate: nothing under 1,250 asks for a rank, and the pieces that do ask for one an engaged student already holds
when the price comes into reach. One piece per `slot`; a dearer piece in the same slot is the upgrade.

| piece | id | slot | seen | price | needs | perk |
|---|---|---|---|---|---|---|
| Wicker Bread Basket | `basket` | counter | counter | 90 | | shoppers stretch 2% further |
| Painted Sign | `sign_plain` | sign | front | 120 | | looks 2% cheaper to overnight shoppers |
| Wheat-Sheaf Doormat | `doormat` | step | front | 160 | | +1 returning regular every rush |
| Chalkboard Easel | `easel` | pavement_left | front | 200 | | +1 walk-in every rush |
| Terracotta Market Stall | `stall_terracotta` | stall | lane | 220 | | +5% sales overnight |
| Striped Awning | `awning_striped` | awning | front | 280 | | +2 walk-ins every rush |
| Geranium Window Box | `window_box` | sill | front | 300 | | shoppers stretch 3% further |
| Green / Slate Market Stall | `stall_green`, `stall_blue` | stall | lane | 350 | | +5% sales overnight |
| Brass Lantern | `lantern` | doorside | front | 360 | | +10 seconds on the rush clock |
| Green / Slate Awning | `awning_green`, `awning_blue` | awning | front | 400 | | +2 walk-ins every rush |
| Stockroom Shelf | `shelf` | wall | counter | 480 | | +10% sales overnight |
| Customers' Bench | `bench` | pavement | front | 520 | | customers wait 4 seconds longer |
| Festival Bunting | `bunting` | eaves | front | 640 | | streaks earn stars from 2 sales |
| Biscuit the Shop Cat | `cat` | pet | front | 720 | | customers wait 3 seconds longer |
| Pigeon Weather Vane | `weather_vane` | roof | front | 850 | | shows tomorrow's mood in town |
| Olive Tree | `olive_tree` | corner | front | 1,000 | | happy customers tip 8% |
| Pavement Display Stand | `display_stand` | pavement | front | 1,150 | | +15% sales overnight |
| Gilded Merchant's Scales | `scales` | counter | counter | 1,250 | Hawker | looks 6% cheaper to overnight shoppers |
| Gilt Shop Sign | `sign_gilt` | sign | front | 1,400 | Hawker | +1 big spender every rush |
| Gilded Awning | `awning_gold` | awning | front | 1,600 | Hawker | +3 walk-ins every rush |
| Old Tam's Supplier Cart | `cart` | yard | front | 2,000 | Shopkeeper | +1 caravan trader every rush |
| Gilded Market Stall | `stall_gold` | stall | lane | 2,400 | Shopkeeper | +12% sales overnight |
| Courtyard Fountain | `fountain_small` | yard | front | 3,000 | Shopkeeper | +3 walk-ins every rush |
| A Live Peacock | `peacock` | pet | front | 4,200 | Trader | happy customers tip 15% |
| Trophy Shelf | `trophy_shelf` | wall | counter | earned | first prestige star | +2 returning regulars every rush |
| Market Wars Banner | `banner_wars` | banner | front | earned | winning house at the final bell | +1 returning regular every rush |
| Wayfarer's Hat | `hat_wayfarer` | hat | owner | earned | Traveling Merchant | customers wait 2 seconds longer |
| Gilded Rod | `rod_gilded` | rod | owner | earned | Master Angler | happy customers tip 5% |
| Royal Charter Cloak | `cloak_royal` | cloak | owner | earned | Monopolist | shoppers stretch 2% further |
| Sage's Quill | `quill_sage` | quill | owner | earned | Ledger Sage | +5 seconds on the rush clock |

Reasoning for the ladder: seven pieces cost a week-1 day or less (so the first purchase happens on day one or
two); the middle of the ladder is one to two days of week-2 income apiece; the four showpieces from 2,000 up are
three to seven days each. No step is more than double the one below it. All 26 for sale cost 24,440; with both
fronts 33,740, which is more than an engaged student earns in the whole term (about 28,400), so the richest student
in a class still has something to want. Old prices for comparison: 60 to 900, the whole kit about 4,200.

The Market Wars Banner has no shopfront layer yet; it is drawn from `icon: "ui/icon_banner"` like the keepsakes.

### 3.2 Perk bounds: the maximum combined effect

`shopkit.perks_of` clamps to `shopkit.PERK_CAPS`, and `GET /shop/kit` returns the caps as `perk_caps`. With all ten
spots filled (Magnate's eight plus the Grand Front's two) the most any dressing can do is:

| perk | cap | what reaches it |
|---|---|---|
| walk-ins | +8 | Gilded Awning 3, Fountain 3, Easel 1, Grand Front 2 (9, clamped) |
| big spenders | +2 | Gilt Sign 1 |
| returning regulars | +3 | Doormat 1, Trophy Shelf 2, Wars Banner 1 (4, clamped) |
| caravan traders | +2 | Supplier Cart 1 |
| patience | +8 s | Bench 4, Cat 3, Wayfarer's Hat 2 (9, clamped) |
| rush clock | +15 s | Lantern 10, Sage's Quill 5 |
| stretch | +6% | Window Box 3, Basket 2, Cloak 2 (7, clamped) |
| tips | 25% | Peacock 15, Olive Tree 8, Gilded Rod 5 (28, clamped) |
| overnight shoppers | +40% | Display Stand 15, Gilded Stall 12, Shelf 10 |
| overnight charm | 8% | Scales 6, Painted Sign 2 (they share nothing; scales and basket share the counter) |
| streak stars | from 2 sales | Bunting (floor 2) |

The rush deals `10 + walk_ins + flush + regulars + caravan` customers and is hard-capped at 18 (`rush.CUSTOMER_CAP`),
so a fully dressed shop sees at most 1.8 times the customers of a bare one, never more, and the extra customers
still need stock on the shelf. Tips are at most a quarter of a sale. Overnight a shop draws at most 40% more
shoppers, who still buy only at tags inside their budgets.

### 3.3 Shopfronts and rent

| front | price | needs | spots | walk-ins | rent a night |
|---|---|---|---|---|---|
| Humble Front | 0 | | +0 | +0 | 10 |
| Fine Front | 1,800 | Hawker | +1 | +1 | 35 |
| Grand Front | 7,500 | Shopkeeper | +2 | +2 | 80 |

The Fine Front is about three days of week-2 or week-3 income: the first real saving goal. The Grand Front is
eleven to twelve days of an engaged student's income, about a week for a top student: the aspirational purchase of
weeks 4 to 6. Old prices were 600 and 2,500, behind Shopkeeper and Merchant.

Rent (`template.SHOP_RENT`, `shopfront.charge_rent`, called from the close after the overnight shoppers) is a fixed
cost charged whether or not the shop sold anything: about 2%, 5% and 12% of a mid-course day. Rules: it starts the
day a shop first has goods on a shelf; a shop whose keeper has not been in for `RENT_GRACE_DAYS` (2) owes nothing;
it never takes a purse below zero (the event records `short`, no debt carries over). Event `rent_paid`
`{coins, due, front, short}`. `GET /dawn` shows it as `till.rent`; `GET /shop/front` and `GET /shop/kit` show the
nightly figure.

```json
"till": {"sales": [{"good": "grain", "qty": 2, "price": 8, "coins": 16}], "total": 16, "units": 2, "walked": 1,
         "rush": {"total": 432, "units": 12, "tips": 27},
         "rent": {"coins": 35, "due": 35, "front": "front_fine", "front_name": "Fine Front", "short": 0}}
```

`till.total` is what sold after the player left. `till.rush` is yesterday's rush, already in the purse when the
bell rang, shown for the record and never added to the total (section G: the dawn till must not re-count it).

### 3.4 Works

Output and upkeep are unchanged from economy v2. Build costs are now set from payback at anchor prices: tier 1 in
five to six days, the step to tier 2 in about ten, the step to tier 3 in about fourteen. A tier 3 bought in week 5
only just earns its keep by the end of term, and a flooded market pays back slower.

| class | works | build tier 1 / 2 / 3 | net a day at anchor | payback in days |
|---|---|---|---|---|
| field | farm, pasture, woodlot | 450 / 1,100 / 2,100 | 84 / 204 / 352 | 5.4 / 9.2 / 14.2 |
| dig | herb garden, mine | 400 / 1,000 / 1,900 | 76 / 184 / 316 | 5.3 / 9.3 / 14.4 |
| processor | mill, loom, smelter | 900 / 2,300 / 4,400 | 156 / 390 / 702 | 5.8 / 9.8 / 14.1 |
| finisher | bakery, tailor | 1,300 / 3,300 / 6,200 | 220 / 550 / 990 | 5.9 / 10.0 / 14.1 |
| advanced | apothecary, atelier, smithy | 1,800 / 4,400 / 8,400 | 300 / 740 / 1,340 | 6.0 / 10.0 / 14.0 |
| crown | dyeworks | 3,600 / 8,000 / 14,000 | priced by the licence | |

Old build costs were 120 to 900 for tier 1 (a day or two of the works' own profit), so everybody owned everything
by week 3. A full three-tier chain for one specialty (field, processor, finisher) now costs about 22,000. The smoke scrubber is 600 (was 250).

### 3.5 The town project

`standard_script` announces the lighthouse at 400 coppers per enrolled merchant (was 200; the floor of eight heads
is unchanged, so the smallest target is 3,200). That is about two thirds of a week-5 day each, or a third of the
class giving two days apiece. The lamp is worth roughly 1,300 coppers to every merchant over the days left
(three effort each dawn, two walk-ins a rush), so it is worth building and worth letting somebody else pay for.
An unfunded project refunds every gift and sinks nothing, so the target is sized for a class that half pulls
together to reach it near the deadline: in a simulated class of twelve (`bots.give_to_the_town`: about a third of
the keenest give on a given day, the casual almost never) the 4,800 target filled on the deadline day itself. At
600 a head the same class raised under half and every copper went home.

## 4. Faucets

| reward | before | now | at the week it is earned |
|---|---|---|---|
| rush crowd's purse over the going price | 1.12 | 1.40 (`T.RETAIL["premium"]`, rush only) | a tag of 1.2 times going sells about nine in ten |
| overnight shoppers and Shop Row band | 1.12 | 1.12 (`overnight_premium`) | unchanged |
| tips | kit only | kit only, capped at 25% | 1 a day in week 1, 65 in week 6 |
| errands chest, coin crate | 20 to 80 | 30 to 90, times the week scale | week 4: 60 to 180 |
| Call It, right call (1 / 2 / 3 feathers) | 5 / 10 / 18 | 15 / 30 / 50, times the week scale | week 4: 30 / 60 / 100 |
| login streak | 5 + 3 a day, cap 25 | 10 + 5 a day, cap 40, times the week scale | week 4, two-week streak: 80 |

Week scale (`T.reward_scale`, `T.scaled`): 1.0, 1.5, 1.75, 2.0, 2.0, 2.0, 2.5 for weeks 1 to 7, rounded to 5. Each
reward is between 2% and a third of an engaged student's day in the week it is earned, so it is worth noticing and
never the main income. Any new coin reward should be written as a base amount and passed through
`T.scaled(base, world.current_week)`.

Bell tokens (the rush slice owns them and their caps: hold 3, ring 2 a day): a rank-up and each prestige star
grant one from `renown.award`; the chest and streak milestones are collected by the rush itself.

## 5. Standings never punish spending

`stats.net_worth` and `stats.world_net_worths` count the business at cost: every front tier owned and every bought
piece at list price (`shopkit.list_price`), every works at what its tiers cost (`stats.works_cost`), a fitted
scrubber at 600. Earned pieces add nothing. Rent, upkeep and wages are running costs. Buying moves coppers from one
line of net worth to another, so the board does not move; live check on the week-4 seed: 16,443 before, a grant of
3,000 and a purchase later 19,443.

## 6. Ranks and prestige

| rank | floor (was) | spots | strong, 60 a day | engaged, 35 a day | casual, 15 a day |
|---|---|---|---|---|---|
| Peddler | 0 | 2 | | | |
| Hawker | 80 (100) | 3 | day 2 | day 3 | day 6 |
| Shopkeeper | 250 (300) | 4 | day 5 | day 8 | week 3 |
| Trader | 600 (700) | 5 | week 2 | week 3 | week 6 |
| Merchant | 1,200 (1,500) | 6 | week 3 | week 5 | |
| Magnate | 2,400 (3,000) | 8 | week 6 | | |

A strong day is three errands (45), the set (5), a starred rush or two and a called forecast. Past Magnate every
600 renown is a prestige star with no ceiling (`renown.prestige_view`; `rank_view.prestige`, and `stars` on
leaderboard rank tags). A star grants a bell token; the first hangs the Trophy Shelf; titles run Magnate of the
Row, of the Square, of the Harbour, of All Agora.

```json
"rank": {"id": "magnate", "name": "Magnate", "index": 5, "floor": 2400, "next_at": null, "next": null, "to_next": 0,
         "progress": 1.0, "slots": 8,
         "prestige": {"stars": 1, "title": "Magnate of the Row", "step": 600, "next_at": 3600, "to_next": 400,
                      "progress": 0.3333, "next_title": "Magnate of the Square", "next_prize": null}}
```

## 7. Seeds, bots, presets, the demo visitor

- `tests/bots.py`: shopkeeper bots spend from the purse (`spend_like_a_student`: fronts, kit for free spots,
  works and tiers, saving when a dearer wish is close), sell overflow, run errands. `Bot.engagement` is `steady`
  by default (in every day, so tests that count turns are deterministic); seeds deal casual, engaged and top.
- `scripts/seed_midcourse.py`: three top, six engaged, three casual by seat.
- `shopkit.outfit(..., budget=)` and `shopkit.seed_budget(day, keen)`: seeds dress a shop to what the days played
  could have paid for (150 coppers a day into the shop for a middling student). `demo_seed.dress_classmates`
  leaves alone anyone who bought kit with their own coppers.
- Demo visitor: renown 14 to 20 a day (a Shopkeeper at day 25), a budgeted window, and the gap to the class median
  goes into bigger works; at most 2,000 coppers land in the purse (`demo_seed.VISITOR_PURSE_CAP`).
- Dev presets: apprentice 420 coppers and Hawker, shopkeeper 1,400 and Shopkeeper, tycoon 6,000 (was 9,500) and
  Magnate with one star.

## 8. Frontend mirrors to update

- `frontend/src/game/model.ts` `RANKS[].at`: 0 / 80 / 250 / 600 / 1200 / 2400, and the rank perk copy (Fine Front
  from Hawker, Grand Front from Shopkeeper).
- Leaderboard rank tags gain `stars`; `rank.prestige` is null below Magnate.
- `GET /shop/kit`: `perk_caps`, `rent`, `fronts[].rent`, `pieces[].earn_hint`, pieces with `where` of `counter`
  and `lane`; `GET /shop/front`: `rent {per_day, front, starts}`; `GET /dawn`: `till.rush`, `till.rent`.
- Any hardcoded prices (works build costs in `places.tsx`, the scrubber, boutique prices) should read from the API.


<!-- integrate4 -->
## 9. Integrated check (integrate4, every stage-4 slice in the tree)

Fresh seeds on the integrated tree (served on :8002, with a purse report over each world).
12 students per world, demo visitors excluded.

| seed | purse min / p25 / median / p75 / max | net worth min / median / max | saving for something |
|---|---|---|---|
| week 1, day 0 | 200 / 200 / 200 / 200 / 200 | 410 / 440 / 440 | 12 of 12 |
| week 4, day 25 | 458 / 705 / 1,512 / 1,880 / 2,432 | 6,461 / 14,866 / 26,215 | 12 of 12 |
| week 4, the demo world | 176 / 320 / 1,223 / 3,280 / 9,639 | 6,058 / 12,088 / 30,234 | 9 of 12 |
| week 6, day 39 | 290 / 585 / 2,460 / 4,239 / 6,668 | 14,972 / 22,642 / 71,079 | 9 of 12 |
| week 7, day 46 | 316 / 822 / 4,430 / 7,033 / 10,386 | 16,502 / 25,209 / 69,864 | 6 of 12 |

Against section 2: weeks 4 and 6 sit inside the bands (week-4 median 1,512 against 832 in the balance seed, the
run-to-run spread the section warns of). Week 7 was not in section 2; by day 46 half the class has nothing left it
cannot afford, so the last week is where money stops mattering again (the Wars score no coppers, by design).

The lighthouse at 400 a head (target 4,800 for 12) failed in the week-7 seed by 20 coppers (4,780 raised) and was
refunded; the week-6 seed stood at 4,090 the day before the deadline. A Postgres-backed week-6 seed closed through
the deadline with no further giving (instructor closes, no bots) and failed at 4,240. The fund is genuinely
knife-edge for a seeded class, which suits the free-rider lesson; a QA world that must show the lit lighthouse needs
a dev grant and a gift in w6 before day 40.

Rent and the dawn till, live (`GET /dawn`):

w6 (Fine Front):
```json
{
 "sales": [],
 "total": 0,
 "units": 0,
 "walked": null,
 "rush": {
  "total": 552,
  "units": 10,
  "tips": 19
 },
 "rent": {
  "coins": 35,
  "due": 35,
  "front": "front_fine",
  "front_name": "Fine Front",
  "short": 0
 }
}
```

w7:
```json
{
 "sales": [
  {
   "good": "lumber",
   "qty": 3,
   "price": 70,
   "coins": 210
  },
  {
   "good": "iron",
   "qty": 2,
   "price": 102,
   "coins": 204
  }
 ],
 "total": 414,
 "units": 5,
 "walked": 9,
 "rush": {
  "total": 0,
  "units": 0,
  "tips": 0
 },
 "rent": {
  "coins": 35,
  "due": 35,
  "front": "front_fine",
  "front_name": "Fine Front",
  "short": 0
 }
}
```

`GET /shop/kit` top level on the integrated server: `['equipped', 'front', 'fronts', 'perk_caps', 'perks', 'pieces', 'rent', 'slots']`; `perk_caps` = `{"walk_ins": 8, "flush": 2, "regulars": 3, "caravan": 2, "patience": 8, "duration": 15, "stretch_pct": 6, "tip_pct": 25, "overnight_pct": 40, "charm": 8}`;
`rent` = `10`.


<!-- stage5 -->
## 10. Stage 5: something to want, something to risk

Numbers live in `template.py` (`SHOP_RENT_SHARE_PCT`, `RETAIL["tip_pct_cap"]`, `RING_PRIZES`), `services/shopkit.py`
(grades, spots, caps), `services/patron.py`, `services/ring.py` (`STAKE_*`, `WALK_MS`, `PRIZE_*`), `services/caravan.py`
(`STAKE_SHARE`, `ORDER_*`), `services/rush.py` (`CONSIGN_*`, `CLOSING_EVERY_S`), `services/errands.py` (`CHEST_*`) and
`services/production.py` (`SCRAP_PCT`). Pinned by `backend/tests/test_stage5.py` (50 tests).

Reproduce: `cd backend && .venv/bin/python -m sim.income --n 12 --skilled 2` (about four minutes).

### 10.1 The skilled player

`tests/bots.py` `engagement="skilled"`: stocks the two dearest goods the shop can make or buy, sixteen deep (inputs
bought in the lane and crafted while effort lasts, then finished goods bought outright while the ask leaves a margin),
tags at the suggested tag and then at the reveal's sweet spot, pushes bold on a deep-purse tell and a nudge on a plenty
one (never bold on a touchy tell), takes every two-for-less, and rings every free rush and every bell token while there
is stock. Two of a class of twelve; the other ten are the stage-4 mix.

Rush takings a day (rush sales plus tips), the two skilled players, by week:

| week | before: median / best day | after, run 1 | after, run 2 | after, run 3 (final code) |
|---|---|---|---|---|
| 1 | 873 / 2,004 | 1,012 / 1,957 | 818 / 2,099 | 762 / 1,477 |
| 2 | 1,583 / 3,122 | 1,232 / 3,468 | 1,574 / 3,912 | 1,420 / 3,461 |
| 3 | 2,833 / 5,411 | 2,890 / 5,904 | 2,710 / 6,327 | 2,088 / 4,042 |
| 4 | 2,531 / 4,994 | 3,343 / 6,638 | 3,766 / 7,031 | 2,113 / 4,963 |
| 5 | 3,334 / 9,416 | 3,691 / 6,990 | 3,862 / 5,194 | 3,651 / 8,324 |
| 6 | 3,044 / 15,259 | 3,754 / 18,548 | 3,449 / 6,689 | 3,550 / 18,816 |
| 7 | 4,014 / 9,685 | 4,666 / 8,160 | 4,631 / 10,164 | 4,325 / 6,594 |

Against the testers: the week-4 tester's 5,794 day (three rushes) sits inside the sim's week-4 best days (4,963 to
7,031: 14% under to 21% over), and a tycoon rush of 4,643 against a week-7 skilled day of 4,325 to 4,666 (7% under
to level). The sim's MEDIAN week-4 day (2,113 to 3,766) is under the regular tester's median day (4,241): the bot
makes or buys every unit it sells from a standing start, and the tester began on seeded shelves (30 garments on day
one). The three "after" runs differ by code (each added a slice), not by seed, and the week-4 median moved by a
factor of 1.8 between them: read one run as plus or minus a third.

The rush pays no less: class-mean rush income a student a day in week 4 was 870 before and 798 to 918 after; week 7
1,224 before and 1,078 to 1,236 after.

### 10.2 The acceptance test: things to want

"From day 8 to day 49 a skilled player always has at least two things they want and cannot yet afford, and at least
one within two days' reach." `sim/wants.py` lists every goal the screens show (a piece that fills a new slot or beats
the one owned, each grade of each buyable piece, the next front, the next spot, each fixture still ahead, each works
and tier), priced at what it costs to reach from where the player stands. Player-days failing, of 84 (two players,
days 8 to 49):

| | before | after (run 3) |
|---|---|---|
| goals out of reach, fewest on any day | 0 | 9 |
| goals within two days' reach, fewest | 14 | 29 |
| days failing | 23 | 0 |
| days failing, counting only the NEXT step of each ladder (the next grade, the next fixture) | 23 (there were no ladders: the two counts are the same) | 8 (5 in week 5, 1 in week 6, 2 in week 7) |
| purse at the close of week 6, median / max | 22,928 / 40,407 | 2,414 / 3,116 |
| purse at the close of week 7, median / max | 30,320 / 56,531 | 9,518 / 10,805 |

The stricter count fails on 8 days: with 6,000 to 10,000 in hand every single next step was affordable, though nine
or more goals further up a ladder were not. On earlier code the stricter count failed 1 day of 84 with only rent,
grades, spots and the wall in and 12 of 84 in run 1; run 2 was measured on the first count only (0).

Seeded worlds on this code (twelve students):

| seed | purse min / median / max | students with 2+ next steps out of reach | next steps affordable today, min / median |
|---|---|---|---|
| week 6, day 39, stage 4 (section 9) | 290 / 2,460 / 6,668 | 9 of 12 "saving for something" | |
| week 6, day 39, stage 5 | 245 / 1,059 / 2,841 | 12 of 12 (fewest: 5) | 2 / 16 |

The week-4 seed shows 5 patrons and 11 of 12 shops with a graded piece; week 6 shows 4 patrons and 59 graded pieces.

### 10.3 Rent as a lease share (B1)

| front | fixed | share of the day's takings | on a 700 day | on the skilled 3,766 day | on a quiet day |
|---|---|---|---|---|---|
| Humble | 10 | 0% | 10 | 10 | 10 |
| Fine | 35 | 4% | 63 | 185 | 35 |
| Grand | 80 | 8% | 136 | 381 | 80 |

Takings are rush sales plus overnight sales at the price paid; tips and Shop Row sales are left out. Class-mean rent
a student a day: week 4 was 40, now 53 to 60; week 7 was 55, now 92 to 104. The tester's "80 a night against a 3,179
rush" is now 334. A front can be traded down for free (`POST /shop/front/move`); the day is billed at the grandest
front the shop stood under.

### 10.4 Grades, spots and caps (B2, B3)

Fine costs 2 times the list price, Gilded 5 times; a perk goes to about 1.5 and 2 times its size, always at least one
more a grade. The whole kit Gilded is 8 times its list price: the ten dearest pieces, bought and gilded, are 196,000
(`kit_value.full_gilded`); all 27 are 247,520. Two more dressing spots cost 2,000 and 5,000, never past ten.

| perk | cap was | cap now |
|---|---|---|
| walk-ins | 8 | 10 |
| big spenders | 2 | 3 |
| returning regulars | 3 | 4 |
| caravan traders | 2 | 3 |
| patience | 8 s | 10 s |
| rush clock | 15 s | 20 s (and four closing-time customers) |
| stretch | 6% | 8% |
| tips | 25% | 31% |
| overnight shoppers | +40% | +50% |
| overnight charm | 8% | 10% |

The queue seats 24 (was 18).

### 10.5 The Patrons' Wall (B4)

Street lamp 1,200, bench 2,500, well 5,000, market clock 9,000, statue 15,000 (32,700 in all), then the stone in
steps of 1,000 without limit. One renown per 100 coppers, which scores nothing in the Market Wars. All five fixtures
are 327 renown. Not changed: `renown.PRESTIGE_STEP` stays 600. The top student's renown at day 49 was 2,088 to 2,217
in these runs and the skilled players' 2,088 to 2,194, under Magnate's 2,400, so a first star (3,000) is still out of
a term's reach without 10,000 coppers of stone for every hundred renown short.

### 10.6 Stakes (C1, C2)

| | was | now |
|---|---|---|
| Ring cart, value | 2 to 12 units by price class | 20 to 35% of the ringer's average rush (today and three days back), floors by rank 100 / 150 / 200 / 300 / 450 / 700, never fewer units than before, up to 60 |
| Ring cart, walk to the limit | 7 to 14 s | 15 to 25 s; no rival before 6 s |
| Ring rivals | whoever rested in the lane | plus 2 or 3 townsfolk who between them want the whole cart |
| Ring stars | timing, unless the Market was cheaper | only for beating a rival or the Market |
| Prize cart | none | weekly: a Fine piece (worth 3 times list, opens at 1.2 times, hidden floor 45 to 62%), 2 or 3 rivals, the keenest at 70 to 95% of worth |
| Caravan lot | 35 to 100% of a purse of 500 + 100 a week, 20 units at most | the larger of that and 20 to 35% of the average rush, 60 units at most |
| Grand order | none | weekly: 1 to 1.5 average rushes (floors 400 to 2,200 by rank), 6 to 40 units, 18 to 32% over today's price, due the next close |

Live, week-4 seed: a Trader averaging 874 a rush rang a 3-unit flour cart worth 387; left alone, the townsfolk emptied
it in about 17 seconds; a second cart grabbed when the first tell went hot (8.7 s in) saved 25 and earned 3 stars. The
week's prize (a Fine Olive Tree, worth 3,000) was taken at 2,832, 384 before the keenest rival. A week-6 grand order:
11 iron at 137 (the Market at 104), 1,507 coppers.

### 10.7 Tokens, the chest, the clock (B5, B6, B7)

- Consignment: 8 to 16 units (about 1,200 coppers at wholesale), wholesale 80% of today's price, tagged at the
  shelf's recommendation. Live: 9 sold of a crate, the supplier took 1,206, the shop kept 499. (At 90% a sold-out
  crate of 16 kept 107, so it was moved to 80%.)
- A token at a full rope: 5 effort, or 5 renown when rested.
- Chest: three different kinds, one always coppers. Coin crate 20 to 30% of the average rush (floor: the old 30 to 90
  times the week scale); stock crate 15 to 25% of one at today's price, 1 to 24 units; effort 6, 8 or 10 (was 5); fish
  3 to 5; a kit piece of 720 or less.
- Every 5 seconds of clock perk brings one closing-time customer.

### 10.8 Late works (B8)

A works pays 30% of what its tiers cost at the final bell (the close of day 48). At anchor prices a tier-1 bakery
(1,300) bought with 5 nights left returns 1,490 (1,100 of output and 390 scrap); with 2 nights left, 830. Before, the
break-even was 6 nights. `world.term.works` carries the figure for every works and tier.

## 11. The push at Pip's tag, and the tag band (pushfix)

The numbers round made a bold push "a real risk" against a generic tag. Pip's tag is already the best price for the
player's own crowd, so at that tag the bold ask was judged against a purse the tag sits on, and a refusal knocked the
price 18% under the tag. Measured below at Pip's tag for the day, on a copy of the integrate4 seed (week 1, 4 and 6
merchants, plus 24 brand-new merchants joining week 1 and week 4), through the real rush service: for every customer
who could pay the tag, what "a little more" and "push your luck" would each have done, by the purse tell the player
saw. Coached grand-opening customers are left out. Script: `scratchpad/pushfix/measure.py`.

**Mechanism.** Every customer has a hidden *give*: the share of their purse that is the most they pay when asked for
more than the tag, dealt per customer from the session seed (the world's secret), so it cannot be rerolled.
Easygoing customers draw 0.80 to 1.30 (a cheeky ask can land past the purse); prickly ones (the temper tell hints
which) draw 0.60 to 0.88. An ask lands when it is at most purse x give, to the nearest copper. "A little more" from an
easygoing customer is never refused while the purse covers it, and a missed small ask always pays the tag. A refused
bold ask pays the tag, except: a prickly customer whose temper tell warned you (or a regular who remembers the last
ask) walks out when the ask was past the purse; a haggler who would not even have paid "a little more" knocks the
price under the tag by what a little more would have added (100 to 94, 9 to 8). The grand opening's coached customers
and exact-change folk have no give. The reveal shows each pushed customer's reach (purse x give).

Bold push at Pip's tag, by purse tell (n = customers who could pay the tag):

| | n | small ask lands | bold lands | pays tag | knocked under | walked |
|---|---|---|---|---|---|---|
| **Before**, all | 1,443 | 78% (9% walked) | 53% | 2% | 29% | 16% (4% with no warning) |
| deep purse tell | 485 | 100% | 100% | 0% | 0% | 0% |
| tight purse tell | 223 | 4% | 0% | 4% | 61% | 36% |
| neither deep nor tight | 735 | 86% | 39% | 3% | 38% | 20% |
| **After**, all | 1,726 | 73% (none walked) | 57% | 24% | 9% | 10% (all warned) |
| deep purse tell | 598 | 96% | 91% | 7% | 2% | 0% |
| tight purse tell | 279 | 24% | 10% | 41% | 16% | 34% |
| neither deep nor tight | 849 | 73% | 49% | 30% | 11% | 9% |

By world, after (small ask / bold on deep / neither / tight): week 1 63% / 88% / 46% / 8% (n 326); week 4 83% / 89% /
56% / 17% (n 357); week 6 75% / 92% / 47% / 14% (n 525); brand-new merchants 70% / 92% / 48% / 4% (n 518). The week-1
tags are 8 and 9 coppers, where "a little more" is one copper (11 to 12%). A knock is 6 to 12% under the tag (before:
18 to 33%). The bold ask was the best of the three choices on 57% of customers and the worst on 19% (before: 53% and
35%). `tests/test_pushfix.py` pins these as ranges over a seeded sample.

**The tag band.** Pip's tag for a good is worked out for a normally stocked shelf: each earlier rush counts as the
merchant's usual shelf of the good, never under 8 units (`shops.NORMAL_SHELF`), so a day with 3 units out no longer
makes the third-keenest purse of the week tomorrow's tag. It is then held between what stalls sold at as the day
opened and 1.6 times that (with no stall selling, what the Market paid and 1.6 times the shoppers' going price), so no
order placed during the day, anyone's, moves anyone's tag. The basis line says so when the band set the number
("That points to 408, but Pip keeps the tag within 1.6 times what stalls sold at this morning (214): 343.", a
week-4 baker on the seed).. Nothing is stored:
every read recomputes, so the seeded worlds needed no rebuild. The crate ships at the same number.

| Same seed, 105 (merchant, good) tags | before | after |
|---|---|---|
| Outside [stalls, 1.6 x stalls] as the day opened | 24 | 0 |
| Outside the same band on the live board (it moved after the open) | 34 | 26 |
| Week-4 garments (stalls opened at 200, now 168) | 351, 306 | 294, 300 |
| Week-4 bread (stalls opened at 214, now 230) | 518, 430 | 229, 343 |
| Week-4 openings at Pip's tag where the customer walked | 582 of 1,046 | 399 of 1,005 |
