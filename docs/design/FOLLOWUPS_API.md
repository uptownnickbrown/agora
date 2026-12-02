# FOLLOWUPS API (stage 4, "followups"): what changed for the frontend

All paths are under `/worlds/{world_id}`. GETs never write. JSON below was captured from a live server.
Tests: `backend/tests/test_followups.py` (30).
No migration, no new table: cheers live in the event log.

## 1. Call It (`GET/POST /forecast`)

`today` gains three keys and loses nothing:

```json
"feathers": {"week": 2, "allowance": 12, "spent": 3, "left": 9, "max_today": 3},
"class_split": {"n": 4, "options": [{"id":"up","label":"Higher","n":1,"pct":25,"mine":true}, ...]},   // null until you have sealed
"context": {"series": [...], "base": 14, "up_at": 16, "down_at": 12, "unit": "coppers",
            "how": "A day's price is the average of the day's trades, weighted by ... so one odd trade cannot decide it."}
```

* **Feathers are a weekly allowance.** `allowance` (12) is spread over the game week's calls. `max_today` is the most
  today's call may carry: the allowance left once the other days' calls are counted, never below 1, never above 3.
  `POST` with `confidence > max_today` answers `400 {"detail": "You have 1 feather to spend on today's call: the week's 12
  are spread over the whole week."}` (safe to toast). A call is never refused for want of feathers: the minimum is one.
  Revising today's call gives today's feathers back first (`spent` includes today's call, `max_today` does not).
  Render `left` as the pips remaining, grey out stakes above `max_today`.
* **Price questions are about the day's price**, not the last print: the volume-weighted average of the day's trades,
  each held inside the town's ladder band (the same clamp every payout against a price uses). Prompts now say
  "settled at {base}" / "Where will it settle today?". `context.how` (null for non-price questions) is one sentence
  that says what the figure is; show it under the chart. Thin days fall back to the clamped close.
* `yesterday.explanation` now says which figure was used ("... settled at 9 for the day (the average of the day's
  trades by units, held inside the town's price band; yesterday 8)"), says plainly when only a few units changed hands
  ("Only 1 unit changed hands, so one keen buyer or seller set the day's price. The shift may be real; the sample was
  tiny.") and when the tape defied the textbook reasoning ("The textbook reasoning pointed to "lower" and the tape went
  the other way. ... it does not make the reasoning wrong.").
* **Never the same question twice in seven days** (a template about a good), and a question is only asked about a good
  that is trading and whose price moved in the last three days. Quiet-day answer bands are calibrated to the good's own
  swings, so "about the same" is right about half the time, not always.

## 2. Errands (`GET /errands`, `POST /errands/collect|claim`)

* Item shape is unchanged. An errand that **can no longer be finished today** (the day's rushes used up and the
  "earn N stars" errand short, the fishery closed or empty, not enough effort left) is **swapped for an equivalent**:
  same slot, same renown, a kind that can still be done. A swapped item carries one extra key,
  `"swapped_from": "rush_stars"` (absent otherwise). The swap is the same on every read and is frozen by the next
  POST. Show it as "Pip swapped this one: you can't {old title} any more today."
* Trades only count toward market errands at a price near the town's own (`retail_band` x1.5), not with yourself, at
  most 12 units a day per classmate, and units you bought today (per good) are netted off what you "sold"; a sale
  straight back to whoever sold it to you never counts. (Wash trades and flips no longer complete "sell/buy/revenue".)
* The same errand is not dealt again for three days.

## 3. Tavern (`GET /puzzle`, `POST /puzzle/guess`)

Both responses gain `"class": {"solved": 1, "finished": 2, "of": 4}`: counts only, never names; NPCs and demo
visitors are not counted.

## 4. Crier

* `state.badges.crier_unread` (and `POST /crier/read`) now count **editions** (papers), not posts: the welcome notice
  is paper one, each close prints one more. `crier_read_count` on the player is the number of papers seen.
* LLM-polished leads come back in sentence case ("Bakers rejoice as bread prices climb"); names are kept.
* Edition `fishery` carries `band` (`teeming|steady|thinning|scarce|bare`, from `fun.harbour_band`); fishery items say
  "the harbour". `who.shop` / `who.shop_name` on items, the lead and `standings.merchants` are the CURRENT names (a
  renamed shop reads the same as on Shop Row); sentences already printed are not rewritten.
* New item kind `"window"`: "The best window on the Row: {shop}" (see cheers). `item.who` is the shop's owner face.

## 5. Shop Row cheers (new)

* `GET /shops/cheers`:
```json
{"day": 3, "stamps": [{"id":"window","label":"Lovely window"},{"id":"fair","label":"Fair prices"},{"id":"cheer","label":"Cheering you on"}],
 "shops": {"<player_id>": {"today": 2, "week": 2}},
 "mine": {"left_today": 1, "gave": null}}      // gave = {"to": player_id, "stamp": id} after you stamp
```
  Public counts only (today and the last 7 days), never who stamped what. Shops with no stamps are absent.
* `POST /shops/{player_id}/cheer {"stamp": "window"|"fair"|"cheer"}` -> `{"stamped": {"to","shop_name","stamp"}, "shop": {"today": 1}, "left_today": 0}`.
  One stamp a day per merchant (any shop). 400 sentences: `"You have used today's stamp. ..."`, `"A stamp for your own
  window? ..."`, `"There is no such shop."`, `"Pick one of the stamps on the Guild's table."`. Demo visitors and NPCs have no shops.
* The shop with the most different stampers that day (at least 2) is **the best window on the Row**: the close pays
  it 4 renown (`cheers.BEST_WINDOW_RENOWN`, event `best_window`) and the Crier prints an item for it.

## 6. Honours (new): `GET /honours`

```json
{"items": [{"id": "traveling_merchant", "name": "Saw the World", "kind": "honour", "earned": false, "day": null,
            "renown": 30, "hint": "Finish a run with the Traveling Merchant.",
            "reward": {"id": "hat_wayfarer", "name": "Wayfarer's Hat", "owned": false}},
           {"id": "master_angler", ..., "progress": {"have": 12, "need": 50}},
           {"id": "trophy:The Gilded Leviathan", "kind": "trophy", "hint": "Whispered about at the Docks. ...", "reward": null}],
 "earned": 0, "of": 13}
```
Earned items carry `day` and `hint: null`. `progress` appears on the counting honours (master_angler, harbour_steward,
puzzle_week, cloth_baron). `cloth_baron` (sell 40 cloth) and `monopolist` (hold a Crown licence) were named but never
awarded; the close now awards them. Trophy items carry `"art": "fish/moonlit_pike"` (the painted fish that stands in for it).

## 7. Gather preview (new) and `state.goods[].yield`

`GET /gather/preview` -> `{"day", "effort", "goods": [...], "weather": ["The drought has grain coming in at 45% of the usual. It lasts through day 5."]}`;
each good:
```json
{"good_id":"grain","name":"Grain","per_effort":1.35,"weather":0.45,"aptitude":true,
 "note":"The drought has grain coming in at 45% of the usual. It lasts through day 5.","until_day":6,
 "for_effort":{"5":{"plain":7,"rolled_at_least":5,"rolled_at_most":20,"rolled_typical":7}, "1":{...}, "10":{...}}}
```
`per_effort` is exactly what `gather` multiplies by (base x aptitude x weather). `plain` is what a non-rolled
`POST /gather` returns for that effort (`round(effort * per_effort)`). `note` is null on an ordinary day. The same object
is on every gatherable entry of `state.goods[].yield`. `state.world.ended_conditions` (new, additive):
`[{"kind":"drought","title":"...","goods":["grain"],"ended_day":10}]` for shocks that ended in the last two days;
`world.conditions` is unchanged (only what is in force).

## 8. Practice appeals: `POST /tutor/check/refine`

Same door as the written-answer refine loop, now also for multiple choice (bank items and Pip's generated ones):
send `{"question_id", "answer": "<why your answer holds up>"}` after a wrong counted answer.
```json
{"appeal": true, "upheld": true|false|null, "score": 92|null, "feedback": "...", "picked": "<the option text you chose>",
 "counted": true|false, "effort_gained": 0, "appeals_left": 2}
```
`upheld: null` means no live tutor (no key or budget): the reasoning is logged (event `check_appealed`) for the
instructor and nothing about mastery moves. Upheld = one extra piece of evidence at min(score, 85), weight 0.8; the key
never changes. 400s: too short (<12 chars), nothing answered yet, "that answer was marked right ...", already appealed
that item, three appeals today. Also: a good answer (>= 80) never lowers a seal; the daily letter now brings this
week's never-seen objectives first; Pip will not reason through today's Call It until it is sealed.

## 9. Playtest kit (`/dev`)

* Presets `apprentice`, `shopkeeper`, `tycoon` now fill the Docks catch book (3 / 6 / all 8 species; tycoon has every
  trophy and 12 releases) and Pip's Roost history (3 / 8 / 14 past days, right 50% / 65% / 80% of the time) with the
  call and right-call streaks. The preset response gains `catch_book` and `forecast_history`. History needs closed
  days: on a world at day 3 it holds days 0 to 2.
* `POST /dev/worlds/{id}/grant` accepts `catch_species` (add N unseen species) and `forecast_days` (add N past days
  of calls).
* Scene `finale` (also in `GET /dev/presets`.scenes): week 5+, the lighthouse fund announced and the Market Wars begun.
  `finale` before `clear` in the list.

## 10. Platform

* `enter_close` raises `RuntimeError` if the daily close is entered holding the world gate SHARED (two upgraders
  deadlock); every caller already takes the gate exclusively first.
* `locking.world_gate(..., timeout_ms)` is two statements instead of four (verified on postgres:16).
* File-backed SQLite (dev rigs) runs WAL with a 15 s busy timeout, so parallel playtests stop seeing "database is locked".
