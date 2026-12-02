# Design references for the Agora 2 rebuild

The documents the rebuild was built against (2026-11-30 to 2026-12-02). Where one of them and the code differ, the
code is right. In an API contract, a later section supersedes an earlier one.

| File | What it covers |
|---|---|
| [DESIGN_BIBLE.md](DESIGN_BIBLE.md) | The rebuild's diagnosis, pillars, places, trading core, moments, Pip, presentation system and playtest kit. |
| [ECON.md](ECON.md) | Economy v2: the townsfolk and caravan flow ladders, ticks and pulse, parameters, market endpoints. |
| [GAME_API.md](GAME_API.md) | The game layer: state additions, identity, renown and ranks, errands, the dawn report, the dev kit. |
| [SHOP_API.md](SHOP_API.md) | Your Shop: shelves and tags, the rush and its reveal, the kit and fronts, Shop Row, rush depth and bell tokens. |
| [PIP_API.md](PIP_API.md) | Pip v2: chat, Call It forecasts, embedded checks, the Ledger of Seals and mastery evidence. |
| [BANK_API.md](BANK_API.md) | Feedback on the specific wrong option a student picked (`why_wrong`). |
| [CRIER_API.md](CRIER_API.md) | The Crier: daily editions, stamps, back numbers and the optional model polish. |
| [DOCKS_API.md](DOCKS_API.md) | The Docks: two waters, keep or release, species and the harbour gauge. |
| [RING_API.md](RING_API.md) | The Auction Ring: live buy carts and sell calls through the real order book. |
| [CARAVAN_API.md](CARAVAN_API.md) | The Caravan: the haggle as a conversation with a visitor. |
| [FINALE_API.md](FINALE_API.md) | Market Wars houses and scoring, and the lighthouse fund. |
| [FOLLOWUPS_API.md](FOLLOWUPS_API.md) | Stage 4 follow-ups: robust Call It prices, honest errands, honours, cheers, yield previews. |
| [INSTRUCTOR_API.md](INSTRUCTOR_API.md) | The instructor console: CSV export, one-click lessons, previews, the optional roster. |
| [STAGE4_SPEC.md](STAGE4_SPEC.md) | Stage 4 brief: balance v3, the Ring, the Caravan haggle, the finale, rush depth, hardening follow-ups. |
| [BALANCE.md](BALANCE.md) | Balance v3 and Stage 5 numbers: income curves, every price and reward with its reasoning, purse checks. |
| [STAGE5_SPEC.md](STAGE5_SPEC.md) | Stage 5 brief: things to want and things to risk, calibrated on real play. |
| [STAGE5_API.md](STAGE5_API.md) | Stage 5 contract: lease-share rent, kit grades, spots, the Patrons' Wall, Ring and Caravan stakes, consignment, the chest. |
| [MODEL_MIGRATION.md](MODEL_MIGRATION.md) | The move to Haiku 5.5, Sonnet 5.5 and Opus 5.5 through `pedagogy/llm.py`, and the daily spend cap. |
| [MODEL_EVAL.md](MODEL_EVAL.md) | The before-and-after model evaluation: grading, appeals, Pip chat, question generation, the Crier. |
| [FRONTEND.md](FRONTEND.md) | The game shell: layout of `frontend/src`, the store, juice, atoms, CSS conventions, how to add a place. |
| [ASSETS.md](ASSETS.md) | The painted art manifest: scenes, folk, shop kit, crests, UI pieces, Pip, fish and effects. |
