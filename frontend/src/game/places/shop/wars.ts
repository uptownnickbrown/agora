/* The Market Wars, as the shop sees them. While the Wars run every rush star
   scores for the player's house, so the shop home, the look-over before the
   bell, the rush HUD and the till all say so. Everything here is read from
   what the shell already fetched (signals.wars, the town's own GET
   /tournament); nothing is worked out that the server did not say. */
import { useGame } from "../../store";
import { tintOf } from "../guild/crests";
import { normWars, standingText, warsStanding, WarsStanding } from "../guild/finale";
import { ordinal } from "../guild/hooks";

export interface ShopWars {
  key: string; short: string; name: string; tint: string;
  /** the house's place in the race, and how far behind the leader it stands (0 when leading) */
  pos: number; behind: number; leader: string | null;
  /** what one rush star is worth, how many stars score in a day, and how many have scored today (0 when the town does not say) */
  starPts: number; starCap: number; starsToday: number;
  /** today's house objective, when it is about rush stars */
  bells: { title: string; progress: number; target: number; met: boolean; bonus: number } | null;
  day: number | null; of: number | null;
  /** THE one rank and gap every Wars surface prints (the Guild's reader, from the same tally) */
  standing: WarsStanding | null;
}

export function readWars(raw: unknown): ShopWars | null {
  if (!raw || typeof raw !== "object" || (raw as any).status !== "active") return null;
  const w = normWars(raw);
  const mine = w.race.find((h) => h.you);
  const house = w.me?.house ?? mine;
  if (!house || !mine || !house.key) return null;
  const rule = w.rules.sources.find((s) => s.key === "stars"), today = w.me?.sources.find((s) => s.key === "stars");
  const o = w.objective;
  const aboutStars = !!o && (o.source === "stars" || /star|bell/i.test(`${o.unit} ${o.key}`));
  return {
    key: house.key, short: house.short ?? house.name, name: house.name, tint: tintOf(house),
    pos: mine.pos, behind: mine.pos > 1 ? Math.max(0, (w.race[0]?.score ?? 0) - mine.score) : 0, leader: mine.pos > 1 ? w.race[0]?.short ?? null : null,
    starPts: rule?.points ?? 0, starCap: today?.cap ?? rule?.cap ?? 0, starsToday: today?.units ?? 0,
    bells: o && aboutStars ? { title: o.title, progress: o.progress, target: o.target, met: o.met, bonus: o.bonus } : null,
    day: w.day, of: w.of, standing: warsStanding(w),
  };
}

/** The Wars as they stand for this player's house, or null outside the four days. */
export function useShopWars(): ShopWars | null {
  const raw = useGame((s) => s.signals?.wars ?? null);
  return readWars(raw);
}

/** "3rd of 6, 110 behind Anchor" / "1st of 6, 20 clear": the same words the Guild, the dawn and the Docks print */
export const standingLine = (w: ShopWars) => (w.standing ? standingText(w.standing) : w.pos <= 1 ? "leading the Wars" : `${ordinal(w.pos)}${w.leader && w.behind > 0 ? `, ${w.behind.toLocaleString("en-US")} behind ${w.leader}` : " in the Wars"}`);

/** How many more stars can still score for the house today (null when the town sets no limit). */
export const starsLeft = (w: ShopWars) => (w.starCap > 0 ? Math.max(0, w.starCap - w.starsToday) : null);
