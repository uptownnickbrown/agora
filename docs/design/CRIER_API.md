# CRIER API (stage 3, crier) -- exact JSON

Captured from a live server on :8047 (a seeded week-4 class). All paths are under `/worlds/{wid}`; auth is the usual bearer
token. GETs are pure reads. The old routes `GET /crier` (the raw post list) and `POST /crier/read` (the read cursor,
`{"unread": 0, "read_through_day": n}`) are unchanged and still drive `badges.crier_unread`.

## What an edition is

One JSON document per closed world day, built inside the close (`services/crier.build_edition_safe`, which can never fail the
close) and stored in `crier_editions`. A world that closed days before this code existed has no rows: `GET` builds that day in
memory (same words every time, because the paper is deterministic from world id + day) and `POST .../open` stores it. A back-dated
edition has `teaser: null` (tomorrow's beats are no longer knowable); a live one always has a teaser.

- `lead`: the day's big story. `kind`: `beat` (a scripted beat: the instructor's or the game's announcement, `scripted: true`, `art`
  is an event painting slot such as `events/festival`, `events/decree`, `events/charter`, or null), `mover` (the biggest honest
  price move: at least 8% and 3 coppers; `good` names it, `art` is null) or `quiet` (nothing moved; `good` is the busiest good).
  `body` is 1 to 3 short paragraphs. `template` keeps the template headline and lede; `polished` is true once the optional
  LLM pass has rewritten `headline` and `lede` (see "Polish" below).
- `items`: three to five short stories (`i1`..`i5`, in print order). `kind`: `rush` (best Shop Rush of the day), `sellout` (a shop
  that sold out overnight), `rank` (a new rank), `undercut` (a stall chalked well under the square), `fishery`, `houses`, `mover`
  (only when a beat leads), `works`, `busy`, `plain` (a very quiet day). `who` is the person the story is about or null:
  `{player_id, name (first name), shop_name, shop (a phrase: "Maya's shop" if unnamed), portrait, rank, house}`. `good` is a
  good id when the story is about one, else null. `art` is a scene slot (fishery: `scenes/docks_water`) or null.
- `prices`: every good that closed that day, ordered raw, processed, finished then name: `close`, `prev` (null on a good's first
  day), `delta`, `pct`, `dir` (`up|down|flat`), `volume`, `trail` (up to six closes ending today, for a sparkline).
- `standings.merchants`: the top five by net worth that day (visitors never appear) with `pos`, `prev_pos`, `move` (places
  gained, negative = lost), `net_worth`, `you` (true on the reader's own row). `standings.you` is the reader's row
  `{pos, of, net_worth}` when they are not in the top five, else null. `standings.houses`: every house, `pos`, `prev_pos`,
  `net_worth`, `color`.
- `fishery`: `{stock, capacity, pct, delta_pct}` for a gauge, or null.
- `teaser`: tomorrow's PUBLIC beat only (a beat flagged public, an announced festival, an open auction, a tournament, next week's
  arrivals; secret beats are never returned), or a gentle "nothing scheduled" line (`kind: "none"`). `art` as for the lead.
- Voice rules: only game actions name people; no mastery, check or grade data ever; no em dashes; kind, never mean.

### Stamps

Four canned reactions, structured only: `cheer` "Hear, hear", `laugh` "Ha!", `gasp` "Well I never", `clip` "Worth keeping". One per
student per story (`lead` or `i1`..`i5`). Pressing a different stamp swaps yours; pressing your own again lifts it. Counts are public.

## GET /crier/editions?limit=12  (limit 1..40, newest first)

```json
{
  "latest": 24,
  "editions": [
    {
      "day": 24,
      "no": 24,
      "week": 4,
      "dateline": "Market Day 24, Week 4",
      "headline": "A quiet spell falls over the market",
      "lede": "Word spread from stall to stall before the ink was dry.",
      "kind": "beat",
      "art": null,
      "good": null,
      "items": 5,
      "stamps": 0
    },
    {
      "day": 23,
      "no": 23,
      "week": 4,
      "dateline": "Market Day 23, Week 4",
      "headline": "The Guild offers Charters",
      "lede": "Take a factory charter (great fixed cost, low marginal cost) or stay artisan.",
      "kind": "beat",
      "art": "events/charter",
      "good": null,
      "items": 5,
      "stamps": 0
    },
    {
      "day": 22,
      "no": 22,
      "week": 4,
      "dateline": "Market Day 22, Week 4",
      "headline": "Buyers pay 276 for bread and nobody blinks",
      "lede": "Yesterday it was 154. Today the crowd wanted more than the stalls could spare, which is how prices have always worked, even before the paper.",
      "kind": "mover",
      "art": null,
      "good": "bread",
      "items": 5,
      "stamps": 3
    }
  ],
  "stamps": [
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
    {
      "id": "gasp",
      "label": "Well I never",
      "hint": "I did not see that coming"
    },
    {
      "id": "clip",
      "label": "Worth keeping",
      "hint": "Clip this for later"
    }
  ]
}
```

`latest` is the newest closed day (null before the first close). `stamps` at the top is the stamp box (id, label, hint), the same on
every call. `stamps` on a row counts the reactions on that edition.

## GET /crier/editions/{day}

404 `{"detail": "no edition for that day"}` when the day never closed.

```json
{
  "v": 2,
  "day": 22,
  "week": 4,
  "no": 22,
  "dateline": "Market Day 22, Week 4",
  "masthead": {
    "title": "The Agora Crier",
    "motto": "The paper that rang the bell first",
    "price_line": "One copper, or free to the curious"
  },
  "lead": {
    "kind": "mover",
    "headline": "Buyers pay 276 for bread and nobody blinks",
    "lede": "Yesterday it was 154. Today the crowd wanted more than the stalls could spare, which is how prices have always worked, even before the paper.",
    "body": [
      "The square closed bread at 276 coppers, up from 154 coppers yesterday. 4 goods changed hands.",
      "More people wanted it than there was to go around, so the price climbed until it found the buyers who wanted it most."
    ],
    "art": null,
    "good": "bread",
    "scripted": false,
    "id": "lead",
    "template": {
      "headline": "Buyers pay 276 for bread and nobody blinks",
      "lede": "Yesterday it was 154. Today the crowd wanted more than the stalls could spare, which is how prices have always worked, even before the paper."
    },
    "polished": false
  },
  "items": [
    {
      "kind": "rush",
      "headline": "Old Mill Sundries rings the bell",
      "text": "375 coppers from 9 customers in one busy minute, with 2 stars on the board. The queue is still talking about it.",
      "who": {
        "player_id": "b1753852-8864-4fd6-a987-6077f9e6e4c3",
        "name": "Ethan",
        "shop_name": "Old Mill Sundries",
        "shop": "Old Mill Sundries",
        "portrait": "avatars/a15",
        "rank": {
          "id": "shopkeeper",
          "name": "Shopkeeper"
        },
        "house": {
          "id": "c1bb81dc-f792-4c09-b947-f99bdd2e9bb1",
          "key": "lantern",
          "name": "House Lantern",
          "short": "Lantern",
          "color": "#D9A93F"
        }
      },
      "good": null,
      "art": null,
      "id": "i1"
    },
    {
      "kind": "sellout",
      "headline": "Sold out at Old Mill Sundries",
      "text": "The flour went fast. A bare shelf is a compliment, and also an invitation.",
      "who": {
        "player_id": "b1753852-8864-4fd6-a987-6077f9e6e4c3",
        "name": "Ethan",
        "shop_name": "Old Mill Sundries",
        "shop": "Old Mill Sundries",
        "portrait": "avatars/a15",
        "rank": {
          "id": "shopkeeper",
          "name": "Shopkeeper"
        },
        "house": {
          "id": "c1bb81dc-f792-4c09-b947-f99bdd2e9bb1",
          "key": "lantern",
          "name": "House Lantern",
          "short": "Lantern",
          "color": "#D9A93F"
        }
      },
      "good": "flour",
      "art": null,
      "id": "i2"
    },
    {
      "kind": "houses",
      "headline": "House Anchor leads the town",
      "text": "Anchor stands 3378 coppers ahead of Lantern. The other houses have been seen sharpening pencils.",
      "who": null,
      "good": null,
      "art": null,
      "id": "i3"
    },
    {
      "kind": "fishery",
      "headline": "The fishery keeps its balance",
      "text": "At 75 percent, the fish are being caught about as fast as they are born.",
      "who": null,
      "good": "fish",
      "art": "scenes/docks_water",
      "id": "i4"
    },
    {
      "kind": "works",
      "headline": "The workshops hummed",
      "text": "48 goods came off the benches and out of the fields. The smoke over the lane was described as productive.",
      "who": null,
      "good": null,
      "art": null,
      "id": "i5"
    }
  ],
  "prices": [  /* first 2 of 15 rows */
    {
      "good": "fish",
      "name": "Fish",
      "tier": "raw",
      "close": 45,
      "prev": 51,
      "delta": -6,
      "pct": -11.8,
      "dir": "down",
      "volume": 4,
      "trail": [
        46,
        46,
        52,
        45,
        51,
        45
      ]
    },
    {
      "good": "grain",
      "name": "Grain",
      "tier": "raw",
      "close": 14,
      "prev": 12,
      "delta": 2,
      "pct": 16.7,
      "dir": "up",
      "volume": 26,
      "trail": [
        14,
        12,
        11,
        12,
        12,
        14
      ]
    }
  ],
  "fishery": {
    "stock": 361,
    "capacity": 480,
    "pct": 75,
    "delta_pct": 0.6
  },
  "standings": {
    "merchants": [
      {
        "player_id": "b1753852-8864-4fd6-a987-6077f9e6e4c3",
        "name": "Ethan",
        "shop_name": "Old Mill Sundries",
        "shop": "Old Mill Sundries",
        "portrait": "avatars/a15",
        "rank": {
          "id": "shopkeeper",
          "name": "Shopkeeper"
        },
        "house": {
          "id": "c1bb81dc-f792-4c09-b947-f99bdd2e9bb1",
          "key": "lantern",
          "name": "House Lantern",
          "short": "Lantern",
          "color": "#D9A93F"
        },
        "pos": 1,
        "prev_pos": 1,
        "move": 0,
        "net_worth": 15180,
        "you": false
      },
      {
        "player_id": "74c5e4b9-0ad2-41df-99c5-a90a87534dce",
        "name": "Lena",
        "shop_name": "The Brass Button",
        "shop": "The Brass Button",
        "portrait": "avatars/a06",
        "rank": {
          "id": "shopkeeper",
          "name": "Shopkeeper"
        },
        "house": {
          "id": "23eab98a-789c-45e0-8e0a-275374043783",
          "key": "bellows",
          "name": "House Bellows",
          "short": "Bellows",
          "color": "#C4633E"
        },
        "pos": 2,
        "prev_pos": 2,
        "move": 0,
        "net_worth": 14209,
        "you": false
      },
      {
        "player_id": "7c985e26-a294-4f8b-b736-0273c2a1d4eb",
        "name": "Jordan",
        "shop_name": "The Wren & Wheel",
        "shop": "The Wren & Wheel",
        "portrait": "avatars/a11",
        "rank": {
          "id": "shopkeeper",
          "name": "Shopkeeper"
        },
        "house": {
          "id": "9b49fbe4-1ebb-4335-a0d5-625d1b09ed7e",
          "key": "anchor",
          "name": "House Anchor",
          "short": "Anchor",
          "color": "#4F7F9B"
        },
        "pos": 3,
        "prev_pos": 3,
        "move": 0,
        "net_worth": 13846,
        "you": false
      },
      {
        "player_id": "e8c9ff14-7b17-40f3-9429-dccb453b51c0",
        "name": "Zoe",
        "shop_name": "The Quiet Anvil",
        "shop": "The Quiet Anvil",
        "portrait": "avatars/a07",
        "rank": {
          "id": "shopkeeper",
          "name": "Shopkeeper"
        },
        "house": {
          "id": "9b49fbe4-1ebb-4335-a0d5-625d1b09ed7e",
          "key": "anchor",
          "name": "House Anchor",
          "short": "Anchor",
          "color": "#4F7F9B"
        },
        "pos": 4,
        "prev_pos": 4,
        "move": 0,
        "net_worth": 7747,
        "you": false
      },
      {
        "player_id": "6804ed25-6f72-4ebc-ac9a-f7a6838e6ff0",
        "name": "Sam",
        "shop_name": "Honey & Harness",
        "shop": "Honey & Harness",
        "portrait": "avatars/a09",
        "rank": {
          "id": "shopkeeper",
          "name": "Shopkeeper"
        },
        "house": {
          "id": "2d92d802-858c-4fef-9a3d-94c6c91b97aa",
          "key": "quill",
          "name": "House Quill",
          "short": "Quill",
          "color": "#B5485D"
        },
        "pos": 5,
        "prev_pos": 5,
        "move": 0,
        "net_worth": 5990,
        "you": false
      }
    ],
    "of": 12,
    "houses": [
      {
        "id": "9b49fbe4-1ebb-4335-a0d5-625d1b09ed7e",
        "key": "anchor",
        "name": "House Anchor",
        "short": "Anchor",
        "color": "#4F7F9B",
        "pos": 1,
        "prev_pos": 1,
        "net_worth": 21593
      },
      {
        "id": "c1bb81dc-f792-4c09-b947-f99bdd2e9bb1",
        "key": "lantern",
        "name": "House Lantern",
        "short": "Lantern",
        "color": "#D9A93F",
        "pos": 2,
        "prev_pos": 3,
        "net_worth": 18215
      },
      {
        "id": "23eab98a-789c-45e0-8e0a-275374043783",
        "key": "bellows",
        "name": "House Bellows",
        "short": "Bellows",
        "color": "#C4633E",
        "pos": 3,
        "prev_pos": 2,
        "net_worth": 18162
      },
      {
        "id": "2d92d802-858c-4fef-9a3d-94c6c91b97aa",
        "key": "quill",
        "name": "House Quill",
        "short": "Quill",
        "color": "#B5485D",
        "pos": 4,
        "prev_pos": 4,
        "net_worth": 8794
      },
      {
        "id": "a195d519-b9ec-4788-bfd2-30fcea112aee",
        "key": "compass",
        "name": "House Compass",
        "short": "Compass",
        "color": "#7A9460",
        "pos": 5,
        "prev_pos": 5,
        "net_worth": 8580
      },
      {
        "id": "dae9a986-c36b-4135-b027-28ee6ba6b1f7",
        "key": "ledger",
        "name": "House Ledger",
        "short": "Ledger",
        "color": "#8A6A48",
        "pos": 6,
        "prev_pos": 6,
        "net_worth": 6421
      }
    ],
    "you": {
      "pos": 10,
      "of": 12,
      "net_worth": 3035
    }
  },
  "teaser": null,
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
      {
        "id": "gasp",
        "label": "Well I never",
        "hint": "I did not see that coming"
      },
      {
        "id": "clip",
        "label": "Worth keeping",
        "hint": "Clip this for later"
      }
    ],
    "by_item": {
      "lead": {
        "counts": {
          "cheer": 2,
          "laugh": 1,
          "gasp": 0,
          "clip": 0
        },
        "total": 3,
        "mine": null
      }
    }
  },
  "nav": {
    "prev": 21,
    "next": 23,
    "latest": 24
  },
  "polished": false
}
```

`stamps.by_item` only has keys for stories somebody has stamped; treat a missing key as zero counts and `mine: null`. `nav.prev` and
`nav.next` are the neighbouring closed days (null at the ends); `nav.latest` is the newest.

## POST /crier/editions/{day}/open  (no body)

Call it when the reader opens an edition. It stores a back-dated edition and, when a model key is configured and the lead is not yet
polished, starts the polish AFTER the response (the response never waits for the model). Returns the same body as the GET above
(so a client can render from it). 404 as above. Do not poll it: a second GET some seconds later is how a client sees `polished: true`.

## POST /crier/editions/{day}/stamp  body `{"item": "lead", "stamp": "cheer"}`

```json
{"day":22,"item":"lead","stamp":null,"removed":true,"counts":{"cheer":2,"laugh":1,"gasp":0,"clip":0},"total":3,"mine":null}
```

A different stamp on the same story swaps yours (`removed: false`, the new `stamp`); the same stamp again lifts it:

```json
{"day":22,"item":"i1","stamp":null,"removed":true,"counts":{"cheer":0,"laugh":0,"gasp":0,"clip":0},"total":0,"mine":null}
```

Errors (HTTP 400): `{"detail":"That stamp is not in the box."}` (any stamp id outside the four) and `{"detail":"That story is not in this edition."}`
(an item the edition does not have). Each press also logs a `crier_stamp` event `{day, item, stamp, removed}`; it pays nothing.

## Polish (optional LLM, never inside the close)

`services/crier.polish` rewrites only `lead.headline` and `lead.lede` once per edition, with Haiku (`model_classify`) under the
tutor's per-world daily token budget. The rewrite is accepted only if it keeps every number of the template and is plain (no em
dashes, 4..90 and 10..260 characters). With no key, no budget, an error or a rejected rewrite, the template text stays and
`polished` stays false. The template is always in `lead.template`. Trigger: `POST .../open` (background task). The worker may also
call `services.crier.polish(db, world, day)` after a close; it is idempotent.

## Notes for the frontend

- `art` slots are `events/*` (png) or `scenes/*` (webp); resolve with `artSlug()` as elsewhere. When a lead has no `art`, pick by
  `kind`: `mover` and `quiet` use the market lane or the press scene.
- Read cursor: call `POST /crier/read` when the paper is opened (it clears `badges.crier_unread`) and `POST .../open` for the
  edition being shown.
- Migration `c9e5a7b1d3f6` (down_revision `b8d4f6a0c2e5`) creates `crier_editions` (unique world+day) and `crier_stamps` (unique
  world+day+item+player).
