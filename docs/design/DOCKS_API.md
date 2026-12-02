# DOCKS_API: fishing v2 (stage 3, "docks")

Everything here was captured from a live server (SQLite, seeded week-4 world). Paths are under `/worlds/{wid}`, bearer
token required, errors are `{"detail": "<plain sentence>"}` with 400. Lists are trimmed to two rows; row shapes are real.
Test-pinned v1 contract is unchanged: a cast costs 3 effort, `bite_ms` is 900..2600, `nibbles` 0..2, `fish[].size_class`
is minnow|keeper|prize, `miss_flavor` is set on a miss, a quota answers 400 "royal quota reached (N/day)", the cast with no
body still means the shallows.

## Rules of the harbour
- ONE stock (`world.fish_stock`) feeds both waters. Every landed fish comes out of it, every fish let go goes back in.
  A cast can never land more fish than the harbour holds.
- The roll is server-decided and seeded per world/player/day/cast number/water. `bite_ms`, `nibbles`, `strike_ms` and
  `bite` are theatre: the result is already fixed when the response arrives, and a late or missed strike never changes it.
- Shallows: lands something on about 1.25 x the stock share of casts (at most 90 percent), one to three fish, small and
  middling species, one rare trophy (the smug trout). Deep: lands less often (it gives out first as the harbour thins),
  one to four fish, the big species and all three trophies. Both cost 3 effort.
- Fish are kept by default: a cast puts its fish in the pack (inventory `fish`). `release` takes them back out of the pack
  and puts them in the harbour. Letting a fish go costs you the fish and nothing else; the species, the weight and any
  trophy stay in your collection and on your trophy wall. Release only works on today's catches.
- A royal quota counts fish you KEPT today (caught minus let go) and a cast never overshoots it.
- Weight is in decigram-like units: 100 = one pound on the card (so 1630 reads "16.3 lb"). Weight is flavour only; money
  and meals care only about how many fish you hold.
- Meals: eating a fish gives +5 effort (see ECON.md), more than the 3 effort a cast costs, so a cast that lands
  at least one fish pays for itself in effort. Expected fish per cast at the starting stock is about 1.1 (shallows) and
  1.4 (deep); both are in `waters[].expected_fish` and move with the stock.
- Species (art is `/assets/fish/<species_id>.webp`): copper_minnow, reedgill, marketday_perch, ledger_carp,
  saltharbor_bream (shallows), plus moonlit_pike, dowager_flounder, audit_eel (deep only). Trophies wear a painted fish:
  The Gilded Leviathan = moonlit_pike, Old Whiskerjaw = saltharbor_bream, A Remarkably Smug Trout = ledger_carp. A trophy
  is the biggest fish of its haul, always at least 1500 weight, and also counts for its species in the log.

## POST `/fishing/cast`
Body (optional): `{"water": "shallows" | "deep"}`. Anything else is 400 "pick the shallows or the deep".
400 also for a closed fishery, a quota already reached, or not enough effort.

A deep cast that landed 3 fish:
```json
{
  "catch_id": "d832b730-f6f0-4bc9-8b4a-d73f42fb3896",
  "water": "deep",
  "qty": 3,
  "weight": 2350,
  "fish": [
    {
      "species": "Saltharbor Bream",
      "species_id": "saltharbor_bream",
      "weight": 690,
      "size_class": "keeper",
      "art": "fish/saltharbor_bream",
      "trophy": null,
      "released": false,
      "index": 0,
      "new_species": true
    },
    {
      "species": "Saltharbor Bream",
      "species_id": "saltharbor_bream",
      "weight": 780,
      "size_class": "prize",
      "art": "fish/saltharbor_bream",
      "trophy": null,
      "released": false,
      "index": 1,
      "new_species": false
    },
    {
      "species": "Dowager Flounder",
      "species_id": "dowager_flounder",
      "weight": 880,
      "size_class": "prize",
      "art": "fish/dowager_flounder",
      "trophy": null,
      "released": false,
      "index": 2,
      "new_species": true
    }
  ],
  "trophy": null,
  "new_species": [
    "saltharbor_bream",
    "dowager_flounder"
  ],
  "bite_ms": 1881,
  "nibbles": 1,
  "strike_ms": 740,
  "bite": "firm",
  "personal_best": true,
  "miss_flavor": null,
  "stock_hint": "The water boils with fish.",
  "harbour": {
    "share": 0.708,
    "band": "teeming",
    "shadows": 10
  },
  "effort": 115,
  "casts_today": 5
}
```

A miss (`fish` empty, `miss_flavor` set; when the harbour is nearly bare it is a bare-water line instead of a boot):
```json
{
  "catch_id": "cb9c9cf5-9ece-47f3-9bd0-ccd2e5e8f599",
  "water": "deep",
  "qty": 0,
  "weight": 0,
  "fish": [],
  "trophy": null,
  "new_species": [],
  "bite_ms": 2518,
  "nibbles": 2,
  "strike_ms": 827,
  "bite": "light",
  "personal_best": false,
  "miss_flavor": "A single indignant bubble surfaces. Nothing else.",
  "stock_hint": "A decent day on the water.",
  "harbour": {
    "share": 0.679,
    "band": "steady",
    "shadows": 10
  },
  "effort": 131,
  "casts_today": 13
}
```

Shallows hit:
```json
{
  "catch_id": "bf368b77-7947-40ac-aa56-3c3a985c4f2b",
  "water": "shallows",
  "qty": 1,
  "weight": 380,
  "fish": [
    {
      "species": "Marketday Perch",
      "species_id": "marketday_perch",
      "weight": 380,
      "size_class": "keeper",
      "art": "fish/marketday_perch",
      "trophy": null,
      "released": false,
      "index": 0,
      "new_species": false
    }
  ],
  "trophy": null,
  "new_species": [],
  "bite_ms": 1029,
  "nibbles": 0,
  "strike_ms": 810,
  "bite": "firm",
  "personal_best": false,
  "miss_flavor": null,
  "stock_hint": "The water boils with fish.",
  "harbour": {
    "share": 0.706,
    "band": "teeming",
    "shadows": 10
  },
  "effort": 112,
  "casts_today": 6
}
```

Notes: `bite` is `light|firm|heavy` and hints at the size of the haul (a heavy bite usually means three fish or a trophy; a
light bite on a hit or a firm one on a miss both happen, so it is a tell and never a promise). `new_species` lists species
you had never caught before, and each fish carries `new_species` for the card's "New!" ribbon. `harbour.shadows` (0..12)
is how many fish shadows the scene should draw after this cast.

## POST `/fishing/release`
Body: `{"catch_id": "<from the cast>", "indices": [0]}`. `indices` is optional (omit it to let go every fish still in
the catch), at most 8 entries. 400s: unknown or someone else's catch ("that catch could not be found"), another day's catch
("that fish has long since swum off"), out of range ("that fish is not in this haul"), already let go ("those fish are
already back in the water"), eaten or sold already ("you have already eaten or sold that fish").
```json
{
  "released": 1,
  "indices": [
    0
  ],
  "fish": [
    {
      "species": "Saltharbor Bream",
      "species_id": "saltharbor_bream",
      "weight": 690,
      "size_class": "keeper",
      "art": "fish/saltharbor_bream",
      "trophy": null,
      "released": true,
      "index": 0,
      "new_species": true
    },
    {
      "species": "Saltharbor Bream",
      "species_id": "saltharbor_bream",
      "weight": 780,
      "size_class": "prize",
      "art": "fish/saltharbor_bream",
      "trophy": null,
      "released": false,
      "index": 1,
      "new_species": false
    },
    {
      "species": "Dowager Flounder",
      "species_id": "dowager_flounder",
      "weight": 880,
      "size_class": "prize",
      "art": "fish/dowager_flounder",
      "trophy": null,
      "released": false,
      "index": 2,
      "new_species": true
    }
  ],
  "catch_id": "d832b730-f6f0-4bc9-8b4a-d73f42fb3896",
  "steward": {
    "released": 2,
    "tier": {
      "name": "Tide Watcher",
      "floor": 1
    },
    "next": {
      "name": "Pier Friend",
      "at": 5,
      "to_go": 3
    }
  },
  "achievement": null,
  "harbour": {
    "stock": 326,
    "capacity": 480,
    "share": 0.679,
    "band": "steady",
    "direction": "falling",
    "since_dawn": -39,
    "trend": [
      {
        "day": 24,
        "share": 0.76,
        "low": 0.746
      },
      {
        "day": 25,
        "share": 0.679,
        "low": 0.679,
        "live": true
      }
    ],
    "shadows": 10,
    "hint": "A decent day on the water."
  },
  "fish_in_pack": 22
}
```

`achievement` is `{"id": "harbour_steward", "name": "Friend of the Harbour"}` once, the moment the tenth fish goes back
(worth the usual achievement renown); otherwise null. Steward tiers by fish let go: 1 Tide Watcher, 5 Pier Friend, 15
Harbour Warden, 40 Keeper of the Deep.

## GET `/docks`
One read for the whole screen. It never writes. `harbour.trend` is up to seven closed days (`share` is the stock after the
close's regrowth, `low` is the stock just before it, which is where a day's fishing shows) plus a final `live` point for now.
`direction` compares now with three points back (+-3 points of capacity). `since_dawn` is fish gained or lost since the last
close. Bands by share: teeming >= 0.7, steady >= 0.45, thinning >= 0.25, scarce >= 0.1, bare. `quota` is null when none is in
force, else `{per_player_per_day, kept_today, left}`. `hauls` are today's five biggest casts with their anglers named by
shop (`mine` marks yours); `hauls_yesterday` is the same for the day before (three rows). `stewards` is the class's top five
by fish let go. `mine.collection` always has all eight species (`discovered: false` ones should show as silhouettes; `name`
and `note` are still sent so a hint can be drawn). `mine.trophies` is the trophy wall, oldest first.
```json
{
  "day": 25,
  "week": 4,
  "closed": false,
  "quota": null,
  "harbour": {
    "stock": 326,
    "capacity": 480,
    "share": 0.679,
    "band": "steady",
    "direction": "falling",
    "since_dawn": -39,
    "trend": [
      {
        "day": 23,
        "share": 0.758,
        "low": 0.744
      },
      {
        "day": 24,
        "share": 0.76,
        "low": 0.746
      },
      {
        "day": 25,
        "share": 0.679,
        "low": 0.679,
        "live": true
      }
    ],
    "shadows": 10,
    "hint": "A decent day on the water."
  },
  "waters": [
    {
      "id": "shallows",
      "name": "The Shallows",
      "blurb": "Calm water by the pier. Small fish, steady luck.",
      "art": "scenes/docks_water",
      "cost": 3,
      "hit_pct": 85,
      "expected_fish": 1.25,
      "most": 3,
      "trophy_pct": 4.7,
      "species": [
        "copper_minnow",
        "reedgill",
        "marketday_perch",
        "ledger_carp",
        "saltharbor_bream"
      ]
    },
    {
      "id": "deep",
      "name": "The Deep",
      "blurb": "Past the buoys. Long waits, big hauls, and the odd legend.",
      "art": "scenes/docks_water",
      "cost": 3,
      "hit_pct": 63,
      "expected_fish": 1.6,
      "most": 4,
      "trophy_pct": 9.5,
      "species": [
        "marketday_perch",
        "ledger_carp",
        "saltharbor_bream",
        "moonlit_pike",
        "dowager_flounder",
        "audit_eel"
      ]
    }
  ],
  "effort": {
    "have": 128,
    "cost": 3,
    "casts": 42
  },
  "class_today": {
    "casts": 23,
    "anglers": 4,
    "caught": 41,
    "released": 2,
    "kept": 39
  },
  "hauls": [
    {
      "day": 25,
      "qty": 3,
      "weight": 3790,
      "water": "deep",
      "trophy": "Old Whiskerjaw",
      "released": 0,
      "species": [
        "marketday_perch",
        "saltharbor_bream",
        "dowager_flounder"
      ],
      "mine": true,
      "player": {
        "player_id": "4d34e9e0-803e-4a92-96fd-27eee8317440",
        "merchant": "Amara O.",
        "shop_name": "Amara's",
        "portrait": "avatars/a14"
      }
    },
    {
      "day": 25,
      "qty": 3,
      "weight": 3260,
      "water": "deep",
      "trophy": null,
      "released": 0,
      "species": [
        "dowager_flounder",
        "audit_eel",
        "ledger_carp"
      ],
      "mine": false,
      "player": {
        "player_id": "0aea1141-bbf5-4e74-9769-ab042064a769",
        "merchant": "Priya N.",
        "shop_name": "The Painted Awning",
        "portrait": "avatars/a10"
      }
    }
  ],
  "hauls_yesterday": [
    {
      "day": 24,
      "qty": 2,
      "weight": 1150,
      "water": "shallows",
      "trophy": null,
      "released": 0,
      "species": [
        "ledger_carp",
        "marketday_perch"
      ],
      "mine": false,
      "player": {
        "player_id": "cad900ec-8104-4271-ac4b-685655373b67",
        "merchant": "Sam K.",
        "shop_name": "Sam's",
        "portrait": "avatars/a13"
      }
    }
  ],
  "stewards": [
    {
      "released": 2,
      "tier": {
        "name": "Tide Watcher",
        "floor": 1
      },
      "mine": true,
      "player": {
        "player_id": "4d34e9e0-803e-4a92-96fd-27eee8317440",
        "merchant": "Amara O.",
        "shop_name": "Amara's",
        "portrait": "avatars/a14"
      }
    }
  ],
  "mine": {
    "casts_today": 14,
    "kept_today": 22,
    "caught_today": 24,
    "released_today": 2,
    "fish_in_pack": 22,
    "lifetime_fish": 24,
    "lifetime_casts": 14,
    "best_weight": 2280,
    "steward": {
      "released": 2,
      "tier": {
        "name": "Tide Watcher",
        "floor": 1
      },
      "next": {
        "name": "Pier Friend",
        "at": 5,
        "to_go": 3
      }
    },
    "trophies": [
      {
        "name": "Old Whiskerjaw",
        "art": "fish/saltharbor_bream",
        "species_id": "saltharbor_bream",
        "weight": 2280,
        "day": 25,
        "water": "deep",
        "released": false
      },
      {
        "name": "A Remarkably Smug Trout",
        "art": "fish/ledger_carp",
        "species_id": "ledger_carp",
        "weight": 1650,
        "day": 25,
        "water": "shallows",
        "released": false
      },
      {
        "name": "A Remarkably Smug Trout",
        "art": "fish/ledger_carp",
        "species_id": "ledger_carp",
        "weight": 1630,
        "day": 25,
        "water": "deep",
        "released": true
      }
    ],
    "collection": [
      {
        "species_id": "copper_minnow",
        "name": "Copper Minnow",
        "art": "fish/copper_minnow",
        "note": "Permanently startled. Small change with fins.",
        "discovered": true,
        "count": 4,
        "best_weight": 140,
        "first_day": 25,
        "waters": [
          "shallows"
        ]
      },
      {
        "species_id": "reedgill",
        "name": "Reedgill",
        "art": "fish/reedgill",
        "note": "Dreamy, and not paying attention to the market.",
        "discovered": true,
        "count": 3,
        "best_weight": 280,
        "first_day": 25,
        "waters": [
          "shallows"
        ]
      }
    ],
    "species_found": 7,
    "species_total": 8
  },
  "meal": {
    "effort_per_meal": 5,
    "meals_per_day": 2
  }
}
```


## Other things that changed
- `fishing_cast` events carry `water`; a new `fishing_release` event carries `qty`, `species`, `trophy`.
- `world.config["fish_log"]` (written by `fishery_regen` at each close) holds `{day: {before, after}}` for 28 days.
- `fishing_catches` gained `water`, `fish` (JSON list of the cast's fish with `released` flags) and `released_qty`
  (migration d0f6b8c2e4a7, down_revision c9e5a7b1d3f6).
- New achievement `harbour_steward`. Existing trophy achievements are unchanged (`trophy:<name>`).
- Balance: v1 gave about 0.93 fish per cast at the starting stock; v2 shallows give about 1.1 and the deep about 1.4 (with
  far more variance and about a 9 percent trophy chance per cast), so the commons empties a little faster. The semester test's
  fishery still dips to roughly 40 percent of capacity in week 6 and recovers after the quota.
