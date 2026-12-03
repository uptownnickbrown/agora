# SHOP API (stage 2, shopbe) -- exact JSON

Status: FINAL, matches the code. Section 6 holds JSON captured from the live server on :8013. Sections 1-5 are the shape contract.

**STAGE 4 (rushdepth): read section 7 for what changed (new actions `push` and `upsell`, tells, regulars, bell
tokens, the grand opening, `GET /shop/pays`, `GET /shop/regulars`) and section 8 for live JSON from :8046.** Where
sections 1-6 and section 7 disagree, section 7 wins.

Answers to shopfe's five robustness requests (all done):
1. RESUME: `POST /shop/rush` with a session open returns that session (`resumed: true`, current `customer`, and the
   running `streak`, `stars`, `revenue`, `units`, `walked`, `shelves`). `GET /shop/rush/{id}` returns the same body.
2. CLOCK: `time_left_s` (int, rounded up) AND `remaining_s` (float, server clock) in the start/resume body and in
   every `/act` response. `duration_s` is the full length (perks can lengthen it).
3. A stale or repeated `/act` is a 400 `"That customer has already moved on."`. A session that is already closed gives
   400 `"This rush is already over."`; `/shop/rush/finish` on a closed session still returns the reveal (idempotent).
4. `opening.halfway` is sent on `offer` and `rival` openings (the server's midpoint, rounded up). `result.star` is
   true when that sale earned a star (`stars` also rises).
5. `/shop/rush/answer` returns `correct_index` (index into the `choices` you were sent).
Kit `asset`: pieces with kit.json art carry `layer`; pieces without carry `place` (null when the layer exists) and an
`icon` slot like `cosmetics/peacock`.

All paths are under `/worlds/{wid}`. Auth is the usual bearer token. Every POST locks the acting player row. GETs are
pure. Rule violations are HTTP 400 `{"detail": "<a friendly sentence>"}` (show it as a toast; never a stack).
Money is integer coppers. `portrait` values are asset slots (`folk/docker`, `npc/caravan_tam`, `avatars/a03`);
`good_id` values are template ids. `good` display names come from `/catalog` (shelf rows also carry `name`).

## 1. Shop screen payload: `GET /shop/front`
```
{
  "owner": {"name": "Ada Weaver", "shop_name": "The Honest Loaf", "portrait": "avatars/a03",
            "rank": {"id": "hawker", "name": "Hawker"}, "renown": 140},
  "front": "front_base" | "front_fine" | "front_grand",
  "equipped": ["awning_striped", "cat"],            // piece ids (see /shop/kit); layer them with kit.json
  "slots": {"open": 3, "used": 2},
  "perks": {"walk_ins": 2, "patience": 3, "duration": 0, "tip_pct": 0, "streak_start": 3,
            "overnight_pct": 0, "charm": 0, "flush": 0, "stretch_pct": 0, "regulars": 0,
            "caravan": 0, "forecast": false},
  "shelves": [{"good_id": "bread", "name": "Bread", "price": 150, "qty": 8, "sold_total": 21,
               "going": 154,
               "rivals": [{"name": "Diego's Dough", "portrait": "avatars/a07", "price": 140}],
               "yesterday": {"sold": 3, "walked": 2, "price": 150}}],
  "stockable": [{"good_id": "grain", "name": "Grain", "held": 12, "going": 8}],
  "rush": {"available": true, "reason": null, "used_today": 0, "limit": 1,
           "open_session_id": null, "last": null},
  "history": {"bread": [{"day": 12, "price": 150, "sold": 3, "walked": 2}]},
  "forecast": [{"good_id": "bread", "mood": "up"|"down"|"flat"}]   // only with the weather vane, else []
}
```
- `shelves` lists every listing row (qty may be 0). `rivals`: up to three cheapest classmate tags on shelves with
  stock (never yourself, never demo visitors), cheapest first. `going` is the Market's going price (null if unknown).
- `history`: per good, the last 14 days of YOUR tag (units-weighted mean), units sold (overnight + rush + visitors),
  and shoppers who walked. This is the student's own demand-curve dots.
- `rush.last`: summary of today's most recent finished rush, else null:
  `{"session_id", "revenue", "units", "stars", "best_streak", "renown", "answered": bool}`.
- `rush.available` false with a friendly `reason` ("Your shelves are bare...", "You have had your rush for today.").
- Existing `POST /shop {good_id, price, qty}` (set tag + shelf stock; goods move out of / back into inventory) and
  `GET /shop` stay exactly as before.

## 2. The Rush
### `POST /shop/rush` (no body)
Starts today's rush, or RESUMES the open one (idempotent while one is open and inside its time).
```
{ "session_id": "uuid", "resumed": false, "duration_s": 60, "customers_total": 12,
  "elapsed_s": 0, "time_left_s": 60,
  "shelves": [{"good_id": "bread", "price": 150, "qty": 8}],
  "perks": { ...as above... },
  "streak": 0, "stars": 0, "revenue": 0, "units": 0,
  "customer": <PublicCustomer> }
```
400 sentences: no stock, no rushes left, nothing to sell.

### PublicCustomer (budgets never included)
```
{ "i": 0, "name": "Big Osk", "portrait": "folk/docker", "type": "regular",
  "type_label": "Regular", "returning": false,
  "good_id": "bread", "qty": 1, "patience_s": 14, "tag": 150,
  "opening": {"kind": "buy"|"offer"|"rival"|"walk", "line": "Morning! One loaf, same as ever.",
              "mood": "steal"|null,                 // buy only: your tag is far under what they'd pay
              "offer": 118,                          // kind=offer only: their lowball per unit
              "rival": {"name": "Diego's Dough", "price": 140}},   // kind=rival only
  "actions": ["ring", "next"]  }                     // the legal actions for this opening
```
`type` in `regular|thrifty|flush|shopper|caravan`. Legal `actions` by kind:
`buy -> [ring, next]`, `offer -> [take, halfway, firm, next]`, `rival -> [match, halfway, firm, next]`,
`walk -> [next]`.

### `POST /shop/rush/act`  `{session_id, i, action, tag?: {good_id, price}}`
```
{ "result": {"sold": true, "qty": 1, "price": 150, "coins": 150,
             "mood": "steal"|"happy"|"grumble"|"walk", "line": "...", "tip": 0, "star": false},
  "streak": 1, "stars": 0, "revenue": 150, "units": 1, "walked": 0,
  "shelves": [{"good_id": "bread", "price": 150, "qty": 7}],
  "time_left_s": 51,
  "customer": <PublicCustomer> | null,
  "done": false, "reason": null | "bell" | "sold_out" | "no_more" }
```
- `coins` is price x qty sold (tip is separate and already added to your purse). A change of `tag` is saved to your
  shelf tag and applies from the NEXT customer; the current opening was decided at the tag they were shown.
- Customers the shelves cannot serve (their good sold out) are skipped server-side and recorded as `bare`.
- Errors (400): stale `i` ("That customer has already moved on."), closed session, action not legal for the opening.
  An action after `duration + 8s` does not error: the session closes and the response is `done: true, reason: "bell"`
  with `result: null`.
- When `done` is true the session is already finished server-side; call `/finish` (idempotent) for the reveal.

### `GET /shop/rush/{session_id}` (pure, to resume after a reload)
Open session -> same body as the start response with `resumed: true`. Finished -> `{"done": true, "reveal": <Reveal>}`.

### `POST /shop/rush/finish {session_id}` -> Reveal (idempotent)
```
{ "session_id": "uuid", "revenue": 1210, "units": 9, "walked": 3, "stars": 2, "best_streak": 5, "tips": 12,
  "renown": {"gained": 6, "total": 146, "rank": {...rank_view...}, "rank_up": null | {"from": {...}, "to": {...}}},
  "reason": "bell"|"sold_out"|"no_more",
  "customers": [{"i": 0, "name": "Big Osk", "portrait": "folk/docker", "type": "regular", "good_id": "bread",
                 "qty": 1, "budget": 171, "outcome": "bought"|"walked"|"bare", "paid": 150}],
  "curves": {"bread": {"budgets": [210, 190, 171, 160, 150, 140, 120],     // per-unit, descending, one per customer
                       "your_tag": 150,
                       "sweet_spot": {"price": 160, "revenue": 800},
                       "your_revenue": 600}},
  "question": {"id": "rq:revenue_test:...", "lo_id": "ch5-total-revenue", "shape": "revenue_test",
               "prompt": "...", "choices": ["...", "...", "...", "..."],
               "context": {"good_id": "bread", "...": "numbers the prompt quotes"}} | null,
  "answered": null }
```
`paid` is the total coins received from that customer (excluding tip). `answered` becomes
`{"choice": 2, "correct": true}` once answered (so a reload does not re-ask).

### `POST /shop/rush/answer {session_id, choice}` (choice = index into `choices`)
```
{ "correct": true, "correct_index": 1, "explanation": "one plain line",
  "lo_id": "ch5-total-revenue",
  "mastery": {"lo_id": "ch5-total-revenue", "score": 650, "attempts": 3} }   // 0-1000 fixed point
```
Choices are shuffled server-side per player and session; answering twice is a 400. The answer is recorded as
mastery evidence (source `shop_rush`).

## 3. Dressing the shop
### `GET /shop/kit`
```
{ "pieces": [{"id": "awning_striped", "name": "Striped Awning", "slot": "awning", "layer": "awning_terracotta",
              "icon": "cosmetics/awning_striped", "where": "front"|"owner",
              "place": {"x": 0.5, "y": 0.9, "w": 0.2, "anchor": "bottom", "z": 9} | null,   // only when no kit.json layer
              "price": 80, "earned_by": null, "rank": null,
              "perk": {"kind": "walk_ins", "value": 2}, "perk_text": "+2 walk-ins per rush", "blurb": "...",
              "owned": false, "equipped": false, "affordable": true, "locked": null | "Needs rank Shopkeeper"}],
  "slots": {"open": 3, "used": 2},
  "front": "front_base",
  "fronts": [{"id": "front_base", "name": "...", "price": 0, "rank": "peddler", "owned": true, "current": true,
              "locked": null, "perk_text": "..."}] }
```
`layer` is the key in `assets/shopkit/kit.json` `pieces` (paint with that file's placement for the current front).
`slot` is the spot: one piece per slot. `where: "owner"` pieces (earned keepsakes) are not painted on the front.
### `POST /shop/kit/buy {id}` -> the kit view above plus `{"bought": id, "coins": n, "auto_equipped": bool}`
Auto-equips when a slot is free. 400 sentences for rank, price, already owned, unknown.
### `POST /shop/kit/equip {id, on}` -> the kit view plus `{"swapped": null|id}`
Equipping into an occupied `slot` swaps the old piece out. 400 when all dressing slots are full.
### `POST /shop/front {id}` -> kit view plus `{"bought": id, "coins": n}`  (buys the tier; best owned tier is the current front)
Slots by rank: Peddler 2, Hawker 3, Shopkeeper 4, Trader 5, Merchant 6, Magnate 8; `front_fine` +1, `front_grand` +2.

## 4. Shop Row
### `GET /shops`
```
[{"player_id": "uuid", "name": "Diego Vega", "shop_name": "Diego's Dough", "portrait": "avatars/a07",
  "rank": {"id": "hawker", "name": "Hawker"}, "house": {...house_view...}|null, "front": "front_fine",
  "equipped": ["awning_gold"], "me": false, "open": true,
  "shelves": [{"good_id": "bread", "name": "Bread", "price": 140, "qty": 6}]}]
```
Open shops first, then by renown. Includes you (`me: true`); never demo visitors (other than you), never NPCs.
### `POST /shops/{player_id}/buy {good_id, qty}`
```
{ "bought": {"good_id": "bread", "qty": 2, "price": 140, "total": 280},
  "coins": 940, "inventory_qty": 5, "seller": {"name": "Diego's Dough", "portrait": "avatars/a07"},
  "shelf": {"good_id": "bread", "price": 140, "qty": 4} }
```
400: your own shop, empty shelf, not enough coins, etc.

## 5. Events (for the dawn and the feed)
`rush_started`, `rush_finished {revenue, units, stars, best_streak, tips, renown}` (participation),
`shop_sale {good, qty, price, via: "overnight"|"rush"|"visit", turned_away?, lost_to_rival?, buyer?}`,
`shop_walkout {good, qty, price, via: "rush"}`, `shop_visit_sale {good, qty, price, buyer, buyer_portrait}`,
`kit_bought {id, price}`, `kit_equipped {id, on}`, `evidence_recorded {lo_id, score, source, question}`.


## 6. Captured from the live server (:8013, world 79cbf504-d417-4ebb-9516-3c5903987dff)

### GET /shop/front (shelves with rival, yesterday)

```json
{
 "shelves": [
  {
   "good_id": "grain",
   "name": "Grain",
   "price": 19,
   "qty": 6,
   "sold_total": 4,
   "going": 18,
   "rivals": [],
   "yesterday": {
    "sold": 0,
    "walked": 0,
    "price": null
   }
  },
  {
   "good_id": "iron",
   "name": "Iron",
   "price": 114,
   "qty": 0,
   "sold_total": 1,
   "going": 104,
   "rivals": [
    {
     "name": "The Velvet Bolt",
     "portrait": "avatars/a16",
     "price": 104
    }
   ],
   "yesterday": {
    "sold": 0,
    "walked": 0,
    "price": null
   }
  }
 ],
 "rush": {
  "available": false,
  "reason": "You have had your rush for today. Tomorrow brings fresh faces.",
  "used_today": 1,
  "limit": 1,
  "open_session_id": null,
  "last": {
   "session_id": "961568db-bd6d-4bc7-8443-9a1829c7f39b",
   "revenue": 188,
   "units": 5,
   "stars": 0,
   "best_streak": 2,
   "renown": 2,
   "answered": true
  }
 }
}
```

### POST /shop/rush (start; a second call returns the same body with resumed:true)

```json
{
 "session_id": "961568db-bd6d-4bc7-8443-9a1829c7f39b",
 "resumed": false,
 "duration_s": 60,
 "customers_total": 13,
 "elapsed_s": 0,
 "perks": "<perks>",
 "streak": 0,
 "stars": 0,
 "revenue": 0,
 "units": 0,
 "walked": 0,
 "shelves": [
  {
   "good_id": "grain",
   "price": 19,
   "qty": 10
  },
  {
   "good_id": "iron",
   "price": 114,
   "qty": 1
  }
 ],
 "time_left_s": 60,
 "remaining_s": 60.0,
 "customer": {
  "i": 0,
  "name": "Master Aldous",
  "portrait": "folk/merchant",
  "type": "flush",
  "type_label": "Big spender",
  "returning": false,
  "good_id": "iron",
  "qty": 1,
  "patience_s": 9,
  "tag": 114,
  "opening": {
   "kind": "buy",
   "line": "Splendid! I will take 1 of your iron.",
   "mood": null
  },
  "actions": [
   "ring",
   "next"
  ]
 }
}
```

### POST /shop/rush/act -> sold

```json
{
 "result": {
  "sold": true,
  "qty": 1,
  "price": 114,
  "coins": 114,
  "mood": "happy",
  "line": "Marvellous. Keep the shine on that counter.",
  "tip": 0,
  "star": false
 },
 "streak": 1,
 "stars": 0,
 "revenue": 114,
 "units": 1,
 "walked": 0,
 "shelves": [
  {
   "good_id": "grain",
   "price": 19,
   "qty": 10
  }
 ],
 "time_left_s": 60,
 "remaining_s": 59.99,
 "customer": {
  "i": 1,
  "name": "Marta",
  "portrait": "folk/farmer",
  "type": "shopper",
  "type_label": "Shops around",
  "returning": false,
  "good_id": "grain",
  "qty": 1,
  "patience_s": 13,
  "tag": 19,
  "opening": {
   "kind": "walk",
   "line": "Not when it is cheaper elsewhere. Good day.",
   "mood": null
  },
  "actions": [
   "next"
  ]
 },
 "done": false,
 "reason": null
}
```

### POST /shop/rush/act -> a walk-out

```json
{
 "result": {
  "sold": false,
  "qty": 0,
  "price": 0,
  "coins": 0,
  "mood": "walk",
  "line": "Oh well. Another day.",
  "tip": 0,
  "star": false
 },
 "streak": 0,
 "stars": 0,
 "revenue": 114,
 "units": 1,
 "walked": 2,
 "shelves": [
  {
   "good_id": "grain",
   "price": 19,
   "qty": 10
  }
 ],
 "time_left_s": 60,
 "remaining_s": 59.98,
 "customer": {
  "i": 4,
  "name": "Mrs. Plumley",
  "portrait": "folk/tourist",
  "type": "flush",
  "type_label": "Big spender",
  "returning": false,
  "good_id": "grain",
  "qty": 2,
  "patience_s": 8,
  "tag": 19,
  "opening": {
   "kind": "walk",
   "line": "I do not mind paying, I mind paying too much. Good day.",
   "mood": null
  },
  "actions": [
   "next"
  ]
 },
 "done": false,
 "reason": null
}
```

### POST /shop/rush/act (stale i) -> 400

```json
{
 "detail": "That customer has already moved on."
}
```

### POST /shop/rush/finish

```json
{
 "session_id": "961568db-bd6d-4bc7-8443-9a1829c7f39b",
 "revenue": 188,
 "units": 5,
 "walked": 7,
 "stars": 0,
 "best_streak": 2,
 "tips": 0,
 "reason": "no_more",
 "renown": {
  "gained": 2,
  "total": 378,
  "rank": {
   "id": "shopkeeper",
   "name": "Shopkeeper",
   "index": 2,
   "floor": 300,
   "next_at": 700,
   "next": "Trader",
   "to_next": 322,
   "progress": 0.195,
   "slots": 3
  },
  "rank_up": null
 },
 "customers": [
  {
   "i": 0,
   "name": "Master Aldous",
   "portrait": "folk/merchant",
   "type": "flush",
   "good_id": "iron",
   "qty": 1,
   "budget": 139,
   "outcome": "bought",
   "paid": 114
  },
  {
   "i": 1,
   "name": "Marta",
   "portrait": "folk/farmer",
   "type": "shopper",
   "good_id": "grain",
   "qty": 1,
   "budget": 17,
   "outcome": "walked",
   "paid": 0
  },
  {
   "i": 2,
   "name": "Big Osk",
   "portrait": "folk/docker",
   "type": "regular",
   "good_id": "grain",
   "qty": 1,
   "budget": 15,
   "outcome": "walked",
   "paid": 0
  },
  "..."
 ],
 "curves": {
  "grain": {
   "budgets": [
    43,
    27,
    26,
    21,
    20,
    19,
    17,
    17,
    17,
    15,
    14
   ],
   "your_tag": 19,
   "sweet_spot": {
    "price": 17,
    "revenue": 170
   },
   "your_revenue": 74
  },
  "iron": {
   "budgets": [
    177,
    139
   ],
   "your_tag": 114,
   "sweet_spot": {
    "price": 177,
    "revenue": 177
   },
   "your_revenue": 114
  }
 },
 "question": {
  "id": "rq:left_on_shelf:961568db",
  "lo_id": "ch3-shortage-surplus",
  "shape": "left_on_shelf",
  "prompt": "You brought 10 grain and ended with 6 still on the shelf. At your 19 tag, buyers wanted only 6 units. What does that mean?",
  "choices": [
   "Perfectly inelastic demand",
   "Equilibrium: nothing needs to change",
   "A surplus at your price: you supplied more than they wanted, and a lower tag would clear it",
   "A shortage at your price: they wanted more than you supplied"
  ],
  "context": {
   "good_id": "grain",
   "tag": 19,
   "demanded": 6,
   "supplied": 10,
   "left": 6
  }
 },
 "answered": null
}
```

### POST /shop/rush/answer

```json
{
 "correct": false,
 "correct_index": 2,
 "explanation": "Quantity supplied (10) was above quantity demanded (6) at 19: a surplus, which pushes a seller to cut the tag.",
 "lo_id": "ch3-shortage-surplus",
 "mastery": {
  "lo_id": "ch3-shortage-surplus",
  "score": 548,
  "attempts": 6
 }
}
```

### POST /shop/kit/buy (pieces trimmed)

```json
{
 "slots": {
  "open": 4,
  "used": 1
 },
 "front": "front_base",
 "fronts": [
  {
   "id": "front_base",
   "name": "Humble Front",
   "price": 0,
   "rank": "peddler",
   "owned": true,
   "current": true,
   "locked": null,
   "affordable": true,
   "perk_text": "where everyone starts",
   "blurb": "Plank door, one good window and a lot of promise."
  },
  {
   "id": "front_fine",
   "name": "Fine Front",
   "price": 600,
   "rank": "shopkeeper",
   "owned": false,
   "current": false,
   "locked": null,
   "affordable": true,
   "perk_text": "+1 dressing slot, +1 walk-in",
   "blurb": "Fresh paint, a proper cornice and room for one more piece."
  },
  {
   "id": "front_grand",
   "name": "Grand Front",
   "price": 2500,
   "rank": "merchant",
   "owned": false,
   "current": false,
   "locked": "Needs rank Merchant",
   "affordable": true,
   "perk_text": "+2 dressing slots, +2 walk-ins",
   "blurb": "Carved stone and brass. The whole street looks up."
  }
 ],
 "equipped": [
  "awning_striped"
 ],
 "perks": {
  "walk_ins": 2,
  "patience": 0,
  "duration": 0,
  "tip_pct": 0,
  "streak_start": 3,
  "overnight_pct": 0,
  "charm": 0,
  "flush": 0,
  "stretch_pct": 0,
  "regulars": 0,
  "caravan": 0,
  "forecast": false
 },
 "bought": "awning_green",
 "coins": 8614,
 "auto_equipped": false,
 "pieces": [
  {
   "id": "awning_striped",
   "name": "Striped Awning",
   "slot": "awning",
   "layer": "awning_terracotta",
   "icon": "cosmetics/awning_striped",
   "where": "front",
   "place": null,
   "price": 80,
   "earned_by": null,
   "rank": null,
   "perk": {
    "kind": "walk_ins",
    "value": 2
   },
   "perk_text": "+2 walk-ins every rush",
   "blurb": "Stripes catch the eye from the far end of the street.",
   "owned": true,
   "equipped": true,
   "affordable": true,
   "locked": null
  },
  {
   "id": "awning_green",
   "name": "Green Awning",
   "slot": "awning",
   "layer": "awning_green",
   "icon": null,
   "where": "front",
   "place": null,
   "price": 140,
   "earned_by": null,
   "rank": "hawker",
   "perk": {
    "kind": "walk_ins",
    "value": 2
   },
   "perk_text": "+2 walk-ins every rush",
   "blurb": "Forest stripes. The same pull, a calmer look.",
   "owned": true,
   "equipped": false,
   "affordable": true,
   "locked": null
  },
  "..."
 ]
}
```

### POST /shop/front

```json
{
 "slots": {
  "open": 5,
  "used": 1
 },
 "front": "front_fine",
 "fronts": [
  {
   "id": "front_base",
   "name": "Humble Front",
   "price": 0,
   "rank": "peddler",
   "owned": true,
   "current": false,
   "locked": null,
   "affordable": true,
   "perk_text": "where everyone starts",
   "blurb": "Plank door, one good window and a lot of promise."
  },
  {
   "id": "front_fine",
   "name": "Fine Front",
   "price": 600,
   "rank": "shopkeeper",
   "owned": true,
   "current": true,
   "locked": null,
   "affordable": true,
   "perk_text": "+1 dressing slot, +1 walk-in",
   "blurb": "Fresh paint, a proper cornice and room for one more piece."
  },
  {
   "id": "front_grand",
   "name": "Grand Front",
   "price": 2500,
   "rank": "merchant",
   "owned": false,
   "current": false,
   "locked": "Needs rank Merchant",
   "affordable": true,
   "perk_text": "+2 dressing slots, +2 walk-ins",
   "blurb": "Carved stone and brass. The whole street looks up."
  }
 ],
 "equipped": [
  "awning_striped"
 ],
 "perks": {
  "walk_ins": 3,
  "patience": 0,
  "duration": 0,
  "tip_pct": 0,
  "streak_start": 3,
  "overnight_pct": 0,
  "charm": 0,
  "flush": 0,
  "stretch_pct": 0,
  "regulars": 0,
  "caravan": 0,
  "forecast": false
 },
 "bought": "front_fine",
 "coins": 8014
}
```

### GET /shops (first two rows)

```json
[
 {
  "player_id": "40770f7a-5ed8-43a1-b180-13e1ef43e678",
  "name": "Zoe W.",
  "shop_name": "Wool & Whistle",
  "portrait": "avatars/a11",
  "rank": {
   "id": "shopkeeper",
   "name": "Shopkeeper"
  },
  "house": {
   "id": "556964e9-9ccb-4afb-81e9-74d5c964f9bf",
   "key": "anchor",
   "name": "House Anchor",
   "short": "Anchor",
   "color": "#4F7F9B"
  },
  "front": "front_base",
  "equipped": [],
  "me": false,
  "open": true,
  "shelves": [
   {
    "good_id": "fish",
    "name": "Fish",
    "price": 48,
    "qty": 2
   },
   {
    "good_id": "wool",
    "name": "Wool",
    "price": 5,
    "qty": 10
   }
  ]
 },
 {
  "player_id": "c1254df6-f1d4-42fa-8e73-ef7801785796",
  "name": "Ethan L.",
  "shop_name": "Ethan's",
  "portrait": "avatars/a07",
  "rank": {
   "id": "shopkeeper",
   "name": "Shopkeeper"
  },
  "house": {
   "id": "b13cedd7-6ce2-46dc-8328-c96d28b2bd2a",
   "key": "lantern",
   "name": "House Lantern",
   "short": "Lantern",
   "color": "#D9A93F"
  },
  "front": "front_base",
  "equipped": [
   "peacock"
  ],
  "me": false,
  "open": true,
  "shelves": [
   {
    "good_id": "bread",
    "name": "Bread",
    "price": 270,
    "qty": 1
   },
   {
    "good_id": "cloth",
    "name": "Cloth",
    "price": 69,
    "qty": 2
   }
  ]
 }
]
```

### POST /shops/{player_id}/buy

```json
{
 "bought": {
  "good_id": "fish",
  "qty": 2,
  "price": 48,
  "total": 96
 },
 "coins": 8106,
 "inventory_qty": 2,
 "seller": {
  "name": "Wool & Whistle",
  "portrait": "avatars/a11"
 },
 "shelf": {
  "good_id": "fish",
  "price": 48,
  "qty": 0
 }
}
```

## 7. STAGE 4: the rush, deepened (rushdepth) -- what changed and what is new
Everything in sections 1-6 still holds except where this section says otherwise. Routes, bodies and old keys are
unchanged; every change is ADDITIVE except the one marked CHANGED. Live JSON for all of it is in section 8
(server :8046).

### 7.1 A decision on every customer
`buy` openings now carry `actions: ["ring", "push", "upsell"?, "next"]` (CHANGED: was `["ring", "next"]`).
- **PUSH** `POST /shop/rush/act {session_id, i, action: "push", price?: int}`. Ask this customer for more than the
  tag. `opening.push = {"nudge", "bold", "max"}` names the prices (about +6%, +18% and the +50% ceiling). They are
  computed from the TAG ALONE, so they say nothing about the customer. `price` may be any integer with
  `tag < price <= push.max` (default: the nudge); outside that is a 400 `"Name a price between 212 and 316 coppers."`.
  The server decides against the hidden limit:
  - `result.push: "landed"`: sold at the named price (`result.price` = it, `result.extra` = coppers over the tag,
    times qty). The streak continues. No tip on a pushed sale.
  - `"missed"`: they grumble and pay the TAG (`result.price` = tag, `mood: "grumble"`, `extra: 0`), no tip, and the
    streak resets to 0 (`result.streak_broken: true`).
  - `"walked"`: a TOUCHY customer leaves (`sold: false`, `mood: "walk"`), counted in `walked`, streak reset.
  Whether a push would land is never sent before you make it: no flag, no number, no different shape.
- **UPSELL** (`opening.upsell = {"qty": 2, "price": 189, "total": 378}`, present on some `buy` openings when the
  shelf has two): "two for a little less", 10% off each. `action: "upsell"`; `result.upsell` is `"took"` (qty 2 at
  the lower price each: more volume, less margin) or `"declined"` (one at the tag, no hard feelings, streak kept).
  It is taken only when the second unit is worth its extra cost to them (hidden).
- `result` gains, always: `push: null|"landed"|"missed"|"walked"`, `asked: int|null`, `extra: int`,
  `upsell: null|"took"|"declined"`, `streak_broken: bool`.
- **TELLS** `customer.tells: [{"id", "about": "purse"|"temper"|"memory", "text"}]` (0 to 3). Render them as the
  thing to READ before choosing; `id` is stable for art/animation, `text` is display copy.
  - `purse` on a `buy`: how much room there is above the tag, in four steps. Tight: `counting_coins`,
    `fist_of_coins`, `purse_clutched`, `purse_knot`, `ledger_frown`. Some: `weighing_purse`, `second_look`. Plenty:
    `jingling_purse`, `eyes_wandering`, `purse_open`, `ledger_out`. Deep: `fat_purse`, `no_glance`,
    `coins_spilling`. Nothing to read: `poker_face`, `hands_hidden`.
  - `purse` on an `offer`/`rival`: how close they are to paying. Will pay if you hold firm: `still_reaching`,
    `has_not_left`. Will meet halfway: `half_reaching`, `chewing_lip`. Near their floor: `arms_folded`, `purse_away`.
  - `temper` (buy only, shown about three times in four): touchy `foot_tapping`, `one_eye_on_door`, `chin_up`
    (a failed push sends them out); easy `easy_smile`, `leaning_on_counter`, `humming` (a failed push costs only
    the streak).
  - `memory`: a returning regular, `regular_fond|regular_warm|regular_new|regular_wary`, text "Visit 3. Last time:
    You rang them up at the tag."
  Tells are right most of the time (about 8 in 10 for the purse, with a near miss now and then and sometimes a
  blank), so reading them is a skill and not a lookup. Never show a number next to a tell.
- `opening.mood: "steal"` is unchanged (a buy opening far under their limit; still noisy).

### 7.2 Regulars
The townsfolk a merchant serves are written into a per-merchant book and come back on LATER days (up to two a rush, one more with a kit piece that draws regulars) remembering how they were treated. A returning one has `returning: true` and
`customer.regular = {"visits": 2, "standing": "fond"|"warm"|"new"|"wary", "note": "They took two for a little less."}`
plus a `memory` tell. Standing moves: rung up at the tag, given a bargain or sold two for less +1; a push that landed 0; a push that
missed -1; walked out over a push -2; a regular sent away or priced out -1. A fond regular carries a slightly
bigger purse and rounds the bill up (a 5% tip, shown in `result.tip`); a wary one carries less and can be won back.
- Reveal `regulars: [{"persona", "name", "portrait", "visits", "units", "standing", "last_day", "last_good", "note",
  "was": standing before|null, "change": "new"|"up"|"down"|"same"}]`: the book entries this rush touched.
- `GET /shop/regulars` (pure): `{"regulars": [...up to 24, best standing first, same row without was/change...],
  "tokens": {"held", "cap", "per_day", "waiting"}}`. `GET /shop/front`.`rush.regulars` carries the top 8.

### 7.3 Pacing: the grand opening, the encore, bell tokens
`GET /shop/front`.`rush` (`limit` is the day's FREE rushes: 2 on the grand-opening day; new keys):
```
"rush": {"available": true, "reason": null, "used_today": 1, "limit": 1, "free_left": 0,
         "needs_token": true,                       // free rushes used; the next start must send use_token
         "tokens": {"held": 2, "cap": 3, "per_day": 2, "used_today": 0, "can_use": true, "waiting": []},
         "grand_opening": false,                    // true until this merchant has ever run a rush
         "encore": false,                           // true after the grand opening while the second free rush is unused
         "open_session_id": null,
         "open_remaining_s": null,                  // seconds left on the open rush (float), null when none is open
         "last": {"session_id", "revenue", "units", "stars", "best_streak", "renown", "walked", "tips",
                  "grand_opening", "edge_pct", "answered"},
         "regulars": [...]}
```
- **Grand opening.** A merchant's first-ever rush: `grand_opening: true` on the start body, a `coach` line on the
  start body and on each customer (`customer.coach`: Pip at your elbow, one plain sentence, null on ordinary
  rushes), no caravans, the first three customers friendly and each teaching one move (ring, push, two for less),
  and honest tells. It only helps a sensibly tagged shelf: a silly tag still fails. On that same day a SECOND rush
  is free (`encore: true` on the reveal and in `rush`): put "Open again" on the reveal card.
- **Free rushes** after that: 1 a day (2 from Trader), as before.
- **Bell tokens.** `POST /shop/rush {"use_token": true}` rings one when the free rushes are used. Without the flag
  the start is a 400 `"You have had your free rush for today. Ring a bell token to open again: you hold 2."` so a
  token is never spent by accident. A resume never spends one. At most 2 tokens a day; a merchant holds at most 3
  (`cap`), so tokens cannot be hoarded into a faucet. The start body gains `token_spent: bool` and
  `tokens: {"held", "cap"}`.
- **Where tokens come from.** A rank-up or prestige star (granted at once; the reveal carries
  `bell_token: {"granted": 1, "tokens": 2, "cap": 3, "reason": "rank_up"}` when a rush caused it, else null), the
  errands chest (one for each chest opened) and the login streak (day 3, then every 7th day). The chest's and the
  streak's tokens WAIT AT THE SHOP DOOR: `tokens.held` already counts them, `tokens.waiting` names them
  (`["chest", "streak"]`), and the next rush start puts them on the rope (event `bell_token`). A chest's token waits
  three days. Show `tokens.held` as bells on the rope; `waiting` is there if you want "new" sparkle.
- 400 sentences: `"You have had both rushes for today. A bell token rings an extra one."`, `"You have had your rush
  for today. Tomorrow brings fresh faces, and a bell token from the errands chest rings an extra one."`,
  `"You have had your rush for today and rung two bell tokens. The rope rests until tomorrow."`.

### 7.4 The shop pays: `GET /shop/pays` (pure)
```
{"goods": [{"good_id", "name", "going": 173, "tag": 211|null, "on_shelf": 13, "held": 69,
            "suggest": 211,                 // the dearest tag about 6 walk-ins in 10 can pay (never under going)
            "can_pay_pct": 60,              // share of ordinary walk-ins who can pay `suggest`
            "tag_can_pay_pct": 60|null,     // the same for YOUR tag (null: no tag yet)
            "market": {"one": 163, "qty": 82, "filled": 82, "total": 6515, "unit": 79},   // selling to the Market NOW
            "edge_pct": 29, "line": "The Market pays 163 for bread right now. About 6 in 10 of your walk-ins ..."}],
 "yours": {"rushes": 2, "units": 18, "took": 3910, "market_would_pay": 2304, "edge_pct": 70, "line": "..."} | null,
 "premium_note": "Walk-ins pay more than the Market because ..."}
```
One row per good the merchant holds or has on the shelf. `market.one` is what the best bid pays for ONE unit now,
`market.total`/`unit` what the whole lot (`qty` = held + shelf) would fetch walking down the bids. `suggest` is the
"sensible tag" (use it as the default when a shelf has no tag). `yours` is measured from this merchant's own last five
rushes against what the Market's bids would have paid for the same units at each rush's start: null until a rush
has sold something. Both `line`s are ready to print. The rush crowd's purse is centred 1.40x the going price
(`template.RETAIL["premium"]`); overnight shoppers and the Shop Row band keep 1.12x.
- Reveal gains `market: {"would_pay", "took", "units", "edge", "edge_pct"}` and each `curves[good]` gains
  `beat_single_tag: bool`, `your_units`, `your_unit`, `going`, `market_unit`. When `beat_single_tag` is true the
  merchant took more than ANY one tag could have from these customers (price discrimination, played): say so.

### 7.5 The reveal, the question, Pip
- Reveal gains `pushes: {"tried", "landed", "missed", "walked", "extra"}`, `upsells: {"offered", "tried", "took"}`,
  `surplus_left` (coppers the buyers kept: sum of `room`), `grand_opening`, `encore`, `bell_token`, `unmet`
  (customers the bell cut off), `regulars`, `market`. Each `customers[]` row gains `sold_qty`, `unit`,
  `room` (limit minus price paid, null unless bought), `ask`, `push`, `upsell`, `returning`, `touchy`,
  `tells: [text...]` (so the card can show "the purse jingled, and there WAS room").
  `budget` is what they would pay HERE (a shopper-around's is held down by the cheaper shop; Little Pim's is
  exactly the tag), so the card never contradicts the counter.
- `question` is `null` more often now, and that is deliberate. The generator checks its inputs: nothing is asked
  of a rush with fewer than three customers at the counter, an elasticity needs two prices at least 5% apart with
  3+ units at the lower one, a shortage/surplus needs one tag all rush, and so on. New shapes: `willingness_to_pay`
  (a push that landed), `second_unit` (two for less, taken or refused), `demand_dots` (the card itself). Hide the
  question panel when it is null. The same shape is not asked twice in a row while another fits.
- `POST /shop/rush/answer` gains `why_wrong: string|null` (one or two sentences about the option the student
  tapped, never the answer; null when right) and `feedback` (ready to print: on a wrong pick
  `"Not quite. <why_wrong> The answer: \"<right option>\". <explanation>"`, else the explanation), the same
  contract as `BANK_API.md`.
- The reveal's `answered` is `null` until the question is answered and then carries everything the answer
  returned: `{"choice", "correct", "correct_index", "explanation", "why_wrong", "feedback"}`, so a reveal reopened
  later or on another device can show Pip's note. (Before: `{"choice", "correct"}` only.)
- Pip's chat context describes the last FINISHED rush from the reveal card itself (`rush.pip_summary`), including
  whether the shop beat every single tag, so chat cannot contradict the card. An open rush is not described.

### 7.6 Events
`rush_started` gains `grand: bool`, `token: bool`. `rush_finished` gains `reason`, `pushes` (landed), `grand`.
`shop_sale` (via rush) gains `push: "landed"|"missed"` and `upsell: true` when they apply. New: `bell_token
{reason: "chest"|"streak"|"rank_up"|"dev", granted, tokens, key}` (actor = the merchant).

### 7.7 For other backend slices
- `await rush.grant_bell_token(db, world, player, reason, key=None, n=1)` ->
  `{"granted", "tokens", "cap", "capped", "reason", "repeat"?}`. Call inside the acting player's locked POST (or
  the close). The same `key` never pays twice; a full rope answers `granted: 0, capped: true`.
- `await rush.bell_tokens(db, player, world=None)` -> `{"held", "cap", "per_day", "waiting"?}` (pure).
- The chest and the streak need NO wiring: the rush reads `DailyErrand.chest_claimed` and the login `Streak` and
  grants keys `chest:<world_day>` / `streak:<days>` itself at the next rush start. A direct grant with those same
  keys is harmless (first one wins).
- `rushfolk.sensible_tag(ref, good_id, mood=None)` -> the suggested tag (pure; for sims and bots).

## 8. Stage 4 capture from the live server (:8046, world e19118a6-934b-41f5-9441-4d0adc9934ba)
Every block below is verbatim server output (long lists trimmed where noted).

### GET /shop/pays (before the first rush; one good shown)
```json
{
 "goods": [
  {
   "good_id": "bread",
   "name": "Bread",
   "going": 177,
   "tag": null,
   "on_shelf": 0,
   "held": 60,
   "suggest": 216,
   "can_pay_pct": 60,
   "tag_can_pay_pct": null,
   "market": {
    "one": 173,
    "qty": 60,
    "filled": 60,
    "total": 5684,
    "unit": 95
   },
   "edge_pct": 25,
   "line": "The Market pays 173 for bread right now. About 6 in 10 of your walk-ins can pay 216: 25% more on every one you sell here."
  }
 ],
 "yours": null,
 "premium_note": "Walk-ins pay more than the Market because they want it now and from you. The Market takes any amount at once; the shop sells to the people who walk in."
}
```

### GET /shop/front -> `rush` (a merchant who has never run one)
```json
{
 "available": true,
 "reason": null,
 "used_today": 0,
 "limit": 2,
 "free_left": 2,
 "needs_token": false,
 "tokens": {
  "held": 0,
  "cap": 3,
  "per_day": 2,
  "used_today": 0,
  "can_use": false,
  "waiting": []
 },
 "grand_opening": true,
 "encore": false,
 "open_session_id": null,
 "open_remaining_s": null,
 "last": null,
 "regulars": []
}
```

### POST /shop/rush (the grand opening)
```json
{
 "session_id": "23762a08-9297-4017-81b9-bccfd63c1cb2",
 "resumed": false,
 "duration_s": 60,
 "customers_total": 10,
 "elapsed_s": 0,
 "perks": {
  "walk_ins": 0,
  "patience": 0,
  "duration": 0,
  "tip_pct": 0,
  "streak_start": 3,
  "overnight_pct": 0,
  "charm": 0,
  "flush": 0,
  "stretch_pct": 0,
  "regulars": 0,
  "caravan": 0,
  "forecast": false
 },
 "grand_opening": true,
 "token_spent": false,
 "coach": "Your grand opening! I will stand at your elbow for this one. Watch their hands, not just their words.",
 "streak": 0,
 "stars": 0,
 "revenue": 0,
 "units": 0,
 "walked": 0,
 "shelves": [
  {
   "good_id": "bread",
   "price": 216,
   "qty": 20
  }
 ],
 "time_left_s": 60,
 "remaining_s": 59.99,
 "customer": {
  "i": 0,
  "name": "Wren",
  "portrait": "folk/apprentice",
  "type": "regular",
  "type_label": "Regular",
  "returning": false,
  "regular": null,
  "good_id": "bread",
  "qty": 1,
  "patience_s": 12,
  "tag": 216,
  "opening": {
   "kind": "buy",
   "line": "That is a lovely price. Do not tell me if it is a mistake.",
   "mood": "steal",
   "push": {
    "nudge": 229,
    "bold": 255,
    "max": 324
   },
   "upsell": {
    "qty": 2,
    "price": 194,
    "total": 388
   }
  },
  "tells": [
   {
    "id": "no_glance",
    "about": "purse",
    "text": "Did not so much as glance at the tag."
   },
   {
    "id": "leaning_on_counter",
    "about": "temper",
    "text": "Leans on the counter for a chat."
   }
  ],
  "coach": "Easy one to start. Your tag is inside their purse, so ring it up.",
  "actions": [
   "ring",
   "push",
   "upsell",
   "next"
  ]
 },
 "tokens": {
  "held": 0,
  "cap": 3
 }
}
```

### POST /shop/rush/act push -> landed
```json
{
 "request": {
  "session_id": "23762a08-9297-4017-81b9-bccfd63c1cb2",
  "i": 1,
  "price": 255,
  "action": "push"
 },
 "customer_on_the_counter": {
  "i": 1,
  "name": "Master Aldous",
  "portrait": "folk/merchant",
  "type": "flush",
  "type_label": "Big spender",
  "returning": false,
  "regular": null,
  "good_id": "bread",
  "qty": 2,
  "patience_s": 11,
  "tag": 216,
  "opening": {
   "kind": "buy",
   "line": "That cheap? I might have paid twice that. Delightful.",
   "mood": "steal",
   "push": {
    "nudge": 229,
    "bold": 255,
    "max": 324
   }
  },
  "tells": [
   {
    "id": "fat_purse",
    "about": "purse",
    "text": "A purse the size of a loaf, and a servant to carry it."
   },
   {
    "id": "easy_smile",
    "about": "temper",
    "text": "Easy smile. In no hurry at all."
   }
  ],
  "coach": "See that purse? There is room in it. Try asking for a little more than the tag.",
  "actions": [
   "ring",
   "push",
   "next"
  ]
 },
 "response": {
  "result": {
   "sold": true,
   "qty": 2,
   "price": 255,
   "coins": 510,
   "mood": "happy",
   "line": "Add it on. I like a shopkeeper with nerve.",
   "tip": 0,
   "star": false,
   "push": "landed",
   "asked": 255,
   "extra": 78,
   "upsell": null,
   "streak_broken": false
  },
  "streak": 2,
  "stars": 0,
  "revenue": 898,
  "units": 4,
  "walked": 0,
  "shelves": [
   {
    "good_id": "bread",
    "price": 216,
    "qty": 16
   }
  ],
  "time_left_s": 60,
  "remaining_s": 59.98,
  "customer": "<PublicCustomer> (the next one)",
  "done": false,
  "reason": null
 }
}
```

### POST /shop/rush/act push -> missed (pays the tag, streak gone)
```json
{
 "request": {
  "session_id": "f3f4a9f5-b062-4385-845a-51a639726b7e",
  "i": 5,
  "price": 324,
  "action": "push"
 },
 "customer_on_the_counter": {
  "i": 5,
  "name": "Dusty Col",
  "portrait": "folk/miner",
  "type": "regular",
  "type_label": "Regular",
  "returning": false,
  "regular": null,
  "good_id": "bread",
  "qty": 1,
  "patience_s": 11,
  "tag": 216,
  "opening": {
   "kind": "buy",
   "line": "Smells like a good day. I'll have the bread.",
   "mood": null,
   "push": {
    "nudge": 229,
    "bold": 255,
    "max": 324
   }
  },
  "tells": [
   {
    "id": "second_look",
    "about": "purse",
    "text": "Looks at the tag, then at the purse, then at the tag."
   },
   {
    "id": "humming",
    "about": "temper",
    "text": "Hums a tune while they wait."
   }
  ],
  "coach": null,
  "actions": [
   "ring",
   "push",
   "next"
  ]
 },
 "response": {
  "result": {
   "sold": true,
   "qty": 1,
   "price": 216,
   "coins": 216,
   "mood": "grumble",
   "line": "No, no. 216, like it says. And I will remember that.",
   "tip": 0,
   "star": false,
   "push": "missed",
   "asked": 324,
   "extra": 0,
   "upsell": null,
   "streak_broken": true
  },
  "streak": 0,
  "stars": 0,
  "revenue": 1088,
  "units": 5,
  "walked": 2,
  "shelves": [
   {
    "good_id": "bread",
    "price": 216,
    "qty": 15
   }
  ],
  "time_left_s": 60,
  "remaining_s": 59.97,
  "customer": "<PublicCustomer> (the next one)",
  "done": false,
  "reason": null
 }
}
```

### POST /shop/rush/act push -> walked (a touchy customer)
```json
{
 "request": {
  "session_id": "f3f4a9f5-b062-4385-845a-51a639726b7e",
  "i": 9,
  "price": 324,
  "action": "push"
 },
 "customer_on_the_counter": {
  "i": 9,
  "name": "Father Quill",
  "portrait": "folk/monk",
  "type": "thrifty",
  "type_label": "Penny-pincher",
  "returning": false,
  "regular": null,
  "good_id": "bread",
  "qty": 1,
  "patience_s": 17,
  "tag": 216,
  "opening": {
   "kind": "buy",
   "line": "My lucky day. I will take every bread you will sell me.",
   "mood": "steal",
   "push": {
    "nudge": 229,
    "bold": 255,
    "max": 324
   }
  },
  "tells": [
   {
    "id": "fat_purse",
    "about": "purse",
    "text": "A fat purse, worn where everyone can see it."
   }
  ],
  "coach": null,
  "actions": [
   "ring",
   "push",
   "next"
  ]
 },
 "response": {
  "result": {
   "sold": false,
   "qty": 0,
   "price": 0,
   "coins": 0,
   "mood": "walk",
   "line": "Well! I have never. Good DAY.",
   "tip": 0,
   "star": false,
   "push": "walked",
   "asked": 324,
   "extra": 0,
   "upsell": null,
   "streak_broken": true
  },
  "streak": 0,
  "stars": 1,
  "revenue": 1663,
  "units": 8,
  "walked": 3,
  "shelves": [
   {
    "good_id": "bread",
    "price": 216,
    "qty": 12
   }
  ],
  "time_left_s": 60,
  "remaining_s": 59.95,
  "customer": null,
  "done": true,
  "reason": "no_more"
 }
}
```

### POST /shop/rush/act push, price out of range -> 400
```json
{
 "detail": "Name a price between 217 and 324 coppers."
}
```

### POST /shop/rush/act upsell -> took
```json
{
 "request": {
  "session_id": "23762a08-9297-4017-81b9-bccfd63c1cb2",
  "i": 0,
  "action": "upsell"
 },
 "customer_on_the_counter": {
  "i": 0,
  "name": "Wren",
  "portrait": "folk/apprentice",
  "type": "regular",
  "type_label": "Regular",
  "returning": false,
  "regular": null,
  "good_id": "bread",
  "qty": 1,
  "patience_s": 12,
  "tag": 216,
  "opening": {
   "kind": "buy",
   "line": "That is a lovely price. Do not tell me if it is a mistake.",
   "mood": "steal",
   "push": {
    "nudge": 229,
    "bold": 255,
    "max": 324
   },
   "upsell": {
    "qty": 2,
    "price": 194,
    "total": 388
   }
  },
  "tells": [
   {
    "id": "no_glance",
    "about": "purse",
    "text": "Did not so much as glance at the tag."
   },
   {
    "id": "leaning_on_counter",
    "about": "temper",
    "text": "Leans on the counter for a chat."
   }
  ],
  "coach": "Easy one to start. Your tag is inside their purse, so ring it up.",
  "actions": [
   "ring",
   "push",
   "upsell",
   "next"
  ]
 },
 "response": {
  "result": {
   "sold": true,
   "qty": 2,
   "price": 194,
   "coins": 388,
   "mood": "happy",
   "line": "Go on, I will take the pair.",
   "tip": 0,
   "star": false,
   "push": null,
   "asked": null,
   "extra": 0,
   "upsell": "took",
   "streak_broken": false
  },
  "streak": 1,
  "stars": 0,
  "revenue": 388,
  "units": 2,
  "walked": 0,
  "shelves": [
   {
    "good_id": "bread",
    "price": 216,
    "qty": 18
   }
  ],
  "time_left_s": 60,
  "remaining_s": 59.99,
  "customer": "<PublicCustomer> (the next one)",
  "done": false,
  "reason": null
 }
}
```

### POST /shop/rush/act upsell -> declined
```json
{
 "request": {
  "session_id": "23762a08-9297-4017-81b9-bccfd63c1cb2",
  "i": 6,
  "action": "upsell"
 },
 "customer_on_the_counter": {
  "i": 6,
  "name": "Dusty Col",
  "portrait": "folk/miner",
  "type": "regular",
  "type_label": "Regular",
  "returning": false,
  "regular": null,
  "good_id": "bread",
  "qty": 1,
  "patience_s": 13,
  "tag": 216,
  "opening": {
   "kind": "buy",
   "line": "Morning! 1 bread, same as always.",
   "mood": null,
   "push": {
    "nudge": 229,
    "bold": 255,
    "max": 324
   },
   "upsell": {
    "qty": 2,
    "price": 194,
    "total": 388
   }
  },
  "tells": [
   {
    "id": "purse_open",
    "about": "purse",
    "text": "Has the purse open before you say a word."
   },
   {
    "id": "easy_smile",
    "about": "temper",
    "text": "Easy smile. In no hurry at all."
   }
  ],
  "coach": null,
  "actions": [
   "ring",
   "push",
   "upsell",
   "next"
  ]
 },
 "response": {
  "result": {
   "sold": true,
   "qty": 1,
   "price": 216,
   "coins": 216,
   "mood": "happy",
   "line": "Just the one, thanks. One is plenty.",
   "tip": 0,
   "star": false,
   "push": null,
   "asked": null,
   "extra": 0,
   "upsell": "declined",
   "streak_broken": false
  },
  "streak": 1,
  "stars": 2,
  "revenue": 1873,
  "units": 9,
  "walked": 1,
  "shelves": [
   {
    "good_id": "bread",
    "price": 216,
    "qty": 11
   }
  ],
  "time_left_s": 60,
  "remaining_s": 59.96,
  "customer": "<PublicCustomer> (the next one)",
  "done": false,
  "reason": null
 }
}
```

### An `offer` opening with its tell (then `halfway`)
```json
{
 "request": {
  "session_id": "23762a08-9297-4017-81b9-bccfd63c1cb2",
  "i": 3,
  "action": "halfway"
 },
 "customer_on_the_counter": {
  "i": 3,
  "name": "Father Quill",
  "portrait": "folk/monk",
  "type": "thrifty",
  "type_label": "Penny-pincher",
  "returning": false,
  "regular": null,
  "good_id": "bread",
  "qty": 1,
  "patience_s": 13,
  "tag": 216,
  "opening": {
   "kind": "offer",
   "line": "My whole purse says 171. It is a small purse.",
   "mood": null,
   "offer": 171,
   "halfway": 194
  },
  "tells": [
   {
    "id": "poker_face",
    "about": "purse",
    "text": "Gives nothing away."
   }
  ],
  "coach": "Your tag is over their purse, so they are haggling. Meeting halfway is the safe middle.",
  "actions": [
   "take",
   "halfway",
   "firm",
   "next"
  ]
 },
 "response": {
  "result": {
   "sold": true,
   "qty": 1,
   "price": 194,
   "coins": 194,
   "mood": "grumble",
   "line": "You drive a gentle bargain.",
   "tip": 0,
   "star": false,
   "push": null,
   "asked": null,
   "extra": 0,
   "upsell": null,
   "streak_broken": false
  },
  "streak": 4,
  "stars": 1,
  "revenue": 1480,
  "units": 7,
  "walked": 0,
  "shelves": [
   {
    "good_id": "bread",
    "price": 216,
    "qty": 13
   }
  ],
  "time_left_s": 60,
  "remaining_s": 59.97,
  "customer": "<PublicCustomer> (the next one)",
  "done": false,
  "reason": null
 }
}
```

### A `rival` opening with its tell (then `match`)
```json
{
 "request": {
  "session_id": "23762a08-9297-4017-81b9-bccfd63c1cb2",
  "i": 4,
  "action": "match"
 },
 "customer_on_the_counter": {
  "i": 4,
  "name": "Bess Brine",
  "portrait": "folk/fishwife",
  "type": "shopper",
  "type_label": "Shops around",
  "returning": false,
  "regular": null,
  "good_id": "bread",
  "qty": 1,
  "patience_s": 14,
  "tag": 216,
  "opening": {
   "kind": "rival",
   "line": "The Market asks 177! Are you going to let them win?",
   "mood": null,
   "rival": {
    "name": "the Market",
    "price": 177
   },
   "halfway": 197
  },
  "tells": [
   {
    "id": "purse_away",
    "about": "purse",
    "text": "Has put the purse away while they wait."
   }
  ],
  "coach": "They have seen it cheaper elsewhere. Match the price to keep the sale, or let them go.",
  "actions": [
   "match",
   "halfway",
   "firm",
   "next"
  ]
 },
 "response": {
  "result": {
   "sold": true,
   "qty": 1,
   "price": 177,
   "coins": 177,
   "mood": "grumble",
   "line": "Matched. You are a canny one.",
   "tip": 0,
   "star": true,
   "push": null,
   "asked": null,
   "extra": 0,
   "upsell": null,
   "streak_broken": false
  },
  "streak": 5,
  "stars": 2,
  "revenue": 1657,
  "units": 8,
  "walked": 0,
  "shelves": [
   {
    "good_id": "bread",
    "price": 216,
    "qty": 12
   }
  ],
  "time_left_s": 60,
  "remaining_s": 59.97,
  "customer": "<PublicCustomer> (the next one)",
  "done": false,
  "reason": null
 }
}
```

### A returning regular on the counter
```json
{
 "i": 1,
 "name": "Father Quill",
 "portrait": "folk/monk",
 "type": "thrifty",
 "type_label": "Penny-pincher",
 "returning": true,
 "regular": {
  "visits": 2,
  "standing": "wary",
  "note": "They walked out over a push."
 },
 "good_id": "bread",
 "qty": 1,
 "patience_s": 18,
 "tag": 216,
 "opening": {
  "kind": "buy",
  "line": "I nearly went elsewhere after last time. Let us see.",
  "mood": null,
  "push": {
   "nudge": 229,
   "bold": 255,
   "max": 324
  }
 },
 "tells": [
  {
   "id": "regular_wary",
   "about": "memory",
   "text": "Visit 3. Last time: They walked out over a push."
  },
  {
   "id": "jingling_purse",
   "about": "purse",
   "text": "The purse jingles with every step."
  },
  {
   "id": "one_eye_on_door",
   "about": "temper",
   "text": "Keeps one eye on the door."
  }
 ],
 "coach": null,
 "actions": [
  "ring",
  "push",
  "next"
 ]
}
```

### GET /shop/front -> `rush` with a rush open (`regulars` cut to 1)
```json
{
 "available": true,
 "reason": null,
 "used_today": 1,
 "limit": 1,
 "free_left": 0,
 "needs_token": false,
 "tokens": {
  "held": 1,
  "cap": 3,
  "per_day": 2,
  "used_today": 0,
  "can_use": true,
  "waiting": []
 },
 "grand_opening": false,
 "encore": false,
 "open_session_id": "b84ecfc8-b6fa-45ef-83a9-5b478802096d",
 "open_remaining_s": 59.97,
 "last": null,
 "regulars": [
  {
   "persona": "folk:minstrel",
   "name": "Finch",
   "portrait": "folk/minstrel",
   "visits": 2,
   "units": 3,
   "standing": "fond",
   "last_day": 0,
   "last_good": "bread",
   "note": "You rang them up at the tag."
  }
 ]
}
```

### POST /shop/rush/finish (day 4: a rank-up inside the rush rang the bell; `customers` cut to 4, `regulars` to 3)
```json
{
 "session_id": "b84ecfc8-b6fa-45ef-83a9-5b478802096d",
 "revenue": 1664,
 "units": 8,
 "walked": 3,
 "stars": 1,
 "best_streak": 4,
 "tips": 0,
 "reason": "no_more",
 "renown": {
  "gained": 5,
  "total": 84,
  "rank": {
   "id": "hawker",
   "name": "Hawker",
   "index": 1,
   "floor": 80,
   "next_at": 250,
   "next": "Shopkeeper",
   "to_next": 166,
   "progress": 0.0235,
   "slots": 3,
   "prestige": null
  },
  "rank_up": {
   "from": {
    "id": "peddler",
    "name": "Peddler"
   },
   "to": {
    "id": "hawker",
    "name": "Hawker",
    "slots": 3,
    "perk": "A third dressing spot, and the Fine Front and the showpieces go on sale."
   }
  }
 },
 "customers": [
  {
   "i": 0,
   "name": "Wren",
   "portrait": "folk/apprentice",
   "type": "regular",
   "good_id": "bread",
   "qty": 1,
   "budget": 336,
   "outcome": "bought",
   "paid": 229,
   "sold_qty": 1,
   "unit": 229,
   "room": 107,
   "ask": 229,
   "push": "landed",
   "upsell": null,
   "returning": false,
   "touchy": false,
   "tells": [
    "Did not so much as glance at the tag.",
    "Leans on the counter for a chat."
   ]
  },
  {
   "i": 1,
   "name": "Father Quill",
   "portrait": "folk/monk",
   "type": "thrifty",
   "good_id": "bread",
   "qty": 1,
   "budget": 253,
   "outcome": "bought",
   "paid": 216,
   "sold_qty": 1,
   "unit": 216,
   "room": 37,
   "ask": null,
   "push": null,
   "upsell": null,
   "returning": true,
   "touchy": true,
   "tells": [
    "Visit 3. Last time: They walked out over a push.",
    "The purse jingles with every step.",
    "Keeps one eye on the door."
   ]
  },
  {
   "i": 2,
   "name": "Bess Brine",
   "portrait": "folk/fishwife",
   "type": "shopper",
   "good_id": "bread",
   "qty": 1,
   "budget": 191,
   "outcome": "bought",
   "paid": 188,
   "sold_qty": 1,
   "unit": 188,
   "room": 3,
   "ask": null,
   "push": null,
   "upsell": null,
   "returning": false,
   "touchy": true,
   "tells": [
    "Gives nothing away."
   ]
  },
  {
   "i": 3,
   "name": "Finch",
   "portrait": "folk/minstrel",
   "type": "regular",
   "good_id": "bread",
   "qty": 1,
   "budget": 213,
   "outcome": "bought",
   "paid": 206,
   "sold_qty": 1,
   "unit": 206,
   "room": 7,
   "ask": null,
   "push": null,
   "upsell": null,
   "returning": true,
   "touchy": false,
   "tells": [
    "Visit 3. Last time: You rang them up at the tag.",
    "Talks about leaving. Has not moved an inch."
   ]
  }
 ],
 "curves": {
  "bread": {
   "budgets": [
    405,
    336,
    253,
    216,
    213,
    212,
    203,
    196,
    191,
    176,
    142
   ],
   "your_tag": 216,
   "sweet_spot": {
    "price": 176,
    "revenue": 1760
   },
   "beat_single_tag": false,
   "your_revenue": 1664,
   "your_units": 8,
   "your_unit": 208,
   "going": 188,
   "market_unit": 139
  }
 },
 "pushes": {
  "tried": 2,
  "landed": 2,
  "missed": 0,
  "walked": 0,
  "extra": 26
 },
 "upsells": {
  "offered": 0,
  "tried": 0,
  "took": 0
 },
 "surplus_left": 358,
 "market": {
  "would_pay": 1112,
  "took": 1664,
  "units": 8,
  "edge": 552,
  "edge_pct": 50
 },
 "regulars": [
  {
   "persona": "folk:docker",
   "name": "Big Osk",
   "portrait": "folk/docker",
   "visits": 3,
   "units": 3,
   "standing": "new",
   "last_day": 3,
   "last_good": "bread",
   "note": "Your tag was over their purse.",
   "was": "warm",
   "change": "down"
  },
  {
   "persona": "folk:child",
   "name": "Little Pim",
   "portrait": "folk/child",
   "visits": 2,
   "units": 2,
   "standing": "warm",
   "last_day": 3,
   "last_good": "bread",
   "note": "You rang them up at the tag.",
   "was": "new",
   "change": "up"
  }
 ],
 "grand_opening": false,
 "encore": false,
 "bell_token": {
  "granted": 1,
  "tokens": 2,
  "cap": 3,
  "reason": "rank_up"
 },
 "unmet": 0,
 "question": {
  "id": "rq:revenue_test:b84ecfc8",
  "lo_id": "ch5-total-revenue",
  "shape": "revenue_test",
  "prompt": "Look at the 11 bread customers you met. At 216 coppers, 4 units would have sold, for 864 in all. At 176 coppers, 10 would have sold, for 1760. Which tag earns more, and why?",
  "choices": [
   "They earn the same, because revenue is always price times quantity",
   "You cannot tell without knowing what the goods cost to make",
   "The 216 tag: each sale is worth more",
   "The 176 tag: the extra buyers more than make up for the smaller price on each"
  ],
  "context": {
   "good_id": "bread",
   "tag_a": 216,
   "units_a": 4,
   "revenue_a": 864,
   "tag_b": 176,
   "units_b": 10,
   "revenue_b": 1760
  }
 },
 "answered": null
}
```

### The grand opening's reveal, the parts that differ
```json
{
 "revenue": 2490,
 "units": 12,
 "walked": 2,
 "stars": 2,
 "tips": 0,
 "pushes": {
  "tried": 2,
  "landed": 2,
  "missed": 0,
  "walked": 0,
  "extra": 91
 },
 "upsells": {
  "offered": 4,
  "tried": 4,
  "took": 3
 },
 "surplus_left": 474,
 "market": {
  "would_pay": 1620,
  "took": 2490,
  "units": 12,
  "edge": 870,
  "edge_pct": 54
 },
 "grand_opening": true,
 "encore": true,
 "bell_token": null,
 "unmet": 0
}
```

### POST /shop/rush/answer (a wrong pick)
Question asked: `second_unit`, "Wren could have had one bread for 216. You offered two at 194 each, 388 in all, and they took both. So the second one cost them 172 more. What does taking it tell you?"
```json
{
 "correct": false,
 "correct_index": 3,
 "explanation": "Thinking at the margin: one more bread cost 172 more, and they took it, so it was worth at least 172 to them. You gave up 22 on the first to sell the second.",
 "why_wrong": "The price of each is an average over the pair. They could have had one at the tag, so what the second had to be worth is only what it added to the bill.",
 "feedback": "Not quite. The price of each is an average over the pair. They could have had one at the tag, so what the second had to be worth is only what it added to the bill. The answer: \"The second one was worth at least 172 to them: they weighed the extra benefit against the extra cost\". Thinking at the margin: one more bread cost 172 more, and they took it, so it was worth at least 172 to them. You gave up 22 on the first to sell the second.",
 "lo_id": "ch2-marginal-thinking",
 "mastery": {
  "lo_id": "ch2-marginal-thinking",
  "score": 200,
  "attempts": 1
 }
}
```

### POST /shop/rush/finish again, after answering -> `answered` carries the key and Pip's note
```json
{
 "answered": {
  "choice": 0,
  "correct": false,
  "correct_index": 3,
  "explanation": "Thinking at the margin: one more bread cost 172 more, and they took it, so it was worth at least 172 to them. You gave up 22 on the first to sell the second.",
  "why_wrong": "The price of each is an average over the pair. They could have had one at the tag, so what the second had to be worth is only what it added to the bill.",
  "feedback": "Not quite. The price of each is an average over the pair. They could have had one at the tag, so what the second had to be worth is only what it added to the bill. The answer: \"The second one was worth at least 172 to them: they weighed the extra benefit against the extra cost\". Thinking at the margin: one more bread cost 172 more, and they took it, so it was worth at least 172 to them. You gave up 22 on the first to sell the second."
 }
}
```

### GET /shop/front -> `rush` after the grand opening (the encore is free; `regulars` cut to 2)
```json
{
 "available": true,
 "reason": null,
 "used_today": 1,
 "limit": 2,
 "free_left": 1,
 "needs_token": false,
 "tokens": {
  "held": 0,
  "cap": 3,
  "per_day": 2,
  "used_today": 0,
  "can_use": false,
  "waiting": []
 },
 "grand_opening": false,
 "encore": true,
 "open_session_id": null,
 "open_remaining_s": null,
 "last": {
  "session_id": "23762a08-9297-4017-81b9-bccfd63c1cb2",
  "revenue": 2490,
  "units": 12,
  "stars": 2,
  "best_streak": 5,
  "renown": 8,
  "walked": 2,
  "tips": 0,
  "grand_opening": true,
  "edge_pct": 54,
  "answered": true
 },
 "regulars": [
  {
   "persona": "folk:apprentice",
   "name": "Wren",
   "portrait": "folk/apprentice",
   "visits": 1,
   "units": 2,
   "standing": "warm",
   "last_day": 0,
   "last_good": "bread",
   "note": "They took two for a little less."
  },
  {
   "persona": "folk:docker",
   "name": "Big Osk",
   "portrait": "folk/docker",
   "visits": 1,
   "units": 2,
   "standing": "warm",
   "last_day": 0,
   "last_good": "bread",
   "note": "They took two for a little less."
  }
 ]
}
```

### GET /shop/front -> `rush` with both of the opening day's rushes used (`regulars` cut to 1)
```json
{
 "available": false,
 "reason": "You have had both rushes for today. A bell token rings an extra one.",
 "used_today": 2,
 "limit": 2,
 "free_left": 0,
 "needs_token": false,
 "tokens": {
  "held": 0,
  "cap": 3,
  "per_day": 2,
  "used_today": 0,
  "can_use": false,
  "waiting": []
 },
 "grand_opening": false,
 "encore": false,
 "open_session_id": null,
 "open_remaining_s": null,
 "last": {
  "session_id": "f3f4a9f5-b062-4385-845a-51a639726b7e",
  "revenue": 1663,
  "units": 8,
  "stars": 1,
  "best_streak": 3,
  "renown": 5,
  "walked": 3,
  "tips": 0,
  "grand_opening": false,
  "edge_pct": 54,
  "answered": true
 },
 "regulars": [
  {
   "persona": "folk:minstrel",
   "name": "Finch",
   "portrait": "folk/minstrel",
   "visits": 2,
   "units": 3,
   "standing": "fond",
   "last_day": 0,
   "last_good": "bread",
   "note": "You rang them up at the tag."
  }
 ]
}
```

### POST /shop/rush with nothing left -> 400
```json
{
 "detail": "You have had both rushes for today. A bell token rings an extra one."
}
```

### GET /shop/regulars (cut to 3)
```json
{
 "regulars": [
  {
   "persona": "folk:minstrel",
   "name": "Finch",
   "portrait": "folk/minstrel",
   "visits": 2,
   "units": 3,
   "standing": "fond",
   "last_day": 0,
   "last_good": "bread",
   "note": "You rang them up at the tag."
  },
  {
   "persona": "folk:docker",
   "name": "Big Osk",
   "portrait": "folk/docker",
   "visits": 2,
   "units": 3,
   "standing": "warm",
   "last_day": 0,
   "last_good": "bread",
   "note": "You settled after a haggle."
  },
  {
   "persona": "folk:thrifty",
   "name": "Old Fennick",
   "portrait": "folk/thrifty",
   "visits": 1,
   "units": 1,
   "standing": "warm",
   "last_day": 0,
   "last_good": "bread",
   "note": "You rang them up at the tag."
  }
 ],
 "tokens": {
  "held": 0,
  "cap": 3,
  "per_day": 2,
  "waiting": []
 }
}
```

### GET /shop/pays after two rushes (`yours` is from the data)
```json
{
 "goods": [
  {
   "good_id": "bread",
   "name": "Bread",
   "going": 177,
   "tag": 216,
   "on_shelf": 12,
   "held": 68,
   "suggest": 216,
   "can_pay_pct": 60,
   "tag_can_pay_pct": 60,
   "market": {
    "one": 173,
    "qty": 80,
    "filled": 80,
    "total": 6683,
    "unit": 84
   },
   "edge_pct": 25,
   "line": "The Market pays 173 for bread right now. About 6 in 10 of your walk-ins can pay 216: 25% more on every one you sell here."
  }
 ],
 "yours": {
  "rushes": 2,
  "units": 20,
  "took": 4153,
  "market_would_pay": 2700,
  "edge_pct": 54,
  "line": "Your last 20 units over the counter took 4153 coppers. The Market would have paid 2700 for them: the shop earned you 54% more."
 },
 "premium_note": "Walk-ins pay more than the Market because they want it now and from you. The Market takes any amount at once; the shop sells to the people who walk in."
}
```

### GET /shop/front -> `rush` three days on (a 3-day login streak left a token at the door; `regulars` cut to 1)
```json
{
 "available": true,
 "reason": null,
 "used_today": 0,
 "limit": 1,
 "free_left": 1,
 "needs_token": false,
 "tokens": {
  "held": 1,
  "cap": 3,
  "per_day": 2,
  "used_today": 0,
  "can_use": true,
  "waiting": [
   "streak"
  ]
 },
 "grand_opening": false,
 "encore": false,
 "open_session_id": null,
 "open_remaining_s": null,
 "last": null,
 "regulars": [
  {
   "persona": "folk:minstrel",
   "name": "Finch",
   "portrait": "folk/minstrel",
   "visits": 2,
   "units": 3,
   "standing": "fond",
   "last_day": 0,
   "last_good": "bread",
   "note": "You rang them up at the tag."
  }
 ]
}
```

### GET /shop/front -> `rush` once the free rush is used (`regulars` cut to 1)
```json
{
 "available": true,
 "reason": null,
 "used_today": 1,
 "limit": 1,
 "free_left": 0,
 "needs_token": true,
 "tokens": {
  "held": 2,
  "cap": 3,
  "per_day": 2,
  "used_today": 0,
  "can_use": true,
  "waiting": []
 },
 "grand_opening": false,
 "encore": false,
 "open_session_id": null,
 "open_remaining_s": null,
 "last": {
  "session_id": "b84ecfc8-b6fa-45ef-83a9-5b478802096d",
  "revenue": 1664,
  "units": 8,
  "stars": 1,
  "best_streak": 4,
  "renown": 5,
  "walked": 3,
  "tips": 0,
  "grand_opening": false,
  "edge_pct": 50,
  "answered": false
 },
 "regulars": [
  {
   "persona": "folk:minstrel",
   "name": "Finch",
   "portrait": "folk/minstrel",
   "visits": 3,
   "units": 4,
   "standing": "fond",
   "last_day": 3,
   "last_good": "bread",
   "note": "You settled after a haggle."
  }
 ]
}
```

### POST /shop/rush without `use_token` -> 400
```json
{
 "detail": "You have had your free rush for today. Ring a bell token to open again: you hold 2."
}
```

### POST /shop/rush {"use_token": true}
```json
{
 "session_id": "bb26c48c-47d7-4401-bda1-3f1c050529e1",
 "resumed": false,
 "duration_s": 60,
 "customers_total": 10,
 "elapsed_s": 0,
 "perks": {
  "walk_ins": 0,
  "patience": 0,
  "duration": 0,
  "tip_pct": 0,
  "streak_start": 3,
  "overnight_pct": 0,
  "charm": 0,
  "flush": 0,
  "stretch_pct": 0,
  "regulars": 0,
  "caravan": 0,
  "forecast": false
 },
 "grand_opening": false,
 "token_spent": true,
 "coach": null,
 "streak": 0,
 "stars": 0,
 "revenue": 0,
 "units": 0,
 "walked": 0,
 "shelves": [
  {
   "good_id": "bread",
   "price": 216,
   "qty": 20
  }
 ],
 "time_left_s": 60,
 "remaining_s": 59.99,
 "customer": "<PublicCustomer>",
 "tokens": {
  "held": 1,
  "cap": 3
 }
}
```

### GET /shop/front -> `rush` after two token rushes in one day (`regulars` cut to 1)
```json
{
 "available": false,
 "reason": "You have had your rush for today and rung two bell tokens. The rope rests until tomorrow.",
 "used_today": 3,
 "limit": 1,
 "free_left": 0,
 "needs_token": false,
 "tokens": {
  "held": 0,
  "cap": 3,
  "per_day": 2,
  "used_today": 2,
  "can_use": false,
  "waiting": []
 },
 "grand_opening": false,
 "encore": false,
 "open_session_id": null,
 "open_remaining_s": null,
 "last": {
  "session_id": "7291a6b1-a34e-413f-8eb9-a916eee1cdf3",
  "revenue": 2182,
  "units": 10,
  "stars": 2,
  "best_streak": 6,
  "renown": 8,
  "walked": 3,
  "tips": 0,
  "grand_opening": false,
  "edge_pct": 57,
  "answered": false
 },
 "regulars": [
  {
   "persona": "folk:minstrel",
   "name": "Finch",
   "portrait": "folk/minstrel",
   "visits": 4,
   "units": 5,
   "standing": "fond",
   "last_day": 3,
   "last_good": "bread",
   "note": "You rang them up at the tag."
  }
 ]
}
```

### POST /shop/rush {"use_token": true}, a third token the same day -> 400
```json
{
 "detail": "You have had your rush for today and rung two bell tokens. The rope rests until tomorrow."
}
```
