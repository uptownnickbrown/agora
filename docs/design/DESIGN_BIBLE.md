# AGORA 2 — DESIGN BIBLE

Working contract for every builder on the overhaul. Read it fully before touching code.
Owner's brief: "It just isn't fun enough. Relentlessly focus on making it fun enough that students log in
and learn." Two specific notes from the owner: (1) the core trading mechanic (set a price, transact) is
confusing and un-fun; (2) a lot of the fun (a built-out, decorated, powered-up shop) is buried behind weeks
of play, so we need tooling to jump straight to it.

Paths below are relative to the repository root (ROOT).

## 1. Diagnosis (why v1 is not fun)

- The economics were proven to bots; the fun was proven to no one. Every verb is a number field plus a toast.
- The market is dead: ~2 units traded per student per day, books one-sided 70-80% of the time, a new student
  usually cannot sell their starting goods, and the NPC ladder rests crossed (free arbitrage).
- Raw gathering out-earns crafting; the one verb with theatre (fishing) is economically pointless.
- Classmates are invisible. The nightly close (the most dramatic moment) is hidden. Learning arrives as a quiz
  that opens itself at the door. The painted art is wallpaper behind forms.

## 2. Pillars

1. THE ECONOMY IS THE GAME. No separate "fun layer". The fun verb, the profitable verb and the learning verb
   are the same verb.
2. PEOPLE, NOT TABLES. Every deal has a face (a classmate or a named townsperson) and a reaction.
3. DECIDE, COMMIT, REVEAL. Every loop has a choice with stakes, a beat of anticipation, and a reveal.
4. THE TOWN IS THE INTERFACE. UI lives inside the painting; the town repaints itself when the world changes.
5. SHOW THE CLASS TO ITSELF. Named stalls, rivals, houses, a newspaper worth screenshotting.
6. LEARNING IS CALLING YOUR SHOT. Assessment rides on the student's own numbers and predictions; Pip is a
   character with opinions, never a popup quiz.
7. PHONE FIRST, THREE-MINUTE SESSIONS with a clear "done for today", and depth for longer sittings.
8. JUICE, COHESIVELY: motion, sound, haptics, coins that fly. Premium, never noisy.

The kernel we must not lose: prices emerge from real behaviour in a continuous double auction; effort is the
scarce resource; one persistent shared world; the seven-week arc; grades come from understanding and
participation, never wealth; every LLM path degrades to canned output; money and goods never move off-ledger.

## 3. The player's day (session arc)

DAWN (reveal of what happened overnight) -> TOWN (painted hub with live badges) -> WORK (spend effort:
gather, craft, fish) -> SELL (run your shop's rush; trade at the market) -> INVEST (dress and upgrade the
shop, build works) -> CALL IT (Pip's daily forecast) -> DAY DONE (three errands ticked, a chest, a teaser for
tomorrow).

Identity and progress: every student is a merchant with a shopfront on Shop Row (shop name, portrait,
house banner). RENOWN (game-only XP, never a grade input) climbs a rank ladder: Peddler 0, Hawker 100,
Shopkeeper 300, Trader 700, Merchant 1500, Magnate 3000. Ranks unlock shop dressing slots and perks.

## 4. Places (the town map hotspots)

Hub art: the painted town map (1856x2304, 4:5) plus same-layout repaints, now served from
`frontend/public/assets/town/` (`day`, `night`, `dusk`, `rain`, `festival`, `drought`, `smog`, `tournament`). Because every repaint keeps the
layout, one hotspot table serves all of them.

| id | Name | On the map | What it is in v2 |
|---|---|---|---|
| market | Market Square | ring of striped stalls, centre | MARKET BOARD (all goods at a glance) -> BAZAAR LANE per good |
| shop | Your Shop (Shop Row) | row of shopfronts, left | shelves and price tags, SHOP RUSH, dressing/perks, overnight sales |
| workshop | Workshop & Fields | barn, fields, sheep, upper left | tactile gather and craft, your works (facilities), meals |
| docks | The Docks | pier and boats, bottom | fishing with real choices; the visible commons |
| ring | The Auction Ring | round stone pit with the bell | cart auctions (falling-price clock), Crown licence auctions, later the 60-second trading pit |
| roost | Pip's Roost | tower with dovecote, upper right | Pip chat, the daily forecast, the Study (mastery) |
| crier | The Crier | newsstand with brass horn | the town newspaper |
| guild | Guild Hall | columned hall, top | rank, houses and standings, errands/contracts, compacts, loans |
| tavern | The Tavern | half-timbered inn, lower right | Common Threads daily puzzle, parlour games |
| caravan | Caravan Camp | tent and camel by the gate | visiting caravan haggle; week-1 trade route |

## 5. The trading core (chosen from a four-prototype bake-off)

Prototypes: `shoprush`, `bazaar`, `goingprice` and `wildcard`.

Mental model for the student: "Two ways to sell: at the Market to anyone, or in your Shop face to face.
One way to buy: at the Market."

### 5a. Your Shop and the Shop Rush (from `shoprush`) — the heart of the game
- Shelves hold goods with a price tag each. The tag control is a chunky stepper with the going price as a
  reference, classmates' tags as pins on a ruler, and "9 of 12 paid this much yesterday" pips.
- OPEN THE SHOP starts a ~60 second rush: named townsfolk walk in one at a time (portrait, type, hidden
  budget, patience). At or under budget they buy at your tag (tap the bell to ring it up, coins fly). Over
  budget they haggle (Take it / Meet halfway / Hold firm) or cite a rival ("Diego has bread for 140") or walk
  out. Streaks of sales earn stars. Caravan characters (Mirela, Old Tam, Sable, Vex, Brother Alms) appear as
  tougher, bigger-ticket customers.
- When the bell rings: a results card plots every customer's hidden budget as dots (the student's own demand
  curve), marks the tag they charged and the tag that would have earned the most. Pip then asks ONE question
  built from those numbers (elasticity, total revenue, surplus). That answer is mastery evidence.
- Server-authoritative: the server deals the customers (seeded, budgets hidden until the end), validates each
  action, and settles each sale through the ledger. The clock is theatre plus a server-side cap.
- Real competition: each good has a finite daily pool of townsfolk customers shared by all student shops.
  "Shopping around" customers know the cheapest classmate tag. Stock left on the shelf sells overnight to
  whatever is left of the pool, cheaper shops first.
- DRESS THE SHOP: awning, sign, cat, lantern, window box, bunting, peacock, fountain and more. Each piece is
  visible on your shopfront AND carries a small perk (more walk-ins, more patience, longer rush, tips). Equip
  slots grow with rank. Classmates can visit your shop on Shop Row and buy from your shelves.

### 5b. Market Square (from `goingprice` board + `bazaar` lane)
- MARKET BOARD: every good as a card: icon, going price, today's change, sparkline, what you hold, and a tag
  when news affects it. "In your pack" first.
- BAZAAR LANE for one good: the order book drawn as people. Sellers are stalls, cheapest first, each with an
  owner (classmate name and portrait, or a named townsperson), price tag and pile. Buyers stand in a queue
  holding what they will pay, keenest first. ONE control replaces market-vs-limit: pick I'm selling / I'm
  buying, a quantity, and drag a price ruler. At a price that deals immediately the button reads
  "Sell 2 now +298" and the matched buyers step forward; beyond it the button reads "Open a stall at 156"
  ("3rd in line, 7 loaves sell before yours") with a chance-to-sell-today meter. Default position is the best
  instant deal, so the simplest path is one tap. Deals animate: goods go one way, coins arc into the purse.
  Your open stall sits in the lane with your name; drag its tag to reprice or pack it up. "See the curves"
  morphs the same stalls and queue into the supply and demand staircase.
- The matching engine is unchanged (continuous double auction, escrow, price-time priority). Words like bid,
  ask, limit and order book never appear in student copy.

### 5c. The Auction Ring (from `wildcard`) — Stage 3
- "Old Tam's grain cart: the price drops until somebody grabs." A falling-price clock for buying, a climbing
  offer for selling, with classmates' standing prices sniping as the clock passes them, and a reveal of who
  would have jumped where. A standing price ("leave my price") is how you play while in class.

## 6. Economy v2 (make the market alive)

Source: the economy audit (see `app/engine/flow.py`, `sim/classroom.py`,
`sim/retail.py`, `classroom_results.txt`). Headline of its sim: units traded per student per day 2.4 -> ~28;
books two-sided 29% -> 100%; "sell now" fills 33% -> ~88%; students who sell in their first session
35% -> ~84%; coin growth stays bounded.

- TOWNSFOLK FLOW replaces the once-a-day six-chunk NPC posting: constant-elasticity demand and supply curves
  expressed as a daily flow, discretised on a geometric price ladder with long tails, trickled in on ticks,
  two separate agents (Townsfolk buy, Caravans sell) so the ladders clear against each other and never rest
  crossed, with shading at the touch so the going price is real and a scrap-price pedlar so "sell now" never
  dead-ends. Scripted events (festival, drought, decree) shift the curves.
- Ticks: the worker's fast tick AND a rate-limited `POST /worlds/{wid}/market/pulse` that clients call while
  a market screen is open (the world ticks at most once per 60s), so the market moves during a session even
  with no worker running.
- Townsfolk and caravans get names and faces (deterministic personas per good) for the lane.
- Balance targets: climbing the chain must beat raw gathering per effort for a specialist; no risk-free
  arbitrage; day-0 student sells something within their first minute; fish and bread have a use for players.
- MEALS: eat a loaf or a fish for +5 effort (max 2 a day). Gives everyone a daily reason to buy food, makes
  bread and fish substitutes, and makes the week-3 bread ceiling bite personally.
- The semester test's phenomena (festival spike and glut, drought + ceiling shortage, fishery dip and
  recovery, cartel detection, licences, smog, volume) must still emerge; retune assertions only where the
  numbers legitimately moved, never delete a phenomenon.

## 7. Moments

- DAWN REPORT: first open after a close plays a tap-through reveal: the till (overnight shop sales, who walked
  away), the works (production, upkeep, idle reasons), your stalls (who bought, what came back unsold), price
  movers and what they did to your holdings, net worth and rank change with named rivals, the Crier's lead
  story with its painting, yesterday's forecast resolved, today's three errands, the streak chest.
- EVENT CARDS: festival, drought, decree, auctions, smog, market wars arrive as full-screen painted cards
  with a "what this means for you" line, and the town map repaints.
- RANK UP, DAY DONE, trophies and achievements are staged moments, queued one at a time (never stacked pills).

## 8. Pip and learning

- Pip is a character: warm, funny, quick. He answers straight, uses the student's real numbers, and asks at
  most one question back. He perches on the scene and reacts to play with canned one-liners; the LLM is
  flavour on top. Never auto-opens a quiz.
- CALL IT (daily forecast): one prediction a day about the real market or commons ("the festival opens
  tomorrow: where does bread close?"), with a confidence stake and an optional one-line "because". Resolved
  at the close, revealed at dawn. Reasoning is graded (LLM with keyword fallback); luck is weighted lightly.
- Embedded checks appear at the moment of play (after a rush, after a fifth cast, after a stall sells out),
  built from the student's own data. The Study becomes a ledger of wax seals with plain-language skill names;
  the formal objectives stay one tap away.
- All evidence flows through one sink (generalised from `tutor._finish_attempt`/`_update_mastery`) so the
  gradebook, heatmap, playbook and digest keep working. MCQ options are shuffled per student (v1 had the
  right answer first 78% of the time) while keeping the original-index contract.

## 9. Presentation system

- "The painted table": a lit, living painted world; wood and felt for the surfaces where your things sit;
  paper cards for information. Light parchment and sky as the ground (v1's dark green scrim goes away); dark
  felt for rails and night.
- Tokens: parchment #F6EFDD, paper #FBF6E7, forest #2D4A3A, wood #8A6A48, terracotta #C4633E, sage #7A9460,
  gold #D9A93F, ink #3B3023, rose #B5485D, sky #AECBD8. Type: Fraunces (display, hero numbers 40-56px with
  tabular figures) + Inter (UI, 15-16px body, 13px floor).
- Controls: big gold primary buttons with a pressed "lip", steppers, rulers, chips, bottom sheets. No native
  selects or bare number inputs in the student game.
- Phone: single-row HUD (portrait with rank ring, coppers, effort, streak, sound, menu) and a five-slot thumb
  nav (Town, Market, Shop, Work, Pip). The map carries the other places. Desktop: the same components on a
  centred stage with side panels.
- Juice toolkit (`frontend/src/juice/`): `sfx.play(name)` (synthesised WebAudio, mute persisted), `haptic()`,
  `fx.coins({from, amount})` flying to the purse, `fx.burst`, `fx.floatText`, `fx.shake`, `<RollNumber>`.
  Honour prefers-reduced-motion.
- Copy: warm, a little whimsical, plain words, no em-dash chains, no staccato marketing fragments. No emoji
  as UI icons (painted assets only; emoji fine inside dialogue). Instructor-facing copy stays professional.

## 10. Playtest kit (so the deep fun can be seen without weeks of clicking)

- Dev-only endpoints (enabled when env is dev/test): grant coins/effort/goods/renown/cosmetics, apply a
  progression preset to the acting player (fresh, apprentice, shopkeeper, tycoon), close N days, tick the
  market, jump the week, trigger any moment.
- A dev drawer in the game shell (only when the server says dev) with those buttons.
- `/?lab` : a fixture-driven gallery that mounts every screen state and every moment (dawn with six cards,
  a rank-up, a fully dressed shop, a rush results card, each town repaint) with mock data.
- Seeds and the demo visitor must land in a lived-in, decorated, mid-course life.

## 11. Build stages

1. FOUNDATION: economy v2; game backend (state additions, renown, errands, dawn, dev kit); frontend shell
   (design system, juice, town hub, moments, legacy places still mounted); art.
2. CORE VERBS: Market (board + lane), Shop (rush, dressing, overnight), Workshop, Dawn, onboarding.
3. WORLD: Pip (forecast, embedded checks, persona), Docks, Crier, Guild and social, Auction Ring, Tavern,
   Caravan.
4. SHIP: demo seed and tour, landing page, QA scripts, docs, final review.

## 12. Rules for every builder

- You are one of several agents working in the SAME working tree at the same time. Touch only the files your
  brief says you own. If you need a change in someone else's file, write the request in the shared notes file
  (append-only, sign with your key) and work around it.
- NEVER run git commands that change the tree or history (no checkout, restore, stash, reset, clean, commit,
  add, rebase). Read-only git (status, diff, log, show) is fine.
- Usage limits may interrupt you. Keep a short running log in a progress file of your own (what is done, what
  is next, gotchas). If that file already exists when you start, a previous run of you was interrupted:
  read it and CONTINUE from the files on disk instead of starting over.
- Shared servers (do not stop or restart them): frozen v1 API on :8000 (old schema, seeded SQLite;
  accounts `qaw1|qaw4|qaw6.student00..11@agora-u.edu` / `agora-qa`), Vite dev server on
  :5173 serving the working tree. Backend builders who need a live server for their NEW code start their own
  on another port with their own SQLite file.
- Python: only `ROOT/backend/.venv/bin/python` (never system python). Tests: `cd ROOT/backend &&
  .venv/bin/python -m pytest`. Frontend: `cd ROOT/frontend && npx tsc --noEmit`.
- Money and effort are integers and move only through `services/common.py` helpers with an emitted event.
  Mutating routes are POST (the acting player row is locked on non-GET). GETs never write. Outcomes are
  decided server-side with seeded RNG; the client performs. Every LLM path has a canned fallback and a
  no-key test. New tables/columns need an Alembic migration (ids assigned in your brief).
- Verify before you report: run the tests and typecheck you own, drive the UI with Playwright
  (`ROOT/backend/.venv/bin/python`, chromium installed) at 390x844 and 1280x800, LOOK at the screenshots
  with the Read tool, fix what looks wrong. Report honestly what is unfinished.
