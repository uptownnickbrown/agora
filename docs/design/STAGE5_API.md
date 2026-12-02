# STAGE5_API: things to want, things to risk (server contract)

Owner: fix-economy. Covers STAGE5_SPEC sections A to D. Everything is ADDITIVE unless a line says CHANGED: old
fields keep their names and meanings. Nothing here is on the shared server (:8002) until it is restarted on this
code AND reseeded (there is a migration, `e7a3c5d9f1b4`), so read every new field as optional.

Every JSON block below was captured from the economy builder's own server (week-4 and week-6 seeded
worlds). Long lists are cut with `"... N more"`.

All routes are under `/worlds/{wid}`. Errors are the usual `400 {"detail": "<warm sentence>"}`.

What moved since the first draft of this file (if you built against it):
- Ring and prize rivals use the EXISTING rival row `{key, who, wants, tell, say}` (not `heat`).
- The prize cart has no `soon` / `gone`: `status` is `open` (not rung yet), `running`, `won` or `lost`.
- `customer.actions` on a rescuable walk is `["next", "lower"]` (the old first button stays first).
- Patience is still the client's timer; the server does not time a customer out.
- No seasonal works; late works get a scrap value and a `term` forecast instead.
- `me.patron` is on `GET /profile` (`patron`), Shop Row rows and `GET /shop/front` `owner.patron`. `/state` is
  the other server builder's file; it is asked for there.

---------------------------------------------------------------------------------------------------------------

## 1. Rent as a lease share (B1)

Rent at each close = a fixed part by front + a share of THAT DAY's shop takings (rush sales during the day plus
the overnight shoppers, at the price paid; tips and Shop Row sales to classmates are not counted).

| front | fixed | share |
|---|---|---|
| Humble Front `front_base` | 10 | 0% |
| Fine Front `front_fine` | 35 | 4% |
| Grand Front `front_grand` | 80 | 8% |

Never takes the purse below zero (`short`), skipped for a shuttered or never-opened shop, as before.

### `GET /dawn` -> `till` (CHANGED: `rent` has more keys; `levy` is new, see section 10)

```json
{
 "sales": [],
 "total": 0,
 "units": 0,
 "walked": 1,
 "turned_away": 0,
 "lost_to_rival": 0,
 "rush": {"total": 1507, "units": 7, "tips": 38},
 "levy": null,
 "rent": {
  "coins": 95,
  "due": 95,
  "front": "front_fine",
  "front_name": "Fine Front",
  "short": 0,
  "fixed": 35,
  "share_pct": 4,
  "takings": 1507,
  "share": 60,
  "line": "Rent: 35 + 4% of 1,507 = 95"
 }
}
```

`rent.line` is the sentence to print. With `share_pct` 0 it reads "Rent: 10".

### `GET /shop/front` -> `rent` (CHANGED: more keys; `per_day`, `front`, `starts` as before)

```json
{
 "per_day": 35,
 "front": "front_fine",
 "starts": "when the shop first has goods on a shelf",
 "fixed": 35,
 "share_pct": 4,
 "text": "35 a night, plus 4% of the day's takings",
 "last": {"day": 24, "coins": 95, "fixed": 35, "share": 60, "takings": 1507, "due": 95, "front": "front_fine"},
 "compare": [
  {
   "front": "front_base",
   "name": "Humble Front",
   "fixed": 10,
   "share_pct": 0,
   "text": "10 a night, whatever the day took",
   "owned": true,
   "current": false,
   "days": [
    {"day": 22, "takings": 1944, "rent": 10},
    {"day": 23, "takings": 1618, "rent": 10},
    {"day": 24, "takings": 1507, "rent": 10}
   ],
   "total": 30
  },
  {
   "front": "front_fine",
   "name": "Fine Front",
   "fixed": 35,
   "share_pct": 4,
   "text": "35 a night, plus 4% of the day's takings",
   "owned": true,
   "current": true,
   "days": [
    {"day": 22, "takings": 1944, "rent": 112},
    {"day": 23, "takings": 1618, "rent": 99},
    {"day": 24, "takings": 1507, "rent": 95}
   ],
   "total": 306
  },
  {
   "front": "front_grand",
   "name": "Grand Front",
   "fixed": 80,
   "share_pct": 8,
   "text": "80 a night, plus 8% of the day's takings",
   "owned": false,
   "current": false,
   "days": [
    {"day": 22, "takings": 1944, "rent": 235},
    {"day": 23, "takings": 1618, "rent": 209},
    {"day": 24, "takings": 1507, "rent": 200}
   ],
   "total": 644
  }
 ],
 "can_move": true
}
```

`compare[].days` are the player's last three CLOSED days (fewer early on) with what each front's rent would have
been on that day's real takings. `last` is null before the first rent night. `can_move` is true when the player
owns more than one front (the Humble Front is always owned).

### `GET /shop/kit` -> `fronts[]`, `rent`, `rent_terms`, `slots`, `perk_caps`, `kit_value`, `grades`

```json
{
 "fronts": [
  {
   "id": "front_base",
   "name": "Humble Front",
   "price": 0,
   "rank": "peddler",
   "rent": 10,
   "rent_share_pct": 0,
   "rent_text": "10 a night, whatever the day took",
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
   "price": 1800,
   "rank": "hawker",
   "rent": 35,
   "rent_share_pct": 4,
   "rent_text": "35 a night, plus 4% of the day's takings",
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
   "price": 7500,
   "rank": "shopkeeper",
   "rent": 80,
   "rent_share_pct": 8,
   "rent_text": "80 a night, plus 8% of the day's takings",
   "owned": false,
   "current": false,
   "locked": null,
   "affordable": true,
   "perk_text": "+2 dressing slots, +2 walk-ins",
   "blurb": "Carved stone and brass. The whole street looks up."
  }
 ],
 "rent": 35,
 "rent_terms": {"fixed": 35, "share_pct": 4, "text": "35 a night, plus 4% of the day's takings"},
 "slots": {
  "open": 8,
  "used": 7,
  "rank": 6,
  "front": 1,
  "bought": 1,
  "max": 10,
  "next_spot": {"n": 2, "price": 5000, "affordable": true, "short": 0}
 },
 "perk_caps": {
  "walk_ins": 10,
  "flush": 3,
  "regulars": 4,
  "caravan": 3,
  "patience": 10,
  "duration": 20,
  "stretch_pct": 8,
  "tip_pct": 31,
  "overnight_pct": 50,
  "charm": 10
 },
 "kit_value": {"spent": 21290, "full_gilded": 196000},
 "grades": {"window_box": 2, "lantern": 2, "bench": 1, "sign_plain": 2, "easel": 1, "sign_gilt": 1}
}
```

### `POST /shop/front/move {"id": "front_fine"}`

Trade down (or back up) to any front the player OWNS. Nothing is bought or refunded. Returns the kit view plus
`moved` and `from`:

```json
{
 "moved": "front_fine",
 "from": "front_grand",
 "front": "front_fine",
 "slots": {
  "open": 8,
  "used": 7,
  "rank": 6,
  "front": 1,
  "bought": 1,
  "max": 10,
  "next_spot": {"n": 2, "price": 5000, "affordable": true, "short": 0}
 },
 "rent": 35,
 "rent_terms": {"fixed": 35, "share_pct": 4, "text": "35 a night, plus 4% of the day's takings"}
}
```

400s: "Take a piece down first: the Fine Front has room for 5." / "You do not own the Grand Front yet." /
"Your shop is already under the Fine Front." The landlord bills a day at the grandest front the shop stood under
that day, so moving down just before the close saves nothing tonight.

---------------------------------------------------------------------------------------------------------------

## 2. Grades on kit pieces (B2)

Every piece FOR SALE can be raised twice: grade 0 Plain, 1 Fine (2 x list price), 2 Gilded (5 x list price). The
grade belongs to the piece and is kept when it is taken down or swapped. Earned pieces have `max_grade: 0`.

The piece's own perk grows to about 1.5x at Fine and 2x at Gilded, always by at least one a grade (`+1` goes
1, 2, 3; `+3` goes 3, 5, 6; `10 s` goes 10, 15, 20; `15%` goes 15, 23, 30). The bunting and the weather vane keep
their one-off perk and gain a small second one per grade (`grade_perk`).

### `GET /shop/kit` -> `pieces[]` (a piece before and after `POST /shop/kit/grade`)

```json
{
 "id": "basket",
 "name": "Wicker Bread Basket",
 "slot": "counter",
 "layer": "basket",
 "icon": null,
 "where": "counter",
 "place": null,
 "price": 90,
 "earned_by": null,
 "earn_hint": null,
 "rank": null,
 "perk": {"kind": "stretch_pct", "value": 3},
 "perk_text": "shoppers stretch 3% further",
 "base_perk": {"kind": "stretch_pct", "value": 2},
 "grade": 1,
 "grade_name": "Fine",
 "max_grade": 2,
 "grade_perk": null,
 "next_grade": {
  "grade": 2,
  "name": "Gilded",
  "price": 450,
  "affordable": true,
  "short": 0,
  "perk": {"kind": "stretch_pct", "value": 4},
  "perk_text": "shoppers stretch 4% further"
 },
 "grades": [
  {"grade": 0, "name": "Plain", "price": 90, "perk_text": "shoppers stretch 2% further"},
  {"grade": 1, "name": "Fine", "price": 180, "perk_text": "shoppers stretch 3% further"},
  "... 1 more"
 ],
 "blurb": "A heaped basket on the counter makes a firm price sound fair.",
 "owned": true,
 "equipped": false,
 "affordable": true,
 "locked": null
}
```

- CHANGED: `perk` and `perk_text` are the piece AT ITS CURRENT GRADE (identical to before at grade 0);
  `base_perk` is the plain piece.
- `next_grade` is null at Gilded, for earned pieces and for a piece not owned yet. `grades[]` is the whole ladder
  (grade 0's `price` is the list price).
- Draw a brass trim at grade 1, a gilt trim at grade 2, and a small mark on the ladder.

`grades: {piece_id: 1|2}` (owned pieces above Plain) rides beside `equipped` on the kit view, `GET /shop/front`
and every row of `GET /shops`, so a classmate's gilt trim shows on the Row. `kit_value.full_gilded` is the far end
of the ladder (the ten dearest pieces, bought and gilded).

### `POST /shop/kit/grade {"id": "basket"}` -> the kit view plus

```json
{
 "graded": "basket",
 "grade": 1,
 "grade_name": "Fine",
 "paid": 180,
 "coins": 52775,
 "grades": {"window_box": 2, "lantern": 2, "bench": 1, "sign_plain": 2, "basket": 1, "easel": 1, "sign_gilt": 1},
 "perks": {
  "walk_ins": 4,
  "patience": 0,
  "duration": 20,
  "tip_pct": 0,
  "streak_start": 3,
  "overnight_pct": 27,
  "charm": 6,
  "flush": 2,
  "stretch_pct": 6,
  "regulars": 0,
  "caravan": 0,
  "forecast": false
 }
}
```

400s: "You do not own that yet." / "That one is earned, and stays as it is." / "It is already gilded. There is no
finer." / the usual short-purse message. Event `kit_graded {id, name, grade, grade_name, price}`. Net worth counts
grades at cost.

### Perk caps (CHANGED numbers in `perk_caps`, see the kit block above)

Every cap is up by a quarter so the last grades still count. The rush seats up to 24 customers (was 18).

---------------------------------------------------------------------------------------------------------------

## 3. Spots for coins (B3)

Two extra dressing spots, 2,000 then 5,000, on top of rank and front, never past ten.

### `slots` on `GET /shop/kit` and `GET /shop/front` (CHANGED: more keys; `open`, `used` as before)

```json
{
 "open": 7,
 "used": 7,
 "rank": 5,
 "front": 1,
 "bought": 1,
 "max": 10,
 "next_spot": {"n": 2, "price": 5000, "affordable": false, "short": 4545}
}
```

`next_spot` is null when both are bought or the shop already has ten.

### `POST /shop/kit/spot` (no body) -> the kit view plus

```json
{
 "bought_spot": 2,
 "paid": 5000,
 "coins": 47775,
 "slots": {"open": 10, "used": 7, "rank": 6, "front": 2, "bought": 2, "max": 10, "next_spot": null}
}
```

400s: "Your shop has every spot the street allows." / short purse. Event `kit_bought {id: "spot_2", price, spot: true}`.

---------------------------------------------------------------------------------------------------------------

## 4. The Patrons' Wall (B4)

| tier id | fixture | price | renown |
|---|---|---|---|
| `lamp` | Street Lamp | 1,200 | 12 |
| `bench` | Bench | 2,500 | 25 |
| `well` | Well | 5,000 | 50 |
| `clock` | Market Clock | 9,000 | 90 |
| `statue` | Statue | 15,000 | 150 |
| `stone` | add to your stone: any multiple of 1,000 once the statue stands | 1,000 a step | 10 a step |

In order, one fixture at a time. Permanent, public, named after the shop as it was called that day. Renown is 1 per
100 coppers and scores nothing in the Market Wars. The largest total holds **First Patron** (a tie: whoever got
there first).

### `GET /patrons` (after a few endowments)

```json
{
 "tiers": [
  {
   "id": "lamp",
   "name": "Street Lamp",
   "price": 1200,
   "blurb": "A lamp on Shop Row with your shop's name on the post.",
   "renown": 12,
   "icon": "ui/icon_patron_lamp",
   "state": "owned"
  },
  {
   "id": "bench",
   "name": "Bench",
   "price": 2500,
   "blurb": "Somewhere for the town to sit, with a brass plate on the back.",
   "renown": 25,
   "icon": "ui/icon_patron_bench",
   "state": "owned"
  },
  {
   "id": "well",
   "name": "Well",
   "price": 5000,
   "blurb": "Clean water in the square, and your name cut into the rim.",
   "renown": 50,
   "icon": "ui/icon_patron_well",
   "state": "owned"
  },
  "... 2 more"
 ],
 "stone": {"step": 1000, "renown_per_step": 10, "open": true, "max_coins": 50000},
 "me": {
  "total": 35700,
  "rank": 1,
  "of": 5,
  "first_patron": true,
  "plaques": [
   {
    "id": "fd911f57-ac82-451d-bd4b-89a7c8f9dbfd",
    "tier": "lamp",
    "tier_name": "Street Lamp",
    "fixture": "The Oak Counter Street Lamp",
    "shop_name": "The Oak Counter",
    "name": "Maya T.",
    "portrait": "avatars/a12",
    "player_id": "a0439975-1807-41b1-beab-a4ba54f0a4b0",
    "coins": 1200,
    "day": 18,
    "me": true
   },
   {
    "id": "e0f7799c-1017-4b0d-adc5-16e278330c1a",
    "tier": "bench",
    "tier_name": "Bench",
    "fixture": "The Oak Counter Bench",
    "shop_name": "The Oak Counter",
    "name": "Maya T.",
    "portrait": "avatars/a12",
    "player_id": "a0439975-1807-41b1-beab-a4ba54f0a4b0",
    "coins": 2500,
    "day": 25,
    "me": true
   },
   {
    "id": "6f50445c-f39c-4c66-9022-3bc8178648ea",
    "tier": "well",
    "tier_name": "Well",
    "fixture": "The Oak Counter Well",
    "shop_name": "The Oak Counter",
    "name": "Maya T.",
    "portrait": "avatars/a12",
    "player_id": "a0439975-1807-41b1-beab-a4ba54f0a4b0",
    "coins": 5000,
    "day": 25,
    "me": true
   },
   "... 2 more"
  ],
  "best": {"tier": "statue", "fixture": "The Oak Counter Statue"},
  "next": {
   "tier": "stone",
   "name": "Add to your stone",
   "price": 1000,
   "renown": 10,
   "affordable": true,
   "short": 0,
   "step": 1000,
   "fixture": "The Oak Counter Statue"
  },
  "to_first": 0
 },
 "first_patron": {
  "player_id": "a0439975-1807-41b1-beab-a4ba54f0a4b0",
  "name": "Maya T.",
  "shop_name": "The Oak Counter",
  "portrait": "avatars/a12",
  "total": 35700,
  "since_day": 25
 },
 "wall": [
  {
   "id": "2d27c098-9195-4740-a76b-9f295be4d5c7",
   "tier": "statue",
   "tier_name": "Statue",
   "fixture": "The Oak Counter Statue",
   "shop_name": "The Oak Counter",
   "name": "Maya T.",
   "portrait": "avatars/a12",
   "player_id": "a0439975-1807-41b1-beab-a4ba54f0a4b0",
   "coins": 18000,
   "day": 25,
   "me": true
  },
  {
   "id": "ca07b601-32c5-4536-8252-e118c82effd1",
   "tier": "clock",
   "tier_name": "Market Clock",
   "fixture": "The Oak Counter Market Clock",
   "shop_name": "The Oak Counter",
   "name": "Maya T.",
   "portrait": "avatars/a12",
   "player_id": "a0439975-1807-41b1-beab-a4ba54f0a4b0",
   "coins": 9000,
   "day": 25,
   "me": true
  },
  {
   "id": "6f50445c-f39c-4c66-9022-3bc8178648ea",
   "tier": "well",
   "tier_name": "Well",
   "fixture": "The Oak Counter Well",
   "shop_name": "The Oak Counter",
   "name": "Maya T.",
   "portrait": "avatars/a12",
   "player_id": "a0439975-1807-41b1-beab-a4ba54f0a4b0",
   "coins": 5000,
   "day": 25,
   "me": true
  }
 ],
 "ranking": [
  {
   "rank": 1,
   "player_id": "a0439975-1807-41b1-beab-a4ba54f0a4b0",
   "name": "Maya T.",
   "shop_name": "The Oak Counter",
   "portrait": "avatars/a12",
   "house": {
    "id": "3a890218-fea3-43e1-b211-1d9a6cb09a36",
    "key": "lantern",
    "name": "House Lantern",
    "short": "Lantern",
    "color": "#D9A93F"
   },
   "total": 35700,
   "plaques": 5,
   "best": {"tier": "statue", "fixture": "The Oak Counter Statue"},
   "first_patron": true,
   "me": true
  },
  {
   "rank": 2,
   "player_id": "4049ce4b-0a16-4ec6-b38c-7d5014857e8e",
   "name": "Ethan L.",
   "shop_name": "Ethan's",
   "portrait": "avatars/a13",
   "house": {
    "id": "7dc5e590-7c67-4d5f-bdfc-22ae327427d8",
    "key": "anchor",
    "name": "House Anchor",
    "short": "Anchor",
    "color": "#4F7F9B"
   },
   "total": 1200,
   "plaques": 1,
   "best": {"tier": "lamp", "fixture": "Ethan's Street Lamp"},
   "first_patron": false,
   "me": false
  },
  {
   "rank": 3,
   "player_id": "f306618b-0873-4e53-9f95-8809776d068e",
   "name": "Grace C.",
   "shop_name": "The Wren & Wheel",
   "portrait": "avatars/a14",
   "house": {
    "id": "3a890218-fea3-43e1-b211-1d9a6cb09a36",
    "key": "lantern",
    "name": "House Lantern",
    "short": "Lantern",
    "color": "#D9A93F"
   },
   "total": 1200,
   "plaques": 1,
   "best": {"tier": "lamp", "fixture": "The Wren & Wheel Street Lamp"},
   "first_patron": false,
   "me": false
  }
 ],
 "pip": "A plaque buys no customers and no Wars points. It buys standing: your name on the town, for good."
}
```

- `tiers[].state`: `owned` | `next` | `later`. `me.next` is the one button; once the statue stands it is
  `{"tier": "stone", "name": "Add to your stone", "price": 1000, "step": 1000, ...}` and `stone.open` is true.
- `wall` is every plaque, newest first (stone coppers grow the statue's plaque). `ranking` is by `total`, top 50.
- `me.rank` is null and `me.best` null before the first endowment. `me.to_first` is the coppers it would take to
  hold the title (0 when you hold it or nobody does).
- `icon` slots (`ui/icon_patron_<tier>`) have no painted art yet: fall back to a brass plaque.
- Demo visitors are hidden from everyone but themselves. Names never include emails or grades.

### `POST /patrons/endow` body `{}` (the next fixture), `{"tier": "bench"}` or `{"coins": 3000}` (the stone)

```json
{
 "endowed": {
  "id": "e0f7799c-1017-4b0d-adc5-16e278330c1a",
  "tier": "bench",
  "tier_name": "Bench",
  "fixture": "The Oak Counter Bench",
  "coins": 2500,
  "day": 25
 },
 "paid": 2500,
 "coins": 45275,
 "renown_gained": 25,
 "renown": 1627,
 "rank": {
  "id": "merchant",
  "name": "Merchant",
  "index": 4,
  "floor": 1200,
  "next_at": 2400,
  "next": "Magnate",
  "to_next": 803,
  "progress": 0.3308,
  "slots": 6,
  "prestige": null
 },
 "rank_up": null,
 "prestige_up": null,
 "title": {
  "moved": true,
  "to": {"name": "Maya T.", "shop_name": "The Oak Counter"},
  "from": {"name": "Ethan L.", "shop_name": "Ethan's"},
  "line": "The Oak Counter is First Patron of Agora."
 },
 "patrons": "(the GET /patrons view, after)"
}
```

`title` is null when the title did not move. The stone:

```json
{
 "endowed": {
  "id": "2d27c098-9195-4740-a76b-9f295be4d5c7",
  "tier": "stone",
  "tier_name": "Stone",
  "fixture": "The Oak Counter Statue",
  "coins": 2000,
  "day": 25
 },
 "paid": 2000,
 "coins": 13275,
 "renown_gained": 20,
 "title": null
}
```

400s: "The bench comes after the street lamp. One fixture at a time." / "The stone comes with the statue. The
well is next." / "You have endowed every fixture. Add to your stone instead." / "The lamp already carries your
name." / the stone's step rule:

```json
{"detail": "Your stone grows in steps of 1,000 coppers, up to 50,000 at a time."}
```

Events `patron_endowed {tier, fixture, coins, total, renown, shop}`, `patron_title {to, shop, from, from_shop,
total}`. A Crier `news` post is written for a well or dearer and whenever the title moves. Honours: `patron` (first
plaque), `first_patron` (held the title).

### Where else it shows

- `GET /profile` -> `patron`; `GET /shop/front` -> `owner.patron`; every `GET /shops` row -> `patron` (or null):

```json
{
 "total": 35700,
 "plaques": 5,
 "first_patron": true,
 "best": {"tier": "statue", "fixture": "The Oak Counter Statue"}
}
```

- `GET /dawn` -> `patrons`: `{"news": [{"kind": "endowed"|"title", "tier", "fixture", "shop_name", "mine", "coins",
  "line": "The Golden Fleece endowed a well."}], "first_patron": {"name", "shop_name", "total", "mine"}}` or null
  when nothing happened on the wall yesterday.

---------------------------------------------------------------------------------------------------------------

## 5. The Auction Ring (C1)

Same cart routes. What changed:

- **Stake.** A cart is worth 20 to 35% of the ringer's average rush (today and the three days before), never under a
  floor by rank (100 / 150 / 200 / 300 / 450 / 700) and never fewer units than stage 4 dealt. `limits.max_units` is 60.
- **Rivals.** Every cart has two or three townsfolk rivals with hidden trigger prices at or past the going price,
  none in the first six seconds, and between them appetite for the whole cart. They are rows in `rivals[]` in the
  existing shape, beside any lane order in reach. Waiting can lose all of it.
- **Clock.** The walk from the opening price to the host's hidden limit takes 15 to 25 seconds.
- **Rare carts.** From Merchant, a bell may bring medicine, tapestries, tools or glowdye: `rare: true`.
- **Stars** only for beating a rival to it or beating the Market: `reveal.beat_rival`, `reveal.beat_market`.

### `GET /ring` -> new `stake` (the lobby's preview), `offers.buy[].rare`, `prize`

```json
{
 "stake": {
  "avg_rush": 874,
  "floor": 200,
  "lo": 200,
  "hi": 306,
  "line": "Your next cart will be worth about 200 to 306 coppers."
 },
 "bells": {"per_day": 3, "used": 0, "left": 3, "more": {"rank": "Trader", "at_renown": 600, "bells": 4}},
 "limits": {"max_units": 60, "one_cart_at_a_time": true, "one_direction_per_good": true},
 "offers_buy": [
  {"good_id": "cloth", "name": "Cloth", "going": 68, "held": 0, "why": "need", "rare": false},
  {"good_id": "flour", "name": "Flour", "going": 129, "held": 0, "why": "need", "rare": false},
  {"good_id": "iron", "name": "Iron", "going": 104, "held": 0, "why": "need", "rare": false}
 ]
}
```

### The cart (`POST /ring/carts`, the tick, grab and sell responses): new `stake`, `rare`, `rivals_total`, `clock.total_ms`

```json
{
 "id": "00d76b70-e382-4070-baac-197b2c62b75f",
 "kind": "buy",
 "day": 25,
 "bell": 1,
 "good_id": "flour",
 "good_name": "Flour",
 "host": {"id": "caravan:tam", "name": "Old Tam", "kind": "caravan", "portrait": "npc/caravan_tam"},
 "status": "open",
 "phase": "run",
 "units": 3,
 "left": 3,
 "going": 129,
 "price": 147,
 "clock": {
  "now_ms": 1796185571149,
  "started_ms": 1796185571149,
  "elapsed_ms": 0,
  "dir": -1,
  "open": 147,
  "end": 103,
  "step": 1,
  "step_ms": 541,
  "dial_steps": 44,
  "k": 0,
  "next_step_in_ms": 541,
  "last_call_ms": 2000,
  "last_call_left_ms": null,
  "behind": 0,
  "total_ms": 23804
 },
 "takers": [],
 "mine": {"qty": 0, "coins": 0},
 "rivals": [
  {
   "key": "d127857e94",
   "who": {"name": "Meera Swift", "kind": "townsfolk", "portrait": "folk/mother"},
   "wants": 1,
   "tell": 0,
   "say": null
  },
  {
   "key": "23b7e247ac",
   "who": {"name": "Big Osk", "kind": "townsfolk", "portrait": "folk/docker"},
   "wants": 1,
   "tell": 0,
   "say": null
  },
  {
   "key": "f328cee803",
   "who": {"name": "Master Tock", "kind": "townsfolk", "portrait": "folk/clockmaker"},
   "wants": 1,
   "tell": 0,
   "say": null
  },
  {
   "key": "90cd39a327",
   "who": {"name": "Mother Brioche", "kind": "townsfolk", "portrait": "folk/baker"},
   "wants": 1,
   "tell": 0,
   "say": null
  }
 ],
 "host_tell": null,
 "can": {"max_qty": 3, "why_not": null},
 "market": {"best": 129, "units": 3, "total": 420},
 "reveal": null,
 "stake": {
  "value": 387,
  "avg_rush": 874,
  "share_pct": 44,
  "dealt_pct": 27,
  "floor": 200,
  "line": "A cart worth about 387 coppers: 44% of what one of your rushes takes."
 },
 "rare": false,
 "rivals_total": 4
}
```

`stake.share_pct` is what the cart IS against the ringer's average rush (null with no rush yet); `dealt_pct` the
20 to 35 it was dealt at before the floor and the stage-4 minimum lot. `clock.total_ms` is the whole dial; the
host's limit is somewhere before its end.

### Grabbed as the first rival warmed up (`POST /ring/carts/{id}/grab`)

```json
{
 "ok": true,
 "price": 21,
 "qty": 15,
 "coins_delta": -315,
 "saved": 25,
 "reveal": {
  "reason": "sold_out",
  "verdict": "steel",
  "limit": 16,
  "stars": 3,
  "renown": 7,
  "rank_up": null,
  "last_price": 21,
  "ref": {
   "kind": "rival",
   "price": 20,
   "who": {"name": "Mother Brioche", "kind": "townsfolk", "portrait": "folk/baker"}
  },
  "margin": 1,
  "could_have": 21,
  "next_rival": {"who": {"name": "Mother Brioche", "kind": "townsfolk", "portrait": "folk/baker"}, "price": 20},
  "unsold": 0,
  "saved": 25,
  "nerve": 3,
  "verdict_line": null,
  "rivals": 1,
  "beat_rival": true,
  "beat_market": true,
  "town_rivals": [
   {
    "who": {"name": "Kit Tolley", "kind": "townsfolk", "portrait": "folk/stable_lad"},
    "price": 18,
    "wanted": 9,
    "took": 0
   },
   {
    "who": {"name": "Master Thrum", "kind": "townsfolk", "portrait": "folk/weaver"},
    "price": 18,
    "wanted": 5,
    "took": 0
   },
   "... 1 more"
  ]
 }
}
```

### Left alone: the townsfolk took the lot

```json
{
 "status": "done",
 "left": 0,
 "takers": [
  {
   "step": 29,
   "t_ms": 15689,
   "price": 118,
   "qty": 1,
   "who": {"name": "Meera Swift", "kind": "townsfolk", "portrait": "folk/mother"},
   "mine": false,
   "rival": true
  },
  {
   "step": 30,
   "t_ms": 16230,
   "price": 117,
   "qty": 1,
   "who": {"name": "Big Osk", "kind": "townsfolk", "portrait": "folk/docker"},
   "mine": false,
   "rival": true
  },
  {
   "step": 30,
   "t_ms": 16230,
   "price": 117,
   "qty": 1,
   "who": {"name": "Master Tock", "kind": "townsfolk", "portrait": "folk/clockmaker"},
   "mine": false,
   "rival": true
  }
 ],
 "mine": {"qty": 0, "coins": 0},
 "reveal": {
  "reason": "sold_out",
  "verdict": "snatched",
  "limit": 112,
  "stars": 0,
  "renown": 0,
  "rank_up": null,
  "last_price": null,
  "ref": null,
  "margin": null,
  "could_have": 118,
  "next_rival": {"who": {"name": "Mother Brioche", "kind": "townsfolk", "portrait": "folk/baker"}, "price": 114},
  "unsold": 0,
  "saved": null,
  "nerve": 0,
  "verdict_line": null,
  "rivals": 4,
  "beat_rival": false,
  "beat_market": false,
  "town_rivals": [
   {
    "who": {"name": "Meera Swift", "kind": "townsfolk", "portrait": "folk/mother"},
    "price": 118,
    "wanted": 1,
    "took": 1
   },
   {
    "who": {"name": "Big Osk", "kind": "townsfolk", "portrait": "folk/docker"},
    "price": 117,
    "wanted": 1,
    "took": 1
   },
   {
    "who": {"name": "Master Tock", "kind": "townsfolk", "portrait": "folk/clockmaker"},
    "price": 117,
    "wanted": 1,
    "took": 1
   }
  ]
 }
}
```

Takers that were townsfolk rivals carry `"rival": true`. `reveal.town_rivals` shows every hidden price once the
cart is over.

### The weekly prize cart

One kit piece at Fine grade a week (week 2 lantern, 3 cat, 4 olive tree, 5 gilt sign, 6 fountain), and in week 7
the Ringmaster's Bell (`bell_ring`, an earned keepsake: +1 caravan trader). A merchant who owns the piece Plain is
offered the grade alone (`worth` is then 2 x list); one who has it Fine already is offered another piece. The Crier
announces it on the last night of the week before. One go a week; it costs no bell.

`GET /ring` -> `prize` before the bell:

```json
{
 "week": 4,
 "status": "open",
 "kind": "piece",
 "piece": {
  "id": "olive_tree",
  "name": "Olive Tree",
  "grade": 1,
  "grade_name": "Fine",
  "icon": null,
  "layer": "olive_tree",
  "slot": "corner",
  "where": "front",
  "perk_text": "happy customers tip 12%",
  "blurb": "Cheerful customers leave a little extra."
 },
 "worth": 3000,
 "open_price": 3600,
 "line": "This week's prize cart: a Fine Olive Tree. The price falls until somebody takes it.",
 "mine": null
}
```

`POST /ring/prize` -> the cart on the clock (a second call returns the same cart):

```json
{
 "id": "ec29d472-9b34-44c4-aa1f-754b368876b9",
 "kind": "prize",
 "week": 4,
 "status": "open",
 "piece": {
  "id": "olive_tree",
  "name": "Olive Tree",
  "grade": 1,
  "grade_name": "Fine",
  "icon": null,
  "layer": "olive_tree",
  "slot": "corner",
  "where": "front",
  "perk_text": "happy customers tip 12%",
  "blurb": "Cheerful customers leave a little extra."
 },
 "worth": 3000,
 "open_price": 3600,
 "step": 64,
 "step_ms": 651,
 "started_ms": 1796185338171,
 "now_ms": 1796185338171,
 "price_now": 3600,
 "next_step_in_ms": 651,
 "rivals": [
  {
   "key": "12c8f5a299",
   "who": {"name": "Professor Inkwell", "kind": "townsfolk", "portrait": "folk/scholar"},
   "wants": 1,
   "tell": 0,
   "say": null
  },
  {
   "key": "042c04ef10",
   "who": {"name": "Master Tock", "kind": "townsfolk", "portrait": "folk/clockmaker"},
   "wants": 1,
   "tell": 0,
   "say": null
  }
 ],
 "rivals_total": 2,
 "can_afford": true,
 "coins": 12240,
 "paid": null,
 "stars": 0,
 "renown": 0,
 "reveal": null,
 "taken_by": null
}
```

`GET /ring/prize/{cart_id}` (pure read, same shape). `POST /ring/prize/{cart_id}/grab {"price": 2832}` pays the
price on the SERVER's clock (`price` is the price on the screen; a higher server price answers
`{"won": false, "reason": "stale_price", "price": N}`):

```json
{
 "won": true,
 "paid": 2832,
 "coins": 9408,
 "piece": {
  "id": "olive_tree",
  "name": "Olive Tree",
  "grade": 1,
  "grade_name": "Fine",
  "icon": null,
  "layer": "olive_tree",
  "slot": "corner",
  "where": "front",
  "perk_text": "happy customers tip 12%",
  "blurb": "Cheerful customers leave a little extra."
 },
 "equipped": true,
 "reveal": {
  "worth": 3000,
  "floor": 1674,
  "rivals": [
   {"who": {"name": "Professor Inkwell", "kind": "townsfolk", "portrait": "folk/scholar"}, "price": 2448},
   {"who": {"name": "Master Tock", "kind": "townsfolk", "portrait": "folk/clockmaker"}, "price": 1872}
  ],
  "taken_by": null,
  "saved": 168,
  "verdict": "beat_rival",
  "verdict_line": "You took it 384 coppers before Professor Inkwell would have, and 168 under the Boutique."
 },
 "stars": 1,
 "renown": 2,
 "rank_up": null
}
```

When a rival's price came up first the cart reads `status: "lost"` from the clock alone, with `taken_by` and
`reveal` on the view; a grab then answers `{"won": false, "reason": "rival", "taken_by": {"who": {...},
"price": N}, "reveal": {...}}`. Paying over `worth` is allowed and earns no stars (`verdict: "over_worth"`).
`GET /ring` -> `prize.status` is then `won` or `lost` and `prize.mine` is the cart. 400s: "You have had your go at
this week's prize cart. Another rolls in next week." / "The prize stands at 3,420 coppers and your purse holds
1,200. It is still falling." Events `ring_prize_bell`, `ring_prize_won`, `ring_prize_lost`.

---------------------------------------------------------------------------------------------------------------

## 6. The Caravan (C2)

Same haggle routes and shapes. What changed:

- A buying visitor favours what the merchant's own chain makes; a selling visitor brings what that chain is made
  from. `in_chain` says so.
- The lot is worth the larger of the stage-4 purse rule and 20 to 35% of the merchant's average rush (and may then
  run past 20 units, to 60). New `stake: {value, avg_rush, share_pct|null}`.
- The reference is TODAY's price inside the town band, never yesterday's close: `market_ref` (same number as `going`).
- `reveal.room_left`: coppers a unit the visitor would still have moved past the price struck.

```json
{
 "side": "npc_buys",
 "good": "iron",
 "qty": 7,
 "going": 104,
 "market_ref": 104,
 "stake": {"value": 728, "avg_rush": 1689, "share_pct": 43},
 "in_chain": false,
 "their_offer": 88,
 "suggested_ask": 140,
 "waiting": true,
 "grand_order": null
}
```

### The weekly grand order: `grand_order` on every haggle payload (null when there is none)

From week 2, once a week, on a day of the week dealt per merchant; due by the NEXT day's close. Worth 1 to 1.5
average rushes (floors by rank), 6 to 40 units of one of the two dearest goods the merchant makes, at 18 to 32%
over today's price. `status`: `offered` (not stored yet: `id` null) -> `accepted` -> `filled` | `missed`; or
`declined`.

```json
{
 "id": null,
 "status": "offered",
 "week": 6,
 "visitor": {"id": "caravan:vex", "name": "Grandmother Vex", "portrait": "npc/caravan_vex"},
 "good_id": "iron",
 "name": "Iron",
 "qty": 11,
 "unit": 137,
 "total": 1507,
 "market_unit": 104,
 "premium_pct": 32,
 "offered_day": 38,
 "deadline_day": 39,
 "days_left": 0,
 "closes": "tonight's close",
 "held": 1,
 "can_deliver": false,
 "line": "Grandmother Vex wants 11 iron by tonight's close, at 137 each: 1,507 coppers for the lot."
}
```

- `POST /haggle/order/accept` -> `{"grand_order": {... "status": "accepted", "id": "..."}}`. No coppers move.
- `POST /haggle/order/decline` -> `{"grand_order": {... "status": "declined"}}`.
- `POST /haggle/order/deliver` -> the whole lot leaves the PACK (shelf stock does not count) and is paid:

```json
{
 "grand_order": {
  "id": "39e77f9c-0176-40cf-84b0-43473428b491",
  "status": "filled",
  "week": 6,
  "visitor": {"id": "caravan:vex", "name": "Grandmother Vex", "portrait": "npc/caravan_vex"},
  "good_id": "iron",
  "name": "Iron",
  "qty": 11,
  "unit": 137,
  "total": 1507,
  "market_unit": 104,
  "premium_pct": 32,
  "offered_day": 38,
  "deadline_day": 39,
  "days_left": 0,
  "closes": null,
  "held": 1,
  "can_deliver": false,
  "line": "Grandmother Vex took all 11 iron and paid 1,507 coppers. The wagons are loaded."
 },
 "paid": 1507,
 "coins": 2461,
 "renown_gained": 10,
 "rank_up": null
}
```

Short of the lot:

```json
{
 "detail": "Grandmother Vex wants all 11 at once. You hold 1 iron in your pack (what is on your shelf does not count: take it down first)."
}
```

Not delivered by the close of `deadline_day`: `missed`, nothing charged. `GET /dawn` -> `caravan_order` carries the
same object when one is offered or accepted today, or was missed last night.

---------------------------------------------------------------------------------------------------------------

## 7. Consignment crates, and a token at the cap (B5)

### `GET /shop/front` -> `rush.consignment` (CHANGED: bare shelves with a usable token are now `available`)

```json
{
 "available": true,
 "reason": null,
 "needs_token": true,
 "free_left": 1,
 "consignment": {
  "supplier": {"id": "caravan:mirela", "name": "Mirela", "portrait": "npc/caravan_mirela"},
  "good_id": "garments",
  "name": "Garments",
  "qty": 9,
  "wholesale": 134,
  "suggest_tag": 194,
  "tag": 194,
  "owed_if_all_sell": 1206,
  "line": "Mirela will leave a crate of 9 garments at 134 each. Sell what you can; the rest goes back."
 },
 "tokens": {"held": 3, "cap": 3, "per_day": 2, "used_today": 0, "can_use": true, "waiting": []},
 "grand_opening": false
}
```

`consignment` is null whenever the shelves have stock, no token can be rung, or no supplier has a crate.
Wholesale is a fifth under today's going price; `suggest_tag` is the shelf's own recommendation.

### `POST /shop/rush {"use_token": true, "consign": true}`

Spends one token (never the day's free rush), puts the crate on that good's shelf at `tag` and starts the rush.
The shelf cannot be taken down until the rush is over. The usual start payload plus `consignment`:

```json
{
 "session_id": "e09ff563-47ea-4b69-bee1-0c7a07078b55",
 "resumed": false,
 "duration_s": 60,
 "customers_total": 14,
 "elapsed_s": 0,
 "grand_opening": false,
 "token_spent": true,
 "coach": null,
 "closing_customers": 0,
 "pace_s": 3.86,
 "consignment": {
  "supplier": {"id": "caravan:mirela", "name": "Mirela", "portrait": "npc/caravan_mirela"},
  "good_id": "garments",
  "name": "Garments",
  "qty": 9,
  "wholesale": 134,
  "suggest_tag": 194,
  "tag": 194,
  "owed_if_all_sell": 1206,
  "line": "Mirela will leave a crate of 9 garments at 134 each. Sell what you can; the rest goes back."
 },
 "streak": 0,
 "stars": 0,
 "revenue": 0,
 "units": 0,
 "walked": 0,
 "shelves": [{"good_id": "garments", "price": 194, "qty": 9}],
 "time_left_s": 60,
 "remaining_s": 59.98,
 "tokens": {"held": 2, "cap": 3}
}
```

At the end of that rush the reveal settles it: unsold units go back, the supplier is paid wholesale for the rest
from the till (`short` when the purse cannot cover it), and `kept` is what the counter took less what is owed:

```json
{
 "revenue": 1705,
 "units": 9,
 "walked": 1,
 "consignment": {
  "supplier": {"id": "caravan:mirela", "name": "Mirela", "portrait": "npc/caravan_mirela"},
  "good_id": "garments",
  "name": "Garments",
  "qty": 9,
  "wholesale": 134,
  "suggest_tag": 194,
  "tag": 194,
  "owed_if_all_sell": 1206,
  "line": "9 sold. Mirela took 1,206 for them. You kept 499.",
  "sold": 9,
  "returned": 0,
  "owed": 1206,
  "paid": 1206,
  "short": 0,
  "kept": 499
 },
 "levy": null,
 "void": false,
 "void_line": null,
 "closing_customers": 0,
 "curves_suggest_next": {
  "garments": {
   "tag": 194,
   "can_pay_pct": 60,
   "why": "most",
   "qty": 17,
   "crowd": 12,
   "line": "About 6 in 10 walk-ins can pay 194."
  }
 }
}
```

A consignment rush left open is settled by the daily close before the overnight shoppers arrive. Events
`consignment_left`, `consignment_settled`.

### A token at the cap

A token that will not fit on a full rope becomes 5 effort (up to the effort cap) or 5 renown. Wherever a grant is
reported it may carry `"converted": {"kind": "effort"|"renown"|"both", "amount": 5, "effort": 5, "renown": 0,
"line": "Your rope is full, so the token became 5 effort."}`. Event `bell_token_converted`.

---------------------------------------------------------------------------------------------------------------

## 8. The errand chest is a choice (B6)

### `GET /errands` -> `chest.offer` (null once a crate has been opened)

```json
{
 "claimable": false,
 "claimed": false,
 "crates": 3,
 "bonus_renown": 5,
 "picked": null,
 "reward": null,
 "reveal": null,
 "offer": [
  {"crate": 0, "kind": "effort", "label": "A hot supper and a rest", "icon": "ui/effort_token"},
  {"crate": 1, "kind": "renown", "label": "A good word in the Guild", "icon": "ui/icon_star"},
  "... 1 more"
 ]
}
```

Three DIFFERENT kinds, one always `coins`, the others from `effort`, `renown`, `stock` (a good this merchant's
specialty makes: `label` "A crate of bread", `icon` `goods/bread`, `good_id`), `fish`, `kit` ("Something for the
shop"). No amount is on a label.

### `POST /errands/claim {"crate": 1}` -> `reward`, `crates[]` and `chest.reveal[]` (CHANGED: more kinds)

The three crates as `errands.fill` sized them for students of the seeded week-6 world (one of each kind; after a
claim the picked one also carries `gained`, and a kit piece `piece.equipped`):

```json
[
 {"kind": "coins", "amount": 435, "label": "435 coppers"},
 {"kind": "renown", "amount": 15, "label": "+15 renown"},
 {"kind": "fish", "amount": 4, "good_id": "fish", "label": "4 fish"},
 {"kind": "effort", "amount": 6, "label": "+6 effort"},
 {"kind": "stock", "amount": 1, "good_id": "tools", "worth": 284, "label": "One lot of tools"},
 {
  "kind": "kit",
  "amount": 1,
  "piece": {"id": "cat", "name": "Biscuit the Shop Cat"},
  "worth": 720,
  "label": "Biscuit the Shop Cat"
 }
]
```
The coin crate is about a quarter of the merchant's average rush (the old week-scaled amount is its floor); a
stock crate about a fifth of one at today's price (1 to 24 units); effort is 6, 8 or 10; fish 3 to 5.

---------------------------------------------------------------------------------------------------------------

## 9. Seconds that count (B7)

- Every +5 seconds of clock perk also brings one closing-time customer, seated last (the queue holds up to 24).
  `perk_text` says so: "+10 seconds on the rush clock, and 2 closing-time customers".
- Start payload: `closing_customers`, `pace_s` (0.9 x the clock over the queue). Customer: `closing: true` on
  those, and `arrive_s` (i x `pace_s`) for a client that wants to spread arrivals over the clock. The server never
  makes anyone wait: acting sooner is always accepted.
- Patience (`patience_s`) is still the client's timer.

---------------------------------------------------------------------------------------------------------------

## 10. Fresh faces and first minutes (D)

The customer payload, with every new key (`hold_clock`, `closing`, `arrive_s`, `relowered`, `opening.noticed`):

```json
{
 "i": 0,
 "name": "Mother Brioche",
 "portrait": "folk/baker",
 "type": "regular",
 "type_label": "Regular",
 "returning": true,
 "regular": {"visits": 2, "standing": "warm", "note": "They got a bargain and knew it."},
 "good_id": "garments",
 "qty": 1,
 "patience_s": 23,
 "hold_clock": false,
 "closing": false,
 "arrive_s": 0.0,
 "relowered": false,
 "friend": false,
 "tag": 194,
 "opening": {
  "kind": "buy",
  "line": "You were fair with me last time, so here I am again.",
  "mood": "steal",
  "push": {"nudge": 206, "bold": 229, "max": 291},
  "noticed": null
 },
 "tells": [
  {"id": "regular_warm", "about": "memory", "text": "Visit 3. Last time: They got a bargain and knew it."},
  {"id": "no_glance", "about": "purse", "text": "Did not so much as glance at the tag."},
  "... 1 more"
 ],
 "coach": null,
 "actions": ["ring", "push", "... 1 more"]
}
```

- **Eight new townsfolk** are dealt as customers: `folk:beekeeper` Auntie Clover, `folk:lamplighter` Old Wick,
  `folk:mother` Meera Swift, `folk:painter` Lin Ochre, `folk:stable_lad` Kit Tolley, `folk:ratcatcher` Ferris
  Nip, `folk:clockmaker` Master Tock, `folk:dandy` Sir Percival Fopp (portraits `folk/<name>`). No face twice in
  one rush. They also stand in as Ring rivals.
- **`opening.noticed`**: null, or `name` | `piece` | `front` | `grade` | `plaque` on one customer a rush; the
  remark is `opening.line`.
- **Purse character.** A named face keeps one purse character per good from day to day. New purse-tell ids so
  the chip never contradicts the hands: `purse_deeper_than_it_looks` and `eyeing_dear_shelf` (a Penny-pincher with
  plenty / deep room), `light_pocket` (a Big spender with a tight one).
- **`hold_clock`** is true on the three coached customers of a grand opening. While one is on the counter the
  server's clock stands still (up to 120 s each); `time_left_s` / `remaining_s` already have the held time added
  back, so freeze the countdown while it is true. A grand opening that runs out its clock with nobody served is
  VOID: `reveal.void: true`, `reveal.void_line`, no question, `rush.last.void`, and `rush.grand_opening` stays true.
  A shop with regulars in its book (seeded mid-course, the demo visitor, a dev preset) is never offered a grand
  opening. The grand opening's question is `shape: "counter_recall"` (who paid, who would not).
- **The rescue.** On a `walk` that is not a bare shelf, `actions` is `["next", "lower"]` and
  `opening.lower: {"suggest": N, "min": 1}`. `POST /shop/rush/act {session_id, i, action: "lower", price}` saves
  the new tag on that shelf and returns the SAME customer re-decided (`result: null`, `relowered: true`); once per
  customer:

```json
{
 "result": null,
 "revenue": 441,
 "units": 7,
 "shelves": [{"good_id": "lumber", "price": 56, "qty": 9}],
 "time_left_s": 75,
 "remaining_s": 74.91,
 "customer": {
  "i": 6,
  "name": "Father Quill",
  "portrait": "folk/monk",
  "type": "thrifty",
  "type_label": "Penny-pincher",
  "returning": false,
  "regular": null,
  "good_id": "lumber",
  "qty": 1,
  "patience_s": 22,
  "hold_clock": false,
  "closing": false,
  "arrive_s": 21.3,
  "relowered": true,
  "friend": false,
  "tag": 56,
  "opening": {"kind": "walk", "line": "56?! I would sooner eat the sign. Good day.", "mood": null, "noticed": null},
  "tells": [],
  "coach": null,
  "actions": ["next"]
 },
 "done": false,
 "reason": null,
 "relowered": true
}
```

- **One tag recommendation per shelf**, from one function, for the units on the shelf. `GET /shop/front`
  `shelves[].suggest` and `stockable[].suggest` (there `qty` is capped at what is held):

```json
{
 "shelves": [
  {
   "good_id": "bread",
   "price": 293,
   "qty": 0,
   "suggest": {
    "tag": 266,
    "can_pay_pct": 60,
    "why": "most",
    "qty": 15,
    "crowd": 11,
    "line": "About 6 in 10 walk-ins can pay 266."
   }
  },
  {
   "good_id": "flour",
   "price": 171,
   "qty": 6,
   "suggest": {
    "tag": 203,
    "can_pay_pct": 32,
    "why": "scarce",
    "qty": 26,
    "crowd": 19,
    "line": "Only 6 out for about 19 who will want flour: you can ask 203."
   }
  }
 ],
 "stockable": [
  {
   "good_id": "flour",
   "name": "Flour",
   "held": 1,
   "going": 129,
   "suggest": {
    "tag": 203,
    "can_pay_pct": 32,
    "why": "scarce",
    "qty": 1,
    "crowd": 19,
    "line": "Only 6 out for about 19 who will want flour: you can ask 203."
   }
  },
  {
   "good_id": "grain",
   "name": "Grain",
   "held": 1,
   "going": 20,
   "suggest": {
    "tag": 26,
    "can_pay_pct": 60,
    "why": "most",
    "qty": 1,
    "crowd": 14,
    "line": "About 6 in 10 walk-ins can pay 26."
   }
  }
 ]
}
```

  `why` is `most` (the dearest tag about six walk-ins in ten can pay) or `scarce` (fewer units out than people who
  will want them, so the tag climbs). `qty` is about one rush's worth of the good for this shop: use it as the
  stock sheet's default instead of the whole pack. `GET /shop/pays` `goods[].suggest` is the same integer, with
  `suggest_why`, `suggest_line`, `suggest_qty`; the reveal's `curves[good].suggest_next` is the same object.

```json
[
 {
  "good_id": "bread",
  "name": "Bread",
  "going": 218,
  "tag": 293,
  "on_shelf": 0,
  "held": 0,
  "suggest": 266,
  "suggest_why": "most",
  "suggest_line": "About 6 in 10 walk-ins can pay 266.",
  "suggest_qty": 16,
  "can_pay_pct": 60,
  "tag_can_pay_pct": 50,
  "market": {"one": 194, "qty": 1, "filled": 1, "total": 194, "unit": 194},
  "edge_pct": 37,
  "line": "The Market pays 194 for bread right now. About 6 in 10 of your walk-ins can pay 266: 37% more on every one you sell here."
 }
]
```

- **The levy.** A per-unit tax on a good is now paid on counter, overnight and Shop Row sales. `result.levy` on
  each sale is `{"per_unit": 23, "coins": 46}` or null; `reveal.levy` is `{"coins": 391, "per_unit": {"garments":
  23}, "line": "391 coppers of these sales went to the Crown's levy."}` or null; `GET /dawn` `till.levy` is
  `{"coins": <overnight>, "rush": <yesterday's rush>}` or null. `result.coins`, `revenue` and `till.total` stay what
  customers paid; the purse rises by that less the levy. `shop_sale` events carry `tax`, `levy`, `tax_per_unit`.
- **Pip's question.** The surplus question ("a lower tag would sell more of it") is asked only when somebody who
  came was priced out. Stock left over although everyone could pay is asked as `shape: "few_buyers"`.
- A customer is never shown wanting more units than the shelf holds (`qty` is capped at the shelf).

A sale, for reference (`result.levy` null on an untaxed good):

```json
{
 "result": {
  "sold": true,
  "qty": 1,
  "price": 63,
  "coins": 63,
  "mood": "steal",
  "line": "Bargain of the week!",
  "tip": 0,
  "star": false,
  "push": null,
  "asked": null,
  "extra": 0,
  "upsell": null,
  "streak_broken": false,
  "levy": null
 },
 "revenue": 63,
 "time_left_s": 75
}
```

---------------------------------------------------------------------------------------------------------------

## 11. Late-term works (B8)

- The close runs works in chain order (raw works, then what is made from them; ties in build order).
- At the final bell (the close of day 48) every works pays its owner 30% of what its tiers cost. Event
  `works_scrapped {kind, tier, coins, pct}`.
- `GET /state` -> `world.term` (two works shown here; every works unlocked this week is in `works`, one row a tier,
  at anchor prices; `returns` counts the nights left plus the scrap this tier adds):

```json
{
 "term": {
  "last_day": 48,
  "nights_left": 24,
  "scrap_pct": 30,
  "works": {
   "farm": [
    {
     "nights_left": 24,
     "cost": 450,
     "net_a_night": 84,
     "returns": 2151,
     "scrap": 135,
     "pays_back": true,
     "line": "24 nights left: about 2,151 back on 450, 135 of it scrap at the final bell."
    },
    {
     "nights_left": 24,
     "cost": 1100,
     "net_a_night": 120,
     "returns": 3210,
     "scrap": 330,
     "pays_back": true,
     "line": "24 nights left: about 3,210 back on 1,100, 330 of it scrap at the final bell."
    },
    {
     "nights_left": 24,
     "cost": 2100,
     "net_a_night": 148,
     "returns": 4182,
     "scrap": 630,
     "pays_back": true,
     "line": "24 nights left: about 4,182 back on 2,100, 630 of it scrap at the final bell."
    }
   ],
   "pasture": [
    {
     "nights_left": 24,
     "cost": 450,
     "net_a_night": 84,
     "returns": 2151,
     "scrap": 135,
     "pays_back": true,
     "line": "24 nights left: about 2,151 back on 450, 135 of it scrap at the final bell."
    },
    {
     "nights_left": 24,
     "cost": 1100,
     "net_a_night": 120,
     "returns": 3210,
     "scrap": 330,
     "pays_back": true,
     "line": "24 nights left: about 3,210 back on 1,100, 330 of it scrap at the final bell."
    },
    {
     "nights_left": 24,
     "cost": 2100,
     "net_a_night": 148,
     "returns": 4182,
     "scrap": 630,
     "pays_back": true,
     "line": "24 nights left: about 4,182 back on 2,100, 630 of it scrap at the final bell."
    }
   ]
  }
 }
}
```

---------------------------------------------------------------------------------------------------------------

## 12. The skilled player (A)

`python -m sim.income --skilled 2` seats two players who stock the dearest goods deep, tag at the reveal's sweet
spot, read the tells, take upsells and ring every free rush and bell token. Numbers: BALANCE.md section 10.

## 13. Dev presets and seeds

- `apprentice`: a bell token, two rushes behind them. `shopkeeper`: two Fine pieces, a street lamp, a token, a
  rush history near 1,100. `tycoon`: one Gilded and two Fine pieces (two dozen grades left to buy, four of them
  7,000 to 15,000), plaques up to the well (the clock and the statue ahead), two tokens, rushes near 4,600.
  The preset result carries `grades`, `patron_total`, `rush_history`, `bell_tokens`.
- A mid-course preset or seed writes its rush history on the days already gone, so nobody mid-course is offered a
  tutored grand opening.
- `scripts/seed_midcourse.py` now ends with `demo_seed.stage5_touches`: at least three patrons on the wall,
  graded pieces on the four keenest shops, a bell token on the first three seats. The seeded class also buys
  grades, spots and fixtures from its own purses.
