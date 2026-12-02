/* The Market Wars, as seen from the Docks.

   While the Wars run, a fish put back scores for your house. The Docks say so
   where you are standing: a ribbon on the water with your house, today's house
   objective when it is a Docks one, and the housemates who have scored today;
   and the moment a release scores, the house shield rises off the card with the
   number, and the line under the card says what it did ("+5 for House Anchor",
   or "Mind the Harbour is met: +80 to Anchor").

   Everything shown is what GET /tournament said, read before and after the
   release. Nothing is computed here that the server did not say. The Lab sets a
   stand-in tally with setLabWars (and the mock release moves it). */
import React, { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../../../api";
import { cx } from "../../../ui";
import { useGame } from "../../store";
import { tintOf } from "../guild/crests";
import { normWars, type Wars } from "../guild/finale";
import { ordinal } from "../guild/hooks";

/* ───────── the Lab's stand-in ───────── */

let labWars: any = null;
/** The Lab: the raw /tournament the Docks should read (null: no Wars). */
export function setLabWars(raw: any) { labWars = raw; }
/** The Lab's mock release: n fish put back move the stand-in tally the way the server would. */
export function labWarsRelease(n: number) {
  const w = labWars;
  if (!w || w.status !== "active" || !w.me?.today) return;
  const src = (w.me.today.sources ?? []).find((s: any) => s.key === "steward");
  if (!src) return;
  const room = Math.max(0, src.cap - src.units);
  const take = Math.min(room, n);
  if (!take) return;
  const per = (w.rules?.sources ?? []).find((s: any) => s.key === "steward")?.points ?? 5;
  src.units += take; src.points += take * per;
  w.me.points += take * per; w.me.today.points += take * per;
  const mine = (w.race ?? []).find((h: any) => h.you);
  if (mine) mine.score += take * per;
  const o = w.objective;
  if (o && o.source === "steward" && !o.met) {
    o.progress = Math.min(o.target, (o.progress ?? 0) + take);
    if (o.progress >= o.target) { o.met = true; if (mine) mine.score += o.bonus; }
  }
  if (mine) {
    const race = [...w.race].sort((a: any, b: any) => b.score - a.score);
    race.forEach((h: any, i: number) => { h.pos = i + 1; });
    w.race = race;
  }
}

async function readWars(wid: string | null, offline: boolean): Promise<Wars | null> {
  if (offline) return labWars ? normWars(JSON.parse(JSON.stringify(labWars))) : null;
  if (!wid) return null;
  const raw = await api.maybe("GET", `/worlds/${wid}/tournament`).catch(() => null);
  return raw ? normWars(raw) : null;
}

/* ───────── what a release did for the house ───────── */

export interface HouseNote {
  key: string; short: string; name: string; tint: string;
  /** points this release added to the viewer's own tally (before any small-house bonus) */
  gained: number;
  /** the fish put back that still count today, and the day's cap */
  units: number; cap: number;
  /** the house objective this release met, if it did */
  met: { title: string; bonus: number } | null;
  pos: number | null; behind: number; leader: string | null; climbed: boolean;
  /** for the "you did it" card: the same key the Wars pulse uses, so it never plays twice */
  cardKey: string; eyebrow: string;
}

function noteOf(a: Wars, b: Wars): HouseNote | null {
  const house = b.me?.house;
  if (!house || b.status !== "active" || !b.me?.counts) return null;
  const sa = a.me?.sources.find((s) => s.key === "steward");
  const sb = b.me.sources.find((s) => s.key === "steward");
  const sameDay = a.today === b.today;
  const gained = Math.max(0, (sb?.points ?? 0) - (sameDay ? sa?.points ?? 0 : 0));
  const o = b.objective;
  const met = o && o.met && !(sameDay && a.objective?.met && a.objective.key === o.key) ? { title: o.title, bonus: o.bonus } : null;
  const mineA = a.race.find((h) => h.you), mineB = b.race.find((h) => h.you);
  const lead = b.race[0];
  return {
    key: house.key, short: house.short, name: house.name, tint: tintOf(house), gained,
    units: sb?.units ?? 0, cap: sb?.cap ?? 0, met,
    pos: mineB?.pos ?? null, behind: lead && !lead.you && mineB ? Math.max(0, lead.score - mineB.score) : 0,
    leader: lead && !lead.you ? lead.short : null,
    climbed: !!(mineA && mineB && mineB.pos < mineA.pos),
    cardKey: `wars-met:${b.today}:${o?.key ?? ""}`, eyebrow: `Market Wars, day ${b.day ?? 1} of ${b.of ?? 4}`,
  };
}

/** The Docks' own read of the Wars: loaded on arrival (from week 6), re-read after each release. */
export function useDocksWars() {
  const wid = useGame((s) => s.wid);
  const offline = useGame((s) => s.offline);
  const week = useGame((s) => s.state?.world.week ?? 0);
  const [wars, setWars] = useState<Wars | null>(null);
  const ref = useRef<Wars | null>(null);
  ref.current = wars;
  useEffect(() => {
    let on = true;
    if (!offline && week < 6) { setWars(null); return; }
    void readWars(wid, offline).then((w) => { if (on) setWars(w && w.status === "active" ? w : null); });
    return () => { on = false; };
  }, [wid, offline, week]);

  /** After a release: read again and say what it did. Null when the Wars are not on (or nothing scored). */
  const afterRelease = useCallback(async (): Promise<HouseNote | null> => {
    const before = ref.current;
    if (!before) return null;
    const after = await readWars(wid, offline);
    if (!after || after.status !== "active") { setWars(null); return null; }
    setWars(after);
    return noteOf(before, after);
  }, [wid, offline]);

  return { wars, afterRelease };
}

/* ───────── the ribbon on the water ───────── */

export function HouseRibbon({ wars, onOpen, shieldRef }: { wars: Wars; onOpen: () => void; shieldRef?: React.Ref<HTMLImageElement> }) {
  const house = wars.me?.house;
  const mine = wars.race.find((h) => h.you);
  if (!house || !mine) return null;
  const o = wars.objective;
  const here = o && (o.source === "steward" || o.where === "docks");
  const stew = wars.me?.sources.find((s) => s.key === "steward");
  const left = stew ? Math.max(0, stew.cap - stew.units) : 0;
  const mates = wars.mates.filter((m) => !m.you && m.today > 0).sort((a, b) => b.today - a.today).slice(0, 2);
  const per = wars.rules.sources.find((s) => s.key === "steward")?.points || 5;
  const line = here && o
    ? (o.met ? `${o.title}: met, +${o.bonus} to ${house.short}` : `${o.title}: ${o.progress} of ${o.target} ${o.unit || "fish"} so far`)
    : stew ? (left > 0 ? `A fish let go is +${per} for ${house.short}, ${left} more today` : `Your ${stew.cap} fish for ${house.short} are in today`) : "";
  return (
    <button type="button" className={cx("a2-dk__house", here && o?.met && "is-met")} style={{ "--house": tintOf(house) } as React.CSSProperties}
            onClick={onOpen} data-nostage aria-label={`House ${house.short}, ${ordinal(mine.pos)} in the Market Wars. ${line}. Open the Wars.`}>
      <img ref={shieldRef} src={`/assets/rank/house_${house.key}.webp`} alt="" draggable={false} />
      <span className="a2-dk__housetext">
        <b>{house.short} <em>{ordinal(mine.pos)} in the Wars</em></b>
        {line && <small>{line}</small>}
        {mates.length > 0 && <small className="a2-dk__housemates">{mates.map((m) => `${m.merchant} +${m.today}`).join(", ")} today</small>}
      </span>
    </button>
  );
}

/** The line under a settled catch card: what the release did for the house. */
export function HouseLine({ note }: { note: HouseNote }) {
  if (!note.gained && !note.met) {
    if (!note.cap || note.units < note.cap) return null;
    return (
      <p className="a2-dkc__house" style={{ "--house": note.tint } as React.CSSProperties}>
        <img src={`/assets/rank/house_${note.key}.webp`} alt="" />
        <span>Your {note.cap} fish for House {note.short} are already in today. This one is for the harbour.</span>
      </p>
    );
  }
  const where = note.pos == null ? "" : note.pos === 1 ? `${note.short} leads the Market Wars.`
    : note.climbed ? `${note.short} climbs to ${ordinal(note.pos)}${note.leader ? `, ${note.behind.toLocaleString()} behind ${note.leader}` : ""}.`
    : `${note.short} is ${ordinal(note.pos)}${note.leader ? `, ${note.behind.toLocaleString()} behind ${note.leader}` : ""}.`;
  return (
    <div className={cx("a2-dkc__house", note.met && "is-met")} style={{ "--house": note.tint } as React.CSSProperties} role="status">
      <img src={`/assets/rank/house_${note.key}.webp`} alt="" />
      <span>
        {note.met
          ? <><b>{note.met.title} is met</b> +{note.met.bonus.toLocaleString()} to House {note.short}{note.gained ? `, and +${note.gained} from you` : ""}. {where}</>
          : <><b>+{note.gained} for House {note.short}</b> {where}</>}
      </span>
    </div>
  );
}
