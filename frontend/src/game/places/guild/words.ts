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
