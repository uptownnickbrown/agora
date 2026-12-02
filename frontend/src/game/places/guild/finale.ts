/* The finale's reads, normalised once: the Market Wars (GET /tournament), the
   town project (GET /project, POST /project/contribute) and the Honours case
   (GET /honours). Every field is optional on the wire: a server without the
   route answers null and the rooms fall back to what they showed before. */
import { arr, num, source, str } from "./source";
import { ordinal } from "./hooks";
import type { HouseInfo } from "./types";

/* ───────── shared ───────── */
export interface Face {
  id: string; merchant: string; shop: string; portrait: string | null;
  house: HouseInfo | null; rank: { id: string; name: string; stars: number } | null; you: boolean;
}
const houseOf = (h: any): HouseInfo | null =>
  h && typeof h === "object" && (h.name || h.key)
    ? { id: str(h.id), key: str(h.key), name: str(h.name, `House ${str(h.short)}`), short: str(h.short, str(h.name).replace(/^House\s+/, "")), color: str(h.color, "#8A6A48") }
    : null;
const faceOf = (r: any): Face => ({
  id: str(r?.player_id ?? r?.merchant), merchant: str(r?.merchant, "A merchant"), shop: str(r?.shop_name), portrait: r?.portrait ?? null,
  house: houseOf(r?.house), rank: r?.rank?.id ? { id: str(r.rank.id), name: str(r.rank.name), stars: num(r.rank.stars) } : null, you: !!r?.you,
});

/* ───────── the Market Wars ───────── */
export type WarsStatus = "idle" | "active" | "over";
export interface WarsObjective {
  key: string; title: string; blurb: string; source: string; unit: string; where: string;
  target: number; progress: number; met: boolean; bonus: number; index: number;
}
export interface WarsDay { day: number; index: number; state: "done" | "today" | "ahead"; objective: { key: string; title: string; blurb: string; unit: string; where: string } }
export interface WarsHouse extends HouseInfo { pos: number; score: number; members: number; days: number[]; met: number; behind: number; you: boolean }
export interface WarsSource { key: string; label: string; unit: string; units: number; cap: number; points: number; where: string }
export interface WarsHonour extends Face { key: string; label: string; title: string; unit: string; value: number }
export interface WarsMate extends Face { points: number; today: number }
export interface Wars {
  status: WarsStatus; title: string; today: number;
  day: number | null; of: number | null; firstDay: number | null; lastDay: number | null;
  starts: { day: number; inDays: number } | null;
  schedule: WarsDay[]; objective: WarsObjective | null; race: WarsHouse[];
  handicap: { largest: number; note: string } | null;
  me: { house: HouseInfo | null; counts: boolean; points: number; today: number; sources: WarsSource[]; days: { day: number; points: number }[]; houseRank: number | null; houseOf: number } | null;
  mates: WarsMate[]; honours: WarsHonour[];
  final: { day: number; champion: (HouseInfo & { score: number }) | null; champions: (HouseInfo & { score: number })[]; won: boolean; banner: string; title: string; standings: { house: HouseInfo; pos: number; score: number }[]; honours: WarsHonour[] } | null;
  rules: { lines: string[]; sources: { key: string; label: string; unit: string; points: number; cap: number; where: string }[]; bonusPerMember: number; prizes: { house: { name: string; title: string } | null; honours: { key: string; label: string; title: string }[] } };
  titles: { id: string; title: string }[];
}

const honourOf = (h: any): WarsHonour => ({ ...faceOf(h), key: str(h?.key), label: str(h?.label, "Honour"), title: str(h?.title), unit: str(h?.unit), value: num(h?.value) });

export const RULE_LINES = [
  "Everything you do on the four days scores for your house: renown, rush stars, errands, forecasts called right and fish put back at the Docks.",
  "Each day has a house objective. Reach it together and the house earns a bonus.",
  "Smaller houses score at a handicap, so every house races on level ground.",
  "Coppers do not score. A rich house cannot buy the Wars.",
];

export function normWars(raw: any): Wars {
  const d = raw ?? {};
  const status: WarsStatus = d.status === "active" || d.status === "over" ? d.status : "idle";
  const o = d.objective;
  const me = d.me;
  const r = d.rules ?? {};
  const f = d.final;
  return {
    status, title: str(d.title, "The Market Wars"), today: num(d.today),
    day: d.day == null ? null : num(d.day), of: d.of == null ? null : num(d.of),
    firstDay: d.first_day == null ? null : num(d.first_day), lastDay: d.last_day == null ? null : num(d.last_day),
    starts: d.starts && typeof d.starts === "object" ? { day: num(d.starts.day), inDays: num(d.starts.in_days) } : null,
    schedule: arr(d.schedule).map((s): WarsDay => ({
      day: num(s.day), index: num(s.index), state: s.state === "done" || s.state === "today" ? s.state : "ahead",
      objective: { key: str(s.objective?.key), title: str(s.objective?.title, "House objective"), blurb: str(s.objective?.blurb), unit: str(s.objective?.unit), where: str(s.objective?.where) },
    })),
    objective: o && typeof o === "object" ? {
      key: str(o.key), title: str(o.title, "Today's objective"), blurb: str(o.blurb), source: str(o.source), unit: str(o.unit), where: str(o.where),
      target: Math.max(1, num(o.target, 1)), progress: num(o.progress), met: !!o.met, bonus: num(o.bonus), index: num(o.index),
    } : null,
    race: arr(d.race).map((h, i): WarsHouse => {
      const hv = houseOf(h.house) ?? { id: str(h.id ?? i), key: "", name: "A house", short: "House", color: "#8A6A48" };
      return { ...hv, pos: num(h.pos, i + 1), score: num(h.score), members: num(h.members), days: arr(h.days).map((x) => num(x)), met: num(h.objectives_met), behind: num(h.behind), you: !!h.you };
    }),
    handicap: d.handicap && typeof d.handicap === "object" ? { largest: num(d.handicap.largest), note: str(d.handicap.note) } : null,
    me: me && typeof me === "object" ? {
      house: houseOf(me.house), counts: me.counts !== false, points: num(me.points),
      today: num(me.today?.points), sources: arr(me.today?.sources).map((s): WarsSource => ({ key: str(s.key), label: str(s.label), unit: str(s.unit), units: num(s.units), cap: num(s.cap), points: num(s.points), where: str(s.where) })),
      days: arr(me.days).map((x) => ({ day: num(x.day), points: num(x.points) })), houseRank: me.house_rank == null ? null : num(me.house_rank), houseOf: num(me.house_of),
    } : null,
    mates: arr(d.house).map((m): WarsMate => ({ ...faceOf(m), points: num(m.points), today: num(m.today) })),
    honours: arr(d.honours).map(honourOf),
    final: f && typeof f === "object" ? {
      day: num(f.day), champion: f.champion ? { ...(houseOf(f.champion) as HouseInfo), score: num(f.champion.score) } : null,
      champions: (arr(f.champions).length ? arr(f.champions) : f.champion ? [f.champion] : []).map((c) => ({ ...(houseOf(c) as HouseInfo), score: num(c.score) })),
      won: !!f.won,
      banner: str(f.banner, "banner_wars"), title: str(f.title, "Champion of the Market Wars"),
      standings: arr(f.standings).map((s, i) => ({ house: houseOf(s.house) ?? { id: String(i), key: "", name: "A house", short: "House", color: "#8A6A48" }, pos: num(s.pos, i + 1), score: num(s.score) })),
      honours: arr(f.honours).map(honourOf),
    } : null,
    rules: {
      lines: arr<string>(r.lines).map(String).length ? arr<string>(r.lines).map(String) : RULE_LINES,
      sources: arr(r.sources).map((s) => ({ key: str(s.key), label: str(s.label), unit: str(s.unit), points: num(s.points), cap: num(s.cap), where: str(s.where) })),
      bonusPerMember: num(r.bonus_per_member, 40),
      prizes: {
        house: r.prizes?.house ? { name: str(r.prizes.house.name, "Market Wars Banner"), title: str(r.prizes.house.title, "Champion of the Market Wars") } : null,
        honours: arr(r.prizes?.honours).map((h) => ({ key: str(h.key), label: str(h.label), title: str(h.title) })),
      },
    },
    titles: arr(d.titles).map((t) => ({ id: str(t.id), title: str(t.title) })),
  };
}

/* ───────── THE one rank and gap during the Wars ─────────
   Every Guild surface (the Hall card, the race, the Wars toasts, the chip) prints a house's place through this one
   reader, from the live tally (GET /tournament), with the gap measured to the leader: the same convention as the
   server's `behind`, the dawn card, the shop banner and the Docks. Ties share a place (the server's rule). */
export interface WarsStanding { short: string; pos: number; of: number; leader: string | null; behind: number; level: string[]; lead: number }
export function warsStanding(w: Pick<Wars, "race"> | null | undefined, houseId?: string): WarsStanding | null {
  const race = w?.race ?? [];
  const mine = race.find((h) => (houseId ? h.id === houseId : h.you));
  if (!mine || !race.length) return null;
  // One sorted list, real ties only (numbers round): place = 1 + houses strictly ahead; the gap is to the leader.
  const sorted = [...race].sort((a, b) => b.score - a.score);
  const top = sorted[0];
  const pos = 1 + race.filter((h) => h.score > mine.score).length;
  const level = race.filter((h) => h.id !== mine.id && h.score === mine.score).map((h) => h.short);
  const next = sorted.find((h) => h.id !== mine.id && h.score < mine.score);
  return {
    short: mine.short, pos, of: race.length,
    leader: pos > 1 ? top.short : null, behind: pos > 1 ? Math.max(0, top.score - mine.score) : 0,
    level, lead: pos === 1 && !level.length && next ? mine.score - next.score : 0,
  };
}
/** "3rd of 6, 72 behind Anchor" / "1st of 6, 20 clear" / "level 1st of 6 with Anchor". */
export function standingText(s: WarsStanding): string {
  const at = `${ordinal(s.pos)} of ${s.of}`;
  if (s.level.length) return `level ${at} with ${s.level.join(" and ")}`;
  if (s.pos === 1) return s.lead > 0 ? `${at}, ${s.lead.toLocaleString()} clear` : at;
  return `${at}, ${s.behind.toLocaleString()} behind ${s.leader}`;
}

/* ───────── the town project ───────── */
export type ProjectState = "none" | "open" | "funded" | "lit" | "failed";
export interface Giver extends Face { coins: number; sinceDay: number }
export interface Project {
  exists: boolean; state: ProjectState; key: string; name: string; blurb: string; refundRule: string;
  target: number; raised: number; pct: number; remaining: number; today: number;
  announcedDay: number; deadlineDay: number; daysLeft: number; lightDay: number | null; fundedDay: number | null; litDay: number | null;
  effects: { key: string; value: number; text: string }[];
  merchants: number; fairShare: number;
  givers: Giver[]; giversCount: number; silent: number; others: number;
  history: { day: number; coins: number; matched: number; raised: number }[];
  me: { given: number; gifts: number; refunded: number; canGive: boolean; min: number; max: number; fairShareMet: boolean };
  /** The Guild's last-day match: every gift doubled (pct 100) until its own purse (cap) is spent. */
  match: { on: boolean; active: boolean; pct: number; cap: number; capLeft: number; matched: number; fromDay: number | null; toDay: number | null; line: string | null };
  /** The smallest gift that fills the fund right now (less than `remaining` while the match is on). */
  giftToFinish: number;
  /** Whoever put in the gift that filled the fund, when the server says (`filled_by`); null otherwise. */
  filledBy: { merchant: string; you: boolean } | null;
}
/** What the Guild adds on top of a gift of `gift` right now (the server's own rule, for the preview only). */
export function matchFor(p: Pick<Project, "match" | "remaining">, gift: number): number {
  if (!p.match.active || gift <= 0) return 0;
  return Math.max(0, Math.min(Math.floor((gift * p.match.pct) / 100), p.match.capLeft, p.remaining - gift));
}
export function normProject(raw: any): Project {
  const d = raw ?? {};
  const st = ["open", "funded", "lit", "failed"].includes(d.state) ? d.state : "none";
  const target = Math.max(0, num(d.target));
  const raised = Math.max(0, num(d.raised));
  const merchants = num(d.merchants);
  const fair = num(d.fair_share) || (merchants > 0 && target > 0 ? Math.ceil(target / merchants / 10) * 10 : 0);
  const m = d.me ?? {};
  const mt = d.match && typeof d.match === "object" ? d.match : {};
  const remaining = d.remaining == null ? Math.max(0, target - raised) : num(d.remaining);
  return {
    match: {
      on: !!mt.on, active: !!mt.active && st === "open", pct: num(mt.pct, 100), cap: num(mt.cap), capLeft: num(mt.cap_left), matched: num(mt.matched),
      fromDay: mt.from_day == null ? null : num(mt.from_day), toDay: mt.to_day == null ? null : num(mt.to_day), line: mt.line ? str(mt.line) : null,
    },
    giftToFinish: d.gift_to_finish == null ? remaining : num(d.gift_to_finish),
    filledBy: d.filled_by && typeof d.filled_by === "object" && (d.filled_by.merchant || d.filled_by.you) ? { merchant: str(d.filled_by.merchant, "A merchant"), you: !!d.filled_by.you } : null,
    exists: !!d.exists && st !== "none", state: st as ProjectState, key: str(d.key, "lighthouse"), name: str(d.name, "The Lighthouse"),
    blurb: str(d.blurb), refundRule: str(d.refund_rule, "If the fund falls short at the deadline, every copper goes home."),
    target, raised, pct: d.pct == null ? (target ? Math.min(100, Math.floor((100 * raised) / target)) : 0) : num(d.pct),
    remaining: d.remaining == null ? Math.max(0, target - raised) : num(d.remaining), today: num(d.today),
    announcedDay: num(d.announced_day), deadlineDay: num(d.deadline_day), daysLeft: num(d.days_left),
    lightDay: d.light_day == null ? null : num(d.light_day), fundedDay: d.funded_day == null ? null : num(d.funded_day), litDay: d.lit_day == null ? null : num(d.lit_day),
    effects: arr(d.effects).map((e) => ({ key: str(e.key), value: num(e.value), text: str(e.text) })).filter((e) => e.text),
    merchants, fairShare: fair,
    givers: arr(d.givers).map((g): Giver => ({ ...faceOf(g), coins: num(g.coins), sinceDay: num(g.since_day) })),
    giversCount: num(d.givers_count, arr(d.givers).length), silent: num(d.silent), others: num(d.others),
    history: arr(d.history).map((h) => ({ day: num(h.day), coins: num(h.coins), matched: num(h.matched), raised: num(h.raised) })),
    me: { given: num(m.given), gifts: num(m.gifts), refunded: num(m.refunded), canGive: !!m.can_give, min: num(m.min), max: num(m.max), fairShareMet: !!m.fair_share_met },
  };
}

/* ───────── honours ───────── */
export interface Honour {
  id: string; name: string; kind: "honour" | "trophy"; earned: boolean; day: number | null; renown: number;
  hint: string | null; reward: { id: string; name: string; owned: boolean } | null;
  progress: { have: number; need: number } | null; art: string | null;
}
export interface HonoursCase { items: Honour[]; earned: number; of: number }
export function normHonours(raw: any): HonoursCase {
  const items = arr(raw?.items).map((h): Honour => ({
    id: str(h.id), name: str(h.name, "An honour"), kind: h.kind === "trophy" ? "trophy" : "honour", earned: !!h.earned,
    day: h.day == null ? null : num(h.day), renown: num(h.renown), hint: h.hint ? str(h.hint) : null,
    reward: h.reward && typeof h.reward === "object" ? { id: str(h.reward.id), name: str(h.reward.name), owned: !!h.reward.owned } : null,
    progress: h.progress && typeof h.progress === "object" ? { have: num(h.progress.have), need: Math.max(1, num(h.progress.need, 1)) } : null,
    art: h.art ? str(h.art) : null,
  }));
  return { items, earned: num(raw?.earned, items.filter((i) => i.earned).length), of: num(raw?.of, items.length) };
}

/* ───────── fetchers (null when this backend has no such route) ───────── */
export const getWars = async () => { const r = await source().maybe("GET", "/tournament"); return r ? normWars(r) : null; };
export const getProject = async () => { const r = await source().maybe("GET", "/project"); return r ? normProject(r) : null; };
export const getHonours = async () => { const r = await source().maybe("GET", "/honours"); return r ? normHonours(r) : null; };
export async function contribute(coins: number) {
  const r = await source().post("/project/contribute", { coins });
  return {
    taken: num(r?.taken, coins), matched: num(r?.matched), funded: !!r?.funded, coins: r?.coins == null ? null : num(r.coins),
    renown: r?.renown ? { gained: num(r.renown.gained), rankUp: r.renown.rank_up ?? null } : null,
    project: r?.project ? normProject(r.project) : null,
  };
}

/** Where a source of points is earned, as a place id the store can go to. */
export const WHERE: Record<string, { place: string; label: string }> = {
  guild: { place: "guild", label: "the Guild" }, shop: { place: "shop", label: "your shop" }, roost: { place: "roost", label: "Pip's Roost" },
  docks: { place: "docks", label: "the Docks" }, market: { place: "market", label: "the Market" }, tavern: { place: "tavern", label: "the Tavern" },
};

/** Painted art for each point source and each objective. */
export const SOURCE_ART: Record<string, string> = {
  renown: "/assets/fx/star.webp", stars: "/assets/ui/bell.png", errands: "/assets/ui/seal_gold.png",
  calls: "/assets/ui/feather_3.png", placed: "/assets/ui/feather_2.png", steward: "/assets/ui/stamp_fish.png",
};
