/* The practice lot: the Ring's toy for the days when no licence is posted.

   Madam Gavel sells one crate on a falling clock. The price starts high and
   drops; the first to shout takes it at the price on the clock. You know what
   the crate is worth to you, and you do not know when the three townsfolk
   beside you will shout. Shout early and you win but gain little; wait and you
   gain more, until someone else takes it. That is the same decision as the
   number on a sealed bid card, which is how the Crown's licences are sold.

   Nothing here touches the ledger: no coppers, no goods, no renown. It all
   happens on this device, and the best gain of the day is remembered here. */
import React, { useEffect, useMemo, useRef, useState } from "react";
import { Btn, Coin, GoodIcon, Paper, cx } from "../../../ui";
import { fx, haptic, reducedMotion, sfx } from "../../../juice";
import { useGame } from "../../store";

type Rival = { art: string; name: string; shout: number; line: string };
type Lot = { good: string; label: string; worth: number; start: number; step: number; rivals: Rival[]; top: number };
type Phase = "ready" | "running" | "won" | "lost";

const FOLK: [string, string, string][] = [
  ["fishwife", "Bess Brine", "MINE! And I will not be haggled with."],
  ["merchant", "Master Aldous", "Mine. Wrap it up, Madam."],
  ["thrifty", "Old Fennick", "Mine! At that price I can just about bear it."],
  ["dowager", "Lady Wimple", "Mine, dear. Do send it round."],
  ["innkeeper", "Gus Tapper", "Mine! The cellar thanks you."],
  ["captain", "Captain Marrow", "Mine. Stow it aboard."],
  ["blacksmith", "Hilde Anvil", "Mine. Good and solid."],
  ["baker", "Mother Brioche", "Mine! Before it goes any lower and I feel guilty."],
];
const LOTS: [string, string, number][] = [
  ["cloth", "a bolt of cloth", 90], ["bread", "a basket of bread", 60], ["fish", "a barrel of fish", 70], ["wool", "a bale of wool", 40],
  ["wood", "a cord of wood", 36], ["garments", "a chest of garments", 120], ["grain", "a cartload of grain", 48],
];

function rng(seed: number) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
function deal(seed: number): Lot {
  const r = rng(seed);
  const [good, label, base] = LOTS[Math.floor(r() * LOTS.length)];
  const worth = Math.round(base * (0.8 + r() * 0.4));
  const step = Math.max(1, Math.round(worth / 45));
  const pool = [...FOLK].sort(() => r() - 0.5).slice(0, 3);
  // Each of them has their own idea of what it is worth, and shouts a little under that.
  const start = Math.round(worth * 1.45);
  // ...and only ever at a price the clock actually shows.
  const onClock = (raw: number) => start - Math.max(1, Math.round((start - raw) / step)) * step;
  const rivals = pool.map(([art, name, line]) => ({ art, name, line, shout: Math.max(step, onClock(worth * (0.5 + r() * 0.45) * (0.78 + r() * 0.17))) }));
  const top = Math.max(...rivals.map((x) => x.shout));
  return { good, label, worth, step, start, rivals, top };
}

const TICK_MS = 210;
const bestKey = (wid: string | null, who: string, day: number) => `a2_rg_best_${wid ?? "w"}_${who}_${day}`;

export function PracticeLot() {
  const wid = useGame((s) => s.wid);
  const who = useGame((s) => s.state?.player.merchant ?? "you");
  const day = useGame((s) => s.state?.world.day ?? 0);
  const [seed, setSeed] = useState(() => Math.floor(Math.random() * 1e9));
  const lot = useMemo(() => deal(seed), [seed]);
  const [phase, setPhase] = useState<Phase>("ready");
  const [price, setPrice] = useState(lot.start);
  const [paid, setPaid] = useState<number | null>(null);
  const [taker, setTaker] = useState<Rival | null>(null);
  const [rounds, setRounds] = useState(0);
  const key = bestKey(wid, who, day);
  const [best, setBest] = useState<number>(() => { try { return Number(localStorage.getItem(key)) || 0; } catch { return 0; } });
  const [fresh, setFresh] = useState(false);
  const timer = useRef<number | null>(null);
  const live = useRef({ price: lot.start, n: 0 });
  const btn = useRef<HTMLButtonElement>(null);
  const clock = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const still = reducedMotion();

  const stop = () => { if (timer.current != null) { window.clearInterval(timer.current); timer.current = null; } };
  useEffect(() => stop, []);

  function start() {
    stop();
    live.current = { price: lot.start, n: 0 };
    setPrice(lot.start); setPaid(null); setTaker(null); setFresh(false); setPhase("running");
    // Keep the whole table, and the button, on screen while the clock runs.
    const el = root.current, view = el?.closest(".a2-view") as HTMLElement | null;
    if (el && view) {
      const r = el.getBoundingClientRect(), v = view.getBoundingClientRect();
      if (r.bottom > v.bottom || r.top < v.top) view.scrollBy({ top: r.top - v.top - 8, behavior: still ? "auto" : "smooth" });
    }
    sfx.play("bell"); haptic("press");
    timer.current = window.setInterval(() => {
      const next = live.current.price - lot.step;
      live.current.price = next; live.current.n++;
      setPrice(next);
      sfx.play("tick", { n: -Math.min(10, Math.floor(live.current.n / 4)) });
      if (next <= lot.top) {
        // Someone beside you shouts first.
        stop();
        const t = lot.rivals.find((x) => x.shout === lot.top)!;
        setTaker(t); setPaid(next); setPhase("lost"); setRounds((n) => n + 1);
        sfx.play("sad"); haptic("error");
      }
    }, TICK_MS);
  }

  function mine() {
    if (timer.current == null) return;          // not running (or already shouted)
    stop();
    const p = live.current.price;
    const gain = lot.worth - p;
    setPaid(p); setPhase("won"); setRounds((n) => n + 1);
    sfx.play("bell"); haptic("heavy");
    fx.ring({ at: clock.current });
    if (gain > 0) {
      fx.burst({ at: clock.current, kind: "spark", n: 16, dist: 90 });
      if (gain > best) { setBest(gain); setFresh(true); try { localStorage.setItem(key, String(gain)); } catch { /* private window */ } }
    }
  }

  const again = () => { stop(); setSeed((s) => s + 1 + Math.floor(Math.random() * 1000)); setPhase("ready"); setPaid(null); setTaker(null); };
  useEffect(() => { setPrice(lot.start); }, [lot]);

  const gainNow = lot.worth - price;
  const gain = paid != null ? lot.worth - paid : 0;
  const bestCould = lot.worth - (lot.top + lot.step);          // the last price before someone else shouted
  // The line under the result runs the way the clock did: the opening price on the left, falling to the right.
  const low = Math.min(...lot.rivals.map((x) => x.shout), paid ?? lot.start) - lot.step * 2;
  const span = Math.max(1, lot.start - low);
  const at = (n: number) => `${Math.max(0, Math.min(1, (lot.start - n) / span)) * 100}%`;
  const order = [...lot.rivals].sort((x, y) => y.shout - x.shout);
  const done = phase === "won" || phase === "lost";

  return (
    <div ref={root} className="a2-rg-lotwrap"><Paper tone="solid" pad="flush" className={cx("a2-rg-lot", `is-${phase}`)}>
      <div className="a2-rg-lot__head">
        <div className="a2-rg-lot__gavel"><img src="/assets/folk/auctioneer.webp" alt="Madam Gavel" draggable={false} /></div>
        <div className="a2-grow">
          <h3>The practice lot</h3>
          <p>{phase === "ready" ? "I start high and let the price fall. First to shout takes it. No coppers change hands, so be bold."
            : phase === "running" ? "Going down. Shout when it suits you, before one of them does."
            : phase === "won" ? (gain > 0 ? "Sold! To the merchant with the quick tongue." : "Sold! Though I would check your sums.")
            : `Sold to ${taker?.name}! You were still waiting.`}</p>
        </div>
      </div>

      <div className="a2-rg-lot__table">
        <div className="a2-rg-lot__item">
          <GoodIcon good={lot.good} size={44} />
          <div><b>{lot.label.replace(/^an? /, (m) => m[0].toUpperCase() + m.slice(1))}</b><small>Worth <Coin size={15} /><b>{lot.worth}</b> to you</small></div>
        </div>
        <div className={cx("a2-rg-clock", phase === "running" && "is-live", phase === "running" && gainNow > 0 && "is-good")} ref={clock} role="img" aria-label={`The price on the clock is ${paid ?? price}`}>
          <small>{done ? (phase === "won" ? "Yours at" : "Gone at") : "The clock"}</small>
          <b key={still ? "p" : paid ?? price}><Coin size={26} />{paid ?? price}</b>
        </div>
      </div>

      <div className="a2-rg-crowd">
        {lot.rivals.map((r) => (
          <div key={r.name} className={cx("a2-rg-rival", taker === r && "is-taker", done && taker !== r && "is-quiet")}>
            <i style={{ backgroundImage: `url(/assets/folk/${r.art}.webp)` }} />
            <span>{r.name}</span>
            {done ? <em>{taker === r ? `shouted at ${r.shout}` : `would shout at ${r.shout}`}</em> : <em>is watching</em>}
          </div>
        ))}
      </div>

      {taker && <p className="a2-rg-lot__shout" key={seed}><b>{taker.name}:</b> {taker.line}</p>}

      {phase === "running" && (
        <div className={cx("a2-rg-now", gainNow > 0 ? "is-gain" : "is-loss")} aria-live="off">
          {gainNow > 0 ? <>Shout now and you gain <b>{gainNow}</b></> : gainNow === 0 ? <>Shout now and you break even</> : <>Shout now and you lose <b>{-gainNow}</b></>}
        </div>
      )}

      {done && (
        <div className="a2-rg-after">
          <div className="a2-rg-line" role="img" aria-label="Where everyone would have shouted">
            <i className="a2-rg-line__bar" />
            <span className="a2-rg-line__worth" style={{ left: at(lot.worth) }}><b>Worth {lot.worth}</b></span>
            {order.map((r, i) => <span key={r.name} className={cx("a2-rg-line__face", taker === r && "is-taker", i % 2 === 1 && "is-low")} style={{ left: at(r.shout), backgroundImage: `url(/assets/folk/${r.art}.webp)` }}><em>{r.shout}</em></span>)}
            {phase === "won" && paid != null && <span className="a2-rg-line__you" style={{ left: at(paid) }}><b>You {paid}</b></span>}
          </div>
          <p className="a2-rg-after__say">
            {phase === "lost" ? `You wanted a better price than ${lot.top + lot.step} and went home with nothing. Shouting one tick sooner would have gained you ${Math.max(0, bestCould)}.`
              : gain <= 0 ? `You paid ${paid} for something worth ${lot.worth} to you. The clock would have reached a price you liked if you had let it fall.`
              : gain >= bestCould ? `Perfect. ${lot.rivals.find((x) => x.shout === lot.top)?.name} was one tick from shouting. You gained ${gain} and left nothing behind.`
              : `You gained ${gain}. ${lot.rivals.find((x) => x.shout === lot.top)?.name} would not have shouted until ${lot.top}, so waiting could have gained you ${bestCould}. You could not have known that.`}
          </p>
          {best > 0 && <p className={cx("a2-rg-best", fresh && "is-fresh")}><img src="/assets/fx/star.webp" alt="" />{fresh ? `Best gain today: ${best}. A new high.` : `Best gain today: ${best}.`}</p>}
        </div>
      )}

      <div className="a2-rg-lot__foot">
        {phase === "ready" && <Btn ref={btn} variant="gold" size="lg" block shine onClick={start}>{rounds ? "Start the clock" : "Ring it in"}</Btn>}
        {phase === "running" && <Btn ref={btn} variant="gold" size="lg" block onPointerDown={mine} onClick={mine} sound={false}>Mine! at {price}</Btn>}
        {done && <Btn variant="gold" size="lg" block onClick={again}>Another lot</Btn>}
        <p className="a2-rg-lot__why">{done || rounds > 0
          ? "A sealed bid is the same choice made in the dark: a high number wins and gains little, a low number gains more and may lose it."
          : "Practice only. Nothing here touches your purse, your goods or your grade."}</p>
      </div>
    </Paper></div>
  );
}
