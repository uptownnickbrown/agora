# RING_API: the Auction Ring carts (stage 4, section B)

Owner: ring builder. Code: `backend/app/services/ring.py`, `backend/app/api/ring.py`, model `RingCart`
(migration `a3c9e1f5b7d0`). Tests: `backend/tests/test_ring.py`. Every JSON body below was captured from a live
server (`:8031`, dev SQLite, a mid-course world on day 18); long arrays are trimmed with `...`.

## The idea in one paragraph

A student rings a bell. A caravanner arrives with a **buy cart** (N units; the asking price opens above the going
price and falls one step at a time) or a **sell call** (a visitor wants N units; her offer opens below the going price
and climbs). At every step the cart deals with whoever is already resting in the lane at that price (classmates'
wanted signs or stalls, townsfolk), through the normal matching path: ordinary trades, escrow and named
`order_filled` events. The ringer can **grab** (buy cart) or **sell** (sell call) at the price on the server's clock
at any moment. The cart stops at the host's hidden limit, waits there for a short "last call", then leaves. The
reveal names every taker and price, the host's limit, and the next rival, and gives 0-3 stars for nerve (paid as
renown).

## Rules the client can rely on

- **The clock is the server's.** The client animates from `clock` (`started_ms`, `step_ms`, `open`, `step`, `dir`),
  but the price that counts is always the server's. Re-sync from `clock.now_ms` on every response.
- **GETs never write.** `GET /ring` and `GET /ring/carts/{id}` are pure reads. Steps are posted (fills happen) only
  by POSTs: the ringer's `tick` / `grab` / `sell`, **any classmate's** Ring POST (every Ring POST settles every overdue
  cart in the world first), and the daily close. So a cart whose ringer closes the tab still finishes and settles.
  Poll with `POST .../tick` (about once per `step_ms`); a GET shows `clock.behind > 0` when steps are due but not
  yet posted.
- **A late poll sees exactly what happened.** `takers` lists every fill in order, each with its own `step`, `t_ms`
  (ms after the bell) and `price`. A client that polls after 10 s sees the same list as one that polled every step.
- **Stale screens.** `grab`/`sell` carry the `price` on the player's screen. If the server's price is the same or
  better for the player, the deal goes through **at the server's price** (`asked` echoes what was sent). If it is
  worse (the screen is ahead of the server), the answer is `{"ok": false, "reason": "stale_price", "price": <current>}`
  with HTTP 200 and nothing moves. On a falling buy dial a screen that is *behind* is always in the player's favour,
  so a slow tap is never punished.
- **Hidden until it fills or the cart is over:** the host's limit, the step at which it is reached, and every rival's
  price. While open, `rivals[]` carries faces, how many they want, and a seeded **tell** only (`0` idle, `1` eyeing it,
  `2` about to jump; `say` is a short line such as `"tempting..."`, `"hmm..."`, `"almost..."`, `"nearly..."`). Tell
  thresholds are seeded per rival and fuzzy (a 1-2 step "hot" window, a 3-6 step "eye" window), so no number can be
  worked out from them. `host_tell` is `null`, `"near_limit"` (seeded 2-4 steps before the limit) or `"last_call"`.
- **Bounds:** every price sits inside the town's ladder band and any Crown price control; `limits.max_units` (12)
  units a cart; `bells.per_day` bells a day (3, plus one at Trader and one more at Magnate, from `services/renown.py`);
  one open cart at a time; a player may not work both directions of one good in a day (`barred`).
- **No self-dealing:** the ringer's own resting orders are never in the cart's book, never listed as rivals and never
  counted in `market`.
- **Determinism:** units, host, open/limit/end, step and tells are dealt from sha256(world secret, player, day, bell).
- **Names** are merchant names (`"Jordan P."`) and persona names (`"Old Tam"`, `"Bess Brine"`) only.

## Endpoints

All under `/worlds/{world_id}`, student bearer token. Errors are the usual `400 {"detail": "<sentence>"}` and the
sentence is fit to show in Pip's voice.

| Method | Path | What |
|---|---|---|
| GET  | `/ring` | front page: bells, the open cart, my recent reveals, what classmates did, what a bell could bring, Crown licence auctions |
| POST | `/ring/carts` `{kind: "buy"\|"sell", good_id?: string}` | ring a bell: deals a cart, returns its view |
| GET  | `/ring/carts/{cart_id}` | the cart at the server's now (pure read) |
| POST | `/ring/carts/{cart_id}/tick` | post every due step, return the view: **the poll** |
| POST | `/ring/carts/{cart_id}/grab` `{qty: int=1, price: int}` | buy from a buy cart at the server's price |
| POST | `/ring/carts/{cart_id}/sell` `{qty: int=1, price: int}` | sell to a sell call at the server's price |

`qty` larger than what is left is trimmed to what is left. `/state` badges gain `"ring": <bells left today>` and
`"ring_cart_open": true|false`.

### POST /ring/carts  `{"kind": "buy", "good_id": "fish"}`

`good_id` is optional: without it the server picks (buy: what the player needs or eats; sell: what is in the pack).
The menu of sensible goods is `GET /ring` `offers`.

```json
{
  "id": "89a0b0a2-cda5-4625-a005-2dd5c0cae163",
  "kind": "buy",
  "day": 18,
  "bell": 1,
  "good_id": "fish",
  "good_name": "Fish",
  "host": {"id": "caravan:tam", "name": "Old Tam", "kind": "caravan", "portrait": "npc/caravan_tam"},
  "status": "open",
  "phase": "run",
  "units": 8,
  "left": 8,
  "going": 48,
  "price": 53,
  "clock": {
    "now_ms": 1796157632543,
    "started_ms": 1796157632543,
    "elapsed_ms": 0,
    "dir": -1,
    "open": 53,
    "end": 41,
    "step": 1,
    "step_ms": 1250,
    "dial_steps": 12,
    "k": 0,
    "next_step_in_ms": 1250,
    "last_call_ms": 2000,
    "last_call_left_ms": null,
    "behind": 0
  },
  "takers": [],
  "mine": {"qty": 0, "coins": 0},
  "rivals": [
    {"key": "a0af4284d5", "who": {"name": "Sam K.", "kind": "player", "portrait": "avatars/a09"},
     "wants": 1, "tell": 0, "say": null},
    {"key": "faffc8d8c4", "who": {"name": "Bess Brine", "kind": "townsfolk", "portrait": "folk/fishwife"},
     "wants": 1, "tell": 0, "say": null},
    {"key": "767c3ab78c", "who": {"name": "Father Quill", "kind": "townsfolk", "portrait": "folk/monk"},
     "wants": 1, "tell": 0, "say": null}
  ],
  "host_tell": null,
  "can": {"max_qty": 8, "why_not": null},
  "market": {"best": 49, "units": 8, "total": 433},
  "reveal": null
}
```

Field notes (the cart view, shared by every cart endpoint and by `GET /ring` `cart` / `recent[]`):

- `status`: `"open"` | `"done"`. `phase`: `"run"` (dial moving), `"last"` (stopped at the host's limit for
  `last_call_ms`; `last_call_left_ms` counts down), `"settling"` (time is up, the next POST settles it: show "the
  cart is leaving"), `"done"` (see `reveal`).
- `price`: the price on the server's clock now (`null` when done). `going`: the going price when the bell rang.
- `clock.dir`: `-1` falling (buy cart), `+1` climbing (sell call). Price at step k = `open + dir*k*step`, never past
  `end`. `end` is the far end of the painted dial; the host's limit lies somewhere before it (hidden). `k` is the
  current step, `dial_steps` the steps from `open` to `end`, `next_step_in_ms` time to the next step.
- `takers[]`: every fill in order. `mine: true` rows are the ringer's own deals and add `market` (what the same
  units would have cost / brought in the Market at that instant, `null` if the lane could not have filled them) and
  `saved` (the difference in the ringer's favour).
- `rivals[]`: up to 4 resting orders on the other side of the lane inside the dial, nearest first. `key` is stable
  for the life of the cart (a hash, not an order id). No prices.
- `can`: `max_qty` the ringer can deal right now (coins for a buy cart, stock for a sell call) and `why_not`
  (`"coins"` | `"stock"` | `null`). `null` when not running.
- `market`: what the Market itself would do for the units left right now: `best` price, `units` it could supply,
  `total` coins. Compare with `price * qty` to show "the cart is cheaper than the lane by N".
- `mine`: units the ringer has dealt and coins moved.

### POST /ring/carts/{id}/tick (mid-cart, a classmate's sign has filled)

```json
{
  "id": "89a0b0a2-cda5-4625-a005-2dd5c0cae163",
  "kind": "buy", "day": 18, "bell": 1, "good_id": "fish", "good_name": "Fish",
  "host": {"id": "caravan:tam", "name": "Old Tam", "kind": "caravan", "portrait": "npc/caravan_tam"},
  "status": "open",
  "phase": "run",
  "units": 8,
  "left": 7,
  "going": 48,
  "price": 47,
  "clock": {"now_ms": 1796157640138, "started_ms": 1796157632543, "elapsed_ms": 7595, "dir": -1, "open": 53,
            "end": 41, "step": 1, "step_ms": 1250, "dial_steps": 12, "k": 6, "next_step_in_ms": 1155,
            "last_call_ms": 2000, "last_call_left_ms": null, "behind": 0},
  "takers": [
    {"step": 6, "t_ms": 7500, "price": 47, "qty": 1,
     "who": {"name": "Sam K.", "kind": "player", "portrait": "avatars/a09"}, "mine": false}
  ],
  "mine": {"qty": 0, "coins": 0},
  "rivals": [
    {"key": "faffc8d8c4", "who": {"name": "Bess Brine", "kind": "townsfolk", "portrait": "folk/fishwife"},
     "wants": 1, "tell": 1, "say": "not yet..."},
    {"key": "767c3ab78c", "who": {"name": "Father Quill", "kind": "townsfolk", "portrait": "folk/monk"},
     "wants": 1, "tell": 0, "say": null}
  ],
  "host_tell": "near_limit",
  "can": {"max_qty": 7, "why_not": null},
  "market": {"best": 49, "units": 7, "total": 376},
  "reveal": null
}
```

Sam K.'s resting wanted sign at 47 filled at step 6. Sam gets the ordinary `order_filled` event, signed by Old Tam
(as any fill), so it shows up in Sam's dawn report and notifications.

### POST /ring/carts/{id}/grab  `{"qty": 1, "price": 47}`

```json
{
  "ok": true,
  "reason": null,
  "price": 47,
  "asked": 47,
  "qty": 1,
  "coins_delta": -47,
  "saved": 2,
  "cart": {
    "id": "89a0b0a2-cda5-4625-a005-2dd5c0cae163",
    "status": "open", "phase": "run", "units": 8, "left": 5, "price": 47,
    "takers": [
      {"step": 6, "t_ms": 7500, "price": 47, "qty": 1,
       "who": {"name": "Sam K.", "kind": "player", "portrait": "avatars/a09"}, "mine": false},
      {"step": 6, "t_ms": 7604, "price": 47, "qty": 1,
       "who": {"name": "Jordan P.", "kind": "player", "portrait": "avatars/a14"}, "mine": true,
       "market": 49, "saved": 2},
      {"step": 6, "t_ms": 7617, "price": 47, "qty": 1,
       "who": {"name": "Jordan P.", "kind": "player", "portrait": "avatars/a14"}, "mine": true,
       "market": 49, "saved": 2}
    ],
    "mine": {"qty": 2, "coins": 94},
    "can": {"max_qty": 5, "why_not": null},
    "market": {"best": 49, "units": 5, "total": 262},
    "...": "the rest of the cart view"
  }
}
```

A screen that was behind (it sent `"price": 53` when the server was at 47) gets the same `ok: true` at 47 with
`"asked": 53`. `coins_delta` is negative when buying, positive when selling. `saved` is `null` when the Market could
not have supplied the units. The grab is an ordinary trade: the Market tape, a `trade` row, `order_filled` events,
and a `ring_deal` event (counts toward participation).

### Refusals from grab / sell (HTTP 200, nothing moved)

Stale screen (the player sent 71; the server is at 72 on a falling dial):

```json
{
  "ok": false,
  "reason": "stale_price",
  "price": 72,
  "cart": {"id": "f2f4c238-aadc-4a51-9d87-d78b8b715bb5", "kind": "buy", "bell": 2, "good_id": "cloth",
           "status": "open", "phase": "run", "price": 72, "left": 2, "...": "the cart view"}
}
```

Cart already over: `{"ok": false, "reason": "gone", "price": null, "cart": {...}}` when it sold out (a rival took
the last unit), `"reason": "over"` when it left at the end of the clock.

Errors (HTTP 400 `{"detail": ...}`), captured:

- second bell while a cart is open: `"Your last cart is still on the clock. See it out first."`
- wrong verb (`/sell` on a buy cart): `"That is a cart to buy from: grab from it."` (and `"That is a caller buying: sell to her."`)
- unknown or someone else's cart: `"cart not found"`
- also: `"You have rung your 3 bells for today. ..."`, `"You have no fish to sell. Callers buy ..."`,
  `"selling X requires a Crown license"`, `"not enough coins (have N, need M)"`, `"A cloth cart is out of your purse's reach today."`,
  `"The Ring is quiet: this world is not trading."`, a Crown price-control sentence.

### The reveal (cart view once `status: "done"`)

Buy cart, the ringer grabbed 2 of 8 at 47 and nobody else came before the host's limit:

```json
{
  "id": "89a0b0a2-cda5-4625-a005-2dd5c0cae163",
  "kind": "buy", "status": "done", "phase": "done", "units": 8, "left": 5, "going": 48, "price": null,
  "clock": {"now_ms": 1796157649198, "started_ms": 1796157632543, "elapsed_ms": 16655, "dir": -1, "open": 53,
            "end": 41, "step": 1, "step_ms": 1250, "dial_steps": 12, "k": null, "next_step_in_ms": null,
            "last_call_ms": 2000, "last_call_left_ms": null, "behind": 0},
  "takers": ["... the three rows above ..."],
  "mine": {"qty": 2, "coins": 94},
  "rivals": [], "host_tell": null, "can": null, "market": null,
  "reveal": {
    "reason": "left",
    "verdict": "judged",
    "limit": 45,
    "stars": 2,
    "renown": 4,
    "rank_up": null,
    "last_price": 47,
    "ref": {"kind": "limit", "price": 45,
            "who": {"name": "Old Tam", "kind": "caravan", "portrait": "npc/caravan_tam"}},
    "margin": 2,
    "could_have": 45,
    "next_rival": null,
    "unsold": 5,
    "saved": 4
  }
}
```

Sell call, the ringer sold 2 at 8 and a rival caravanner sold at 9 one step later (3 stars):

```json
"reveal": {
  "reason": "left", "verdict": "steel", "limit": 9, "stars": 3, "renown": 7, "rank_up": null,
  "last_price": 8,
  "ref": {"kind": "rival", "price": 9, "who": {"name": "Old Tam", "kind": "caravan", "portrait": "npc/caravan_tam"}},
  "margin": 1, "could_have": 8, "next_rival": null, "unsold": 6, "saved": 4
}
```

Everybody else snatched it (the ringer took nothing):

```json
"reveal": {
  "reason": "sold_out", "verdict": "snatched", "limit": 10, "stars": 0, "renown": 0, "rank_up": null,
  "last_price": null, "ref": null, "margin": null, "could_have": 11,
  "next_rival": {"who": {"name": "Father Quill", "kind": "townsfolk", "portrait": "folk/monk"}, "price": 10},
  "unsold": 0, "saved": null
}
```

- `reason`: `"sold_out"` | `"left"` (ran past last call) | `"closed"` (the daily close, or a later day, settled it).
- `verdict`: `"steel"` (3 stars, a whisker from the next taker), `"judged"` (2), `"early"` (1), `"snatched"` (others
  took it all and the ringer took nothing), `"nobody"` (nobody dealt).
- `ref`: what the ringer's last deal is judged against: the next rival who dealt after them, else the next rival
  still resting in the lane, else the host's limit. `margin` = how far the ringer's last price was from `ref` in the
  host's favour; `could_have` = the best price the ringer could have held out for.
- `next_rival`: the next resting rival in the lane at the end (face + price), revealed now that it is over.
- `renown`: paid via `renown.award` (2/4/7 for 1/2/3 stars); `rank_up` is set when it caused a rank-up.
- `saved`: sum of the ringer's `takers[].saved`.

### GET /ring

```json
{
  "day": 18,
  "open": true,
  "bells": {"per_day": 3, "used": 1, "left": 2,
            "more": {"rank": "Trader", "at_renown": 600, "bells": 4}},
  "limits": {"max_units": 12, "one_cart_at_a_time": true, "one_direction_per_good": true},
  "cart": null,
  "recent": ["... done cart views with reveals, newest first, today and yesterday, up to 6 ..."],
  "around": [
    {"who": {"name": "Maya T.", "kind": "player", "portrait": "avatars/a06"},
     "kind": "buy", "good_id": "grain", "good_name": "Grain",
     "host": {"id": "caravan:mirela", "name": "Mirela", "kind": "caravan", "portrait": "npc/caravan_mirela"},
     "day": 18, "units": 6, "took": 0, "price": null, "stars": 0, "verdict": "snatched"}
  ],
  "offers": {
    "buy": [
      {"good_id": "cloth", "name": "Cloth", "going": 66, "held": 1, "why": "need"},
      {"good_id": "bread", "name": "Bread", "going": 296, "held": 1, "why": "food"},
      {"good_id": "fish", "name": "Fish", "going": 47, "held": 2, "why": "food"},
      "..."
    ],
    "sell": [
      {"good_id": "bread", "name": "Bread", "going": 296, "held": 1, "why": "pack"},
      {"good_id": "grain", "name": "Grain", "going": 10, "held": 2, "why": "pack"}
    ]
  },
  "barred": {"buy": [], "sell": ["fish"]},
  "licence_auctions": []
}
```

- `cart`: the open cart's view, or `null`. Resume the dial from it after a reload.
- `bells.more`: the next rank that adds a bell (`null` at the top). `left` is 0 when the world is not trading.
- `around`: classmates' finished carts today and yesterday (up to 6): merchant name, what they took, at what price,
  stars, verdict.
- `offers`: up to 8 goods per kind a bell would sensibly bring (`why`: `"need"` an input, `"food"`, `"pack"` in the
  pack). Empty when the world is not trading.
- `barred`: goods the player may not ring in that direction today (they already worked the other direction).
- `licence_auctions`: open Crown licence auctions: `{auction_id, good, licenses, closes_day, my_bid}`.

### /state badges

```json
{"ring": 1, "ring_cart_open": true}
```

## Events (econ_events)

- `order_filled` for each classmate/townsfolk resting order a step fills (the same named event as any fill; the
  counterparty face is the cart's host, with `"via": "ring"`).
- `trade` rows on the tape for every fill, including the ringer's grabs.
- `ring_bell` when a bell rings; `ring_deal` for every grab/sell (in `stats.PARTICIPATION_KINDS`); `ring_done` with
  the reveal summary when a cart closes (takers by merchant/persona name).


<!-- integrate4 -->
## Integrated server capture (integrate4, all stage-4 slices together)

Captured from the integrated API on :8002 with every stage-4 slice in the tree. Long lists are cut to two entries (`"... N more"`). Where this section and an earlier sample disagree, this one is current. World `w4` (week 4, day 25), qaw4.student04: a buy cart rung, polled, grabbed once mid-run and left to sell out; then a sell call sold into straight away.

### GET /ring

`GET /worlds/62f44df7-6154-4513-af4c-e54bbd3a5aec/ring` -> HTTP 200

```json
{
 "day": 25,
 "open": true,
 "bells": {
  "per_day": 3,
  "used": 0,
  "left": 3,
  "more": {
   "rank": "Trader",
   "at_renown": 600,
   "bells": 4
  }
 },
 "limits": {
  "max_units": 12,
  "one_cart_at_a_time": true,
  "one_direction_per_good": true
 },
 "cart": null,
 "recent": [],
 "around": [],
 "offers": {
  "buy": [
   {
    "good_id": "cloth",
    "name": "Cloth",
    "going": 74,
    "held": 0,
    "why": "need"
   },
   {
    "good_id": "flour",
    "name": "Flour",
    "going": 146,
    "held": 0,
    "why": "need"
   },
   "... 6 more"
  ],
  "sell": [
   {
    "good_id": "garments",
    "name": "Garments",
    "going": 168,
    "held": 20,
    "why": "pack"
   },
   {
    "good_id": "wool",
    "name": "Wool",
    "going": 8,
    "held": 21,
    "why": "pack"
   }
  ]
 },
 "barred": {
  "buy": [],
  "sell": []
 },
 "licence_auctions": []
}
```

### POST /ring/carts (buy)

`POST /worlds/62f44df7-6154-4513-af4c-e54bbd3a5aec/ring/carts` `{"kind": "buy"}` -> HTTP 200

```json
{
 "id": "e423a9a9-988a-467a-8c8a-c8b5a1da00ac",
 "kind": "buy",
 "day": 25,
 "bell": 1,
 "good_id": "grain",
 "good_name": "Grain",
 "host": {
  "id": "caravan:tam",
  "name": "Old Tam",
  "kind": "caravan",
  "portrait": "npc/caravan_tam"
 },
 "status": "open",
 "phase": "run",
 "units": 8,
 "left": 8,
 "going": 20,
 "price": 24,
 "clock": {
  "now_ms": 1796161115226,
  "started_ms": 1796161115226,
  "elapsed_ms": 0,
  "dir": -1,
  "open": 24,
  "end": 16,
  "step": 1,
  "step_ms": 1800,
  "dial_steps": 8,
  "k": 0,
  "next_step_in_ms": 1800,
  "last_call_ms": 2000,
  "last_call_left_ms": null,
  "behind": 0
 },
 "takers": [],
 "mine": {
  "qty": 0,
  "coins": 0
 },
 "rivals": [
  {
   "key": "1ba122e9e9",
   "who": {
    "name": "Mother Brioche",
    "kind": "townsfolk",
    "portrait": "folk/baker"
   },
   "wants": 8,
   "tell": 1,
   "say": "tempting..."
  },
  {
   "key": "452faa8714",
   "who": {
    "name": "Big Osk",
    "kind": "townsfolk",
    "portrait": "folk/docker"
   },
   "wants": 1,
   "tell": 0,
   "say": null
  },
  "... 2 more"
 ],
 "host_tell": null,
 "can": {
  "max_qty": 8,
  "why_not": null
 },
 "market": {
  "best": 21,
  "units": 8,
  "total": 196
 },
 "reveal": null
}
```

### POST /ring/carts/{id}/tick (first poll)

`POST /worlds/62f44df7-6154-4513-af4c-e54bbd3a5aec/ring/carts/e423a9a9-988a-467a-8c8a-c8b5a1da00ac/tick` -> HTTP 200

```json
{
 "id": "e423a9a9-988a-467a-8c8a-c8b5a1da00ac",
 "kind": "buy",
 "day": 25,
 "bell": 1,
 "good_id": "grain",
 "good_name": "Grain",
 "host": {
  "id": "caravan:tam",
  "name": "Old Tam",
  "kind": "caravan",
  "portrait": "npc/caravan_tam"
 },
 "status": "open",
 "phase": "run",
 "units": 8,
 "left": 8,
 "going": 20,
 "price": 22,
 "clock": {
  "now_ms": 1796161118859,
  "started_ms": 1796161115226,
  "elapsed_ms": 3633,
  "dir": -1,
  "open": 24,
  "end": 16,
  "step": 1,
  "step_ms": 1800,
  "dial_steps": 8,
  "k": 2,
  "next_step_in_ms": 1767,
  "last_call_ms": 2000,
  "last_call_left_ms": null,
  "behind": 0
 },
 "takers": [],
 "mine": {
  "qty": 0,
  "coins": 0
 },
 "rivals": [
  {
   "key": "1ba122e9e9",
   "who": {
    "name": "Mother Brioche",
    "kind": "townsfolk",
    "portrait": "folk/baker"
   },
   "wants": 8,
   "tell": 2,
   "say": "any second now..."
  },
  {
   "key": "452faa8714",
   "who": {
    "name": "Big Osk",
    "kind": "townsfolk",
    "portrait": "folk/docker"
   },
   "wants": 1,
   "tell": 1,
   "say": "getting there..."
  },
  "... 2 more"
 ],
 "host_tell": null,
 "can": {
  "max_qty": 8,
  "why_not": null
 },
 "market": {
  "best": 21,
  "units": 8,
  "total": 196
 },
 "reveal": null
}
```

### POST /ring/carts/{id}/grab

`POST /worlds/62f44df7-6154-4513-af4c-e54bbd3a5aec/ring/carts/e423a9a9-988a-467a-8c8a-c8b5a1da00ac/grab` `{"qty": 1, "price": 22}` -> HTTP 200

```json
{
 "ok": true,
 "reason": null,
 "price": 22,
 "asked": 22,
 "qty": 1,
 "coins_delta": -22,
 "saved": -1,
 "cart": {
  "id": "e423a9a9-988a-467a-8c8a-c8b5a1da00ac",
  "kind": "buy",
  "day": 25,
  "bell": 1,
  "good_id": "grain",
  "good_name": "Grain",
  "host": {
   "id": "caravan:tam",
   "name": "Old Tam",
   "kind": "caravan",
   "portrait": "npc/caravan_tam"
  },
  "status": "open",
  "phase": "run",
  "units": 8,
  "left": 7,
  "going": 20,
  "price": 22,
  "clock": {
   "now_ms": 1796161118866,
   "started_ms": 1796161115226,
   "elapsed_ms": 3640,
   "dir": -1,
   "open": 24,
   "end": 16,
   "step": 1,
   "step_ms": 1800,
   "dial_steps": 8,
   "k": 2,
   "next_step_in_ms": 1760,
   "last_call_ms": 2000,
   "last_call_left_ms": null,
   "behind": 0
  },
  "takers": [
   {
    "step": 2,
    "t_ms": 3640,
    "price": 22,
    "qty": 1,
    "who": {
     "name": "Diego R.",
     "kind": "player",
     "portrait": "avatars/a10"
    },
    "mine": true,
    "market": 21,
    "saved": -1
   }
  ],
  "mine": {
   "qty": 1,
   "coins": 22
  },
  "rivals": [
   {
    "key": "1ba122e9e9",
    "who": {
     "name": "Mother Brioche",
     "kind": "townsfolk",
     "portrait": "folk/baker"
    },
    "wants": 8,
    "tell": 2,
    "say": "any second now..."
   },
   {
    "key": "452faa8714",
    "who": {
     "name": "Big Osk",
     "kind": "townsfolk",
     "portrait": "folk/docker"
    },
    "wants": 1,
    "tell": 1,
    "say": "getting there..."
   },
   "... 2 more"
  ],
  "host_tell": null,
  "can": {
   "max_qty": 7,
   "why_not": null
  },
  "market": {
   "best": 21,
   "units": 7,
   "total": 168
  },
  "reveal": null
 }
}
```

### POST /ring/carts/{id}/tick (cart over, reveal)

`POST /worlds/62f44df7-6154-4513-af4c-e54bbd3a5aec/ring/carts/e423a9a9-988a-467a-8c8a-c8b5a1da00ac/tick` -> HTTP 200

```json
{
 "id": "e423a9a9-988a-467a-8c8a-c8b5a1da00ac",
 "kind": "buy",
 "day": 25,
 "bell": 1,
 "good_id": "grain",
 "good_name": "Grain",
 "host": {
  "id": "caravan:tam",
  "name": "Old Tam",
  "kind": "caravan",
  "portrait": "npc/caravan_tam"
 },
 "status": "done",
 "phase": "done",
 "units": 8,
 "left": 0,
 "going": 20,
 "price": null,
 "clock": {
  "now_ms": 1796161122499,
  "started_ms": 1796161115226,
  "elapsed_ms": 7273,
  "dir": -1,
  "open": 24,
  "end": 16,
  "step": 1,
  "step_ms": 1800,
  "dial_steps": 8,
  "k": null,
  "next_step_in_ms": null,
  "last_call_ms": 2000,
  "last_call_left_ms": null,
  "behind": 0
 },
 "takers": [
  {
   "step": 2,
   "t_ms": 3640,
   "price": 22,
   "qty": 1,
   "who": {
    "name": "Diego R.",
    "kind": "player",
    "portrait": "avatars/a10"
   },
   "mine": true,
   "market": 21,
   "saved": -1
  },
  {
   "step": 4,
   "t_ms": 7200,
   "price": 20,
   "qty": 7,
   "who": {
    "name": "Mother Brioche",
    "kind": "townsfolk",
    "portrait": "folk/baker"
   },
   "mine": false
  }
 ],
 "mine": {
  "qty": 1,
  "coins": 22
 },
 "rivals": [],
 "host_tell": null,
 "can": null,
 "market": null,
 "reveal": {
  "reason": "sold_out",
  "verdict": "judged",
  "limit": 18,
  "stars": 2,
  "renown": 4,
  "rank_up": null,
  "last_price": 22,
  "ref": {
   "kind": "rival",
   "price": 20,
   "who": {
    "name": "Mother Brioche",
    "kind": "townsfolk",
    "portrait": "folk/baker"
   }
  },
  "margin": 2,
  "could_have": 21,
  "next_rival": {
   "who": {
    "name": "Mother Brioche",
    "kind": "townsfolk",
    "portrait": "folk/baker"
   },
   "price": 20
  },
  "unsold": 0,
  "saved": -1
 }
}
```

### GET /ring/carts/{id}

`GET /worlds/62f44df7-6154-4513-af4c-e54bbd3a5aec/ring/carts/e423a9a9-988a-467a-8c8a-c8b5a1da00ac` -> HTTP 200

```json
{
 "id": "e423a9a9-988a-467a-8c8a-c8b5a1da00ac",
 "kind": "buy",
 "day": 25,
 "bell": 1,
 "good_id": "grain",
 "good_name": "Grain",
 "host": {
  "id": "caravan:tam",
  "name": "Old Tam",
  "kind": "caravan",
  "portrait": "npc/caravan_tam"
 },
 "status": "done",
 "phase": "done",
 "units": 8,
 "left": 0,
 "going": 20,
 "price": null,
 "clock": {
  "now_ms": 1796161122508,
  "started_ms": 1796161115226,
  "elapsed_ms": 7282,
  "dir": -1,
  "open": 24,
  "end": 16,
  "step": 1,
  "step_ms": 1800,
  "dial_steps": 8,
  "k": null,
  "next_step_in_ms": null,
  "last_call_ms": 2000,
  "last_call_left_ms": null,
  "behind": 0
 },
 "takers": [
  {
   "step": 2,
   "t_ms": 3640,
   "price": 22,
   "qty": 1,
   "who": {
    "name": "Diego R.",
    "kind": "player",
    "portrait": "avatars/a10"
   },
   "mine": true,
   "market": 21,
   "saved": -1
  },
  {
   "step": 4,
   "t_ms": 7200,
   "price": 20,
   "qty": 7,
   "who": {
    "name": "Mother Brioche",
    "kind": "townsfolk",
    "portrait": "folk/baker"
   },
   "mine": false
  }
 ],
 "mine": {
  "qty": 1,
  "coins": 22
 },
 "rivals": [],
 "host_tell": null,
 "can": null,
 "market": null,
 "reveal": {
  "reason": "sold_out",
  "verdict": "judged",
  "limit": 18,
  "stars": 2,
  "renown": 4,
  "rank_up": null,
  "last_price": 22,
  "ref": {
   "kind": "rival",
   "price": 20,
   "who": {
    "name": "Mother Brioche",
    "kind": "townsfolk",
    "portrait": "folk/baker"
   }
  },
  "margin": 2,
  "could_have": 21,
  "next_rival": {
   "who": {
    "name": "Mother Brioche",
    "kind": "townsfolk",
    "portrait": "folk/baker"
   },
   "price": 20
  },
  "unsold": 0,
  "saved": -1
 }
}
```

### POST /ring/carts (sell)

`POST /worlds/62f44df7-6154-4513-af4c-e54bbd3a5aec/ring/carts` `{"kind": "sell"}` -> HTTP 200

```json
{
 "id": "0cb0be87-022f-4941-8f79-1a927d7ad640",
 "kind": "sell",
 "day": 25,
 "bell": 2,
 "good_id": "garments",
 "good_name": "Garments",
 "host": {
  "id": "caravan:mirela",
  "name": "Mirela",
  "kind": "caravan",
  "portrait": "npc/caravan_mirela"
 },
 "status": "open",
 "phase": "run",
 "units": 2,
 "left": 2,
 "going": 168,
 "price": 151,
 "clock": {
  "now_ms": 1796161122537,
  "started_ms": 1796161122537,
  "elapsed_ms": 0,
  "dir": 1,
  "open": 151,
  "end": 193,
  "step": 1,
  "step_ms": 357,
  "dial_steps": 42,
  "k": 0,
  "next_step_in_ms": 357,
  "last_call_ms": 2000,
  "last_call_left_ms": null,
  "behind": 0
 },
 "takers": [],
 "mine": {
  "qty": 0,
  "coins": 0
 },
 "rivals": [
  {
   "key": "ea56836b8e",
   "who": {
    "name": "Grandmother Vex",
    "kind": "caravan",
    "portrait": "npc/caravan_vex"
   },
   "wants": 1,
   "tell": 0,
   "say": null
  },
  {
   "key": "cb7bd7f2a4",
   "who": {
    "name": "Grandmother Vex",
    "kind": "caravan",
    "portrait": "npc/caravan_vex"
   },
   "wants": 2,
   "tell": 0,
   "say": null
  },
  "... 2 more"
 ],
 "host_tell": null,
 "can": {
  "max_qty": 2,
  "why_not": null
 },
 "market": {
  "best": 154,
  "units": 2,
  "total": 276
 },
 "reveal": null
}
```

### POST /ring/carts/{id}/sell

`POST /worlds/62f44df7-6154-4513-af4c-e54bbd3a5aec/ring/carts/0cb0be87-022f-4941-8f79-1a927d7ad640/sell` `{"qty": 1, "price": 151}` -> HTTP 200

```json
{
 "ok": true,
 "reason": null,
 "price": 151,
 "asked": 151,
 "qty": 1,
 "coins_delta": 151,
 "saved": -3,
 "cart": {
  "id": "0cb0be87-022f-4941-8f79-1a927d7ad640",
  "kind": "sell",
  "day": 25,
  "bell": 2,
  "good_id": "garments",
  "good_name": "Garments",
  "host": {
   "id": "caravan:mirela",
   "name": "Mirela",
   "kind": "caravan",
   "portrait": "npc/caravan_mirela"
  },
  "status": "open",
  "phase": "run",
  "units": 2,
  "left": 1,
  "going": 168,
  "price": 151,
  "clock": {
   "now_ms": 1796161122549,
   "started_ms": 1796161122537,
   "elapsed_ms": 12,
   "dir": 1,
   "open": 151,
   "end": 193,
   "step": 1,
   "step_ms": 357,
   "dial_steps": 42,
   "k": 0,
   "next_step_in_ms": 345,
   "last_call_ms": 2000,
   "last_call_left_ms": null,
   "behind": 0
  },
  "takers": [
   {
    "step": 0,
    "t_ms": 12,
    "price": 151,
    "qty": 1,
    "who": {
     "name": "Diego R.",
     "kind": "player",
     "portrait": "avatars/a10"
    },
    "mine": true,
    "market": 154,
    "saved": -3
   }
  ],
  "mine": {
   "qty": 1,
   "coins": 151
  },
  "rivals": [
   {
    "key": "ea56836b8e",
    "who": {
     "name": "Grandmother Vex",
     "kind": "caravan",
     "portrait": "npc/caravan_vex"
    },
    "wants": 1,
    "tell": 0,
    "say": null
   },
   {
    "key": "cb7bd7f2a4",
    "who": {
     "name": "Grandmother Vex",
     "kind": "caravan",
     "portrait": "npc/caravan_vex"
    },
    "wants": 2,
    "tell": 0,
    "say": null
   },
   "... 2 more"
  ],
  "host_tell": null,
  "can": {
   "max_qty": 1,
   "why_not": null
  },
  "market": {
   "best": 154,
   "units": 1,
   "total": 154
  },
  "reveal": null
 }
}
```

