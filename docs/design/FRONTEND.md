# FRONTEND: the Agora 2 shell (stage 1)

For stage-2 builders. Everything here is on disk under `ROOT/frontend/src` and was driven with Playwright at
390x844 and 1280x800 against the frozen v1 API (:8000), a live v2 backend (dawn, errands, dev kit) and the Lab.
`npx tsc --noEmit` is clean and `npm run build` succeeds.

Quick look, no login: `http://localhost:5173/?lab` (the gallery) and `/?lab=shell&variant=night&place=market`
(the real shell on fixtures). Point Vite at another backend with `AGORA_API=http://localhost:8011 npm run dev`.

## 1. Layout of `frontend/src`

```
main.tsx            /?lab -> game/lab/Lab (lazy chunk); otherwise App
App.tsx  app.css    auth, magic link (?magic=), demo entry (?demo=student|instructor), world picker
api.ts              api.get/post/del, api.maybe (404/405/501 -> null), ApiError, worldSocketUrl, PlayerState
styles/tokens.css   every colour, radius, shadow, z-layer and timing as a CSS variable
styles/base.css     the `.a2` root, type helpers, layout helpers, shared keyframes
juice/              sfx.ts, haptics.ts, fx.tsx (+ <FxLayer/>), RollNumber.tsx, motion.ts
ui/                 atoms.tsx, Sheet.tsx, Scene.tsx, icons.tsx, hooks.ts, ui.css
game/
  Game.tsx          Game (live) and GameShell (the rails, stage and overlay layers); game.css
  store.ts          the zustand store: state, routing, toasts, moments, Pip, socket
  model.ts          pure readers over /state with v1 fallbacks (rank, badges, errands, dawn adapter...)
  types.ts          GameState (every v2 field optional), Moment, DawnReport, Errand, Signals...
  places.ts         THE place registry: ids, names, hotspots, scene crops, nav slots, town paintings
  places/           index.tsx (id -> component), PlaceScene.tsx, legacy.tsx (v1 screens in the new Scene)
  hud/              Hud, Nav, Toasts, Menu (MenuSheet, GuideSheet)
  town/             TownMap (pure), TownView (wired), Today, Feed, town.css
  moments/          MomentStage (director + achievement/event/rank/card), Dawn, Chest, Crates, moments.css
  pip/PipSheet.tsx  Pip's perch: the v1 chat/quiz panel in a Sheet (never auto-opens)
  tour/             GameTour (the demo tour as a docked card)
  dev/              DevDrawer (only when state.world.dev)
  fixtures/         fixtureState, fixtureSignals, fixtureDawn(Raw), fixtureMoments, fixtureEvents...
  lab/              Lab.tsx (gallery + fixture shell), lab.css
legacy/             the v1 screens, moved as they were: places, pip, study, town, ui
instructor.tsx, tour.tsx, theme.css    v1, untouched in behaviour (the instructor console still uses them)
```

## 2. The shell, and why the v1 shell bugs cannot come back

`GameShell` is a fixed flex column: `Hud` (rail), `main.a2-main` (the stage; exactly one view, absolutely
positioned, scrolls itself), `Nav` (rail, phones only; on desktop the HUD carries the tabs). Rails are opaque and
are siblings of the stage, so the nav cannot ride the page and nothing sits translucent over content.

Everything that floats is its own body-level layer (a React portal), ordered by the `--z-*` tokens:

| layer | z token | who |
|---|---|---|
| sheets | `--z-sheet` 40 | `<Sheet>` (menu, guide, Pip, dev drawer, your sheets) |
| toasts | `--z-toast` 50 | `<Toasts/>`: one stack, max three, above the nav and above sheets |
| moments | `--z-moment` 60 | `<MomentStage/>` |
| fx | `--z-fx` 70 | `<FxLayer/>`, never catches a tap |

Do not add `position: fixed` or a z-index of your own inside a place. If something must float, it is a Sheet, a
toast, a moment or an fx call. Pip lives in the fifth nav slot and opens a Sheet; he never covers a control and
never opens by himself (the daily auto-open quiz is gone).

Routing is `#/{worldId}/{place}` (town has no suffix). `go(place)` pushes one history entry when leaving town
and replaces it when hopping place to place, so browser Back always lands on the town. Old v1 ids (`study`,
`puzzle`, `merchant`, `boards`, `work`...) resolve through `aliases` in the registry. `#/{wid}/god` is the
instructor view for an instructor who is also enrolled.

## 3. Add or replace a place

1. Write the screen as a component with no props. Wrap it in `PlaceScene`:

```tsx
// game/places/Market.tsx
import { PlaceScene } from "./PlaceScene";
import { useGame, game } from "../store";
import { Btn, Paper } from "../../ui";
import { fx, sfx } from "../../juice";

export function Market() {
  const state = useGame((s) => s.state)!;
  const wid = useGame((s) => s.wid)!;
  return (
    <PlaceScene place="market" sub={`${state.goods.length} goods trading today`}>
      <Paper>...</Paper>
    </PlaceScene>
  );
}
```

2. Register it in `game/places/index.tsx`: `market: Market,` (replacing `MarketPlace` from `legacy.tsx`). That
   is the whole swap. Delete the legacy wrapper once nothing imports it.
3. A NEW place also needs a row in `PLACES` (`game/places.ts`): `id` (lowercase letters only, it is in the URL),
   `name`, `short`, `blurb`, `crop` (the header crop from the town painting), optional `scene` (a dedicated
   painting from `assets/scenes`), optional `spot` (puts it on the map) and `aliases`. Add the id to `PlaceId`.

`PlaceScene` gives you the painted header band (the scene painting if it exists, else a crop of whichever town
repaint is showing), the title, the back button and the entrance transition. Props: `place`, `title?`, `sub?`,
`art?` (override the painting), `actions?` (right side of the top bar), `narrow?` (640px reading column),
`bandExtra?` (nodes painted inside the band, e.g. a character). Content is a flex column with a 12px gap, capped at
1120px. The generic `Scene` in `ui/` takes the same props plus `onBack` for screens that are not in the registry.

After any action that changes money, effort or goods: `await game().refresh()` (and `refreshSignals(true)` if a
hub badge may have changed). Never set a balance on the client; perform it with `fx` and let `/state` confirm it.

## 4. Store API (`game/store.ts`)

```ts
const coins = useGame((s) => s.state?.player.coins);   // subscribe to a slice (components)
const { go, notify, refresh } = game();                // actions and a snapshot, anywhere
```

| member | what it is |
|---|---|
| `state: GameState \| null` | `/state`, re-read every 20s while visible, on focus, and on `day_closed` |
| `signals: Signals` | light town reads behind badges and Today: Crier posts, standings, shop, puzzle, errands |
| `wid`, `status` | world id; `"idle" \| "loading" \| "ready" \| "forbidden"` (instructor) `\| "error"` |
| `place`, `from` | where you are and where you just were |
| `refresh(): Promise<GameState \| null>` | re-read `/state`; also detects chest, achievements, rank-up, dawn |
| `refreshSignals(force?)` | re-read the town reads (45s TTL unless forced); also detects event cards |
| `go(place, { replace? })` | navigate; accepts old ids |
| `notify(msg \| { message, tone?: "info" \| "good" \| "error", sound? }, isError?)` | a toast (v1 signature still works) |
| `pushMoment(m \| m[], { front? })`, `nextMoment()` | queue full-screen moments; a `key` dedupes |
| `openPip(mode?: "chat" \| "check")`, `closePip()` | Pip's sheet |
| `checkDawn(force?)` | fetch `GET /dawn` and stage it; `force` replays it |
| `markCrierRead()` | local read cursor, plus `POST /crier/read` on v2 |
| `socket` | `"off" \| "connecting" \| "open"`; reconnects with backoff, gives up on 4401/4403 |
| `offline` | true in the Lab: nothing may call the API |
| `devOpen`, `setDevOpen`, `devVariant` | playtest drawer state; `devVariant` forces a repaint on this device |

Also exported: `onWorldEvent(fn)` (subscribe to socket messages such as `trade` and `day_closed`; returns
unsubscribe), `useVariant()` (the repaint the town is wearing), `parseHash()`, `hashFor()`. In dev builds
`window.__a2` is the store (`__a2.getState()` in the console).

`game/model.ts` is where `/state` is read. Use it instead of touching optional fields directly: `rankOf(state)`,
`houseOf`, `streakOf`, `variantOf`, `headlineOf`, `badgesOf` (the map and nav badges), `errandsOf`, `feedOf`,
`standingsOf`, `crierUnread`, `portraitUrl("avatars/a07")`, `artSlug("events/festival")`, `normalizeDawn(raw)`,
`dawnCards(report)`, `RANKS`. Every reader has a v1 fallback, so the game runs against the old API: no renown
means a quiet rank ring, errands are derived from the puzzle, the shop and the Crier, the dawn is skipped.

What is remembered per device (localStorage): `a2_dawn_{player}` (last world day whose dawn played),
`a2_chest_{player}`, `a2_rank_{player}`, `a2_events_{player}` (event cards seen), `a2_crier_{player}`,
`a2_streak_{player}`, `agora_ach_{player}`, `a2_muted`.

## 5. Juice (`import { sfx, fx, haptic, RollNumber } from "../../juice"`)

```ts
sfx.play("ching");                       // 23 cues: tap press tick pop coin coins ching bell chime success star
                                         // whoosh page thud stamp open fanfare rankup dawn deny sad plop coo
sfx.toggle(); sfx.muted; useMuted();     // mute is persisted; it also quiets haptics
haptic("success");                       // tap press tick success heavy error coin, or a ms pattern

fx.coins({ from: e, amount: 149 });      // coins arc to the HUD purse, "+149" floats, the purse bumps
fx.coins({ from: el, amount, to: "purse", quiet: true, onDone });
fx.fly({ src: "/assets/goods/bread.png", from: el, to: "purse", n: 3 });
fx.burst({ at: el, kind: "spark" | "dot" | "confetti", n: 12, dist: 70 });
fx.confetti();
fx.floatText({ at: el, text: "+15 renown", tone: "gain" | "loss" | "star" | "note", coin: true });
fx.shake();  fx.bump("purse");  fx.ring({ at: el });

<RollNumber value={coins} />             // counts to its new value; useRoll(value) for custom markup
```

A point (`from`, `to`, `at`) is an Element, a mouse or pointer event, `{x, y}`, or the name of a registered
target: any element with `data-fx-target="purse" | "effort" | "streak"` (the HUD registers all three; a moment
registers its own nearer purse). Amounts must be what the server returned. All of it honours
`prefers-reduced-motion` (`reducedMotion()`), and `Btn`, `IconBtn`, `Chip`, `Seg`, `Stepper` and pressable `Paper`
already play their own tap sound and haptic, so do not add one on top.

For component motion use `motion/react` (`motion.div`, `AnimatePresence`), as the shell does.

## 6. Atoms (`import { ... } from "../../ui"`)

| atom | use |
|---|---|
| `Btn` | `variant`: `gold` (the ONE primary on a view, pressed lip) `paper` (default) `sage` `terra` `forest` `wood` `ghost`; `size`: `sm md lg`; `block`, `icon`, `busy`, `shine` (moving glint on the next thing to do), `sound` |
| `IconBtn` | round icon button: `label` (required, accessible name), `icon`, `size="sm"`, `dark` |
| `Paper` | the card. `tone`: `card solid gold forest sunk`; `pad`: `md tight flush`; pass `onClick` and it presses |
| `Sheet` | bottom sheet on phones, dialog from 760px. `open`, `onClose`, `title`, `sub`, `icon`, `footer`, `wide`, `locked`, `label` |
| `Scene` | the painted-band screen wrapper (see section 3) |
| `Stepper` | the replacement for every number input: `value`, `onChange`, `min`, `max`, `step`, `size="sm"`, `block`, `coin`, `format`, `label`; hold to repeat |
| `Seg` | two to four exclusive views: `value`, `options: {id, label, icon?, count?}[]`, `onChange` |
| `Chip` | filter or toggle: `on`, `icon`, `count` |
| `Tag`, `Badge`, `Eyebrow`, `Plaque` | small labels; `Tag tone`: `gold sage terra forest rose`; `Plaque tone`: `wood paper forest` |
| `Meter` | `value`, `max`, `tone`: `gold terra forest rose`, `size="lg"`, `label` |
| `Price`, `PriceTag`, `Coin` | coin + number inline; the punched paper tag (`size`: `sm lg`, `tilt`); the painted coin |
| `Portrait` | `name`, `src?` (painted) else a wax seal with initials, `size`, `ring` (0..1 rank progress), `badge` |
| `GoodIcon` | `good="bread"`, `size`; falls back to a lettered seal |
| `Art` | an `<img>` that hides itself or shows `fallback` on a 404: use it for every new art slot |
| `Empty`, `Loading`, `Field` | nothing-here panel; a waiting line; a labelled text input |
| `Icon.*` | line icons: back close menu check plus minus chevron lock soundOn soundOff globe door wrench help eye clock up down refresh |
| hooks | `useIsDesktop()` (900px), `useMedia(q)`, `useFlash(trigger)`, `useModalKeys(ref, active, onClose)` |

```tsx
<Sheet open={open} onClose={close} title="Set your price" icon={<GoodIcon good="bread" size={40} />}
       footer={<Btn variant="gold" block onClick={save}>Tag it at {price}</Btn>}>
  <PriceTag value={price} size="lg" />
  <Stepper value={price} onChange={setPrice} min={1} max={999} coin block label="Price per loaf" />
</Sheet>
```

New art families are `.webp` with their natural aspect (`assets/{scenes,avatars,folk,shopkit,rank,fish}`, see
`ASSETS.md`); `pip/` and `ui/` stay `.png`. Painted assets only, never emoji, for anything that is an icon.

## 7. CSS conventions

- Every new class is prefixed `a2-` and lives under a `.a2` root (the shell, sheets, moments and the Lab each
  set one). BEM-ish: `.a2-thing`, `.a2-thing__part`, `.a2-thing--variant`, state as `.is-on`.
- The v1 sheet (`theme.css`) only styles bare elements that have NO `a2-` class
  (`button:where(:not([class*="a2-"]))`), and the v2 button reset is `:where()` (zero specificity). So: give
  every new `<button>` an `a2-` class and it starts clean; a single-class rule is enough to style it.
- Legacy markup sits inside `.a2-legacy`; do not reuse v1 class names (`panel`, `row`, `col`, `plaque`...) in new
  screens, and do not extend `theme.css`.
- Colours, radii, shadows, timings and z-layers come from `styles/tokens.css` (`--parch --paper --ink --forest
  --wood --terra --sage --gold --rose --sky`, each with `-d` shades; `--r-sm..xl`; `--spring --out`;
  `--shadow-card --shadow-float`; `--z-*`). Type: `--f-display` (Fraunces: titles, hero numbers, with
  `font-variant-numeric: tabular-nums`) and `--f-ui` (Inter, 15px body, 13px floor).
- Helpers in `base.css`: `.a2-h` (h1-h4), `.a2-hero`, `.a2-eyebrow`, `.a2-body`, `.a2-small`, `.a2-num`,
  `.a2-up` / `.a2-down` (text tones), `.a2-row`, `.a2-col`, `.a2-grow`, `.a2-spacer`, `.a2-parchment`.
- Phone first. The one layout breakpoint is 900px (`DESKTOP_QUERY`); sheets become dialogs at 760px.
- Each feature folder owns one stylesheet imported by its component (`town/town.css`, `moments/moments.css`).
  A place's styles go beside the place.

## 8. The town hub

`TownMap` (pure: `variant`, `badges`, `onPick(place, el)`, `quiet`, `still`) draws the painting, the ambient
layer and ten hotspots. `TownView` wires it to the store and lays out the page: on phones the map fills the width
with the Today tray under it; from 900px the map is a framed painting with a Today panel on the left and, from
1181px, the Around-town panel (lead story, feed, standings) on the right. Leaving town pushes the camera in on
the building you tapped; coming back pulls out from it.

Paintings: `public/assets/town/{day,dusk,night,rain,festival,drought,smog,tournament}.webp` (1400x1738, under
350KB) plus `_sm` versions (the instant placeholder and the Lab thumbnails). `variantOf(state)`: the server's
`world.variant` when present, else the player's clock (dusk from 17:00, night from 20:30 to 05:30). Repaints
crossfade. Ambient life is CSS only: chimney smoke, pigeons, water glints, drifting cloud shadow, lamp twinkle at
dusk and night, stars, rain, smog haze, festival confetti; all off under reduced motion.

Hotspot table (`game/places.ts`; fractions of the painting's width and height; `r` is the tap radius as a
fraction of the width; `lx, ly` is the plaque centre). One table serves all eight repaints.

| id | plaque | x | y | r | lx | ly |
|---|---|---|---|---|---|---|
| guild | Guild Hall | .535 | .115 | .115 | .535 | .218 |
| roost | Pip's Roost | .865 | .185 | .095 | .862 | .345 |
| workshop | Workshop | .285 | .235 | .115 | .262 | .318 |
| shop | Your Shop | .195 | .490 | .125 | .165 | .632 |
| crier | The Crier | .430 | .430 | .070 | .432 | .352 |
| ring | Auction Ring | .665 | .450 | .110 | .672 | .535 |
| market | Market | .485 | .625 | .140 | .487 | .722 |
| caravan | Caravan | .900 | .555 | .095 | .885 | .652 |
| tavern | The Tavern | .800 | .740 | .125 | .790 | .872 |
| docks | The Docks | .360 | .885 | .140 | .300 | .925 |

Badges come from `badgesOf(state, signals, crierSeenDay)`: crier (unread count), roost (Pip has something),
shop (shelves bare, or sold overnight), market (open stalls), tavern (today's board waiting), workshop (effort
will spill at dawn), caravan (a traveller wants a word), guild (chest ready, renown to collect, errands left).
To add one, return it from `badgesOf`; the map, the nav and the desktop tabs all read the same object.

## 9. Moments (`game/moments`)

```ts
game().pushMoment({ kind: "achievement", name: "Silver Tongue", blurb: "Talked a caravan trader down by a fifth." });
game().pushMoment({ kind: "event", title: "The Lantern Festival opens", body: "...", means: "...", art: "festival", variant: "festival" });
game().pushMoment({ kind: "rankup", from: "Shopkeeper", to: "Trader", index: 3, perks: ["A fourth dressing slot"] });
game().pushMoment({ kind: "card", eyebrow: "A letter", title: "...", body: "...", art: "/assets/events/charter.png", cta: "Read on" });
```

Kinds: `dawn` (report), `chest` (streak purse), `crates` (errand chest: pick one of three; calls
`POST /errands/claim` unless given a `result`), `achievement` (`trophy: true` for the big one), `event`, `rankup`,
`card`. One plays at a time; tap anywhere, Enter or the button continues; Escape skips. The shell queues them by
itself from `/state`: the streak purse (`daily_bonus`), new achievements, a rank increase, event cards
(`world.conditions` with art, or a fresh Crier headline with art on v1), and the dawn.

Dawn: when `state.dawn.pending` and this device has not played that world day, `GET /dawn` is fetched,
`normalizeDawn` turns `services/dawn.report` into a `DawnReport`, and `Dawn.tsx` plays one card per section that
has something to say: opening, till, works, stalls, movers, worth and standing, headline, forecast, errands and
teaser. It plays before the day's other rewards and `POST /dawn/seen` is sent when it ends. To add a card: add
the section to `DawnReport` (types.ts), fill it in `normalizeDawn`, list it in `dawnCards`, render it in
`Dawn.tsx`. To write a new moment: add a member to the `Moment` union, a component taking `{ m, ctx }` that
renders inside `<MomentFrame ctx={ctx} foot={...}>`, and one line in `MomentView`. `ctx.bind(fn)` sets what a tap
anywhere does; `ctx.done()` ends the moment.

## 10. Playtest kit

- `/?lab`: atoms, the soundboard and every fx, the eight repaints, the shell at phone and desktop widths (true
  iframes, so media queries are real), each place's scene header, HUD states, every moment, the dev drawer.
- `/?lab=shell` plus `variant=`, `place=`, `hud=0..3`, `dev=1`, `moment=<key of fixtureMoments>`: the real shell
  on fixtures, good for Playwright. Lab places are stubs; pass your own `views` to `GameShell` to mount a real
  place against fixtures.
- The dev drawer (wrench in the HUD and in the menu, only when `state.world.dev`): grant coppers, effort and
  renown, the four presets from `GET /dev/presets`, next day, skip 3 days, tick the market, set week, world
  scene (festival, drought, smog, tournament, clear), dress the class, a device-only repaint override, replay
  dawn, and every moment from fixtures. All server calls go through `api.maybe`, so a server without the kit
  answers with a toast.

Fixtures (`game/fixtures/index.ts`): `fixtureState(deepPartial?)` (a mid-course v2 merchant), `fixtureStateV1()`,
`fixtureSignals`, `fixtureErrands`, `fixtureFeed`, `fixtureStandings`, `fixtureDawnRaw` (server shape) and
`fixtureDawn` / `fixtureDawnQuiet` (through the adapter), `fixtureCrates`, `fixtureEvents` (one per painting),
`fixtureMoments` (keyed), `fixtureHudStates`, `FIXTURE_WID`.

## 11. Still v1 inside the new shell

The ten places are the v1 screens (`legacy/*.tsx`) inside `PlaceScene`, with v1 forms, native selects and number
inputs: Market, Shop, Workshop, Docks, Tavern (Common Threads), Pip's Roost (Study), Crier, Guild Hall (with
Standings as a second tab), Caravan (the visitor haggle and, in week 1, the trade route), Your Story. The
Auction Ring is a placeholder. Pip's sheet is the v1 chat and quiz panel. Nothing in the shell calls the
economy endpoints in `ECON.md` yet (board, lane, pulse, meals, catalog): those belong to the places that use them.

## 12. Round "fun2" additions (fix-shell)

- `game/moments/events.ts`: the KIND of a piece of news decides its painting and its explainer. `kindOfTitle(title)`,
  `artForKind(kind, title)`, `meansFor(kind, cond, state)` (filled in from the reader's pack), `tidyTitle`, `inForce(state)`
  (the "Still in force" chips), `endedSince`. `Headline.event` and the `event` moment's `event` carry the kind. Never pick
  an explainer from art or from a word in a headline.
- Crier Extras (`store.detectEvent`): once, on the morning a thing starts, and always after the Day card (`dawnGate`).
  A rule with no `since_day` is a card only for a device that was already here when it appeared. Everything else in
  force is the Today panel's "Still in force" line and a line on the dawn's news tile.
- The morning: card by card only when the report has four sections or fewer (and never more than five cards);
  otherwise the cover and one page. The till card ends on `NightLedger` (shelves, rent, works upkeep, soot levy, net).
- Moments added: `finalbell` (`moments/Finale.tsx` `FinalBellMoment`: toll, shields racing up their poles, yours and
  the honours) and `lighthouse` (`LighthouseMoment`: dark town, tap the lamp, givers through the beam, one personal
  line). Both are staged by `store.checkDawn` before the dawn. `crates` takes `offer` (the kind in each crate): marked
  crates. Lab keys: `finalBellWon`, `finalBellLost`, `lampLit`, `lampLitFree`, `cratesMarked`, `cratesStock`, `eventTax`,
  `eventBoom`.
- Pip's perch: `PerchDock` (phones: an in-flow row above the nav) and `PipPerch` (desktop bubble, only where nothing is
  underneath). `pipSay(kind, vars, { place, action, sticky, onShown, stale })`. `game().openChest()`.
- Town: `townArt(variant, small, lit)`, `TownMap lit`, `WarsRibbon` above the map on phones during the Wars, the chest
  card at the top of Today when all three errands are done, `nearYou(state, signals)` rows on the live card.
- Naming: "bell" is the shop's (the rush bell, bell tokens). The Ring's daily allowance is "carts to call".

## 13. Stage 5 additions (fix-shell)

- **The morning on a phone is three beats** (`moments/Dawn.tsx`, under 760px): the night (`NightBeat`: the rolling total, the ledger with the lease
  and the levy, who walked, and a `StandingStrip` that unfolds the ladder), the reveal (yesterday's call, sealed), and today (ONE lead chosen by
  `model.dawnLead(report)` over the first errand). Everything else sits behind "The rest of the night". Wide screens keep the tiles. To put a new
  thing on the morning: add it to `DawnReport`, fill it in `normalizeDawn`, give it a card, add it to `dawnLead` and to both page branches.
- **One snapshot per fact.** Standing gaps are printed only when the live place equals the close's place; the movers quote the settled price
  (`day_price*`, or the two prices yesterday's call was judged on); `report.projectNow` (the fund as it stands, fetched by `checkDawn`) overrides a
  stale lighthouse tile, headline and Pip line; `endedSince` reports a spell only on the morning it ended.
- **Special mornings**: `OpenCard` names a new week (`model.WEEK_OPENS`, a hand mirror of template unlock weeks) and the last day of the Wars
  (`model.warsToday`). `firstMove` checks the Wars objective before the effort rule and may carry its own `cta`.
- **Stage 5 blocks on the dawn**: `till.rent` lease (`fixed`, `share_pct`, `takings`), `till.levy`, `patrons`, `caravan_order`, the prize cart
  (`GET /ring` `prize`), a bell token's `converted` line. Cards: `PatronCard`, `OrderCard`, `PrizeRow`, `WeekCard`, `MoverLead`; `BrassPlaque` is exported.
- **The Patrons' Wall in the shell**: `patronOf(state)` (`player.patron`); a plaque and a menu item in `MenuSheet`; a brass tag under Your Shop on the
  map (`TownView`, `.a2-mappatron`). All open `guild?room=patrons`.
- **Moments wait for timed games** (`MomentStage` `BUSY_SELECTOR`): a Ring cart, a haggle in mid-parley, `[data-moment-hold]`. Capped at 150 seconds.
- **Store**: `refresh(fresh?)`; `shopSeenDay` (the "sold yesterday" badge goes once the shop is visited); Crier Extras are skipped when the morning
  was read on another device or this is the device's first look; news kinds `patron`, `prize`, `order` (`moments/events.ts`).
- **Crates**: the stage-5 `chest.offer` (`label`, `icon`, `good_id`) and rewards (`stock`, `fish`, `kit` with `piece`).
- **Lab**: section "Something to want" (`lab/stage5.ts`, `Stage5Section.tsx`). Moment keys `dawn5`, `dawn5Week`, `dawn5FinalDay`, `dawn5FundFull`,
  `dawn5FirstPatron`, `crates5`, `crates5Kit`, `eventPatron`, `eventPrize`; shell query `patron=mine|first`.
- Per-device keys added: `a2_shopseen_{player}`.
