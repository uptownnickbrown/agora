/* The two nights of the term that are not ordinary mornings. Each is its own
   full-screen scene and plays before the Day card.

   THE FINAL BELL (the close of the last day of the Market Wars)
     toll    the bell rings three times; the Guild has the tally
     race    six house shields climb their poles from where they stood at the
             last dawn to where they finished; the story is told in words
     yours   winners: the banner drops, the trophy, your own points
             everyone else: what your house did, what you put on the board
             then the three honours, by portrait

   THE LAMP (the night the class's lighthouse is lit)
     dark    the town at night, the lamp unlit; the reader lights it
     lit     the beam sweeps the painting and the givers' names pass through it
     yours   one line about this reader: what they gave, or that they did not,
             and that it shines on their shop all the same

   Both are told from what the server sent (dawn.tournament, GET /tournament,
   dawn.project, GET /project): nobody is invented and nothing is settled here. */
import React, { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { fx, haptic, reducedMotion, RollNumber, sfx } from "../../juice";
import { Art, Btn, cx, Icon, Portrait } from "../../ui";
import { portraitUrl, rankByScore } from "../model";
import type { DawnHouse, Moment } from "../types";
import { MomentCtx, MomentFrame } from "./MomentStage";
import "./finale.css";

const ordinal = (n: number) => { const s = ["th", "st", "nd", "rd"], v = n % 100; return `${n}${s[(v - 20) % 10] || s[v] || s[0]}`; };
const shortOf = (h: { name: string; short?: string }) => h.short ?? h.name.replace(/^House\s+/, "");
const keyOf = (h: { name: string; short?: string; key?: string }) => (h.key ?? shortOf(h)).toLowerCase().replace(/[^a-z]/g, "");

/** A house shield: the painted one, or its colour and letter when there is no painting for it. */
function Shield({ h, size = 44 }: { h: { name: string; short?: string; key?: string; color?: string }; size?: number }) {
  return (
    <span className="a2-fb-shield" style={{ width: size, height: size * 1.18 }}>
      <Art src={`/assets/rank/house_${keyOf(h)}.webp`}
           fallback={<span className="a2-fb-shield__plain" style={{ background: h.color }}>{shortOf(h).charAt(0)}</span>} />
    </span>
  );
}

type Racer = DawnHouse & { before: number; rankBefore: number; rankAfter: number };

/** The race as the last day ran it: where each house stood at dawn, and where the bell found it. */
function racers(m: Extract<Moment, { kind: "finalbell" }>): Racer[] {
  const view = m.view?.race ?? [];
  const rows = m.wars.race.map((h) => {
    const v = view.find((r) => r.house.name === h.name);
    const score = h.score ?? v?.score ?? 0;
    const last = h.dayScore ?? (v?.days?.length ? v.days[v.days.length - 1] : 0);
    return { ...h, key: h.key ?? v?.house.key, score, before: Math.max(0, score - last), rankBefore: 0, rankAfter: 0 };
  });
  // Places from the scores themselves (ties share), never a `pos` taken at another moment than the bars.
  const befores = rows.map((r) => r.before), afters = rows.map((r) => r.score ?? 0);
  rows.forEach((r) => { r.rankBefore = rankByScore(r.before, befores); r.rankAfter = rankByScore(r.score ?? 0, afters); });
  return rows;
}

/** The race in a sentence or two, from the numbers alone. */
function story(rs: Racer[], m: Extract<Moment, { kind: "finalbell" }>): string[] {
  const out: string[] = [];
  const champs = (m.wars.champions?.length ? m.wars.champions : m.wars.champion ? [m.wars.champion] : []).map((c) => rs.find((r) => r.name === c.name)).filter(Boolean) as Racer[];
  const c = champs[0];
  if (!c) return out;
  const second = [...rs].sort((a, b) => (b.score ?? 0) - (a.score ?? 0)).find((r) => !champs.includes(r));
  const lastDay = (c.score ?? 0) - c.before;
  if (champs.length > 1) {
    out.push(`${champs.map(shortOf).join(" and ")} finished level on ${(c.score ?? 0).toLocaleString()}. They share the crown.`);
  } else if (c.rankBefore > 1) {
    const ahead = rs.find((r) => r.rankBefore === 1)!;
    out.push(`${shortOf(c)} woke ${ordinal(c.rankBefore)}, ${(ahead.before - c.before).toLocaleString()} behind ${shortOf(ahead)}. ${lastDay.toLocaleString()} points later, the banner is theirs.`);
  } else {
    // Did anybody ever lead them? (GET /tournament has every day.)
    const days = m.view?.race?.find((r) => r.house.name === c.name)?.days ?? [];
    let led = true, run = 0;
    const runs = new Map<string, number>();
    for (let d = 0; d < days.length; d++) {
      run += days[d] ?? 0;
      for (const o of m.view?.race ?? []) {
        const v = (runs.get(o.house.name) ?? 0) + (o.days?.[d] ?? 0);
        runs.set(o.house.name, v);
        if (o.house.name !== c.name && v > run) led = false;
      }
    }
    out.push(`${shortOf(c)} ${days.length && led ? "led from the first bell to the last" : "led at the last dawn and held on"}${second ? `. ${shortOf(second)} finished ${((c.score ?? 0) - (second.score ?? 0)).toLocaleString()} behind` : ""}.`);
  }
  const mine = rs.find((r) => r.you);
  if (mine && !champs.includes(mine)) {
    const moved = mine.rankBefore - mine.rankAfter;
    out.push(`Your house, ${shortOf(mine)}, finished ${ordinal(mine.rankAfter)} on ${(mine.score ?? 0).toLocaleString()}${moved > 0 ? `, up from ${ordinal(mine.rankBefore)} on the last day` : moved < 0 ? `, down from ${ordinal(mine.rankBefore)}` : ""}.`);
  }
  return out;
}

const RACE_MS = 3000;

export function FinalBellMoment({ m, ctx }: { m: Extract<Moment, { kind: "finalbell" }>; ctx: MomentCtx }) {
  const still = reducedMotion();
  const [step, setStep] = useState<"toll" | "race" | "yours">("toll");
  const [ready, setReady] = useState(still);
  const [run, setRun] = useState(still);        // the shields have started climbing
  const [home, setHome] = useState(still);      // and arrived
  const rs = useMemo(() => racers(m), [m]);
  const lines = useMemo(() => story(rs, m), [rs, m]);
  const max = Math.max(1, ...rs.map((r) => r.score ?? 0));
  const champNames = (m.wars.champions?.length ? m.wars.champions : m.wars.champion ? [m.wars.champion] : []).map((c) => c.name);
  const won = !!m.wars.won;
  const mine = rs.find((r) => r.you) ?? null;
  const me = m.view?.me ?? null;
  const myPoints = me?.points ?? m.wars.me?.points ?? 0;
  const mates = ((m.view as any)?.house ?? []) as { merchant: string; points: number; you?: boolean; portrait?: string | null }[];
  const top = mates.length > 1 && mates.every((x) => x.you || x.points < myPoints);
  const timers = useRef<number[]>([]);
  const later = (fn: () => void, ms: number) => { timers.current.push(window.setTimeout(fn, still ? 0 : ms)); };
  useEffect(() => () => { timers.current.forEach((t) => window.clearTimeout(t)); }, []);

  // Three tolls, then the tally may be heard.
  useEffect(() => {
    sfx.play("bell"); haptic("heavy");
    later(() => { sfx.play("bell"); haptic("heavy"); }, 800);
    later(() => { sfx.play("bell"); haptic("heavy"); setReady(true); }, 1600);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The race: a held breath at the dawn standings, then the climb, then the winner's flourish.
  useEffect(() => {
    if (step !== "race") return;
    if (still) { setRun(true); setHome(true); return; }
    later(() => { setRun(true); sfx.play("whoosh"); let n = 0; const t = window.setInterval(() => { sfx.play("tick", { n: Math.min(9, n++) }); if (n > 12) window.clearInterval(t); }, RACE_MS / 13); timers.current.push(t as unknown as number); }, 900);
    later(() => { setHome(true); sfx.play(won ? "fanfare" : "success"); haptic("success"); if (won) fx.confetti(); }, 900 + RACE_MS + 150);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step]);

  useEffect(() => {
    if (step !== "yours") return;
    sfx.play(won ? "rankup" : "chime");
    if (won && !still) { later(() => fx.confetti(), 500); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step]);

  const next = () => {
    if (step === "toll") { if (!ready) return; sfx.play("page"); setStep("race"); return; }
    if (step === "race") {
      if (!home) { timers.current.forEach((t) => { window.clearTimeout(t); window.clearInterval(t); }); timers.current = []; setRun(true); setHome(true); return; }
      sfx.play("page"); setStep("yours"); return;
    }
    ctx.done();
  };
  useEffect(() => { ctx.bind(next); });

  const cta = step === "toll" ? "Hear the tally" : step === "race" ? (home ? (won ? "Raise the banner" : "What your house did") : "Skip to the bell") : "On to the morning";
  const honours = m.wars.honours.slice(0, 3);
  const champ = rs.find((r) => champNames.includes(r.name));
  const title = champNames.length > 1 ? `${champNames.map((n) => n.replace(/^House\s+/, "")).join(" and ")} share the crown` : champ ? `${champ.name} wins the Market Wars` : "The Market Wars are over";

  return (
    <MomentFrame ctx={ctx} dots={3} at={step === "toll" ? 0 : step === "race" ? 1 : 2} hint={step === "toll" && ready ? "Tap anywhere" : null}
                 foot={<Btn variant="gold" size="lg" shine={step !== "race" || home} disabled={step === "toll" && !ready} onClick={next}>{cta}</Btn>}>
      <div className={cx("a2-rays", step === "toll" && "a2-rays--soft")} />
      <AnimatePresence mode="wait">
        {step === "toll" && (
          <motion.div key="toll" className="a2-fb a2-fb--toll" exit={{ opacity: 0, transition: { duration: 0.2 } }}>
            <div className="a2-m-eyebrow">{m.day != null ? `Day ${m.day} · ` : ""}the Market Wars</div>
            <div className={cx("a2-fb-bell", !still && "is-tolling")} aria-hidden>
              <span className="a2-fb-bell__ring" /><span className="a2-fb-bell__ring" /><span className="a2-fb-bell__ring" />
              {/* a dead heat rings the bell with two crowns (art pass 3) */}
              <img src={champNames.length > 1 ? "/assets/rank/wars_shared.webp" : "/assets/rank/wars_champion.webp"} alt="" />
            </div>
            <h1 className="a2-m-title">The final bell</h1>
            <p className="a2-m-sub">{m.wars.of || 4} days, {rs.length || 6} houses, and the Guild has counted every point. Coppers bought none of them.</p>
          </motion.div>
        )}

        {step === "race" && (
          <motion.div key="race" className="a2-fb a2-fb--race" initial={still ? false : { opacity: 0, y: 18 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, transition: { duration: 0.2 } }}>
            <div className="a2-m-eyebrow">{home ? "The final standings" : run ? "The last day" : "At dawn on the last day"}</div>
            <h1 className="a2-m-title a2-m-title--sm">{home ? title : "Six shields, one banner"}</h1>
            <div className="a2-fb-poles" role="list" aria-label="The houses, from the last dawn to the final bell" onClick={(e) => e.stopPropagation()}>
              {rs.map((r) => {
                const frac = (run ? (r.score ?? 0) : r.before) / max;
                const isChamp = champNames.includes(r.name);
                return (
                  <div key={r.name} role="listitem" className={cx("a2-fb-pole", r.you && "is-you", home && isChamp && "is-champ")}
                       aria-label={`${r.name}${r.you ? ", your house" : ""}: ${ordinal(r.rankAfter)} with ${r.score} points`}>
                    <div className="a2-fb-pole__track">
                      <span className="a2-fb-pole__mast" />
                      <div className="a2-fb-pole__flag" style={{ "--f": frac, "--c": r.color } as React.CSSProperties}>
                        {home && isChamp && <img className="a2-fb-pole__banner" src="/assets/ui/icon_banner_wars.png" alt="" />}
                        <b><RollNumber value={run ? (r.score ?? 0) : r.before} from={r.before} duration={still ? 0 : RACE_MS} /></b>
                        <Shield h={r} size={40} />
                      </div>
                    </div>
                    <span className="a2-fb-pole__name">{shortOf(r)}</span>
                    <span className="a2-fb-pole__pos">{home ? ordinal(r.rankAfter) : ordinal(r.rankBefore)}</span>
                  </div>
                );
              })}
            </div>
            <div className="a2-fb-story" aria-live="polite">
              {home ? lines.map((l, i) => <motion.p key={i} initial={still ? false : { opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.15 + i * 0.35 }}>{l}</motion.p>)
                : <p>{mine ? `${shortOf(mine)} woke ${ordinal(mine.rankBefore)} on ${mine.before.toLocaleString()}.` : "Where they stood when the last day began."}</p>}
            </div>
          </motion.div>
        )}

        {step === "yours" && (
          <motion.div key="yours" className={cx("a2-fb a2-fb--yours", won && "is-won")} initial={still ? false : { opacity: 0, y: 18 }} animate={{ opacity: 1, y: 0 }}>
            {won && <motion.img className="a2-fb-drop" src="/assets/ui/icon_banner_wars.png" alt="" initial={still ? false : { y: -260, rotate: -4 }} animate={{ y: 0, rotate: 0 }} transition={{ type: "spring", stiffness: 140, damping: 11, delay: 0.1 }} />}
            {!won && mine && <Shield h={mine} size={76} />}
            <div className="a2-m-eyebrow">{won ? (champNames.length > 1 ? "Champions, shared" : "Champions of the Market Wars") : mine ? `${mine.name} · ${ordinal(mine.rankAfter)} of ${rs.length}` : "The Market Wars"}</div>
            <h1 className="a2-m-title a2-m-title--sm">
              {won ? (champNames.length > 1 ? "Your house shares the crown" : "Your house takes the banner")
                : myPoints > 0 ? <>You put {myPoints.toLocaleString()} on the board</> : mine ? `${shortOf(mine)} scored ${(mine.score ?? 0).toLocaleString()}` : title}
            </h1>
            <p className="a2-m-sub">
              {won
                ? <>{myPoints > 0 ? <>You put <b>{myPoints.toLocaleString()}</b> of {(mine?.score ?? 0).toLocaleString()} on the board{top ? `, the most in ${mine ? shortOf(mine) : "your house"}` : ""}. </> : null}The Market Wars Banner is yours to hang{m.wars.title ? <>, and you may sign as <b>{m.wars.title}</b></> : null}.</>
                : myPoints > 0
                  ? <>{top ? `The most in ${mine ? shortOf(mine) : "your house"}. ` : mates.length > 1 ? `Of ${mine ? shortOf(mine) : "your house"}'s ${(mine?.score ?? 0).toLocaleString()}. ` : ""}{champ ? `${shortOf(champ)} took the banner with ${(champ.score ?? 0).toLocaleString()}.` : ""}</>
                  : <>{champ ? `${shortOf(champ)} took the banner with ${(champ.score ?? 0).toLocaleString()}. ` : ""}Nothing of yours scored this week.</>}
            </p>
            {mates.length > 1 && (
              <div className="a2-fb-mates" aria-label="Your house, by points">
                {[...mates].sort((a, b) => b.points - a.points).slice(0, 4).map((x) => (
                  <span key={x.merchant} className={cx("a2-fb-mate", x.you && "is-you")}>
                    <Portrait name={x.merchant} src={portraitUrl(x.portrait)} size={30} />
                    <span>{x.you ? "You" : x.merchant}</span><b>{x.points.toLocaleString()}</b>
                  </span>
                ))}
              </div>
            )}
            {honours.length > 0 && (
              <div className="a2-fb-honours" onClick={(e) => e.stopPropagation()}>
                <span className="a2-fb-honours__eyebrow">The three honours</span>
                {honours.map((h, i) => (
                  <motion.div key={h.label} className={cx("a2-fb-honour", h.you && "is-you")} initial={still ? false : { opacity: 0, x: -14 }} animate={{ opacity: 1, x: 0 }}
                              transition={{ delay: 0.5 + i * 0.22, type: "spring", stiffness: 360, damping: 26 }}>
                    <Portrait name={h.merchant ?? h.label} src={portraitUrl(h.portrait)} size={40} />
                    <span className="a2-fb-honour__who"><b>{h.merchant ?? "Nobody"}{h.you ? " (you)" : ""}</b><small>{h.title ?? h.label}</small></span>
                    <span className="a2-fb-honour__val">{h.value != null ? <>{h.value}<small>{h.unit ?? ""}</small></> : null}</span>
                  </motion.div>
                ))}
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </MomentFrame>
  );
}

/* ───────── the night the lighthouse is lit ───────── */

export function LighthouseMoment({ m, ctx }: { m: Extract<Moment, { kind: "lighthouse" }>; ctx: MomentCtx }) {
  const still = reducedMotion();
  const [step, setStep] = useState<"dark" | "lit" | "yours">("dark");
  const p = m.project;
  const lamp = useRef<HTMLButtonElement>(null);
  const givers = useMemo(() => [...m.givers].sort((a, b) => b.coins - a.coins), [m.givers]);
  const mine = givers.find((g) => g.you)?.coins ?? p.given ?? 0;
  const silent = m.silent ?? (m.merchants != null ? Math.max(0, m.merchants - givers.length) : undefined);
  const rollMs = Math.max(4200, givers.length * 1100 + 1800);
  const timers = useRef<number[]>([]);
  useEffect(() => () => { timers.current.forEach((t) => window.clearTimeout(t)); }, []);
  useEffect(() => { sfx.play("whoosh"); }, []);

  const light = () => {
    if (step !== "dark") return;
    sfx.play("open"); haptic("heavy");
    fx.burst({ at: lamp.current, n: 26, dist: 170, kind: "spark" });
    fx.ring({ at: lamp.current });
    setStep("lit");
    timers.current.push(window.setTimeout(() => sfx.play("fanfare"), still ? 0 : 380));
    // The names have passed: the last line is about the reader.
    if (!givers.length || still) timers.current.push(window.setTimeout(() => setStep("yours"), still ? 0 : 2600));
    else timers.current.push(window.setTimeout(() => setStep("yours"), rollMs));
  };
  const next = () => {
    if (step === "dark") { light(); return; }
    if (step === "lit") { timers.current.forEach((t) => window.clearTimeout(t)); timers.current = []; setStep("yours"); return; }
    ctx.done();
  };
  useEffect(() => { ctx.bind(next); });
  useEffect(() => { if (step === "yours") { sfx.play("chime"); haptic("success"); } }, [step]);

  const on = step !== "dark";
  const short = p.name.replace(/^The\s+/i, "").toLowerCase();
  return (
    <MomentFrame ctx={{ ...ctx, purse: null }} hint={step === "dark" ? "Tap the lamp" : step === "lit" ? "Tap to skip" : null}
                 foot={step === "dark" ? <Btn variant="gold" size="lg" shine onClick={light}>Light the lamp</Btn>
                   : step === "yours" ? <Btn variant="gold" size="lg" shine onClick={ctx.done}>Wake to the morning</Btn> : <span className="a2-lit__footgap" />}>
      <div className={cx("a2-lit", on && "is-on", `is-${step}`)} aria-hidden>
        <img className="a2-lit__town" src="/assets/town/night.webp" alt="" draggable={false} />
        <span className="a2-lit__shade" />
      </div>
      <div className={cx("a2-lit-stage", `is-${step}`)}>
        <div className="a2-lit-head">
          <div className="a2-m-eyebrow">{on ? p.name : "Nightfall"}</div>
          <h1 className="a2-m-title a2-m-title--sm">{step === "dark" ? "The lamp is ready" : `The ${short} is lit`}</h1>
          {step === "dark" && (
            <p className="a2-m-sub">
              {p.target.toLocaleString()} coppers{givers.length ? `, ${givers.length} ${givers.length === 1 ? "giver" : "givers"}` : ""}, and a town that saved for it. One thing is left to do.
            </p>
          )}
        </div>

        <div className="a2-lit-mid">
          <button type="button" ref={lamp} className={cx("a2-lit-tower", on && "is-on")} onClick={(e) => { e.stopPropagation(); next(); }}
                  aria-label={on ? "The lighthouse, lit" : "Light the lamp"}>
            <span className="a2-lit-tower__glow" aria-hidden />
            <img src="/assets/ui/lighthouse_lit.png" alt="" draggable={false} />
          </button>

          {step === "lit" && givers.length > 0 && (
            <div className="a2-lit-roll" aria-label="The merchants who built it">
              <div className="a2-lit-roll__in" style={{ animationDuration: `${rollMs}ms` }}>
                <span className="a2-lit-roll__eyebrow">Built by</span>
                {givers.map((g) => (
                  <span key={g.name} className={cx("a2-lit-name", g.you && "is-you")}>
                    <Portrait name={g.name} src={portraitUrl(g.portrait)} size={34} />
                    <b>{g.you ? `${g.name} (you)` : g.name}</b>
                    <i><img src="/assets/ui/coin.png" alt="" />{g.coins.toLocaleString()}</i>
                  </span>
                ))}
                {silent ? <span className="a2-lit-roll__eyebrow">and it shines on {silent} more who gave nothing</span> : null}
              </div>
            </div>
          )}

          {step === "yours" && (
            <motion.div className="a2-lit-yours" initial={still ? false : { opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5 }}>
              <p className="a2-lit-yours__line">
                {mine > 0 ? <>Your <b>{mine.toLocaleString()}</b> {mine === 1 ? "copper is" : "coppers are"} in that lamp.</> : <>You did not give, and it shines on your shop all the same.</>}
              </p>
              <p className="a2-lit-yours__sub">
                {mine > 0
                  ? (silent ? `${silent} ${silent === 1 ? "merchant" : "merchants"} gave nothing and wake to the same light. Nobody could be kept out of it.` : "Every merchant in town gave. That almost never happens.")
                  : `${givers.length} ${givers.length === 1 ? "merchant" : "merchants"} paid for it. Nobody can be kept out of a light, which is why so few things like it get built.`}
              </p>
              {p.effects.length > 0 && (
                <ul className="a2-lit-fx">{p.effects.slice(0, 3).map((e) => <li key={e}><Icon.check />{e}</li>)}</ul>
              )}
              {givers.length > 0 && (
                <div className="a2-lit-faces" aria-label={`Built by ${givers.map((g) => g.name).join(", ")}`}>
                  {givers.slice(0, 8).map((g) => <Portrait key={g.name} name={g.name} src={portraitUrl(g.portrait)} size={30} />)}
                </div>
              )}
            </motion.div>
          )}
        </div>
      </div>
    </MomentFrame>
  );
}
