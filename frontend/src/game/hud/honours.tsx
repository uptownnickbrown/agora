/* The honours wall: every achievement and trophy the town gives out, earned
   or not. Earned ones are medals with the day they landed and what they
   unlocked; the rest are silhouettes with a one-line riddle (and a progress
   bar when the game can count it). It opens from the menu, from any
   achievement moment, and with `game().setHonoursOpen(true)` from anywhere
   (the Dress room's "Earned, not bought" pieces point here). */
import React from "react";
import { Art, cx, Eyebrow, Meter, Sheet, Tag } from "../../ui";
import { useGame } from "../store";
import type { GameState } from "../types";
import "./honours.css";

export interface Honour {
  id: string;
  name: string;
  /** shown while it is still to earn: a hint, never the rule spelled out */
  riddle: string;
  /** shown once earned: what you did */
  earned: string;
  /** the shop piece it hands over */
  unlocks?: string;
  /** that piece's picture */
  piece?: string;
  trophy?: boolean;
  art: string;
  /** how far along, when /state can tell */
  progress?: (s: GameState) => { n: number; of: number; unit: string } | null;
}

const MEDAL = "/assets/ui/icon_medal_gold.png";

/** The ten achievements and three trophies (ids as services/fun.ACHIEVEMENTS sends them). */
export const HONOURS: Honour[] = [
  { id: "first_trade", name: "Open for Business", art: MEDAL,
    riddle: "Somebody has to go first. Buy or sell one thing at the Market.",
    earned: "Made your first trade at the Market." },
  { id: "traveling_merchant", name: "Saw the World", art: MEDAL,
    riddle: "Three towns, one wagon, and a profit at the end of the road.",
    earned: "Rode the trade route and came home richer than you left.",
    unlocks: "Wayfarer's Hat", piece: "/assets/cosmetics/hat_wayfarer.png" },
  { id: "silver_tongue", name: "Silver Tongue", art: MEDAL,
    riddle: "Leave next to nothing on the caravan's table.",
    earned: "Closed a caravan deal within a whisker of the traveller's limit." },
  { id: "arbitrage_artist", name: "Arbitrage Artist", art: MEDAL,
    riddle: "Buy it in the morning, sell it dearer before the bell. Same good, same day.",
    earned: "Bought a good and sold it for a fifth more on the same day." },
  { id: "puzzle_week", name: "Ledger Sage", art: MEDAL,
    riddle: "Seven boards at the Tavern, seven days, not one missed.",
    earned: "Solved Common Threads seven days running.",
    unlocks: "Sage's Quill", piece: "/assets/cosmetics/quill_sage.png",
    progress: (s) => (s.streaks?.puzzle_best != null ? { n: Math.min(7, Math.max(s.streaks.puzzle_best ?? 0, s.streaks.puzzle ?? 0)), of: 7, unit: "days running" } : null) },
  { id: "master_angler", name: "Master Angler", art: MEDAL,
    riddle: "Land enough fish and the gulls start following you home.",
    earned: "Landed fifty fish from the harbour.",
    unlocks: "Gilded Rod", piece: "/assets/cosmetics/rod_gilded.png" },
  { id: "harbour_steward", name: "Friend of the Harbour", art: MEDAL,
    riddle: "Some of the best catches are the ones you let go.",
    earned: "Let ten fish go so the harbour stays full for everyone." },
  { id: "survived_drought", name: "Survived the Drought", art: MEDAL,
    riddle: "When the Crown caps the price of bread and the shelves go bare, be the one with a loaf.",
    earned: "Still had bread on hand while the Crown's ceiling was on." },
  { id: "cloth_baron", name: "Cloth Baron", art: MEDAL,
    riddle: "Bolt after bolt after bolt. The weavers will learn your name.",
    earned: "Sold more cloth than the town thought it could wear." },
  { id: "monopolist", name: "By Royal Appointment", art: MEDAL,
    riddle: "Be the only one in town the Crown allows to make something.",
    earned: "Held the only licence in town.",
    unlocks: "Royal Charter Cloak", piece: "/assets/cosmetics/cloak_royal.png" },
  { id: "lighthouse_patron", name: "Patron of the Light", art: MEDAL,
    riddle: "When the town builds something together, give a fair share and see it lit.",
    earned: "Gave a fair share or more to the lighthouse, and the town lit it." },
  { id: "lighthouse_founder", name: "Founder of the Light", art: MEDAL,
    riddle: "Every lighthouse has one name carved deepest in the stone.",
    earned: "Gave more to the lighthouse than anyone else in town." },
  { id: "market_wars_champion", name: "Champion of the Market Wars", art: "/assets/ui/icon_banner.png",
    riddle: "Four days in week seven. Your house against the rest, and coppers do not score.",
    earned: "Your house won the Market Wars. The banner hangs over your shop.",
    unlocks: "Market Wars Banner" },
  { id: "wars_best_rush", name: "Bell of the Wars", art: MEDAL,
    riddle: "During the Wars, earn more rush stars than anyone on the Row.",
    earned: "Earned the most rush stars in the Market Wars." },
  { id: "wars_best_forecaster", name: "Oracle of the Wars", art: MEDAL,
    riddle: "During the Wars, call more of Pip's questions right than anyone.",
    earned: "Called the most forecasts right in the Market Wars." },
  { id: "wars_best_steward", name: "Keeper of the Harbour", art: MEDAL,
    riddle: "During the Wars, put more fish back than anyone.",
    earned: "Put the most fish back at the Docks in the Market Wars." },
  { id: "trophy:The Gilded Leviathan", name: "The Gilded Leviathan", trophy: true, art: "/assets/trophies/gilded_leviathan.png",
    riddle: "Something very large and very gold lives where the water is deepest.",
    earned: "Hauled out of the deep water. The rarest thing in the harbour." },
  { id: "trophy:Old Whiskerjaw", name: "Old Whiskerjaw", trophy: true, art: "/assets/trophies/old_whiskerjaw.png",
    riddle: "The old hands at the Docks all have a story about him. None of them have him.",
    earned: "Landed from the deep water after years of getting away." },
  { id: "trophy:A Remarkably Smug Trout", name: "A Remarkably Smug Trout", trophy: true, art: "/assets/trophies/smug_trout.png",
    riddle: "It knows something you do not, and it is in no hurry to be caught.",
    earned: "Caught at the Docks, looking pleased with itself the whole time." },
];

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "");

/** What the wall knows about an honour, by id or (for a moment pushed with only a name) by name. */
export function honourFor(id?: string | null, name?: string | null): Honour | undefined {
  if (id) { const h = HONOURS.find((x) => x.id === id); if (h) return h; }
  if (name) { const n = norm(name); return HONOURS.find((x) => norm(x.name) === n); }
  return undefined;
}

/** The honour that hands over a shop piece ("rod_gilded" or "Gilded Rod"), for the Dress room's earned cards. */
export function honourForPiece(piece: string): Honour | undefined {
  const n = norm(piece);
  return HONOURS.find((h) => (h.unlocks && norm(h.unlocks) === n) || (h.piece && norm(h.piece.split("/").pop()!.replace(/\.\w+$/, "")) === n));
}

export function honoursCount(state: GameState | null): { have: number; of: number } {
  const got = new Set((state?.achievements ?? []).map((a) => a.id));
  return { have: HONOURS.filter((h) => got.has(h.id)).length, of: HONOURS.length };
}

function Plate({ h, got, state }: { h: Honour; got?: { day?: number | null }; state: GameState }) {
  const has = !!got;
  const prog = !has && h.progress ? h.progress(state) : null;
  return (
    <li className={cx("a2-honour", has ? "is-earned" : "is-locked", h.trophy && "a2-honour--trophy")}>
      <span className="a2-honour__art">
        <Art src={h.art} fallback={<img src={h.trophy ? "/assets/ui/icon_trophy.png" : "/assets/ui/icon_medal.png"} alt="" />} />
      </span>
      <span className="a2-honour__body">
        <b>{h.name}</b>
        <span>{has ? h.earned : h.riddle}</span>
        {prog && (
          <span className="a2-honour__prog">
            <Meter value={prog.n} max={prog.of} tone="gold" label={`${h.name} progress`} />
            <small>{prog.n} of {prog.of} {prog.unit}</small>
          </span>
        )}
        {(h.unlocks || has) && (
          <span className="a2-honour__foot">
            {h.unlocks && (
              <span className="a2-honour__piece">
                {h.piece && <Art src={h.piece} />}
                {has ? `${h.unlocks} is in your dressing chest` : `Hands over the ${h.unlocks}`}
              </span>
            )}
            {has && got?.day != null && <Tag tone="gold">Day {got.day}</Tag>}
          </span>
        )}
      </span>
    </li>
  );
}

export function HonoursSheet() {
  const open = useGame((s) => s.honoursOpen);
  const setOpen = useGame((s) => s.setHonoursOpen);
  const state = useGame((s) => s.state);
  if (!state) return null;
  const got = new Map((state.achievements ?? []).map((a: any) => [a.id as string, a]));
  // Anything the server hands out that the wall has not heard of still gets its plate.
  const extra: Honour[] = (state.achievements ?? []).filter((a) => !HONOURS.some((h) => h.id === a.id))
    .map((a) => ({ id: a.id, name: a.name, trophy: !!a.trophy, art: a.trophy ? "/assets/ui/icon_trophy.png" : MEDAL, riddle: "", earned: a.trophy ? "A trophy from the Docks." : "An honour from the Guild." }));
  const all = [...HONOURS, ...extra];
  const medals = all.filter((h) => !h.trophy), trophies = all.filter((h) => h.trophy);
  const have = all.filter((h) => got.has(h.id)).length;
  // Earned first, in the order they were won; then the ones still to chase.
  const order = (list: Honour[]) => [...list].sort((a, b) => Number(got.has(b.id)) - Number(got.has(a.id)) || (got.get(a.id)?.day ?? 0) - (got.get(b.id)?.day ?? 0));
  return (
    <Sheet open={open} onClose={() => setOpen(false)} wide title="Your honours wall"
           sub={`${have} of ${all.length} on the wall. The rest are waiting to be earned.`}
           icon={<img src="/assets/ui/stamp_laurel.png" alt="" />}>
      <div className="a2-honours">
        <Eyebrow>Medals</Eyebrow>
        <ul className="a2-honours__grid">{order(medals).map((h) => <Plate key={h.id} h={h} got={got.get(h.id)} state={state} />)}</ul>
        <Eyebrow>Trophies from the deep</Eyebrow>
        <ul className="a2-honours__grid">{order(trophies).map((h) => <Plate key={h.id} h={h} got={got.get(h.id)} state={state} />)}</ul>
      </div>
    </Sheet>
  );
}
