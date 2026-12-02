/* The weekly prize cart (STAGE5_API section 5).

   Once a week the Ring sells one thing nobody can buy anywhere else that
   week: a kit piece at Fine grade, or in week 7 the Auctioneer's Gavel. The
   price falls from above what the piece is worth until somebody takes it,
   and two rivals with prices of their own are watching. One go a week, no
   cart spent. Wait too long and a rival has it.

   <PrizeCard/> sits at the head of the lobby (soon, open, won, lost, gone).
   <PrizeStage/> is the run: the piece on its stand, the falling price against
   what it is worth, the rivals' faces, and one button. The server's clock is
   the only clock: the price shown is always one a response confirmed. */
import React, { useCallback, useEffect, useRef, useState } from "react";
import { Art, Btn, Coin, Paper, cx } from "../../../ui";
import { fx, haptic, reducedMotion, sfx } from "../../../juice";
import { game, useGame } from "../../store";
import { say } from "../guild/source";
import { grabPrize, readPrize, ringPrize } from "./data";
import { Face, Stars } from "./parts";
import type { Prize, PrizePiece, PrizeResult, PrizeRun } from "./types";
import { first } from "./words";

const artOf = (p: PrizePiece | null) => (p?.layer ? `/assets/shopkit/${p.layer}.webp` : p?.icon ? `/assets/${p.icon}.png` : "/assets/ui/icon_trophy.png");
const nameOf = (p: PrizePiece | null) => (p ? `${p.gradeName ? `${/^[aeiou]/i.test(p.gradeName) ? "an" : "a"} ${p.gradeName} ` : ""}${p.name}` : "this week's prize");
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function PieceArt({ piece, size }: { piece: PrizePiece | null; size: number }) {
  return (
    <span className="a2-pz-art" style={{ width: size, height: size }}>
      <Art src={artOf(piece)} fallback={<img src="/assets/ui/icon_trophy.png" alt="" />} />
      {piece && piece.grade > 0 && <i className={cx("a2-pz-grade", piece.grade >= 2 && "is-gilt")}>{piece.gradeName}</i>}
    </span>
  );
}

export function PrizeCard({ prize, onRun }: { prize: Prize; onRun: (run: PrizeRun) => void }) {
  const coins = useGame((s) => s.state?.player.coins ?? 0);
  const day = useGame((s) => s.state?.world.day ?? 0);
  const [busy, setBusy] = useState(false);
  const running = prize.mine && prize.mine.status === "open" ? prize.mine : null;
  const st = running ? "open" : prize.status;
  const inDays = prize.opensDay != null ? prize.opensDay - day : null;
  const leftDays = prize.closesDay != null ? prize.closesDay - day : null;

  async function ring(ev: React.MouseEvent<HTMLButtonElement>) {
    if (busy) return;
    if (running) { onRun(running); return; }
    setBusy(true);
    sfx.play("bell"); haptic("heavy"); fx.ring({ at: ev.currentTarget });
    try { onRun(await ringPrize()); }
    catch (e) { sfx.play("deny"); game().notify(say(e), true); setBusy(false); }
  }
  // A purse that cannot reach the price the rivals let it fall to can never win: the go is not offered to it.
  const short = st === "open" && !running && prize.reach != null && coins < prize.reach ? prize.reach - coins : 0;
  const thin = !short && st === "open" && !running && prize.rivalsTo != null && coins < prize.rivalsTo;

  return (
    <Paper tone="solid" className={cx("a2-pz-card", `is-${st}`)} data-prize={st}>
      <PieceArt piece={prize.piece} size={84} />
      <div className="a2-pz-card__txt">
        <span className="a2-eyebrow">{st === "soon" ? "Coming to the Ring" : st === "won" ? "The prize cart: yours" : "This week's prize cart"}</span>
        <h3>{cap(nameOf(prize.piece))}</h3>
        {prize.piece?.perk && st !== "lost" && st !== "gone" && <p className="a2-pz-card__perk">{cap(prize.piece.perk)}.</p>}
        {st === "soon" && <p>{inDays != null && inDays > 0 ? `It rolls in ${inDays === 1 ? "tomorrow" : `in ${inDays} days`}.` : "It rolls in soon."} One piece, and the price falls until somebody takes it. Save up.</p>}
        {st === "open" && (
          <p>{prize.openPrice != null ? <>Opens at <b>{prize.openPrice.toLocaleString()}</b> and falls.</> : "The price falls until somebody takes it."}{prize.worth != null ? <> It is worth about <b>{prize.worth.toLocaleString()}</b>.</> : null} Rivals want it too.{leftDays != null && leftDays >= 0 ? ` ${leftDays === 0 ? "Last day." : leftDays === 1 ? "Gone after tomorrow." : `Here ${leftDays} more days.`}` : ""}</p>
        )}
        {st === "won" && <p>You took it at the Ring. It is waiting in Dress, in your shop.</p>}
        {st === "lost" && <p>A rival took it this week. A new prize is cried next week.</p>}
        {st === "gone" && <p>This week's prize cart has rolled on. A new one is cried next week.</p>}
        {st === "open" && (
          <>
            {short > 0 ? (
              <>
                <Btn variant="paper" block disabled data-act="prize-save"
                     icon={<img src="/assets/ui/coin.png" alt="" width={24} height={24} />}>{`Save for it: ${short.toLocaleString()} to go`}</Btn>
                <small className="a2-pz-card__fine">You hold {coins.toLocaleString()}. A rival always takes it before the price falls under {prize.reach!.toLocaleString()}, so a go now could only be lost. Your one go waits until your purse can reach it.</small>
              </>
            ) : (
              <>
                <Btn variant="gold" block shine={!busy} busy={busy} onClick={ring} sound={false} data-act="prize"
                     icon={<img src="/assets/ui/bell.png" alt="" width={26} height={26} />}>{running ? "Back to the prize cart" : "Call the prize cart"}</Btn>
                <small className="a2-pz-card__fine">{thin ? `You hold ${coins.toLocaleString()}. The keenest rival usually moves between ${prize.rivalsFrom!.toLocaleString()} and ${prize.rivalsTo!.toLocaleString()}, so you would have to wait for the price to fall near ${coins.toLocaleString()}. One go this week.` : "Costs none of your carts. One go this week."}</small>
              </>
            )}
          </>
        )}
      </div>
    </Paper>
  );
}

export function PrizeStage({ initial, onDone }: { initial: PrizeRun; onDone: () => void }) {
  const [run, setRun] = useState(initial);
  const [result, setResult] = useState<PrizeResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const coins = useGame((s) => s.state?.player.coins ?? 0);
  const go = useGame((s) => s.go);
  const ref = useRef(initial);
  const alive = useRef(true);
  const timer = useRef<number | null>(null);
  const act = useRef<HTMLButtonElement>(null);
  const stand = useRef<HTMLDivElement>(null);
  const over = useRef(false);
  const still = reducedMotion();
  const worth = run.worth ?? null;

  const finish = useCallback((r: PrizeResult) => {
    if (over.current) return;
    over.current = true;
    setResult(r);
    if (r.won) {
      sfx.play("ching"); haptic("success");
      window.setTimeout(() => { if (!alive.current) return; sfx.play(r.stars >= 3 ? "fanfare" : "success"); if (!reducedMotion()) fx.confetti(); }, 300);
      if (r.paid) fx.floatText({ at: "purse", text: `−${r.paid.toLocaleString()}`, tone: "loss", coin: true, dy: 46 });
      if (r.renown > 0) window.setTimeout(() => { if (alive.current) fx.floatText({ at: stand.current, text: `+${r.renown} renown`, tone: "star", dy: -60 }); }, 1100);
    } else { sfx.play("sad"); haptic("error"); fx.shake(stand.current); }
    void game().refresh(); void game().refreshSignals(true);
  }, []);

  const apply = useCallback((v: PrizeRun) => {
    const prev = ref.current;
    if (v.status === "open" && v.elapsedMs < prev.elapsedMs) return;
    if (v.status === "open" && v.priceNow !== prev.priceNow) {
      sfx.play("tick", { n: Math.round((1 - v.priceNow / Math.max(1, v.openPrice)) * 14) }); haptic("tick");
      if (worth != null && prev.priceNow > worth && v.priceNow <= worth) { sfx.play("chime"); setNote("Under what it is worth now"); window.setTimeout(() => { if (alive.current) setNote(null); }, 1800); }
    }
    const hot = (r: PrizeRun) => r.rivals.filter((x) => x.heat >= 2).length;
    if (hot(v) > hot(prev)) { sfx.play("tap", { n: -6 }); haptic("press"); }
    ref.current = v; setRun(v);
  }, [worth]);

  const schedule = useCallback(() => {
    if (timer.current) window.clearTimeout(timer.current);
    const c = ref.current;
    if (c.status !== "open" || over.current || !alive.current) return;
    const since = performance.now() - c.at;
    const next = c.stepMs - ((c.elapsedMs + since) % c.stepMs) + 60;
    timer.current = window.setTimeout(poll, Math.max(140, Math.min(c.stepMs + 200, next)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const poll = useCallback(async () => {
    if (!alive.current || over.current) return;
    try {
      const { run: v, result: r } = await readPrize(ref.current.id);
      if (!alive.current) return;
      if (v) apply(v);
      if (v && v.status !== "open") finish(r ?? { won: v.status === "won", reason: v.status === "lost" ? "rival" : "over", paid: null, takenBy: null, piece: v.piece, reveal: null, stars: 0, renown: 0 });
    } catch { /* a dropped read: the next one will say */ }
    schedule();
  }, [apply, finish, schedule]);

  useEffect(() => {
    alive.current = true;
    if (initial.status !== "open") finish({ won: initial.status === "won", reason: null, paid: null, takenBy: null, piece: initial.piece, reveal: null, stars: 0, renown: 0 });
    else schedule();
    return () => { alive.current = false; if (timer.current) window.clearTimeout(timer.current); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function grab() {
    if (busy || over.current) return;
    const c = ref.current;
    if (!c.canAfford && coins < c.priceNow) { sfx.play("deny"); haptic("error"); fx.shake(act.current); return; }
    setBusy(true); sfx.play("press"); haptic("press");
    try { finish(await grabPrize(c.id)); }
    catch (e) { sfx.play("deny"); haptic("error"); fx.shake(act.current); game().notify(say(e), true); }
    setBusy(false);
  }

  const price = run.priceNow;
  const broke = coins < price;
  // The track runs from the opening price down to a little under what the piece is worth: the floor is never shown.
  const lo = Math.round(Math.min(worth ?? run.openPrice * 0.8, run.openPrice) * 0.62);
  const frac = (p: number) => Math.max(0, Math.min(1, (run.openPrice - p) / Math.max(1, run.openPrice - lo)));
  const under = worth != null && price <= worth;
  const hot = run.rivals.some((r) => r.heat >= 2);

  return (
    <div className={cx("a2-pz", result && "is-done", result?.won && "is-won", hot && !result && "is-hot")} data-perch-hush={result ? undefined : ""} data-prize-run={result ? (result.won ? "won" : "lost") : "open"}>
      <div className="a2-pz__stand" ref={stand}>
        <span className="a2-pz__rays" aria-hidden="true" />
        <PieceArt piece={run.piece} size={132} />
      </div>
      <h2 className="a2-pz__name">{cap(nameOf(run.piece))}</h2>
      {run.piece?.perk && <p className="a2-pz__perk">{cap(run.piece.perk)}. Only the Ring sells it this week.</p>}

      {!result && (
        <>
          <div className="a2-pz__price" role="img" aria-label={`The price is ${price}`}>
            <Coin size={30} /><b key={still ? "p" : price}>{price.toLocaleString()}</b>
          </div>
          <div className="a2-pz__track" aria-hidden="true">
            <i className="a2-pz__fill" style={{ width: `${frac(price) * 100}%` }} />
            {worth != null && <span className="a2-pz__worth" style={{ left: `${frac(worth) * 100}%` }}><em>worth {worth.toLocaleString()}</em></span>}
            <span className="a2-pz__pin" style={{ left: `${frac(price) * 100}%` }} />
          </div>
          <p className={cx("a2-pz__vs", under && "is-good")} aria-live="polite">{note ?? (worth == null ? "Falling until somebody takes it." : under ? `${(worth - price).toLocaleString()} under what it is worth` : `${(price - worth).toLocaleString()} over what it is worth, and falling`)}</p>
          <div className="a2-rc-bench">
            <div className="a2-rc-bench__cap">{run.rivalsTotal > 1 ? `${run.rivalsTotal} rivals want it. The first price reached takes it.` : "A rival wants it too."}</div>
            <div className="a2-rc-bench__row">
              {run.rivals.map((r) => (
                <div key={r.name} className={cx("a2-rc-tok", r.heat >= 2 && "is-hot", r.heat === 1 && "is-eye")}>
                  {r.say && <em key={r.say} className="a2-rc-tok__bub">{r.say}</em>}
                  <span className="a2-rc-tok__face"><Face who={{ name: r.name, kind: "townsfolk", portrait: r.portrait }} size={46} /></span>
                  <span className="a2-rc-tok__name">{first(r.name)}</span>
                </div>
              ))}
            </div>
          </div>
          <div className="a2-rc__foot">
            <button ref={act} type="button" className={cx("a2-rc-act a2-rc-act--buy", broke && "is-off")} onClick={grab} aria-disabled={broke || undefined} data-act="prize-grab">
              <span className="a2-rc-act__txt">
                <b>{broke ? "Too dear for your purse" : "Take it"}</b>
                <small>{broke ? `You hold ${coins.toLocaleString()}. Wait for it to drop.` : "One piece, one go. A rival may take it first."}</small>
              </span>
              <span className="a2-rc-act__price"><Coin size={22} /><b key={still ? "p" : price}>{price.toLocaleString()}</b></span>
            </button>
            <p className="a2-rc__honest">You pay the price on the clock, or less if it has just dropped.</p>
          </div>
        </>
      )}

      {result && (
        <div className="a2-pz__result">
          {result.won ? <Stars n={result.stars} size={36} play={!still} /> : null}
          <h3 className={cx(!result.won && "is-bad")}>{result.won ? (result.paid != null ? `Yours for ${result.paid.toLocaleString()}` : "Yours") : result.takenBy ? `${first(result.takenBy.name)} took it${result.takenBy.price != null ? ` at ${result.takenBy.price.toLocaleString()}` : ""}` : "It rolled on without you"}</h3>
          {result.reveal?.verdictLine && <p className="a2-rc-reveal__say">{result.reveal.verdictLine}</p>}
          {result.reveal && (
            <div className="a2-rc-reveal__chips">
              {result.won && result.reveal.saved != null && result.reveal.worth != null && (
                <span className={cx("a2-rc-chip", result.reveal.saved > 0 && "is-good")}><Coin size={16} />{result.reveal.saved > 0 ? `${result.reveal.saved.toLocaleString()} under what it is worth (${result.reveal.worth.toLocaleString()})` : result.reveal.saved === 0 ? `Just what it is worth (${result.reveal.worth.toLocaleString()})` : `${(-result.reveal.saved).toLocaleString()} over what it is worth (${result.reveal.worth.toLocaleString()})`}</span>
              )}
              {result.renown > 0 && <span className="a2-rc-chip is-star"><img src="/assets/fx/star.webp" alt="" />+{result.renown} renown</span>}
            </div>
          )}
          {result.reveal && result.reveal.rivals.length > 0 && (
            <ul className="a2-rc-rows">
              {result.reveal.rivals.map((r) => (
                <li key={r.name} className="is-would"><Face who={{ name: r.name, kind: "townsfolk", portrait: r.portrait }} size={36} /><b>{r.name}</b>
                  <span>{r.price == null ? "was watching" : result.takenBy?.name === r.name ? `took it at ${r.price.toLocaleString()}` : `would have taken it at ${r.price.toLocaleString()}`}</span></li>
              ))}
              {result.reveal.floor != null && <li className="is-host"><span className="a2-pz__floor"><Coin size={20} /></span><b>The cart</b><span>would have gone no lower than {result.reveal.floor.toLocaleString()}</span></li>}
            </ul>
          )}
          {result.won && <Btn variant="gold" size="lg" block onClick={() => go("shop", { params: { room: "dress" } })} data-act="prize-dress">Hang it in your shop</Btn>}
          <Btn variant={result.won ? "paper" : "gold"} size="lg" block onClick={onDone} data-act="prize-back">Back to the Ring</Btn>
        </div>
      )}
    </div>
  );
}
