# Agora

A multiplayer economic simulation that teaches introductory microeconomics by
making students live inside a working economy. A class of 20–80 students
inhabits a fantasy-flavored market town for seven weeks: running a shop on
Shop Row, gathering, crafting, trading on live order-book markets, building
works, fishing a doomed commons — while every mechanic IS a syllabus concept,
Professor Pip (an LLM-backed tutor pigeon) weaves assessment into play, and
the instructor runs the world from a low-touch console.

- **Spec:** [docs/SPEC.md](docs/SPEC.md)
- **Founding decisions:** [docs/DECISIONS.md](docs/DECISIONS.md)
- **Design references for the rebuild:** [docs/design/](docs/design/README.md)
- **Art pipeline:** [docs/ASSET_WISHLIST.md](docs/ASSET_WISHLIST.md)
- **Licensing/attribution:** [docs/ATTRIBUTION.md](docs/ATTRIBUTION.md)

## What's built

The town is a painted hub with ten places: Market Square, Your Shop, Workshop
& Fields, The Docks, The Auction Ring, Pip's Roost, The Crier, the Guild Hall,
The Tavern and the Caravan Camp. A day opens with a dawn report of what
happened overnight and ends with three errands and a chest.

**Simulation layer** — continuous double-auction order books per good
(price-time priority, partial fills, escrow), drawn for students as a Market
board and a bazaar lane of named stalls and buyers. Townsfolk (buyers) and
caravans (sellers) supply a steady flow of demand and supply on long-tailed
price ladders that scale with class size and tick every few minutes, so the
market moves during a session and "sell now" always finds a buyer. Production
works (3 tiers, upkeep, hired workers with diminishing returns, run in chain
order at the close), gathering with aptitudes, hand-craft recipes, meals that
turn bread and fish into effort. **Your Shop:** shelves with price tags, the
Shop Rush (a minute of named townsfolk with hidden budgets, each one a
decision: ring it up, push for more, offer two for less), the reveal of the
demand curve those customers drew, overnight retail to a shared daily pool of
shoppers, Shop Row, a kit of painted pieces with perks and Plain, Fine and
Gilded grades, fronts with rent as a fixed part plus a share of takings, and
bell tokens for extra rushes. The **Auction Ring** runs live carts on a
falling or rising clock through the real order book, with rivals and a weekly
prize cart. The **Caravan** is a haggle with a visitor who has a hidden limit,
plus a weekly grand order. Smog externalities + scrubbers, a fishery commons
at the Docks, Crown licences via sealed-bid auctions, compacts with zero
enforcement, soft bankruptcy via Guild loans, the class lighthouse fund (a
voluntary public good), the Patrons' Wall of public endowments, and a daily
market close with the Agora Crier's daily edition.

**Pedagogy layer** — 30 learning objectives adapted from OpenStax Ch. 2–13
and a 172-item question bank (148 multiple choice and 24 written, with options
shuffled per student, feedback on the specific wrong option, LLM-graded
written answers with keyword fallback and an appeal path). Mastery evidence
comes from tutor checks, the question Pip asks after each rush, and Call It
(a daily forecast with a weekly pouch of feathers to stake), all through one
recency-weighted sink shown to students as the Ledger of Seals. Professor Pip
chat (Sonnet 5.5, prompt-cached, spend-capped, canned degradation), moment
detection (price spikes and crashes, concentration, shortages, seller
withdrawal, cartel parallel pricing, commons depletion, smog, disengagement),
diegetic interventions (16 kinds, previewable, schedulable) and five one-click
lessons, a "This week" card, lecture playbook generator (Opus 5.5 polish
optional), Monday Brief email, gradebook (participation + mastery, CSV),
mastery heatmap, an optional class roster, and the epilogue "Your Economic
Story" recap.

**Fun layer** — renown and six ranks (Peddler to Magnate, then prestige
stars) that open dressing spots, rushes and carts and never count toward a
grade. Common Threads, the Tavern's daily word puzzle. Fishing at the Docks
(two waters, keep or release, a catch book). The Traveling Merchant
comparative-advantage onboarding. Honours, trophies, cheers on classmates'
shops, houses, and painted art, sound and haptics throughout.

**The seven-week arc** ships as scripted world beats: Lantern Festival demand
shock (wk2), drought + Bread Decree price ceiling + repeal (wk3), Charter
Choice demand swing (wk4), two glowdye licence auctions (wk5), the lighthouse
fund (wk5–6), Gray Skies smog + soot levy + fishery quota (wk6), and the
Market Wars house tournament (wk7). A prize cart rolls into the Auction Ring
each week from week 2.

## Tests (857, all green)

```bash
cd backend
python3.11 -m venv .venv && .venv/bin/pip install -e ".[dev]" aiosqlite anyio
.venv/bin/python -m pytest                          # everything (~2.5 min)
.venv/bin/python -m pytest tests/test_semester.py   # the FULL SEMESTER
AGORA_TEST_PG_URL=postgresql+asyncpg://user:pw@host/db \
  .venv/bin/python -m pytest tests/pg               # opt-in Postgres concurrency suite (28)
```

`test_semester.py` is the crown jewel: 12 scripted bot students (traders,
producers, anglers, license tycoons, cartelists) play all 49 days through the
real service layer, and the test asserts every week's promised phenomenon
actually emerges — festival spike, decree shortage and repeal recovery,
monopoly margins compressed by entry, fishery decline and post-quota recovery,
smog, cartel detection, tournament, and grading artifacts built from real data.

The pure-engine harness (`backend/sim/`) remains the balance laboratory:

```bash
.venv/bin/python -m sim.run                 # day-by-day tables for all scenarios
.venv/bin/python -m sim.income --n 24       # income curves by kind of student
```

## Run it

```bash
docker compose up --build
# app  -> http://localhost:5173   (vite dev: cd frontend && npm i && npm run dev)
# api  -> http://localhost:8000/docs
```

Local dev without Docker:

```bash
cd backend && pip install -e .
AGORA_ENV=dev AGORA_DEV_TOOLS=true \
  AGORA_DATABASE_URL=sqlite+aiosqlite:////tmp/agora.db \
  uvicorn app.main:app --reload     # auto-creates schema on SQLite
# AGORA_ENV defaults to prod (fails closed). AGORA_DEV_TOOLS=true mounts the
# /dev playtest kit, and only when AGORA_ENV is dev or test. Never set either
# on a server a class plays on.
cd frontend && npm install && npm run dev
```

With the playtest kit on, the game shows a dev drawer: grant coins, effort,
goods or renown, apply a progression preset (fresh, apprentice, shopkeeper,
tycoon), close days, tick the market, jump the week, trigger any moment.
`http://localhost:5173/?lab` opens a fixture-driven gallery of every screen
and moment with no server at all.

**One-click demo:** seed a demo world (`cd backend && .venv/bin/python
scripts/seed_midcourse.py --suffix demo --week 4 --demo`), then visit
`http://localhost:5173/?demo=student` or `?demo=instructor` — you land in the
live world as a fresh visitor merchant (or its instructor) with Pip's guided
tour. The landing page (`/landing/`) has both buttons. Enabled in dev or with
`AGORA_DEMO_ENABLED=true`.

Demo-world safety: every student click mints its own visitor merchant (two
simultaneous visitors simply meet in the same market — that's the product);
the console is shared, so lifecycle controls (close day / advance week / end
world) are disabled there while interventions stay live. Reset the shared
world anytime (or nightly via cron for a public demo) with
`scripts/reset_demo.py`, which retires the old world and seeds a fresh one.

**QA testbeds:** `scripts/seed_midcourse.py --suffix wN --week N` seeds any
course week with 12 bot students (accounts `qa{sfx}.*@agora-u.edu`, password
`agora-qa`); `scripts/qa_screenshots.py` sweeps a 40+ shot matrix (both roles
× desktop/phone × clean/mid/late course, including a scripted god-mode
disruption) into `qa/shots/`. From the repo root, `scripts/landing_shots.py`
re-shoots the landing page's pictures from the real build.

Or by hand: register → "Create a world" (you become its instructor) → open a
private window, register a student, join with the code → open your shop and
trade at the Market → in the console, run "daily close" to advance the world.
The tutor runs canned until `AGORA_ANTHROPIC_API_KEY` is set (Haiku 5.5
grading and flavour text, Sonnet 5.5 tutoring, Opus 5.5 playbooks —
DECISIONS.md #26), and again whenever a world's daily spend cap
(`AGORA_LLM_DAILY_BUDGET_CENTS`, default 400) is reached.

## Layout

```
backend/
  app/engine/      # pure CDA matching engine + townsfolk flow ladders (shared by server + harness)
  app/services/    # market, townsfolk, close, production, shop (rush, kit, fronts, Shop Row),
                   # ring, caravan, docks, crier, forecast, tournament, project, patron,
                   # renown, errands, interventions, detectors, digest, roster, locking, ...
  app/pedagogy/    # llm (every model call), LO graph + question bank, Pip, evidence,
                   # grades, playbook, this-week card, recap
  app/api/         # one router per area (student, market, shop, ring, fun, game, tutor,
                   # crier, finale, patrons, instructor, admin, demo, dev, ws, auth, ...)
  app/template.py  # the "Agora Standard 7-Week" world definition
  sim/             # headless balance harness and income curves
  tests/           # 857 tests incl. the full-semester simulation (bots.py), pg/ is opt-in
frontend/
  src/game/        # the game shell, the town hub, moments, Pip, one folder per place
  src/instructor.tsx  # the instructor console
  src/juice/ ui/ styles/  # sound and motion, atoms, design tokens
  public/          # painted assets, PWA manifest, the landing page and tour video
scripts/           # painted asset generation, landing page shots, tour video pipeline
docs/              # SPEC, DECISIONS, DEPLOY, design/ references, ASSET_WISHLIST, ATTRIBUTION
```

## Deploy (Railway)

Three services from two Dockerfiles: `backend` as **api** (default CMD) and as
**worker** (`arq app.worker.WorkerSettings` — daily close at 11:59pm ET,
townsfolk tick every 5 min, email sweep, nightly demo rotation), plus
`frontend` (nginx serving the SPA and proxying `/api` + WebSockets). Attach
Railway Postgres/Redis via `AGORA_DATABASE_URL` / `AGORA_REDIS_URL`. The api
runs `alembic upgrade head` before each deploy. Full runbook:
[docs/DEPLOY.md](docs/DEPLOY.md).

## Known v1 edges (documented, deliberate)

- LTI 1.3 is a fast-follow; the grade model is LTI-shaped (DECISIONS #2/§8).
  Grades reach the LMS today as a CSV export.
- WebSocket fanout is in-process; the `bus.publish` seam is where Redis pub/sub
  lands when the API scales past one process.
- The model spend counter is in-process too: the api and the worker each count
  up to a world's daily cap, and a redeploy resets the day's count.
- Postgres row-level security is planned; tenancy is enforced in queries today.
- Web-push notification keys/wiring (PWA manifest ships; subscription endpoint
  is Phase-3.5 work).
