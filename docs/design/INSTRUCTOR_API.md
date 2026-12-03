# INSTRUCTOR_API — the instructor console (stage 4, sections G and H)

Owner: `instructor`. Files: `backend/app/api/instructor.py`, `services/roster.py` (new), `services/interventions.py`
(preview, lessons), `services/digest.py`, `pedagogy/playbook.py`, `pedagogy/grades.py`, `pedagogy/demo_artifacts.py`,
`frontend/src/instructor.tsx`. Tests: `backend/tests/test_instructor_v2.py`. No migration (roster and lesson stamps live in
`World.config`). All JSON below was captured from a running server on freshly
seeded week-3 and week-4 worlds.

Every route is `/worlds/{world_id}/instructor/...`, needs the instructor's bearer token, and answers 403 to a student.
GETs never write. Mutating routes run under the world's exclusive gate (`deps.require_instructor`); the two slow ones
(`interventions/preview`, `digest/send`) take no gate. Refusals are `400 {"detail": "<sentence safe to toast>"}`.

## 1. What changed for other builders

- **`POST /join` now goes through the roster** (`services/roster.join_world`, hooked in `api/student.py`). With the roster
  off (the default) nothing changes. With it on, a join can be refused with a 400 the join screen can show as is (section 5).
  A personal code is typed into the same join box as `<class code>-<six characters>`; the body is still `{"join_code": "..."}`.
- `GET feed` gains `suspected_alts` and `roster_mode`. `GET dashboard`.`world` gains `roster_mode`.
- `GET interventions`.`goods[]` gains `anchor` and `last_close`; the payload gains `day` and `week`.
- `GET heatmap` gains `evidence`, `evidence_names`, and `los[].evidence`; `GET gradebook` rows gain `evidence`.
- `GET playbook` gains `forecasts`, `shop`, `evidence`; `forecasts[].metric` says what a Call It question measured.
- `GET gradebook.csv` is an attachment (same columns as before). It still needs the bearer token: fetch it, do not link to it.
- New: `GET/POST lessons`, `GET/POST roster`. `POST interventions/preview` now describes the effect in this world's figures.

## 2. Dashboard, feed, catalog

### GET dashboard
`200`
```json
{"world": {"id": "3cfec90c-3b6f-46ea-9717-87f53bdbdd87", "week": 4, "day": 25, "state": "active", "join_code": "32561a29", "market_rules": {"yields": {"grain": {"mult": 0.45, "until": 26}}, "ceilings": {}}, "smog": 0, "fish_stock": 379, "pacing": "calendar", "demo": false, "roster_mode": "open"}, "roster": [{"merchant": "Lena F.", "coins": 2628, "last_active_day": 25, "player_id": "91cf026a-f74b-425f-86e4-40671853a690"}, {"merchant": "Marcus J.", "coins": 2080, "last_active_day": 25, "player_id": "83d29885-402b-4677-9377-11c814722fd3"}, "... 10 more"], "vitals": [{"day": 0, "gini_bp": 803, "volume": 176, "active": 12, "smog": 0, "fish_stock": 303}, {"day": 1, "gini_bp": 1159, "volume": 282, "active": 11, "smog": 0, "fish_stock": 307}, "... 23 more"], "charts": {"grain": [{"day": -3, "close": 8, "volume": 8, "unfilled": 0}, {"day": -2, "close": 8, "volume": 7, "unfilled": 0}, "... 26 more"], "wood": [{"day": -3, "close": 7, "volume": 9, "unfilled": 0}, {"day": -2, "close": 7, "volume": 12, "unfilled": 0}, "... 26 more"], "wool": [{"day": -3, "close": 8, "volume": 12, "unfilled": 0}, {"day": -2, "close": 8, "volume": 11, "unfilled": 0}, "... 26 more"], "fish": [{"day": -3, "close": 46, "volume": 7, "unfilled": 0}, {"day": -2, "close": 46, "volume": 14, "unfilled": 0}, "... 26 more" ...
```
`charts[good][]` is `{day, close, volume, unfilled}` from the official daily snapshots. `roster[]` is enrolled students only
(no townsfolk, no demo visitors).

### POST close-day `{"expected_day": 19}` and POST advance-week `{"expected_week": 3}`
Both fields are optional and are what the console now sends: the day and week the button was showing.
`200`
```json
{
 "world_day": 19,
 "produced": {
  "grain": 20,
  "wood": 36,
  "wool": 36,
  "flour": 3,
  "bread": 7,
  "cloth": 8,
  "garments": 4,
  "herbs": 4
 },
 "retail_sold": 15,
 "rent_paid": 635,
 "moments": 0,
 "gini_bp": 2589,
 "volume": 36,
 "active": 1
}
```
A second click:
`400`
```json
{
 "detail": "day 19 is already closed: the world is on day 20 now"
}
```
`400`
```json
{
 "detail": "week 2 has already been advanced: the world is in week 3 now"
}
```

### GET feed
`200`
```json
{
 "moments": [
  {
   "id": "1283312c-9ea0-428b-9652-0226c7a3b2f3",
   "day": 21,
   "kind": "price_spike",
   "severity": "notable",
   "summary": "Grain spiked to 17, up from a recent average of 11. Worth asking the class whether supply shifted or demand did.",
   "payload": {
    "good": "grain",
    "close": 17,
    "z": 1.31
   }
  },
  {
   "id": "ec123c96-9ec8-40e5-a0ea-73023756fff1",
   "day": 20,
   "kind": "market_concentration",
   "severity": "alert",
   "summary": "Lena F. bought 18 of the last 33 units of flour traded (55%). If a corner is forming, this is an early chance to teach monopoly, or to bring an antitrust action.",
   "payload": {
    "good": "flour",
    "share": 0.55,
    "player_id": "91cf026a-f74b-425f-86e4-40671853a690"
   }
  },
  "... 10 more"
 ],
 "interventions": [
  {
   "day": 24,
   "kind": "demand_shock",
   "params": {
    "goods": [
     "tools",
     "garments"
    ],
    "price_mult": 0.7,
    "qty_mult": 0.6,
    "days": 2
   },
   "crier": "A quiet spell falls over the market."
  },
  {
   "day": 21,
   "kind": "repeal_ceiling",
   "params": {
    "good": "bread"
   },
   "crier": "The Bread Decree is repealed. The Crown is baffled by empty shelves."
  },
  "... 3 more"
 ],
 "suspected_alts": [],
 "roster_mode": "open"
}
```

`suspected_alts[]` (empty in an ordinary class) lists accounts whose record looks like a second account passing wealth to a
first. Computed on every read from lane trades and Shop Row purchases; nothing is stored. An account is listed when at least
80% of its dealing with classmates (by coppers) is with one classmate, that dealing is more than pocket change, the account
has answered nothing or is worth under 30% of a new account, and either there are three or more deals or the deals are a
round trip at a loss (bought a good from the partner and sold the same good back for less: two deals are enough). Of two
accounts that each fit, only the poorer is listed. Staged for real on a scratch world (a new account bought garments from one
classmate's shelf at 182 and sold them back at 103):
`200`
```json
[
 {
  "player_id": "70eb8065-41b9-4fa1-b228-80e01331bd39",
  "merchant": "M. Tester",
  "email": "maya.second@agora-u.edu",
  "counterpart": {
   "player_id": "049cffb1-3f5f-406e-b7b1-61b4e92d73a4",
   "merchant": "Diego R.",
   "email": "qascr2.student04@agora-u.edu"
  },
  "share": 1.0,
  "coppers": 285,
  "deals": 2,
  "paid": 182,
  "received": 103,
  "day_lo": 19,
  "day_hi": 19,
  "round_trip_loss": 79,
  "severity": "notable",
  "reasons": [
   "100% of its dealing with classmates is with Diego R. (285 coppers over 2 deals, day 19)",
   "it bought garments from Diego R. at 182 coppers and sold garments back at 103 (79 coppers handed over that way)",
   "it has answered no check, rush question or forecast"
  ],
  "summary": "M. Tester may be a second account for Diego R.: 100% of its dealing with classmates is with Diego R. (285 coppers over 2 deals, day 19); it bought garments from Diego R. at 182 coppers and sold garments back at 103 (79 coppers handed over that way); it has answered no check, rush question or forecast."
 }
]
```
`severity` is `alert` when the account is both idle and emptied, else `notable`. Emails appear here and nowhere on a student route.

### GET interventions
`200`
```json
{
 "catalog": {
  "tax": {
   "params": [
    "good",
    "per_unit"
   ],
   "blurb": "Per-unit tax on sellers."
  },
  "...": "15 more kinds"
 },
 "goods": [
  {
   "id": "grain",
   "name": "Grain",
   "unlock_week": 1,
   "anchor": 8,
   "last_close": 17
  },
  {
   "id": "wood",
   "name": "Wood",
   "unlock_week": 1,
   "anchor": 7,
   "last_close": 4
  }
 ],
 "day": 25,
 "week": 4,
 "roster": [
  {
   "player_id": "96a81b24-80e5-4bba-a002-0b2812837f32",
   "merchant": "Maya T."
  }
 ]
}
```

### POST interventions/preview `{kind, params}`
Read-only, never an error status: an intervention that would be refused says why in the text.
`200`
```json
{
 "preview": "Sellers of garments pay 20 coppers on every unit sold, about 11% of the last close (189). Expect the price buyers pay to rise by less than 20, sellers to keep less, and volume to fall."
}
```
`200`
```json
{
 "preview": "A ceiling of 150 coppers on bread is below its last close (194), so it will bind: trades thin out, sellers withdraw stock, and the shortage appears as unfilled demand on the price chart."
}
```
`200`
```json
{
 "preview": "Each of the 12 merchants in this world receives 100 coppers (1,200 in all). More coppers chase the same goods, so expect prices to drift up."
}
```
`200`
```json
{
 "preview": "This cannot run as entered: a tax cannot be less than 0."
}
```

### POST interventions `{kind, params, schedule_day?, headline?}`
`200`
```json
{
 "kind": "tax",
 "crier": "A levy of 20 coppers per garments sold. The Crown thanks you."
}
```
`200`
```json
{
 "scheduled": true,
 "day": 22
}
```
`400`
```json
{
 "detail": "a tax cannot be less than 0"
}
```

## 3. Lessons: several related interventions behind one click

Four lessons: `ceiling_shortage` (drought, bread ceiling two days later, repeal three days after that), `floor_surplus`
(wool floor at 1.5x the last close, withdrawn after four days), `tax_wedge` (15% per-unit tax on garments for four days),
`commons_rescue` (fishery closed two days, then reopened under a quota of three). The first step runs through the ordinary
`execute`, later steps are ordinary scheduled interventions that fire at the daily close, so students see each as Crier news.

### GET lessons[?start_day=N]
The preview: the exact steps, days and prices one click would produce in this world now (or from `start_day`).
`200`
```json
{
 "day": 25,
 "week": 4,
 "lessons": [
  {
   "id": "ceiling_shortage",
   "title": "A price ceiling that binds",
   "concept": "Price ceilings and shortages (OpenStax Ch. 3), elasticity (Ch. 5)",
   "from_week": 2,
   "summary": "A drought cuts the grain supply, bread becomes dearer, and two days later a ceiling holds bread at its pre-drought price. The ceiling binds: sellers withdraw and unfilled demand appears. The repeal three days after that lets the class watch the market refill.",
   "steps": [
    {
     "day": 25,
     "when": "now",
     "kind": "supply_shock",
     "params": {
      "good": "grain",
      "price_mult": 1.6,
      "qty_mult": 0.45,
      "days": 6,
      "gather_mult": 0.45,
      "downstream": [
       "flour",
       "bread"
      ]
     },
     "what": "Drought: grain supply falls for six days, and flour and bread follow.",
     "crier": "Drought! The fields crack and the grain withers."
    },
    {
     "day": 27,
     "when": "at the close of day 27",
     "kind": "price_ceiling",
     "params": {
      "good": "bread",
      "anchor": "pre_shock"
     },
     "what": "Ceiling on bread at its last close before the drought. Bread last closed at 194.",
     "crier": "The Royal Granary decrees: bread shall not exceed its old price!"
    },
    "... 1 more"
   ],
   "ends_day": 30,
   "watch": [
    "Bread's unfilled demand on the Dashboard price chart once the ceiling is in.",
    "The Feed for seller withdrawal and shortage cards.",
    "... 1 more"
   ],
   "debrief": [
    "Who got bread under the ceiling, and who went without?",
    "What did bakers do with loaves they would not sell at the capped price?",
    "... 1 more"
   ],
   "conflicts": [],
   "available": true,
   "unavailable_reason": null
  }
 ]
}
```
`available: false` comes with `unavailable_reason` (a good not yet unlocked, the world not running, or the same lesson
launched within the last 7 days). `conflicts[]` lists rules already in force that the lesson would replace.

### POST lessons `{"lesson_id": "commons_rescue", "start_day"?: N}`
All or nothing. Without `start_day` the first step runs now.
`200`
```json
{
 "lesson": "commons_rescue",
 "title": "The commons: closure, then a quota",
 "start_day": 19,
 "executed": [
  {
   "day": 19,
   "kind": "fishery_season",
   "params": {
    "closed": true
   },
   "crier": "The fishery is CLOSED until the stocks recover."
  }
 ],
 "scheduled": [
  {
   "day": 21,
   "kind": "fishery_season",
   "params": {
    "closed": false
   }
  },
  {
   "day": 21,
   "kind": "fishing_quota",
   "params": {
    "per_player_per_day": 3
   }
  }
 ]
}
```
`400`
```json
{
 "detail": "This lesson was launched on day 19; its steps are still playing out. It can be launched again from day 26."
}
```

## 4. Mastery, gradebook, playbook, Monday Brief

### GET heatmap
`evidence` counts the records behind the estimates by source: `check` (tutor checks and practice), `rush` (the question after
a Shop Rush), `forecast` (Call It: the call, the reason chosen, the written because). `scores` are per-mille (964 = 96.4%).
`200`
```json
{"los": [{"id": "ch2-scarcity", "text": "Explain why scarcity — wanting more than the available resources can provide — forces every chooser to give something up, and distinguish scarcity from a shortage.", "short": "Scarcity & choice", "bloom": "Understand", "week": 1, "class_avg": 66, "assessed": 12, "item_count": 5, "sample_items": ["Scarcity, to an economist, means:", "Which of these would actually END scarcity?"], "evidence": {"check": 45, "rush": 0, "forecast": 0}}], "students": [{"player_id": "9e185f8c-ae4d-4d9f-b68a-3afc1794027c", "merchant": "Amara O.", "scores": {"ch2-scarcity": 964, "ch2-opportunity-cost": 964, "ch2-budget-constraint": 856, "ch2-comparative-advantage": 770, "ch2-marginal-thinking": 784, "ch3-demand-vs-qd": 576, "ch3-shift-vs-movement": 921, "ch3-equilibrium": 993, "ch3-shortage-surplus": 963, "ch5-elasticity-def": 911, "ch5-determinants": 540, "ch5-total-revenue": 682, "ch3-price-ceiling": 487, "ch3-deadweight": 900}, "avg": 83, "assessed": 18}], "class_avg": 76, "evidence": {"check": 740, "rush": 168, "forecast": 298}, "evidence_names": {"check": "Tutor checks and practice", "rush": "Shop Rush questions", "forecast": "Call It forecasts"}}
```

### GET gradebook, GET gradebook.csv, GET scores
`200`
```json
[
 {
  "player_id": "9e185f8c-ae4d-4d9f-b68a-3afc1794027c",
  "email": "qaw4.student05@agora-u.edu",
  "merchant": "Amara O.",
  "participation": 1.0,
  "mastery": 0.826,
  "grade": 0.913,
  "los_assessed": 18,
  "los_total": 18,
  "evidence": {
   "check": 58,
   "rush": 12,
   "forecast": 26
  }
 }
]
```
`200`
```json
{
 "content-type": "text/csv; charset=utf-8",
 "content-disposition": "attachment; filename=\"agora-gradebook-week4-day25.csv\"",
 "cache-control": "no-store",
 "body_first_lines": [
  "email,merchant,participation,mastery,grade,los_assessed,los_total",
  "qaw4.student05@agora-u.edu,Amara O.,1.0,0.826,0.913,18,18",
  "qaw4.student04@agora-u.edu,Diego R.,1.0,0.644,0.822,18,18"
 ]
}
```
Without the token (what the old "Export CSV" link did):
`401`
```json
{
 "detail": "missing bearer token"
}
```
`200`
```json
[
 {
  "email": "qaw4.student05@agora-u.edu",
  "score": 91.3,
  "max_score": 100,
  "world_week": 4
 }
]
```

### GET playbook[?week=N]
Keys: `week`, `concept`, `what_happened`, `interventions`, `charts`, `forecasts`, `shop`, `evidence`, `discussion_questions`, `misconceptions`, `suggested_next`, `markdown`. `markdown` is renderer-safe (no stray asterisks,
one block per line). One `forecasts[]` entry:
`200`
```json
{
 "day": 15,
 "template": "lanterns_out",
 "kicker": "The lanterns have gone out",
 "prompt": "The lanterns have gone out and the revelers are heading home. Garments settled at 253 yesterday. Where will they settle today?",
 "good": "garments",
 "lo_id": "ch3-shortage-surplus",
 "lo_short": "Shortage & surplus",
 "metric": "close",
 "outcome": {
  "option": "down",
  "label": "Lower",
  "actual": 214,
  "base": 253,
  "explanation": "Garments settled at 214 for the day (the average of the day's trades by units, held inside the town's price band; yesterday 253). The price fell. Demand shifted back left, and goods made for the crowd were left with too few buyers."
 },
 "calls": 9,
 "right": 8,
 "split": {
  "down": 8,
  "same": 1
 },
 "misconception": null
}
```
A price question (`metric: "close"`) settles on the day price (the day's trades averaged by units, held inside the town's
band), which can differ from the close on the Dashboard chart; the playbook calls it "day price" and says so once.
In a demo world weeks 3 and 4 return the curated playbook (`"canned": true`): committed prose, every figure read from that
world at request time; when the scripted beats are missing it falls back to the live playbook.

### GET digest/preview[?week=N], POST digest/send, GET/POST digest/settings
`200`
```json
{
 "subject": "Monday Brief — Econ 101, Week 3: Flour up 84%",
 "markdown": "## The sixty-second version\n- **Flour** climbed 84% this week (96 → 177).\n- 12 students · participation 100% · mastery 7 ...",
 "html": "<div style=\"background:#efe9d8;padding:24px 12px;font-family:Georgia,'Times New Roman',serif;\">\n  <div style=\"max-width: ...",
 "to": "you@your-university.edu",
 "attachments": [
  "agora-gradebook-week3.csv"
 ],
 "enabled": true
}
```
`200`
```json
{
 "sent_to": "qascr.instructor@agora-u.edu",
 "week": 2
}
```
`200`
```json
{
 "enabled": true,
 "last_sent_week": 0,
 "demo": false
}
```
`400`
```json
{
 "detail": "The shared demo world does not send email. Use Preview to read this week's brief."
}
```

## 5. The class roster (optional; off by default)

Modes: `open` (anyone with the class code), `emails` (only accounts whose address is listed), `codes` (each student joins
with a personal code, usable once). Students already in the class always stay. Disabled in the demo world.

### GET roster
`200`
```json
{
 "mode": "open",
 "join_code": "32561a29",
 "emails": [],
 "seats": [],
 "members": [
  {
   "player_id": "9e185f8c-ae4d-4d9f-b68a-3afc1794027c",
   "merchant": "Amara O.",
   "email": "qaw4.student05@agora-u.edu",
   "listed": true,
   "seat": null
  }
 ],
 "unlisted": [],
 "counts": {
  "members": 12,
  "listed_emails": 0,
  "emails_joined": 0,
  "seats": 0,
  "seats_claimed": 0,
  "unlisted": 0
 }
}
```

### POST roster
Body, every field optional: `{"mode": "open|emails|codes", "add_emails": "pasted text or [..]", "remove_emails": [..],
"list_current": true, "new_seats": 6, "seat_label": "Section A", "revoke_seats": ["ABC234"]}`. Returns the roster view plus
`rejected[]` (pasted entries that are not addresses).
`200`
```json
{
 "mode": "emails",
 "emails": [
  {
   "email": "qascr.student05@agora-u.edu",
   "joined": true
  },
  {
   "email": "qascr.student04@agora-u.edu",
   "joined": true
  }
 ],
 "counts": {
  "members": 12,
  "listed_emails": 14,
  "emails_joined": 12,
  "seats": 6,
  "seats_claimed": 0,
  "unlisted": 0
 },
 "rejected": [
  "not-an-email"
 ]
}
```
`200`
```json
{
 "mode": "codes",
 "seats": [
  {
   "seat": "VPFTHV",
   "join_with": "e3a6b384-VPFTHV",
   "label": "",
   "claimed": false,
   "merchant": null
  },
  {
   "seat": "K77G3V",
   "join_with": "e3a6b384-K77G3V",
   "label": "",
   "claimed": false,
   "merchant": null
  }
 ],
 "counts": {
  "members": 12,
  "listed_emails": 14,
  "emails_joined": 12,
  "seats": 8,
  "seats_claimed": 0,
  "unlisted": 12
 }
}
```
`400`
```json
{
 "detail": "This is the shared demo world. It runs and resets itself, so lifecycle controls are disabled here. Interventions and lessons remain available."
}
```

### What a student's `POST /join` answers when the roster is on
`400`
```json
{
 "detail": "This class uses a roster and walk.in@agora-u.edu is not on it. Sign in with your university address, or ask your instructor to add this one."
}
```
`400`
```json
{
 "detail": "This class hands out personal join codes. Enter the whole code your instructor gave you: the class code, a dash, then your own six characters."
}
```
`200`
```json
{
 "world_id": "312bf917-c157-490d-8d21-29682af60e22",
 "player_id": "a2383f44-758a-4c35-9b12-e29a155a783a",
 "merchant": "Walk In",
 "aptitude": "grain"
}
```
`400`
```json
{
 "detail": "That personal code has already been used by another account. Ask your instructor for a new one."
}
```

## 6. The finale (read-only, added by the finale builder)
`GET finale` returns `{tournament, project}`; see `FINALE_API.md`. The console does not show it yet.
`200`
```json
{"tournament": {"status": "idle", "today": 25, "first_day": null, "last_day": null, "houses": [], "merchants": [], "honours": [], "schedule": [], "rules": {"sources": [{"key": "renown", "label": "Renown earned", "unit": "renown", "points": 1, "cap": 120, "where": "guild"}, {"key": "stars", "label": "Rush stars", "unit": "stars", "points": 6, "cap": 15, "where": "shop"}, "... 3 more"], "bonus_per_member": 40, "lines": ["Everything you do on the four days scores for your house: renown, rush stars, ...
```
