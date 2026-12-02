/* The finale, read into the paper. A stored edition is printed the night it
   closes and knows nothing about what scores in the Market Wars, so its
   "houses" story ranks the town by coppers even while the Wars are on, and
   its lighthouse story reads like a receipt. The live reads (GET /tournament
   and GET /project, already in the store's signals) put that right:

   - during the Wars, the houses story and the houses table are told in Wars
     points as of that edition's close;
   - the eve of the Wars says the coppers stop counting tomorrow;
   - the last day says who took the Wars, not who "leads";
   - every Wars edition carries "What this means for you" for where the Wars
     stand now (warsMeans);
   - the day the fund closed just short is told as the near miss it was.

   Pure: no store, no fetch. Crier.tsx passes the reads in. */
import type { Edition, House, Item, StopPress, WarsDay } from "./types";
import { fmt, nearMiss, warsMeans } from "./words";

const num = (v: unknown, d = 0): number => (typeof v === "number" && isFinite(v) ? v : d);

function houseOf(h: any): House {
  return { id: String(h?.id ?? ""), key: String(h?.key ?? ""), name: String(h?.name ?? "House"), short: String(h?.short ?? h?.name ?? "House"), color: String(h?.color ?? "#8A6A48") };
}

/** The first and last day of the Wars, from the read (first_day/last_day, else the schedule). */
function window(wars: any): { first: number; last: number } | null {
  const sched = Array.isArray(wars?.schedule) ? wars.schedule.map((s: any) => num(s?.day, NaN)).filter((d: number) => isFinite(d)) : [];
  const first = typeof wars?.first_day === "number" ? wars.first_day : sched.length ? Math.min(...sched) : null;
  const last = typeof wars?.last_day === "number" ? wars.last_day : sched.length ? Math.max(...sched) : null;
  return first != null && last != null && last >= first ? { first, last } : null;
}

/** The race in points after the Wars day that this edition closed. */
export function warsDayOf(day: number, wars: any): WarsDay | null {
  const w = window(wars);
  if (!w || day < w.first || day > w.last || !Array.isArray(wars?.race) || !wars.race.length) return null;
  const index = day - w.first + 1, of = w.last - w.first + 1;
  const rows = wars.race.map((r: any) => {
    const days: number[] = Array.isArray(r?.days) ? r.days.map((n: unknown) => num(n)) : [];
    // a race without the per-day split can only be shown as it stands now, and only on the newest day it covers
    const points = days.length ? days.slice(0, index).reduce((a, b) => a + b, 0) : num(r?.score);
    return { house: houseOf(r?.house), points, you: !!r?.you };
  });
  if (!wars.race.every((r: any) => Array.isArray(r?.days)) && index !== num(wars?.day, -1)) return null;
  rows.sort((a: WarsDay["rows"][number], b: WarsDay["rows"][number]) => b.points - a.points);
  return { index, of, final: day === w.last, rows };
}

const pts = (n: number) => `${fmt(n)} ${n === 1 ? "point" : "points"}`;

/** The houses story, told in the only currency the Wars count. */
function housesInPoints(it: Item, wd: WarsDay): Item {
  const [a, b] = wd.rows;
  if (!a) return it;
  const mine = wd.rows.find((r) => r.you);
  const tie = b && a.points === b.points;
  let headline: string, text: string;
  if (wd.final) {
    headline = tie ? "A dead heat at the top of the Wars" : `${a.house.short} takes the Wars`;
    text = b
      ? (tie ? `${a.house.short} and ${b.house.short} finished level on ${pts(a.points)}.` : `${a.house.short} finished on ${pts(a.points)}, ${fmt(a.points - b.points)} clear of ${b.house.short}.`)
      : `${a.house.short} finished on ${pts(a.points)}.`;
  } else {
    headline = tie ? "Level at the top of the Wars" : `${a.house.short} leads the Wars`;
    text = b
      ? `After day ${wd.index} of ${wd.of}, ${a.house.short} has ${pts(a.points)} to ${b.house.short}'s ${fmt(b.points)}.`
      : `After day ${wd.index} of ${wd.of}, ${a.house.short} has ${pts(a.points)}.`;
  }
  if (mine && mine !== a && mine !== b) text += ` Your house, ${mine.house.short}, ${wd.final ? "finished on" : "has"} ${fmt(mine.points)}.`;
  text += " The gap was made in renown, rush stars, errands, good calls and fish put back. Coppers do not count.";
  return { ...it, headline, text, who: null, good: null };
}

/** The Wars' own story on the last night: whoever is ahead has not "led", they have won. */
const LEADS_AT_END = /After day (\d+) of (\d+), (.+?) leads by (\d+)\./;
function warsStoryAtEnd(it: Item): Item {
  const m = it.text.match(LEADS_AT_END);
  if (!m || m[1] !== m[2]) return it;
  return { ...it, text: it.text.replace(LEADS_AT_END, `When the last day closed, ${m[3]} had taken the Wars by ${m[4]}.`) };
}

/** Is this edition about the Wars at all (the eve, the four days, the morning after)? */
function aboutWars(e: Edition, wars: any): boolean {
  const w = window(wars);
  if (w && e.day >= w.first - 1 && e.day <= w.last) return true;
  return /market_wars/.test(e.lead.art ?? "") || /market wars/i.test(e.lead.headline) || e.items.some((i) => i.kind === "wars");
}

export function withFinale(e: Edition, wars: any, project: any): Edition {
  if (e.special) return e;
  let out: Edition = e;

  if (wars && typeof wars === "object") {
    const w = window(wars);
    const wd = warsDayOf(e.day, wars);
    const eve = !!w && e.day === w.first - 1;
    const items = out.items.map((it) => {
      if (it.kind === "houses" && wd) return housesInPoints(it, wd);
      if (it.kind === "houses" && eve) return { ...it, text: `${it.text.replace(/\s+$/, "")} None of that counts once the Wars begin tomorrow: coppers do not score.` };
      if (it.kind === "wars" && wd?.final) return warsStoryAtEnd(it);
      return it;
    });
    out = { ...out, items, wars: wd, warsMeans: aboutWars(e, wars) ? warsMeans(wars, e.lead.headline) : null };
  } else if (/market_wars/.test(e.lead.art ?? "") || /market wars/i.test(e.lead.headline)) {
    // the Wars read is not in yet: still never say that trades count
    out = { ...out, warsMeans: warsMeans(null, e.lead.headline) };
  }

  if (project && typeof project === "object" && project.state === "failed" && num(project.deadline_day, -1) === e.day) {
    const target = num(project.target), raised = num(project.raised), remaining = num(project.remaining, target - raised);
    const miss = nearMiss(remaining, target, out.prices);
    if (miss) {
      const hist: { day: number; coins: number }[] = Array.isArray(project.history) ? project.history.map((h: any) => ({ day: num(h?.day), coins: num(h?.coins) })) : [];
      const last = hist.filter((h) => h.coins > 0).pop();
      const lastLine = last
        ? last.day === e.day
          ? `The last ${fmt(last.coins)} came in on closing day. It was nearly enough.`
          : `The last gift came in on day ${last.day}, ${e.day - last.day === 1 ? "a day" : `${e.day - last.day} days`} before the deadline. Nothing came after it.`
        : null;
      const mine = num(project.me?.refunded, num(project.me?.given));
      const rest = out.lead.body.filter((p) => !/^The fund closed at/i.test(p));
      out = {
        ...out,
        lead: {
          ...out.lead,
          kind: "beat", art: "events/lighthouse_fund.png", good: null,
          headline: `${miss.head} short`,
          lede: `The fund closed at ${fmt(raised)} of ${fmt(target)}. ${miss.size ? `One more gift the size of ${miss.size} would have lit it.` : "One more gift would have lit it."}`,
          body: [...(lastLine ? [lastLine] : []), ...rest, ...(mine > 0 ? [`Your ${fmt(mine)} went home with everyone else's.`] : [])],
        },
        nearMiss: { raised, target, remaining },
      };
    }
  }
  return out;
}

/** The fund closes tonight (or tomorrow night) and is not full: the paper stops the press for it. */
export function stopPressOf(project: any): StopPress | null {
  if (!project || project.state !== "open") return null;
  const daysLeft = num(project.days_left, 99), remaining = num(project.remaining);
  if (daysLeft > 1 || !(remaining > 0)) return null;
  return {
    name: String(project.name ?? "The Lighthouse"), raised: num(project.raised), target: num(project.target), remaining, daysLeft,
    given: num(project.me?.given), canGive: project.me?.can_give !== false,
  };
}
