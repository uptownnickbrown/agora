# AGORA — Build Specification v2.0

*A multiplayer economic simulation game that teaches introductory microeconomics by making students live inside a working economy.*

**Document purpose:** This is the founding spec, brought up to the game as built after the Agora 2 rebuild. Decisions from the founding interview and from the rebuild are recorded in DECISIONS.md, which takes precedence where the two differ. The rebuild's design bible, balance notes and API contracts are in `docs/design/`.

**Working title:** "Agora" (the ancient Greek marketplace). Placeholder — easy to rename.

-----

## 1. Vision & Product Thesis

Agora is a persistent, multiplayer, web-based economic simulation that replaces the textbook-and-problem-set experience in an introductory microeconomics course. A class of ~20–80 students inhabits a shared fantasy-flavored market economy for roughly 7 weeks of a semester. Students run a shop on Shop Row, gather resources, craft goods, trade in live markets, build production facilities, and compete on leaderboards. Every core game mechanic IS a microeconomics concept: prices emerge from real student supply and demand, scarcity is real, trade-offs are felt, monopolies actually form.

The instructor does not play the game. The instructor is a low-touch god: a dashboard surfaces interesting economic moments happening in the class economy, offers one-click interventions ("trigger a drought," "impose a price ceiling on bread," "grant 5 dye licenses"), and generates lecture-prep playbooks ("your students just lived through a supply shock — here's the data, here's what to teach Monday").

An embedded LLM-backed tutor character weaves instruction and assessment into play, so an hour in the game is an hour of genuine learning that doesn't feel like homework.

**Business thesis:** This is a product, not a one-off course tool. It must be multi-tenant from day one in its data model (multiple professors, multiple institutions, simultaneous course sections), sold eventually as courseware that pairs with the free OpenStax *Principles of Microeconomics* textbook. Build once, teach every semester, license to other instructors.

**Three-layer mental model:**

1. **The Simulation Layer** — the authoritative server-side economy engine. Goods, markets, production, players, prices. This is "physics."
2. **The Pedagogy Layer** — reads the simulation, never IS the simulation. Event detection, embedded assessment, the AI tutor, mastery tracking, instructor dashboard, lecture playbooks.
3. **The Fun Layer** — engagement mechanics with no (or incidental) learning objective: daily puzzle, fishing minigame, crafting aesthetics, cosmetics, streaks, shop decoration.

A student should log in because of Layer 3, stay because of Layer 1, and learn because of Layer 2. In the game as built the layers meet in one verb wherever they can: the shop rush is the fun, the income and the lesson at once (DECISIONS.md #18).

-----

## 2. Product Principles

1. **The economics must be real.** Prices are set by actual student order flow, not scripted curves. When the simulation needs liquidity or a price floor of activity, NPC traders (bots) participate in markets using configurable supply/demand schedules — this is also how instructor interventions get teeth.
2. **No filler game.** Every major system maps to a syllabus concept.
3. **Asynchronous-first.** Students play on their own schedule, 20–60 minutes a few times per week, and a session on a phone can be three minutes with a clear "done for today". No mechanic may require being online at a specific time, and no student may be irrecoverably ruined by being offline for 48 hours. Daily market-close ticks create rhythm without requiring synchronous play.
4. **Instructor time is precious.** Target instructor commitment: <30 min/week. Everything important is push-based.
5. **Transparent-ish god.** Interventions are diegetic: framed as in-world news ("The Royal Granary announces a price ceiling on bread!").
6. **Grades reward engagement and demonstrated understanding, not wealth.**
7. **Web first, API always.**
8. **People, not tables.** Every deal has a face, a classmate or a named townsperson, and a reaction. The town shows the class to itself: named stalls, rivals, houses, a newspaper worth screenshotting.
9. **Decide, commit, reveal.** Every loop has a choice with stakes, a beat of anticipation and a reveal.

-----

## 3. Users & Roles

### 3.1 Student
- Belongs to exactly one **World** (a course section's economy instance) per course enrollment.
- Plays a merchant character with a named shop: gathers, crafts, runs the shop rush, trades, builds, fishes, dresses the shop, forecasts, answers tutor checks.
- Sees: the painted town and its places, the Market, their pack and shop, Shop Row and classmates' shops, leaderboards and houses, the daily puzzle, the Crier, Pip, their own rank and mastery progress (the Ledger of Seals).
- Never sees: other students' grades, the instructor console, intervention controls.

### 3.2 Instructor
- Owns one or more Worlds (course sections).
- Sees: the instructor console (a "This week" card, live economic dashboard, event/alert feed, intervention catalog and one-click lessons, per-student engagement and mastery analytics, gradebook export, lecture playbook, the lighthouse fund and Market Wars), and the Monday Brief by email.
- Acts: triggers/schedules interventions and lessons, adjusts pacing, configures grading weights, optionally switches on a class roster.

### 3.3 Platform Admin (us)
- Creates institutions/instructor accounts, manages templates, monitors system health, tunes economy balance parameters globally.

### 3.4 NPC Agents (system actors)
- The Townsfolk (buyers) and Caravans (sellers), who supply a steady flow of demand and supply to every market and carry interventions' teeth.
- Named townsfolk who shop in student rushes, Auction Ring rivals and caravan visitors.
- The tutor character (Section 9).

-----

## 4. Pedagogical Framework & OpenStax Alignment

Pairing target: **OpenStax *Principles of Microeconomics 3e*** (CC BY). The game replaces most textbook-reading homework for covered weeks; lecture formalizes concepts using what just happened in the class economy.

### 4.1 Coverage map (OpenStax 3e chapters → game)

| OpenStax chapter | Game coverage |
|---|---|
| 1. Welcome to Economics | Onboarding week (implicit) |
| 2. Choice in a World of Scarcity | **Week 1** — core |
| 3. Demand and Supply | **Week 2** — core |
| 4. Labor and Financial Markets | Partial (Week 4 hiring mechanic) |
| 5. Elasticity | **Week 3** — core |
| 6. Consumer Choices | Woven through Weeks 1–3 |
| 7. Production, Costs and Industry Structure | **Week 4** — core |
| 8. Perfect Competition | **Week 5** — core |
| 9. Monopoly | **Week 5** — core |
| 10. Monopolistic Competition & Oligopoly | **Week 7** — core |
| 11. Monopoly and Antitrust Policy | Week 7 (antitrust intervention) |
| 12. Environmental Protection & Negative Externalities | **Week 6** — core |
| 13. Positive Externalities and Public Goods | Weeks 5–6 (the lighthouse fund) and Week 6 (commons/fishery) |
| 14–20 | Out of scope for v1 game weeks; taught conventionally |

### 4.2 Learning model
- **Experience first, formalize second.**
- **Embedded assessment, continuous and small:** a daily tutor check and optional practice, the question Pip asks after a shop rush (built from that rush's own numbers), and Call It, a daily forecast about the real market. Each is tagged to a learning objective.
- **Mastery tracking:** per-LO rolling estimate fed by all three sources. Instructors see a class heatmap, students see the Ledger of Seals.
- **Borrowed experimental designs:** double auctions, pit markets, price-control experiments, common-pool resource games, sealed-bid auctions, Bertrand games.

-----

## 5. The Game World

### 5.1 Fiction & tone
A lightly fantastical pre-industrial market town ("the Agora"). No combat. The fiction makes goods, shocks, and institutions feel like a world: droughts, festivals, royal decrees, guild licenses. In-world news via "The Agora Crier." Tone: charming, a little funny.

### 5.2 Visual/UX direction (v1)
- Web app, responsive, mobile-browser friendly. 2D painted UI — board game energy (Splendor/Catan), not 3D. "The painted table": a lit, living painted world, wood and felt for the surfaces where your things sit, paper cards for information.
- **The town is the interface.** A painted hub map with ten places: Market Square, Your Shop (on Shop Row), Workshop & Fields, The Docks, The Auction Ring, Pip's Roost, The Crier, the Guild Hall, The Tavern and the Caravan Camp. The map repaints for night, dusk, rain, the festival, the drought, smog and the tournament, and again when the lighthouse is lit. On a phone a single-row HUD (portrait and rank, coppers, effort, streak) sits above a five-slot thumb nav (Town, Market, Shop, Work, Pip).
- Every screen: "could a distracted freshman on a phone understand and act in 30 seconds?"
- Juice matters, cohesively: coins that fly to the purse, sound, haptics, rolling numbers, staged moments queued one at a time. It honours reduced motion.
- No emoji as icons: painted assets only.

### 5.3 Core student loop (the player's day)
1. **Dawn:** a tap-through reveal of what happened overnight: the till (overnight shop sales, rent), the works, your stalls, price movers, rank and rivals, the Crier's lead story, yesterday's forecast resolved, today's errands.
2. **Town:** the painted hub with live badges on each place.
3. **Work:** spend effort to gather, craft and fish.
4. **Sell:** run the shop rush, or sell at the Market.
5. **Invest:** dress and upgrade the shop, build works, endow the town.
6. **Call it:** Pip's daily forecast.
7. **Day done:** three errands ticked, the chest, a teaser for tomorrow.
Optional depth: the Auction Ring, the Caravan, the Tavern puzzle, the Docks, visiting classmates' shops on Shop Row.

### 5.4 The economy (Simulation Layer specifics)

**Goods.** 16 goods in 3 tiers (`backend/app/template.py`).
- *Raw*: grain, wood, wool, fish, herbs (week 3), ore (week 4).
- *Processed*: flour, lumber, cloth, medicine (week 3), iron (week 4).
- *Finished/luxury*: bread and garments (week 2), tapestries (week 3), tools (week 4), glowdye (license-gated, week 5).
- Bread and fish are also meals: eating one gives 5 effort, at most twice a day, so everyone has a daily reason to buy food and the week-3 bread ceiling bites personally.

**Production.** Works on the land (farm plot, pasture, woodlot, herb garden, mine) and works that turn inputs into goods (mill, loom, smelter, bakery, tailor shop, apothecary, atelier, smithy, and the license-gated dyeworks): build cost (fixed cost), inputs + upkeep (variable cost), output per day, three tiers, hired workers with diminishing returns. Works run at the daily close in chain order whether or not the player is online. Gathering by hand uses aptitudes and occasional bumper yields, and shows the yield (including a drought's) before effort is spent. Works bought late in the term show what they will return before it ends, and every works pays a scrap value at the final bell.

**Labor/time budget.** Daily "effort" allotment (20 a day, capped at 40). The scarcity primitive.

**Markets.** Per-good continuous order-book market (continuous double auction), drawn for students as people (DECISIONS.md #16).
- **The Market board:** every good as a card with its going price, today's change, a sparkline, what you hold and a tag when news affects it.
- **The bazaar lane** for one good: sellers are stalls cheapest first, buyers a queue keenest first, each with an owner (a classmate or a named townsperson). One control: I'm selling or I'm buying, a quantity, and a price ruler that defaults to the best instant deal ("Sell 2 now") and beyond it opens a stall with a chance-to-sell-today meter. "See the curves" turns the same stalls and queue into the supply and demand staircase. Words like bid, ask, limit and order book never appear in student copy.
- **Townsfolk and Caravans** (DECISIONS.md #17): constant-elasticity demand and supply expressed as a daily flow on long-tailed price ladders, scaled with class size, ticked every few minutes and by any open market screen. A scrap-price pedlar means "sell now" never dead-ends. Scripted events and interventions shift the curves.
- **One price of record:** a good's day price is the unit-weighted average of the day's trades a merchant took part in, each held inside the town's ladder band (or the day's last lane price when too little traded). Forecasts are judged on it, and the Crier, the board, the dawn movers and the instructor's charts quote it.
- **Daily market close** (nightly tick): settles open Ring carts and caravan orders, expires stale orders, snapshots official prices, runs production, overnight retail and rent, regenerates effort, resolves forecasts, accrues loans, settles the lighthouse fund and the Market Wars, runs the moment detectors, records day stats and the market report, prints the Crier's edition, and opens the next day's flow and forecasts.

**Your Shop** (DECISIONS.md #18). Every student keeps a shopfront on Shop Row.
- **Shelves and tags:** goods on the shelf with a price tag each, one tag recommendation per shelf, shown the same everywhere.
- **The shop rush:** opening the shop starts about a minute of named townsfolk walking in one at a time with a hidden budget and patience. Within budget, the player rings it up or pushes for more against readable tells. Over budget, the customer haggles (take it, meet halfway, hold firm), cites a rival's tag or walks out, and a too-dear tag can be lowered on the spot. Some offer two for a little less. Regulars return on later days and remember how they were treated. One rush a day (two from Trader), a coached grand opening with a second rush on the first day, and bell tokens (held three at most, two rung a day) for extra rushes. A token rung with bare shelves brings a consignment crate at wholesale.
- **The reveal:** every customer's hidden budget as a dot (the student's own demand curve), the tag charged, the tag that would have earned most, what was left on the table, and one question from Pip built from those numbers.
- **Overnight retail:** each good has a finite daily pool of townsfolk shared by all shops. Stock left on the shelf sells overnight to whoever is left, cheaper shops first.
- **Dressing the shop:** painted kit pieces (awning, sign, cat, lantern, fountain and more), each visible on the shopfront and carrying a small perk (walk-ins, patience, time, tips). Bought pieces can be raised to Fine (twice the price) and Gilded (five times), which adds to the perk. Spots come with the front and the rank, and up to two more can be bought.
- **Fronts and rent:** a Humble, Fine or Grand Front. Rent is a fixed part plus a share of that day's shop takings (10 flat, 35 + 4%, 80 + 8%), never below zero, and skipped for a shuttered shop.
- **Shop Row:** classmates visit, buy from each other's shelves within a band, and leave a cheer once a day.

**The Auction Ring.** Live carts on a clock through the real order book: a buy cart's price falls until somebody grabs, a sell call's offer climbs until a seller says yes. Classmates' resting prices and townsfolk rivals with hidden trigger prices take units as the clock passes them. A cart is sized to 20–35% of the player's recent average rush (with a floor by rank), carts to call are three a day (four from Trader, five at Magnate), and the reveal shows who took each unit and at what price. Once a week a prize cart carries a kit piece at Fine grade. The Crown's glowdye licence auctions are held here too.

**The Caravan.** One visitor a day (two from Trader) opens with an offer on a lot from the player's own chain, worth 20–35% of a recent average rush, anchored on today's price. The player counters with a price or a stance (hold firm, meet in the middle, sweeten), the visitor concedes toward a hidden limit at a rate set by persona and patience, walking away is always possible, and the reveal splits the surplus on a bar. A persona remembers the last deal. Once a week a grand order asks for a larger delivery by a deadline.

**The Patrons' Wall.** A player endows town fixtures in rising tiers (a street lamp at 1,200 coppers, a bench, a well, the market clock, a statue at 15,000, then "add to your stone" without limit). Every endowment is permanent, named after the shop and public in the Guild Hall, the Crier and Shop Row. Endowing pays renown, and the largest giver holds the title First Patron. It pays no Market Wars points and no rush perk: it is a status good.

**Money.** Single currency ("coins," integer coppers). Equal starting endowment (200 coppers and 30 units of starting goods). No real money anywhere, ever. Prices and rewards are sized against measured income (DECISIONS.md #24 and #28), and rewards scale with the week.

**Anti-ruin.** Bankruptcy is a soft state: a "fresh start" Guild loan restores playability.

**Renown and ranks** (DECISIONS.md #19). Game-only experience from errands, rush stars, called forecasts, trophies and endowments. Six ranks (Peddler 0, Hawker 80, Shopkeeper 250, Trader 600, Merchant 1,200, Magnate 2,400) open dressing spots, the Fine and Grand Fronts, a second rush, more carts and a second caravan visitor. Past Magnate, a prestige star every 600 renown. A rank-up rings a bell token. Renown is never a grade input.

**Errands and the chest.** Three errands a day, each completable for the rest of the day. Finishing them opens the chest: three labelled crates of different kinds (coppers, effort, renown, stock, fish, sometimes a kit piece), amounts hidden until one is picked.

-----

## 6. The Seven-Week Arc

Weeks unlock on instructor pacing control (calendar default, manual advance allowed). The scripted beats below are created at world launch from `standard_script` in `backend/app/template.py`. At the end of each week from week 1 on, a prize cart for the coming week is announced at the Auction Ring.

### Week 1 — Scarcity, Choice, and Gains from Trade *(Ch. 1–2; threads of 6)*
- No works yet: gathering, hand-crafting flour, lumber and cloth, the shop and the Market. Deliberately unbalanced endowments + gathering aptitudes so trade is obviously valuable. Each student arrives with a wagon of goods and a shopfront to name, and the cold open walks them to a first sale.
- **Event: "The Traveling Merchant"** — comparative-advantage onboarding puzzle at the Caravan Camp (limited cargo, different local prices, route choices); completing it pays out of the route's profit.
- Assessment: opportunity cost, specialization, gains from trade, budget constraints.

### Week 2 — Demand and Supply *(Ch. 3)*
- Unlocks: tier-1 works, bread and garments.
- **Event: "The Festival Rush"** — Lantern Festival announced on day 2 and opening on day 5 for three days; NPC demand for garments/bread spikes hard, then vanishes. Shortage → price spike → supply response → post-festival glut.
- Interventions: festival magnitude; optional mid-week wool blight (supply-shift contrast).
- Assessment: demand vs. quantity demanded, shift vs. movement along, equilibrium, surplus/shortage — using the class's own price charts.

### Week 3 — Elasticity & Price Controls *(Ch. 5; 6 threads)*
- Unlocks: herbs, medicine (inelastic NPC demand) vs. elastic luxuries (tapestries).
- **Event: "The Drought" + "The Bread Decree"** — drought hits grain on day 2, and the town's caravans and the class's own gathering both yield less. Bread spikes. On day 4 the Crown imposes a price ceiling on bread at its pre-drought price → shelves empty. The decree is repealed on day 7, and gray market may emerge (let it). Medicine, uncapped, stays expensive but available.
- Interventions: the ceiling, the floor and the repeal as one-click lessons ("A price ceiling that binds", "Shortage by nightfall", "A price floor that binds").
- Assessment: elasticity determinants, who bears price-control costs, deadweight loss intuition, total revenue test.

### Week 4 — Production, Costs, and the Firm *(Ch. 7; Ch. 4 thread)*
- Unlocks: ore, iron and tools, works tiers 2–3, hiring NPC workers at a wage (diminishing marginal returns).
- **Event: "The Charter Choice"** — Guild charter factory (high fixed/low marginal) vs. artisan (low fixed/high marginal); demand for tools and garments swings down on day 3, then up on day 5. The Workshop shows each works' payback against the nights left.
- Assessment: fixed/variable/marginal cost, average cost curves, diminishing returns, shut-down vs. exit, break-even.

### Week 5 — Perfect Competition vs. Monopoly *(Ch. 8–9)*
- Unlocks: **Glowdye licensing** — Crown sealed-bid auction of 4 exclusive licenses on day 1, bids closing two days later. License holders face posted NPC demand + student demand; everyone else trades in thick competitive markets.
- **Event: "The Second Charter"** — three more licenses go to auction on day 5; harvest surplus now vs. price low for loyalty; entry compresses margins toward competitive outcome.
- Interventions: number/timing of new licenses; optional antitrust suit.
- **The lighthouse fund** opens on day 2 (see §7): a voluntary public good with a deadline in week 6.
- Assessment: price taker vs. maker, barriers to entry, MR < P intuition, entry and profits, consumer surplus transfer.

### Week 6 — Externalities and the Commons *(Ch. 12–13)*
- Unlocks: production **smog** (district-level efficiency penalty + luxury demand hit; scrubbers purchasable), **The Commons** fishery at the Docks with a regeneration rate, open access.
- **Events:** "The Gray Skies" on day 1 (the town map turns gray as smog accumulates) and "The Fishery Collapse" (it WILL collapse; let it). Resolution: a soot levy of 3 coppers per measure of smoke on day 4 and an emergency fishery quota of two fish per merchant per day on day 5. The lighthouse fund closes on day 5 and, if funded, is lit on day 7.
- Assessment: private vs. social cost, tragedy of the commons, corrective taxes vs. quotas vs. property rights, public goods/free riding (the lighthouse fund).

### Week 7 — Strategic Behavior, Oligopoly, and the Grand Tournament *(Ch. 10–11)*
- Unlocks: **Compacts** — formal agreements with visible terms and *no enforcement*. Artisan differentiation matures (monopolistic competition).
- **Event: "The Market Wars"** — 4-day house tournament from day 1 (see §7). Cartels form and collapse, price wars, entry deterrence, defection. Antitrust lever + Crier reporting make strategy public.
- Assessment: oligopoly interdependence, collusion incentives, prisoner's dilemma, differentiation, antitrust rationale.
- **End of term:** the final bell, when every works pays its scrap value, then the epilogue state — read-only economy museum; per-student auto-generated "Your Economic Story" recap.

-----

## 7. The Fun Layer

1. **The Daily Ledger Puzzle** — NYT-energy daily puzzle at The Tavern, same for the whole class, ~2 min. v2: "Common Threads," Connections-style — 16 econ/Agora terms, four hidden groups of four, four mistakes; hand-written bank in `app/puzzles.py`; shareable emoji result card; streak leaderboard; effort reward with a flawless bonus; the Tavern shows how many classmates solved it. (v1 "Market Mastermind" price-deduction retired 2026-07: it read as homework, not play.)
2. **Fishing** — suspense minigame at The Docks: cast into the shallows or the deep, nibble fake-outs, strike, reveal (named species, per-fish weights, personal bests, rare trophies, a catch book and trophy wall). Outcomes are server-rolled at cast time; the strike timing is theater. Costs effort. One harbour stock feeds both waters, every fish kept comes out of it and every fish let go goes back, and a harbour gauge shows the commons thinning: the on-ramp to Week 6.
2b. **The Caravan** — the haggle as a conversation with a visitor (see §5.4). "Silver Tongue" achievement for capturing ~all of the surplus.
2c. **The Auction Ring** — live carts on a clock with rivals, a grab at the right moment, and a reveal with stars for beating a rival or the Market (see §5.4).
2d. **The daily streak and the chest** — a coin grant on the first visit of each world day, growing with consecutive days and scaled with the week. Streak milestones and rank-ups ring bell tokens, and three errands a day open the chest's choice of three crates.
3. **The shop rush** — the best minute in the game, and the heart of the economy (see §5.4).
4. **Shop & character customization** — the dressed shopfront is the hero: kit pieces with perks and grades bought with coins, earned prestige pieces and trophies that stay earned (see DECISIONS.md #10 and #18), a merchant portrait and house banner.
5. **Achievements & titles** — honours with a hint for the ones not yet earned ("Cloth Baron," "Master Angler," "Arbitrage Artist," "Survived the Drought"), prestige titles past Magnate, First Patron, Lighthouse Patron and Founder.
6. **Streaks & dailies** — capped effort bonuses; never punishing enough that a missed weekend matters.
7. **Shop Row and houses** — classmates' shops side by side, a cheer a day for a window you like ("best window on the Row" in the Crier), houses from week 1 with a banner and a house leaderboard.
8. **The finale** — the lighthouse fund (weeks 5–6): anyone may give, nobody has to, gifts are public by name, a funded lamp gives every shop a bigger harbour, more effort each dawn and more walk-ins for the rest of term, and a fund that falls short refunds every copper. The Market Wars (week 7, four days): houses score from what members do (renown, rush stars, errands, forecasts called right, fish put back), each source capped per merchant per day, with a seeded daily house objective and scores scaled by house size. Coppers never score. The champion house gets a banner and a title, three individual honours are named, and the final bell and the lit lighthouse are full-screen moments.

-----

## 8. Assessment, Grading, and Mastery

- **LO graph** seeded from OpenStax 3e Ch. 2,3,5,6,7,8,9,10,11,12,13 objectives (CC BY, with attribution): 30 objectives, four or five per week. Node: id, chapter ref, week mapping, short name, Bloom level.
- **Question bank:** 172 items (148 multiple choice, 24 one-sentence written answers), 1–2 LOs each, written so option length carries no signal. Options are shuffled per student and the client never sees the answer key. A wrong pick gets a note on that specific misconception (DECISIONS.md #23). Written answers are graded by LLM against a rubric with a keyword fallback. A student can appeal a practice item through the refine loop. Questions can also be generated on the fly.
- **Evidence from play** (DECISIONS.md #22): the daily check and practice, the question Pip asks after a shop rush (only when that rush's data can support it), and Call It forecasts (the call, the reason and the "because"). All three flow through one sink. Evidence that can be partly luck counts less than a deliberate answer.
- **Participation score:** a day earns full credit at 6 points of play (trades, gathering, crafting, rushes, forecasts, checks, chat, fishing, the puzzle, Ring deals and more, capped at 12 a day), and full participation is 5 full days in every 7 the world was open — engagement, not wealth.
- **Mastery score:** per-LO rolling estimate, recency-weighted; wrong-then-right counts as growth.
- **Gradebook:** instructor-configured weights (participation and mastery, half and half by default) and a CSV export with evidence counts by source. Renown and coppers are never grade inputs. LTI 1.3 fast-follow, grade model LTI-compatible from day one.
- **Integrity:** low-stakes frequent checks (cheating ROI terrible by design). Errands cannot be completed by wash trades or overpaying, and Shop Row sales are held inside a band. An optional class roster takes allow-listed emails or personal join codes, suspected second accounts are named in the instructor's feed, and the anomaly system detects collusion.

-----

## 9. The Tutor — "Professor Pip" (a know-it-all market pigeon)

LLM-backed (Anthropic API). Pip is a character: warm, funny, quick. He answers straight, uses the student's real numbers, and asks at most one question back. He perches on the scene and reacts to play with canned one-liners, with the LLM as flavour on top, and never auto-opens a quiz. Pip's Roost holds Call It, today's letter, the chat and the Ledger of Seals (mastery as wax seals with plain-language skill names, the formal objectives one tap away).

**Modes:** reactive Q&A (in-world, never trades for the student, never leaks hidden info), Call It (one forecast a day about the real market or commons with a confidence stake from a weekly pouch of feathers, resolved at the close against the day price and revealed at dawn), assessment delivery (in character, instant feedback on the option chosen, a second go).

**Context assembly per call:** student's recent actions + holdings, relevant market state, current week's LOs, mastery profile, conversation history. System prompt enforces pedagogy-first, no financial advice that plays the game for them, escalate out-of-scope.

**Cost control:** model tiering (Haiku 5.5, Sonnet 5.5, Opus 5.5) through one call layer, prompt caching, per-student daily caps on chat and generated questions, and a per-world daily spend cap in cents with canned degradation (see DECISIONS.md #26).

-----

## 10. Instructor God Mode

The instructor console has seven tabs: Dashboard, Feed, Interventions, Mastery, Gradebook, Playbook, and Project & Wars. Instructor copy stays professional.

### 10.1 Dashboard (5-minute check-in)
A "This week" card itemises about half an hour of instructor time from the class's own data: read the brief, run (or watch) the one-click lesson that fits the coming topic, have a word with the students who need one, and give the weakest objective some lecture time. Then world vitals (actives, price charts, wealth Gini, volumes, smog/fishery), the roster and its joining rules, the Feed (events, detected moments, interventions, suspected second accounts), class heatmap (LO mastery × student, with evidence by source; engagement flags). The Project & Wars tab shows the lighthouse fund, each student's contribution and the house scores by day.

### 10.2 Moment detection
Rules engine, run at each daily close: price spike/crash, market concentration, liquidity droughts and shortages (including unfilled demand under a ceiling), seller withdrawal, cartel signatures (parallel pricing, price accords), commons depletion and collapse, smog thresholds, disengagement. Suspected second accounts come from a read-only pass over the trade record.

### 10.3 Intervention catalog (one-click, diegetic, parameterized, previewable)
Sixteen kinds: supply shock, demand shock, price ceiling and its repeal, price floor and its repeal, per-unit tax, subsidy (paid to makers when goods are made, never on a sale), soot levy (Pigouvian), fishing quota, fishery season, licence auction, licence grant and revoke, antitrust, and a stimulus (money, sparingly).

**One-click lessons** (DECISIONS.md #27) bundle related interventions with a preview that states exactly what happens and when: "A price ceiling that binds", "Shortage by nightfall" (drought and bread ceiling at once, so the shortage shows that day and in that night's close), "A price floor that binds", "A per-unit tax and who bears it", and "The commons: closure, then a quota".

### 10.4 Lecture Playbook generator
Weekly: what happened (with charts), 3–5 discussion questions keyed to real decisions, concepts to formalize, misconceptions detected, suggested next-week interventions. Markdown output, with an optional Opus polish inside the world's daily spend cap.

### 10.5 The Monday Brief
A weekly email with the playbook, a class summary, the students to check in with and the gradebook CSV attached, so the instructor need not log in (see INSTRUCTOR_AUTOMATION.md).

-----

## 11. Multi-Tenancy & World Lifecycle

- **Hierarchy:** Institution → Instructor → Course → Section → **World**. No cross-World economic interaction in v1.
- **One canonical template** ("Agora Standard 7-Week", `backend/app/template.py`): goods tree, facility defs, townsfolk flow curves, week gates, event scripts, rent and rewards, balance params. The LO graph lives in `backend/app/pedagogy/bank.py`. Instructor knobs: start date, pacing, class-size NPC scaling, grading weights, optional modules. Resist configuration sprawl.
- **Lifecycle:** Draft → Onboarding → Active (weeks 1–7) → Tournament → Epilogue (read-only) → Archived. Enrollment by join code, with an optional roster of allow-listed emails or personal join codes.
- **Clock:** per-World logical clock; all economy logic consumes World-local time.

-----

## 12. Technical Architecture

See DECISIONS.md #1 for the resolved stack.

### 12.1 Shape
Authoritative backend monolith (modular) + SPA client + workers + LLM service module. **Determinism & audit:** every economically meaningful action is an immutable event in an append-only log; normalized tables are projections; the log powers replay, moment detection, analytics, playbooks, dispute debugging.

### 12.2 Tick model
- **Continuous:** order matching, trades, craft starts — immediate, server-authoritative.
- **Daily Market Close (per World):** scheduled beats and interventions, then the sequence in §5.4 (production, overnight retail, rent, forecasts, the finale, moment detection, price snapshot (OHLCV), the Crier's edition, the next day's flow). The close takes the world's exclusive gate, locks every human player, runs fragile steps in their own savepoints, and is scheduled three times a night so a failed close is retried.
- **Fast tick (~5 min):** the townsfolk and caravan ladders refill for the time that has passed. Any open market screen can also pulse the world, at most once a minute. A tick is idempotent: it credits only elapsed time.

### 12.3 Market engine
Per-good order book: limit orders (price, qty, expiry ≤ 48h), market orders, partial fills, price-time priority; matching in a transaction; fills emit trade events. The Townsfolk and the Caravans are two NPC accounts whose orders come from constant-elasticity flow ladders (`backend/app/engine/flow.py`), posted and cancelled through the same path students use. Interventions shift the curves. Ring carts post their steps through the same book. Shops: shelves with tags, rush sessions dealt from a seed and settled through the ledger, overnight retail against a shared daily pool. Every mutating transaction takes the world's gate first (DECISIONS.md #21).

### 12.4 API surface
- **Auth and roster.**
- **Student:** world state, inventory, works, orders, gather/craft/build/upgrade/hire, meals, licences, compacts.
- **Game:** dawn, errands and the chest, profile, ranks, honours, cheers.
- **Shop:** shelves, the rush, kit, fronts, Shop Row, consignment.
- **Places:** the Ring, the Caravan, the Docks, the Tavern puzzle, the Crier, forecasts, the lighthouse fund, the Market Wars, the Patrons' Wall.
- **Markets:** board, lane, history, pulse, live updates over WebSocket.
- **Tutor:** chat, checks, refine and appeal, the Ledger.
- **Instructor:** dashboard, this week, feed, interventions and lessons with preview/execute/schedule, pacing, roster, heatmap, gradebook, playbook, digest, finale.
- **Admin**, and a dev-only playtest kit.

Mutating routes are POST (an order cancel is a DELETE) and a GET never writes, with the one exception of the daily login-streak bonus.

### 12.5 Data model (core entities)
As built (`backend/app/models.py`): `Institution, User, AuthSession, MagicToken, Course, Section, World, Team, Player, Inventory, DbOrder, DbTrade, PriceSnapshot, NPCSchedule, Facility, ShopListing, GuildLoan, License, LicenseBid, Compact, CompactMember, EconEvent, ScheduledEvent, Intervention, CrierPost, DetectedMoment, EmailLog, PuzzleAttempt, FishingCatch, HaggleSession, Streak, PlayerAchievement, PlayerCosmetic, MerchantRun, GeneratedQuestion, CheckAttempt, MasteryEstimate, TutorMessage, PlayerDayStat, WorldDayStat, DailyErrand, RushSession, CrierEdition, CrierStamp, Forecast, ForecastPick, TownProject, ProjectContribution, RingCart, ShopBell, ShopRegular, PatronEndowment, RingPrize, GrandOrder.`
Goods, recipes, facilities, the script and the LO graph are code (the template and the bank), not tables. `World.config` is a keyed knob store (pacing, the world's seed secret, roster, grade weights, the daily spend cap). Instance tables are World-scoped with hard tenancy isolation (world_id on every row, RLS planned).

### 12.6 Non-functional requirements
- Scale v1: 10 concurrent Worlds × 80 students; <200ms order ack.
- FERPA-mindset; WCAG AA intent (no color-only cues); rate limits; server-side validation; profanity filtering on named content; LLM cost ceilings with graceful degradation.
- Hidden outcomes (rush budgets, chest crates, cart schedules, haggle limits, forecasts) are dealt from the world's secret seed, never from a public id.

-----

## 13. Build Phasing

**Phase 0 — The Fun Proof:** single hardcoded World, auth, goods/inventory, order-book market with charts, facilities tier 1, daily close, NPC bots, Festival Rush, daily puzzle, fishing, basic shop. Success: ~10 adult playtesters voluntarily log in 4+ days running and report the trading is fun. **Headless sim harness built first** (done — see backend/sim/).

**Phase 1 — The Learning Proof:** tutor (reactive + checks), LO graph Weeks 1–3, mastery tracking, Weeks 1–3 content, basic instructor dashboard + 5 interventions.

**Phase 2 — The Course Proof:** Weeks 4–7, playbook generator, gradebook, full intervention catalog, epilogue.

**Phase 3 — The Product Proof:** multi-tenant self-serve UX, template knobs, admin tooling, LTI 1.3, pilot with 1–2 real sections.

**The Agora 2 rebuild (2026-11-30 to 2026-12-02):** the bots proved the economics, so the rebuild set out to prove the fun. Stage 1: economy v2 (townsfolk flow), the game layer (renown, errands, dawn, playtest kit), the painted shell and art. Stage 2: the Market board and lane, Your Shop and the rush, the Workshop, the cold open. Stage 3: Pip v2, the Docks, the Crier, the Guild Hall, the Tavern, the Caravan, the Auction Ring. Hardening: the per-world gate and fail-closed dev tools. Stage 4: balance v3, rush depth, live Ring carts, the Caravan haggle, the finale, the instructor console, current Claude models. Stage 5: things to want and things to risk, calibrated on real play. Briefs and contracts for each stage are in `docs/design/`.

-----

## 14. Open Questions — RESOLVED

All resolved in the founding interview; see **docs/DECISIONS.md**.

## 15. Appendix: Design Lineage
Continuous double auction (Vernon Smith), pit market/price-control experiments, common-pool resource games, sealed-bid auctions/Bertrand games; Splendor/Catan/idle-game/Wordle DNA; OpenStax *Principles of Microeconomics 3e* (CC BY 4.0).
