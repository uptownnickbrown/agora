/* The Crier: the town paper. Opens on the newest edition (or the one named in
   the address: #/{wid}/crier?day=22), marks it read, lets you stamp stories
   and flip back through the week. Before the first close there is no edition
   on the server, so the press runs an Opening Day Extra from what the town
   already knows (opening.ts). */
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { reducedMotion, sfx } from "../../../juice";
import { Btn, Empty, Icon, Loading } from "../../../ui";
import { game, onWorldEvent, useGame } from "../../store";
import { PlaceScene } from "../PlaceScene";
import { crierApi, emptyTally, errorLine, withShopNames } from "./api";
import { BackNumbers } from "./BackNumbers";
import { stopPressOf, withFinale } from "./finale";
import { Arrivals, Dateline, Harbour, Lead, Masthead, PriceTable, Standings, StopPress, Story, Tomorrow, WarsMeans } from "./Paper";
import { stampFeel } from "./Stamps";
import type { Cover, Edition, StampId, Tally } from "./types";
import { STAMP_IDS } from "./types";
import "./crier.css";

const POLISH_WAIT_MS = 6000;

/* Ink on the Opening Day Extra stays on this device: the extra is printed
   here, so there is no edition on the server to stamp yet. */
const inkKey = () => `a2_crier_ink_${game().wid ?? ""}_${game().state?.player.id ?? ""}`;
function readInk(): Record<string, StampId> {
  try {
    const raw = JSON.parse(localStorage.getItem(inkKey()) ?? "{}");
    const out: Record<string, StampId> = {};
    for (const k of Object.keys(raw ?? {})) if (STAMP_IDS.includes(raw[k])) out[k] = raw[k];
    return out;
  } catch { return {}; }
}
function writeInk(ink: Record<string, StampId>) {
  try { localStorage.setItem(inkKey(), JSON.stringify(ink)); } catch { /* private window: the ink lasts the visit */ }
}
function inked(e: Edition): Edition {
  const ink = readInk();
  const by: Record<string, Tally> = {};
  for (const k of Object.keys(ink)) by[k] = { ...emptyTally(), mine: ink[k] };
  return { ...e, stamps: { ...e.stamps, by_item: by } };
}

export function Crier() {
  const dayParam = useGame((s) => s.params.day);
  const wars = useGame((s) => s.signals.wars);
  const project = useGame((s) => s.signals.project);
  const [covers, setCovers] = useState<Cover[] | null>(null);
  const [raw, setEd] = useState<Edition | null>(null);
  // The finale's live reads re-tell what a stored edition could not know (finale.ts).
  const ed = useMemo(() => (raw ? withFinale(raw, wars, project) : null), [raw, wars, project]);
  const stop = useMemo(() => stopPressOf(project), [project]);
  const [dir, setDir] = useState<1 | -1>(1);
  const [err, setErr] = useState<string | null>(null);
  const [pending, setPending] = useState<Record<string, boolean>>({});
  const [freshLede, setFreshLede] = useState(false);
  /** nothing printed and nothing to print an extra from */
  const [bare, setBare] = useState(false);
  const names = useRef<Record<string, string>>({});
  /** how many papers were waiting when the paper was opened (the server counts editions, not posts), and which of them this visit has turned to */
  const waiting = useRef<number | null>(null);
  if (waiting.current == null) waiting.current = Math.max(0, Number(useGame.getState().state?.badges?.crier_unread) || 0);
  const [turned, setTurned] = useState<ReadonlySet<number>>(() => new Set());
  const top = useRef<HTMLDivElement>(null);
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);

  const show = useCallback(async (day: number, latest: number | null, how: 1 | -1) => {
    try {
      const api = crierApi();
      // Only the newest edition is "opened" (stored, and eligible for the polish); back numbers are plain reads.
      const next = day === latest ? await api.open(day) : await api.get(day);
      if (!live.current) return;
      setDir(how); setEd(withShopNames(next, names.current)); setErr(null); setFreshLede(false);
      setTurned((t) => (t.has(day) ? t : new Set(t).add(day)));
      game().setParams({ day: String(day) });
    } catch (e) {
      if (live.current) setErr(errorLine(e));
    }
  }, []);

  const load = useCallback(async () => {
    setErr(null);
    try {
      const api = crierApi();
      const [list, shops] = await Promise.all([api.list(14), api.shopNames().catch(() => ({}))]);
      if (!live.current) return;
      names.current = shops;
      setCovers(list.covers);
      if (list.latest == null) {
        // Nothing has gone to press yet: run the Opening Day Extra.
        const extra = await api.opening().catch(() => null);
        if (!live.current) return;
        setEd(extra ? inked(extra) : null); setBare(!extra);
      } else {
        const want = Number(dayParam);
        const day = list.covers.some((c) => c.day === want) ? want : list.latest;
        await show(day, list.latest, 1);
      }
      // Opening the paper is reading it, whatever was on the table: clear the badge.
      game().markCrierRead();
      void game().refreshSignals(true);
    } catch (e) {
      if (live.current) setErr(errorLine(e));
    }
  }, [dayParam, show]);

  useEffect(() => { void load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);

  // The day closes while the extra is on the table: the real first edition is out.
  const special = !!ed?.special;
  useEffect(() => {
    if (!special) return;
    return onWorldEvent((m) => { if ((m as any)?.type === "day_closed") void load(); });
  }, [special, load]);

  // The optional rewrite of the lead lands a few seconds after opening: look once, quietly.
  const latest = covers?.[0]?.day ?? null;
  useEffect(() => {
    if (!ed || ed.special || ed.polished || ed.day !== latest) return;
    const t = window.setTimeout(async () => {
      try {
        const again = await crierApi().get(ed.day);
        if (live.current && again.polished) {
          setEd((cur) => (cur && cur.day === again.day ? { ...cur, lead: again.lead, polished: true } : cur));
          setFreshLede(true);
        }
      } catch { /* the template stays */ }
    }, POLISH_WAIT_MS);
    return () => window.clearTimeout(t);
  }, [ed?.day, ed?.polished, latest]); // eslint-disable-line react-hooks/exhaustive-deps

  const flip = useCallback((day: number, how: 1 | -1) => {
    sfx.play("page");
    void show(day, latest, how).then(() => top.current?.scrollIntoView({ block: "start", behavior: reducedMotion() ? "auto" : "smooth" }));
  }, [show, latest]);

  // Arrow keys turn the page on a keyboard.
  useEffect(() => {
    if (!ed) return;
    const onKey = (k: KeyboardEvent) => {
      const el = document.activeElement as HTMLElement | null;
      if (el && /input|textarea|select/i.test(el.tagName)) return;
      if (k.key === "ArrowLeft" && ed.nav.prev != null) flip(ed.nav.prev, 1);
      if (k.key === "ArrowRight" && ed.nav.next != null) flip(ed.nav.next, -1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [ed, flip]);

  const press = useCallback(async (item: string, stamp: StampId, at: Element) => {
    if (!ed || pending[item]) return;
    const day = ed.day;
    const before = ed.stamps.by_item[item] ?? emptyTally();
    const lifting = before.mine === stamp;
    stampFeel(at, stamp, lifting);
    // Ink first, the server confirms: the mark lands at once and the counts follow.
    const guess = { counts: { ...before.counts }, total: before.total, mine: lifting ? null : stamp } as typeof before;
    if (before.mine) guess.counts[before.mine] = Math.max(0, guess.counts[before.mine] - 1);
    if (!lifting) guess.counts[stamp] += 1;
    guess.total = Object.values(guess.counts).reduce((n, v) => n + v, 0);
    const put = (t: typeof before) => setEd((cur) => (cur && cur.day === day ? { ...cur, stamps: { ...cur.stamps, by_item: { ...cur.stamps.by_item, [item]: t } } } : cur));
    put(guess);
    if (ed.special) {
      // the extra's ink is kept here; counts are left out because nobody else can see it
      const ink = readInk();
      if (lifting) delete ink[item]; else ink[item] = stamp;
      writeInk(ink);
      put({ ...emptyTally(), mine: lifting ? null : stamp });
      return;
    }
    setPending((p) => ({ ...p, [item]: true }));
    try {
      const r = await crierApi().stamp(day, item, stamp);
      if (live.current) put({ counts: r.counts, total: r.total, mine: r.mine });
    } catch (e) {
      if (live.current) { put(before); game().notify(errorLine(e), true); }
    } finally {
      if (live.current) setPending((p) => ({ ...p, [item]: false }));
    }
  }, [ed, pending]);

  const body = (() => {
    if (err && !ed) {
      return (
        <Empty art="/assets/pip/pip_astonished.png" title="The press jammed" action={<Btn variant="gold" onClick={() => void load()}>Try again</Btn>}>
          {err}
        </Empty>
      );
    }
    if (bare && !ed) {
      return (
        <Empty art="/assets/pip/pip_idle.png" title="The press is warming up" action={<Btn variant="gold" onClick={() => game().go("town")}>Back to town</Btn>}>
          The first edition is printed when the day closes. Come back tomorrow morning and the ink will be dry.
        </Empty>
      );
    }
    if (!ed) return <Loading label="Setting the type" />;
    const tallies = ed.stamps.by_item;
    // "guild?room=lighthouse": a place, and the room inside it
    const onGo = (to: string) => {
      const [place, q] = to.split("?");
      const params = q ? Object.fromEntries(new URLSearchParams(q)) : undefined;
      game().go(place, params ? { params } : undefined);
    };
    // the papers that were waiting and that this visit has not turned to yet, newest first
    const unread = new Set((covers ?? []).slice(0, waiting.current ?? 0).map((c) => c.day).filter((d) => d !== ed.day && !turned.has(d)));
    const nextUnread = [...unread].sort((a, b) => b - a)[0];
    return (
      <>
        <div ref={top} className="a2-cr-top" />
        <AnimatePresence mode="wait" initial={false} custom={dir}>
          <motion.div key={ed.special ?? ed.day} className={ed.special ? "a2-cr-sheet is-extra" : "a2-cr-sheet"} custom={dir}
            variants={{
              enter: (d: number) => ({ opacity: 0, x: reducedMotion() ? 0 : d * -36, rotate: reducedMotion() ? 0 : d * -1.2 }),
              center: { opacity: 1, x: 0, rotate: 0 },
              exit: (d: number) => ({ opacity: 0, x: reducedMotion() ? 0 : d * 44, rotate: reducedMotion() ? 0 : d * 1.6 }),
            }}
            initial="enter" animate="center" exit="exit" transition={{ duration: 0.26, ease: [0.22, 1, 0.36, 1] }}>
            <Masthead e={ed} />
            <Dateline e={ed} onFlip={flip} />
            {stop && <StopPress s={stop} onGo={() => game().go("guild", { params: { room: "lighthouse" } })} />}
            {nextUnread != null && !ed.special && (
              <button type="button" className="a2-cr-unread" onClick={() => flip(nextUnread, nextUnread < ed.day ? 1 : -1)}>
                <span className="a2-cr-unread__n a2-num" aria-hidden>{unread.size}</span>
                <span className="a2-cr-unread__txt">
                  <b>{unread.size === 1 ? "One paper you have not read" : `${unread.size} papers you have not read`}</b>
                  <small>Read day {nextUnread} first</small>
                </span>
                <Icon.chevron size={18} />
              </button>
            )}
            <div className="a2-cr-front">
              <div className="a2-cr-main">
                <Lead e={ed} tally={tallies.lead} onPress={press} busy={!!pending.lead} fresh={freshLede} />
                {ed.warsMeans && <WarsMeans text={ed.warsMeans} onGo={() => game().go("guild", { params: { room: "houses" } })} />}
                <div className="a2-cr-side a2-cr-side--wide"><Harbour e={ed} onGo={onGo} /><Tomorrow e={ed} /></div>
                {ed.arrivals && <Arrivals rows={ed.arrivals} where="wide" />}
              </div>
              <div className="a2-cr-col">
                {ed.items.map((it) => <Story key={it.id} e={ed} it={it} tally={tallies[it.id]} onPress={press} busy={!!pending[it.id]} onGo={onGo} />)}
              </div>
            </div>
            {ed.arrivals && <Arrivals rows={ed.arrivals} where="narrow" />}
            <div className="a2-cr-lower">
              <PriceTable rows={ed.prices} lead={ed.lead.kind === "mover" ? ed.lead.good : null} live={!!ed.special} />
              <Standings e={ed} />
              <div className="a2-cr-side a2-cr-side--narrow">
                <Harbour e={ed} onGo={onGo} />
                <Tomorrow e={ed} />
              </div>
            </div>
          </motion.div>
        </AnimatePresence>
        {covers && <BackNumbers covers={covers} current={ed.day} unread={unread} onPick={(d) => flip(d, d < ed.day ? 1 : -1)} />}
      </>
    );
  })();

  return (
    <PlaceScene place="crier" className="a2-cr" sub="Fresh ink, a little gossip, all the prices.">
      {body}
    </PlaceScene>
  );
}
