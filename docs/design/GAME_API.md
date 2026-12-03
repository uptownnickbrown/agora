# GAME_API: game-layer backend (stage 1)

Everything here is verified against a live server. All paths are under the API root. `{wid}` is the world id.
All `/worlds/{wid}/...` calls need the player's bearer token. Errors are `{"detail": "<plain sentence>"}` with 400 (rule
broken), 403, 404. The JSON below is real output (lists trimmed to two rows; the shape of every row is shown).

Rules of the layer
- Renown is game-only XP. It is never a grade input.
- Every GET is read-only except `/state`'s existing daily-bonus behaviour. The things that used to be "seen on read"
  (crier read cursor, dawn seen, errands collected) are explicit POSTs.
- Errands are computed from the event log; nothing needs bookkeeping when the player acts.
- Portrait ids are `avatars/a01`..`avatars/a16`; the art file is `public/assets/avatars/a01.webp` (and `a01_full.webp`).

## 1. Identity

### GET `/worlds/{wid}/profile`  and  POST `/worlds/{wid}/profile`
POST body: `{"shop_name": "Copper & Crumb", "portrait": "a07"}` (either field optional; portrait accepts `a07` or
`avatars/a07`). Shop name: 2..28 chars, letters, digits, spaces and `' & - . , !` only. Unset shop name defaults to
`"<first name>'s"` (`shop_name_custom` false). Both responses:

```json
{
  "merchant": "Priya N.",
  "shop_name": "Copper & Crumb",
  "shop_name_custom": true,
  "portrait": "avatars/a07",
  "portrait_custom": true,
  "house": {
    "id": "1d718c33-bb83-4918-8866-b8af3d7a5d2f",
    "key": "bellows",
    "name": "House Bellows",
    "short": "Bellows",
    "color": "#C4633E"
  },
  "portraits": [
    "avatars/a01",
    "avatars/a02"
  ],
  "limits": {
    "shop_name_min": 2,
    "shop_name_max": 28
  },
  "renown": 208,
  "rank": {
    "id": "hawker",
    "name": "Hawker",
    "index": 1,
    "floor": 100,
    "next_at": 300,
    "next": "Shopkeeper",
    "to_next": 92,
    "progress": 0.54,
    "slots": 2
  },
  "changed": [
    "portrait",
    "shop_name"
  ]
}
```

`changed` is present on POST only. Validation failure example (400):
```json
{
  "detail": "a shop name needs at least 2 characters"
}
```

### GET `/worlds/{wid}/ranks`
The ladder for the Guild Hall screen.
```json
{
  "renown": 208,
  "rank": {
    "id": "hawker",
    "name": "Hawker",
    "index": 1,
    "floor": 100,
    "next_at": 300,
    "next": "Shopkeeper",
    "to_next": 92,
    "progress": 0.54,
    "slots": 2
  },
  "ladder": [
    {
      "id": "peddler",
      "name": "Peddler",
      "floor": 0,
      "slots": 1,
      "perk": "A pack, a patch of cobbles and one spot to dress your shop."
    },
    {
      "id": "hawker",
      "name": "Hawker",
      "floor": 100,
      "slots": 2,
      "perk": "A second dressing slot. People start to know your voice."
    },
    {
      "id": "shopkeeper",
      "name": "Shopkeeper",
      "floor": 300,
      "slots": 3,
      "perk": "A third dressing slot and a proper name over the door."
    }
  ]
}
```

Ranks: Peddler 0, Hawker 100, Shopkeeper 300, Trader 700, Merchant 1500, Magnate 3000. `slots` = shop dressing slots
(1,2,3,4,5,6). `rank.progress` is 0..1 toward `next_at` (1.0 at Magnate, `next` null).

## 2. GET `/worlds/{wid}/state`: additions
Every existing key is untouched. New or extended keys (a real player, trimmed):

```json
{
  "world": {
    "secs_to_close": 6586,
    "dev": true,
    "variant": "drought",
    "headline": {
      "title": "A quiet spell falls over the market.",
      "kind": "news",
      "day": 24,
      "art": null
    },
    "conditions": [
      {
        "kind": "slump",
        "title": "A quiet spell falls over the market.",
        "goods": [
          "tools",
          "garments"
        ],
        "since_day": 24,
        "until_day": 25,
        "art": null
      },
      {
        "kind": "drought",
        "title": "Drought!",
        "goods": [
          "grain"
        ],
        "since_day": 16,
        "until_day": 25,
        "art": "events/drought"
      }
    ]
  },
  "player": {
    "renown": 208,
    "rank": {
      "id": "hawker",
      "name": "Hawker",
      "index": 1,
      "floor": 100,
      "next_at": 300,
      "next": "Shopkeeper",
      "to_next": 92,
      "progress": 0.54,
      "slots": 2
    },
    "house": {
      "id": "1d718c33-bb83-4918-8866-b8af3d7a5d2f",
      "key": "bellows",
      "name": "House Bellows",
      "short": "Bellows",
      "color": "#C4633E"
    },
    "shop_name": "Thimble & Thread",
    "portrait": "avatars/a13",
    "profile_set": {
      "shop_name": true,
      "portrait": true
    },
    "net_worth": 13228,
    "standing": {
      "pos": 5,
      "of": 12,
      "ahead": {
        "merchant": "Zoe W.",
        "gap": 1197
      },
      "behind": {
        "merchant": "Maya T.",
        "gap": 304
      }
    }
  },
  "streaks": {
    "login": 1,
    "puzzle": 0,
    "login_best": 1,
    "puzzle_best": 2
  },
  "errands": {
    "done": 0,
    "of": 3,
    "claimable": false,
    "claimed": false,
    "collectable": 0
  },
  "badges": {
    "crier_unread": 33,
    "puzzle_open": true,
    "check_ready": false,
    "haggle_open": true,
    "open_stalls": 1,
    "open_bids": 0,
    "shop_empty": true,
    "effort_brimming": true,
    "loan": false,
    "errands_collectable": 0,
    "chest_ready": false,
    "dawn_pending": true
  },
  "dawn": {
    "day": 24,
    "pending": true
  }
}
```

Notes
- `world.secs_to_close`: seconds until the next scheduled nightly close (null if the world is not active).
- `world.dev`: true only when the playtest kit is mounted (env dev/test). Show the dev drawer on this flag.
- `world.variant`: `"festival" | "drought" | "smog" | "tournament" | null`; priority tournament > festival > drought > smog
  (smog counts from week 6 when the smog level is 80 or more). Pick the town repaint from it.
- `world.headline`: latest Crier title with its kind and day; `art` is an event art slot (e.g. `events/festival`) or null.
- `world.conditions`: the active scripted conditions with their art slot, for the event card.
- `player.portrait` is `"avatars/aNN"` always (a deterministic default when never chosen). `profile_set` says whether
  the player picked a name / face (drive the first-run name-your-shop prompt off `profile_set.shop_name == false`).
- `player.standing`: `pos` of `of` by net worth (other demo visitors hidden); `ahead`/`behind` are the neighbours with the gap.
- `player.net_worth` counts coins + goods at the last close + resting escrow + shop stock, minus the Guild loan.
- `streaks`: `login` and `puzzle` current counts plus bests.
- `errands`: `done` of `of`; `collectable` = finished errands whose renown is not yet collected; `claimable` = all three done and chest unopened; `claimed` = chest opened.
- `badges` (hub dots): `crier_unread` (count of posts not yet read), `puzzle_open`, `check_ready`, `haggle_open`,
  `open_stalls` (your resting sell orders), `open_bids`, `shop_empty`, `effort_brimming`, `loan`, `errands_collectable`,
  `chest_ready`, `dawn_pending`.
- `dawn`: `{"day": last closed day, "pending": the player has not yet seen it}`. Show the dawn screen when `pending`.
- `POST /worlds/{wid}/gather` now takes `{"good_id","effort","roll": false}` and returns `rolls` and `bumpers` too.

## 3. Crier read cursor
### POST `/worlds/{wid}/crier/read`  (no body)
```json
{
  "unread": 0,
  "read_through_day": 24
}
```

## 4. Errands

Three per player per world day: `slot` easy (10 renown), trade (15), work (20); a finished set opens the chest (+5 renown
and one crate). Kinds: `puzzle check crier haggle fish meal sell buy shop trade_both gather craft effort revenue`.
`go` is a place id: `tavern roost crier caravan docks workshop market shop`.
`progress` is computed live from the event log. Renown is paid on collect, not on completion.

### GET `/worlds/{wid}/errands`
```json
{
  "day": 25,
  "items": [
    {
      "id": "d25-fish",
      "kind": "fish",
      "slot": "easy",
      "title": "Cast your line once",
      "detail": "The water is patient. Bring 3 effort and a little luck.",
      "target": 1,
      "progress": 1,
      "done": true,
      "go": "docks",
      "renown": 10,
      "collected": false
    },
    {
      "id": "d25-buy",
      "kind": "buy",
      "slot": "trade",
      "title": "Buy 3 of anything at the Market",
      "detail": "Something you need, or something you can turn into more.",
      "target": 3,
      "progress": 3,
      "done": true,
      "go": "market",
      "renown": 15,
      "collected": false
    },
    {
      "id": "d25-gather",
      "kind": "gather",
      "slot": "work",
      "title": "Bring in 18 grain",
      "detail": "Your specialty comes in 3 to an effort. The Fields are waiting.",
      "target": 18,
      "progress": 18,
      "done": true,
      "go": "workshop",
      "renown": 20,
      "collected": false
    }
  ],
  "done": 3,
  "of": 3,
  "all_done": true,
  "collectable": 3,
  "renown_available": 50,
  "chest": {
    "claimable": true,
    "claimed": false,
    "crates": 3,
    "bonus_renown": 5,
    "picked": null,
    "reward": null,
    "reveal": null
  }
}
```

`chest.reveal` is null until the chest is opened.

### POST `/worlds/{wid}/errands/collect`  (no body)
Pays renown for every finished, uncollected errand (idempotent: a second call collects nothing).
```json
{
  "collected": [
    {
      "id": "d25-fish",
      "kind": "fish",
      "title": "Cast your line once",
      "renown": 10
    },
    {
      "id": "d25-buy",
      "kind": "buy",
      "title": "Buy 3 of anything at the Market",
      "renown": 15
    }
  ],
  "renown_gained": 45,
  "renown": 253,
  "rank": {
    "id": "hawker",
    "name": "Hawker",
    "index": 1,
    "floor": 100,
    "next_at": 300,
    "next": "Shopkeeper",
    "to_next": 47,
    "progress": 0.765,
    "slots": 2
  },
  "rank_up": null,
  "errands": {
    "day": 25,
    "items": [
      {
        "id": "d25-fish",
        "kind": "fish",
        "slot": "easy",
        "title": "Cast your line once",
        "detail": "The water is patient. Bring 3 effort and a little luck.",
        "target": 1,
        "progress": 1,
        "done": true,
        "go": "docks",
        "renown": 10,
        "collected": true
      },
      {
        "id": "d25-buy",
        "kind": "buy",
        "slot": "trade",
        "title": "Buy 3 of anything at the Market",
        "detail": "Something you need, or something you can turn into more.",
        "target": 3,
        "progress": 3,
        "done": true,
        "go": "market",
        "renown": 15,
        "collected": true
      }
    ],
    "done": 3,
    "of": 3,
    "all_done": true,
    "collectable": 0,
    "renown_available": 50,
    "chest": {
      "claimable": true,
      "claimed": false,
      "crates": 3,
      "bonus_renown": 5,
      "picked": null,
      "reward": null,
      "reveal": null
    }
  }
}
```
`rank_up` is null or `{"from":{id,name},"to":{id,name,slots,perk}}`.

### POST `/worlds/{wid}/errands/claim`   `{"crate": 0|1|2}`
Requires all three errands done (400 "finish all three errands first..." otherwise). Also collects any pending errand renown.
Crates are seeded (coppers 20..80, or +5 effort, or bonus renown 15..30), moved through the ledger with events.
`reward.gained` is what the player actually got (effort is capped); `crates` is the reveal of all three.
```json
{
  "crate": 1,
  "reward": {
    "kind": "coins",
    "amount": 50,
    "label": "50 coppers",
    "gained": 50
  },
  "crates": [
    {
      "kind": "effort",
      "amount": 5,
      "label": "+5 effort",
      "picked": false
    },
    {
      "kind": "coins",
      "amount": 50,
      "label": "50 coppers",
      "picked": true
    },
    {
      "kind": "coins",
      "amount": 60,
      "label": "60 coppers",
      "picked": false
    }
  ],
  "bonus_renown": 5,
  "collected": [],
  "renown_gained": 5,
  "renown": 258,
  "rank": {
    "id": "hawker",
    "name": "Hawker",
    "index": 1,
    "floor": 100,
    "next_at": 300,
    "next": "Shopkeeper",
    "to_next": 42,
    "progress": 0.79,
    "slots": 2
  },
  "rank_up": null,
  "coins": 4223,
  "effort": 227,
  "errands": {
    "day": 25,
    "items": [
      {
        "id": "d25-fish",
        "kind": "fish",
        "slot": "easy",
        "title": "Cast your line once",
        "detail": "The water is patient. Bring 3 effort and a little luck.",
        "target": 1,
        "progress": 1,
        "done": true,
        "go": "docks",
        "renown": 10,
        "collected": true
      },
      {
        "id": "d25-buy",
        "kind": "buy",
        "slot": "trade",
        "title": "Buy 3 of anything at the Market",
        "detail": "Something you need, or something you can turn into more.",
        "target": 3,
        "progress": 3,
        "done": true,
        "go": "market",
        "renown": 15,
        "collected": true
      },
      {
        "id": "d25-gather",
        "kind": "gather",
        "slot": "work",
        "title": "Bring in 18 grain",
        "detail": "Your specialty comes in 3 to an effort. The Fields are waiting.",
        "target": 18,
        "progress": 18,
        "done": true,
        "go": "workshop",
        "renown": 20,
        "collected": true
      }
    ],
    "done": 3,
    "of": 3,
    "all_done": true,
    "collectable": 0,
    "renown_available": 50,
    "chest": {
      "claimable": false,
      "claimed": true,
      "crates": 3,
      "bonus_renown": 5,
      "picked": 1,
      "reward": {
        "kind": "coins",
        "amount": 50,
        "label": "50 coppers",
        "gained": 50
      },
      "reveal": [
        {
          "kind": "effort",
          "amount": 5,
          "label": "+5 effort",
          "picked": false
        },
        {
          "kind": "coins",
          "amount": 50,
          "label": "50 coppers",
          "picked": true
        },
        {
          "kind": "coins",
          "amount": 60,
          "label": "60 coppers",
          "picked": false
        }
      ]
    }
  }
}
```
Second claim (400): ```json
{
  "detail": "you have already opened today's crate. Three more errands tomorrow"
}
```

## 5. Dawn report

### GET `/worlds/{wid}/dawn`   (optional `?day=N`)
Read-only. Default is the most recently closed day. `latest` true when it is that day, `seen` whether the player has
dismissed it, `today` the live world day. Empty sections are empty arrays / null / zero.

```json
{
  "day": 25,
  "week": 6,
  "today": 26,
  "latest": true,
  "seen": false,
  "till": {
    "sales": [],
    "total": 0,
    "units": 0,
    "walked": null
  },
  "works": {
    "produced": [
      {
        "facility": "mine",
        "name": "Mine",
        "good": "ore",
        "qty": 4,
        "upkeep": 4
      },
      {
        "facility": "smelter",
        "name": "Smelter",
        "good": "iron",
        "qty": 2,
        "upkeep": 4
      }
    ],
    "upkeep": 8,
    "idle": []
  },
  "stalls": {
    "sold": [
      {
        "good": "iron",
        "qty": 2,
        "price": 100,
        "to": "The Countryside",
        "coins": 200
      }
    ],
    "more": 0,
    "returned": [
      {
        "good": "grain",
        "qty": 304
      }
    ],
    "refunded": 0,
    "total": 200,
    "units": 2
  },
  "purchases": {
    "bought": [
      {
        "good": "wool",
        "qty": 3,
        "price": 5,
        "from": "Amara O.",
        "coins": 15
      }
    ],
    "more": 0,
    "total": 15,
    "units": 3
  },
  "movers": [
    {
      "good": "grain",
      "name": "Grain",
      "close": 22,
      "prev": 20,
      "change": 2,
      "change_pct": 10.0,
      "held": 677,
      "value_change": 1354,
      "traded": true
    },
    {
      "good": "flour",
      "name": "Flour",
      "close": 165,
      "prev": 150,
      "change": 15,
      "change_pct": 10.0,
      "held": 30,
      "value_change": 450,
      "traded": true
    }
  ],
  "worth": {
    "now": 26659,
    "prev": 13228,
    "delta": 13431
  },
  "standing": {
    "pos": 2,
    "prev_pos": 5,
    "of": 12,
    "passed": [
      "Lena F.",
      "Ethan L."
    ],
    "passed_by": [
      "Amara O."
    ]
  },
  "house": {
    "id": "1d718c33-bb83-4918-8866-b8af3d7a5d2f",
    "key": "bellows",
    "name": "House Bellows",
    "short": "Bellows",
    "color": "#C4633E",
    "pos": 2,
    "prev_pos": 1,
    "of": 6,
    "net_worth": 47087,
    "delta": 14864
  },
  "headline": {
    "title": "The Lantern Festival begins!",
    "kind": "news",
    "day": 25,
    "art": "events/festival",
    "body": ""
  },
  "achievements": [],
  "renown": {
    "earned": 228,
    "total": 258,
    "rank": {
      "id": "hawker",
      "name": "Hawker",
      "index": 1,
      "floor": 100,
      "next_at": 300,
      "next": "Shopkeeper",
      "to_next": 42,
      "progress": 0.79,
      "slots": 2
    },
    "rank_up": "hawker"
  },
  "streak": {
    "count": 2,
    "coins": 11
  },
  "teaser": {
    "kind": "new_week",
    "day": 28,
    "in_days": 2,
    "title": "Week 7 opens in 2 days",
    "detail": "New rules and new chances.",
    "art": null
  },
  "errands": {
    "day": 26,
    "done": 0,
    "of": 3,
    "items": [
      {
        "id": "d26-check",
        "kind": "check",
        "title": "Answer one of Pip's questions",
        "go": "roost",
        "renown": 10,
        "done": false
      },
      {
        "id": "d26-shop",
        "kind": "shop",
        "title": "Put 8 goods on your shop shelves",
        "go": "shop",
        "renown": 15,
        "done": false
      }
    ]
  },
  "effort": {
    "now": 40,
    "cap": 40,
    "per_day": 20
  }
}
```

Notes
- `till`: the player's own shop shelf sales to passers-by (`sales[]`), `walked` = customers who left without buying (null when the log has no walk-out data).
- `works.produced[]` per facility with its upkeep; `idle[]` rows `{facility,name,reason:"no_inputs"|"no_coins",missing?}` when the economy emitted them.
- `stalls`: resting orders that were filled by others: `to` is a persona or classmate name (`The Countryside` when unnamed). `returned` is stock handed back from expired orders, `refunded` escrow coins. `more` counts rows past the first 12.
- `purchases`: the mirror for buy fills.
- `movers`: the biggest price moves plus goods the player holds; `value_change = change * held`.
- `standing.passed` / `passed_by`: classmates who changed places with you.
- `house`: your House's rank by combined net worth, with `delta`.
- `headline.art`: event art slot from the Crier title (mapping ported from the old `eventArt`), or null.
- `renown.earned` / `total` / `rank` / `rank_up` (rank id the player reached since the last dawn, else null).
- `teaser`: the next publicly announced beat (new week, scheduled public event); never a secret one. Null if none.
- `errands`: the new day's three errands so the dawn screen can end on "today's errands".
- `streak.coins` is the login bonus awarded for that streak count.

### POST `/worlds/{wid}/dawn/seen`  (no body)
```json
{
  "seen_day": 24,
  "dawn": {
    "day": 24,
    "pending": false
  }
}
```

## 6. Leaderboards  GET `/worlds/{wid}/leaderboards`
Every row of every board carries `player_id, merchant, shop_name, portrait, rank {id,name}, house, you, pos`.
Boards: `wealth` (`net_worth`), `renown` (`renown`), `puzzle_streaks` (`streak, best, alive`), `biggest_catch` (`weight`),
`houses` (`house, net_worth, members, renown, id, key, color, you, pos`).
```json
{
  "wealth": [
    {
      "player_id": "fa256147-344e-4b12-b150-45b564bc2f89",
      "merchant": "Lena F.",
      "shop_name": "Lena's",
      "portrait": "avatars/a02",
      "rank": {
        "id": "shopkeeper",
        "name": "Shopkeeper"
      },
      "house": {
        "id": "1d718c33-bb83-4918-8866-b8af3d7a5d2f",
        "key": "bellows",
        "name": "House Bellows",
        "short": "Bellows",
        "color": "#C4633E"
      },
      "you": false,
      "net_worth": 19018,
      "pos": 1
    }
  ],
  "renown": [
    {
      "player_id": "75795a5d-cd59-4035-a5f4-23de82450fa1",
      "merchant": "Sam K.",
      "shop_name": "The Mended Kettle",
      "portrait": "avatars/a14",
      "rank": {
        "id": "shopkeeper",
        "name": "Shopkeeper"
      },
      "house": {
        "id": "bd072585-25bd-4595-9aa2-d239d10b9f3d",
        "key": "quill",
        "name": "House Quill",
        "short": "Quill",
        "color": "#B5485D"
      },
      "you": false,
      "renown": 535,
      "pos": 1
    }
  ],
  "puzzle_streaks": [
    {
      "player_id": "779bd663-0eb9-4047-a8dc-2910afb890b2",
      "merchant": "Omar H.",
      "shop_name": "Sparrow & Sons",
      "portrait": "avatars/a06",
      "rank": {
        "id": "hawker",
        "name": "Hawker"
      },
      "house": {
        "id": "d3bce0da-a761-4c29-bafb-ae193c713a20",
        "key": "compass",
        "name": "House Compass",
        "short": "Compass",
        "color": "#7A9460"
      },
      "you": false,
      "streak": 6,
      "best": 6,
      "alive": true,
      "pos": 1
    }
  ],
  "biggest_catch": [
    {
      "player_id": "3e663186-626b-4c4e-8945-d350b8d355f8",
      "merchant": "Zoe W.",
      "shop_name": "Hearth & Barrel",
      "portrait": "avatars/a04",
      "rank": {
        "id": "shopkeeper",
        "name": "Shopkeeper"
      },
      "house": {
        "id": "a082d35b-c576-4816-94a8-b1cd1d803730",
        "key": "anchor",
        "name": "House Anchor",
        "short": "Anchor",
        "color": "#4F7F9B"
      },
      "you": false,
      "weight": 1860,
      "pos": 1
    }
  ],
  "houses": [
    {
      "house": "House Bellows",
      "net_worth": 32246,
      "members": 2,
      "renown": 695,
      "id": "1d718c33-bb83-4918-8866-b8af3d7a5d2f",
      "key": "bellows",
      "color": "#C4633E",
      "you": true,
      "pos": 1
    }
  ]
}
```

## 7. Playtest kit (AGORA_DEV_TOOLS=true AND env dev or test)
FAILS CLOSED. The kit is on only when the server was started with an explicit `AGORA_DEV_TOOLS=true` AND
`AGORA_ENV` is `dev` or `test` (`AGORA_ENV` itself defaults to `prod`). Either one missing: the router is not
mounted and every handler also 404s. Local servers, docker compose and the test suite set both; production
sets neither. The api logs `dev tools: ON ...` or `dev tools: off ...` at startup. All act on the CALLING player and need
the caller to belong to the world. Detect availability with `state.world.dev`.

### GET `/dev/presets`
```json
{
  "presets": [
    {
      "name": "fresh",
      "label": "Fresh off the cart",
      "blurb": "Day one: 200 coppers, a pack of your specialty, a bare stall and no name over the door yet.",
      "min_week": 1,
      "coins": 200,
      "effort": 20,
      "renown": 0,
      "rank": {
        "id": "peddler",
        "name": "Peddler"
      },
      "works": 0,
      "shelves": 0,
      "cosmetics": 0,
      "achievements": 0,
      "shop_name": null,
      "portrait": null
    },
    {
      "name": "apprentice",
      "label": "Apprentice",
      "blurb": "A week in: first works built, two goods on the shelf, an awning up, a streak begun. Hawker rank.",
      "min_week": 2,
      "coins": 420,
      "effort": 26,
      "renown": 140,
      "rank": {
        "id": "hawker",
        "name": "Hawker"
      },
      "works": 1,
      "shelves": 2,
      "cosmetics": 2,
      "achievements": 2,
      "shop_name": "The Lucky Sheaf",
      "portrait": "avatars/a05"
    }
  ],
  "scenes": [
    "festival",
    "drought"
  ],
  "cosmetics": [
    "awning_striped",
    "sign_gilt"
  ],
  "achievements": [
    "traveling_merchant",
    "first_trade"
  ]
}
```

### POST `/dev/worlds/{wid}/grant`
`{"coins": int, "effort": int, "renown": int, "goods": {"bread": 4}, "cosmetics": ["peacock"], "achievements": ["silver_tongue"]}` (all optional)
```json
{
  "coins": 4099,
  "effort": 50,
  "renown": 310,
  "rank": {
    "id": "shopkeeper",
    "name": "Shopkeeper",
    "index": 2,
    "floor": 300,
    "next_at": 700,
    "next": "Trader",
    "to_next": 390,
    "progress": 0.025,
    "slots": 3
  },
  "rank_up": {
    "from": {
      "id": "hawker",
      "name": "Hawker"
    },
    "to": {
      "id": "shopkeeper",
      "name": "Shopkeeper",
      "slots": 3,
      "perk": "A third dressing slot and a proper name over the door."
    }
  },
  "inventory": {
    "bread": 4
  },
  "cosmetics": [
    "peacock"
  ],
  "achievements": [
    "first_trade",
    "silver_tongue"
  ],
  "unknown_cosmetics": []
}
```

### POST `/dev/worlds/{wid}/preset`   `{"name": "fresh"|"apprentice"|"shopkeeper"|"tycoon", "set_week": true}`
Rewrites the acting player into that stage of life; `set_week` also moves the world to the preset's minimum week.
```json
{
  "preset": "tycoon",
  "label": "Tycoon",
  "week": 6,
  "week_changed": true,
  "coins": 9500,
  "effort": 40,
  "renown": 3200,
  "rank": {
    "id": "magnate",
    "name": "Magnate",
    "index": 5,
    "floor": 3000,
    "next_at": null,
    "next": null,
    "to_next": 0,
    "progress": 1.0,
    "slots": 6
  },
  "shop_name": "The Gilded Ledger",
  "portrait": "avatars/a12",
  "inventory": {
    "bread": 14,
    "cloth": 12,
    "fish": 12,
    "flour": 12,
    "garments": 10,
    "glowdye": 5,
    "herbs": 20,
    "iron": 10,
    "lumber": 52,
    "medicine": 8,
    "ore": 18,
    "tapestries": 6,
    "tools": 32,
    "wood": 60
  },
  "facilities": [
    {
      "kind": "woodlot",
      "tier": 3,
      "workers": 4
    },
    {
      "kind": "smithy",
      "tier": 3,
      "workers": 3
    }
  ],
  "shop": [
    {
      "good": "tools",
      "price": 264,
      "qty": 12
    },
    {
      "good": "lumber",
      "price": 66,
      "qty": 14
    }
  ],
  "cosmetics": [
    "awning_striped",
    "sign_gilt"
  ],
  "equipped": [
    "awning_striped",
    "sign_gilt"
  ],
  "achievements": [
    "traveling_merchant",
    "first_trade"
  ],
  "licenses": [
    "glowdye"
  ],
  "streaks": {
    "login": 21,
    "puzzle": 14
  },
  "mastery_objectives": 25
}
```

### POST `/dev/worlds/{wid}/close`   `{"days": 1}`  (1..30)
Runs the real nightly close n times (the same path as the cron). Returns each day's report.
```json
{
  "closed": 1,
  "day": 26,
  "week": 6,
  "state": "active",
  "reports": [
    {
      "closed_day": 25,
      "produced": {
        "grain": 26,
        "cloth": 4,
        "bread": 2,
        "ore": 4,
        "iron": 2,
        "flour": 4,
        "wood": 28,
        "tools": 10,
        "tapestries": 4,
        "glowdye": 10
      },
      "retail_sold": 24,
      "volume": 48,
      "moments": 3
    }
  ]
}
```

### POST `/dev/worlds/{wid}/tick`
Runs one market beat (townsfolk tick with a fixed 0.05-day slice so the town visibly moves).
```json
{
  "ticked": true,
  "via": "npc.refresh_npc_orders",
  "result": 112,
  "day": 25
}
```

### POST `/dev/worlds/{wid}/week`   `{"week": 1..7}`
```json
{
  "week": 5,
  "from": 6,
  "state": "active",
  "day": 26
}
```

### POST `/dev/worlds/{wid}/scene`   `{"variant": "festival"|"drought"|"smog"|"tournament"|"clear"}`
Stages a world condition so `world.variant` and `world.conditions` change (and the Crier headline).
```json
{
  "scene": "festival",
  "variant": "festival",
  "conditions": [
    {
      "kind": "festival",
      "title": "The Lantern Festival begins!",
      "goods": [
        "garments",
        "bread"
      ],
      "since_day": 25,
      "until_day": 27,
      "art": "events/festival"
    },
    {
      "kind": "slump",
      "title": "A quiet spell falls over the market.",
      "goods": [
        "tools",
        "garments"
      ],
      "since_day": 24,
      "until_day": 25,
      "art": null
    }
  ]
}
```

### POST `/dev/worlds/{wid}/dress-class`  (no body)
Gives every classmate still on defaults a shop name, portrait and plausible renown, so boards look alive. Returns `{"dressed": n}`.
