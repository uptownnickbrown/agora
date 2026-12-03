/* The Tavern: Common Threads, rebuilt in the new system. Same API and rules
   as v1 (sixteen terms, four hidden groups, four mistakes, one board a day for
   the whole class). Tiles have weight, a wrong guess shakes, a right one lands
   as a coloured banner, mistakes are wax pips, and the finish is a card. */
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ErrandCollect } from "../guild/Collect";
import { AnimatePresence, motion } from "motion/react";
import { Empty, plainMessage, Btn, Icon, Paper, Portrait, Tag, cx, Eyebrow } from "../../../ui";
import { fx, haptic, reducedMotion, sfx } from "../../../juice";
import { portraitUrl } from "../../model";
import { game, useGame } from "../../store";
import { PlaceScene } from "../PlaceScene";
import { getBoards, getThreads, normThreads } from "../guild/data";
import { useLoad } from "../guild/hooks";
import { say, source } from "../guild/source";
import type { Boards, Threads } from "../guild/types";
import "../guild/guild.css";
import "./tavern.css";
import { useWarsPulse } from "../guild/WarsPulse";

const SHARE_SQUARE = ["\u{1F7E8}", "\u{1F7E9}", "\u{1F7E6}", "\u{1F7EA}"]; // share text only, never UI chrome
const tierCls = (t: number) => `is-t${Math.max(0, Math.min(3, t))}`;
const sizeFor = (t: string) => (t.length >= 10 ? "is-long" : t.length >= 8 ? "is-mid" : "");

export function Tavern() {
  useWarsPulse();
  const day = useGame((s) => s.state?.world.day ?? 0);
  const { data, error, reload, setData } = useLoad(getThreads, [day]);
  const [selected, setSelected] = useState<string[]>([]);
  const [order, setOrder] = useState<string[]>([]);
  const [shake, setShake] = useState(0);
  const [jiggle, setJiggle] = useState(0);
  const [landed, setLanded] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [pip, setPip] = useState<{ text: string; tone: "good" | "oops" | "near" } | null>(null);
  const [gained, setGained] = useState<number | null>(null);
  const submitRef = useRef<HTMLButtonElement>(null);
  const boardRef = useRef<HTMLDivElement>(null);
  const still = reducedMotion();

  // The board is today's terms minus the solved ones, in a shuffleable order.
  useEffect(() => {
    if (!data) return;
    const found = new Set(data.found.flatMap((g) => g.terms));
    setOrder((cur) => {
      const remaining = data.terms.filter((t) => !found.has(t));
      const keep = cur.filter((t) => remaining.includes(t));
      return [...keep, ...remaining.filter((t) => !keep.includes(t))];
    });
    setSelected((sel) => sel.filter((t) => !found.has(t)));
  }, [data]);

  const toggle = useCallback((t: string) => {
    if (busy || data?.finished) return;
    setSelected((sel) => {
      if (sel.includes(t)) { sfx.play("pop"); return sel.filter((x) => x !== t); }
      if (sel.length >= 4) { sfx.play("deny"); haptic("error"); return sel; }
      sfx.play("tick", { n: sel.length * 2 }); haptic("tick");
      return [...sel, t];
    });
  }, [busy, data?.finished]);

  function shuffle() {
    sfx.play("whoosh");
    setOrder((cur) => {
      const next = [...cur];
      for (let i = next.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [next[i], next[j]] = [next[j], next[i]]; }
      return next;
    });
  }

  async function submit() {
    if (selected.length !== 4 || busy || !data) return;
    setBusy(true);
    try {
      const out = await source().post("/puzzle/guess", { terms: selected });
      if (out.result === "correct") {
        sfx.play("chime"); haptic("success");
        setLanded(out.group?.name ?? null); window.setTimeout(() => setLanded(null), 1200);
        setSelected([]);
        setPip({ text: "That's a thread. Nicely tied.", tone: "good" });
        if (out.solved) {
          setGained(Number(out.effort_gained) || 0);
          window.setTimeout(() => {
            sfx.play("fanfare"); fx.confetti();
            if (out.effort_gained > 0) fx.fly({ src: "/assets/ui/effort_token.png", from: boardRef.current, to: "effort", n: Math.min(5, out.effort_gained + 1) });
          }, 500);
          game().refresh();
        }
      } else if (out.result === "one_away") {
        setShake((n) => n + 1); sfx.play("deny"); haptic("error");
        setPip({ text: "One away! So close.", tone: "near" });
      } else if (out.result === "already_guessed") {
        setJiggle((n) => n + 1); sfx.play("plop");
        setPip({ text: "You already tried that set.", tone: "oops" });
      } else {
        setShake((n) => n + 1); sfx.play("deny"); haptic("error");
        setPip({ text: out.finished ? "The ledger closes. Tomorrow, redemption." : "Not that one. Take another look.", tone: "oops" });
        if (out.finished) { sfx.play("sad"); setSelected([]); }
      }
      setData(await getThreads());
    } catch (e) { game().notify(say(e), true); }
    setBusy(false);
  }

  if (error && !data) {
    return (
      <PlaceScene place="tavern" narrow>
        <Empty art="/assets/pip/pip_concerned.png" title="The board fell off its nail" action={<Btn variant="gold" onClick={reload}>Try again</Btn>}>{plainMessage(error)}</Empty>
      </PlaceScene>
    );
  }
  if (!data) return <PlaceScene place="tavern" narrow><div className="a2-gh-skel" style={{ height: 360 }} /></PlaceScene>;

  const remaining = order.filter((t) => !data.found.some((g) => g.terms.includes(t)));
  const missed = data.finished && data.reveal ? data.reveal.filter((g) => !data.found.some((f) => f.name === g.name)) : [];
  const picked4 = selected.length === 4;

  return (
    <PlaceScene place="tavern" narrow sub="One board a day, the same for the whole class.">
      <Paper tone="solid" className="a2-tv-head">
        <div className="a2-grow">
          <Eyebrow>Day {data.day}</Eyebrow>
          <h2>Common Threads</h2>
          <p>Sixteen terms hide four groups of four. Find the threads that tie them.</p>
        </div>
        <Streak streak={data.streak} best={data.best} />
      </Paper>

      {data.classResult && data.classResult.of > 0 && !data.finished && (() => {
        const c = data.classResult!;
        const lost = Math.max(0, c.finished - c.solved);
        return (
          <div className="a2-tv-slate" role="img" aria-label={`${c.solved} of ${c.of} classmates have cracked today's board`}>
            <span className="a2-tv-slate__sq" aria-hidden="true">
              {Array.from({ length: Math.min(c.of, 30) }, (_, i) => <i key={i} className={i < c.solved ? "is-won" : i < c.finished ? "is-lost" : ""} />)}
            </span>
            <span>{c.solved > 0 ? <><b>{c.solved} of {c.of}</b> have cracked today's board{lost ? `, and ${lost} ran out of guesses` : ""}.</>
              : c.finished > 0 ? <><b>{c.finished} of {c.of}</b> have tried today's board. Nobody has cracked it yet.</>
                : <><b>Nobody has tried today's board yet.</b> Be the first of {c.of}.</>}</span>
          </div>
        );
      })()}

      <div className="a2-tv-found" aria-live="polite">
        <AnimatePresence initial={false}>
          {data.found.map((g) => <Banner key={g.name} g={g} fresh={landed === g.name} still={still} />)}
          {missed.map((g) => <Banner key={"m" + g.name} g={g} missed still={still} />)}
        </AnimatePresence>
      </div>

      {!data.finished && (
        <Paper tone="solid" className="a2-tv-play">
          <div className="a2-tv-pipline" aria-live="polite">
            <AnimatePresence mode="wait">
              <motion.div key={pip?.text ?? "idle"} className={cx("a2-tv-pip", pip && `is-${pip.tone}`)}
                          initial={still ? false : { opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
                <img src={pip?.tone === "oops" || pip?.tone === "near" ? "/assets/pip/pip_concerned.png" : "/assets/pip/pip_idle.png"} alt="" />
                <span>{pip?.text ?? (selected.length ? `${selected.length} of 4 picked` : "Pick four that belong together.")}</span>
              </motion.div>
            </AnimatePresence>
          </div>
          <motion.div ref={boardRef} className="a2-tv-grid" key={shake}
                      animate={shake && !still ? { x: [0, -9, 8, -6, 4, 0] } : undefined} transition={{ duration: 0.42 }}>
            {remaining.map((t) => {
              const on = selected.includes(t);
              return (
                <motion.button key={t} layout={!still} type="button" className={cx("a2-tv-tile", sizeFor(t), on && "is-on")} aria-pressed={on}
                               onClick={() => toggle(t)} whileTap={still ? undefined : { scale: 0.94 }}
                               animate={on ? { y: -4, scale: 1.04 } : { y: 0, scale: 1 }} transition={{ type: "spring", stiffness: 520, damping: 22 }}>
                  <span>{t}</span>
                </motion.button>
              );
            })}
          </motion.div>
          <div className="a2-tv-status">
            <span className="a2-tv-mistakes" aria-label={`${data.mistakesLeft} mistakes left`}>
              <small>Mistakes left</small>
              {Array.from({ length: data.maxMistakes }, (_, i) => <i key={i} className={i < data.mistakesLeft ? "" : "is-burned"} />)}
            </span>
            <span className="a2-small">{selected.length} of 4</span>
          </div>
          <div className="a2-tv-actions">
            <Btn size="sm" onClick={shuffle} icon={<Icon.refresh size={18} />}>Shuffle</Btn>
            <Btn size="sm" disabled={!selected.length} onClick={() => { sfx.play("pop"); setSelected([]); }}>Clear</Btn>
            <Btn ref={submitRef} variant="gold" className="a2-grow" disabled={!picked4} busy={busy} shine={picked4} onClick={submit}>Tie these four</Btn>
          </div>
          <p className="a2-tv-reward">Solve it for <b>+{data.rewardEffort} effort</b>, and +{data.flawlessBonus} more with a clean sheet.</p>
        </Paper>
      )}

      {data.finished && <Finish data={data} gained={gained} />}
      {data.finished && <ErrandCollect />}
    </PlaceScene>
  );
}

function Streak({ streak, best }: { streak: number; best: number }) {
  return (
    <div className={cx("a2-tv-streak", streak > 0 && "is-lit")} title="Solve it every day to keep your streak alive.">
      <img src="/assets/ui/icon_flame.png" alt="" />
      <b>{streak}</b>
      <small>{streak === 1 ? "day" : "days"}{best > streak ? ` · best ${best}` : ""}</small>
    </div>
  );
}

function Banner({ g, fresh, missed, still }: { g: { name: string; tier: number; terms: string[] }; fresh?: boolean; missed?: boolean; still: boolean }) {
  return (
    <motion.div layout={!still} className={cx("a2-tv-banner", tierCls(g.tier), missed && "is-missed")}
                initial={still ? false : { opacity: 0, scale: 0.6, y: 40 }} animate={{ opacity: 1, scale: 1, y: 0 }}
                transition={{ type: "spring", stiffness: 380, damping: 24 }}>
      {fresh && <i className="a2-tv-glint" aria-hidden="true" />}
      <b>{g.name}</b>
      <span>{g.terms.join(", ")}</span>
      {missed && <em>Missed today</em>}
    </motion.div>
  );
}

function Finish({ data, gained }: { data: Threads; gained: number | null }) {
  const boards = useLoad<Boards | null>(() => getBoards().catch(() => null), []);
  const flawless = data.solved && data.mistakesLeft === data.maxMistakes;
  const rows = data.tiers;
  const copy = async () => {
    const text = `Common Threads, day ${data.day}\n${rows.map((r) => r.map((t) => SHARE_SQUARE[t]).join("")).join("\n")}`;
    try {
      if (navigator.share && /Mobi|Android/i.test(navigator.userAgent)) { await navigator.share({ text }); return; }
      await navigator.clipboard?.writeText(text);
      sfx.play("page"); game().notify({ message: "Copied. Go gloat.", tone: "good" });
    } catch { game().notify({ message: "Your browser would not let me copy that.", tone: "info" }); }
  };
  const streaks = (boards.data?.streaks ?? []).slice(0, 5);
  const you = (boards.data?.streaks ?? []).find((r) => r.you);
  const cls = data.classResult;

  return (
    <>
      <Paper tone={data.solved ? "gold" : "solid"} className="a2-tv-finish">
        <img className="a2-tv-finish__pip" src={data.solved ? "/assets/pip/pip_celebrating.png" : "/assets/pip/pip_concerned.png"} alt="" />
        <h3>{data.solved ? (flawless ? "Flawless. Not a thread out of place." : "Solved. The threads come together.") : "The threads slipped away today."}</h3>
        <p>{data.solved ? "Pip is insufferably proud." : "Tomorrow, redemption. The missed groups are shown above."}</p>
        <div className="a2-row" style={{ gap: 8, justifyContent: "center", flexWrap: "wrap" }}>
          {data.solved && gained != null && gained > 0 && <Tag tone="forest">+{gained} effort</Tag>}
          {data.streak > 0 && <Tag tone="gold">{data.streak} day streak</Tag>}
        </div>
        {cls && cls.of > 0 && <ClassBlock cls={cls} solved={data.solved} />}
        <div className="a2-tv-share" aria-label="Your guesses">
          {rows.map((r, i) => <div key={i}>{r.map((t, k) => <i key={k} className={tierCls(t)} style={{ animationDelay: `${(i * 4 + k) * 35}ms` }} />)}</div>)}
        </div>
        <Btn variant={data.solved ? "gold" : "paper"} onClick={copy}>Copy share card</Btn>
      </Paper>

      <Paper tone="solid">
        <h4 className="a2-display" style={{ fontSize: 17, margin: "0 0 4px" }}>Longest streaks in class</h4>
        {!boards.data && <div className="a2-gh-skel" style={{ height: 90 }} />}
        {boards.data && !streaks.length && <p className="a2-small" style={{ margin: 0 }}>Nobody has a streak yet. Yours could be the first.</p>}
        <ul className="a2-gh-people">
          {streaks.map((r) => (
            <li key={r.id} className={cx("a2-gh-person", r.you && "is-you")}>
              <span className="a2-gh-pos">{r.pos}</span>
              <Portrait name={r.merchant} src={portraitUrl(r.portrait)} size={36} />
              <div className="a2-gh-person__who"><b><span>{r.you ? "You" : r.merchant}</span></b></div>
              <div className="a2-gh-person__val">{r.value} {r.value === 1 ? "day" : "days"}</div>
            </li>
          ))}
          {you && !streaks.some((r) => r.you) && (
            <li className="a2-gh-person is-you"><span className="a2-gh-pos">{you.pos}</span><Portrait name={you.merchant} src={portraitUrl(you.portrait)} size={36} /><div className="a2-gh-person__who"><b><span>You</span></b></div><div className="a2-gh-person__val">{you.value} {you.value === 1 ? "day" : "days"}</div></li>
          )}
        </ul>
        <p className="a2-small" style={{ margin: "10px 0 0" }}>A fresh board is posted after tonight's close.</p>
      </Paper>
    </>
  );
}

/** How the class is doing on today's board: one tile per merchant, gold for solved, grey for out of mistakes, open for still to play. Counts only, never names. */
function ClassBlock({ cls, solved }: { cls: { solved: number; finished: number; of: number }; solved: boolean }) {
  const of = Math.max(cls.of, cls.finished, cls.solved);
  const lost = Math.max(0, cls.finished - cls.solved);
  const playing = Math.max(0, of - cls.finished);
  const pct = of ? Math.round((100 * cls.solved) / of) : 0;
  const line = solved
    ? cls.solved <= 1 ? "You are the first in class to crack it." : cls.solved === of ? "Everyone in class solved it. A good day for the Tavern." : `You are one of ${cls.solved} in class to crack it so far.`
    : cls.solved === 0 ? "Nobody in class has cracked it yet." : `${cls.solved} in class cracked it. Tomorrow you could be one of them.`;
  const tiles = of <= 40;
  return (
    <div className="a2-tv-cls" aria-label={`${cls.solved} of ${of} solved, ${lost} ran out of mistakes, ${playing} still to play`}>
      <div className="a2-tv-cls__head"><b>{cls.solved}<small>/{of}</small></b><span>{line}</span></div>
      {tiles ? (
        <div className="a2-tv-cls__tiles" aria-hidden="true">
          {Array.from({ length: of }, (_, i) => <i key={i} className={i < cls.solved ? "is-solved" : i < cls.solved + lost ? "is-lost" : ""} style={{ animationDelay: `${300 + i * 40}ms` }} />)}
        </div>
      ) : (
        <div className="a2-tv-cls__bar" aria-hidden="true"><i style={{ width: `${pct}%` }} /></div>
      )}
      <div className="a2-tv-cls__key"><span><i className="is-solved" />Solved</span>{lost > 0 && <span><i className="is-lost" />Out of mistakes</span>}{playing > 0 && <span><i />Still to play</span>}</div>
    </div>
  );
}
