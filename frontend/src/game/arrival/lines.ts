/* Pip's words for the arrival. Warm, plain, a little silly; no em-dash chains. */

/** "Your hands are quick with wool": the specialty line, by good. */
const GIFT: Record<string, string> = {
  wool: "Your hands are quick with wool",
  wood: "Your axe is quick with wood",
  grain: "You have a gift for grain",
};
export const giftLine = (good: string, name: string) => GIFT[good] ?? `You have a gift for ${name.toLowerCase()}`;

export const GATE_LINES = [
  "Well, well. A new face at the gate, and with a wagon, too!",
  "I am Professor Pip. I keep the ledger, I know every coin in this town, and I would love to know your name.",
];

export const FACE_LINE = "First things first: a face and a name for your shop. The whole town will read it over your door.";

export const WAGON_LINE = (gift: string) =>
  `${gift}: three for every one. Nobody in class gathers it faster, so sell it to everyone who does not.`;

/** The wagon, when Pip can stock the shelf himself: the first customer is one tap away. */
export const WAGON_SHOP_LINE = (gift: string, qty: number, tag: number) =>
  `${gift}: three for every one. I will set ${qty} on your shelf at ${tag} apiece. Somebody is already at the door!`;
export const SHOP_FIRST_LINE = (qty: number, tag: number) =>
  `There: ${qty} on the shelf at ${tag} apiece. Ring the bell, and read each face before you name a price.`;

/** The Market lesson, when it comes after the grand opening. */
export const GUIDE_LATE = {
  market: (good: string) => `The rest of your ${good} is still in the wagon. The Market is where the whole town trades, and it buys at once.`,
  cheer: "The Market pays what its best buyer is bidding, at once, with no haggling and no waiting. Your counter can beat it when you read the customer right. That choice is the whole game.",
};

export const GUIDE = {
  market: (good: string) => `Now the fun part, selling. The Market is where the whole town trades, and your ${good} is already wanted.`,
  good: (good: string) => `There is your ${good}. Open it up.`,
  side: "Tap Sell, so we are on the same side of the counter.",
  sell: "Sell now. The button shows what buyers will pay today, and the coins land the moment you tap.",
  find: (good: string) => `Find your ${good} and sell some at the best price on offer. That is the whole trick.`,
};

export const CHEER_LINE = (coins: number) =>
  `${coins === 1 ? "One copper" : "Coppers"} in your purse before the ink dried. That is the whole game: somebody wants what you have, and you pick the price.`;

export const END_LINE = "Three errands a day, and a chest from the Guild for finishing the set. Your shop sells while you sleep, too, so stock the shelves before you go.";
