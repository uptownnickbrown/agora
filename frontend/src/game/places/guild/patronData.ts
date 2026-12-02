/* The Patrons' Wall, as the Guild reads it (STAGE5_API.md section 4):
   GET /patrons and POST /patrons/endow, normalised once. Every field is
   optional on the wire; a server without the route answers null and the
   Guild simply has no Patrons door. */
import { arr, num, source, str } from "./source";
import type { HouseInfo } from "./types";

export type TierId = "lamp" | "bench" | "well" | "clock" | "statue" | "stone" | string;
export interface PatronTier { id: TierId; name: string; price: number; renown: number; icon: string | null; blurb: string; state: "owned" | "next" | "later" }
export interface Plaque { id: string; tier: TierId; tierName: string; fixture: string; shop: string; name: string; portrait: string | null; playerId: string; coins: number; day: number; me: boolean }
export interface PatronRow {
  rank: number; playerId: string; name: string; shop: string; portrait: string | null; house: HouseInfo | null;
  total: number; plaques: number; best: { tier: TierId; fixture: string } | null; firstPatron: boolean; me: boolean;
}
export interface PatronNext { tier: TierId; name: string; price: number; renown: number; affordable: boolean; short: number; fixture: string; step: number | null }
export interface Patrons {
  tiers: PatronTier[];
  stone: { step: number; renownPerStep: number; open: boolean; maxCoins: number };
  me: { total: number; rank: number | null; of: number; firstPatron: boolean; plaques: Plaque[]; best: { tier: TierId; fixture: string } | null; next: PatronNext | null; toFirst: number | null };
  firstPatron: { playerId: string; name: string; shop: string; portrait: string | null; total: number; sinceDay: number | null } | null;
  wall: Plaque[];
  ranking: PatronRow[];
  pip: string;
}

const TIER_NAME: Record<string, string> = { plaque: "Bench Plaque", lamp: "Street Lamp", bench: "Bench", well: "Well", clock: "Market Clock", statue: "Statue", stone: "Stone" };
const houseOf = (h: any): HouseInfo | null =>
  h && typeof h === "object" && (h.name || h.key)
    ? { id: str(h.id), key: str(h.key, str(h.short ?? h.name).replace(/^House\s+/, "").toLowerCase()), name: str(h.name, `House ${str(h.short)}`), short: str(h.short, str(h.name).replace(/^House\s+/, "")), color: str(h.color, "#8A6A48") }
    : null;
const bestOf = (b: any) => (b && typeof b === "object" && b.fixture ? { tier: str(b.tier), fixture: str(b.fixture) } : null);
const plaqueOf = (p: any, mine = false): Plaque => ({
  id: str(p?.id), tier: str(p?.tier, "lamp"), tierName: str(p?.tier_name, TIER_NAME[str(p?.tier)] ?? "Fixture"), fixture: str(p?.fixture, "A gift to the town"),
  shop: str(p?.shop_name), name: str(p?.name ?? p?.merchant), portrait: p?.portrait ?? null, playerId: str(p?.player_id), coins: num(p?.coins), day: num(p?.day), me: mine || !!p?.me,
});

export function normPatrons(raw: any): Patrons {
  const d = raw ?? {};
  const m = d.me ?? {};
  const st = d.stone ?? {};
  const fp = d.first_patron;
  const nx = m.next;
  const out: Patrons = {
    tiers: arr(d.tiers).map((t): PatronTier => ({
      id: str(t.id), name: str(t.name, TIER_NAME[str(t.id)] ?? "Fixture"), price: num(t.price), renown: num(t.renown), icon: t.icon ? str(t.icon) : null,
      blurb: str(t.blurb), state: t.state === "owned" || t.state === "next" ? t.state : "later",
    })),
    stone: { step: Math.max(1, num(st.step, 1000)), renownPerStep: num(st.renown_per_step, 10), open: !!st.open, maxCoins: num(st.max_coins, 50000) },
    me: {
      total: num(m.total), rank: m.rank == null ? null : num(m.rank), of: num(m.of), firstPatron: !!m.first_patron,
      plaques: arr(m.plaques).map((p) => plaqueOf(p, true)), best: bestOf(m.best),
      next: nx && typeof nx === "object" ? {
        tier: str(nx.tier), name: str(nx.name, TIER_NAME[str(nx.tier)] ?? "Fixture"), price: num(nx.price), renown: num(nx.renown), affordable: !!nx.affordable,
        short: Math.max(0, num(nx.short)), fixture: str(nx.fixture), step: nx.step == null ? null : num(nx.step),
      } : null,
      toFirst: m.to_first == null ? null : num(m.to_first),
    },
    firstPatron: fp && typeof fp === "object" && (fp.name || fp.shop_name)
      ? { playerId: str(fp.player_id), name: str(fp.name), shop: str(fp.shop_name), portrait: fp.portrait ?? null, total: num(fp.total), sinceDay: fp.since_day == null ? null : num(fp.since_day) } : null,
    wall: arr(d.wall).map((p) => plaqueOf(p)),
    ranking: arr(d.ranking).map((r, i): PatronRow => ({
      rank: num(r.rank, i + 1), playerId: str(r.player_id), name: str(r.name ?? r.merchant, "A merchant"), shop: str(r.shop_name), portrait: r.portrait ?? null, house: houseOf(r.house),
      total: num(r.total), plaques: num(r.plaques), best: bestOf(r.best), firstPatron: !!r.first_patron, me: !!r.me,
    })),
    // Numbers round: coppers buy no Wars points (a plaque's renown and any honour it brings are unscored), so the
    // server's own line is shown as it is.
    pip: str(d.pip) || "A plaque buys no customers, and it is not counted in your worth on the standings. It buys standing: your name on the town, for good.",
  };
  return tieByFirstGift(out);
}

/** Equal totals on the wall go to the earlier gift (the same rule the title follows), and the places are renumbered
    from that one order so the list, "you are Nth" and every nudge agree. */
function tieByFirstGift(p: Patrons): Patrons {
  const first = new Map<string, number>();
  for (const w of [...p.wall, ...p.me.plaques]) if (w.playerId && w.day) first.set(w.playerId, Math.min(first.get(w.playerId) ?? Infinity, w.day));
  const day = (r: PatronRow) => first.get(r.playerId) ?? Infinity;
  const ranking = p.ranking.map((r, i) => ({ r, i })).sort((a, b) => b.r.total - a.r.total || day(a.r) - day(b.r) || a.i - b.i).map(({ r }, k) => ({ ...r, rank: k + 1 }));
  const mine = ranking.find((r) => r.me);
  return { ...p, ranking, me: { ...p.me, rank: mine ? mine.rank : p.me.rank } };
}

export interface Endowed {
  plaque: Plaque | null; paid: number; coins: number | null; renownGained: number; rankUp: unknown;
  title: { moved: boolean; line: string; toMe: boolean } | null;
  patrons: Patrons | null;
}

/** The wall, or null on a server that has no Patrons yet. */
export const getPatrons = async (): Promise<Patrons | null> => {
  const r = await source().maybe("GET", "/patrons");
  return r && typeof r === "object" && (Array.isArray(r.tiers) || r.me) ? normPatrons(r) : null;
};

/** Endow the next fixture (`tier`), or add `coins` to your stone. Throws the server's sentence when it says no. */
export async function endow(body: { tier: string } | { coins: number }): Promise<Endowed> {
  const r = await source().post("/patrons/endow", body);
  const patrons = r?.patrons ? normPatrons(r.patrons) : null;
  const t = r?.title;
  return {
    plaque: r?.endowed ? plaqueOf(r.endowed, true) : null, paid: num(r?.paid), coins: r?.coins == null ? null : num(r.coins),
    renownGained: num(r?.renown_gained), rankUp: r?.rank_up ?? null,
    title: t && typeof t === "object" && t.moved ? { moved: true, line: str(t.line, "The title of First Patron has changed hands."), toMe: !!patrons?.me.firstPatron } : null,
    patrons,
  };
}
