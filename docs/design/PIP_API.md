# PIP_API: Pip and learning, backend (pipbe, Stage 3 A items 1-4)

Everything here is under `/worlds/{wid}` and needs the student's bearer token. All JSON below was captured
from a live server running this code (own SQLite, seeded week-3 world, no API key, so the canned paths).
Source files: `app/services/forecast.py`, `app/api/forecast.py`, `app/pedagogy/tutor.py`,
`app/pedagogy/evidence.py`, `app/api/tutor.py`. Migration `b8d4f6a0c2e5` (tables `forecasts`, `forecast_picks`).
Tests: `tests/test_pip_v2.py`.

## 0. What changed for the frontend, in one screen

| Thing | Before | Now |
|---|---|---|
| Daily check | `GET /tutor/check` re-serves forever | One **letter** a day: same question all day, `{done, answered_today:true}` once answered |
| MCQ choices | bank order | shuffled per student; `choice_ids[i]` is the ORIGINAL index of `choices[i]`; **send `choice_ids[i]` as `answer`** |
| Answer response | `{correct, score, feedback, effort_gained}` | adds `counted`, `correct_choice`, `correct_pos`, `choice_ids`, `class_split` (and `not_counted_reason`) |
| `state.check_available` | true until the bank is exhausted | true only while today's letter is unanswered |
| `GET /tutor/mastery` | pct + attempts | adds `band`, `next_band`, `sources`, `recent`, `chapter` |
| New | | `GET /tutor/ledger`, `GET/POST /forecast`, `GET /forecast/history`, `state.badges.forecast_open`, `dawn.forecast` |

No endpoint was removed. Auto-opening a quiz anywhere is a frontend decision; the API never asks for it.

## 1. Call It, the daily forecast

One question per world day, the same for the whole class. It is built when the day opens (inside the close that
ends the day before; a world's very first day builds on first call) from PUBLIC state only: yesterday's closes,
the conditions the Crier announced (`dawn.conditions`), the rule books, the fishery gauge. The close resolves it
from the real tape. GET never writes: if the row does not exist yet GET returns the question it WOULD be, with
`id: null`, and the first POST creates the row.

### GET /forecast

```json
{
  "today": {
    "id": "21db7f23-6a65-4b57-b5cc-70351632a795",
    "day": 18,
    "template": "drought_downstream",
    "kicker": "Grain is short",
    "prompt": "Grain is scarce, and bread is made from it. Bread closed at 272 yesterday. Where will it close today?",
    "options": [
      {
        "id": "up",
        "label": "Higher",
        "detail": "305 coppers or more"
      },
      {
        "id": "same",
        "label": "About the same",
        "detail": "240 to 304 coppers"
      },
      {
        "id": "down",
        "label": "Lower",
        "detail": "239 coppers or less"
      }
    ],
    "reasons": [
      {
        "id": "r1",
        "text": "Makers have bread in store, so the price holds until the stores run low."
      },
      {
        "id": "r2",
        "text": "Bread is not grain, so a grain shortage cannot touch it."
      },
      {
        "id": "r3",
        "text": "Costlier, scarcer grain means millers and bakers make less, so supply shrinks and the price rises."
      },
      {
        "id": "r4",
        "text": "Buyers cut back when prices climb, and fewer sales can pull the close down."
      }
    ],
    "good_id": "bread",
    "good_name": "Bread",
    "metric": "close",
    "unit": "coppers",
    "context": {
      "series": [
        154,
        167,
        225,
        237,
        173,
        154,
        272
      ],
      "condition": null,
      "base": 272,
      "up_at": 305,
      "down_at": 239,
      "unit": "coppers"
    },
    "lo": {
      "id": "ch3-equilibrium",
      "short": "Equilibrium"
    },
    "state": "open",
    "closes_in_s": 53634,
    "mine": null,
    "rewards": {
      "right": {
        "1": {
          "coins": 5,
          "renown": 4
        },
        "2": {
          "coins": 10,
          "renown": 8
        },
        "3": {
          "coins": 18,
          "renown": 12
        }
      },
      "called": {
        "renown": 2
      },
      "unsure_wrong": {
        "1": 2,
        "2": 1,
        "3": 0
      }
    }
  },
  "yesterday": {
    "id": "d7e4d8f8-4107-4973-a894-9f8f0b412e09",
    "day": 17,
    "template": "drought_grain",
    "kicker": "The drought",
    "prompt": "The drought has withered the fields, so less grain is coming to market. Grain closed at 6 yesterday. Where will it close today?",
    "options": [
      {
        "id": "up",
        "label": "Higher",
        "detail": "8 coppers or more"
      },
      {
        "id": "same",
        "label": "About the same",
        "detail": "5 to 7 coppers"
      },
      {
        "id": "down",
        "label": "Lower",
        "detail": "4 coppers or less"
      }
    ],
    "reasons": [
      {
        "id": "r1",
        "text": "A drought hurts farmers, so the price of what they sell must fall.",
        "sound": false
      },
      {
        "id": "r2",
        "text": "Anyone with grain in the barn sells early out of worry, which briefly swamps the buyers.",
        "sound": false
      },
      {
        "id": "r3",
        "text": "Millers hold grain in store, so the shortage takes a few days to bite.",
        "sound": false
      },
      {
        "id": "r4",
        "text": "Less grain reaches the market, so supply shifts left and the price rises.",
        "sound": true
      }
    ],
    "good_id": "grain",
    "good_name": "Grain",
    "metric": "close",
    "unit": "coppers",
    "context": {
      "series": [
        6,
        5,
        5,
        5,
        5,
        7,
        6
      ],
      "condition": {
        "kind": "drought",
        "title": "Drought! The fields crack and the grain withers.",
        "art": "events/drought"
      },
      "base": 6,
      "up_at": 8,
      "down_at": 4,
      "unit": "coppers"
    },
    "lo": {
      "id": "ch3-shift-vs-movement",
      "short": "Shift vs. movement"
    },
    "state": "resolved",
    "outcome": {
      "option": "up",
      "label": "Higher",
      "actual": 17,
      "base": 6,
      "void": false
    },
    "mine": {
      "pick": "up",
      "pick_label": "Higher",
      "confidence": 1,
      "reason": "r4",
      "reason_text": "Less grain reaches the market, so supply shifts left and the price rises.",
      "because": null,
      "revisions": 0
    },
    "correct": true,
    "reward": {
      "coins": 5,
      "renown": 9,
      "reason_score": 100,
      "reason_note": "sound",
      "because_score": null,
      "streak": 14,
      "right_streak": 1
    },
    "class_split": {
      "n": 9,
      "options": [
        {
          "id": "up",
          "label": "Higher",
          "n": 8,
          "pct": 89,
          "mine": true
        },
        {
          "id": "same",
          "label": "About the same",
          "n": 0,
          "pct": 0,
          "mine": false
        },
        {
          "id": "down",
          "label": "Lower",
          "n": 1,
          "pct": 11,
          "mine": false
        }
      ]
    },
    "explanation": "Grain closed at 17 (yesterday 6). The price rose. A drought is a shift of supply to the left: less grain at every price, so the price climbs."
  },
  "streak": {
    "days": 14,
    "best": 14,
    "right": 1,
    "right_best": 1
  }
}
```

Reading it:
- `today.options` are always the ids `up | same | down`, labelled for the metric (`Higher / About the same /
  Lower`, `More / About the same / Fewer`, `Fuller / About level / Lower`, `Thicker / About the same / Clearer`).
  `detail` states the thresholds in the metric's unit, so the line between answers is visible.
- `today.reasons` are 3 or 4 chips (`r1`...). Their order is shuffled per question. The server keeps which chip is
  sound for which answer; the client never sees it until after the close (`yesterday.reasons[].sound`).
- `today.context`: `series` (up to 7 recent closes, oldest first, for a sparkline; empty for non-price
  questions), `base` / `up_at` / `down_at` / `unit`, and `condition` (`{kind, title, art}` for the announced
  catalyst; `art` is an events painting slot like `events/festival`; null when there is none).
- `today.metric` is `close` (a good's closing price), `volume` (units of one good that changed hands),
  `total_volume`, `stock` (harbour fish) or `smog` (haze). `good_id` / `good_name` are null for the last three.
- `today.lo` is the learning objective the reason is evidence for (`id`, plain `short`).
- `today.closes_in_s` is seconds to the next nightly close, or null if the world never closes.
- `today.rewards` is the pay table so the UI can show the feather stakes: `right[n]` = coppers and renown when
  right with `n` feathers; `called.renown` is paid for calling it at all; `unsure_wrong[n]` is a small renown
  crumb for honest doubt when wrong. Streak days add up to +3 renown on top. Nothing is ever taken away.
- `today.mine` is null until the student calls it, then `{pick, pick_label, confidence, reason, reason_text,
  because, revisions}`.
- `today` is null if the world is not live (draft, epilogue, archived) or no template applies.
- `yesterday` is the most recent RESOLVED (or void) question, with the student's call and the class split, or null.
- `streak`: `days` = consecutive forecast days called (alive only if the last call was on the previous forecast
  day), `right` = consecutive days called AND right; `best` / `right_best` are lifetime. Updated at resolution.

### POST /forecast

Body: `{"pick": "up"|"same"|"down" (an index 0-2 also works), "confidence": 1|2|3, "reason": "<chip id>",
"because": "<optional, up to 240 characters>"}`. One call per day; calling again BEFORE THE CLOSE revises it
(same row, `revisions` counts up). Returns the same body as GET, so `today.mine` is set.

```json
{
  "today.mine": {
    "pick": "up",
    "pick_label": "Higher",
    "confidence": 2,
    "reason": "r1",
    "reason_text": "Makers have bread in store, so the price holds until the stores run low.",
    "because": "Less grain gets to the mill, so there is less bread to sell.",
    "revisions": 0
  },
  "streak": {
    "days": 14,
    "best": 14,
    "right": 1,
    "right_best": 1
  }
}
```

Errors (HTTP 400 `{"detail": ...}`, 422 for out of range numbers):

```json
{
  "detail": "Choose the reason that best fits your call."
}
{
  "detail": [
    {
      "type": "less_than_equal",
      "loc": [
        "body",
        "confidence"
      ],
      "msg": "Input should be less than or equal to 3",
      "input": 7,
      "ctx": {
        "le": 3
      }
    }
  ]
}
```

`because` of 12 or more characters is graded when posted (the LLM grader, or the keyword fallback with no key; at
most 3 graded revisions a day). The score is hidden until the close.

### Resolution (the nightly close)

`services/close.py` calls `forecast.resolve_today` after the day's snapshot, production and fishery step, and
`forecast.open_today` after the new day opens. Both are wrapped so an error can never stop the close.
- The actual value is read from the tape (`PriceSnapshot` close or volume; `world.fish_stock`; `world.smog`).
  `up` if value >= `up_at`, `down` if <= `down_at`, else `same`. No tape for the good that day: the question is
  **void** (`state: "void"`), nobody is marked, and everyone who called still gets the called renown.
- Pay (once, through the ledger): `adjust_coins` plus a `forecast_reward` event for coppers; `renown.award(...,
  "forecast")` for renown (so rank-ups arrive through the normal renown event).
  Right: coppers {1:5, 2:10, 3:18} and renown {1:4, 2:8, 3:12} by feathers. Calling it: +2 renown, plus 1 per
  streak day after the first (max +3). Wrong: +2, +1, +0 renown for 1, 2, 3 feathers (honest doubt earns a crumb).
- Evidence (`pedagogy/evidence.record_evidence`, source `forecast`, the template's objective), whatever the luck:
  the reason chip graded by the hidden key (100 for the sound chip that matches your answer, about 60 for a
  defensible alternative, a chip that argues for a different answer than you picked caps at 30, a fallacy 0 to
  20), weight 0.5; the outcome when right, score 100, weight 0.2 (a miss writes nothing, so luck never hurts);
  the `because` line when it scored 40 or more, weight 0.5.

### yesterday, and the dawn report

`GET /forecast` -> `yesterday` and `GET /dawn` -> `forecast` (for the closed day; null if there was none) share one
shape (the example is the dawn block; `options` and `context` are as in `today`, and `reasons[]` here are
`{id, text, sound}` so the UI can show which chip was the sound one):

```json
{
  "id": "d7e4d8f8-4107-4973-a894-9f8f0b412e09",
  "day": 17,
  "template": "drought_grain",
  "kicker": "The drought",
  "prompt": "The drought has withered the fields, so less grain is coming to market. Grain closed at 6 yesterday. Where will it close today?",
  "reasons": [
    {
      "id": "r1",
      "text": "A drought hurts farmers, so the price of what they sell must fall.",
      "sound": false
    },
    {
      "id": "r2",
      "text": "Anyone with grain in the barn sells early out of worry, which briefly swamps the buyers.",
      "sound": false
    },
    {
      "id": "r3",
      "text": "Millers hold grain in store, so the shortage takes a few days to bite.",
      "sound": false
    },
    {
      "id": "r4",
      "text": "Less grain reaches the market, so supply shifts left and the price rises.",
      "sound": true
    }
  ],
  "good_id": "grain",
  "good_name": "Grain",
  "metric": "close",
  "unit": "coppers",
  "lo": {
    "id": "ch3-shift-vs-movement",
    "short": "Shift vs. movement"
  },
  "state": "resolved",
  "outcome": {
    "option": "up",
    "label": "Higher",
    "actual": 17,
    "base": 6,
    "void": false
  },
  "mine": {
    "pick": "up",
    "pick_label": "Higher",
    "confidence": 1,
    "reason": "r4",
    "reason_text": "Less grain reaches the market, so supply shifts left and the price rises.",
    "because": null,
    "revisions": 0
  },
  "correct": true,
  "reward": {
    "coins": 5,
    "renown": 9,
    "reason_score": 100,
    "reason_note": "sound",
    "because_score": null,
    "streak": 14,
    "right_streak": 1
  },
  "class_split": {
    "n": 9,
    "options": [
      {
        "id": "up",
        "label": "Higher",
        "n": 8,
        "pct": 89,
        "mine": true
      },
      {
        "id": "same",
        "label": "About the same",
        "n": 0,
        "pct": 0,
        "mine": false
      },
      {
        "id": "down",
        "label": "Lower",
        "n": 1,
        "pct": 11,
        "mine": false
      }
    ]
  },
  "explanation": "Grain closed at 17 (yesterday 6). The price rose. A drought is a shift of supply to the left: less grain at every price, so the price climbs."
}
```

- `outcome.void` true means no tape; `outcome.option / label / actual / base` say what happened.
  `explanation` is one line with the real numbers, ready to show.
- `class_split` is null until at least 3 classmates called it (it never points at people); visitors and NPCs are
  not counted. `options[].mine` marks the viewer's own pick.
- `reward` is null if the student did not call it. `reason_note` is `sound | partial | tempting`.
- The empty dawn report (no day closed yet) carries `forecast: null`. Older closed days still resolve
  (`GET /dawn?day=`).

### GET /forecast/history?limit=14

```json
{
  "items": [
    {
      "day": 17,
      "kicker": "The drought",
      "lo": "ch3-shift-vs-movement",
      "pick": "up",
      "correct": true,
      "confidence": 1,
      "reward": {
        "coins": 5,
        "renown": 9,
        "reason_score": 100,
        "reason_note": "sound",
        "because_score": null,
        "streak": 14,
        "right_streak": 1
      }
    },
    {
      "day": 16,
      "kicker": "The lanterns have gone out",
      "lo": "ch3-shortage-surplus",
      "pick": "up",
      "correct": false,
      "confidence": 2,
      "reward": {
        "coins": 0,
        "renown": 6,
        "reason_score": 40,
        "reason_note": "partial",
        "because_score": null,
        "streak": 13,
        "right_streak": 0
      }
    }
  ]
}
```

### Badges

`GET /state` -> `badges.forecast_open` is true when there is a question today (or none created yet in a live
world) and this student has not called it. With the other hub badges:

```json
{
  "check_ready": true,
  "forecast_open": true,
  "dawn_pending": true
}
```

### The questions (18 templates, `forecast.TEMPLATES`)

Catalyst templates (they trigger from public facts): `ceiling_volume`, `ceiling_lifted`, `festival_eve`,
`festival_on`, `lanterns_out`, `drought_grain`, `drought_downstream`, `quiet_spell`, `caravan_rush`,
`licence_auction`, `charter_choice`, `gray_skies`, `soot_levy`, `harbour_quota`, `market_wars`. Quiet-day
templates: `quiet_jump`, `quiet_slide`, `quiet_commons`, `quiet_close`. Every scripted beat in
`template.standard_script` has its own template; a test runs a bare 49-day world and asserts it. Selection:
catalysts beat quiet days, never the same template and good two days running if there is a choice, then the
least-used template in this world goes first. The "about the same" band is at least 3% to 25% of the base (by
metric) and at least 60% of the good's recent day-to-day swing, so it is a fair call in a jumpy thin market.

## 2. Checks without the exploits

### GET /tutor/check (today's letter) and GET /tutor/check?lo=<id> (practice)

```json
{
  "question_id": "w2-shift-1",
  "kind": "mcq",
  "prompt": "The Lantern Festival raised garment prices. On the garment market diagram, the festival itself was:",
  "choices": [
    "A movement along the demand curve",
    "A rightward shift of the demand curve",
    "A leftward shift of the supply curve",
    "A movement along the supply curve"
  ],
  "choice_ids": [
    0,
    1,
    2,
    3
  ],
  "los": [
    "Given a market event, determine whether it shifts the supply or demand curve or moves the market along a curve, and predict the direction of the change."
  ],
  "lo_ids": [
    "ch3-shift-vs-movement"
  ],
  "diagram": null,
  "bloom": "Analyze",
  "generated": false,
  "daily": false
}
```

- `choices` are in THIS student's order and stay in that order on every request (no refresh-peeking).
  `choice_ids[i]` is the bank's original index of `choices[i]`. Free questions have `choices: []`.
- `daily: true` marks the letter. Once it is answered (an attempt today for that question; practice does not
  count) the letter endpoint returns the following and `state.check_available` / `badges.check_ready` turn false:

```json
{"done": true, "answered_today": true, "message": "Today's letter is answered. Pip will have another tomorrow, and the Study has practice whenever you like."}
```

  `answered_today: false` with `done: true` means there is nothing left to ask. The letter is chosen only from what
  happened BEFORE today, so it does not change as the student plays. Practice (`?lo=`) never runs dry (hand-written
  pool, then an LLM-written question when a key exists, then repeats), skips questions on cooldown, and returns 400
  for an unknown objective.
- Fixed on the way: `answer_check` refuses a question from a later week (400); an out-of-range option is a 400,
  not a wrong answer; a keyword-graded miss no longer prints the rubric.

### POST /tutor/check `{question_id, answer}`

`answer` is the ORIGINAL index (a `choice_ids` entry) for multiple choice, or free text for written questions.

```json
{
  "correct": false,
  "score": 0,
  "feedback": "Not quite. The answer: \"A rightward shift of the demand curve\". The festival increased consumers' desire to buy garments at every price, shifting demand right and driving prices up. Students often pick \"movement along demand\" thinking rising prices caused the shift, but the festival is the underlying cause, not the price change.",
  "effort_gained": 0,
  "counted": true,
  "correct_choice": 1,
  "correct_pos": 1,
  "choice_ids": [
    0,
    1,
    2,
    3
  ],
  "class_split": {
    "n": 10,
    "options": [
      {
        "pos": 0,
        "choice_id": 0,
        "n": 1,
        "pct": 10,
        "mine": false,
        "correct": false
      },
      {
        "pos": 1,
        "choice_id": 1,
        "n": 6,
        "pct": 60,
        "mine": false,
        "correct": true
      },
      {
        "pos": 2,
        "choice_id": 2,
        "n": 3,
        "pct": 30,
        "mine": true,
        "correct": false
      },
      {
        "pos": 3,
        "choice_id": 3,
        "n": 0,
        "pct": 0,
        "mine": false,
        "correct": false
      }
    ]
  }
}
```

- `counted` true means the answer moved mastery (through the evidence sink, source `check`) and may have paid the
  first-correct-of-the-day +2 effort. `counted` false (with `not_counted_reason`) means the result was shown and
  nothing moved: `same_day` (a second answer to the same question on the same world day) or `cooldown` (the
  question was answered wrong within the last 2 world days). Nothing is written for an uncounted answer, and a
  written answer that cannot count is not sent to the grader.

```json
{
  "correct": true,
  "score": 100,
  "feedback": "Precisely so. The festival increased consumers' desire to buy garments at every price, shifting demand right and driving prices up. Students often pick \"movement along demand\" thinking rising prices caused the shift, but the festival is the underlying cause, not the price change. You answered this one already today, so it will not count twice. Try a different one.",
  "effort_gained": 0,
  "counted": false,
  "not_counted_reason": "same_day",
  "correct_choice": 1,
  "correct_pos": 1,
  "choice_ids": [
    0,
    1,
    2,
    3
  ]
}
```

- `class_split` (MCQ only): how classmates first answered, listed in the student's own display order, with `mine`
  and `correct`; null until 3 classmates have answered. A question Pip wrote for one student has none.
- `correct_choice` is the original index of the right option; `correct_pos` is its position in the student's order.
- A wrong answer puts the question on a 2 world-day cooldown (the letter and practice will not serve it).
- The refine loop (`POST /tutor/check/refine`) is as before except: a clarifying question gets its answer and no
  mastery write (`counted: false`, at most 6 a day), and offline it returns `counted: false`.
- Em-dashes in bank prompts, choices and explanations are stripped at serve time.

## 3. The Ledger of Seals

### GET /tutor/mastery (a list, one row per objective with `week <= current_week`)

```json
{
  "lo_id": "ch3-shortage-surplus",
  "text": "Given a price above or below equilibrium, predict whether a shortage or a surplus results and estimate its size from the two curves.",
  "short": "Shortage & surplus",
  "bloom": "Apply",
  "week": 2,
  "chapter": 3,
  "pct": 60,
  "attempts": 13,
  "band": "silver",
  "next_band": "gold",
  "sources": {
    "check": 3,
    "rush": 5,
    "forecast": 5
  },
  "recent": [
    {
      "source": "check",
      "day": 18,
      "score": 100,
      "weight": 1.0
    },
    {
      "source": "check",
      "day": 18,
      "score": 0,
      "weight": 1.0
    },
    {
      "source": "check",
      "day": 18,
      "score": 0,
      "weight": 1.0
    }
  ]
}
```

- `band`: `unseen` (no evidence), `bronze` (under 60%), `silver` (60% and up, or 80% and up with fewer than 3
  pieces of evidence), `gold` (80% and up with 3 or more pieces). `next_band` is the one above (null at gold).
- `sources`: counts of evidence by origin: `check` (the letter and practice), `rush` (the Shop's post-rush
  question), `forecast`. `recent` is the last 3 pieces (`source`, `day`, `score`, `weight`), newest first. Both come
  from the event log (`evidence_recorded`), so history written straight to the mastery table by a seeder has
  empty sources.
- `text` is the verbatim objective, `short` the plain label (24 characters or fewer), `chapter` the textbook chapter.

### GET /tutor/ledger (the same rows grouped by week)

```json
{
  "weeks": [
    {
      "week": 1,
      "current": false,
      "seals": {
        "gold": 2,
        "silver": 1,
        "bronze": 2,
        "unseen": 0
      },
      "objectives": "[the rows of /tutor/mastery for this week]"
    },
    {
      "week": 2,
      "current": false,
      "seals": {
        "gold": 1,
        "silver": 1,
        "bronze": 2,
        "unseen": 0
      },
      "objectives": "[the rows of /tutor/mastery for this week]"
    },
    {
      "week": 3,
      "current": true,
      "seals": {
        "gold": 3,
        "silver": 2,
        "bronze": 0,
        "unseen": 0
      },
      "objectives": "[the rows of /tutor/mastery for this week]"
    }
  ],
  "totals": {
    "gold": 6,
    "silver": 4,
    "bronze": 4,
    "unseen": 0
  },
  "bands": {
    "bronze": "under 60%",
    "silver": "60% and up",
    "gold": "80% and up with at least 3 pieces of evidence"
  }
}
```

## 4. Chat

`POST /tutor/chat {message}` -> `{reply}` and `GET /tutor/history?limit=` are unchanged in shape.
- `PIP_SYSTEM` rewritten: answers first and straight, uses the student's own numbers, may be funny, asks at most
  one question back (often none), never opens with a bird noise, no em-dashes, never plays the game, never
  reveals other students' private data or unannounced events.
- `GAME_GUIDE` rewritten for v2 with numbers read from `template.py`, `rush.py`, `shopkit.py`, `renown.py` and
  `errands.py` (a test pins the numbers). It lists what the game does, never what the course script does next.
- Context (`tutor.student_snapshot` / `snapshot_text`, volatile, sent in the user turn so the system prompt stays
  cached): coppers, effort, rank and renown to the next rank, starred good, holdings, going price and change for
  goods held, own shelves and tags, last rush, standing, errands left, today's Call It and whether called,
  conditions in force, market rules, this week's topics, the three weakest seals.
- Canned replies (no key, budget gone, or an error) are topic-aware and use the same numbers (`canned_reply`):
  effort, rank, grades, forecast, rush, docks, puzzle, caravan, errands, dawn, works, loans, houses, Crier,
  dressing, lanes, price questions about a named good, and 16 short economics explainers.

```json
{
  "reply": "You open your shop for about 60 seconds, and up to 10 townsfolk walk in one at a time, each with a hidden budget.\n\nIf your tag is at or under their budget, they buy. Over it and they might haggle, mention a cheaper rival, or walk out. Your 4 wood tagged at 7 is below the going market price of 8, so most customers with a decent budget should bite.\n\nAfter the rush, you see a card showing every customer's hidden budget, which is basically your own demand curve. Then I ask you one question drawn from those numbers.\n\nYou earned 42 coppers from 6 units yesterday, one star, nobody walked out. That is a tidy result."
}
```

Model ids, `max_tokens` and the Anthropic call shape are unchanged (ids stay in `config.py`). New: the client is
built with a 25 s timeout and one retry so a slow model cannot hold a player's row lock for minutes.

## 5. For other agents

- `pedagogy.evidence.record_evidence(db, world, player, lo_id, score_0_100, source, question_id, weight=1.0)` is
  the one public sink (sources `check`, `shop_rush`, `forecast`). `weight` in (0, 1] scales the step. It raises
  `GameError` for an unknown objective and emits `evidence_recorded`. `tutor._update_mastery` is now an alias of
  `evidence.update_mastery`.
- The Shop's post-rush question still answers on `/shop/rush/{id}/answer` with `{correct, correct_index,
  explanation, lo_id, mastery}`. A shared `CheckCard` fed the `GET /tutor/check` shape above needs nothing from
  the rush API.
- Participation: `forecast_called` and `forecast_resolved` events are emitted but are NOT in
  `services/stats.PARTICIPATION_KINDS` (not my file; the request went to its owner).
- Seeding: `scripts/seed_midcourse.py` bots now call Call It each day (about 80% of the class; the stronger
  personas reach for the sound chip more often), so `yesterday`, the class split and streaks exist on seeded
  worlds.

## 6. Limits and honest gaps

- A price "close" is the last print of the day, which is noisy on thin goods. The "same" band widens with the good's
  recent swing, but some days will still feel like a coin flip. That is part of the lesson.
- Template triggers read `dawn.conditions()` and the intervention log. A custom instructor intervention only gets a
  catalyst question if it is one of the listed kinds (shock, ceiling, levy, quota, auction); otherwise a quiet-day
  question runs.
- Both class splits need 3 classmates.
- The demo visitor has no pre-seeded forecast call of their own (they see yesterday's class result and split but
  `mine` is null); `services/demo_seed.py` is not my file.
