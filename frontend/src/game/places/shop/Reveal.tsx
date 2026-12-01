/* The reveal: what the till took, then the picture the player could not see
   during the rush: every customer's budget as a dot, tallest first. Gold dots
   paid, hollow ones walked; the line they charged, and the line that would
   have taken the most. Pip then asks one question about those very dots. */
import React, { useEffect, useMemo, useRef, useState } from "react";
import { fx, haptic, reducedMotion, RollNumber, sfx } from "../../../juice";
import { Btn, Coin, cx, GoodIcon, Meter, Seg } from "../../../ui";
import { game } from "../../store";
import { errorLine, shopApi } from "./api";
import type { Answer, Curve, Reveal as RevealData, RevealCustomer } from "./types";
import { fmt, goodName } from "./words";

const W = 340, H = 196, PAD = { l: 30, r: 10, t: 16, b: 22 };

function Chart({ curve, people, good }: { curve: Curve; people: RevealCustomer[]; good: string }) {
  const pts = useMemo(() => [...people].sort((a, b) => b.budget - a.budget), [people]);
  const [pick, setPick] = useState<number | null>(null);
  useEffect(() => setPick(null), [good]);
  const n = Math.max(pts.length, 1);
  // one deep purse must not flatten everybody else: the scale stops a little above the crowd and the outliers ride the top edge
  const sortedB = pts.map((p) => p.budget).sort((a, b) => a - b);
  const crowd = sortedB.length ? sortedB[Math.min(sortedB.length - 1, Math.floor(sortedB.length * 0.8))] : 1;
  const peak = Math.max(...sortedB, curve.your_tag, curve.sweet_spot.price, 1);
  const top = Math.min(peak * 1.08, Math.max(crowd, curve.your_tag, curve.sweet_spot.price) * 1.45);
  const floor = Math.min(...pts.map((p) => p.budget), curve.your_tag, curve.sweet_spot.price) * 0.72;
  const x = (i: number) => PAD.l + ((i + 0.5) / n) * (W - PAD.l - PAD.r);
  const y = (v: number) => H - PAD.b - ((v - floor) / (top - floor)) * (H - PAD.t - PAD.b);
  const sweet = curve.sweet_spot.price, tag = curve.your_tag;
  const apart = Math.abs(y(sweet) - y(tag)) > 13;
  const sel = pick != null ? pts[pick] : null;
  const span = top - floor;
  const unitStep = [1, 2, 5, 10, 20, 50, 100, 200, 500].find((u) => span / u <= 4.5) ?? 1000;
  const ticks: number[] = [];
  for (let t = Math.ceil((floor + span * 0.06) / unitStep) * unitStep; t < top - span * 0.04; t += unitStep) ticks.push(t);
  return (
    <div className="a2-reveal__chart">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`What each of ${pts.length} customers would have paid for ${goodName(good).toLowerCase()}`}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={PAD.l} x2={W - PAD.r} y1={y(t)} y2={y(t)} className="a2-reveal__grid" />
            <text x={PAD.l - 5} y={y(t) + 3.5} textAnchor="end" className="a2-reveal__axis">{t}</text>
          </g>
        ))}
        <line x1={PAD.l} x2={W - PAD.r} y1={H - PAD.b} y2={H - PAD.b} className="a2-reveal__base" />
        {sweet > 0 && sweet !== tag && (
          <g className="a2-reveal__sweet">
            <line x1={PAD.l} x2={W - PAD.r} y1={y(sweet)} y2={y(sweet)} />
            <text x={W - PAD.r - 2} y={y(sweet) + (apart || sweet > tag ? -5 : 12)} textAnchor="end">sweet spot {sweet}</text>
          </g>
        )}
        <g className="a2-reveal__tagline">
          <line x1={PAD.l} x2={W - PAD.r} y1={y(tag)} y2={y(tag)} />
          <text x={PAD.l + 3} y={y(tag) + (sweet > tag || !apart ? 12 : -5)}>{sweet === tag ? `your tag ${tag}, right on the sweet spot` : `your tag ${tag}`}</text>
        </g>
        {pts.map((p, i) => {
          const over = p.budget > top;
          const cx0 = x(i), by = over ? PAD.t - 2 : y(p.budget), paid = p.outcome === "bought" && p.paid != null ? y(p.paid) : null;
          return (
            <g key={i} className={cx("a2-reveal__pt", `a2-reveal__pt--${p.outcome}`, pick === i && "is-on")} style={{ animationDelay: `${0.25 + i * 0.07}s` }}
               onClick={() => { setPick(pick === i ? null : i); sfx.play("tick"); }}>
              <rect x={cx0 - (W - PAD.l - PAD.r) / n / 2} y={PAD.t - 8} width={(W - PAD.l - PAD.r) / n} height={H - PAD.t - PAD.b + 8} fill="transparent" />
              <line x1={cx0} x2={cx0} y1={H - PAD.b} y2={by} className="a2-reveal__stem" />
              {paid != null && paid - by > 2 && <line x1={cx0} x2={cx0} y1={paid} y2={by} className="a2-reveal__spare" />}
              {paid != null && <line x1={cx0 - 4} x2={cx0 + 4} y1={paid} y2={paid} className="a2-reveal__paid" />}
              <circle cx={cx0} cy={by} r={p.qty > 1 ? 6 : 4.6} className="a2-reveal__dot" />
              {over && <text x={cx0 + 8} y={by + 3.5} className="a2-reveal__over">{p.budget}</text>}
            </g>
          );
        })}
        <text x={PAD.l} y={H - 6} className="a2-reveal__axis">keenest first</text>
        <text x={W - PAD.r} y={H - 6} textAnchor="end" className="a2-reveal__axis">least keen</text>
      </svg>
      <div className="a2-reveal__legend">
        {sel ? (
          <span className="a2-reveal__sel">
            <b>{sel.name}</b> would pay <b>{sel.budget}</b>{sel.qty > 1 ? ` each for ${sel.qty}` : ""}:{" "}
            {sel.outcome === "bought" ? `paid ${sel.paid}` : sel.outcome === "bare" ? "the shelf was bare" : "walked out"}
          </span>
        ) : (
          <>
            <span><i className="a2-reveal__key a2-reveal__key--bought" />paid</span>
            <span><i className="a2-reveal__key a2-reveal__key--walked" />walked</span>
            {pts.some((p) => p.outcome === "bare") && <span><i className="a2-reveal__key a2-reveal__key--bare" />bare shelf</span>}
            <span className="a2-reveal__tap">tap a dot</span>
          </>
        )}
      </div>
    </div>
  );
}

function pipLine(curve: Curve | undefined, good: string): string {
  if (!curve || !curve.budgets.length) return "A quiet one. Stock a little more and they will come.";
  const { sweet_spot: s, your_tag: t, your_revenue: mine } = curve;
  if (s.revenue > mine * 1.04 && s.price > t) return `A steady ${s.price} tag would have taken ${fmt(s.revenue)}. Those tall stems are coppers folks were ready to hand over.`;
  if (s.revenue > mine * 1.04 && s.price < t) return `A steady ${s.price} tag would have taken ${fmt(s.revenue)}. The hollow dots are people who wanted ${goodName(good).toLowerCase()} and left without it.`;
  if (s.revenue > mine * 1.04) return `The best this crowd had in it was ${fmt(s.revenue)}. Your tag was right; the haggling gave some back.`;
  return "You were within a whisker of the most this crowd would pay. That is a well-read room.";
}

function masteryView(m: Answer["mastery"]): { before: number | null; after: number } | null {
  if (m == null) return null;
  const unitize = (v: number) => (v > 1 ? v / 100 : v);
  if (typeof m === "number") return { before: null, after: unitize(m) };
  if (typeof m.score === "number") return { before: null, after: m.score > 1 ? m.score / 1000 : m.score };
  if (typeof m.after === "number") return { before: typeof m.before === "number" ? unitize(m.before) : null, after: unitize(m.after) };
  return null;
}

export function Reveal({ data, sessionId, onHome, onDress }: {
  data: RevealData; sessionId: string; onHome: () => void; onDress: () => void;
}) {
  const goods = Object.keys(data.curves);
  const [good, setGood] = useState(goods.sort((a, b) => data.curves[b].budgets.length - data.curves[a].budgets.length)[0] ?? "");
  const [stage, setStage] = useState(reducedMotion() ? 3 : 0);
  const [choice, setChoice] = useState<number | null>(null);
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [busy, setBusy] = useState(false);
  const starsRef = useRef<HTMLDivElement>(null);
  const sealRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (stage >= 3) return;
    sfx.play("coins");
    const ts = [
      setTimeout(() => { setStage(1); if (data.stars > 0) { sfx.play("star"); haptic("success"); fx.burst({ at: starsRef.current, kind: "spark", n: 14 }); } }, 800),
      setTimeout(() => { setStage(2); sfx.play("page"); }, 1500),
      setTimeout(() => { setStage(3); sfx.play("coo"); }, 2700),
    ];
    return () => ts.forEach(clearTimeout);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const curve = data.curves[good];
  const people = data.customers.filter((c) => c.good_id === good);
  const q = data.question;
  const mastery = masteryView(answer?.mastery ?? null);

  const pickAnswer = async (i: number) => {
    if (busy || answer) return;
    setChoice(i); setBusy(true);
    try {
      const a = await shopApi().rushAnswer(sessionId, i);
      setAnswer(a);
      if (a.correct) { sfx.play("success"); haptic("success"); setTimeout(() => { sfx.play("stamp"); fx.burst({ at: sealRef.current, kind: "spark", n: 16 }); }, 380); }
      else { sfx.play("deny"); haptic("error"); }
      void game().refresh();
    } catch (e) {
      game().notify({ message: errorLine(e), tone: "error" });
      setChoice(null);
    } finally { setBusy(false); }
  };

  return (
    <div className="a2-reveal a2-parchment">
      <div className="a2-reveal__inner">
        <header className="a2-reveal__head">
          <span className="a2-shoplabel">The till, counted</span>
          <div className="a2-reveal__take">
            <Coin size={38} />
            <b className="a2-num"><RollNumber value={data.revenue} from={0} duration={900} /></b>
          </div>
          <div className={cx("a2-reveal__stars", stage >= 1 && "is-on")} ref={starsRef} aria-label={`${data.stars} stars`}>
            {data.stars > 0
              ? Array.from({ length: Math.min(data.stars, 7) }, (_, i) => <img key={i} src="/assets/ui/icon_star.png" alt="" style={{ animationDelay: `${i * 0.09}s` }} />)
              : <span className="a2-small">No stars this time. Three sales in a row earns the first.</span>}
          </div>
          <div className={cx("a2-reveal__facts", stage >= 1 && "is-on")}>
            <span><b>{data.units}</b> sold</span>
            <span className={data.walked ? "a2-reveal__fact--bad" : ""}><b>{data.walked}</b> walked</span>
            <span>best streak <b>{data.best_streak}</b></span>
            {data.tips > 0 && <span>tips <b>+{data.tips}</b></span>}
            {data.renown > 0 && <span className="a2-reveal__fact--gold"><b>+{data.renown}</b> renown</span>}
          </div>
        </header>

        <section className={cx("a2-reveal__card", stage >= 2 && "is-on")}>
          <div className="a2-reveal__cardhead">
            <div>
              <h2 className="a2-h">What each of them would have paid</h2>
              <p className="a2-small">{people.length} {people.length === 1 ? "person" : "people"} wanted {goodName(good).toLowerCase()}. Nobody tells you this while the shop is open.</p>
            </div>
            <GoodIcon good={good} size={40} />
          </div>
          {goods.length > 1 && (
            goods.length <= 3
              ? <Seg value={good} onChange={setGood} options={goods.map((g) => ({ id: g, label: goodName(g), count: data.curves[g].budgets.length }))} />
              : (
                <div className="a2-reveal__goods" role="tablist">
                  {goods.map((g) => (
                    <button type="button" key={g} role="tab" aria-selected={g === good} className={cx("a2-reveal__good", g === good && "is-on")}
                            onClick={() => setGood(g)}>
                      <GoodIcon good={g} size={24} /><span>{goodName(g)}</span><b className="a2-num">{data.curves[g].budgets.length}</b>
                    </button>
                  ))}
                </div>
              )
          )}
          {curve && stage >= 2 && <Chart key={good} curve={curve} people={people} good={good} />}
          {curve && (
            <div className="a2-reveal__sum">
              <span>You took <b>{fmt(curve.your_revenue)}</b> at <b>{curve.your_tag}</b></span>
              {curve.sweet_spot.revenue > curve.your_revenue && (
                <span className="a2-reveal__sum--sweet">A steady <b>{curve.sweet_spot.price}</b> takes <b>{fmt(curve.sweet_spot.revenue)}</b></span>
              )}
            </div>
          )}
        </section>

        <section className={cx("a2-reveal__pip", stage >= 3 && "is-on")}>
          <img className="a2-reveal__pipimg" src={answer ? (answer.correct ? "/assets/pip/pip_astonished.png" : "/assets/pip/pip_ledger.png") : "/assets/pip/pip_talking.png"} alt="Professor Pip"
               onError={(e) => { (e.currentTarget as HTMLImageElement).src = "/assets/pip/pip_idle.png"; }} />
          <div className="a2-reveal__bubble">
            <p>{pipLine(curve, good)}</p>
          </div>
        </section>

        {q && (
          <section className={cx("a2-reveal__q", stage >= 3 && "is-on")}>
            <span className="a2-shoplabel">Pip has one question</span>
            <p className="a2-reveal__prompt">{q.prompt}</p>
            <div className="a2-reveal__choices">
              {q.choices.map((c, i) => {
                const right = answer && (answer.correct ? choice === i : answer.correct_index === i);
                const wrong = answer && !answer.correct && choice === i;
                return (
                  <button type="button" key={i} disabled={busy || !!answer}
                          className={cx("a2-reveal__choice", choice === i && "is-picked", right && "is-right", wrong && "is-wrong")}
                          onPointerDown={() => { if (!answer && !busy) sfx.play("tap"); }} onClick={() => pickAnswer(i)}>
                    <i>{String.fromCharCode(65 + i)}</i>
                    <span>{c}</span>
                  </button>
                );
              })}
            </div>
            {answer && (
              <div className={cx("a2-reveal__fb", answer.correct ? "is-right" : "is-wrong")}>
                <div className="a2-reveal__seal" ref={sealRef}>
                  <img src={answer.correct ? "/assets/ui/seal_gold.png" : "/assets/ui/seal_bronze.png"} alt="" />
                </div>
                <div className="a2-grow">
                  <b>{answer.correct ? "Called it." : "Not quite. Look again at the dots."}</b>
                  <p>{answer.explanation}</p>
                  {mastery && (
                    <div className="a2-reveal__mastery">
                      <Meter value={mastery.after} max={1} tone={answer.correct ? "gold" : "terra"} />
                      <span className="a2-small">{answer.correct ? "Marked in your Study" : "Pip noted it. The next one counts too."}</span>
                    </div>
                  )}
                </div>
              </div>
            )}
          </section>
        )}

        <div className={cx("a2-reveal__foot", stage >= 3 && "is-on")}>
          <Btn variant="paper" onClick={onDress} icon={<img src="/assets/shopkit/sign_gilt.webp" alt="" style={{ width: 26, height: 26, objectFit: "contain" }} />}>Dress up</Btn>
          <Btn variant="gold" block shine={!q || !!answer} onClick={onHome}>{q && !answer ? "Skip for now" : "Back to the shop"}</Btn>
        </div>
      </div>
    </div>
  );
}

/** A one-line recap for the home screen. */
export function recapLine(last: { revenue: number; units: number; walked: number; stars: number }): string {
  return `${fmt(last.revenue)} from ${last.units} sold${last.walked ? `, ${last.walked} walked` : ""}${last.stars ? `, ${last.stars} star${last.stars === 1 ? "" : "s"}` : ""}`;
}
