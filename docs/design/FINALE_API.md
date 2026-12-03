# FINALE_API: the Market Wars and the town project

Stage 4, section D. Backend owner: `finale`. Every JSON block below was captured from a live dev server
(:8014, fresh SQLite, 7 students).
Lists are trimmed to two items (`"...N more"`). Paths are under `/worlds/{wid}`.

| Method | Path | Who | Notes |
|---|---|---|---|
| GET | `/tournament` | student | pure read; the race recomputed from the event log |
| GET | `/project` | student | pure read; the fund, the givers, what it buys |
| POST | `/project/contribute` `{coins:int}` | student | player lock + shared world gate; locks the fund row |
| GET | `/instructor/finale` | instructor | house scores by day, per-student points, every contribution |
| GET | `/dawn` | student | gains `tournament` and `project` blocks, a `project` teaser, a `lighthouse` condition |

Migration `c5e1a3b7d9f2` (down `b4d0f2a6c8e1`): tables `town_projects`, `project_contributions`. No change to
existing columns.

## The schedule (template.py beats)

Days are the script's own clock, `day(week, d) = (week-1)*7 + d`; a beat fires at that day's close.

| Beat | Day | Effect |
|---|---|---|
| `project_announce` | day(5,2) = 30 | fund opens; target = 200 x max(8, enrolled) coppers; Crier post |
| `project_deadline` | day(6,5) = 40 | unfunded: every copper refunded (`project_refund` events); funded: nothing |
| `project_light` | day(6,7) = 42 | funded: lit (harbour +25%, +3 effort each dawn, +2 rush walk-ins); `World.config.town_perks` |
| `tournament_start` | day(7,1) = 43 | freezes the window {first_day: 44, last_day: 47, objectives, sizes} into the event payload |
| `tournament_end` | day(7,5) = 47 | marks the last day; the final tally runs later in the same close |

A fund that fills early is `funded` at once (Crier post "The lighthouse fund is full!") and is lit at `project_light`.

## Market Wars rules (public; `rules` in every `/tournament` read)

Scoring sources per merchant per tournament day (points x units, units capped per day):
renown 1/pt cap 120; rush stars 6 cap 15; errands 10 cap 3; forecasts called right 25 cap 1; fish released 5 cap 5.
Renown handed out (seed, dev grants, demo furnish) and the Wars' own prizes never score. Demo visitors never score.
Coppers never score. Each day has a seeded house objective (seed = world secret) with target
`ceil(per_member x house size)`; meeting it adds `40 x size`. A house's day score is
`(raw + bonus) x largest_house_size // own_size`. The race is recomputed from `econ_events` on every read, so it is
stable and auditable; `tournament_day` and `tournament_final` events are snapshots of the same function, and nothing
after the final bell counts.

**Ties.** Houses level on (score, objectives met) share a `pos`. A dead heat at the top crowns every house in it:
`final.champions` lists them all (`final.champion` is the first, kept for older clients), every member of each is
bannered, and the Crier reads "The Market Wars conclude in a dead heat: House A and House B share the crown!". The
daily headline reads "House A and House B level on N" instead of "leads by 0". Individual honours break ties by
total points, then merchant name.

Prizes: champion house members get cosmetic `banner_wars` + achievement `market_wars_champion` (title "Champion of
the Market Wars"); honours `wars_best_rush` (Bell of the Wars), `wars_best_forecaster` (Oracle of the Wars),
`wars_best_steward` (Keeper of the Harbour). `titles` in `/tournament` lists the viewer's.

## GET /tournament

`status`: `idle` (before the start beat, or stood down) | `active` | `over`. `starts` (when idle, from week 6 on) is `{"day": <first Wars day>, "in_days": N}` or null. Before the Wars:
```json
{
 "status": "idle",
 "title": "The Market Wars",
 "today": 0,
 "day": null,
 "of": null,
 "first_day": null,
 "last_day": null,
 "starts": null,
 "schedule": [],
 "objective": null,
 "race": [],
 "handicap": null,
 "me": null,
 "house": [],
 "honours": [],
 "final": null,
 "rules": {
  "sources": [
   {
    "key": "renown",
    "label": "Renown earned",
    "unit": "renown",
    "points": 1,
    "cap": 120,
    "where": "guild"
   },
   {
    "key": "stars",
    "label": "Rush stars",
    "unit": "stars",
    "points": 6,
    "cap": 15,
    "where": "shop"
   },
   "...3 more"
  ],
  "bonus_per_member": 40,
  "lines": [
   "Everything you do on the four days scores for your house: renown, rush stars, errands, forecasts called right and fish put back at the Docks.",
   "Each day has a house objective. Reach it together and the house earns a bonus.",
   "...2 more"
  ],
  "prizes": {
   "house": {
    "cosmetic": "banner_wars",
    "name": "Market Wars Banner",
    "title": "Champion of the Market Wars",
    "achievement": "market_wars_champion"
   },
   "honours": [
    {
     "key": "best_rush",
     "label": "Best rush",
     "title": "Bell of the Wars",
     "achievement": "wars_best_rush"
    },
    {
     "key": "best_forecaster",
     "label": "Best forecaster",
     "title": "Oracle of the Wars",
     "achievement": "wars_best_forecaster"
    },
    "...1 more"
   ]
  }
 },
 "titles": []
}
```

Mid-race (day 3 of 4). `objective` is today's, with the viewer's house progress; `race` is the board;
`me.today.sources` lists all five sources; `house` lists the viewer's housemates:
```json
{
 "status": "active",
 "title": "The Market Wars",
 "today": 46,
 "day": 3,
 "of": 4,
 "first_day": 44,
 "last_day": 47,
 "starts": null,
 "schedule": [
  {
   "day": 44,
   "index": 1,
   "state": "done",
   "objective": {
    "key": "steward",
    "title": "Mind the Harbour",
    "blurb": "Put fish back at the Docks. The house that looks after the water earns the day's bonus.",
    "source": "steward",
    "unit": "fish",
    "where": "docks"
   }
  },
  {
   "day": 45,
   "index": 2,
   "state": "done",
   "objective": {
    "key": "errands",
    "title": "The Town's Business",
    "blurb": "The Guild has errands for everyone. Tick them off together.",
    "source": "errands",
    "unit": "errands",
    "where": "guild"
   }
  },
  "...2 more"
 ],
 "objective": {
  "key": "stars",
  "title": "Ring the Bells",
  "blurb": "Open the shutters. Every rush star earned on the Row today counts for your house.",
  "source": "stars",
  "unit": "stars",
  "where": "shop",
  "target": 2,
  "progress": 0,
  "met": false,
  "bonus": 40,
  "day": 46,
  "index": 3
 },
 "race": [
  {
   "house": {
    "id": "07b38a30-efe2-4a87-82df-9bc2f6aed9de",
    "key": "ledger",
    "name": "House Ledger",
    "short": "Ledger",
    "color": "#8A6A48"
   },
   "pos": 1,
   "score": 62,
   "members": 1,
   "days": [
    0,
    62,
    "...2 more"
   ],
   "objectives_met": 0,
   "behind": 0,
   "you": false
  },
  {
   "house": {
    "id": "bcc4b129-11d3-4c7f-95f1-62b5cce453df",
    "key": "quill",
    "name": "House Quill",
    "short": "Quill",
    "color": "#B5485D"
   },
   "pos": 1,
   "score": 62,
   "members": 1,
   "days": [
    0,
    62,
    "...2 more"
   ],
   "objectives_met": 0,
   "behind": 0,
   "you": false
  },
  "...4 more"
 ],
 "handicap": {
  "largest": 2,
  "note": "A day's points are multiplied by the largest house's size and divided by your own."
 },
 "me": {
  "house": {
   "id": "5231df07-33c1-415d-949f-2ce924d7b8e0",
   "key": "bellows",
   "name": "House Bellows",
   "short": "Bellows",
   "color": "#C4633E"
  },
  "counts": true,
  "points": 4,
  "today": {
   "day": 46,
   "points": 0,
   "sources": [
    {
     "key": "renown",
     "label": "Renown earned",
     "unit": "renown",
     "units": 0,
     "cap": 120,
     "points": 0,
     "where": "guild"
    },
    {
     "key": "stars",
     "label": "Rush stars",
     "unit": "stars",
     "units": 0,
     "cap": 15,
     "points": 0,
     "where": "shop"
    },
    "...3 more"
   ]
  },
  "days": [
   {
    "day": 44,
    "points": 0
   },
   {
    "day": 45,
    "points": 4
   },
   "...2 more"
  ],
  "house_rank": 1,
  "house_of": 1
 },
 "house": [
  {
   "player_id": "795a768c-4a5e-4712-acf3-049768e599b3",
   "merchant": "Student 3",
   "shop_name": "Student's",
   "portrait": "avatars/a14",
   "rank": {
    "id": "peddler",
    "name": "Peddler",
    "stars": 0
   },
   "house": {
    "id": "5231df07-33c1-415d-949f-2ce924d7b8e0",
    "key": "bellows",
    "name": "House Bellows",
    "short": "Bellows",
    "color": "#C4633E"
   },
   "points": 4,
   "today": 0,
   "you": true
  }
 ],
 "honours": [
  {
   "key": "best_forecaster",
   "label": "Best forecaster",
   "title": "Oracle of the Wars",
   "unit": "calls right",
   "value": 1,
   "player_id": "1755189a-d1fa-4c57-9a6a-da7c926b24f3",
   "merchant": "Student 2",
   "shop_name": "Student's",
   "portrait": "avatars/a01",
   "rank": {
    "id": "peddler",
    "name": "Peddler",
    "stars": 0
   },
   "house": {
    "id": "bcc4b129-11d3-4c7f-95f1-62b5cce453df",
    "key": "quill",
    "name": "House Quill",
    "short": "Quill",
    "color": "#B5485D"
   },
   "you": false
  }
 ],
 "final": null,
 "rules": {
  "sources": [
   {
    "key": "renown",
    "label": "Renown earned",
    "unit": "renown",
    "points": 1,
    "cap": 120,
    "where": "guild"
   },
   {
    "key": "stars",
    "label": "Rush stars",
    "unit": "stars",
    "points": 6,
    "cap": 15,
    "where": "shop"
   },
   "...3 more"
  ],
  "bonus_per_member": 40,
  "lines": [
   "Everything you do on the four days scores for your house: renown, rush stars, errands, forecasts called right and fish put back at the Docks.",
   "Each day has a house objective. Reach it together and the house earns a bonus.",
   "...2 more"
  ],
  "prizes": {
   "house": {
    "cosmetic": "banner_wars",
    "name": "Market Wars Banner",
    "title": "Champion of the Market Wars",
    "achievement": "market_wars_champion"
   },
   "honours": [
    {
     "key": "best_rush",
     "label": "Best rush",
     "title": "Bell of the Wars",
     "achievement": "wars_best_rush"
    },
    {
     "key": "best_forecaster",
     "label": "Best forecaster",
     "title": "Oracle of the Wars",
     "achievement": "wars_best_forecaster"
    },
    "...1 more"
   ]
  }
 },
 "titles": []
}
```

After the final bell, `final` is filled (live capture: a real dead heat):
```json
{
 "day": 47,
 "champion": {
  "id": "07b38a30-efe2-4a87-82df-9bc2f6aed9de",
  "key": "ledger",
  "name": "House Ledger",
  "short": "Ledger",
  "color": "#8A6A48",
  "score": 218
 },
 "champions": [
  {
   "id": "07b38a30-efe2-4a87-82df-9bc2f6aed9de",
   "key": "ledger",
   "name": "House Ledger",
   "short": "Ledger",
   "color": "#8A6A48",
   "score": 218
  },
  {
   "id": "bcc4b129-11d3-4c7f-95f1-62b5cce453df",
   "key": "quill",
   "name": "House Quill",
   "short": "Quill",
   "color": "#B5485D",
   "score": 218
  }
 ],
 "won": false,
 "banner": "banner_wars",
 "title": "Champion of the Market Wars",
 "standings": [
  {
   "house": {
    "id": "07b38a30-efe2-4a87-82df-9bc2f6aed9de",
    "key": "ledger",
    "name": "House Ledger",
    "short": "Ledger",
    "color": "#8A6A48"
   },
   "pos": 1,
   "score": 218
  },
  {
   "house": {
    "id": "bcc4b129-11d3-4c7f-95f1-62b5cce453df",
    "key": "quill",
    "name": "House Quill",
    "short": "Quill",
    "color": "#B5485D"
   },
   "pos": 1,
   "score": 218
  },
  "...4 more"
 ],
 "honours": [
  {
   "key": "best_forecaster",
   "label": "Best forecaster",
   "title": "Oracle of the Wars",
   "unit": "calls right",
   "value": 2,
   "player_id": "1755189a-d1fa-4c57-9a6a-da7c926b24f3",
   "merchant": "Student 2",
   "shop_name": "Student's",
   "portrait": "avatars/a01",
   "rank": {
    "id": "hawker",
    "name": "Hawker",
    "stars": 0
   },
   "house": {
    "id": "bcc4b129-11d3-4c7f-95f1-62b5cce453df",
    "key": "quill",
    "name": "House Quill",
    "short": "Quill",
    "color": "#B5485D"
   },
   "you": false
  }
 ]
}
```

## GET /project

`state`: `none` (before the announcement: `{"exists": false, ...}`) | `open` | `funded` | `lit` | `failed`.
Givers are public by merchant name; non-givers only as a count (`silent`). `me` drives the give control
(`min`/`max` respect the purse and the remaining target; `can_give` false once closed).
```json
{
 "exists": false,
 "state": "none",
 "key": null,
 "name": null,
 "today": 0
}
```
```json
{
 "exists": true,
 "key": "lighthouse",
 "name": "The Lighthouse",
 "state": "open",
 "blurb": "A lamp on the point would bring more ships into harbour and light the lanes after dusk. The Guild will build it if the town puts up the coppers. Anyone may give, nobody has to, and the light will shine on every shop alike.",
 "refund_rule": "If the fund falls short at the deadline, every copper goes home.",
 "target": 1600,
 "raised": 520,
 "pct": 32,
 "remaining": 1080,
 "today": 32,
 "announced_day": 31,
 "deadline_day": 40,
 "days_left": 9,
 "light_day": 43,
 "funded_day": null,
 "lit_day": null,
 "effects": [
  {
   "key": "harbour",
   "value": 25,
   "text": "The harbour holds 25% more fish."
  },
  {
   "key": "effort",
   "value": 3,
   "text": "Every merchant wakes with 3 more effort each dawn."
  },
  "...1 more"
 ],
 "merchants": 7,
 "fair_share": 200,
 "givers": [
  {
   "player_id": "eb9e353a-c512-4337-9e9c-3a4947221d51",
   "merchant": "Student 4",
   "shop_name": "Student's",
   "portrait": "avatars/a16",
   "rank": {
    "id": "peddler",
    "name": "Peddler",
    "stars": 0
   },
   "house": {
    "id": "36aeb93a-157f-44e5-ab1f-31ec4a8a759a",
    "key": "compass",
    "name": "House Compass",
    "short": "Compass",
    "color": "#7A9460"
   },
   "coins": 120,
   "since_day": 32,
   "you": false
  },
  {
   "player_id": "795a768c-4a5e-4712-acf3-049768e599b3",
   "merchant": "Student 3",
   "shop_name": "Student's",
   "portrait": "avatars/a14",
   "rank": {
    "id": "peddler",
    "name": "Peddler",
    "stars": 0
   },
   "house": {
    "id": "5231df07-33c1-415d-949f-2ce924d7b8e0",
    "key": "bellows",
    "name": "House Bellows",
    "short": "Bellows",
    "color": "#C4633E"
   },
   "coins": 110,
   "since_day": 32,
   "you": false
  },
  "...3 more"
 ],
 "givers_count": 5,
 "silent": 2,
 "others": 0,
 "history": [
  {
   "day": 32,
   "coins": 520,
   "raised": 520
  }
 ],
 "me": {
  "given": 90,
  "gifts": 1,
  "refunded": 0,
  "can_give": true,
  "min": 10,
  "max": 710,
  "fair_share_met": false
 }
}
```

## POST /project/contribute `{"coins": 100}`

A gift is trimmed to what the fund still needs (`taken` vs `asked`). The first gift earns 5 renown (`renown` is null on
later gifts). `project` is the full `/project` view after the gift.
```json
{
 "taken": 100,
 "asked": 100,
 "funded": false,
 "coins": 100,
 "renown": {
  "gained": 5,
  "total": 5,
  "rank": {
   "id": "peddler",
   "name": "Peddler",
   "index": 0,
   "floor": 0,
   "next_at": 80,
   "next": "Hawker",
   "to_next": 75,
   "progress": 0.0625,
   "slots": 2,
   "prestige": null
  },
  "rank_up": null
 },
 "project": "<see above>"
}
```
Errors (400 unless noted): `"the smallest gift is 10 coppers"`; `"not enough coins (have 200, need 1600)"`;
`"the town has no project to give to yet"`; closed fund: `"The fund is full. The lighthouse is being built."` /
`"The lighthouse is lit. It needs no more coppers."` / `"The fund closed short of its target and every copper went
home."`; a non-integer body is 422.

## Dawn (`GET /dawn`, `GET /dawn?day=N`)

`tournament` block: null on days the Wars did not touch. The close before day one gives an `opening` block
(index 0, the first objective). On the last day `final: true` with `champion`, `champions`, `honours`, `won`,
`banner`, `title`.
```json
{
 "day": 45,
 "index": 2,
 "of": 4,
 "opening": false,
 "final": false,
 "objective": {
  "key": "errands",
  "title": "The Town's Business",
  "blurb": "The Guild has errands for everyone. Tick them off together.",
  "source": "errands",
  "unit": "errands",
  "where": "guild",
  "met": false,
  "bonus": 0
 },
 "house": {
  "id": "942b2701-17cf-4343-8c47-a56b1f986743",
  "key": "anchor",
  "name": "House Anchor",
  "short": "Anchor",
  "color": "#4F7F9B",
  "pos": 3,
  "of": 6,
  "day_score": 8,
  "score": 8,
  "behind": 54
 },
 "leader": {
  "id": "07b38a30-efe2-4a87-82df-9bc2f6aed9de",
  "key": "ledger",
  "name": "House Ledger",
  "short": "Ledger",
  "color": "#8A6A48",
  "score": 62
 },
 "race": [
  {
   "house": {
    "id": "07b38a30-efe2-4a87-82df-9bc2f6aed9de",
    "key": "ledger",
    "name": "House Ledger",
    "short": "Ledger",
    "color": "#8A6A48"
   },
   "pos": 1,
   "score": 62,
   "day_score": 62,
   "you": false
  },
  {
   "house": {
    "id": "bcc4b129-11d3-4c7f-95f1-62b5cce453df",
    "key": "quill",
    "name": "House Quill",
    "short": "Quill",
    "color": "#B5485D"
   },
   "pos": 1,
   "score": 62,
   "day_score": 62,
   "you": false
  },
  "...4 more"
 ],
 "me": {
  "points": 4,
  "counts": true,
  "sources": [
   {
    "key": "renown",
    "label": "Renown earned",
    "unit": "renown",
    "units": 4,
    "cap": 120,
    "points": 4,
    "where": "guild"
   }
  ]
 },
 "next": {
  "key": "stars",
  "title": "Ring the Bells",
  "blurb": "Open the shutters. Every rush star earned on the Row today counts for your house.",
  "source": "stars",
  "unit": "stars",
  "where": "shop"
 },
 "champion": null,
 "champions": [],
 "honours": [],
 "won": false
}
```

`project` block: null except on the announcement day, while the fund is open, on a day the viewer or anyone gave, on
funded/failed/lit news days, and every day after lighting. `news`: `announced` | `funded` | `failed` | `lit` | null;
`refund` is the viewer's refund on the failure day; `patron`/`founder` flag the achievements earned that day.
```json
{
 "key": "lighthouse",
 "name": "The Lighthouse",
 "news": "funded",
 "target": 1600,
 "raised": 1600,
 "pct": 100,
 "deadline_day": 40,
 "days_left": 7,
 "day": {
  "coins": 180,
  "givers": 2,
  "mine": 150
 },
 "given": 390,
 "refund": 0,
 "lit": false,
 "effort_bonus": 0,
 "effects": [
  {
   "key": "harbour",
   "value": 25,
   "text": "The harbour holds 25% more fish."
  },
  {
   "key": "effort",
   "value": 3,
   "text": "Every merchant wakes with 3 more effort each dawn."
  },
  "...1 more"
 ],
 "patron": false,
 "founder": false
}
```

`teaser` (one of several kinds) while the fund is open: `{"kind": "project", "day": 40, "in_days": 8, "title": "The
lighthouse fund closes in 8 days", "detail": "1080 coppers still to find. ..."}` (live numbers); while funded:
"The lighthouse will be lit ...". During the Wars the `tournament` teaser says "Coppers do not." score.
`conditions` gains `{"kind": "lighthouse", "effort": 3, "title": "The lighthouse is lit", ...}` once lit.

## Crier

Edition items (CRIER_API shape) with section `wars` (`mw1`, `mw2`: the day's top scorer by merchant name;
`mwq1`: the standing) and `project` (`lf1`, `lf2`: the day's largest giver; `lfq1`: a quiet day). During the Wars the
net-worth house item is suppressed (one scoreboard, not two). The close also files `event` posts: the daily race
(`"Market Wars, day 2 of 4: House Compass leads by 27"`), the final, and the fund's announcement/full/lit/failed
news.

## Call It and the letter

Forecast template `lighthouse_fund` (objective `ch13-public-goods`, metric `givers`: how many merchants give
tomorrow), offered only while the fund is open with a full day of giving behind it. Bank question
`w6-pub-lighthouse` (week 6, MCQ, with explanation and three `why_wrong` notes).

## GET /instructor/finale

Professional copy; demo visitors excluded; not a grade input. `tournament.houses[].days[]` gives points, bonus,
handicapped score and whether the objective was met; `tournament.merchants[]` gives each enrolled student's points
and units by source; `project.merchants[]` lists every enrolled student (including those who gave nothing) with
`coins`, `gifts`, `share_pct`, `refunded`; `project.houses[]` totals by house; `top3_share_pct` measures
concentration.
```json
{
 "tournament": {
  "status": "over",
  "today": 49,
  "first_day": 44,
  "last_day": 47,
  "houses": [
   {
    "house": "House Ledger",
    "pos": 1,
    "score": 218,
    "members": 1,
    "objectives_met": 1,
    "days": [
     {
      "day": 44,
      "points": 0,
      "bonus": 0,
      "score": 0,
      "objective_met": false
     },
     {
      "day": 45,
      "points": 31,
      "bonus": 0,
      "score": 62,
      "objective_met": false
     },
     "...2 more"
    ]
   },
   {
    "house": "House Quill",
    "pos": 1,
    "score": 218,
    "members": 1,
    "objectives_met": 1,
    "days": [
     {
      "day": 44,
      "points": 0,
      "bonus": 0,
      "score": 0,
      "objective_met": false
     },
     {
      "day": 45,
      "points": 31,
      "bonus": 0,
      "score": 62,
      "objective_met": false
     },
     "...2 more"
    ]
   },
   "...4 more"
  ],
  "merchants": [
   {
    "player_id": "1755189a-d1fa-4c57-9a6a-da7c926b24f3",
    "merchant": "Student 2",
    "house": "House Quill",
    "points": 69,
    "active_days": 3,
    "renown": 19,
    "stars": 0,
    "errands": 0,
    "calls": 2,
    "steward": 0
   },
   {
    "player_id": "bf14bf67-bca5-484b-8b39-4cd9d82f22f1",
    "merchant": "Student 5",
    "house": "House Ledger",
    "points": 69,
    "active_days": 3,
    "renown": 19,
    "stars": 0,
    "errands": 0,
    "calls": 2,
    "steward": 0
   },
   "...5 more"
  ],
  "honours": [
   {
    "key": "best_forecaster",
    "label": "Best forecaster",
    "merchant": "Student 2",
    "value": 2
   }
  ],
  "schedule": [
   {
    "day": 44,
    "index": 1,
    "objective": {
     "key": "steward",
     "title": "Mind the Harbour",
     "blurb": "Put fish back at the Docks. The house that looks after the water earns the day's bonus.",
     "source": "steward",
     "unit": "fish",
     "where": "docks"
    }
   },
   {
    "day": 45,
    "index": 2,
    "objective": {
     "key": "errands",
     "title": "The Town's Business",
     "blurb": "The Guild has errands for everyone. Tick them off together.",
     "source": "errands",
     "unit": "errands",
     "where": "guild"
    }
   },
   "...2 more"
  ],
  "rules": {
   "sources": [
    {
     "key": "renown",
     "label": "Renown earned",
     "unit": "renown",
     "points": 1,
     "cap": 120,
     "where": "guild"
    },
    {
     "key": "stars",
     "label": "Rush stars",
     "unit": "stars",
     "points": 6,
     "cap": 15,
     "where": "shop"
    },
    "...3 more"
   ],
   "bonus_per_member": 40,
   "lines": [
    "Everything you do on the four days scores for your house: renown, rush stars, errands, forecasts called right and fish put back at the Docks.",
    "Each day has a house objective. Reach it together and the house earns a bonus.",
    "...2 more"
   ],
   "prizes": {
    "house": {
     "cosmetic": "banner_wars",
     "name": "Market Wars Banner",
     "title": "Champion of the Market Wars",
     "achievement": "market_wars_champion"
    },
    "honours": [
     {
      "key": "best_rush",
      "label": "Best rush",
      "title": "Bell of the Wars",
      "achievement": "wars_best_rush"
     },
     {
      "key": "best_forecaster",
      "label": "Best forecaster",
      "title": "Oracle of the Wars",
      "achievement": "wars_best_forecaster"
     },
     "...1 more"
    ]
   }
  }
 },
 "project": {
  "exists": true,
  "key": "lighthouse",
  "name": "The Lighthouse",
  "state": "lit",
  "target": 1600,
  "raised": 1600,
  "pct": 100,
  "announced_day": 31,
  "deadline_day": 40,
  "funded_day": 33,
  "lit_day": 43,
  "today": 49,
  "effects": [
   {
    "key": "harbour",
    "value": 25,
    "text": "The harbour holds 25% more fish."
   },
   {
    "key": "effort",
    "value": 3,
    "text": "Every merchant wakes with 3 more effort each dawn."
   },
   "...1 more"
  ],
  "fair_share": 200,
  "enrolled": 7,
  "givers": 7,
  "non_givers": 0,
  "top3_share_pct": 58.8,
  "visitor_coins": 0,
  "merchants": [
   {
    "player_id": "a61a8a39-da2c-420f-83bb-903f6975d537",
    "merchant": "Student 1",
    "house": "House Anchor",
    "coins": 390,
    "gifts": 3,
    "first_day": 32,
    "last_day": 33,
    "share_pct": 24.4,
    "refunded": false
   },
   {
    "player_id": "1755189a-d1fa-4c57-9a6a-da7c926b24f3",
    "merchant": "Student 2",
    "house": "House Quill",
    "coins": 280,
    "gifts": 3,
    "first_day": 32,
    "last_day": 33,
    "share_pct": 17.5,
    "refunded": false
   },
   "...5 more"
  ],
  "houses": [
   {
    "house": "House Anchor",
    "coins": 540,
    "givers": 2,
    "members": 2
   },
   {
    "house": "House Quill",
    "coins": 280,
    "givers": 1,
    "members": 1
   },
   "...4 more"
  ]
 }
}
```


<!-- integrate4 -->
## Integrated server capture (integrate4, all stage-4 slices together)

Captured from the integrated API on :8002 with every stage-4 slice in the tree. Long lists are cut to two entries (`"... N more"`). Where this section and an earlier sample disagree, this one is current.

**Numbers moved since the samples above:** the lighthouse is now **400 coppers a head** (balance v3; `project.DEFAULTS.per_head` aligned to 400 by integrate4), so a class of 12 has a target of **4,800** and a class of 8 **3,200**; the 1,600 figures above were captured at 200 a head. World `w6` (day 39: fund open, deadline day 40) and `w7` (day 46: Wars day 3 of 4; this seeded class fell 20 coppers short and the fund was refunded).

### GET /tournament (w6, before the Wars)

`GET /worlds/7ac1e37d-be86-448c-9d0b-df3e9dd5c02b/tournament` -> HTTP 200

```json
{
 "status": "idle",
 "title": "The Market Wars",
 "today": 39,
 "day": null,
 "of": null,
 "first_day": null,
 "last_day": null,
 "starts": {
  "day": 44,
  "in_days": 5
 },
 "schedule": [],
 "objective": null,
 "race": [],
 "handicap": null,
 "me": null,
 "house": [],
 "honours": [],
 "final": null,
 "rules": "<the public rules, unchanged: see GET /tournament above>",
 "titles": []
}
```

### GET /tournament (w7, the Wars running)

`GET /worlds/9fc52119-a3ad-43a2-8792-a25a5201ca0c/tournament` -> HTTP 200

```json
{
 "status": "active",
 "title": "The Market Wars",
 "today": 46,
 "day": 3,
 "of": 4,
 "first_day": 44,
 "last_day": 47,
 "starts": null,
 "schedule": [
  {
   "day": 44,
   "index": 1,
   "state": "done",
   "objective": {
    "key": "renown",
    "title": "Make a Name",
    "blurb": "Earn renown any way you like. The house that is talked about wins the day.",
    "source": "renown",
    "unit": "renown",
    "where": "guild"
   }
  },
  {
   "day": 45,
   "index": 2,
   "state": "done",
   "objective": {
    "key": "calls",
    "title": "Weather Eyes",
    "blurb": "Call tomorrow at Pip's Roost. Every forecast placed counts, right or wrong.",
    "source": "placed",
    "unit": "forecasts",
    "where": "roost"
   }
  },
  "... 2 more"
 ],
 "objective": {
  "key": "steward",
  "title": "Mind the Harbour",
  "blurb": "Put fish back at the Docks. The house that looks after the water earns the day's bonus.",
  "source": "steward",
  "unit": "fish",
  "where": "docks",
  "target": 1,
  "progress": 0,
  "met": false,
  "bonus": 80,
  "day": 46,
  "index": 3
 },
 "race": [
  {
   "house": {
    "id": "605b9828-6889-4f13-adb0-b0ef433175ad",
    "key": "lantern",
    "name": "House Lantern",
    "short": "Lantern",
    "color": "#D9A93F"
   },
   "pos": 1,
   "score": 451,
   "members": 2,
   "days": [
    127,
    238,
    "... 2 more"
   ],
   "objectives_met": 1,
   "behind": 0,
   "you": false
  },
  {
   "house": {
    "id": "815c8480-7c87-4942-9be7-44b5df6c92a2",
    "key": "ledger",
    "name": "House Ledger",
    "short": "Ledger",
    "color": "#8A6A48"
   },
   "pos": 2,
   "score": 346,
   "members": 2,
   "days": [
    96,
    250,
    "... 2 more"
   ],
   "objectives_met": 1,
   "behind": 105,
   "you": false
  },
  "... 4 more"
 ],
 "handicap": {
  "largest": 2,
  "note": "A day's points are multiplied by the largest house's size and divided by your own."
 },
 "me": {
  "house": {
   "id": "935d8fe4-e581-45b1-b878-1b2df5b72bed",
   "key": "quill",
   "name": "House Quill",
   "short": "Quill",
   "color": "#B5485D"
  },
  "counts": true,
  "points": 55,
  "today": {
   "day": 46,
   "points": 11,
   "sources": [
    {
     "key": "renown",
     "label": "Renown earned",
     "unit": "renown",
     "units": 5,
     "cap": 120,
     "points": 5,
     "where": "guild"
    },
    {
     "key": "stars",
     "label": "Rush stars",
     "unit": "stars",
     "units": 1,
     "cap": 15,
     "points": 6,
     "where": "shop"
    },
    "... 3 more"
   ]
  },
  "days": [
   {
    "day": 44,
    "points": 11
   },
   {
    "day": 45,
    "points": 33
   },
   "... 2 more"
  ],
  "house_rank": 1,
  "house_of": 2
 },
 "house": [
  {
   "player_id": "66186b3c-cf3c-45cd-a13a-f3592529c7cc",
   "merchant": "Sam K.",
   "shop_name": "Honey & Harness",
   "portrait": "avatars/a01",
   "rank": {
    "id": "merchant",
    "name": "Merchant",
    "stars": 0
   },
   "house": {
    "id": "935d8fe4-e581-45b1-b878-1b2df5b72bed",
    "key": "quill",
    "name": "House Quill",
    "short": "Quill",
    "color": "#B5485D"
   },
   "points": 55,
   "today": 11,
   "you": true
  },
  {
   "player_id": "2261f263-7576-443a-a8ae-449d2c39c0db",
   "merchant": "Zoe W.",
   "shop_name": "The Long Table",
   "portrait": "avatars/a12",
   "rank": {
    "id": "shopkeeper",
    "name": "Shopkeeper",
    "stars": 0
   },
   "house": {
    "id": "935d8fe4-e581-45b1-b878-1b2df5b72bed",
    "key": "quill",
    "name": "House Quill",
    "short": "Quill",
    "color": "#B5485D"
   },
   "points": 2,
   "today": 0,
   "you": false
  }
 ],
 "honours": [
  {
   "key": "best_rush",
   "label": "Best rush",
   "title": "Bell of the Wars",
   "unit": "stars",
   "value": 4,
   "player_id": "86d05173-2b9f-422f-aa9e-b55f42ded303",
   "merchant": "Amara O.",
   "shop_name": "Saltwind Goods",
   "portrait": "avatars/a15",
   "rank": {
    "id": "merchant",
    "name": "Merchant",
    "stars": 0
   },
   "house": {
    "id": "815c8480-7c87-4942-9be7-44b5df6c92a2",
    "key": "ledger",
    "name": "House Ledger",
    "short": "Ledger",
    "color": "#8A6A48"
   },
   "you": false
  },
  {
   "key": "best_forecaster",
   "label": "Best forecaster",
   "title": "Oracle of the Wars",
   "unit": "calls right",
   "value": 1,
   "player_id": "988dbbbf-b8bb-4faf-b0a0-88b05aca0779",
   "merchant": "Maya T.",
   "shop_name": "Barley Row",
   "portrait": "avatars/a06",
   "rank": {
    "id": "merchant",
    "name": "Merchant",
    "stars": 0
   },
   "house": {
    "id": "605b9828-6889-4f13-adb0-b0ef433175ad",
    "key": "lantern",
    "name": "House Lantern",
    "short": "Lantern",
    "color": "#D9A93F"
   },
   "you": false
  }
 ],
 "final": null,
 "rules": "<the public rules, unchanged: see GET /tournament above>",
 "titles": []
}
```

### GET /project (w6, open)

`GET /worlds/7ac1e37d-be86-448c-9d0b-df3e9dd5c02b/project` -> HTTP 200

```json
{
 "exists": true,
 "key": "lighthouse",
 "name": "The Lighthouse",
 "state": "open",
 "blurb": "A lamp on the point would bring more ships into harbour and light the lanes after dusk. The Guild will build it if the town puts up the coppers. Anyone may give, nobody has to, and the light will shine on every shop alike.",
 "refund_rule": "If the fund falls short at the deadline, every copper goes home.",
 "target": 4800,
 "raised": 4090,
 "pct": 85,
 "remaining": 710,
 "today": 39,
 "announced_day": 31,
 "deadline_day": 40,
 "days_left": 2,
 "light_day": 43,
 "funded_day": null,
 "lit_day": null,
 "effects": [
  {
   "key": "harbour",
   "value": 25,
   "text": "The harbour holds 25% more fish."
  },
  {
   "key": "effort",
   "value": 3,
   "text": "Every merchant wakes with 3 more effort each dawn."
  },
  "... 1 more"
 ],
 "merchants": 12,
 "fair_share": 400,
 "givers": [
  {
   "player_id": "a65e6c49-88d6-42a9-b851-3c1d64170598",
   "merchant": "Grace C.",
   "shop_name": "Miller's Rest",
   "portrait": "avatars/a08",
   "rank": {
    "id": "merchant",
    "name": "Merchant",
    "stars": 0
   },
   "house": {
    "id": "9a343614-09ef-420c-9021-52eef1e52a86",
    "key": "lantern",
    "name": "House Lantern",
    "short": "Lantern",
    "color": "#D9A93F"
   },
   "coins": 1770,
   "since_day": 31,
   "you": false
  },
  {
   "player_id": "997f1cdd-9ebb-4dc8-90e8-12624b2894f8",
   "merchant": "Priya N.",
   "shop_name": "The Corner Stall",
   "portrait": "avatars/a05",
   "rank": {
    "id": "trader",
    "name": "Trader",
    "stars": 0
   },
   "house": {
    "id": "22d871c2-5e80-467c-b50a-d31b357f4ab0",
    "key": "bellows",
    "name": "House Bellows",
    "short": "Bellows",
    "color": "#C4633E"
   },
   "coins": 800,
   "since_day": 37,
   "you": false
  },
  "... 4 more"
 ],
 "givers_count": 6,
 "silent": 6,
 "others": 0,
 "history": [
  {
   "day": 31,
   "coins": 720,
   "raised": 720
  },
  {
   "day": 32,
   "coins": 400,
   "raised": 1120
  },
  "... 5 more"
 ],
 "me": {
  "given": 320,
  "gifts": 1,
  "refunded": 0,
  "can_give": true,
  "min": 10,
  "max": 710,
  "fair_share_met": false
 }
}
```

### POST /project/contribute {coins: 50} (w6)

`POST /worlds/7ac1e37d-be86-448c-9d0b-df3e9dd5c02b/project/contribute` `{"coins": 50}` -> HTTP 200

```json
{
 "taken": 50,
 "asked": 50,
 "funded": false,
 "coins": 1619,
 "renown": null,
 "project": {
  "exists": true,
  "key": "lighthouse",
  "name": "The Lighthouse",
  "state": "open",
  "blurb": "A lamp on the point would bring more ships into harbour and light the lanes after dusk. The Guild will build it if the town puts up the coppers. Anyone may give, nobody has to, and the light will shine on every shop alike.",
  "refund_rule": "If the fund falls short at the deadline, every copper goes home.",
  "target": 4800,
  "raised": 4140,
  "pct": 86,
  "remaining": 660,
  "today": 39,
  "announced_day": 31,
  "deadline_day": 40,
  "days_left": 2,
  "light_day": 43,
  "funded_day": null,
  "lit_day": null,
  "effects": [
   {
    "key": "harbour",
    "value": 25,
    "text": "The harbour holds 25% more fish."
   },
   {
    "key": "effort",
    "value": 3,
    "text": "Every merchant wakes with 3 more effort each dawn."
   },
   "... 1 more"
  ],
  "merchants": 12,
  "fair_share": 400,
  "givers": [
   {
    "player_id": "a65e6c49-88d6-42a9-b851-3c1d64170598",
    "merchant": "Grace C.",
    "shop_name": "Miller's Rest",
    "portrait": "avatars/a08",
    "rank": {
     "id": "merchant",
     "name": "Merchant",
     "stars": 0
    },
    "house": {
     "id": "9a343614-09ef-420c-9021-52eef1e52a86",
     "key": "lantern",
     "name": "House Lantern",
     "short": "Lantern",
     "color": "#D9A93F"
    },
    "coins": 1770,
    "since_day": 31,
    "you": false
   },
   {
    "player_id": "997f1cdd-9ebb-4dc8-90e8-12624b2894f8",
    "merchant": "Priya N.",
    "shop_name": "The Corner Stall",
    "portrait": "avatars/a05",
    "rank": {
     "id": "trader",
     "name": "Trader",
     "stars": 0
    },
    "house": {
     "id": "22d871c2-5e80-467c-b50a-d31b357f4ab0",
     "key": "bellows",
     "name": "House Bellows",
     "short": "Bellows",
     "color": "#C4633E"
    },
    "coins": 800,
    "since_day": 37,
    "you": false
   },
   "... 4 more"
  ],
  "givers_count": 6,
  "silent": 6,
  "others": 0,
  "history": [
   {
    "day": 31,
    "coins": 720,
    "raised": 720
   },
   {
    "day": 32,
    "coins": 400,
    "raised": 1120
   },
   "... 5 more"
  ],
  "me": {
   "given": 370,
   "gifts": 2,
   "refunded": 0,
   "can_give": true,
   "min": 10,
   "max": 660,
   "fair_share_met": false
  }
 }
}
```

### POST /project/contribute {coins: 3} (w6) -> 400

`POST /worlds/7ac1e37d-be86-448c-9d0b-df3e9dd5c02b/project/contribute` `{"coins": 3}` -> HTTP 400

```json
{
 "detail": "the smallest gift is 10 coppers"
}
```

### GET /project (w7, failed and refunded)

`GET /worlds/9fc52119-a3ad-43a2-8792-a25a5201ca0c/project` -> HTTP 200

```json
{
 "exists": true,
 "key": "lighthouse",
 "name": "The Lighthouse",
 "state": "failed",
 "blurb": "A lamp on the point would bring more ships into harbour and light the lanes after dusk. The Guild will build it if the town puts up the coppers. Anyone may give, nobody has to, and the light will shine on every shop alike.",
 "refund_rule": "If the fund falls short at the deadline, every copper goes home.",
 "target": 4800,
 "raised": 4780,
 "pct": 99,
 "remaining": 20,
 "today": 46,
 "announced_day": 31,
 "deadline_day": 40,
 "days_left": 0,
 "light_day": 43,
 "funded_day": null,
 "lit_day": null,
 "effects": [
  {
   "key": "harbour",
   "value": 25,
   "text": "The harbour holds 25% more fish."
  },
  {
   "key": "effort",
   "value": 3,
   "text": "Every merchant wakes with 3 more effort each dawn."
  },
  "... 1 more"
 ],
 "merchants": 12,
 "fair_share": 400,
 "givers": [
  {
   "player_id": "86d05173-2b9f-422f-aa9e-b55f42ded303",
   "merchant": "Amara O.",
   "shop_name": "Saltwind Goods",
   "portrait": "avatars/a15",
   "rank": {
    "id": "merchant",
    "name": "Merchant",
    "stars": 0
   },
   "house": {
    "id": "815c8480-7c87-4942-9be7-44b5df6c92a2",
    "key": "ledger",
    "name": "House Ledger",
    "short": "Ledger",
    "color": "#8A6A48"
   },
   "coins": 1200,
   "since_day": 33,
   "you": false
  },
  {
   "player_id": "988dbbbf-b8bb-4faf-b0a0-88b05aca0779",
   "merchant": "Maya T.",
   "shop_name": "Barley Row",
   "portrait": "avatars/a06",
   "rank": {
    "id": "merchant",
    "name": "Merchant",
    "stars": 0
   },
   "house": {
    "id": "605b9828-6889-4f13-adb0-b0ef433175ad",
    "key": "lantern",
    "name": "House Lantern",
    "short": "Lantern",
    "color": "#D9A93F"
   },
   "coins": 800,
   "since_day": 31,
   "you": false
  },
  "... 6 more"
 ],
 "givers_count": 8,
 "silent": 4,
 "others": 0,
 "history": [
  {
   "day": 31,
   "coins": 1180,
   "raised": 1180
  },
  {
   "day": 32,
   "coins": 800,
   "raised": 1980
  },
  "... 5 more"
 ],
 "me": {
  "given": 380,
  "gifts": 1,
  "refunded": 380,
  "can_give": false,
  "min": 0,
  "max": 0,
  "fair_share_met": false
 }
}
```

### POST /project/contribute (w7, failed fund) -> 400

`POST /worlds/9fc52119-a3ad-43a2-8792-a25a5201ca0c/project/contribute` `{"coins": 50}` -> HTTP 400

```json
{
 "detail": "The fund closed short of its target and every copper went home."
}
```

### GET /dawn (w6: the project block and teaser, rent in the till)

`GET /worlds/7ac1e37d-be86-448c-9d0b-df3e9dd5c02b/dawn` -> HTTP 200

```json
{
 "day": 38,
 "week": 6,
 "tournament": null,
 "project": {
  "key": "lighthouse",
  "name": "The Lighthouse",
  "news": null,
  "target": 4800,
  "raised": 3690,
  "pct": 76,
  "deadline_day": 40,
  "days_left": 2,
  "day": {
   "coins": 800,
   "givers": 2,
   "mine": 0
  },
  "given": 320,
  "refund": 0,
  "lit": false,
  "effort_bonus": 0,
  "effects": [],
  "patron": false,
  "founder": false
 },
 "teaser": {
  "kind": "project",
  "day": 40,
  "in_days": 1,
  "title": "The lighthouse fund closes tomorrow night",
  "detail": "660 coppers still to find. Everyone gets the light, whoever pays for it.",
  "art": null
 },
 "till": {
  "sales": [],
  "total": 0,
  "units": 0,
  "walked": null,
  "rush": {
   "total": 552,
   "units": 10,
   "tips": 19
  },
  "rent": {
   "coins": 35,
   "due": 35,
   "front": "front_fine",
   "front_name": "Fine Front",
   "short": 0
  }
 },
 "conditions": null,
 "edition": {
  "day": 38,
  "headline": "Flour slips to 60 coppers",
  "lede": "Down from 112. Nobody panic. The buyers are delighted.",
  "art": null,
  "good": "flour",
  "items": 5
 }
}
```

### GET /dawn (w7: the tournament block)

`GET /worlds/9fc52119-a3ad-43a2-8792-a25a5201ca0c/dawn` -> HTTP 200

```json
{
 "day": 45,
 "week": 7,
 "tournament": {
  "day": 45,
  "index": 2,
  "of": 4,
  "opening": false,
  "final": false,
  "objective": {
   "key": "calls",
   "title": "Weather Eyes",
   "blurb": "Call tomorrow at Pip's Roost. Every forecast placed counts, right or wrong.",
   "source": "placed",
   "unit": "forecasts",
   "where": "roost",
   "met": true,
   "bonus": 80
  },
  "house": {
   "id": "935d8fe4-e581-45b1-b878-1b2df5b72bed",
   "key": "quill",
   "name": "House Quill",
   "short": "Quill",
   "color": "#B5485D",
   "pos": 5,
   "of": 6,
   "day_score": 113,
   "score": 126,
   "behind": 239
  },
  "leader": {
   "id": "605b9828-6889-4f13-adb0-b0ef433175ad",
   "key": "lantern",
   "name": "House Lantern",
   "short": "Lantern",
   "color": "#D9A93F",
   "score": 365
  },
  "race": [
   {
    "house": {
     "id": "605b9828-6889-4f13-adb0-b0ef433175ad",
     "key": "lantern",
     "name": "House Lantern",
     "short": "Lantern",
     "color": "#D9A93F"
    },
    "pos": 1,
    "score": 365,
    "day_score": 238,
    "you": false
   },
   {
    "house": {
     "id": "815c8480-7c87-4942-9be7-44b5df6c92a2",
     "key": "ledger",
     "name": "House Ledger",
     "short": "Ledger",
     "color": "#8A6A48"
    },
    "pos": 2,
    "score": 346,
    "day_score": 250,
    "you": false
   },
   "... 4 more"
  ],
  "me": {
   "points": 33,
   "counts": true,
   "sources": [
    {
     "key": "renown",
     "label": "Renown earned",
     "unit": "renown",
     "units": 23,
     "cap": 120,
     "points": 23,
     "where": "guild"
    },
    {
     "key": "errands",
     "label": "Errands done",
     "unit": "errands",
     "units": 1,
     "cap": 3,
     "points": 10,
     "where": "guild"
    }
   ]
  },
  "next": {
   "key": "steward",
   "title": "Mind the Harbour",
   "blurb": "Put fish back at the Docks. The house that looks after the water earns the day's bonus.",
   "source": "steward",
   "unit": "fish",
   "where": "docks"
  },
  "champion": null,
  "champions": [],
  "honours": [],
  "won": false
 },
 "project": null,
 "teaser": {
  "kind": "tournament",
  "day": 47,
  "in_days": 1,
  "title": "The Market Wars end tomorrow night",
  "detail": "Renown, rush stars, errands, forecasts and fish put back all score for your house. Coppers do not.",
  "art": "events/market_wars"
 },
 "till": {
  "sales": [
   {
    "good": "lumber",
    "qty": 3,
    "price": 70,
    "coins": 210
   },
   {
    "good": "iron",
    "qty": 2,
    "price": 102,
    "coins": 204
   }
  ],
  "total": 414,
  "units": 5,
  "walked": 9,
  "rush": {
   "total": 0,
   "units": 0,
   "tips": 0
  },
  "rent": {
   "coins": 35,
   "due": 35,
   "front": "front_fine",
   "front_name": "Fine Front",
   "short": 0
  }
 },
 "conditions": null,
 "edition": {
  "day": 45,
  "headline": "Market Wars, day 2 of 4: House Lantern leads by 19",
  "lede": "Weather Eyes was the day's objective.",
  "art": "events/market_wars",
  "good": null,
  "items": 5
 }
}
```

### GET /crier/editions/{day} (w7, the Wars lead)

`GET /worlds/9fc52119-a3ad-43a2-8792-a25a5201ca0c/crier/editions/45` -> HTTP 200

```json
{
 "v": 2,
 "day": 45,
 "week": 7,
 "no": 45,
 "dateline": "Market Day 45, Week 7",
 "masthead": {
  "title": "The Agora Crier",
  "motto": "Now with fifty percent more cobblestones",
  "price_line": "One copper, or free to the curious"
 },
 "lead": {
  "kind": "beat",
  "headline": "Market Wars, day 2 of 4: House Lantern leads by 19",
  "lede": "Weather Eyes was the day's objective.",
  "body": [
   "House Lantern, House Ledger, House Bellows, House Compass and House Quill reached it.",
   "Tomorrow: Mind the Harbour. Put fish back at the Docks. The house that looks after the water earns the day's bonus.",
   "... 1 more"
  ],
  "art": "events/market_wars",
  "good": null,
  "scripted": true,
  "id": "lead",
  "template": {
   "headline": "Market Wars, day 2 of 4: House Lantern leads by 19",
   "lede": "Weather Eyes was the day's objective."
  },
  "polished": false
 },
 "items": [
  {
   "kind": "rank",
   "headline": "Promotion for Omar",
   "text": "Merchant is the title now, and the sign over the door is due a fresh coat of paint.",
   "who": {
    "player_id": "fe1f929b-92a3-4cd5-9ad7-b9b60bf499cf",
    "name": "Omar",
    "shop_name": "The Mended Kettle",
    "shop": "The Mended Kettle",
    "portrait": "avatars/a16",
    "rank": {
     "id": "merchant",
     "name": "Merchant",
     "stars": 0
    },
    "house": {
     "id": "815c8480-7c87-4942-9be7-44b5df6c92a2",
     "key": "ledger",
     "name": "House Ledger",
     "short": "Ledger",
     "color": "#8A6A48"
    }
   },
   "good": null,
   "art": null,
   "id": "i1"
  },
  {
   "kind": "wars",
   "headline": "A big day for Omar",
   "text": "Omar put 102 points on the board for House Ledger. After day 2 of 4, House Lantern leads by 19.",
   "who": {
    "player_id": "fe1f929b-92a3-4cd5-9ad7-b9b60bf499cf",
    "name": "Omar",
    "shop_name": "The Mended Kettle",
    "shop": "The Mended Kettle",
    "portrait": "avatars/a16",
    "rank": {
     "id": "merchant",
     "name": "Merchant",
     "stars": 0
    },
    "house": {
     "id": "815c8480-7c87-4942-9be7-44b5df6c92a2",
     "key": "ledger",
     "name": "House Ledger",
     "short": "Ledger",
     "color": "#8A6A48"
    }
   },
   "good": null,
   "art": null,
   "id": "i2"
  },
  "... 3 more"
 ],
 "prices": [
  {
   "good": "fish",
   "name": "Fish",
   "tier": "raw",
   "close": 52,
   "prev": 55,
   "delta": -3,
   "pct": -5.5,
   "dir": "down",
   "volume": 2,
   "trail": [
    41,
    45,
    "... 4 more"
   ]
  },
  {
   "good": "grain",
   "name": "Grain",
   "tier": "raw",
   "close": 3,
   "prev": 3,
   "delta": 0,
   "pct": 0.0,
   "dir": "flat",
   "volume": 187,
   "trail": [
    3,
    3,
    "... 4 more"
   ]
  },
  "... 14 more"
 ],
 "fishery": {
  "stock": 295,
  "capacity": 480,
  "band": "steady",
  "pct": 61,
  "delta_pct": 1.5
 },
 "standings": {
  "merchants": [
   {
    "player_id": "988dbbbf-b8bb-4faf-b0a0-88b05aca0779",
    "name": "Maya",
    "shop_name": "Barley Row",
    "shop": "Barley Row",
    "portrait": "avatars/a01",
    "rank": {
     "id": "merchant",
     "name": "Merchant",
     "stars": 0
    },
    "house": {
     "id": "605b9828-6889-4f13-adb0-b0ef433175ad",
     "key": "lantern",
     "name": "House Lantern",
     "short": "Lantern",
     "color": "#D9A93F"
    },
    "pos": 1,
    "prev_pos": 1,
    "move": 0,
    "net_worth": 68863,
    "you": false
   },
   {
    "player_id": "b822cd20-9291-4fa5-be89-f845c481307d",
    "name": "Priya",
    "shop_name": "Fleece & Fancy",
    "shop": "Fleece & Fancy",
    "portrait": "avatars/a16",
    "rank": {
     "id": "trader",
     "name": "Trader",
     "stars": 0
    },
    "house": {
     "id": "c6be9abe-5db4-4b3a-8626-91705ac98fca",
     "key": "bellows",
     "name": "House Bellows",
     "short": "Bellows",
     "color": "#C4633E"
    },
    "pos": 2,
    "prev_pos": 2,
    "move": 0,
    "net_worth": 42901,
    "you": false
   },
   "... 3 more"
  ],
  "of": 12,
  "houses": [
   {
    "id": "605b9828-6889-4f13-adb0-b0ef433175ad",
    "key": "lantern",
    "name": "House Lantern",
    "short": "Lantern",
    "color": "#D9A93F",
    "pos": 1,
    "prev_pos": 1,
    "net_worth": 91377
   },
   {
    "id": "815c8480-7c87-4942-9be7-44b5df6c92a2",
    "key": "ledger",
    "name": "House Ledger",
    "short": "Ledger",
    "color": "#8A6A48",
    "pos": 2,
    "prev_pos": 2,
    "net_worth": 73740
   },
   "... 4 more"
  ],
  "you": {
   "pos": 10,
   "of": 12,
   "net_worth": 20670
  }
 },
 "teaser": {
  "kind": "tournament",
  "day": 47,
  "in_days": 1,
  "title": "The Market Wars end tomorrow night",
  "detail": "Renown, rush stars, errands, forecasts and fish put back all score for your house. Coppers do not.",
  "art": "events/market_wars"
 },
 "stamps": {
  "kinds": [
   {
    "id": "cheer",
    "label": "Hear, hear",
    "hint": "I am glad of it"
   },
   {
    "id": "laugh",
    "label": "Ha!",
    "hint": "That made me smile"
   },
   "... 2 more"
  ],
  "by_item": {}
 },
 "nav": {
  "prev": 44,
  "next": null,
  "latest": 45
 },
 "polished": false
}
```

### GET /instructor/finale (w7)

`GET /worlds/9fc52119-a3ad-43a2-8792-a25a5201ca0c/instructor/finale` -> HTTP 200

```json
{
 "tournament": {
  "status": "active",
  "today": 46,
  "first_day": 44,
  "last_day": 47,
  "houses": [
   {
    "house": "House Lantern",
    "pos": 1,
    "score": 451,
    "members": 2,
    "objectives_met": 1,
    "days": [
     {
      "day": 44,
      "points": 127,
      "bonus": 0,
      "score": 127,
      "objective_met": false
     },
     {
      "day": 45,
      "points": 158,
      "bonus": 80,
      "score": 238,
      "objective_met": true
     },
     "... 2 more"
    ]
   },
   {
    "house": "House Ledger",
    "pos": 2,
    "score": 346,
    "members": 2,
    "objectives_met": 1,
    "days": [
     {
      "day": 44,
      "points": 96,
      "bonus": 0,
      "score": 96,
      "objective_met": false
     },
     {
      "day": 45,
      "points": 170,
      "bonus": 80,
      "score": 250,
      "objective_met": true
     },
     "... 2 more"
    ]
   },
   "... 4 more"
  ],
  "merchants": [
   {
    "player_id": "988dbbbf-b8bb-4faf-b0a0-88b05aca0779",
    "merchant": "Maya T.",
    "house": "House Lantern",
    "points": 267,
    "active_days": 3,
    "renown": 144,
    "stars": 8,
    "errands": 5,
    "calls": 1,
    "steward": 0
   },
   {
    "player_id": "fe1f929b-92a3-4cd5-9ad7-b9b60bf499cf",
    "merchant": "Omar H.",
    "house": "House Ledger",
    "points": 170,
    "active_days": 2,
    "renown": 77,
    "stars": 8,
    "errands": 2,
    "calls": 1,
    "steward": 0
   },
   "... 10 more"
  ],
  "honours": [
   {
    "key": "best_rush",
    "label": "Best rush",
    "merchant": "Amara O.",
    "value": 4
   },
   {
    "key": "best_forecaster",
    "label": "Best forecaster",
    "merchant": "Maya T.",
    "value": 1
   }
  ],
  "schedule": [
   {
    "day": 44,
    "index": 1,
    "objective": {
     "key": "renown",
     "title": "Make a Name",
     "blurb": "Earn renown any way you like. The house that is talked about wins the day.",
     "source": "renown",
     "unit": "renown",
     "where": "guild"
    }
   },
   {
    "day": 45,
    "index": 2,
    "objective": {
     "key": "calls",
     "title": "Weather Eyes",
     "blurb": "Call tomorrow at Pip's Roost. Every forecast placed counts, right or wrong.",
     "source": "placed",
     "unit": "forecasts",
     "where": "roost"
    }
   },
   "... 2 more"
  ],
  "rules": {
   "sources": [
    {
     "key": "renown",
     "label": "Renown earned",
     "unit": "renown",
     "points": 1,
     "cap": 120,
     "where": "guild"
    },
    {
     "key": "stars",
     "label": "Rush stars",
     "unit": "stars",
     "points": 6,
     "cap": 15,
     "where": "shop"
    },
    "... 3 more"
   ],
   "bonus_per_member": 40,
   "lines": [
    "Everything you do on the four days scores for your house: renown, rush stars, errands, forecasts called right and fish put back at the Docks.",
    "Each day has a house objective. Reach it together and the house earns a bonus.",
    "... 2 more"
   ],
   "prizes": {
    "house": {
     "cosmetic": "banner_wars",
     "name": "Market Wars Banner",
     "title": "Champion of the Market Wars",
     "achievement": "market_wars_champion"
    },
    "honours": [
     {
      "key": "best_rush",
      "label": "Best rush",
      "title": "Bell of the Wars",
      "achievement": "wars_best_rush"
     },
     {
      "key": "best_forecaster",
      "label": "Best forecaster",
      "title": "Oracle of the Wars",
      "achievement": "wars_best_forecaster"
     },
     "... 1 more"
    ]
   }
  }
 },
 "project": {
  "exists": true,
  "key": "lighthouse",
  "name": "The Lighthouse",
  "state": "failed",
  "target": 4800,
  "raised": 4780,
  "pct": 99,
  "announced_day": 31,
  "deadline_day": 40,
  "funded_day": null,
  "lit_day": null,
  "today": 46,
  "effects": [
   {
    "key": "harbour",
    "value": 25,
    "text": "The harbour holds 25% more fish."
   },
   {
    "key": "effort",
    "value": 3,
    "text": "Every merchant wakes with 3 more effort each dawn."
   },
   "... 1 more"
  ],
  "fair_share": 400,
  "enrolled": 12,
  "givers": 8,
  "non_givers": 4,
  "top3_share_pct": 58.6,
  "visitor_coins": 0,
  "merchants": [
   {
    "player_id": "86d05173-2b9f-422f-aa9e-b55f42ded303",
    "merchant": "Amara O.",
    "house": "House Ledger",
    "coins": 1200,
    "gifts": 3,
    "first_day": 33,
    "last_day": 40,
    "share_pct": 25.1,
    "refunded": true
   },
   {
    "player_id": "988dbbbf-b8bb-4faf-b0a0-88b05aca0779",
    "merchant": "Maya T.",
    "house": "House Lantern",
    "coins": 800,
    "gifts": 2,
    "first_day": 31,
    "last_day": 36,
    "share_pct": 16.7,
    "refunded": true
   },
   "... 10 more"
  ],
  "houses": [
   {
    "house": "House Ledger",
    "coins": 1600,
    "givers": 2,
    "members": 2
   },
   {
    "house": "House Lantern",
    "coins": 1200,
    "givers": 2,
    "members": 2
   },
   "... 4 more"
  ]
 }
}
```

