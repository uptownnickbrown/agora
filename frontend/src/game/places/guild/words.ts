/* The Guild's terms, in one place. These mirror template.BALANCE
   (fresh_start_coins, fresh_start_rate_bp) and services/close._accrue_loans;
   change them together. */
export const LOAN = {
  amount: 120,
  /** the Guild only lends below this many coppers */
  under: 30,
  /** per day, in hundredths of a percent */
  rateBp: 20,
  /** the nightly repayment takes a fifth of what you hold above this */
  cushion: 60,
};

export const KIND_LABEL: Record<string, string> = {
  price_accord: "Price accord", supply_pact: "Supply pact", alliance: "Alliance",
};
export const KIND_BLURB: Record<string, string> = {
  price_accord: "Everyone who signs agrees to hold one good at one price.",
  supply_pact: "Everyone who signs agrees to limit how much they bring to market.",
  alliance: "A promise to look out for each other.",
};

export const GOOD_NAME: Record<string, string> = {
  grain: "grain", wool: "wool", wood: "wood", cloth: "cloth", bread: "bread", fish: "fish", garments: "garments",
};
export const goodName = (id: string) => GOOD_NAME[id] ?? id.replace(/_/g, " ");

/* ───────── Guildmaster Orla ───────── */
export function orlaLine(o: { first: string; chestReady: boolean; collectable: number; left: number; claimed: boolean; loaded: boolean; magnate: boolean }): string {
  if (o.chestReady) return `All three done, ${o.first}. Your crate is waiting on the board.`;
  if (o.collectable > 0) return `There is renown on the board with your name on it, ${o.first}.`;
  if (o.claimed) return "A day well spent. The board is fresh at dawn.";
  if (o.loaded && o.left > 0) return o.left === 1 ? "One errand left on the board. The chest is listening." : `${o.left} errands left on the board today.`;
  if (o.magnate) return "Magnate. The hall goes quiet when you walk in.";
  return "Your medallion, the notice board and who is ahead of you.";
}
const QUIPS = [
  "Mind the banners. Lantern has been insufferable all week.",
  "I have kept these books for forty years. Nobody has ever balanced them by staring.",
  "The chest does not open for flattery. I have tried.",
  "Renown is what the town says about you when you have left the room.",
  "Yes, the keys are heavy. No, you may not hold them.",
];
export const orlaQuip = (n: number) => QUIPS[Math.abs(n) % QUIPS.length];

/* ───────── past the top of the ladder: prestige stars ─────────
   Balance v3 (services/renown.py): the ladder tops out at Magnate (1,500) and
   every 250 renown past it is a prestige star with a title. The server sends
   the live numbers in /ranks (rank.prestige) and on every board row
   (rank.stars); these constants are the fallback for an older server. */
export const MAGNATE_AT = 1500;
export const STAR_EVERY = 250;
export const STAR_TITLES = [
  "Magnate",
  "Magnate of the Row",
  "Magnate of the Square",
  "Magnate of the Harbour",
  "Magnate of All Agora",
];
/** The earned shop piece a star hangs, by star number (renown.PRESTIGE_PIECE). */
export const STAR_PRIZE: Record<number, string> = { 1: "Trophy Shelf" };
export function starsOf(renown: number) {
  const past = Math.max(0, renown - MAGNATE_AT);
  const stars = renown >= MAGNATE_AT ? Math.floor(past / STAR_EVERY) : 0;
  const nextAt = MAGNATE_AT + (stars + 1) * STAR_EVERY;
  return { stars, nextAt, toNext: nextAt - renown, progress: (past % STAR_EVERY) / STAR_EVERY };
}

/* ───────── when the Market Wars come round ─────────
   The live schedule is GET /tournament (first_day, last_day, starts); these
   are the fallback for a server without it. */
export const DAYS_PER_WEEK = 7;
export const WARS_WEEK = 7;
export const WARS_START_DAY = (WARS_WEEK - 1) * DAYS_PER_WEEK + 1;
export const WARS_END_DAY = (WARS_WEEK - 1) * DAYS_PER_WEEK + 5;

/** A rank's perk, worded so it is true for any shop. The server counts spots by rank alone ("A sixth dressing spot"),
    but fronts and bought spots add to that, so a shop may already have seven: say "one more" instead of a number. */
export const perkLine = (perk: string) => perk
  .replace(/^An? (third|fourth|fifth|sixth|seventh|eighth) dressing spot/i, "One more dressing spot")
  .replace(/^Eight dressing spots/i, "Two more dressing spots");

/** A fish's weight the way the Docks say it (docks/words.ts lb): hundredths of a pound in, "34.6 lb" out. */
export const lb = (w: number) => `${(w / 100).toFixed(1)} lb`;
