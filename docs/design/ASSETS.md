# AGORA 2: NEW ART MANIFEST

Every row below is a file on disk under `frontend/public/assets/`. This file is regenerated from the directory, so a slot that is listed exists. Owner: art. Source of truth for regeneration: `scripts/generate_assets5.py`.

## How to use these

- **Formats.** New folders (`scenes/ avatars/ folk/ shopkit/ rank/ fish/ fx/`) are **WebP**. Additions to the old `pip/` and `ui/` folders are **PNG**, so v1's `<Asset slot="pip/pip_wink">` (which appends `.png`) works unchanged. The path column includes the extension; use it literally as `/assets/<path>`.
- **Sprites are trimmed, not square.** Transparent sprites are cropped to their content and keep their natural aspect (the px column is the real size). Size them by one dimension and let the other follow, or use `object-fit: contain`. Exceptions that ARE square canvases: `avatars/aNN` busts (384x384) and `pip/*` (512x512).
- **Scenes are opaque** 1600x900 paintings (dawn is 1200x1500, 4:5). Each keeps its lower third calm for UI and its subject in the upper two thirds. Use `object-fit: cover`; on phones crop the sides, anchor `object-position` per the notes below.
- **No lettering is painted anywhere.** Signs, plaques, tags, the shop fascia, banners and the easel are blank on purpose: set names, prices and labels in HTML over them.
- **Cut quality.** Every sprite was keyed, despilled and looked at on parchment (#F6EFDD) and on felt (#2D4A3A). They carry their own ink outline, so they sit on either. Do not add a CSS drop-shadow filter on an ancestor of fixed chrome (see the bible); a `filter: drop-shadow()` directly on the sprite is fine.
- **Greyed / locked states** (unearned seal, undiscovered fish, locked rank): `filter: grayscale(1) brightness(.9); opacity:.5`, or a flat silhouette with `filter: brightness(0) opacity(.25)`.
- **Regenerating.** `backend/.venv/bin/python scripts/generate_assets5.py list | gen [filter] [--force] | cut [filter] | kit`. `cut` is free (re-cuts raws in `scripts/raw/a5_*.png`); `gen` calls the image model. There is no seed: a reroll is a new painting and must be looked at before it ships. Retouch boxes and bust framing in the script are tied to the approved raws.

## 1. Scenes (opaque)

| Path | px | Depicts | Suggested use |
|---|---|---|---|
| `scenes/market_lane.webp` | 1600x900 | Cobbled market lane seen from one end: three empty stalls each side (terracotta, tan, green left; terracotta, green, gold right), bunting overhead, fountain square in the distance. No people. The whole middle and lower half is open cobbles. | Bazaar Lane stage (5b): stand seller stalls and the buyer queue on the cobbles. Also a good Market Board header. |
| `scenes/shop_row.webp` | 1600x900 | Flat straight-on row of five two-storey shopfronts (cream, sage, terracotta, butter, blue-grey) with blank hanging signs and awnings, kerb and pale street below. No people. | Shop Row backdrop: visiting classmates' shops, the Shop place header. Individual dressed shops are built from shopkit/front_* instead. |
| `scenes/shop_counter.webp` | 1600x900 | View from behind your own wooden counter out through the open shopfront to a sunny half-timbered street with two striped stalls. Shelves with baskets, sacks and jars on both edges; beam across the top. The counter top is empty and fills the bottom quarter. | Shop Rush stage on wide screens: customer sprite (folk/*) stands in the opening, goods and the bell sit on the counter. |
| `scenes/shop_counter_square.webp` | 1200x1200 | The same view painted square (the Shop Rush prototype's stage): counter along the bottom quarter, opening above. | Shop Rush stage on phones, where a 16:9 strip is too short. Same composition rules as shop_counter. |
| `scenes/workshop.webp` | 1600x900 | Timber-framed workshop interior: brick bread oven with fire and peel at left, workbench with vise and a pegboard of tools in the middle, floor loom with sage cloth and yarn baskets at right, flour sacks, planks. Big empty plank floor. | Workshop place: crafting. Oven, bench and loom are three clear hotspots (bake / build / weave). |
| `scenes/fields.webp` | 1600x900 | Countryside by the town: golden wheat field with stooks at left, fenced pasture with five sheep in the middle, woodlot with a chopping stump, axe and log pile at right; barn and town roofs on the horizon. Path and grass across the bottom. | Fields place: gathering. Wheat, sheep and woodlot are three hotspots (grain / wool / wood). |
| `scenes/docks_water.webp` | 1600x900 | Harbour at eye level: weathered pier, lantern post, crates, gull and one rowboat hard against the left edge; everything else is open green-blue water with soft ripples; far headland with tiny roofs and a lighthouse at upper right. | Fishing stage: cast into the open water (centre and right are empty on purpose). fx/bobber, fx/splash and fish/* go on top. |
| `scenes/auction_ring.webp` | 1600x900 | The round stone auction pit seen from the near rim: big brass bell on a post and an auctioneer's lectern at centre-right, a cheerful crowd on the steps left, right and behind, town gate beyond. The sandy pit floor fills the bottom. | Auction Ring stage (5c): the price clock sits over the sand; folk/auctioneer can stand at the lectern. |
| `scenes/roost.webp` | 1600x900 | Inside Pip's round tower study: curved bookshelves, green armchair, writing desk with quill, scales and oil lamp at right, arched window at left, six ordinary pigeons on the beams and nesting boxes, round rug across the floor. | Pip's Roost: chat, the daily forecast, the Study. Pip (pip/*) perches on the desk or chair back. |
| `scenes/crier_press.webp` | 1600x900 | A one-room print shop: hand press in the middle, blank sheets drying on lines at left, type trays and ink pots, an enormous brass crier's horn by the half-door at right, a pigeon asleep on a beam. Plain timber band across the bottom third. | The Crier: newspaper header and the backdrop behind the day's front page. |
| `scenes/guild_hall.webp` | 1600x900 | Symmetrical grand hall: white stone columns, timber roof, round window, council table and carved chair on a dais. Six house banners with emblems and no writing: gold lantern, blue anchor, cream quill (left); rose book, green compass, terracotta bellows (right). Polished floor fills the bottom. | Guild Hall: rank, houses and standings, errands. The banner colours are the house colours (see rank/house_*). |
| `scenes/tavern.webp` | 1600x900 | Warm tavern interior in the evening: stone fireplace, round tables with tankards and candles, bar with barrels, lanterns, and a framed four-by-four board of blank wooden tiles on the back wall. | The Tavern: Common Threads puzzle and parlour games; the tile board is the puzzle's home. |
| `scenes/caravan_camp.webp` | 1600x900 | Caravan camp outside the stone town gate: striped trader's tent with a rug, crates, jars and lamps, a kneeling, unimpressed camel, campfire with kettle, pennants. | Caravan Camp: the visiting-caravan haggle. Stand folk/mirela, tam, sable, vex or alms in front of the tent. |
| `scenes/dawn.webp` | 1200x1500 | Portrait painting: sunrise over the town roofs from a high window. Sun on the sea horizon, Guild Hall on its hill at left, Pip's tower with pigeons at right, shop street in the middle; near roofs in blue morning shade across the bottom third. | Dawn Report opener and the 'day done' card. Titles sit in the sky; cards over the shaded roofs. |

Phone crops (`object-fit: cover` into a 4:3 or squarer box): `docks_water` anchor `left center` if the pier should show, `right center` for pure water; `auction_ring` anchor `60% center` (keeps the bell); `crier_press` `center top`; `roost` `right center` (desk) or `center`; the rest `center`. For the Shop Rush on phones prefer `shop_counter_square`.

## 2. Merchant avatars (students)

Backend ids are `avatars/a01` .. `avatars/a16` (`services/profile.PORTRAITS`). Each merchant ships twice from the same drawing: `aNN.webp`, a 384x384 head-and-shoulders bust that fades out softly at the chest (made for round portrait frames: `border-radius:50%; object-fit:cover`), and `aNN_full.webp`, the waist-up figure holding their trade (for stalls in the lane, the shop row, results cards, rival call-outs).

| Bust | Figure | px (figure) | Who |
|---|---|---|---|
| `avatars/a01.webp` | `avatars/a01_full.webp` | 310x512 | Curly dark hair, sage scarf, light olive skin; carries firewood (the prototype's Jordan) |
| `avatars/a02.webp` | `avatars/a02_full.webp` | 347x512 | Sandy-haired miller, green shirt, floury apron, sack on his shoulder (Sam) |
| `avatars/a03.webp` | `avatars/a03_full.webp` | 329x512 | Long dark braid, warm brown skin, sage dress, sprig of herbs (Priya) |
| `avatars/a04.webp` | `avatars/a04_full.webp` | 280x512 | Baker's cap, olive skin, arms crossed, competitive smirk (Diego) |
| `avatars/a05.webp` | `avatars/a05_full.webp` | 292x512 | Terracotta-and-gold headwrap, dark brown skin, gold hoops, folded cloth (Amara) |
| `avatars/a06.webp` | `avatars/a06_full.webp` | 311x512 | Red hair, freckles, knit fisher's cap, mustard oilskin vest (Zoe) |
| `avatars/a07.webp` | `avatars/a07_full.webp` | 325x512 | Short black hair, round wire spectacles, sage tunic, abacus |
| `avatars/a08.webp` | `avatars/a08_full.webp` | 370x512 | Short twisted locs, dark skin, mustard waistcoat, brass scales, wide grin |
| `avatars/a09.webp` | `avatars/a09_full.webp` | 302x512 | Cream headscarf, terracotta dress, freckles, hugging a ledger |
| `avatars/a10.webp` | `avatars/a10_full.webp` | 350x512 | Blonde crown braid, freckles, sage apron, basket of apples |
| `avatars/a11.webp` | `avatars/a11_full.webp` | 489x512 | Heavyset, brown skin, short beard, leather apron, hammer on his shoulder, laughing |
| `avatars/a12.webp` | `avatars/a12_full.webp` | 431x512 | Short black bob, straw hat on her back, sheaf of wheat, determined |
| `avatars/a13.webp` | `avatars/a13_full.webp` | 394x512 | Long black hair, olive skin, shell necklace, fishing net over one shoulder |
| `avatars/a14.webp` | `avatars/a14_full.webp` | 284x512 | Big natural curls, gold head-tie, dark skin, green dress, holding a small tonic bottle |
| `avatars/a15.webp` | `avatars/a15_full.webp` | 443x512 | Wide terracotta hat with a long feather, easy grin, tossing a coin |
| `avatars/a16.webp` | `avatars/a16_full.webp` | 342x512 | Terracotta turban, short beard, cream tunic, carrying a rolled carpet |
| `avatars/a17.webp` | `avatars/a17_full.webp` | 359x512 | Spare: curly auburn hair, mustard dress, knitting needles and yarn |
| `avatars/a18.webp` | `avatars/a18_full.webp` | 420x512 | Spare: white-blond cropped hair, freckles, sage shirt, plank on her shoulder, tool belt |

## 3. Townsfolk (customers, traders, officials)

Waist-up figures, transparent, longest side 512, all painted at one scale so they can share a counter. Names are suggestions that continue the prototypes' cast (Big Osk, Old Fennick, Mrs. Plumley...). For a round face chip use `background-size: ~230% auto; background-position: 50% 6%`.

| Path | px | Suggested name | Type | Depicts |
|---|---|---|---|---|
| `folk/tourist.webp` | 372x512 | Mrs. Plumley | festival tourist | Cheerful woman in a flowered straw sunhat with a paper fan. Pays over the odds, charmed by everything. |
| `folk/docker.webp` | 510x512 | Big Osk | dock worker, regular | Burly man in a flat cap, striped shirt and neckerchief, hands on hips, huge grin. |
| `folk/thrifty.webp` | 399x512 | Old Fennick | thrifty pensioner | Squinting old man with tiny spectacles clutching a very small coin pouch. |
| `folk/apprentice.webp` | 341x512 | Wren | apprentice, regular | Young woman with a braid, leather satchel and ink-stained fingers. |
| `folk/merchant.webp` | 402x512 | Master Aldous | big-spending merchant | Stout gentleman in green velvet with a feathered cap and gold chain. |
| `folk/farmer.webp` | 410x512 | Marta | farmer, shops around | Sun-browned woman in a straw hat with a patched apron and a wicker basket. |
| `folk/child.webp` | 215x512 | Little Pim | child with exact change | Small freckled barefoot boy proudly holding out a handful of coins. Short sprite: stand him on a box or let him peek over the counter. |
| `folk/minstrel.webp` | 402x512 | Finch | travelling minstrel | Lanky fellow in a feathered green hat and motley tunic with a lute on his back. |
| `folk/baker.webp` | 361x512 | Mother Brioche | baker, buys flour and grain | Plump floury woman in a white cap hugging a long loaf and a rolling pin. |
| `folk/weaver.webp` | 398x512 | Master Thrum | weaver, fussy about quality | Tall thin man with a tape measure round his neck and skeins of sage and gold yarn. |
| `folk/miner.webp` | 403x512 | Dusty Col | miner, hungry and tired | Soot-smudged man with a lamp cap and a pickaxe over his shoulder, big tired grin. |
| `folk/herbalist.webp` | 364x512 | Nan Sorrel | herbalist, bargains gently | Tiny old woman in a moss-green shawl with herb bundles at her belt. |
| `folk/nobleman.webp` | 389x512 | Lord Pettibone | nobleman, will not haggle | Haughty gentleman in a ruff and green doublet holding a lace handkerchief to his nose. |
| `folk/monk.webp` | 327x512 | Father Quill | monk, patient and frugal | Tall gaunt elderly monk in a brown habit clasping a closed book. |
| `folk/fishwife.webp` | 451x512 | Bess Brine | fishwife, loud haggler | Stout laughing woman in a spotted headscarf with a basket of silver fish. |
| `folk/scholar.webp` | 374x512 | Professor Inkwell | scholar, distractible | Wild-haired scholar pushing up his spectacles, armful of books, ink on his sleeve. |
| `folk/blacksmith.webp` | 451x512 | Hilde Anvil | blacksmith, buys ore and tools | Broad-shouldered woman in a leather apron with a hammer. |
| `folk/shepherd.webp` | 451x512 | Old Barnaby | shepherd, sells wool | Old man in a wide felt hat with a crook and a lamb under one arm. |
| `folk/captain.webp` | 411x512 | Captain Marrow | sea captain, big orders | Weathered captain in a slate-blue coat with a brass spyglass. |
| `folk/innkeeper.webp` | 454x512 | Gus Tapper | innkeeper, bulk buyer | Jolly round man with a towel on his shoulder and a foaming tankard. |
| `folk/guard.webp` | 435x512 | Sergeant Dunn | town guard, unhurried | Bored guard in a dented helmet leaning on a halberd. |
| `folk/dowager.webp` | 365x512 | Lady Wimple | dowager, pays for the best | Grand old lady in dark green with pearls and a tiny lapdog. |
| `folk/goose_girl.webp` | 424x512 | Tansy | child, pocket money | Little girl with puffy pigtails hugging an indignant white goose. |
| `folk/carpenter.webp` | 374x512 | Jun | carpenter, buys wood and lumber | Cheerful young carpenter with a pencil behind his ear and a plank under his arm. |
| `folk/mirela.webp` | 340x512 | Mirela | caravan trader (v1 caravan_mirela) | Shrewd desert trader in a terracotta-and-gold headscarf, arms folded, one eyebrow up. |
| `folk/tam.webp` | 444x512 | Old Tam | caravan pedlar (v1 caravan_tam) | Huge grey beard, patched sage cloak, hat hung with trinkets. |
| `folk/sable.webp` | 357x512 | Sable | spice runner (v1 caravan_sable) | Sharp-eyed young woman in a deep green hood with a bandolier of spice pouches. |
| `folk/vex.webp` | 359x512 | Granny Vex | caravan matriarch (v1 caravan_vex) | Tiny ancient grandmother, enormous spectacles, black shawl, owl-headed cane. |
| `folk/alms.webp` | 379x512 | Brother Alms | mendicant monk (v1 caravan_alms) | Round serene young monk with a collection bowl and a businesslike smile. |
| `folk/auctioneer.webp` | 456x512 | Madam Gavel | the Auction Ring's auctioneer | Brisk woman in a forest-green coat with a raised gavel and a handbell. |
| `folk/crier.webp` | 412x512 | Barnaby Bellow | the Town Crier | Barrel-chested man in a terracotta coat and tricorn with a big brass horn. |
| `folk/guildmaster.webp` | 389x512 | Guildmaster Orla | head of the Guild Hall | Dignified silver-haired woman in a green robe with a chain of office and a ring of keys. |

`folk/mirela, tam, sable, vex, alms` are the five v1 caravan visitors redrawn in this one hand, so they can walk into a Shop Rush or stand at the camp beside everyone else. The old `npc/caravan_*.png` files are untouched.

## 4. Shop kit (dress the shop)

Three shopfronts drawn as flat elevations with the same layout, and dressing pieces that layer on them. **`shopkit/kit.json` holds the placement of every piece on every front**: `x` is the piece's centre, `y` its top (its bottom when `anchor` is `bottom`), `w` its width, all as fractions of the front image's own width and height; `z` is paint order; `spot` names the place it occupies (show one piece per spot). A shop is a `position:relative` box with the front as an `<img>` and each piece absolutely positioned from those numbers (leave about 25% of the front's width free on each side and 12% above: signs, the vane, the cart and the fountain hang outside the building). The fascia band between the floors is blank for the shop's name.

| Path | px | Spot | Depicts |
|---|---|---|---|
| `shopkit/front_base.webp` | 801x1024 | front | Bare humble two-storey shopfront, flat elevation: plank door left, wide empty window with sill right, empty cream fascia band (put the shop name there in HTML), shuttered upper window, terracotta roof, chimney, strip of pavement. |
| `shopkit/front_fine.webp` | 801x1024 | front | The same building upgraded: sage-painted woodwork, panelled door, multi-pane window, stone base, green tiled roof. |
| `shopkit/front_grand.webp` | 771x1024 | front | The same building as a grand emporium: stone pilasters, forest-green and gilt woodwork, tall gilded window, cornice, iron balcony, slate roof. |
| `shopkit/awning_terracotta.webp` | 1024x188 | awning | Scalloped striped awning valance, terracotta and cream. |
| `shopkit/awning_green.webp` | 1024x188 | awning | Same awning, forest green and cream (same drawing, restriped). |
| `shopkit/awning_gold.webp` | 1024x188 | awning | Same awning, gold and cream. |
| `shopkit/awning_blue.webp` | 1024x188 | awning | Same awning, slate blue and cream. |
| `shopkit/sign_plain.webp` | 512x498 | sign | Plain wooden sign board with a blank cream face on an iron bracket (bracket mounts at its left). |
| `shopkit/sign_gilt.webp` | 445x512 | sign | Oval sign in an ornate gilded frame, blank cream face, scrolled iron bracket. |
| `shopkit/cat.webp` | 302x512 | pet | Biscuit, the ginger tabby shop cat with a spotted neckerchief, sitting. |
| `shopkit/lantern.webp` | 225x512 | doorside | Brass hanging lantern with a lit candle, on a hook and chain. |
| `shopkit/window_box.webp` | 484x512 | sill | Wooden window box of red geraniums and trailing ivy. |
| `shopkit/bunting.webp` | 1024x225 | eaves | String of terracotta, cream, sage and gold pennants on a rope, shallow arc. |
| `shopkit/olive_tree.webp` | 405x512 | corner | Small olive tree with a twisted trunk in a terracotta pot. |
| `shopkit/weather_vane.webp` | 451x512 | roof | Brass weather vane: a plump pigeon on an arrow (no compass letters). |
| `shopkit/doormat.webp` | 512x211 | step | Woven straw doormat with a wheat-sheaf pattern. |
| `shopkit/display_stand.webp` | 512x508 | pavement | Empty three-tier wooden pavement display stand. |
| `shopkit/scales.webp` | 512x472 | free | Gilded merchant's balance scales on a walnut base. |
| `shopkit/trophy_shelf.webp` | 512x374 | free | Wall shelf with three brass trophy cups. |
| `shopkit/peacock.webp` | 512x353 | pet | Disdainful peacock in profile, tail trailing (matches the kit; v1's cosmetics/peacock is untouched). |
| `shopkit/fountain.webp` | 438x512 | yard | Small two-tier mossy stone fountain (matches the kit; v1's cosmetics/fountain_small is untouched). |
| `shopkit/easel.webp` | 374x512 | pavement_left | A-frame pavement easel with a blank slate face (chalk today's special on it in HTML). |
| `shopkit/bench.webp` | 512x380 | pavement | Wooden bench with a striped cushion and folded blanket. |
| `shopkit/cart.webp` | 512x490 | yard | Old Tam's two-wheeled supplier cart with flour sacks, wheat sheaves and a green striped canopy. |
| `shopkit/basket.webp` | 512x379 | free | Round wicker bread basket lined with an embroidered cloth, empty. |
| `shopkit/stall_terracotta.webp` | 541x640 | free | Empty market stall, straight-on: wooden counter, two posts, terracotta striped canopy. |
| `shopkit/stall_green.webp` | 541x640 | free | Same stall, green canopy. |
| `shopkit/stall_gold.webp` | 541x640 | free | Same stall, gold canopy. |
| `shopkit/stall_blue.webp` | 541x640 | free | Same stall, blue canopy. |
| `shopkit/shelf.webp` | 707x768 | free | Wide empty three-shelf wooden shop shelf unit. |

`free` pieces have no fixed place on a front: `scales`, `trophy_shelf`, `basket` and `shelf` belong on or behind the counter in `scenes/shop_counter`; `stall_*` are the seller stalls for the Bazaar Lane (owner figure behind the counter, goods on top).

## 5. Rank badges and house crests

Rank medallions are painted discs with no lettering; the ladder is Peddler 0, Hawker 100, Shopkeeper 300, Trader 700, Merchant 1500, Magnate 3000. House crests use the banner colours in `scenes/guild_hall`.

| Path | px | Is | Depicts |
|---|---|---|---|
| `rank/peddler.webp` | 381x384 | Peddler, renown 0 | Worn wooden disc with a rope rim; a bundle on a stick. |
| `rank/hawker.webp` | 384x383 | Hawker, 100 | Hammered copper disc; a hand bell. |
| `rank/shopkeeper.webp` | 383x384 | Shopkeeper, 300 | Bronze disc with a beaded rim; a shop key. |
| `rank/trader.webp` | 384x383 | Trader, 700 | Silver disc with laurel; balance scales. |
| `rank/merchant.webp` | 383x384 | Merchant, 1500 | Gold disc with wheat ears; a sailing ship. |
| `rank/magnate.webp` | 306x384 | Magnate, 3000 | Scalloped gold medallion set with green gems on a forest ribbon; crown over a wheat sheaf. Taller than the others because of the ribbon. |
| `rank/house_lantern.webp` | 326x384 | House Lantern | Mustard gold shield, lantern. |
| `rank/house_anchor.webp` | 326x384 | House Anchor | Slate blue shield, anchor. |
| `rank/house_quill.webp` | 326x384 | House Quill | Cream shield, feather quill. |
| `rank/house_bellows.webp` | 326x384 | House Bellows | Terracotta shield, bellows. |
| `rank/house_compass.webp` | 327x384 | House Compass | Forest green shield, compass. |
| `rank/house_ledger.webp` | 327x384 | House Ledger | Rose red shield, closed book. |

## 6. UI pieces (PNG, in `ui/`)

| Path | px | Depicts and use |
|---|---|---|
| `ui/bell.png` | 255x256 | Brass counter bell on a round wooden base (the 'ring it up' button art). |
| `ui/crate_1.png` | 320x305 | Plain rope-tied wooden crate (common reward). |
| `ui/crate_2.png` | 320x290 | Iron-banded crate with brass corners (better reward). |
| `ui/crate_3.png` | 320x292 | Lacquered green and gilt crate with ribbon and wax seal (best reward). |
| `ui/chest_open.png` | 431x448 | Open treasure chest heaped with coins, golden light and sparkles (reward reveal). |
| `ui/seal_bronze.png` | 313x320 | Bronze wax seal stamped with a wheat sheaf (Study ledger, first tier). |
| `ui/seal_silver.png` | 313x320 | Silver wax seal, same stamp. |
| `ui/seal_gold.png` | 313x320 | Gold wax seal, same stamp. |
| `ui/ribbon.png` | 256x249 | Forked terracotta ribbon to tuck behind a seal or badge. |
| `ui/tag.png` | 214x256 | Blank parchment price tag on a string (put the price on it in HTML). |
| `ui/stamp_laurel.png` | 384x384 | Ink-stamp impression, green laurel wreath in a double ring (newspaper reaction). |
| `ui/stamp_coin.png` | 384x384 | Ink-stamp impression, ochre coin (newspaper reaction). |
| `ui/stamp_fish.png` | 384x384 | Ink-stamp impression, blue leaping fish (newspaper reaction). |
| `ui/stamp_lantern.png` | 383x384 | Ink-stamp impression, red hanging lantern (newspaper reaction). |
| `ui/feather_1.png` | 297x384 | One grey pigeon feather (forecast confidence: low). |
| `ui/feather_2.png` | 361x384 | Two pigeon feathers fanned (forecast confidence: medium). |
| `ui/feather_3.png` | 384x371 | Three pigeon feathers fanned (forecast confidence: high). |
| `ui/letter_sealed.png` | 384x291 | Folded cream letter tied with string and a red wheat-sheaf wax seal (unopened mail). |
| `ui/letter_open.png` | 384x289 | The letter opened flat, blank parchment with curled corners (write the text in HTML). |
| `ui/sealer.png` | 384x294 | Wooden-handled brass wax-seal stamp tool with a wheat-sheaf face. |
| `ui/sundial.png` | 381x384 | Brass sundial on a stone pedestal, tick marks only (timers, day clock). |
| `ui/plate.png` | 384x220 | Empty round cream dinner plate with a terracotta rim stripe (put goods on it). |
| `ui/plaque_hub.png` | 512x475 | Blank carved wooden hanging plaque on two chains (map labels; text in HTML). |

## 7. Pip (PNG, 512x512, same framing as `pip/pip_idle`)

| Path | px | Pose and when to use it |
|---|---|---|
| `pip/pip_wink.png` | 512x512 | Cheeky wink, wing tip to his beak. A hint, a secret, a nudge. |
| `pip/pip_astonished.png` | 512x512 | Eyes huge, beak open, wings flung up, monocle popped. Price spikes, jackpots, upsets. |
| `pip/pip_thinking.png` | 512x512 | Wing under his beak, eyes up and aside. Posing the forecast, weighing an answer. |
| `pip/pip_reading.png` | 512x512 | Same file as pip_ledger, under the alternate name. |
| `pip/pip_ledger.png` | 512x512 | Reading an open ledger through his monocle. Results cards, the Study, your numbers. |
| `pip/pip_asleep.png` | 512x512 | Fluffed up asleep on the stump, monocle dangling. Day done, night, nothing to report. |
| `pip/pip_pointing.png` | 512x512 | One wing out straight, pointing aside. Tutorials and callouts (flip with CSS scaleX(-1) to point the other way). |

All six were painted from `pip/pip_idle.png` as the character reference and sit on the same stump at the same scale, so poses can be swapped in place without a jump. For a small round avatar crop the head: `object-fit: cover; object-position: 40% 12%` in a box about half the sprite's height.

## 8. Fish

Side-view fish with faces, in the trophy fish's hand, no plaque. Ids follow `fun.SPECIES` plus two new species and the two junk catches from `MISS_FLAVOR`.

| Path | px | Name | The wink |
|---|---|---|---|
| `fish/copper_minnow.webp` | 512x279 | Copper Minnow | Permanently startled. Small change with fins. |
| `fish/reedgill.webp` | 512x417 | Reedgill | Dreamy, and not paying attention to the market. |
| `fish/marketday_perch.webp` | 512x369 | Marketday Perch | Striped, bustling, has somewhere to be. |
| `fish/ledger_carp.webp` | 512x398 | Ledger Carp | Wears spectacles. Has seen your books and has notes. |
| `fish/saltharbor_bream.webp` | 512x478 | Saltharbor Bream | Weather-beaten scowl. Remembers when the harbour was full. |
| `fish/moonlit_pike.webp` | 505x512 | Moonlit Pike | All teeth and sideways glances. Negotiates at night. |
| `fish/audit_eel.webp` | 512x460 | The Auditing Eel | Narrow-eyed and slippery. Always finds the discrepancy. |
| `fish/dowager_flounder.webp` | 512x361 | Dowager Flounder | Flat, speckled and gravely unimpressed by your bait. |
| `fish/old_boot.webp` | 384x344 | A Remarkably Old Boot | Junk catch: soggy leather boot with a hole in the toe. |
| `fish/seaweed.webp` | 335x384 | Philosophically Interesting Seaweed | Junk catch: a limp green tangle. |

## 9. Juice sprites (`fx/`)

| Path | px | Depicts |
|---|---|---|
| `fx/bobber.webp` | 259x320 | Fishing float, terracotta over cream with a brass ring. |
| `fx/splash.webp` | 384x258 | Crown of pale blue-green water droplets (the strike). |
| `fx/sparkle.webp` | 298x320 | Four-pointed gold sparkle. |
| `fx/puff.webp` | 320x303 | Soft cream dust puff (footfall, a crate landing, a sale). |
| `fx/coin_pile.webp` | 256x190 | Small neat pile of gold coins. |
| `fx/star.webp` | 315x320 | Glowing five-pointed gold reward star (rush streak stars). |
| `fx/fish_shadow_s.webp` | 63x136 | Small translucent fish silhouette seen from above (60% alpha, true relative size). |
| `fx/fish_shadow_m.webp` | 85x182 | Medium fish shadow, same shape. |
| `fx/fish_shadow_l.webp` | 120x256 | Large fish shadow, same shape. |
| `fx/ripple.webp` | 256x138 | Thin white broken ripple ring for the water surface. |
| `fx/confetti_red.webp` | 160x160 | Curled red paper streamer. |
| `fx/confetti_green.webp` | 160x160 | Curled green paper streamer. |
| `fx/confetti_gold.webp` | 160x160 | Curled gold paper streamer. |
| `fx/confetti_blue.webp` | 160x160 | Square blue paper scrap. |
| `fx/confetti_cream.webp` | 160x160 | Curled cream paper scrap. |
| `fx/confetti_star.webp` | 160x160 | Small gold paper star. |

## Wave 3 (art2, 2026-12-01)

Gemini unblocked; every stand-in from wave 2 was replaced with painted art at the SAME path and format, so nothing
needs re-wiring. **Replaced:** `shopkit/front_fine`, `shopkit/front_grand` (kit.json placements re-checked with a full
kit on each: all pieces hold), `ui/crate_1..3`, `ui/chest_open`, `ui/seal_bronze|silver|gold`, `ui/plaque_hub`,
`ui/tag`, `avatars/a13..a16` (+ `_full`, four new merchants; `a17`, `a18` are spare extras), `scenes/tavern`,
`scenes/caravan_camp`, and the five Pip poses (`pip_reading.png` is a second name for `pip_ledger.png`).
**Added:** folk c/d (blacksmith..carpenter, mirela, tam, sable, vex, alms, auctioneer, crier, guildmaster),
`shopkit/scales|trophy_shelf|peacock|fountain|easel|bench|stall_*|shelf`, `rank/house_*`, `fish/old_boot|seaweed`,
`ui/ribbon`, `ui/stamp_*`, `ui/feather_1..3`, `ui/letter_sealed|letter_open`, `ui/sealer`, `ui/sundial`, `ui/plate`,
and `fx/*` (bobber, splash, sparkle, puff, coin_pile, star, fish_shadow_s|m|l, ripple, confetti_*).
Fish shadows are pre-faded to 60% alpha. The compass house crest shows tiny cardinal marks on its dial.


## Weight

Files listed above: 14.36 MB.

## Art pass 3: landed, not yet wired (2026-12-01)

Painted by `scripts/generate_assets6.py` (same pipeline as wave 5; `backend/.venv/bin/python scripts/generate_assets6.py list|gen|cut|kit`). 17 model calls. Every file below is NEW; nothing existing was touched. Backend tests `test_every_painted_piece_is_in_the_registry_with_a_perk` and `test_every_persona_has_art_and_every_good_has_faces` still pass with these files on disk.

### A. Market Wars banner (shop kit piece `banner_wars`)

| Path | px | Use |
|---|---|---|
| `shopkit/pending/banner_wars.webp` | 303x512 | Shopfront layer: long forest-green swallow-tailed banner, gold fringe, gold bell-in-laurel emblem, on a pole held by a wrought-iron bracket at its RIGHT end. One drawing for all three fronts (layers are not per tier). |
| `ui/icon_banner_wars.png` | 256x256 | The piece's icon, cut from the banner itself. The current `ui/icon_banner` is a cream/sage wheat pennant and does NOT match the banner over the door; use this one instead. |

**Why it is in `pending/`:** `test_balance_v3` fails on any `shopkit/*.webp` that no piece claims as its `layer`, and `banner_wars` has `layer=None`. The glob is not recursive, so `pending/` is safe. **To wire it (one change, fix-backend + fix-shop together):**
1. `git mv frontend/public/assets/shopkit/pending/banner_wars.webp frontend/public/assets/shopkit/banner_wars.webp`
2. In `services/shopkit.py` set `layer="banner_wars"` and `icon="ui/icon_banner_wars"` on the `banner_wars` piece (it stays `where="front"`, slot `banner`).
3. Add this entry to `shopkit/kit.json` under `"pieces"` (printed by `generate_assets6.py kit`; it hangs off the upper-left corner, mirroring the sign on the right, clear of bunting, awning and the yard pieces):
```json
"banner_wars": {"slot": "shopkit/banner_wars", "file": "/assets/shopkit/banner_wars.webp", "px": [303, 512],
 "spot": "banner", "z": 8,
 "on": {"front_base":  {"x": -0.04, "y": 0.285, "w": 0.23, "anchor": "top"},
        "front_fine":  {"x": -0.04, "y": 0.285, "w": 0.23, "anchor": "top"},
        "front_grand": {"x": -0.04, "y": 0.285, "w": 0.23, "anchor": "top"}}}
```
   Also add `"banner_wars": ("shopkit/banner_wars", "banner", 8, _p(-0.04, 0.285, 0.23))` to `KIT` in `generate_assets5.py`, or a later `generate_assets5.py kit` will drop it again. Checked composed on all three fronts with a full kit: it collides with nothing. Shops need ~25% free on the left (already the rule).

### B. Market Wars finale

| Path | px | Use |
|---|---|---|
| `rank/wars_champion.webp` | 289x512 | The Bell of the Wars: brass bell in a carved walnut frame, one gold crown on top, laurel garland, six ribbons in the house colours. The ending moment for a single winning house. |
| `rank/wars_shared.webp` | 290x512 | Same trophy drawn identically, crowned by TWO small crowns joined by one laurel wreath. Show it on a dead heat. |

Swap in place (same size and frame, so no jump). Taller than the rank medallions (512 high, not 384): size by height.

### C. The lighthouse

| Path | px | Use |
|---|---|---|
| `events/lighthouse_fund.png` | 600x340 | Event card for the announcement ("The town means to build a lighthouse"): the Guildmaster on the quay by an easel picture of the lighthouse, open donation chest, townsfolk reaching for purses, the bare rocky point across the water. |
| `events/lighthouse_lit.png` | 600x340 | "The lighthouse is lit" card AND the dawn-condition art for `kind:"lighthouse"` (dawn conditions use `events/*` like every other condition): dusk harbour, the lit lighthouse beaming over the water, a cheering crowd on the quay. |
| `ui/lighthouse_building.png` | 384x335 | Teaser while the fund is open: the tower two-thirds built in scaffolding with ladders and a hoist, the unlit lantern room waiting on the rocks. For the Guild Hall fund panel and the dawn "fund closes" / "will be lit" tiles. |
| `ui/lighthouse_lit.png` | 191x384 | The finished lighthouse with its lamp lit (gold halo baked in). For the lit state of the same panel, the Project tab, or a small sprite anywhere. |

Backend (fix-backend): in `dawn.py` set `"art": "events/lighthouse_lit"` on the `kind:"lighthouse"` condition, `"art": "events/lighthouse_fund"` on the open-fund and funded calendar entries (or `ui/lighthouse_building` if the tile wants a sprite, not a card), and add `(r"lighthouse", "events/lighthouse_lit")` to the `event_art` table ABOVE the festival rule (the festival regex matches "lantern"). The announcement post's title can map to `events/lighthouse_fund` with `(r"means to build a lighthouse|lighthouse fund", ...)` placed before it. Frontend `model.eventArt` needs the same two rules if it still picks art on the client.

**The lit hub (full repaint, layout identical).** For every hub state there is now `town/<variant>_lit.webp` (1400x1738) and `town/<variant>_lit_sm.webp` (720x894): `day, dusk, night, tournament, rain, festival, smog, drought`. Each is the shipped painting with ONE change: a white-and-terracotta lighthouse with its lamp lit on the paved end of the quay in the bottom-right corner (about x 0.82-0.97, y 0.70-0.99, in front of the tavern's right corner). Method: the model added the lighthouse to the shipped hub; that edit was aligned (1 px) and only a feathered mask around the lighthouse and its glow was composited onto the shipped painting, so everything outside the lower-right corner is the shipped pixels (mean difference outside the mask is WebP noise, ~2/255). No tap target moves; the tavern spot (0.8, 0.74) is untouched in shape, only partly overlapped at its lower right by the lighthouse. Ambient anchors in `TownMap.tsx` (glints, lamps) all still sit on what they did. One thing to look at once it is wired: the Tavern's name plaque (`lx 0.79, ly 0.872`) sits just left of the lighthouse base and may overlap its rocks on narrow screens; nudging that plaque left a little (or leaving it, since plaques draw on top) is a frontend call.
**Wiring (fix-shell):** when the world's lighthouse is lit (`world.config.town_perks.source == "lighthouse"`, i.e. from the lit day on), use `townArt(variant)` with `_lit` appended: `/assets/town/${variant}_lit${small ? "_sm" : ""}.webp`. Every variant has its `_lit` twin, so it is a pure filename switch with no fallback needed. The crossfade in `Paint` already handles the switch on the lighting night.

### D. Eight more townsfolk (Shop Rush)

Same hand, crop and scale as `folk/*` (waist-up, transparent, longest side 512). Names, temperaments, speech, persona type, goods and sample lines are in **`folk/new_folk.json`** (sidecar for fix-backend: add each as `Persona(id, name, "townsfolk", portrait)` in `template.FOLK`, map its `type` in `rushfolk.PERSONA_TYPE`, and add it to some `template.GOOD_BUYERS` tuples from its `buys`).

| Path | px | Proposed name | Type | Depicts |
|---|---|---|---|---|
| `folk/beekeeper.webp` | 415x512 | Auntie Clover | shopper | Plump beekeeper, straw hat with veil pushed back, honey pot, a bee on her shoulder. |
| `folk/lamplighter.webp` | 444x512 | Old Wick | regular | Very tall stooped old lamplighter in a green coat with his brass-tipped pole. |
| `folk/mother.webp` | 380x512 | Meera Swift | thrifty | Young mother in a mustard shawl, sleeping baby in a sling, counting coins. |
| `folk/painter.webp` | 389x512 | Lin Ochre | shopper | Small round young painter, terracotta beret, spattered smock, palette and brush. |
| `folk/stable_lad.webp` | 297x512 | Kit Tolley | regular | Gangly teenage stable boy, straw in his hair, patched cap, horseshoe. Narrow sprite. |
| `folk/ratcatcher.webp` | 381x512 | Ferris Nip | thrifty | Wiry rat-catcher, crooked hat, a terrier poking out of his coat. |
| `folk/clockmaker.webp` | 372x512 | Master Tock | flush | Neat elderly clockmaker, jeweller's loupe over one eye, open pocket watch. |
| `folk/dandy.webp` | 409x512 | Sir Percival Fopp | flush | Vain young dandy, glossy curls, huge cravat, mustard brocade coat, hand mirror. |

### E. Instructor console icons (`RulesChips`)

256x256 PNG, the `ui/icon_*` contract. Replace the shared `ui/icon_scale` and the emoji glyphs with one icon per meaning (pass `glyph=""`):

| Path | Chip meaning | Depicts |
|---|---|---|
| `ui/icon_shock.png` | supply shock (`rules.yields`, "gathering at N%") | Wheat sheaf under a small storm cloud with lightning. |
| `ui/icon_ceiling.png` | price ceiling (`rules.ceilings`) | Coin stack pressed down by an iron bar on top. |
| `ui/icon_floor.png` | price floor (`rules.floors`) | Coin stack standing on a stone ledge. |
| `ui/icon_tax.png` (existing) | tax (`rules.taxes`) | Keep; drop the 🏛️ glyph. |
| `ui/icon_subsidy.png` (existing) | subsidy (`rules.subsidies`) | Keep; drop the 🎁 glyph. |
| `ui/icon_levy.png` | soot levy (`rules.smog_tax_per_unit`) | Red-brick factory chimney with smoke and a coin at its foot. (`ui/icon_smog` stays for the smog LEVEL plaque.) |
| `ui/icon_fish_closed.png` | fishery closed (`fishing.closed`) | Fish with a terracotta prohibition bar across it. |
| `ui/icon_quota.png` | fishing quota (`fishing.quota`) | Wicker basket holding exactly three fish. |
| `ui/icon_lighthouse.png` | extra: Project tab / lighthouse fund | Small striped lighthouse with a lit lamp (red-and-white stripes: an icon, not the exact hub lighthouse). |
| `ui/icon_wars.png` | extra: Wars tab | Brass hand bell crossed with laurel. |

### Not done / caveats
- The banner is one green champion's banner, not one per winning house.
- `ui/chest_open.png` (an older piece) has a pink blob at its upper left; not touched here.
