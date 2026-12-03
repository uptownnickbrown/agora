# STAGE 4 SPEC — money that matters, the Auction Ring, a real haggle, a real finale

Read with DESIGN_BIBLE.md. Stage 3's integrator named the biggest remaining fun problems: (1) money stops mattering by
mid-course (week-4 purses of 14-18k against a dearest kit piece of 2,500); (2) the Auction Ring is an empty place;
(3) the Caravan is a number form; (4) the week-7 finale has no rules. This stage fixes those on the BACKEND first
(the frontends follow in a later pass and code against the API docs written here). Paths are under `/worlds/{wid}`.

## A. Balance v3: money must matter ("balance")
Target feel: at every point in the seven weeks an engaged student has one or two tempting things they can afford
within one to three days of income and something aspirational one to two weeks away; the richest student in a class
never runs out of things to want; nothing is a rounding error.
- Measure first: extend `backend/sim/classroom.py` (or a sibling) to play shops (stocking, a daily rush at a sensible
  tag, overnight retail) so you have an income-per-day curve by week for a casual, an engaged and a top student.
- SINKS that scale with the curve: a price ladder for the whole shop kit (every painted piece in
  `frontend/public/assets/shopkit/` and `kit.json` gets a registry entry with a perk and a price; cheap early pieces,
  four-figure prestige pieces late; prestige pieces that are EARNED, not bought, stay earned); shopfront tiers priced
  as real milestones; works (facility) build and upgrade costs and upkeep that make tier 3 a late-game investment
  with an honest payback; a small daily RENT by shopfront tier (fixed cost: a lesson in itself, shown at dawn);
  a TOWN PROJECT (see D) as the late-game class-wide sink.
- FAUCETS: check rush revenue, overnight retail, tips, errands, the chest, forecast and streak rewards against the
  curve: rewards should be worth noticing at the week they are earned (scale the chest, forecast and streak rewards
  with the week or with the player's rank instead of fixed tiny numbers), without becoming the main income.
- STANDINGS must not punish spending: net worth counts the shop (front, kit) and works at what was paid for them, so
  dressing the shop never drops a student down the board.
- Seeds, bots, dev presets and the demo visitor must reflect the new numbers (bots spend on kit, fronts and works so
  week-4 purses look like a real class: hundreds to a few thousand, not fourteen thousand).
- Deliver `BALANCE.md`: the income curves, every price and reward with its reasoning, and before/after
  purse distributions in seeded weeks 2, 4 and 6. Keep `tests/test_semester.py` phenomena intact.

## B. The Auction Ring: carts ("ring")
From the bake-off's fourth prototype (`wildcard`). Honest by construction:
a cart is a real-time caravan order walking through the real lane.
- BUY CART ("Old Tam's grain cart: the price drops until somebody grabs"): N units of a good; the asking price
  starts well above the going price and falls in steps on a clock (about 12-15 seconds). At each step the cart sells
  to any resting buyer (a classmate's wanted sign or a townsfolk bid) at or above the current price, through the
  normal matching path; the player who rang the bell can GRAB at the current price at any time. The reveal shows who
  took each unit and at what price, and what the next rival would have paid.
- SELL CALL ("Mirela wants 4 loaves: her offer climbs until a baker says yes"): the mirror image; rising offers hit
  resting stalls at or below the price; the ringer can sell at the current offer at any time.
- A standing price is just a resting order in the lane (a wanted sign or a stall), so "leave my price" works while
  the student is in class, and escrow and the ledger are the existing ones.
- Server-authoritative clock: `POST /ring/carts {kind: "buy"|"sell", good_id?}` deals a seeded cart (good chosen
  from what the player needs or holds if not given; units; open, floor and step schedule; caravan persona) and
  returns its public view; `GET /ring/carts/{id}` advances the cart lazily to the server's now (posting the due
  steps through `place_order`) and returns the current price, units left, takers so far (named), and time left;
  `POST /ring/carts/{id}/grab {qty}` (or `/sell`) executes at the current server-side price; `GET /ring` lists
  today's bells left (3 a day, more with rank), recent carts with their reveals, and the Crown licence auction when
  one is open. Stars for nerve (how close to the next rival's price the player grabbed), paid as renown.
- Bounds: cart prices stay inside the town's ladder band; units per cart and carts per day are capped so carts are
  spice, not the main supply; every fill is an ordinary trade with events (named fills for dawn).
- Write `RING_API.md` with exact JSON.

## C. The Caravan: a haggle with a person ("caravan")
- Keep one visitor a day (two from rank Trader) and the hidden reservation, but make it a conversation: the visitor
  OPENS with an offer, the player counters with a stepper or with one of three stances (hold firm, meet in the
  middle, sweeten), the visitor responds by conceding toward their reservation at a rate set by their persona and
  patience, with tells (a canned line bank per persona and mood; optional LLM-written lines outside any transaction
  with the canned bank as fallback and a no-key test; the model never sees the reservation or decides money).
  Up to five exchanges; walking away is always possible; the reveal splits the surplus on a bar.
- The visitor's limit follows the going price (already fixed) and active conditions; a persona remembers the last
  deal with this player ("you drove a hard bargain last week").
- Routes: keep `GET /haggle` working for old callers but stop it writing (create the session in a POST or lazily
  under a lock); add `POST /haggle/open`, `POST /haggle/counter {price|stance}`, `POST /haggle/accept`,
  `POST /haggle/walk`; responses carry the visitor's line, mood, patience left, their current offer and, when over,
  the reveal. Keep the old tests' pinned behaviours or update them deliberately. Write `CARAVAN_API.md`.

## D. The finale and the town project ("finale")
- MARKET WARS (week 7, the four tournament days): real rules. Houses score from what members DO during the
  tournament (renown earned in those days, rush stars, forecasts called right, errands completed, stewardship at
  the docks), with a daily house objective and a visible race; the winning house earns a banner kit piece and a
  title; individual honours for the best rush, best forecaster and best steward. Mixed-specialty houses if the
  assignment allows it without breaking tests. `GET /tournament` returns the race, the day's objective, my
  contribution and the schedule; the dawn report gains a tournament block; the Crier leads with it.
- TOWN PROJECT (a voluntary public good, weeks 5-7): the class can fund a lighthouse (or similar) by putting in
  coppers; if the fund reaches its target by the deadline everyone benefits (for example a larger harbour and a few
  more walk-ins for every shop for the rest of term) whether or not they paid; contributions are public by name in
  the Crier and the Guild. A natural free-rider problem for the learning objective on public goods, and the
  late-game coin sink. `GET /project`, `POST /project/contribute {coins}`; events for the Crier and dawn; a
  forecast template ("will the lighthouse be funded?") and a letter question mapped to the public-goods objective.
- Write `FINALE_API.md`.

## E. Follow-ups ("followups")
- Forecast templates: never pin a question to a good that barely trades; quiet-day questions must have a real
  spread of outcomes; reward sizes per A.
- Errands: every errand must stay completable for the rest of the day or swap to an equivalent (the "earn N stars"
  errand after the rushes are used).
- Kit registry: every painted piece on disk is purchasable or earnable.
- Dev presets: tycoon gets a catch book and forecast history; add presets or grants the new systems need.
- Tavern: add the class block ({solved, finished, of}) to `GET /puzzle`.
- Crier: LLM-polished leads come back in sentence case; the unread badge counts editions.
- Every backend request from the fun loop that is still open.

## F. The rush: depth and pacing ("rushdepth")  [added after playtest round 1]
Five playtesters independently called the rush and its reveal the best thing in the game, and also said: "most taps
are a decision-free Ring it up", "the best toy locks at minute four, right after a first rush that is set up to go
badly", and "no reason to run the shop: the Market pays more, instantly". Make the heart of the game deep and
generous.
- A DECISION ON EVERY CUSTOMER. When the tag is within budget the player still chooses: ring it up at the tag, or
  PUSH for a little more (a named higher price, accepted only if it is within the hidden budget; if it fails the
  customer grumbles and either still buys at the tag with no tip or, for touchy types, walks). Readable TELLS make
  this a skill: each customer type and mood carries visible cues and a line that hints at how much room there is
  (a festival tourist jingling a purse, a pensioner counting coins), and REGULARS return on later days with a memory
  of how they were treated. Add small upsell moments ("two for a little less?") that trade margin for volume.
  This is price discrimination and consumer surplus, played.
- PACING. The first day gets a GRAND OPENING: the first rush is tutored and set up to go well (sensible default
  tags, a friendly first three customers), and a second rush is available straight after so the toy does not lock
  the moment it is discovered. After that the base is one rush a day (two from Trader), and extra rushes come from
  BELL TOKENS earned by play (the errands chest should usually hold one; a streak milestone; a rank-up), so the rest
  of the town feeds the best minute in the game. Tokens are capped so they cannot be hoarded into a faucet.
- THE SHOP MUST PAY. A rush at a sensible tag has to beat selling the same goods instantly at the Market by a clear
  retail premium, and the shop screen should say so honestly from the data.
- QUESTIONS ONLY WHEN THE DATA SUPPORTS THEM. The post-rush question generator must check its inputs (never compute
  an elasticity from one unit or one price; pick a shape that this rush can actually illustrate; otherwise ask a
  sound question about the reveal or ask nothing). Pip's context for chat must describe the last rush correctly and
  never contradict the reveal card. Add tests with degenerate rushes.
- Update `SHOP_API.md` (new action `push`, tells, regulars, tokens, grand opening) with live JSON.

## G. Additions to earlier sections  [from playtest round 1]
- A (balance): rank thresholds calibrated to a seven-week term (the top rank reachable by a strong player around
  week 6); renown must keep meaning something after the top rank (prestige stars or seasonal titles); the next
  purchase should be gated by coppers as well as spots so mid-game saving is tempting; the dawn till must not
  re-count rush money already banked.
- E (followups): Call It needs a real decision without taking anything away: give each student a small weekly
  allowance of feathers to spend across the week's calls (confidence becomes a scarce resource), never repeat a
  question within a week, and make every explanation consistent with what actually happened; errands must not be
  completable by wash trades or by overpaying, and the same errand should not recur within three days; a cheer or
  compliment stamp a student can leave on a classmate's shop once a day (public counts, "best window on the Row"
  in the Crier) so a dressed shop has an audience; `GET /honours` listing every achievement with earned state and a
  hint for the rest; the drought must tell the truth about gather yields before the player commits effort; practice
  items that mark a defensible answer wrong need an appeal path through the existing refine loop.
- INSTRUCTOR (new owner "instructor", backend + frontend/src/instructor.tsx): the gradebook CSV export returns a raw
  auth error (blocker); the demo playbook and Monday Brief quote the old economy (regenerate
  `pedagogy/demo_artifacts.py` against a v2 demo world and make the canned text agree with the live tabs); stray
  markdown asterisks in the brief preview; the heatmap, feed and playbook must understand the new evidence sources
  (rush questions, forecasts) and the new price scale; an optional one-click "lesson" that bundles related
  interventions (for example drought plus bread ceiling) with a preview. Keep instructor copy professional.

## H. From the hardening verifier  [added 2026-12-01 15:00]
Hardening closed 20 of 22 findings (431 tests, plus 28 opt-in Postgres concurrency tests in backend/tests/pg/).
Read the "locks", "exploits" and "hverify" hardening notes. Local servers now need BOTH
`AGORA_ENV=dev` and `AGORA_DEV_TOOLS=true` (AGORA_ENV defaults to prod). Left for this stage:
- followups: Call It outcomes resolve against the day's raw last print, so one late wash trade decides the result
  for the whole class. Resolve against a manipulation-resistant figure (for example the day's volume-weighted price
  held inside the town's ladder band) and say which figure in the explanation.
- bank (new owner "bank"): in 123 of 147 multiple-choice items the correct option is the longest, so "pick the
  longest" scores about 84%. A content pass on
  `backend/app/pedagogy/bank.py`: rewrite options so length carries no signal (tighten the right answer, give
  distractors the same shape and specificity, keep each distractor a named misconception), keep explanations in
  `bank_explanations.py` aligned, keep every bank integrity test green, and add a test that fails if the longest
  option is correct in more than about 35% of items.
- instructor: open registration lets an alt account pass its endowment to a main account through Shop Row (inside
  the band and the 8-a-day pair cap). Add an optional class roster (allow-listed emails or a per-student join code)
  the instructor can switch on, and surface suspected alt accounts in the instructor feed. Also: instructor.tsx
  should send expected_day / expected_week so the double-click guard takes effect.
- locks follow-ups (owner "followups", surgical): make `run_daily_close` assert or take the world gate itself so a
  future caller cannot reintroduce the deadlock; fold the pulse's bookkeeping statements where that is simple.
