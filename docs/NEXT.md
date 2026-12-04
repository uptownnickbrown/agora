# What's next

Agora 2 shipped to production on 2026-12-03 (PR #1, merge commit `f810a37`). This is the work left over from that
release, in the order I would do it. Each item says what is wrong, how we know, and where to start.

How we know: seven playtest rounds (five personas each: a new freshman, a week-4 regular, a completionist, an
instructor evaluating adoption, a competitive student in the finale weeks), a device audit on a laptop and in the
Safari engine, a model evaluation, two adversarial code reviews, and a walk of the live site after the deploy. The
last playtest of the shipped build scored fun 7 to 7.5 and "would come back" 7 to 8, with no blockers. Scores had
been level for three rounds: the remaining gains are in the design items below, not in more small fixes.

## 1. Small and certain (one short PR)

1. **Patrons' Wall icons are missing.** `ui/icon_patron_lamp.png` and its siblings (`bench`, `well`, `clock`,
   `statue`) are referenced by `backend/app/services/patron.py`, `frontend/src/game/hud/Menu.tsx` and
   `frontend/src/game/moments/Dawn.tsx`, and the files do not exist. The menu falls back to the lighthouse icon and
   production logs a 404. Paint them with `scripts/generate_assets6.py`'s pipeline or point at existing icons.
2. **"Work it all" in the Workshop can lose its gain.** The screen shows the gain before the server has it, and
   leaving the screen first loses it (playtester: "the +51 wool was never real"). `frontend/src/game/places/workshop/`.
3. **Two Market Wars bugs.** The "Keeper of the Harbour" honour is never awarded at the final bell, even to the only
   merchant who put fish back. The house objective card credits a housemate's points to the viewer.
   `backend/app/services/tournament.py`, `honours.py`, `frontend/src/game/places/guild/Wars.tsx`.
4. **The dawn ledger does not add up on a day with purchases.** Its net is labelled as the purse's change since the
   last close, but it lists the night's lines only, so a day with a kit purchase or a caravan sale is off (+523
   printed against a real +383). The coin pill above it can disagree too. Either label it as the night's ledger or
   add the day's lines. `backend/app/services/dawn.py`, `frontend/src/game/moments/Dawn.tsx`.
5. **The Caravan's price stepper** does not repeat when held with a mouse (a `pointerleave` cancels the hold) and
   cannot be typed into: moving an ask from 116 to 80 took 36 clicks. The shared `Stepper` in
   `frontend/src/ui/atoms.tsx`.
6. **The rush on a real iPhone's Safari height (390x664)** pushes the tag stepper out of view when two buy buttons
   are showing, and the patience bar cuts across the customer's hint.
   `frontend/src/game/places/shop/Rush.tsx`, `shop.css`.
7. **Links in emails point at the Railway address.** The api's `AGORA_APP_BASE_URL` is
   `https://frontend-production-1bbf.up.railway.app`; it should be `https://agora.uptownnickbrown.com`. Changing the
   variable restarts the api.
8. **Bring the release tooling into the repo.** The deploy rehearsal that `docs/DEPLOY.md` refers to
   (`shipcheck/run.sh`), the model evaluation harness with its hand-labelled answer set, and the playtest workflow
   scripts live only on the owner's machine, in the git-ignored folder `qa/prod-session-tools/`. Move them under
   `scripts/` with their machine-local paths removed.

## 2. Design work (each needs a decision before code)

9. **Pip's daily price tag.** It is now one number per good per day on every screen, and it is still the weakest
   number in the game. It is fixed from the morning's stall price, so when the Market moves it can sit below what
   the Market pays (grain tagged 14 while the Market bought at 17) or above what stalls sell at, the pre-open check
   nudges the student toward it, and the reveal's "best for this crowd" can be far from it (160 to 532 against a tag
   of 301 to 368). The instructor persona's main caveat. One option: stop recommending a tag and show only facts
   (what the Market pays, what stalls sell at, what the last crowd would have paid, from how many customers).
   `backend/app/services/shops.py` (`suggest_for`, `tag_band`), `docs/design/BALANCE.md` section 11.
10. **"Push your luck" is too safe.** Measured over a seeded sample it lands 57% of the time; in real play it landed
    23 of 29 and 53 of 71, because most customers who can afford the tag have room and a refused push usually just
    pays the tag. Testers: "push unless the purse is shut". It is also the moment new players say hooked them, so
    tune with care. `backend/app/services/rush.py` (the customer's `give`), `rushfolk.py`.
11. **Money outruns the game for a skilled player.** A week-4 student made about 13,000 coppers in three days by
    buying bread at the stalls and reselling it over the counter, which beats anything the Workshop makes; rent on
    the first shopfront is 10. The sinks exist (grades on kit pieces, the Patrons' Wall) but the income side does
    not. `backend/sim/income.py` has a skilled-player bot to measure with.
12. **Stakes at the Auction Ring and the Caravan.** Lots are sized to the player now, but the margin to be won is
    about 5%, so they are tense without being worth much.
13. **Classmates are barely felt.** Shop Row stamps never arrive (the seeded class does not stamp), the Patrons'
    Wall has no rivalry once someone leads, and during the day the town only changes at the nightly close.
14. **The finale.** A class tends to fill the lighthouse fund before its match day, the student who finishes the
    fund gets almost nothing, the Market Wars prize and honours are small, and a house of two cannot rally.
15. **The first forecast** is the slowest minute of a new player's session (harbour fish they have never seen,
    three steps, four feather terms), and later forecasts can be read off the Market board before sealing.
16. **Large monitors.** At 1920 wide and up the game is a centred column with phone-sized text. It works and is not
    tuned. Hover feedback is thin outside the main shell.
17. **LMS gradebook sync is not built.** The landing page says grades sync to Canvas, Moodle or Blackboard; today
    the gradebook exports a CSV, including a Canvas-shaped one. Scope LTI 1.3 grade passback.

## 3. Check on real hardware

18. On an iPhone and an iPad in Safari: whether iOS shows its press-and-hold menu or magnifier on the hold-to-work
    and hold-to-cast buttons (they have no `-webkit-touch-callout: none`), swipe and drag feel on Shop Row and the
    price ruler, and whether the native video controls on the landing page offer a captions button (the page has
    its own captions switch on phones). Everything Safari-related so far ran in an emulated engine.
19. A full click-through of the live site as a student, past the dawn report and the streak chest into the town
    and a rush. After the deploy only the data endpoints, Pip's live answer, the instructor tabs and the landing
    video were confirmed.

## 4. Known and parked

- The written-answer grader keeps a refined mark after a reload only on the same device.
- The model spend counter lives in each process's memory: it resets on a restart, and the api and worker count
  separately.
- Two-account abuse that a review suspected and did not reproduce: idle second accounts diluting a rival house,
  cheers passed around a ring of accounts, wash trades toward one honour. Use the roster's personal-code mode for a
  real class.
- Pip's replies run longer than before (13 of 60 over 140 words) and he made two arithmetic slips about game
  mechanics in 60 answers. The Crier's polish adds a small unsupported flourish in about 3 of 20 rewrites.
  `docs/design/MODEL_EVAL.md`.
- One backend test failed once in 18 full runs and never again in more than a dozen since; its name was not
  captured.
- `pilots@agoraecon.org` on the landing page is not a real mailbox yet.
- The tour video and the landing pictures were shot from the shipped build. Re-shoot with
  `scripts/video/capture.py --all --final` and `scripts/landing_shots.py` only when pictured screens change.

## Where the evidence is

- In the repo: `docs/design/` (design bible, balance notes with measurements, API contracts, model evaluation),
  `docs/DECISIONS.md` entries 16 to 28, and PR #1's description.
- On the owner's machine only, in `qa/prod-session-tools/`: each playtest round's findings by area
  (`playtests/fun6-r1/` is the shipped build), the deploy rehearsal, the evaluation harness and results, and the
  workflow scripts that ran the playtest and fix rounds.
- Production has a private instructor sandbox class ("QA-qabox") for trying lessons end to end.
