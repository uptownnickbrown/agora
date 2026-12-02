# Stage 5: something to want, something to risk

Two rounds of playtests on the Stage 4 build agree. The shop rush is the best minute in the game and the finale is
now an event. Three things still cap "would you come back tomorrow" at 6 to 7.5 out of 10:

1. **Money runs out of purpose by week 4 or 5.** Real players earn two to three times what the bot simulation
   assumed. A week-4 tester took 5,794 coppers in one day from three rushes; a tycoon rush takes 4,643; rent is 35 to
   80 a night. Every kit piece is affordable within days, the ladder is gated by spots and rank rather than coins,
   several rungs are recolours with the same perk, and a rich player reads "Collection complete. The kit maker has
   nothing left to sell you."
2. **The Auction Ring and the Caravan play for pocket change.** A cart is worth 10 to 50 coppers to someone whose
   rush takes 1,200+, and it is over in about seven seconds.
3. **Some things repeat or ring false.** Customer lines and faces repeat by the third rush; bell tokens arrive when
   there is nothing to sell; the errand chest pays a rounding error; perks that add seconds to the rush clock do
   nothing because the rush ends when the customers run out.

This stage fixes those at the root. Everything here is owner direction, on top of the playtest findings.
Project rules still hold: coins and effort are integers that move only through `services/common.py` helpers with an
event; mutating routes are POST and take the locks in `services/locking.py`; a GET never writes; seeded randomness
uses the world secret; every model call keeps its canned fallback; student copy is warm and plain with no em-dash
chains; no emoji as icons.

The economy builder writes the contract for everything below, with example JSON, to
`STAGE5_API.md` **within its first 25 minutes, before building**, so the frontend builders can
build against it. Frontend builders: read that file (if it is not there yet, do your other findings first and check
again), build against the documented shapes with a small mock, and keep the screen honest when a field is absent.

## A. Calibrate on real play (economy)

- Add a **skilled player** to `backend/sim/income.py`: tags at the reveal's sweet spot, pushes on deep-purse tells,
  takes upsells, uses bell tokens when stocked, runs the free rush every day. Report its daily takings and purse by
  week beside the existing engaged, top and casual curves. The testers' real numbers above are the target it must
  reproduce to within about 25%.
- Acceptance for the whole stage, measured with that sim and the seeded worlds: from day 8 to day 49 a skilled
  player always has **at least two things they want and cannot yet afford**, and at least one thing within two days'
  reach. Record before and after in `BALANCE.md` (new section 10).
- Do not make the rush pay less. The rush is the star. Scale what money buys.

## B. Things to want (economy + shop, guild, shell frontends)

**B1. Rent as a lease share.** Rent becomes a fixed part plus a share of the previous day's shop takings (rush plus
overnight): Stall 10 flat; Fine Front 35 + 4%; Grand Front 80 + 8% (tune with the sim). The dawn till shows the sum
("Rent: 80 + 8% of 2,329 = 266"). `GET /shop/front` shows, for each front, what rent would have been on the
player's last three days, so choosing a front is a real fixed-versus-variable decision. Still never below zero,
still skipped for a shuttered shop.

**B2. Grades on kit pieces.** Every piece that is for sale can be raised twice: Plain, then **Fine** (costs 2 times
the piece's price), then **Gilded** (5 times). A grade is kept when the piece is swapped out. Each grade adds to the
piece's own perk (about +50% and +100% of its base effect, with the matching perk caps raised by a quarter so the
last grades still count) and is drawn on the piece (the API sends `grade` 0, 1 or 2; the shop draws a brass or gilt
trim and a small mark on the ladder; no new paintings are needed). A full gilded shop costs well over 100,000
coppers: nobody finishes, everybody has a next rung.

**B3. Spots for coins.** Up to two extra dressing spots can be bought with coppers (about 2,000 and 5,000) on top of
the ones a front and a rank give, inside the ten spots the art supports. With a free spot, a recolour is an addition,
not a swap.

**B4. The Patrons' Wall.** An open-ended, public way to turn coppers into standing:
- A player endows town fixtures in rising tiers: a street lamp (1,200), a bench (2,500), a well (5,000), the market
  clock's upkeep (9,000), a statue (15,000), then "add to your stone" in steps of 1,000 without limit.
- Every endowment is permanent, named after the shop ("The Rosy Loaf Bench") and public: a Patrons room in the
  Guild Hall with a wall of brass plaques and a ranking by total endowed; the top giver holds the title **First
  Patron**, which changes hands; a line in the Crier when a tier is taken or the title moves; a plaque line on the
  player's shop on Shop Row and on their profile.
- Endowing pays renown (about 1 per 100 coppers) so a rich player can buy their way toward prestige stars and the
  Trophy Shelf, which testers found out of reach. It pays no Market Wars points and no rush perk: it is a status
  good, and Pip can say so.
- New service `services/patron.py`, routes `GET /patrons`, `POST /patrons/endow {tier | coins}`, a dawn line, a
  Crier item, an honour or two. A migration is fine; chain it from the single head.

**B5. A reason to hold a bell token.** A token rung with bare shelves brings a **consignment crate**: a named
supplier leaves a crate of a good the player usually sells, at wholesale, settled from the till at the end of that
rush (unsold units go back). A token earned at the cap turns into effort or renown instead of nothing.

**B6. The errand chest is a choice.** `GET /errands` sends `chest.offer`: three labelled crates of three different
kinds (coppers, effort, renown, a stock crate, sometimes a kit piece or a fish), amounts hidden. The coin crate is
sized near a quarter of that player's average rush. The shell already draws labelled crates when the field exists.

**B7. Seconds that count.** Perks that add time or patience to the rush must bind: spread arrivals across the whole
clock, and let each +5 seconds bring a closing-time customer (inside the seating the town's faces allow). Remove or
re-word any perk that still cannot bind.

**B8. Late-term works.** A works bought in weeks 6 and 7 shows what it returns before the term ends; add a scrap
value at the final bell or one cheap seasonal works that pays back in three or four nights. Run buildings in chain
order at the close (`production.run_daily_production` has no ORDER BY today).

## C. Something to risk (economy + guild frontend)

**C1. Auction Ring.** Size each cart so its value is about 20 to 35% of the ringer's average rush over their last
three days (with a floor by rank). Merchants and Magnates see rare-goods carts. Every cart has at least two rivals
(townsfolk when no classmate is in the lane) with hidden trigger prices and enough appetite to empty it, so waiting
can lose the whole cart. A cart lasts long enough to read a tell and decide (testers: about seven seconds is too
short; aim for 15 to 25). Stars only for beating a rival to it or beating the Market. Once a week the Crier announces
a **prize cart**: one kit piece at Fine grade or a trophy that only the Ring sells that week.

**C2. Caravan.** Visitors deal in goods from the player's own chain, in lots worth about 20 to 35% of an average
rush. They anchor on today's price inside the town band, never yesterday's close (a tester made free money after a
crash). Most visitors leave room past the first acceptable number. Once a week a **grand order** arrives (for
example 20 garments by tomorrow's close) with real money and a visible deadline.

## D. Fresh faces and first minutes (economy + shop frontend)

- Wire the eight new townsfolk from art pass 3 as rush personas (`frontend/public/assets/folk/new_folk.json` has
  names, temperaments and sample lines; `ASSETS.md` "Art pass 3" has the paths). No face twice in one rush.
- Give each named regular two or three lines only they say, and one line per rush that notices something the player
  did (the shop's name, a new piece, a new front, a grade, a patron's plaque). A persona keeps one purse character
  per good from day to day, and the type chip never contradicts the tell.
- The grand opening does not run the 60-second clock while a coached customer waits (send `customer.hold_clock` and
  add the held seconds back); a timed-out grand opening is never "counted" as zero. Its question is a plain
  decision-recall shape. `sensible_tag` and `GET /shop/pays` `suggest` reflect the friendlier first-day crowd.
- A too-dear tag offers a real rescue: on a walk that is not a bare shelf, list `lower` in `customer.actions`
  (`POST /shop/rush/act {action: "lower", price}` saves the new tag and re-decides this customer).
- One tag recommendation per shelf, from one function, shown the same on the shelf sheet, the pre-open check and
  the reveal, computed for the units actually on the shelf.

## E. One price of record, and the lesson in the video (general backend + instructor console)

- **One price of record.** Testers found five different "prices" for one good across screens. Add the day price
  that forecasts are judged on to `GET /market/board` (`day_price`, `day_price_yesterday`), the Crier's market
  report and the dawn movers, and use one helper for "what the Market pays right now" everywhere a screen quotes it.
- **A lesson that lands the same day.** The owner's recorded video line is: "One click on Wednesday starts a drought
  and caps the price of bread. By nightfall the shelves are empty and your students have a shortage to argue about."
  Add a fifth one-click lesson, "Shortage by nightfall": the drought and the bread ceiling both take effect at once
  (the ceiling at the pre-drought price), so that day's market shows unfilled demand and that night's close records
  the shortage; the repeal follows three days later. The preview must state exactly that. Keep the existing four.
  Test it end to end on a seeded week-3 world and confirm the Dashboard and the Feed show the shortage that night.
- The Monday Brief email says the CSV "imports directly into most LMS gradebooks". That is not verified: say
  "exports as a CSV for your LMS gradebook". The heatmap side panel still says "Pip's Study"; it is Pip's Roost and
  the Ledger of Seals.

## Who owns what in this round

- **fix-economy** (server): `backend/app/template.py`, `backend/app/services/{shopkit,shopfront,rush,rushfolk,
  rush_questions,errands,ring,caravan,caravan_lines,renown,stats,close,dawn,production,devkit,demo_seed,shops,
  fun}.py`, new `services/patron.py`, `backend/app/api/{shop,ring,fun,game,dev}.py` plus a new patrons router,
  `backend/app/models.py` and migrations, `backend/sim/**`, `backend/scripts/seed_midcourse.py`, `backend/tests/bots.py`
  and tests for the above. Sections A, B, C, D.
- **fix-backend** (server): everything else under `backend/` (pedagogy, forecast, crier, digest, interventions,
  roster, tournament, project, honours, market, instructor and tutor routes) and `frontend/src/instructor.tsx`.
  Section E and the instructor and pedagogy findings. If it needs a line in one of the economy builder's files it
  asks its owner; the economy builder does the same in reverse (`main.py` router registration: economy adds its own
  line, nothing else).
- **fix-shop**: B1 (front comparison), B2, B3, B5, B7, D on the client. **fix-guild**: B4 (Patrons room), C1, C2.
  **fix-shell**: B1 (dawn till line), B4 (plaque on the profile, a town marker if it reads well), B6, dawn and Crier
  lines for the new events. Other areas: their own findings only.
