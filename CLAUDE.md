# CLAUDE.md

Agora is multiplayer economics courseware: a browser game where a class of
students runs shops and trades in a live simulated market town while an LLM
tutor and a mastery model turn play into graded evidence of learning. Solo
project, moves fast, deployed on Railway. `README.md` covers what's built; this
file is the orientation an agent needs to work in the code safely.

**Picking the work back up?** `docs/NEXT.md` lists what is left from the Agora 2
release, in priority order, with the evidence for each item. Start there.

## Layout

- `backend/` — Python 3.11, FastAPI, SQLAlchemy 2 (async), Postgres in prod /
  SQLite in tests, Alembic migrations, an `arq` (Redis) worker for scheduled jobs.
  - `app/api/` — one router per area: `student` (state, gather, craft, works,
    licences, compacts), `market`, `catalog`, `shop`, `ring`, `fun` (Docks,
    Tavern puzzle, Caravan haggle), `game` (dawn, errands, profile, ranks),
    `forecast`, `tutor`, `crier`, `guildhall`, `finale` (Market Wars, the
    lighthouse), `patrons`, `followups` (honours, cheers), `instructor`,
    `admin`, `demo`, `dev` (playtest kit), `ws`, `auth`.
  - `app/engine/` — pure, DB-free: `orderbook` (the double-auction matching,
    shared with the harness) and `flow` (the townsfolk and caravan ladders).
  - `app/services/` — game logic. The money code: `market` (fills, escrow,
    board, lane), `townsfolk` (flow ticks and the pulse), `common` (the only
    coin/goods/effort movers), `locking` (the per-world gate). The world
    heartbeat: `close` (daily close), `production`, `dawn`. The shop: `rush`,
    `rushfolk`, `rush_questions`, `shopkit`, `shopfront`, `shops` (Shop Row,
    overnight retail). Other places: `ring`, `caravan`, `docks`, `crier`,
    `forecast`, `tournament`, `project` (lighthouse), `patron`. Progress:
    `renown`, `errands`, `honours`, `cheers`, `profile`, `stats`. Instructor:
    `interventions` (catalog and one-click lessons), `detectors`, `digest`
    (Monday Brief email), `roster`. Ops: `devkit`, `demo_seed` (furnishes demo
    visitors with a mid-course life; they're `Player.is_visitor` and hidden
    from instructor views), `worlds` (including the world secret), `auth`.
  - `app/pedagogy/` — `llm` (every model call), `tutor` (Pip chat, checks,
    grading, refine and appeal, generated questions), `evidence` (the one
    mastery sink: checks, rush questions, forecasts), `bank` (learning
    objectives and question bank), `bank_explanations` (committed per-item
    explanations; regen via `scripts/gen_explanations.py`), `grades`,
    `playbook`, `thisweek` and `checkin` (the console's "This week" card and
    who to nudge), `recap`, `demo_artifacts` (hand-polished canned
    playbook/brief for the pinned-seed demo world — regenerate if sim balance
    changes), `openstax` (committed CC-BY course text).
  - `app/puzzles.py` — the Common Threads puzzle bank for the Tavern.
  - `app/template.py` — the canonical game definition (goods, recipes,
    facilities, flow curves, rent, rewards, the seven-week script). **Source of
    truth.** Most of the frontend reads it through `GET /catalog`, but a few
    facts are mirrored by hand and must be kept in sync: ranks, prestige,
    reward scale and week unlocks in `frontend/src/game/model.ts`, recipe inputs
    (`MADE_FROM`) in `game/places/market/logic.ts`, the licence auction days in
    `game/places/ring/{Legacy,Licences}.tsx`, loan terms in
    `game/places/guild/words.ts`.
  - `app/worker.py` — cron jobs: `daily_market_close`, `fast_tick` (townsfolk
    flow through the same rate-limited pulse the API uses), `email_sweep`
    (digests), `demo_reset` (nightly blue-green demo rotation).
  - `app/models.py` — one file, all tables. `World.config` is a JSON dict used
    as a keyed knob store (pacing, demo flags, digest stamps, grade weights,
    `rng_seed`, roster, lesson stamps, `llm_daily_budget_cents`).
  - `sim/` — the headless balance lab: `classroom.py`, `income.py` (income
    curves by kind of student, including the skilled player), `wants.py`
    (things a player wants and cannot yet afford), `run.py`.
  - `tests/` — pytest. `test_semester.py` runs a full 7-week simulation; the
    `game` fixture (`conftest.py`) gives a quiet week-2 world + 3 students.
    `bots.py` plays bot classes. `tests/pg/` is an opt-in Postgres concurrency
    and exploit suite.
  - `scripts/` — `seed_midcourse.py` (seeds a mid-course world through the real
    service layer; `demo_reset` calls it), `reset_demo.py`,
    `gen_explanations.py`, `scrape_openstax.py`.
- `frontend/` — React 18 + TypeScript + Vite, a small `zustand` store, `motion`
  for animation. In `src/`: `main.tsx` (entry, and `/?lab` opens the fixture
  gallery), `App.tsx` (sign-in, join, then the game or the console), `api.ts`
  (the client), `instructor.tsx` (the instructor console).
  - `game/` — the shell: `Game.tsx`, `store.ts`, `places.ts` (the map's
    hotspots and nav), `hud/`, `town/` (the painted hub), `moments/` (dawn,
    event cards, chest, finale), `pip/`, `arrival/` (cold open), `tour/`,
    `dev/` (the dev drawer), `lab/`, `fixtures/`.
  - `game/places/` — one folder per place: `market`, `shop`, `workshop`,
    `docks`, `ring`, `roost`, `crier`, `guild`, `tavern`, `caravan`, registered
    in `places/index.tsx`. Most have a `lab.html` that mounts the place on mock
    data. `places/legacy.tsx` still wraps v1 screens from `src/legacy/` (Your
    Story and a shop/docks fallback), styled by the v1 `theme.css`.
  - `juice/` (sound, haptics, flying coins, `RollNumber`), `ui/` (atoms,
    `Sheet`, `Scene`, icons), `styles/` (`tokens.css` for every colour, radius,
    shadow and z-layer, and `base.css`). Painted assets are in `public/assets`, the
    public landing page and tour video in `public/landing/`.
- `scripts/` (repo root) — the painted asset pipeline (`assetlib.py`,
  `generate_assets*.py`), `landing_shots.py` (re-shoots the landing page's
  pictures from the real build) and `video/` (the tour video pipeline, with its own
  README).
- `docs/` — `SPEC.md`, `DECISIONS.md` (founding rationale and dated rebuild
  decisions), `DEPLOY.md` (Railway runbook — read before touching prod),
  `INSTRUCTOR_AUTOMATION.md`, and `design/` (the rebuild's design bible,
  balance notes and API contracts).

## Running & verifying

- **Full stack locally:** `docker compose up -d --build` (Postgres, Redis, a
  one-shot `migrate`, api on :8000, worker, frontend on :5173). Frontend
  changes need a `docker compose up -d --build frontend` rebuild (nginx image,
  no dev mount). Compose sets `AGORA_ENV=dev` and `AGORA_DEV_TOOLS=true`.
- **Backend tests:** `cd backend && .venv/bin/python -m pytest` (about 2.5
  minutes, 954 tests, and the 28 skips are the Postgres suite). Run it with
  `AGORA_TEST_PG_URL=postgresql+asyncpg://...` pointing at a scratch server to
  include `tests/pg/`. Always run before committing backend changes.
- **Frontend:** `cd frontend && npx tsc --noEmit` to typecheck, `npm run build`
  for the production bundle. No frontend tests or CI yet.
- **Playtest kit:** with both dev flags set, the shell shows a dev drawer
  (grant coins, apply a preset, close days, jump weeks, trigger moments) backed
  by the `/dev/...` routes.
- **Seed QA/demo worlds:** `scripts/seed_midcourse.py` (see README).

## Deploy

`git push origin main` → Railway rebuilds all three services (api, worker,
frontend) from GitHub. The api runs `alembic upgrade head` pre-deploy. New DB
tables or columns need a migration in `backend/alembic/versions/` (chain from
the single current head). Push over `ssh -o HostName=ssh.github.com -p 443` if
port 22 is blocked. Trigger a demo reseed without SSH/DB access via
`POST /api/admin/demo/rotate` with the `X-Agora-Ops-Token` header.

## Conventions & gotchas

- **Money and effort are integers; never mint or destroy them off-ledger.**
  Coin, goods and effort moves go through `services/common.py` helpers
  (`adjust_coins`, `adjust_goods`, `spend_effort`) with an `emit`ted event.
  Only NPC accounts may mint or absorb. The order book escrows on buy and
  refunds on cancel/expiry. A production subsidy is paid when goods are made,
  never on a fill.
- **Mutating routes are POST** (cancelling an order is a DELETE) **and take the
  per-world gate** in `services/locking.py` before any row lock: shared for a
  request that writes only its own player's rows, exclusive for anything that
  writes another player's rows or the world (orders, Shop Row buys, Ring carts,
  `/dev`, the tick, the close, instructor mutations). The route tables are in
  `deps.py`. Lock a second player only under the exclusive gate, with
  `locking.lock_player`. Never hold the gate across a model call: commit, call,
  then `locking.relock_actor`.
- **A GET never writes.** The one exception is the daily login-streak bonus in
  `GET /state`, which takes the shared gate and the player row itself.
- **Every model call goes through `pedagogy/llm.ask`** with a per-route profile
  (`llm.ROUTES`: model, effort, thinking, tokens, timeout) and a canned
  fallback for no key, a refusal, an empty or cut-off reply, or a world that
  has reached its daily spend cap (`AGORA_LLM_DAILY_BUDGET_CENTS`, default 400,
  or `World.config["llm_daily_budget_cents"]`). Keep that property.
- **`AGORA_ENV` defaults to `prod`** (fails closed). The `/dev` playtest kit
  mounts only with `AGORA_ENV=dev` (or `test`) **and** `AGORA_DEV_TOOLS=true`
  (`config.dev_tools_enabled`). Never set either on a server a class plays on.
- **Seeded randomness uses the world secret**: `services/worlds.seed_root`
  (`World.config["rng_seed"]`), never a public id. Store a digest of a seed,
  never the secret. Outcomes are decided server-side and the client performs them.
- **Renown is never a grade input.** Grades come from mastery and
  participation (`pedagogy/grades.py`).
- **No emojis as UI iconography** — use the painted asset pipeline; emojis are
  fine only in prose/Pip dialogue.
- Student-facing copy is warm and plain (Professor Pip's voice); avoid
  em-dash chains and staccato-fragment marketing tone. Instructor-facing copy
  stays professional.
- The public landing page (`frontend/public/landing/`) is the product's litmus
  test — keep it in sync as features change, and refine it in place rather
  than rebuilding it.
