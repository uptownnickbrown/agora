# Deploying Agora to Railway

Production lives at **https://frontend-production-1bbf.up.railway.app**
(Railway project `agora`, environment `production`, workspace "Nick Brown's Projects").
Push-to-deploy last verified end-to-end: 2026-06-11.

## TL;DR — shipping a change

```sh
git push origin main
```

That's the whole deploy. All three app services are GitHub-connected to
`uptownnickbrown/agora@main`, so every push to `main` builds and deploys
api, worker, and frontend from their Dockerfiles. Database migrations run
automatically (`alembic upgrade head` is the api's pre-deploy command), so a
schema change just needs its Alembic revision committed alongside the code.

Watch it land:

```sh
railway deployment list --service frontend --json   # status + commitHash
railway logs --service api                          # live logs
```

Then sanity-check prod:

```sh
curl https://frontend-production-1bbf.up.railway.app/api/health   # {"status":"ok","env":"prod"}
open  https://frontend-production-1bbf.up.railway.app/landing/
```

`AGORA_ENV` defaults to `prod` when unset, so a new environment or a rebuilt
service fails closed. Set `AGORA_ENV=prod` on api and worker anyway, and never
set `AGORA_DEV_TOOLS` there: the playtest kit (`/dev/*`: mint coins, close
days, jump weeks) mounts only with `AGORA_DEV_TOOLS=true` AND `AGORA_ENV` of
`dev` or `test`. The api has no logging config of its own, so the INFO line
`dev tools: off` never reaches Railway's logs; the WARNING `dev tools: ON`
does, and in a production log it is an incident. To confirm the kit is off,
`curl -s -o /dev/null -w '%{http_code}' https://agora.uptownnickbrown.com/api/dev/presets`
must print `404`.

A frontend-only change still rebuilds api/worker (no watch paths configured —
deliberate, to keep the pipeline simple). Rebuilds are harmless: migrations
are idempotent and the nginx proxy re-resolves the api's address per request,
so brief api restarts don't strand stale connections.

## Deploying the Agora 2 rebuild (agora2-fun-overhaul → main)

The first push of the rebuild changes every service at once and runs eleven
or more migrations on the live database. Rehearsed end to end on a copy of
production's shape (origin/main's schema and demo seed, then the branch over
it, in production mode, then the old code back on the upgraded data). The
rehearsal is one script, `shipcheck/run.sh`, which lives outside the repo
with the readiness report; re-run it on the final commit before merging:

```sh
./run.sh                 # the branch head: what the PR merges
SRC=working ./run.sh     # head + uncommitted working-tree changes
```

### Before merging, in this order

1. **Make sure the deploy files are on the branch**: `frontend/nginx.conf.template`
   (`tour.vtt` as `text/vtt`, 404s for missing `/landing/` and `/assets/`
   files instead of the SPA shell, `Cache-Control: no-cache` on
   `index.html`, gzip for text), `frontend/Dockerfile` (`npm ci`),
   `backend/Dockerfile` + `backend/constraints.txt` (pinned versions, see
   "Pinned versions"), both `.dockerignore` files, this file.
2. **api and worker variables** (Railway → service → Variables; both services
   unless noted):
   - `AGORA_ENV=prod`. The api already has it (`/api/health` says `prod`).
     Check the **worker** too: on main an unset `AGORA_ENV` meant `dev`, which
     ran the nightly demo rotation without `AGORA_DEMO_ENABLED`; now it means
     `prod`, and the rotation silently does nothing unless the next line holds.
   - `AGORA_DEMO_ENABLED=true` on both (api: `/demo/*` entries; worker:
     nightly rotation).
   - `AGORA_DEV_TOOLS` absent (or `false`).
   - `AGORA_OPS_TOKEN` set on the api (needed for the post-deploy rotation
     below).
   - `AGORA_ANTHROPIC_API_KEY` on both. The worker calls the model for the
     Monday Brief's playbook and, new in the rebuild, the Crier's polish after
     each close. Without the key every path serves its canned text (rehearsed).
   - `AGORA_MODEL_CLASSIFY`, `AGORA_MODEL_TUTOR`, `AGORA_MODEL_GRADER`,
     `AGORA_MODEL_PLAYBOOK`: **delete them if present**. The defaults are now
     `claude-haiku-5-5`, `claude-sonnet-5-5`, `claude-opus-5-5`, and each
     route's thinking and effort is tuned to those. An old id still works but
     runs untuned.
   - `AGORA_LLM_DAILY_BUDGET_CENTS`: new and optional, default `400` per world
     per world-day, counted separately by api and worker. The demo world
     counts as a world. Set it lower if visitors to the demo worry you.
   - `AGORA_CARAVAN_LLM=off` (optional): turns off model-written caravan lines
     only; everything else keeps its key.
   - Unchanged: `AGORA_DATABASE_URL`, `AGORA_REDIS_URL`, the email variables,
     `AGORA_APP_BASE_URL`, `BIND_HOST=::`. The frontend service's `PORT`,
     `API_HOST`, `DNS_RESOLVER` are unchanged.
   Change variables with deploys skipped, so nothing restarts on the old code
   with new settings.
3. **Pick the time**: not between 04:50 and 07:00 UTC (the three nightly
   closes at 04:59, 05:04 and 05:14, the demo rotations at 05:30 and 06:45).

### What the deploy does

Railway builds all three images from `main`. Before the new api starts, its
pre-deploy command runs `alembic upgrade head`: from `d4f7b3a9e2c1`
(players.is_visitor, main's head) through `e5a1c3f7b9d2` economy v2 …
`d6f2b4c8e0a3` rush depth (plus any revision committed after this note).
Every step is additive: new tables, nullable columns, or NOT NULL columns
with a constant server default (no table rewrite on Postgres 11+), one
unique key widened on `haggle_sessions`, and two plain `CREATE INDEX` on
`econ_events` and `trades`, which block writes to those tables for the few
seconds the build takes. On the rehearsal data (23k events) the whole chain
took about a second. The old code runs fine against the new schema, which is
what makes rollback safe (below).

The worker and frontend do **not** wait for the api's migration. For a minute
the new worker may hit the old schema (fast-tick errors, retried every five
minutes) and the new frontend may call routes the old api lacks. Both clear
once the api is up. If the migration **fails**, the api stays on the old
release but the worker and frontend do not: roll those two back (below).

### Watch the first deploy

- api deployment → pre-deploy logs: one `Running upgrade A -> B` line per
  revision, ending at the head, and no traceback. Then
  `Application startup complete`, and no `dev tools: ON`.
- worker logs: `Starting worker for 8 functions: daily_market_close, fast_tick,
  email_sweep, demo_reset, …`, then every five minutes
  `fast_tick ● N` with no traceback. `DAILY CLOSE FAILED` or
  `demo seed failed` would be the bad lines.
- frontend: deployment SUCCESS; nginx prints no `emerg` line.

### Right after it is live

1. Rotate the demo so visitors land in a world seeded by the new code (it
   also confirms the worker has `AGORA_DEMO_ENABLED`: if the demo world id
   does not change within a couple of minutes, it does not):

   ```sh
   curl -X POST https://agora.uptownnickbrown.com/api/admin/demo/rotate \
        -H "X-Agora-Ops-Token: $AGORA_OPS_TOKEN"
   ```

2. Check, a minute or two later:

   ```sh
   B=https://agora.uptownnickbrown.com
   curl -s $B/api/health                                   # {"status":"ok","env":"prod"}
   curl -s -o /dev/null -w '%{http_code}\n' $B/api/dev/presets            # 404
   curl -sI $B/landing/tour.vtt | grep -i content-type     # text/vtt; charset=utf-8
   curl -sI -H 'Range: bytes=0-99' $B/landing/tour.mp4 | head -1          # 206
   curl -s -o /dev/null -w '%{http_code}\n' $B/landing/missing.png        # 404
   curl -s -X POST $B/api/demo/student | head -c 120       # a token and the new demo world_id
   ```

   Then in a browser: `$B/landing/` (video plays, captions show),
   `$B/?demo=student` (lands in the town, not the sign-in page),
   `$B/?demo=instructor` (dashboard, heatmap, gradebook, playbook load), and
   one real account if any class is running.
3. Expect every existing student, on their first visit, to meet the new
   arrival ("A new face at the gate") because v1 players have no shop name or
   portrait yet. It is skippable and only runs once per device.
4. The next morning, check the worker log for the 04:59 close and the 05:30
   rotation.

### Rolling back

Leave the database alone. The migrations are additive and the old code runs
on the new schema (rehearsed: v1 logins, Pip, checks, orders, demo visitors
and the v1 nightly close all work on the upgraded data); `alembic downgrade`
would only delete the new tables' rows. One thing does break until the next
close: a student who played that day's Tavern puzzle under the new code gets
a 500 from the old code's `/puzzle` (the board differs; the old code cannot
skip the guesses it does not know). Rehearsed; it clears at midnight.

1. **Clear the api's pre-deploy command first** (MCP `pre_deploy_command: []`,
   see Manual operations). The old release's `alembic upgrade head` cannot
   find the rebuild's revision in the database and fails with
   `Can't locate revision identified by '<head>'` (rehearsed), so a plain
   redeploy of the old api would be refused at pre-deploy.
2. Railway dashboard → each of **api, worker, frontend** → Deployments → the
   last deployment before the merge → Redeploy. All three: the new frontend
   calls routes the old api does not have.
3. Put `main` back so the next push does not redeploy the rebuild, but keep
   the rebuild's migration files: `git revert -m 1 <merge>`, then
   `git checkout <merge> -- backend/alembic/versions/` and commit. With the
   revisions present, the old code's `upgrade head` is a no-op again; restore
   the api's pre-deploy command (`["alembic upgrade head"]`) and push.

## Architecture

| Service  | Source                  | Notes |
|----------|-------------------------|-------|
| frontend | `frontend/` Dockerfile  | nginx; serves SPA + `/landing/`, proxies `/api/*` to api over private IPv6. Public domain lives here. |
| api      | `backend/` Dockerfile   | uvicorn on `[::]:8000` (`BIND_HOST=::`). Pre-deploy: `alembic upgrade head`. **No public domain** — reach it through the frontend proxy. |
| worker   | `backend/` Dockerfile   | `arq app.worker.WorkerSettings` — daily close cron + fast ticks. |
| Postgres | Railway template        | `${{Postgres.DATABASE_URL}}` referenced by api/worker. Public TCP proxy (`acela.proxy.rlwy.net:54660`) for host-side scripts. |
| Redis    | Railway template        | `${{Redis.REDIS_URL}}` referenced by api/worker. |

Private networking is **IPv6-only**: anything binding for mesh traffic must
listen on `::` (api does, via `BIND_HOST`; nginx has a `listen [::]` line and
uses Railway's `fd12::10` DNS resolver via the `DNS_RESOLVER` env).

## Manual operations

Redeploy without a new commit (e.g. after changing a variable with
`skip_deploys`):

```sh
railway redeploy --service api
```

Roll back: open the service in the Railway dashboard → Deployments → redeploy
a previous SUCCESS build. (The CLI's `redeploy` only re-runs the latest.)

Change service settings the CLI lacks flags for (root directory, pre-deploy
command, healthcheck, start command): use the MCP server — `railway mcp` is
line-oriented JSON-RPC on stdio. Two sharp edges:

- `pre_deploy_command` must be a **JSON array** (`["alembic upgrade head"]`);
  a bare string fails — sometimes silently (empty response text = failure).
- The process exits when stdin closes, so drive it from a script that keeps
  the pipe open and reads replies before exiting.

## Pinned versions

The images install exactly what the tests ran on. The backend installs with
`pip install -c constraints.txt .` (`backend/constraints.txt` pins every
package, transitive ones included; `pyproject.toml` stays the list of direct
dependencies). The frontend runs `npm ci`, so `package-lock.json` decides,
and a lockfile out of step with `package.json` fails the build.

After changing `backend/.venv` (adding or upgrading a dependency and running
the tests on it), refresh the pins from the repo root with:

```sh
{ grep '^#' backend/constraints.txt; backend/.venv/bin/pip freeze --exclude-editable | docker run --rm -i -v "$PWD/backend/pyproject.toml:/p/pyproject.toml:ro" python:3.11-slim sh -c 'cat >/venv.txt && cp -r /p /q && pip install -q --root-user-action=ignore -c /venv.txt /q && pip freeze --exclude agora-backend --exclude packaging'; } > backend/constraints.new && mv backend/constraints.new backend/constraints.txt
```

It resolves `pyproject.toml` in the image's Python at the venv's versions, so
tooling that lives only in the venv (whisper, playwright, pytest) stays out.
If it fails, a venv version has no wheel for the image's Python 3.11. The
frontend needs nothing extra: `npm install <pkg>` updates the lockfile.

## Demo world (landing-page "jump into a course")

The demo world is ordinary data in prod Postgres — it survives redeploys.

**It rotates itself nightly, blue-green**: the worker's `demo_reset` cron
(05:30 UTC, retried 06:45 if needed) seeds a fresh week-4 world as an
UNFLAGGED candidate first, and only after the seed fully completes flips
`is_demo` to it in one short transaction while retiring the old world to
epilogue. A seed that dies mid-run therefore never touches the live demo —
the old world keeps serving and the next scheduled run retries. The
freshness guard (skip if the LIVE demo world is under 20 hours old) only
advances on success, which is what makes the second cron slot a retry.
Stale candidates from failed seeds are retired automatically. The cron is a
no-op unless `AGORA_DEMO_ENABLED=true` (set on worker AND api), and needs
the image to contain `tests/` + `scripts/` (the Dockerfile copies both).
Retired worlds accumulate as epilogue rows — harmless.

Manual rotation, easiest first:

1. **HTTPS ops endpoint** (works from anywhere, no DB creds — the api just
   enqueues the job and the worker seeds over private networking):

   ```sh
   curl -X POST https://agora.uptownnickbrown.com/api/admin/demo/rotate \
        -H "X-Agora-Ops-Token: $AGORA_OPS_TOKEN"
   ```

   Requires `AGORA_OPS_TOKEN` set on the api service (empty disables the
   endpoint). Rotation completes on the worker a minute or two later.

2. **Direct DB** (same code path, guard skipped) through the PG public
   proxy — safe to rerun if the proxy drops the long seed, since the flip
   only happens on success:

```sh
cd backend
AGORA_DATABASE_URL="postgresql+asyncpg://postgres:<pw>@acela.proxy.rlwy.net:54660/railway" \
  .venv/bin/python scripts/reset_demo.py
```

(Password: Railway dashboard → Postgres → Variables, or `railway variables
--service Postgres`.)

`AGORA_DEMO_ENABLED=true` must be set on the api service for `/demo/*`
endpoints to work outside dev — and on the worker for the nightly rotation.

## Email (Monday Brief digests + magic links)

Both **api and worker** carry the email variables (worker sends the weekly
digests; api sends magic links and manual digest sends):

- `AGORA_EMAIL_PROVIDER=resend` (default `console` = compose + log only)
- `AGORA_RESEND_API_KEY` (set 2026-06-12 via CLI on both services)
- `AGORA_EMAIL_FROM` — currently `Agora <onboarding@resend.dev>`, Resend's
  sandbox sender. **Sandbox limitation: it only delivers to the Resend
  account owner's own email.** Before real instructors get digests, verify a
  sending domain at https://resend.com/domains and update this variable on
  both services.
- `AGORA_APP_BASE_URL=https://frontend-production-1bbf.up.railway.app` —
  used for links inside emails.

Failed sends are recorded in the `email_log` table (`status=failed`) and the
digest sweep retries on its next cron pass, so a bad sender config never
silently drops a week.

## Model calls (Pip, grading, Crier, caravan, playbook)

Set on **api and worker** (the worker polishes the Crier after each close and
builds the playbook for the Monday Brief):

- `AGORA_ANTHROPIC_API_KEY` — without it every model path serves its canned
  fallback.
- `AGORA_LLM_DAILY_BUDGET_CENTS` (default `400`) — per-world, per-world-day cap
  on model spend in US cents. Each call is priced from its model and usage
  (input, output, cache reads and writes); at the cap every route goes canned
  until the next world day. One world can override it with
  `World.config["llm_daily_budget_cents"]`. The counter lives in each
  process's memory, so the api and the worker each count up to the cap, and a
  redeploy resets the day's count. Default sizing: a 40-student class on a
  busy day (8 Pip chats, 3 generated questions, 2 refines or appeals, a
  graded answer and a few caravan lines each) measured about 8.8 cents a
  student, so about $3.50, plus a few playbook views at about 2.5 cents.
- `AGORA_MODEL_CLASSIFY` / `AGORA_MODEL_GRADER` (default `claude-haiku-5-5`),
  `AGORA_MODEL_TUTOR` (default `claude-sonnet-5-5`), `AGORA_MODEL_PLAYBOOK`
  (default `claude-opus-5-5`) — leave unset; thinking and effort per route
  are in `backend/app/pedagogy/llm.py`.

## Gotchas (learned the hard way)

- **Auto-deploy requires the Railway GitHub App.** Railway can build a
  public repo without it, but push webhooks only arrive if the app
  (github.com/apps/railway-app) is installed with access to the repo. Without
  it, sources connect and build once but never redeploy on push.
- **Auto-deploy requires a branch.** `connect_service_source` without
  `branch` deploys once and never again. If pushes stop deploying, reconnect
  the source *with* `branch: main` — that also force-builds the latest
  commit, which doubles as the manual deploy step of last resort.
- **No Railway healthcheck on api.** Railway's probe couldn't reach the
  IPv6-only uvicorn bind and failed deploys that were actually healthy, so
  `health_check_path` is empty. Verify health through the frontend proxy
  (`/api/health`) instead.
- **Never run `railway config apply` on this project.** The IaC round-trip
  mangles the template Postgres/Redis deploy config (destructive) and wants
  to delete anything it doesn't manage. All config is driven via CLI + MCP.
- **Local Docker vs Railway bind:** `BIND_HOST` defaults to `0.0.0.0`
  locally (Docker's DNS/port-publish are IPv4) and is set to `::` on Railway.
  Don't hardcode either.
