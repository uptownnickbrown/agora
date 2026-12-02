# CARAVAN API (stage 4, section C, "caravan"): a haggle with a person

All paths are under `/worlds/{world_id}`. JSON below was captured from a live server
(port 8063). Code: `backend/app/services/caravan.py` (all logic),
`services/caravan_lines.py` (five voices), routes in `api/fun.py`, thin delegates left in `services/fun.py`.
Tests: `backend/tests/test_caravan_v2.py` (40). Migration `b4d0f2a6c8e1` adds columns to `haggle_sessions`
(`slot, opening, current, patience, going, talk, meta`; unique `(world, player, day, slot)`).

## The shape of a haggle

One visitor a day at each merchant's stall, **two from rank Trader**. The visitor names a good and a lot, holds a
hidden limit (the reservation) and **opens with an offer**. The player answers with a price (the stepper) or one of
three stances. The visitor answers by conceding toward their limit, never past it. Up to **five exchanges**; after
the fifth their offer is their last word (`final: true`): accept it or walk. Walking is always possible.

A deal closes:
* at the player's **ask**, the moment the visitor's new offer reaches it (a `counter` that ends in `event: "deal"`);
* at the visitor's **standing offer** when the player accepts (`POST /haggle/accept`);
* at the standing offer if the player asks for *less* than the visitor already offered (nobody bids against themselves).

`side` is `npc_buys` (the visitor buys from the player: higher is better for the player) or `npc_sells` (the visitor
sells to the player: lower is better). Every price is **per unit**; the lot is `qty`.

## Routes

| Route | What it does |
|---|---|
| `GET /haggle` | The visitor at the table. A pure read once today's visitor exists. For the old screens (which only GET) the day's **first** visitor is dealt on the first look, under the world gate and the player's row lock. |
| `POST /haggle/open` | The real door. Deals the next visitor (`opened: true`, `event: "opened"`). Idempotent: while a visitor is at the table, or nobody else is coming today, it returns the one there with `opened: false` and no `event`. A Trader calls it again after a haggle ends to meet the second visitor (`visitors.more`). |
| `POST /haggle/counter {price}` or `{stance}` | One exchange. Exactly one of `price` (int > 0) or `stance` (`"hold" \| "sweeten" \| "middle"`). `400 {"detail": "send a price or a stance (hold, sweeten, middle), one of the two"}` otherwise. |
| `POST /haggle/accept` | Shake on `their_offer`. |
| `POST /haggle/walk` | The player ends it (`state: "declined"`). |
| `POST /haggle/offer {price}` | The v1 route, kept: a `counter` with a price plus the v1 keys (`result: "accepted" \| "rejected" \| "walked"`, `flavor`, `hint: "close" \| "far"`, `offers_left`; on a deal `price`, `total`, `left_on_table`). |

Errors are `400 {"detail": ...}` and safe to toast: `no open deal — the caravan returns tomorrow` (nothing open),
`That was their last word. Take it or walk away.` (a sixth counter), `You hold 3 of the 4 bread they want.`,
`Your purse holds 200: the most you could pay is 50 each for 4.` (checked **before** anything is said, so a refused
counter costs no patience).

Every POST that says something new carries `event`: `opened | countered | deal | they_walked | you_walked`. The
GET and an idempotent re-open carry none. Animate on `event`, not on `state`.

## The payload (every route returns it)

`POST /haggle/counter {"stance": "middle"}`, second exchange, the deal still open:

```json
{
 "id": "7dd0d09c-c9c8-440b-83fa-8cd6645633af", "slot": 0, "day": 0,
 "visitor": "Sable the Spice Runner", "portrait": "sable",
 "persona": {"id": "sable", "name": "Sable", "full": "Sable the Spice Runner", "art": "npc/caravan_sable",
             "blurb": "Always in a hurry. Meet her quickly and she moves fast; dawdle and she is gone."},
 "side": "npc_buys", "good": "bread", "good_name": "Bread", "qty": 4,
 "state": "open",
 "going": 150, "opening": 138, "their_offer": 179, "your_ask": 182, "suggested_ask": 202,
 "patience": 3, "patience_max": 3,
 "exchanges": 2, "exchanges_left": 3, "max_exchanges": 5, "final": false,
 "mood": "tempted",
 "line": "I stopped checking the sun. That is a good sign for you. 179.",
 "stances": [{"id": "hold", "label": "Hold firm", "ask": 182},
             {"id": "sweeten", "label": "Sweeten", "ask": 181},
             {"id": "middle", "label": "Meet in the middle", "ask": 180}],
 "memory": null, "condition": null,
 "you_hold": 12, "purse": 200, "can_cover": true, "most_you_can_pay": null,
 "talk": [
  {"n": 0, "mood": "opening", "line": "You have bread. I have coin and no time. 138 each, 4.", "offer": 138},
  {"n": 1, "ask": 202, "stance": "open", "mood": "conceding", "line": "162. See how quick this can be?",
   "offer": 162, "moved": 24, "patience": 3},
  {"n": 2, "ask": 182, "stance": "middle", "mood": "tempted",
   "line": "I stopped checking the sun. That is a good sign for you. 179.", "offer": 179, "moved": 17, "patience": 3}
 ],
 "reveal": null,
 "visitors": {"seen": 1, "limit": 1, "more": false},
 "offers": [202, 182], "offers_left": 3, "accepted_price": null, "reservation": null,
 "event": "countered"
}
```

Field notes:
* `going` is the Market price the visitor knows (yesterday's close held in the town's ladder band). Show it: it is the
  yardstick for the reveal.
* `suggested_ask` seeds the stepper before the player has named a price. `stances[].ask` is exactly the price each
  button will send (relative to the player's last ask and the visitor's offer); show it on the button. `stances` is
  empty when the haggle is over or `final`.
* `mood` (`opening | insulted | firm | conceding | tempted | delighted | walking | waved_off`) and `line` are the
  visitor's latest words; `talk` is the whole transcript (player rows carry `ask` and `stance`: `open` for a first ask,
  or how the server read a typed price; visitor rows carry `offer`, `moved`, `patience`; the fifth exchange carries
  `final: true` and its line ends with a last-word tail). Every line in the offer banks names the standing offer.
* `memory`: `{kind: "hard"|"soft"|"fair"|"you_walked"|"they_walked", day, days_ago, good, line}` when this persona has
  haggled with this player before. Show `memory.line` as their greeting before `line`. Captured on day 1:
  `{"kind": "hard", "day": 0, "days_ago": 1, "good": "bread", "line": "Sable remembers yesterday. Sharp deal. I will start closer and save us both the time."}`
* `condition`: `{kinds: ["festival"], lean: "dear"|"cheap", note: "Word of the festival travels: visitors are paying more for bread."}`
  when an active condition leans the visitor's limit; null otherwise. Show `note` as a small tag.
* `can_cover` false: the player no longer holds the lot (`npc_buys`) or cannot pay the standing offer (`npc_sells`);
  grey out Accept. `most_you_can_pay` (sells only) bounds the stepper.
* `reservation` and `reveal` are **null while the haggle is open**. Nothing in the open payload lets the client
  compute the limit.

### The reveal (state `accepted | walked | declined`)

After `POST /haggle/accept` (a deal at 179 on a limit of 190, Market 150, lot of 4):

```json
"reveal": {
 "outcome": "deal", "reservation": 190, "going": 150, "opening": 138, "last_offer": 179, "qty": 4,
 "price": 179, "total": 716,
 "surplus": {"total": 160, "yours": 116, "theirs": 44, "your_share_pct": 72, "below_market": false},
 "left_on_table": 44, "vs_market": 116, "verdict": "silver_tongue"
}
```

* Draw the **surplus bar** from `going` to `reservation` (per unit, times `qty` in `surplus.total`), split at `price`:
  `yours` is the player's side, `theirs` what was left on the table. `your_share_pct` is the player's share.
* `verdict`: `silver_tongue` (kept 70% or more; also awards the `silver_tongue` achievement), `fair`, `soft` (35% or
  less), `below_market` (the player took a worse price than the Market would have given: `yours` is negative).
* `total` is coppers in (positive, `npc_buys`) or out (negative, `npc_sells`).

When nobody shook (`outcome: "they_walked"` or `"you_walked"`), the whole surplus walked away:

```json
"reveal": {"outcome": "they_walked", "reservation": 212, "going": 150, "opening": 146, "last_offer": 146, "qty": 2,
 "price": null, "total": null,
 "surplus": {"total": 124, "yours": 0, "theirs": 0, "your_share_pct": null, "below_market": false, "lost": 124},
 "left_on_table": null, "vs_market": null, "verdict": null,
 "offer_declined": {"price": 146, "vs_market": -8}}
```

`offer_declined.vs_market` is what their last offer was worth against the Market for the whole lot (here it was below
the Market, so walking cost nothing).

## The concession model (what a player who pays attention can learn)

Deterministic once the visitor is dealt: no dice in the conversation.

```
room   = |limit - their offer|
step   = room x persona.rate x stance x mood x (0.55 + 0.45 x patience_left / patience_max)
         at least 1 copper unless insulted, at most 60% of the room, never past the limit
```

* **Mood** is how far the ask is past the limit: `tempted` (at or inside it, x1.25, costs no patience), `conceding`
  (up to 15% past, x1.0, free), `firm` (up to the persona's insult line, x0.6, costs 1), `insulted` (beyond it, or an
  ask that moved *away* from them, x0: they do not move, costs 1 or 2). The mood is the tell; the line says it.
* **Stance**: `hold` (did not move), `sweeten` (moved about 20% of the gap), `middle` (about half). A typed price is
  classified the same way. Holding on an ask they cannot reach costs 1 more patience (not with Vex); sweetening
  gives 1 back.
* **Patience** at 0: they walk (`event: "they_walked"`). Thin patience also gives less ground.
* **Personas** (the `blurb` is the public half of this table):

| Persona | Patience | Pace | Answers best to | Touchy? |
|---|---|---|---|---|
| Mirela of the Dune Caravan | 4 | medium | sweeten (x1.35); hold x0.7 | yes (insult costs 2) |
| Old Tam the Peddler | 5 | generous | sweeten x1.2, middle x1.1 | no |
| Sable the Spice Runner | 3 | fast | middle (x1.4); hold x0.5 | yes |
| Grandmother Vex | 4 | slow, opens low | hold (x1.3, and holding costs her no patience) | yes |
| Brother Alms of the Abbey | 6 | slow | sweeten (x1.4); hold x0.6 | no |

* **Memory**: drive a hard bargain (kept 60%+) and they open nearer their limit next time; fold (35% or less) and
  they try a lowball; make them storm off and they come back with one less patience.
* **Conditions**: a festival, boom or drought on the good puts a buying visitor's limit in the dear half of its range
  (a slump or glut in the cheap half); `condition.note` says so.

## Hub and state

`GET /state` `badges.haggle_open`: true while somebody is waiting (nobody dealt yet, a visitor open at the table, or a
Trader's second visitor still to come). Captured: `true` before the first look, `false` once a Trader has seen both.

`POST /haggle/open` for a Trader after the first haggle ends:
`{"slot": 1, "visitor": "Brother Alms of the Abbey", "good": "wood", "visitors": {"seen": 2, "limit": 2, "more": false}, "opened": true, "state": "open"}`;
again after that one ends: `{"slot": 1, "opened": false, "state": "declined", "visitors": {...}}`.

## Model-written lines (optional)

With an API key and budget, each new line may be rewritten by the classify-tier model **after** the outcome is
decided and committed, with a 2.5 s timeout and no retries. The model sees only public table talk (never the limit),
and a line that names any number the canned line did not (or drops the standing price) is discarded. Any failure keeps
the canned line. Off per server with `AGORA_CARAVAN_LLM=false` or per world with `config.caravan_llm = false`. The
client cannot tell the difference and need not care.

## Events

`haggle_closed {good, qty, price, side, visitor, share_pct, exchanges}`, `haggle_walked {good, visitor, exchanges}`,
`haggle_declined {good, visitor}`. Coppers and goods move only in a `haggle_closed`, through `services/common.py`.


<!-- integrate4 -->
## Integrated server capture (integrate4, all stage-4 slices together)

Captured from the integrated API on :8002 with every stage-4 slice in the tree. Long lists are cut to two entries (`"... N more"`). Where this section and an earlier sample disagree, this one is current. World `w4`. Lines are model-written (a key was set); without one the canned bank answers with the same keys. `suggested_ask` now carries a per-session nudge of 0-2 and never equals the hidden limit (integrate4 fix).

### GET /haggle (deals the first visitor lazily, under the gate and the player lock)

`GET /worlds/62f44df7-6154-4513-af4c-e54bbd3a5aec/haggle` -> HTTP 200

```json
{
 "id": "3da6ef2a-ac10-4dd7-b1e3-17af577e48f9",
 "slot": 0,
 "day": 25,
 "visitor": "Sable the Spice Runner",
 "portrait": "sable",
 "persona": {
  "id": "sable",
  "name": "Sable",
  "full": "Sable the Spice Runner",
  "art": "npc/caravan_sable",
  "blurb": "Always in a hurry. Meet her quickly and she moves fast; dawdle and she is gone."
 },
 "side": "npc_sells",
 "good": "ore",
 "good_name": "Ore",
 "qty": 20,
 "state": "open",
 "going": 31,
 "opening": 27,
 "their_offer": 27,
 "your_ask": null,
 "suggested_ask": 22,
 "patience": 3,
 "patience_max": 3,
 "exchanges": 0,
 "exchanges_left": 5,
 "max_exchanges": 5,
 "final": false,
 "mood": "opening",
 "line": "27 each. 20 ore. You have until I finish this fig.",
 "stances": [
  {
   "id": "hold",
   "label": "Hold firm",
   "ask": 22
  },
  {
   "id": "sweeten",
   "label": "Sweeten",
   "ask": 23
  },
  "... 1 more"
 ],
 "memory": null,
 "condition": null,
 "you_hold": 0,
 "purse": 1526,
 "can_cover": true,
 "most_you_can_pay": 76,
 "talk": [
  {
   "n": 0,
   "mood": "opening",
   "line": "27 each. 20 ore. You have until I finish this fig.",
   "offer": 27
  }
 ],
 "reveal": null,
 "visitors": {
  "seen": 1,
  "limit": 2,
  "more": false
 },
 "offers": [],
 "offers_left": 5,
 "accepted_price": null,
 "reservation": null
}
```

### POST /haggle/open (idempotent: the visitor already at the table)

`POST /worlds/62f44df7-6154-4513-af4c-e54bbd3a5aec/haggle/open` -> HTTP 200

```json
{
 "id": "3da6ef2a-ac10-4dd7-b1e3-17af577e48f9",
 "slot": 0,
 "day": 25,
 "visitor": "Sable the Spice Runner",
 "portrait": "sable",
 "persona": {
  "id": "sable",
  "name": "Sable",
  "full": "Sable the Spice Runner",
  "art": "npc/caravan_sable",
  "blurb": "Always in a hurry. Meet her quickly and she moves fast; dawdle and she is gone."
 },
 "side": "npc_sells",
 "good": "ore",
 "good_name": "Ore",
 "qty": 20,
 "state": "open",
 "going": 31,
 "opening": 27,
 "their_offer": 27,
 "your_ask": null,
 "suggested_ask": 22,
 "patience": 3,
 "patience_max": 3,
 "exchanges": 0,
 "exchanges_left": 5,
 "max_exchanges": 5,
 "final": false,
 "mood": "opening",
 "line": "27 each. 20 ore. You have until I finish this fig.",
 "stances": [
  {
   "id": "hold",
   "label": "Hold firm",
   "ask": 22
  },
  {
   "id": "sweeten",
   "label": "Sweeten",
   "ask": 23
  },
  "... 1 more"
 ],
 "memory": null,
 "condition": null,
 "you_hold": 0,
 "purse": 1526,
 "can_cover": true,
 "most_you_can_pay": 76,
 "talk": [
  {
   "n": 0,
   "mood": "opening",
   "line": "27 each. 20 ore. You have until I finish this fig.",
   "offer": 27
  }
 ],
 "reveal": null,
 "visitors": {
  "seen": 1,
  "limit": 2,
  "more": false
 },
 "offers": [],
 "offers_left": 5,
 "accepted_price": null,
 "reservation": null,
 "opened": false
}
```

### POST /haggle/counter {stance: middle} (a deal)

`POST /worlds/62f44df7-6154-4513-af4c-e54bbd3a5aec/haggle/counter` `{"stance": "middle"}` -> HTTP 200

```json
{
 "id": "3da6ef2a-ac10-4dd7-b1e3-17af577e48f9",
 "slot": 0,
 "day": 25,
 "visitor": "Sable the Spice Runner",
 "portrait": "sable",
 "persona": {
  "id": "sable",
  "name": "Sable",
  "full": "Sable the Spice Runner",
  "art": "npc/caravan_sable",
  "blurb": "Always in a hurry. Meet her quickly and she moves fast; dawdle and she is gone."
 },
 "side": "npc_sells",
 "good": "ore",
 "good_name": "Ore",
 "qty": 20,
 "state": "accepted",
 "going": 31,
 "opening": 27,
 "their_offer": 24,
 "your_ask": 24,
 "suggested_ask": 22,
 "patience": 3,
 "patience_max": 3,
 "exchanges": 1,
 "exchanges_left": 4,
 "max_exchanges": 5,
 "final": false,
 "mood": "delighted",
 "line": "Twenty-four. Done. Need to catch the tide.",
 "stances": [],
 "memory": null,
 "condition": null,
 "you_hold": 20,
 "purse": 1046,
 "can_cover": true,
 "most_you_can_pay": 52,
 "talk": [
  {
   "n": 0,
   "mood": "opening",
   "line": "27 each. 20 ore. You have until I finish this fig.",
   "offer": 27
  },
  {
   "n": 1,
   "ask": 24,
   "stance": "middle",
   "mood": "delighted",
   "line": "Twenty-four. Done. Need to catch the tide.",
   "offer": 24,
   "patience": 3
  }
 ],
 "reveal": {
  "outcome": "deal",
  "reservation": 17,
  "going": 31,
  "opening": 27,
  "last_offer": 24,
  "qty": 20,
  "price": 24,
  "total": -480,
  "surplus": {
   "total": 280,
   "yours": 140,
   "theirs": 140,
   "your_share_pct": 50,
   "below_market": false
  },
  "left_on_table": 140,
  "vs_market": 140,
  "verdict": "fair"
 },
 "visitors": {
  "seen": 1,
  "limit": 2,
  "more": true
 },
 "offers": [
  24
 ],
 "offers_left": 4,
 "accepted_price": 24,
 "reservation": 17,
 "event": "deal"
}
```

### POST /haggle/walk

`POST /worlds/62f44df7-6154-4513-af4c-e54bbd3a5aec/haggle/walk` -> HTTP 200

```json
{
 "id": "b7799edf-9240-46db-9a6b-3ce7fbd095e0",
 "slot": 0,
 "day": 25,
 "visitor": "Brother Alms of the Abbey",
 "portrait": "alms",
 "persona": {
  "id": "alms",
  "name": "Brother Alms",
  "full": "Brother Alms of the Abbey",
  "art": "npc/caravan_alms",
  "blurb": "Endlessly patient and gentle. Kindness moves him; stubbornness only saddens him."
 },
 "side": "npc_buys",
 "good": "cloth",
 "good_name": "Cloth",
 "qty": 2,
 "state": "declined",
 "going": 68,
 "opening": 60,
 "their_offer": 68,
 "your_ask": 94,
 "suggested_ask": 94,
 "patience": 6,
 "patience_max": 6,
 "exchanges": 1,
 "exchanges_left": 4,
 "max_exchanges": 5,
 "final": false,
 "mood": "waved_off",
 "line": "Well, the abbey's coffers are light this season, but I wish you well and God's blessing on your trade.",
 "stances": [],
 "memory": null,
 "condition": null,
 "you_hold": 2,
 "purse": 1918,
 "can_cover": true,
 "most_you_can_pay": null,
 "talk": [
  {
   "n": 0,
   "mood": "opening",
   "line": "The cloth looks blessed already, friend. Would 60 apiece for both pieces suit you? I'll add the brothers to their prayers for you too.",
   "offer": 60
  },
  {
   "n": 1,
   "ask": 94,
   "stance": "open",
   "mood": "conceding",
   "line": "The poor box can bear 68. It creaked something awful, but it can bear it.",
   "offer": 68,
   "moved": 8,
   "patience": 6
  },
  "... 1 more"
 ],
 "reveal": {
  "outcome": "you_walked",
  "reservation": 86,
  "going": 68,
  "opening": 60,
  "last_offer": 68,
  "qty": 2,
  "price": null,
  "total": null,
  "surplus": {
   "total": 36,
   "yours": 0,
   "theirs": 0,
   "your_share_pct": null,
   "below_market": false,
   "lost": 36
  },
  "left_on_table": null,
  "vs_market": null,
  "verdict": null,
  "offer_declined": {
   "price": 68,
   "vs_market": 0
  }
 },
 "visitors": {
  "seen": 1,
  "limit": 2,
  "more": true
 },
 "offers": [
  94
 ],
 "offers_left": 4,
 "accepted_price": null,
 "reservation": 86,
 "event": "you_walked",
 "result": "declined"
}
```

### POST /haggle/walk again (nothing open) -> 400

`POST /worlds/62f44df7-6154-4513-af4c-e54bbd3a5aec/haggle/walk` -> HTTP 400

```json
{
 "detail": "no open deal \u2014 the caravan returns tomorrow"
}
```

### POST /haggle/counter {price} (an insulting ask)

`POST /worlds/62f44df7-6154-4513-af4c-e54bbd3a5aec/haggle/counter` `{"price": 204}` -> HTTP 200

```json
{
 "id": "e2ecf26d-b8b4-4a21-8856-a82e236b3a6f",
 "slot": 0,
 "day": 25,
 "visitor": "Brother Alms of the Abbey",
 "portrait": "alms",
 "persona": {
  "id": "alms",
  "name": "Brother Alms",
  "full": "Brother Alms of the Abbey",
  "art": "npc/caravan_alms",
  "blurb": "Endlessly patient and gentle. Kindness moves him; stubbornness only saddens him."
 },
 "side": "npc_buys",
 "good": "fish",
 "good_name": "Fish",
 "qty": 4,
 "state": "open",
 "going": 52,
 "opening": 51,
 "their_offer": 51,
 "your_ask": 204,
 "suggested_ask": 71,
 "patience": 5,
 "patience_max": 6,
 "exchanges": 1,
 "exchanges_left": 4,
 "max_exchanges": 5,
 "final": false,
 "mood": "insulted",
 "line": "The brothers' needs are modest, friend, 51 per fish is truly all the Abbey can stretch to.",
 "stances": [
  {
   "id": "hold",
   "label": "Hold firm",
   "ask": 204
  },
  {
   "id": "sweeten",
   "label": "Sweeten",
   "ask": 173
  },
  "... 1 more"
 ],
 "memory": null,
 "condition": null,
 "you_hold": 4,
 "purse": 1179,
 "can_cover": true,
 "most_you_can_pay": null,
 "talk": [
  {
   "n": 0,
   "mood": "opening",
   "line": "The brothers asked me to fetch 4 fish, and they've trusted me with 51 per piece, though I confess I've worried over the purse all morning.",
   "offer": 51
  },
  {
   "n": 1,
   "ask": 204,
   "stance": "open",
   "mood": "insulted",
   "line": "The brothers' needs are modest, friend, 51 per fish is truly all the Abbey can stretch to.",
   "offer": 51,
   "moved": 0,
   "patience": 5
  }
 ],
 "reveal": null,
 "visitors": {
  "seen": 1,
  "limit": 1,
  "more": false
 },
 "offers": [
  204
 ],
 "offers_left": 4,
 "accepted_price": null,
 "reservation": null,
 "event": "countered"
}
```

