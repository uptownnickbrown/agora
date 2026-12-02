# Agora — Founding Decisions (ADR-000)

Decisions resolved in the founding design interview (2026-06-11), covering every open
question in spec §14. Each entry is binding until explicitly revisited; changes get a new
dated entry, not an edit.

## 1. Stack & hosting
- **Backend:** Python 3.11, FastAPI + SQLAlchemy 2.0 + Alembic, Pydantic v2 schemas.
  The OpenAPI schema is the contract: the frontend consumes a generated typed client.
- **Workers:** ARQ (Redis-backed) for per-World tick jobs (daily close, fast tick).
- **Frontend:** React + Vite + TypeScript SPA. PixiJS later where juice demands it.
- **Data:** PostgreSQL (single source of truth), Redis (cache/queues/pub-sub).
- **Deploy:** Dockerized services (api, worker, frontend) on Railway, with Railway
  Postgres + Redis. docker-compose for local dev.
- Rationale: author preference for Python + containers; matching-engine throughput at
  v1 scale (tens of orders/sec peak) is nowhere near Python's limits; the LLM/pedagogy
  tooling ecosystem favors Python.

## 2. Auth
- **Roll our own.** Magic-link email login as the primary flow, optional password
  (argon2), join-by-code enrollment, server-side sessions in Postgres.
- No managed auth provider: per-MAU pricing scales badly across churned semester
  cohorts and adds a subprocessor to institutional security reviews.
- No `.edu` restriction; the join code is the enrollment gate.
- Dual-enrollment minors: students are 13+, so COPPA does not apply; FERPA-mindset
  data handling (no assessment data visible to peers, export/delete per user) from day one.
- LTI 1.3 is a fast-follow; the identity model must accommodate an LTI identity source later.

## 3. Market institution (Phase 0)
- **Full continuous double auction from Phase 0.** No daily call-auction simplification —
  it would test the wrong product (the fun proof depends on live fills and moving charts).
- Limit + market orders, partial fills, price-time priority, order expiry ≤ 48h,
  all matching server-side in a transaction. Trade price = resting order's price.
- Money is integer **coppers** everywhere. No floats in economic state.

## 4. Labor (Week 4)
- **NPC workers only in v1.** Hiring NPC labor at a posted wage delivers the pedagogy
  (variable input, diminishing marginal returns, wage = marginal cost).
- Student-to-student effort contracting is deferred to v2 as an instructor-togglable
  module (collusion/integrity surface too large for v1 detectors).

## 5. Student-to-student communication
- **Structured only:** direct trade offers, compact proposals with formal terms (Week 7),
  canned emotes. No free-text chat in v1 → no moderation burden.
- Accepted trade-off: cartel negotiation happens off-platform (class Discord); our
  detectors see resulting behavior, not the talk. The trade-offer entity carries an
  optional message field in the schema, disabled in v1, so per-World chat can be enabled
  later without migration.

## 6. Teams
- **Light affiliation from Week 1, no shared economy.** Cosmetic houses (banner, name,
  house leaderboard that sums individual scores) for social glue. No shared assets,
  treasury, or production until the Week 7 tournament, where houses become the
  tournament teams.
- Schema: `Team` table + nullable `Player.team_id` from day one.
- Rationale: Weeks 1–6 phenomena (comparative advantage, monopoly, fishery collapse)
  require individual incentives; the fishery only collapses if self-interest is individual.

## 7. Tutor LLM mix & budget
- **Haiku 4.5** (`claude-haiku-4-5`): nudge eligibility/classification, canned-content selection.
- **Sonnet 4.6** (`claude-sonnet-4-6`): Professor Pip tutoring conversations + rubric
  grading of short free responses.
- **Opus 4.8** (`claude-opus-4-8`): weekly lecture playbook generation and epilogue
  "Your Economic Story" recaps (low volume, instructor/keepsake quality).
- Aggressive prompt caching on Pip's system prompt + week LO context (stable prefix
  first, volatile student state after the last cache breakpoint).
- **Budget: $50–100/month per 50-student World** (~$1–2/student/month) at spec'd usage.
  Per-World daily token ceilings with graceful degradation to canned content.
- Superseded by #26.

## 8. Real-time transport
- **WebSockets from day 1** (order-book diffs, trade tape, price ticker, notifications),
  fanned out via Redis pub/sub. Order placement remains plain HTTP POST.

## 9. Daily puzzle
- **Procedural templates + authored ramp.** 3–4 puzzle templates (mystery-price
  deduction first; shift-the-curve and arbitrage-route later) with procedural parameter
  generation and a difficulty validator, seeded per World-day so the whole class gets
  the same puzzle. First ~14 puzzles hand-authored as the tutorial ramp and quality bar.

## 10. Cosmetics economy
- **Hybrid.** Prestige cosmetics (titles, trophies, mastery-tier merchant outfits) are
  earned-only and visibly so. A coin-priced **Luxury Boutique** sells purely decorative
  shop bling — deliberately doubling as (a) the economy's coin sink for inflation
  control and (b) a live luxury/elastic-demand laboratory (Week 3). The two registries
  are visually distinct: learned players look accomplished, rich players look rich.
- Superseded in part by #18 (pieces bought with coins now carry perks).

## 11. Trade tape identity
- **Anonymous live, named in the Crier.** The live order book and trade tape are
  anonymized; the Crier's daily market report names big movers narratively
  ("House Tanaka took 60% of today's iron"). Drama is curated at the daily-close rhythm,
  making the Crier appointment reading. Instructor dashboard always sees full named data.
- Superseded by #16.

## 12. Tiny classes (<15 students)
- **NPC liquidity auto-scales with roster size; no hard minimum.** Below ~12 students
  the instructor sees a soft "thin world" warning that some phenomena (fishery collapse,
  cartel formation) will be NPC-assisted rather than emergent. Week 6/7 event scripts
  carry NPC-participation fallbacks so story beats still land.

## 13. Mobile
- **Responsive web, phone-first** (every screen passes the 30-second dining-hall test),
  installable **PWA** + web push for daily-close/Crier/streak notifications.
  One-time in-app add-to-home-screen prompt (iOS web push requires it). No app stores in v1.

## 14. Name
- Keep **"Agora"** as the working title. Known collision risk (Agora.io et al.) —
  trademark check is a Phase 3 gate before any external pilot. No brand-critical
  identifiers in code (package names stay neutral).

## 15. Economic coherence (spec §14 item 15)
- **The headless sim harness is built first** (this commit): a pure-Python deterministic
  economy engine (`backend/app/engine/`) driven by scripted student bots and NPC
  schedule traders (`backend/sim/`), fast-forwarding multi-week scenarios.
- Phase-0 gate: the harness must demonstrate, with ~30 bot students,
  (a) **Festival Rush** — announced demand shock → price spike → lagged supply
  response → post-festival glut; and
  (b) **Bread Decree** — drought supply shock → price spike → price ceiling →
  visible shortage (unfilled demand, seller withdrawal).
  Both are asserted in `backend/tests/test_scenarios.py` and runnable via
  `python -m sim.run`.

## Architecture invariants (restated from spec, now binding)
- Authoritative modular monolith; every economically meaningful action is an immutable
  row in an append-only `econ_events` log (event-sourcing-lite); normalized tables are
  a projection.
- Hard multi-tenancy: every World-scoped row carries `world_id`; all queries filter by
  it; Postgres RLS planned.
- All economy logic consumes World-local logical time (per-World clock).
- The simulation engine is pure and DB-free; the server wraps it. The same engine code
  runs in production and in the harness.

## 16. A town of named stalls and buyers in front of the order book (2026-11-30)
- **Problem:** the core trading mechanic (set a price, transact) was confusing and un-fun.
  Every verb was a number field plus a toast, classmates were invisible, and the market was
  dead: about 2 units traded per student per day, books one-sided 70-80% of the time, and a
  new student usually could not sell their starting goods.
- **Decision:** the matching engine is unchanged (continuous double auction, escrow,
  price-time priority). Students see it as a Market board (every good as a card with its
  going price, change and sparkline) and, per good, a bazaar lane: sellers are stalls
  cheapest first, buyers stand in a queue keenest first, and every order has an owner a
  student can read, a classmate by name and portrait or a named townsperson. One control
  replaces market-versus-limit, and the default is the best instant deal. Bid, ask, limit
  and order book never appear in student copy.
- **Reason:** "people, not tables" and "show the class to itself" are pillars of the rebuild,
  and this layout won a four-prototype bake-off. Supersedes #11.

## 17. Townsfolk as a steady flow of demand and supply (2026-11-30)
- **Problem:** v1 posted NPC orders once a day in six chunks from one NPC on both sides, so
  books were one-sided most of the day, the NPC ladder rested crossed (free arbitrage), and
  v1's fast tick re-posted the whole day on every call.
- **Decision:** two agents per good, Townsfolk who only buy and Caravans who only sell, each
  a constant-elasticity curve expressed as a flow per world day and scaled with class size.
  Each curve is cut into a long-tailed price ladder with a scrap-price pedlar at the bottom,
  so "sell now" never dead-ends. Ticks are a function of elapsed time: the worker's fast tick,
  a rate-limited pulse from any open market screen (at most once a minute per world) and a
  top-up at the daily close. Scripted events shift the curves.
- **Reason:** the economy audit's sim measured units traded per student per day going from
  2.4 to about 28, two-sided books from 29% to 100%, "sell now" fills from 33% to about 88%,
  and students who sell in their first session from 35% to about 84%, with coin growth
  bounded. Prices still emerge from real behaviour in the double auction. #12 stands.

## 18. The shop rush is the core loop, and its reveal is the demand-curve lesson (2026-11-30)
- **Problem:** the fun (a built-out, decorated, powered-up shop) was buried behind weeks of
  play, and the one verb with theatre had no economic point.
- **Decision:** every student keeps a shop on Shop Row with shelves and price tags. Opening it
  starts a rush of about a minute: named townsfolk with hidden budgets walk in one at a time
  and buy, haggle, cite a rival's tag or walk out. When the bell rings, a reveal plots every
  customer's hidden budget (the student's own demand curve) against the tag charged and the
  tag that would have earned most, and Pip asks one question built from those numbers. The
  server deals the customers from a seed, validates each action and settles each sale through
  the ledger. Each good has a finite daily pool of townsfolk shared by every shop, and stock
  left on the shelf sells overnight to what is left, cheaper shops first. Kit pieces are
  visible on the shopfront and each carries a small perk. After the first playtests (stage 4):
  a decision on every customer (ring it up, push for more against readable tells, two for a
  little less), regulars who remember, a coached grand opening, bell tokens for extra rushes,
  and a retail premium so a rush at a sensible tag pays better than selling at the Market.
- **Reason:** the fun verb, the profitable verb and the learning verb should be the same verb,
  and every loop should be decide, commit, reveal. Five playtesters independently called the
  rush and its reveal the best thing in the game. Pushing and upselling are price
  discrimination and consumer surplus, played.

## 19. Renown and ranks, separate from grades (2026-11-30)
- **Problem:** students needed visible progress and an identity, and grades must never reward
  wealth (spec principle 6).
- **Decision:** renown is game-only experience earned from play. It climbs six ranks
  (Peddler, Hawker, Shopkeeper, Trader, Merchant, Magnate) that open dressing spots, a second
  rush, Ring carts and caravan visitors. It is never a grade input: `pedagogy/grades.py` never
  reads it. Balance v3 set the floors at 0, 80, 250, 600, 1,200 and 2,400; measured play left
  Magnate past the final bell for every simulated player, so the floors are now 0, 80, 250, 600,
  950 and 1,500 (the top of the class reaches Magnate around day 35), with a prestige star every
  250 renown after that.
- **Reason:** the earlier ladder (100 to 3,000) put Magnate past the end of term for all but a
  perfect player, and renown has to keep meaning something after the top rank.

## 20. A playtest kit that fails closed (2026-11-30, hardened 2026-12-01)
- **Problem:** the deep fun could not be seen without weeks of clicking.
- **Decision:** dev-only endpoints (grant coins, effort, goods, renown or cosmetics, apply a
  progression preset, close N days, tick the market, jump the week, trigger any moment), a
  dev drawer in the game shell, and a `/?lab` gallery that mounts every screen and moment on
  fixtures. Seeds and the demo visitor land in a lived-in mid-course life. Since 2026-12-01
  `AGORA_ENV` defaults to `prod`, and the kit mounts only with `AGORA_DEV_TOOLS=true` and an
  environment of `dev` or `test`. The shell draws the drawer only when the kit is mounted.
- **Reason:** the adversarial review found that `env` defaulted to `dev`, so a deploy that
  forgot `AGORA_ENV` mounted routes that mint coins and close days. Two explicit switches make
  the safe state the default.

## 21. One per-world gate for every mutating transaction (2026-12-01)
- **Problem:** the adversarial review confirmed deadlocks and stale-row writes on Postgres. The
  nightly close lost deadlocks to ordinary student requests and skipped a day, the market tick
  took its locks in the reverse order of every request, the close settled expiring orders
  from stale rows (a fill in flight was paid and refunded), and Pip chat held its transaction
  open across the model call.
- **Decision:** each world has one transaction-scoped advisory lock, always the first lock a
  transaction takes. An ordinary student request takes it shared and writes only its own
  player's rows. Anything that writes another player's rows or the world (orders, Shop Row
  buys, Ring carts, the tick, the close, instructor mutations, `/dev`) takes it exclusive. No
  transaction upgrades from shared to exclusive, and none holds the gate across a model call.
  The worker retries a failed close or tick. On SQLite every helper is a no-op. An opt-in
  Postgres suite (`backend/tests/pg/`) covers the concurrency cases.
- **Reason:** taking the gate before any row lock makes deadlocks between gated transactions
  impossible, and an exclusive writer acts on fresh rows because nothing else that mutates the
  world is in flight.

## 22. Mastery evidence from play, beside tutor checks (2026-12-01)
- **Problem:** learning arrived as a quiz that opened itself at the door, and in v1 the right
  answer was the first option 78% of the time.
- **Decision:** Pip never auto-opens a quiz. Evidence comes from three sources through one sink
  (`pedagogy/evidence.py`): the daily check and practice, the question Pip asks after a rush,
  and Call It, a daily forecast about the real market with a confidence stake from a weekly
  pouch of feathers. Evidence that can be partly luck (a forecast's outcome) counts less than
  a deliberate answer. Multiple-choice options are shuffled per student. Forecasts resolve
  against the day price (a volume-weighted price held inside the town's ladder band), and a
  post-rush question is asked only when the rush's data can support it.
- **Reason:** learning is calling your shot on your own numbers. One sink keeps the gradebook,
  heatmap, playbook and digest working, and a forecast judged on the raw last print let one
  late wash trade decide the result for the whole class.

## 23. Feedback on the specific wrong option (2026-12-01)
- **Problem:** in 123 of 147 multiple-choice items the correct option was the longest, so
  "pick the longest" beat honest guessing by a wide margin, and a wrong answer got the same
  explanation whatever was picked.
- **Decision:** a content pass so option length carries no signal, pinned by a test that fails
  if always picking the longest option scores more than 35%. Each distractor is a named
  misconception with its own note (`why_wrong`): why it tempts and the idea that fixes it,
  never the right option. Feedback leads with that note. A student who thinks a practice item
  marked a defensible answer wrong can appeal it through the refine loop.
- **Reason:** feedback on the mistake the student actually made is the useful part of a check,
  and an item that can be gamed by length measures nothing.

## 24. Balance by measured income: balance v3 (2026-12-01)
- **Problem:** money stopped mattering by mid-course: week-4 purses of 14,000-18,000 against a
  dearest kit piece of 2,500.
- **Decision:** measure first. `backend/sim/income.py` plays a class through the real service
  layer (stocking, a daily rush, overnight retail, the Market, works, errands) and gives an
  income curve by week for casual, engaged and top students: about 300 coppers a day in
  week 1 and 600 to 700 from week 2, about 1,100 for a top student. Every price and reward is
  set against that curve: a price ladder for the whole shop kit with earned prestige pieces
  kept earned, fronts as milestones with a nightly rent, works with an honest payback, rewards
  scaled by week, and the lighthouse fund as a class-wide sink. Net worth counts the shop and
  works at what was paid for them.
- **Reason:** at every point in the term an engaged student should have one or two tempting
  things within a few days' income and something one to two weeks away, and dressing the shop
  should never drop a student down the board. Numbers and reasoning: `docs/design/BALANCE.md`.

## 25. The finale: a class public good plus a house tournament (2026-12-01)
- **Problem:** the week-7 finale had no rules, and the course needed a late-game coin sink and
  a lived case for the public-goods objective.
- **Decision:** the lighthouse fund opens in week 5. Anyone may give, nobody has to,
  contributions are public by name, and if the fund reaches its target (400 coppers per
  enrolled merchant) by the deadline every shop gets a bigger harbour, more effort each dawn
  and more walk-ins for the rest of term. A fund that falls short refunds every copper, and on
  the last day the Guild matches gifts up to a quarter of the target. The Market Wars run for
  four days in week 7: houses score from what members do (renown earned, rush stars, errands,
  forecasts called right, fish put back), each source capped per merchant per day, with a
  seeded daily house objective and scores scaled by house size. Coppers never score. The
  champion house gets a banner and a title, and three individual honours are named.
- **Reason:** a voluntary public good gives the class a natural free-rider problem with real
  money in it. Scoring from play rather than wealth keeps the race open to every student, and
  the match exists because seeded classes kept falling a few coppers short.

## 26. Current Claude models with a spend cap in money (2026-12-01)
- **Problem:** the app still called the 4.x models, the daily ceiling was 60,000 tokens (about
  $0.25-0.50 on Sonnet 4.6) so a busy class mostly got canned replies, and the new models'
  default thinking would have silently pushed short calls to their canned fallback.
- **Decision:** Haiku 5.5 (`claude-haiku-5-5`) grades written answers and writes the Crier
  polish and caravan lines. Sonnet 5.5 (`claude-sonnet-5-5`) runs Pip's chat, refine and
  appeal, and generated questions. Opus 5.5 (`claude-opus-5-5`) writes the playbook. Every call
  goes through `pedagogy/llm.ask` with a per-route profile (model, effort, thinking, tokens,
  timeout), and a refusal, a cut-off or an empty reply falls back to canned output like a
  missing key. The per-world daily cap is in cents (`AGORA_LLM_DAILY_BUDGET_CENTS`, default
  400), each call priced from its model and usage, with a per-world override in
  `World.config`.
- **Reason:** the measured busy day for 40 students is about $3.60, so $4 covers it with some
  headroom and caps a runaway day. Supersedes #7.

## 27. One-click lessons for the instructor (2026-12-01)
- **Problem:** teaching a price ceiling meant finding and timing several interventions by hand,
  against a target of under half an hour of instructor time a week.
- **Decision:** the console offers one-click lessons that bundle related interventions with a
  preview of exactly what will happen and when: a price ceiling that binds (drought, then the
  bread ceiling, then repeal), a price floor that binds, a per-unit tax and who bears it, and
  the commons (closure, then a quota). On 2026-12-02 a fifth, "Shortage by nightfall", started
  the drought and the bread ceiling at the same moment, so the shortage shows in that day's
  market and that night's close. The console opens on a "This week" card that itemises the
  half hour.
- **Reason:** the instructor is a low-touch god (spec §10), and the lesson's promise has to be
  literally true: the recorded tour says one click starts a drought and caps the price of
  bread, and by nightfall the shelves are empty.

## 28. Balance by real play: Stage 5 (2026-12-02)
- **Problem:** playtests showed real players earning two to three times what the bot sim
  assumed. By week 4 or 5 every kit piece was affordable within days, a rich player read that
  the kit maker had nothing left to sell, Ring carts and Caravan deals played for pocket
  change, bell tokens arrived with nothing to sell, and the errand chest paid a rounding error.
- **Decision:** add a skilled player to the income sim, calibrated to the testers' numbers,
  and accept the stage only if from day 8 to day 49 a skilled player always has at least two
  things they want and cannot yet afford and at least one within two days' reach. The rush
  does not pay less. Money buys more: rent becomes a fixed part plus a share of the day's shop
  takings (10 flat, 35 + 4%, 80 + 8% by front), every bought kit piece can be raised to Fine
  (twice its price) and Gilded (five times), two extra dressing spots can be bought (2,000 and
  5,000), and the Patrons' Wall takes public endowments (a street lamp at 1,200 up to a statue
  at 15,000, then the stone in steps of 1,000) named after the shop, with renown for giving and
  the title First Patron for the largest giver. Stakes are sized to the player: a Ring cart or
  a Caravan lot is worth 20 to 35% of the player's average rush over their last three days
  (a cart has a floor by rank and rivals who can take the lot), with a weekly prize cart at
  the Ring and a weekly grand order at the Caravan. A bell token rung with bare shelves brings a consignment crate, and the chest offers
  three labelled crates.
- **Reason:** scale what money buys, not what the rush pays, because the rush is the star.
  The Patrons' Wall is a status good with no Wars points and no rush perk. On the final code
  the days failing the acceptance test fell from 23 of 84 to 0 (`docs/design/BALANCE.md`,
  section 10).
