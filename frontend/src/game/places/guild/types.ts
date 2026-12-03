/* What the Guild Hall reads, normalised once (see GAME_API.md section 6). */
export interface HouseInfo { id: string; key: string; name: string; short: string; color: string }

export interface Row {
  id: string;
  merchant: string;
  shop: string;
  portrait: string | null;
  rank: { id: string; name: string } | null;
  house: HouseInfo | null;
  you: boolean;
  pos: number;
  /** the board's own number: net worth, renown, streak, weight */
  value: number;
  /** a second figure (best streak) */
  extra?: number;
  /** prestige stars past the top rank, from the server's rank tag */
  stars?: number;
  /** of the worth, what is built: shop, kit and works at cost (when the server says) */
  built?: number;
  alive?: boolean;
}

export type BoardId = "worth" | "renown" | "streaks" | "catch";

export interface HouseRow extends HouseInfo { worth: number; renown: number; members: number; you: boolean; pos: number }

export interface Boards { worth: Row[]; renown: Row[]; streaks: Row[]; catch: Row[]; houses: HouseRow[] }

export interface Rung { id: string; name: string; floor: number; slots: number; perk: string }

export interface Ranks {
  renown: number;
  rank: { id: string; name: string; index: number; floor: number; nextAt: number | null; next: string | null; toNext: number; progress: number; slots: number; prestige: Prestige | null };
  ladder: Rung[];
}

/** Past the top rank (renown.prestige_view): stars, a title, the next star and what it hangs in your shop. */
export interface Prestige { stars: number; title: string | null; step: number; nextAt: number; toNext: number; progress: number; nextTitle: string | null; nextPrize: string | null }

export interface Errand {
  id: string; kind: string; slot: "easy" | "trade" | "work" | string;
  title: string; detail: string; target: number; progress: number;
  done: boolean; collected: boolean; go: string | null; renown: number;
}
export interface Errands {
  items: Errand[];
  done: number; of: number; allDone: boolean; collectable: number; renownAvailable: number;
  chest: { claimable: boolean; claimed: boolean; crates: number; bonusRenown: number; reward: { label?: string; kind?: string; amount?: number; gained?: number } | null };
}

export interface Compact {
  id: string; name: string; kind: string; terms: Record<string, any>;
  members: string[]; createdDay: number; dissolvedDay: number | null;
}

export interface Auction { id: string; good: string; licences: number; closesDay: number; myBid: number | null }

/** After the close (GET /license-auctions/results, when the server has it). */
export interface AuctionResult {
  id: string; good: string; licences: number; day: number;
  bids: { merchant: string; portrait: string | null; amount: number; won: boolean; you: boolean }[];
}

export interface Visit {
  visitor: string; portrait: string; side: "npc_buys" | "npc_sells"; good: string; qty: number;
  offers: number[]; offersLeft: number; state: "open" | "accepted" | "walked" | "declined";
  acceptedPrice: number | null; reservation: number | null;
}

export interface Route {
  ports: string[]; goods: string[]; prices: Record<string, Record<string, number>>;
  capacity: number; bankroll: number; completed: boolean; profit: number | null; best: number | null; pct: number | null;
}

export interface Threads {
  day: number; terms: string[];
  found: { name: string; tier: number; terms: string[] }[];
  tiers: number[][]; mistakesLeft: number; maxMistakes: number;
  solved: boolean; finished: boolean;
  reveal: { name: string; tier: number; terms: string[] }[] | null;
  streak: number; best: number; rewardEffort: number; flawlessBonus: number;
  classResult: { solved: number; finished: number; of: number } | null;
}
