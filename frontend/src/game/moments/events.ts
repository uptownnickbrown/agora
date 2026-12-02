/* What a piece of town news IS, and what it means for the reader.

   The painting and the "what this means for you" line are chosen by the KIND
   of thing that happened (a tax, a boom, a drought), never by matching words
   in a headline or by the painting the server happened to attach: a levy on
   garments is not smog, and a caravan of hungry buyers is not a trade route.

   The kind comes from `state.world.conditions[].kind` when the news is a
   condition, and from the headline's own words (the scripted copy in
   services/interventions.py) when all we have is a title. The explainer is
   canned on purpose (no model in the loop) but it is filled in from the
   reader's own pack: "You hold 4." */
import type { GameState } from "../types";

export type EventKind =
  | "tax" | "subsidy" | "soot_levy" | "smog" | "boom" | "slump" | "drought" | "glut" | "festival"
  | "ceiling" | "floor" | "fishing_quota" | "fishery_closed" | "tournament" | "lighthouse"
  | "auction" | "charter" | "route"
  // stage 5: the Patrons' Wall, the Ring's weekly prize cart, the Caravan's grand order
  | "patron" | "prize" | "order";

const KINDS: readonly string[] = ["tax", "subsidy", "soot_levy", "smog", "boom", "slump", "drought", "glut", "festival",
  "ceiling", "floor", "fishing_quota", "fishery_closed", "tournament", "lighthouse", "auction", "charter", "route", "patron", "prize", "order"];

export const isEventKind = (k: unknown): k is EventKind => typeof k === "string" && KINDS.includes(k);

/** A condition as /state sends it (services/dawn.conditions), as much as the explainers read. */
export interface Cond {
  kind: string; title?: string; goods?: string[]; since_day?: number | null; until_day?: number | null; art?: string | null;
  per_unit?: number; price?: number; quota?: number; level?: number; effort?: number;
}

/** The kind of news a headline is, from its words. Null: ordinary news (or the END of something), no explainer. */
export function kindOfTitle(title: string | null | undefined): EventKind | null {
  const t = (title ?? "").toLowerCase();
  if (!t) return null;
  if (/market wars|tournament/.test(t)) return "tournament";
  if (/lighthouse/.test(t)) return "lighthouse";
  if (/first patron|patrons' wall|\bendow(s|ed)?\b/.test(t)) return "patron";
  if (/prize cart/.test(t)) return "prize";
  if (/grand order/.test(t)) return "order";
  // "House Lantern leads" is a house, not the Lantern Festival
  if (/festival|lanterns\b|lantern (fair|night)/.test(t)) return /ended|over\b|gone home/.test(t) ? null : "festival";
  // something ending is news, but none of the "in force" explainers fit it
  if (/repeal|withdrawn|lifted|reopen|is closed\.$|ends? the /.test(t)) return null;
  if (/soot|measure of smoke/.test(t)) return "soot_levy";
  if (/smog|gr[ae]y skies/.test(t)) return "smog";
  if (/\blevy\b|\btax\b/.test(t)) return "tax";
  if (/drought|withers|blight|disaster in the countryside/.test(t)) return "drought";
  if (/bountiful|bumper|glut/.test(t)) return "glut";
  if (/quiet spell|slump/.test(t)) return "slump";
  if (/caravan arrives|hungry for|clamou?rs for/.test(t)) return "boom";
  if (/shall not (sell|exceed)|may not sell|ceiling|decree/.test(t)) return "ceiling";
  if (/guarantee|no less than/.test(t)) return "floor";
  if (/fishery is closed|nobody can fish/.test(t)) return "fishery_closed";
  if (/quota/.test(t)) return "fishing_quota";
  if (/licen[sc]e|auction/.test(t)) return "auction";
  if (/charter/.test(t)) return "charter";
  if (/crown (will pay|adds|pays)|subsid/.test(t)) return "subsidy";
  if (/travell?ing merchant|trade route/.test(t)) return "route";
  return null;
}

/** The event painting (assets/events/{slug}.png) for a kind. Null: no painting suits it, so none is shown. */
export function artForKind(kind: EventKind | null | undefined, title?: string | null): string | null {
  switch (kind) {
    case "tax": case "subsidy": case "ceiling": case "floor": return "decree";
    case "soot_levy": case "smog": return "gray_skies";
    case "boom": return /caravan/i.test(title ?? "") ? "merchant" : null;
    case "route": return "merchant";
    case "drought": return "drought";
    case "festival": return "festival";
    case "fishing_quota": case "fishery_closed": return "fishery_collapse";
    case "tournament": return "market_wars";
    case "lighthouse": return /lit\b|shines/i.test(title ?? "") ? "lighthouse_lit" : "lighthouse_fund";
    case "auction": case "prize": return "auction";
    case "order": return "merchant";
    case "charter": return "charter";
    default: return null;
  }
}

/** "garments" -> "garments", ["tools","garments"] -> "tools and garments", with the town's own names. */
function goodsWords(goods: string[] | undefined, state: GameState | null): string {
  const names = (goods ?? []).map((id) => (state?.goods?.find((g) => g.id === id)?.name ?? id).toLowerCase());
  if (!names.length) return "";
  return names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

const held = (goods: string[] | undefined, state: GameState | null): number =>
  (goods ?? []).reduce((n, id) => n + (Number((state?.inventory as Record<string, unknown> | undefined)?.[id]) || 0), 0);

/** The condition in force that a headline of this kind is about (it carries the numbers). */
export function condFor(kind: EventKind | null, state: GameState | null, title?: string | null): Cond | null {
  if (!kind) return null;
  const all = (state?.world.conditions ?? []) as Cond[];
  const same = all.filter((c) => c.kind === kind);
  if (same.length <= 1) return same[0] ?? null;
  // two levies at once: the one whose good the headline names
  const t = (title ?? "").toLowerCase();
  return same.find((c) => (c.goods ?? []).some((g) => t.includes(g))) ?? same[0];
}

const until = (c: Cond | null, today?: number) =>
  c?.until_day != null ? (today != null && c.until_day <= today ? " It ends tonight." : ` It lasts through day ${c.until_day}.`) : "";

/** "What this means for you": one or two plain sentences about this reader, for the kind of news it is. */
export function meansFor(kind: EventKind | null | undefined, cond: Cond | null, state: GameState | null): string | undefined {
  if (!kind) return undefined;
  const what = goodsWords(cond?.goods, state);
  const n = held(cond?.goods, state);
  const today = state?.world.day;
  switch (kind) {
    case "tax": {
      const per = cond?.per_unit;
      const lead = per && what ? `Sellers of ${what} hand ${per} coppers of every sale to the Crown.` : "The Crown takes a cut of every sale of the taxed good.";
      return `${lead} ${what ? (n > 0 ? `You hold ${n}, so each one you sell brings in ${per ?? "that much"} less unless buyers will pay more.` : "You hold none. Buyers feel it too: sellers will try to pass some of it on in the price.") : ""}`.trim();
    }
    case "subsidy":
      return `The Crown pays ${cond?.per_unit ?? "a bonus"}${cond?.per_unit ? " coppers" : ""} for every ${what || "unit"} made. That effort is worth more than it was yesterday, so expect more of it at market, and cheaper.`;
    case "soot_levy":
      return `Every works pays ${cond?.per_unit ?? "a few"} coppers for each measure of smoke it makes. It comes out of the owner's purse overnight, with the upkeep. A works that smokes less pays less.`;
    case "smog":
      return "Smoke from the works hangs over everyone, whoever made it. Nobody pays for their own smoke unless the Crown makes them, which is why there is so much of it.";
    case "boom":
      return `Visiting buyers want ${what || "wares"} and will pay over the usual price.${until(cond, today)} ${what ? (n > 0 ? `You hold ${n}: this is the time to sell.` : cond?.until_day != null && today != null && cond.until_day <= today ? "You hold none, so today it is one to watch." : "You hold none: making some now could pay.") : ""}`.trim();
    case "slump":
      return `Fewer folk are buying ${what || "just now"}, so prices sag while it lasts.${until(cond, today)} ${what && n > 0 ? `You hold ${n}: wait it out if you can, or price to move.` : "A cheap day to buy what you will need later."}`.trim();
    case "drought":
      return `${what ? `${what[0].toUpperCase()}${what.slice(1)}` : "The harvest"} is scarce, so everything made from it costs more to make.${until(cond, today)} ${what && n > 0 ? `You hold ${n}: sell dear, or keep it for your own bench.` : "Stock up before the price climbs again, or sell what the shortage makes dear."}`.trim();
    case "glut":
      return `There is more ${what || "of it"} about than the town can use, so it is cheap for now.${until(cond, today)} A good day to buy what your bench needs.`;
    case "festival":
      return "Visitors pour in hungry and free with their coppers. Food and finery sell fast while it lasts, then glut when they leave.";
    case "ceiling":
      return `Nobody may sell ${what || "it"} above ${cond?.price ?? "the Crown's price"}${cond?.price ? " coppers" : ""}. Expect queues and bare shelves at that price, and think about what you could make instead.`;
    case "floor":
      return `The Crown promises ${cond?.price ?? "a set price"}${cond?.price ? " coppers" : ""} or more for ${what || "it"}. Makers will pile in, and more will be made than anyone wants to buy.`;
    case "fishing_quota":
      return `Each merchant may land ${cond?.quota ?? "only a few"} fish a day. The water gets a rest, and the fish that do reach market fetch more.`;
    case "fishery_closed":
      return "Nobody can fish until the stock recovers. Fish already in packs and on shelves just became dearer.";
    case "tournament":
      if (cond && (cond as Cond & { over?: boolean }).over) return "The Wars are over and the points are in the Guild's books. The banner hangs with the winning house until the term ends.";
      return "The Houses are racing. What you do this week scores for yours: renown, rush stars, errands, good calls and fish put back. Coppers do not score.";
    case "lighthouse":
      return cond?.effort ? `The lamp is lit. Every merchant wakes with ${cond.effort} more effort, whether or not they gave.` : "Anyone may give, nobody has to, and the light will shine on every shop alike.";
    case "auction":
      return "Licences are going under the hammer. Work out what one would earn you before you name a number.";
    case "charter":
      return "The Guild is granting charters. Read the terms before you sign anything.";
    case "patron":
      return "A plaque buys no customers and no Wars points. It buys standing: a name on the town, for good. The title of First Patron goes to whoever has endowed the most, and it can be taken.";
    case "prize":
      return "One cart, one piece, and the price falls until somebody takes it. Wait too long and a rival will. It costs none of your carts to try, and you get one go this week.";
    case "order":
      return "A caravan wants a whole lot at once, for more than the Market pays, by a deadline. Count what you hold and what you can make in time before you say yes.";
    case "route":
      return "A trade route is leaving town. Buy low at one stop, sell high at the next, and mind your cargo space.";
  }
}

/** Headlines as the server writes them, made to read as a sentence ("per garments sold"). */
export function tidyTitle(title: string): string {
  return title
    .replace(/\b(A levy of \d[\d,]* coppers) (?:per|on every) ([a-z ]+?) sold\b/i, "$1 on every sale of $2")
    .replace(/\s+—\s+/g, ": ");
}

/* ───────── still in force ───────── */

export interface InForce { id: string; kind: EventKind; label: string; icon: string; title: string }

const FORCE_ICON: Partial<Record<EventKind, string>> = {
  tax: "/assets/ui/icon_levy.png", subsidy: "/assets/ui/icon_subsidy.png", soot_levy: "/assets/ui/icon_smog.png",
  ceiling: "/assets/ui/icon_ceiling.png", floor: "/assets/ui/icon_floor.png", fishing_quota: "/assets/ui/icon_quota.png",
  fishery_closed: "/assets/ui/icon_fish_closed.png", boom: "/assets/ui/icon_shock.png", slump: "/assets/ui/icon_shock.png",
  drought: "/assets/ui/icon_shock.png", glut: "/assets/ui/icon_shock.png", festival: "/assets/ui/stamp_lantern.png",
};

/** The rules and spells in force today, as short labels for the town card ("Still in force"). The smog itself, the
    Wars and the lighthouse have their own places on the hub, so they are not repeated here. */
export function inForce(state: GameState | null): InForce[] {
  const out: InForce[] = [];
  for (const c of (state?.world.conditions ?? []) as Cond[]) {
    if (!isEventKind(c.kind) || c.kind === "smog" || c.kind === "tournament" || c.kind === "lighthouse") continue;
    const what = goodsWords(c.goods, state);
    const label =
      c.kind === "tax" ? `Levy on ${what || "sales"}${c.per_unit ? `: ${c.per_unit}` : ""}`
      : c.kind === "subsidy" ? `Bonus for ${what || "makers"}${c.per_unit ? `: ${c.per_unit}` : ""}`
      : c.kind === "soot_levy" ? `Soot levy${c.per_unit ? `: ${c.per_unit} a measure` : ""}`
      : c.kind === "ceiling" ? `${cap(what) || "Price"} capped${c.price ? ` at ${c.price}` : ""}`
      : c.kind === "floor" ? `${cap(what) || "Price"} floor${c.price ? ` of ${c.price}` : ""}`
      : c.kind === "fishing_quota" ? `Fishing quota${c.quota != null ? `: ${c.quota} a day` : ""}`
      : c.kind === "fishery_closed" ? "Fishery closed"
      : c.kind === "boom" ? `Buyers want ${what || "wares"}`
      : c.kind === "slump" ? `Quiet spell${what ? ` for ${what}` : ""}`
      : c.kind === "drought" ? `${cap(what) || "Harvest"} drought`
      : c.kind === "glut" ? `${cap(what) || "A"} glut`
      : c.kind === "festival" ? "Festival" : cap(c.kind);
    const icon = FORCE_ICON[c.kind];
    if (!icon) continue;
    out.push({ id: `${c.kind}:${(c.goods ?? []).join("+")}`, kind: c.kind, label, icon, title: tidyTitle(c.title ?? label) });
  }
  return out;
}

const cap = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);

/* ───────── spells that have just ended ───────── */

/** How the Market's board tags a spell (places/market/weather.ts): its "over" cards are keyed on these. */
const BOARD_TAG: Record<string, string> = { festival: "festival", boom: "festival", slump: "lull", drought: "drought", glut: "bumper", ceiling: "ceiling", floor: "floor" };
const OVER_WORDS: Record<string, string> = {
  festival: "the festival", boom: "the buyers' rush", slump: "the quiet spell", drought: "the drought", glut: "the glut",
  ceiling: "the price cap", floor: "the price floor", tax: "the levy", subsidy: "the Crown's bonus",
};

export interface EndedCond { kind: string; title?: string; goods?: string[]; ended_day?: number | null }

/** What ended on the day that just closed (or this morning), in words, and the Market board's keys for the same news. */
export function endedSince(state: GameState | null, wid: string | null, closedDay: number | undefined): { words: string[]; keys: string[] } {
  const ended = ((state?.world as { ended_conditions?: EndedCond[] } | undefined)?.ended_conditions ?? []);
  const words: string[] = [], keys: string[] = [];
  for (const e of ended) {
    // `ended_day` is the first day the spell is no longer in force: it is this morning's news only on that morning.
    // (The server keeps listing it for a second day, and the same "over" line used to run two dawns in a row.)
    if (e.ended_day == null || closedDay == null || e.ended_day !== closedDay + 1) continue;
    const w = OVER_WORDS[e.kind];
    if (!w) continue;
    const what = goodsWords(e.goods, state);
    words.push(what && (e.kind === "drought" || e.kind === "slump" || e.kind === "boom" || e.kind === "glut") ? `${w} (${what})` : w);
    const tag = BOARD_TAG[e.kind];
    if (tag && wid) keys.push(`over:${wid}:${tag}:${e.ended_day}`);
  }
  return { words: Array.from(new Set(words)), keys };
}
