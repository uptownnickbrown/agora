/* Types for the v2 game shell. The server's /state grows in stages, so every
   v2 field is OPTIONAL here and read through game/model.ts, which supplies a
   sensible fallback when a field is missing (the frozen v1 API has none). */
import type { PlayerState } from "../api";
import type { PlaceId, TownVariant } from "./places";

export type RankName = "Peddler" | "Hawker" | "Shopkeeper" | "Trader" | "Merchant" | "Magnate";

/** `player.rank` as services/renown.rank_view sends it. */
export interface ServerRank {
  id?: string;
  name?: string;
  index?: number;
  floor?: number;
  next_at?: number | null;
  next?: string | { name?: string; at?: number } | null;
  to_next?: number;
  progress?: number;
  slots?: number;
}

export interface Errand {
  id: string;
  /** the town swapped this in for one that could no longer be done today */
  swapped?: boolean;
  title: string;
  /** optional second line */
  detail?: string;
  done: boolean;
  progress?: number;
  goal?: number;
  /** renown (or other) reward shown as a chip */
  reward?: string | number | null;
  /** where tapping the errand takes you */
  place?: PlaceId | string | null;
  /** true once its reward has been collected */
  collected?: boolean;
}

export interface FeedItem {
  id?: string | number;
  kind?: string;
  /** who it is about (a classmate or townsperson) */
  who?: string | null;
  portrait?: string | null;
  text: string;
  day?: number;
  place?: PlaceId | string | null;
  good?: string | null;
}

export interface Headline {
  title: string;
  body?: string;
  kind?: string;
  /** an event painting slug such as "festival" (the server sends "events/festival"; model.artSlug trims it) */
  art?: string | null;
  day?: number;
  /** "what this means for you", when the news is an event */
  means?: string;
  /** the kind of event the news is (a tax, a boom, a drought), when it is one: picks the painting and the explainer */
  event?: import("./moments/events").EventKind | null;
  /** rules and spells that carry on from earlier days, as short labels ("Still in force") */
  still?: string[];
  /** spells that ended on the day that closed ("Over since yesterday") */
  over?: string[];
}

/** A merchant's plaque on the Patrons' Wall, in brief (GET /state `player.patron`, Shop Row rows, GET /profile). */
export interface PatronBrief { total: number; plaques?: number; first_patron?: boolean; best?: { tier?: string; fixture?: string } | null }

export interface Standing { merchant: string; net_worth: number; you?: boolean; pos?: number; portrait?: string | null; shop_name?: string | null }

/** The hub flags /state carries in v2 (api/student._badges). */
export interface ServerBadges {
  crier_unread?: number;
  puzzle_open?: boolean;
  check_ready?: boolean;
  forecast_open?: boolean;
  haggle_open?: boolean;
  open_stalls?: number;
  open_bids?: number;
  shop_empty?: boolean;
  effort_brimming?: boolean;
  loan?: boolean;
  errands_collectable?: number;
  chest_ready?: boolean;
  dawn_pending?: boolean;
  /** the Auction Ring (stage 4): bells left today, and whether a cart of yours is on the clock */
  ring?: number;
  ring_cart_open?: boolean;
  /** stage 5: the Caravan's weekly grand order, while it waits for an answer or a delivery */
  grand_order?: "offered" | "accepted" | string | null;
}

/** A bell token grant as rush.grant_bell_token returns it. */
export interface BellToken { granted: number; tokens?: number; cap?: number; capped?: boolean; reason?: string;
  /** a token that would not fit on a full rope became effort or renown (STAGE5_API section 7) */
  converted?: { kind?: string; amount?: number; line?: string } | null }

/** A house as profile.house_view sends it. */
export interface HouseFace { id?: string; key?: string; name: string; short?: string; color?: string }

/** GET /tournament, as much of it as the hub and the dawn read (design/FINALE_API.md). */
export interface WarsView {
  status: "idle" | "active" | "over" | string;
  title?: string;
  day?: number | null; of?: number | null;
  starts?: { day: number; in_days: number } | null;
  objective?: { key: string; title: string; blurb?: string; unit?: string; where?: string; target?: number; progress?: number; met?: boolean; bonus?: number } | null;
  race: { house: HouseFace; pos: number; score: number; behind?: number; you?: boolean; days?: number[] }[];
  me?: { points?: number; today?: { points?: number } } | null;
  rules?: { lines?: string[] } | null;
  final?: { champion?: (HouseFace & { score?: number }) | null; champions?: (HouseFace & { score?: number })[]; won?: boolean; title?: string } | null;
}

/** GET /project (the lighthouse fund). */
export interface ProjectView {
  exists: boolean;
  key?: string; name: string; state: "open" | "funded" | "lit" | "failed" | string;
  blurb?: string; refund_rule?: string;
  target: number; raised: number; pct: number; remaining: number;
  deadline_day?: number; days_left?: number; light_day?: number | null;
  effects: { key: string; value: number; text: string }[];
  merchants?: number; fair_share?: number;
  givers: { merchant: string; portrait?: string | null; coins: number; you?: boolean; shop_name?: string | null }[];
  givers_count?: number; silent?: number;
  me: { given: number; can_give: boolean; min: number; max: number; fair_share_met?: boolean };
  /** the Guild's last-call match: `active` on the day(s) it doubles gifts, up to `cap_left` more */
  match?: { on?: boolean; active?: boolean; pct?: number; from_day?: number; to_day?: number; matched?: number; cap?: number; cap_left?: number } | null;
}

/** /state as the v2 backend sends it (design/GAME_API.md). Everything beyond
    PlayerState is optional: the frozen v1 API has none of it. */
export interface GameState extends PlayerState {
  world: PlayerState["world"] & {
    /** "festival" | "drought" | "smog" | "tournament" | null (clock decides) */
    variant?: string | null;
    dev?: boolean;
    secs_to_close?: number | null;
    headline?: Headline | null;
    conditions?: { kind: string; title?: string; goods?: string[]; since_day?: number | null; until_day?: number | null; art?: string | null }[];
    /** stage 5: how much of the term is left (closes still to come, tonight's included) */
    term?: { last_day?: number; nights_left?: number } | null;
  };
  player: PlayerState["player"] & {
    renown?: number;
    rank?: ServerRank | string | null;
    house?: string | { id?: string; key?: string; name?: string; short?: string; color?: string } | null;
    /** an asset slot such as "avatars/a07" */
    portrait?: string | null;
    shop_name?: string | null;
    /** false until the player has chosen it (drive the name-your-shop prompt off this) */
    profile_set?: { shop_name?: boolean; portrait?: boolean } | null;
    net_worth?: number;
    /** stage 5: the player's standing on the Patrons' Wall (null: no plaque yet) */
    patron?: PatronBrief | null;
    standing?: { pos: number | null; of: number; ahead?: { merchant: string; gap: number } | null; behind?: { merchant: string; gap: number } | null } | null;
  };
  streaks?: { login?: number; puzzle?: number; login_best?: number; puzzle_best?: number } | null;
  /** the compact errands block; the items come from GET /errands */
  errands?: { done?: number; of?: number; claimable?: boolean; claimed?: boolean; collectable?: number } | null;
  badges?: ServerBadges | null;
  dawn?: { day: number | null; pending: boolean } | null;
  cosmetics_equipped?: string[];
  feed?: FeedItem[] | null;
}

/** What the shell knows about the town beyond /state: the Crier's posts, the
    standings, today's errands (v2), and on v1 the puzzle and shop reads that
    stand in for the server's badge flags. */
export interface Signals {
  loadedAt: number;
  puzzle?: { solved: boolean; finished: boolean; streak: number };
  crier?: { latestDay: number; posts: { day: number; kind: string; title: string; body: string }[] };
  shop?: {
    listings: number; stocked: number; soldYesterday: number;
    /** what is on the shelves right now (v2 shop front): the Tonight card reads these */
    shelves?: { good: string; name: string; qty: number; price: number; going?: number | null;
                /** live: the cheapest stall ("stalls sell at N") and the best standing bid ("the Market pays N"); null when nobody stands there */
                asks?: number | null; pays?: number | null;
                /** classmates' shops with the same good on the shelf, and their tags */
                rivals?: { name: string; price: number; portrait?: string | null }[];
                /** how many of this good the shop has ever sold (a good that sells is worth restocking) */
                soldTotal?: number }[];
    /** today's rushes (v2) */
    rush?: { used: number; limit: number; available: boolean; open: boolean; freeLeft?: number; tokens?: number };
    /** tonight's rent as the server bills it (`GET /shop/front rent.tonight`): the one figure, "so far" until the close */
    rentTonight?: { due: number; line: string | null; soFar: boolean };
  };
  /** today's forecast question, as far as the hub needs it */
  call?: { open: boolean; called: boolean; good?: string | null; goodId?: string | null;
           /** the sealed call, and where its good stands so far today (the day's price as the Market has it now) */
           pick?: "up" | "same" | "down" | null; pickLabel?: string | null; pickDetail?: string | null;
           upAt?: number | null; downAt?: number | null; now?: number | null };
  boards?: { wealth: Standing[] };
  /** GET /errands (v2): the day's three, with progress */
  errands?: { items: Errand[]; allDone: boolean; chest: { claimable: boolean; claimed: boolean; offer?: CrateOffer[] } };
  /** the finale (stage 4): the Market Wars race and the lighthouse fund, when the town has them */
  wars?: WarsView | null;
  project?: ProjectView | null;
}

/* ───────── moments ───────── */

export interface DawnSale { good: string; qty: number; price: number; who?: string | null; portrait?: string | null; via?: string | null }

export interface DawnReport {
  /** the morning being woken to (the day after the one that closed) */
  day: number;
  /** the day that closed: what POST /dawn/seen is told */
  closedDay?: number;
  week?: number;
  /** effort restored at dawn */
  effort?: { gained: number; now: number; cap: number; wasted?: number };
  /** overnight sales from your shop shelves */
  till?: {
    total: number; sales: DawnSale[]; walked?: { who?: string | null; good?: string | null; why?: string | null; n?: number; price?: number; portrait?: string | null; went?: string | null }[]; turnedAway?: number;
    /** of `total`: what the rush took at the counter (already seen landing in the purse) and what the shelves sold after dark.
        Known when the server says how each sale was made, or when this device watched the rush. */
    rush?: number; overnight?: number;
    /** the rush, as the stage-4 server tells it apart (units sold at the counter, tips) */
    rushUnits?: number; rushTips?: number;
    /** the Crown's levy on what the shelves sold overnight (stage 5: shop sales pay a per-unit tax in force) */
    levy?: number;
    /** the landlord's share, taken at the close: a fixed cost of the shop (`short`: what he let go when the purse ran dry) */
    rent?: { coins: number; due: number; front?: string | null; short?: number;
             /** stage 5, the lease: a fixed part plus a share of yesterday's shop takings ("80 + 8% of 2,329 = 266") */
             base?: number; sharePct?: number; shareOf?: number; share?: number };
    /** a supplier's consignment crate sold at yesterday's counter: the supplier's wholesale share, which left the till as
        each unit sold and was never the shop's takings (`till.consigned` on the dawn, or `till.rush.supplier_cut`) */
    consigned?: { paid: number; supplier?: string | null; good?: string | null; sold?: number };
    /** THE one takings figure for the day (`till.takings`: the rush net of a crate's supplier share, plus the overnight
        shelf). The landlord's share is billed on the same number. */
    takings?: number;
    /** the Crown's levy already paid at yesterday's counter (`till.levy.rush`) */
    levyRush?: number;
    /** the night's ledger as the server writes it (numbers round): printed line by line, nothing worked out here */
    ledger?: { lines: { key: string; label: string; coins: number; note?: string | null }[]; net: number; netLabel?: string | null };
  };
  /** what your works made, and what they cost */
  works?: { items: { name: string; kind?: string; good?: string | null; made?: number; upkeep?: number; idle?: string | null }[]; upkeep?: number;
            /** the soot levy the works paid at the close, when the server says */
            smogTax?: number };
  /** the purse just before the close ran and just after it, when the server says (the night's net, to the copper) */
  night?: { before: number; after: number };
  /** your market stalls: what sold, to whom, what came back */
  stalls?: { earned: number; spent?: number; sold: DawnSale[]; bought?: DawnSale[]; returned?: { good: string; qty: number }[] };
  /** yesterday's biggest price moves and what they did to what you hold */
  movers?: { items: { good: string; name?: string; from: number; to: number; holding?: number; effect?: number;
                      /** `from` and `to` are the day's settled prices (the price of record); `last` is the last trade, when it differs */
                      settled?: boolean; last?: number }[] };
  /** net worth and where it puts you */
  standing?: {
    netWorth: number; delta?: number;
    place?: number; placeDelta?: number; of?: number;
    renown?: number; renownGained?: number; rank?: string;
    /** classmates you overtook yesterday, and those who overtook you */
    passed?: string[]; passedBy?: string[];
    rivals?: { name: string; netWorth: number; ahead: boolean; portrait?: string | null; gap?: number }[];
    house?: { name: string; color?: string; place?: number; placeDelta?: number; of?: number };
    honours?: { name: string; trophy?: boolean }[];
  };
  /** the Crier's lead story */
  headline?: Headline;
  /** yesterday's forecast, resolved */
  forecast?: {
    prompt: string; yours?: string; actual?: string; correct?: boolean; note?: string;
    /** the closed day the question was about */
    day?: number;
    /** share of the class that got it right (0..100) */
    rightPct?: number;
    /** feathers staked (1..3) */
    confidence?: number;
    /** nothing counted (no clear answer that day) */
    void?: boolean;
    /** what it paid */
    reward?: { coins?: number; renown?: number };
    /** how the class called it (pct sums to about 100) */
    split?: { label: string; pct: number; mine?: boolean; right?: boolean }[];
    splitN?: number;
    good?: string | null;
    /** false: the player made no call on this one (the card shows how the class did) */
    called?: boolean;
    /** how many classmates got it right */
    rightN?: number;
    /** the good the question was about, and the two settled prices it was judged on */
    goodId?: string | null; base?: number; actualNum?: number;
    /** the news that moved it, when the morning's Crier explains the move (pip/news.ts) */
    cause?: string | null;
  };
  /** today's three errands */
  errands?: Errand[];
  /** what else is on today: Pip's forecast question and the state of the harbour */
  today?: {
    call?: { prompt: string; called: boolean };
    harbour?: { band: string; pct: number; direction?: string; closed?: boolean; quota?: number };
  };
  /** the next public beat the town knows about */
  teaser?: { title: string; detail?: string; art?: string | null };
  /** a rank earned yesterday (a special morning) */
  rankUp?: string;
  /** Coppers this report lets the player watch arrive: money that landed while they were away. The purse is shown
      this much short until the till and the stalls count it in (store.checkDawn works it out). */
  purse?: { till: number; stalls: number; /** the sealed call's coppers, held until the seal breaks */ call?: number };
  /** the Market Wars on the day that closed (week 7): the race, the house objective, my points; the final tally */
  wars?: DawnWars;
  /** the town project (the lighthouse fund) on the day that closed */
  project?: DawnProject;
  /** carts at the Auction Ring on the day that closed: yours, and who won the others */
  ring?: { carts: DawnCart[] };
  /** The fund as it stands NOW, when that differs from the close's snapshot (a late riser reads the dawn after the
      class has given): the tile tells the newer truth and never offers a button the Guild would refuse. */
  projectNow?: { state: string; raised: number; target: number; sinceCoins: number; sinceMatched: number; lightDay?: number | null; inDays?: number | null };
  /** this morning opens a new week (and what the week opens: model.WEEK_OPENS) */
  newWeek?: boolean;
  /** stage 5: the Patrons' Wall on the day that closed, the Caravan's grand order, and the week's prize cart */
  patrons?: DawnPatrons;
  order?: DawnOrder;
  prize?: DawnPrize;
  /** bell tokens handed over on the day that closed (each rings an extra rush), and how many are held now */
  tokens?: { granted: { reason: string; n: number }[]; held?: number; cap?: number;
             /** a token that did not fit on the rope and became something else (stage 5) */
             converted?: string[] };
}

/** The Patrons' Wall on the day that closed (GET /dawn `patrons`, STAGE5_API section 4): who endowed what, and
    whether the First Patron's title moved. */
export interface DawnPatrons {
  news: { kind: "endowed" | "title" | string; line: string; mine?: boolean; tier?: string; fixture?: string; shop?: string }[];
  first?: { name: string; shop?: string | null; total?: number; mine?: boolean } | null;
}

/** The Caravan's weekly grand order, as the dawn tells it (GET /dawn `caravan_order`, STAGE5_API section 6). */
export interface DawnOrder {
  status: "offered" | "accepted" | "filled" | "missed" | "declined" | string;
  line: string; who?: string; portrait?: string | null; good?: string; goodName?: string;
  qty?: number; total?: number; held?: number; daysLeft?: number; canDeliver?: boolean;
}

/** This week's prize cart at the Auction Ring (GET /ring `prize`, STAGE5_API section 5). */
export interface DawnPrize { status: "soon" | "open" | "won" | "lost" | "gone" | string; line: string; name?: string; icon?: string | null; opensDay?: number; closesDay?: number; worth?: number }

export interface DawnHouse { name: string; short?: string; color?: string; /** the shield's art slot: rank/house_{key}.webp */ key?: string; pos?: number; score?: number; dayScore?: number; you?: boolean; behind?: number; of?: number }

export interface DawnWars {
  opening: boolean; final: boolean;
  /** day index within the Wars (1..of) */
  index: number; of: number;
  objective?: { title: string; blurb?: string; unit?: string; where?: string; met?: boolean; bonus?: number } | null;
  house?: DawnHouse | null;
  leader?: DawnHouse | null;
  race: DawnHouse[];
  me?: { points: number; sources: { label: string; units: number; points: number }[] } | null;
  next?: { title: string; blurb?: string; where?: string } | null;
  champion?: DawnHouse | null;
  /** a dead heat at the top crowns every house in it */
  champions?: DawnHouse[];
  won?: boolean;
  title?: string;
  honours: { label: string; title?: string; merchant?: string; portrait?: string | null; value?: number; unit?: string; you?: boolean }[];
}

export interface DawnProject {
  name: string;
  /** what happened to the fund that day */
  news?: "announced" | "funded" | "failed" | "lit" | null;
  target: number; raised: number; pct: number; daysLeft?: number;
  day: { coins: number; givers: number; mine: number };
  given: number; refund: number;
  lit: boolean; effortBonus?: number;
  effects: string[];
  patron?: boolean; founder?: boolean;
}

export interface DawnCart {
  id?: string;
  kind: "buy" | "sell" | string;
  good: string; goodName?: string;
  host?: { name: string; portrait?: string | null } | null;
  /** you rang this one */
  rang: boolean;
  /** who rang it (a classmate's cart) */
  ringer?: { name: string; portrait?: string | null } | null;
  units?: number;
  /** what the ringer took, and at what price */
  took: number; coins?: number; price?: number | null;
  stars: number;
  verdict?: string | null;
  /** everyone who dealt with the cart, in order */
  takers: { name: string; qty: number; price: number; mine?: boolean; portrait?: string | null }[];
}

export type Moment = { key?: string } & (
  | { kind: "dawn"; report: DawnReport;
      /** "cards": the full card-by-card ceremony; "page": the one-page morning ledger. Left out, the dawn decides. */
      mode?: "cards" | "page";
      /** shown again by hand (the Today panel, the dev drawer): nothing new lands in the purse */
      replay?: boolean }
  | { kind: "chest"; streak: number; coins: number; best?: number; effort?: number; renown?: number; title?: string; week?: number;
      /** a bell token came with the purse (a streak milestone): it rings an extra rush */
      token?: BellToken | null;
      /** a streak milestone day on a stage-4 server: ask the shop's bell rope whether a token is waiting for it */
      askRope?: boolean;
      /** the store is already holding these coppers back from the purse (the real streak purse) */
      held?: boolean }
  | { kind: "achievement"; id?: string; name: string; trophy?: boolean; blurb?: string; art?: string }
  | { kind: "event"; title: string; body?: string; means?: string; art?: string | null; variant?: TownVariant | null; eyebrow?: string;
      /** what kind of news it is (moments/events.ts): the painting and the explainer both follow from it */
      event?: import("./moments/events").EventKind | null }
  /** the final bell of the Market Wars: the toll, the shields racing to the finals, what your house did, the honours */
  | { kind: "finalbell"; wars: DawnWars; view?: WarsView | null; day?: number }
  /** the night the lighthouse is lit: the town goes dark, the beam sweeps, the givers' names pass through the light */
  | { kind: "lighthouse"; project: DawnProject; givers: { name: string; portrait?: string | null; coins: number; you?: boolean }[]; silent?: number; merchants?: number }
  | { kind: "rankup"; from: string; to: string; index: number; perks?: string[];
      /** a rank-up rings a bell token (rush.grant_bell_token key rank:<id>) */
      token?: boolean;
      /** past the top rank: a prestige star, its title and its prize */
      prestige?: { stars: number; title?: string | null } }
  | { kind: "card"; eyebrow?: string; title: string; body?: string; art?: string; cta?: string }
  /** the errands chest: pick one of three crates. `result` (fixtures, the
      Lab) plays the reveal without calling POST /errands/claim. */
  | { kind: "crates"; result?: CrateResult; teaser?: { title: string; detail?: string }; at?: "shake" | "open" | "reveal" | "stamp";
      /** the Lab only: the "Still open today" list a played chest reads from the live state */
      open?: { id: string; text: string; place: string; params?: Record<string, string>; icon: string }[];
      /** what KIND of thing each crate holds, in crate order (GET /errands chest.offer): the crates wear labels and the
          pick is a choice. Left out, the crates are unmarked and the copy says only what is true. */
      offer?: CrateOffer[] }
);

export interface Crate { kind: "coins" | "effort" | "renown" | string; amount: number; label?: string; picked?: boolean; gained?: number;
  /** a good id (a stock crate, a fish) or an art slot, for the picture */
  good?: string | null; icon?: string | null;
  /** stage 5: a stock crate's worth at today's price; a kit crate's piece */
  worth?: number; piece?: { id: string; name: string } | null }
/** One crate's label before it is opened: the kind is known, the amount is not. */
export interface CrateOffer { kind: string; hint?: string | null; good?: string | null;
  /** the server's own words for the crate ("A crate of bread") and its art slot ("goods/bread") */
  label?: string | null; icon?: string | null }
/** POST /errands/claim */
export interface CrateResult {
  crate: number;
  reward: Crate;
  crates: Crate[];
  bonus_renown?: number;
  renown_gained?: number;
  rank_up?: any;
  /** stage 4: the chest also rang a bell token (rush.grant_bell_token) */
  bell_token?: BellToken | null;
}

export type MomentKind = Moment["kind"];

export type ToastTone = "info" | "good" | "error";
export interface Toast { id: number; message: string; tone: ToastTone }

/** A message on the world socket. v1 sends `trade` and `day_closed`. */
export interface WorldEvent { type: string; [k: string]: any }
