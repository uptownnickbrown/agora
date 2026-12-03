/* Crown licences: sealed bids. The Ring shows it as its main event and the
   Guild Hall's Charters room shows the same thing. Before week 5 there is an
   honest gate instead; after the close, who bid what (when the server says). */
import React, { useEffect, useMemo, useRef, useState } from "react";
import { Btn, Coin, GoodIcon, Paper, Portrait, Stepper, Tag, cx } from "../../../ui";
import { fx, haptic, reducedMotion, sfx } from "../../../juice";
import { game, useGame } from "../../store";
import { portraitUrl } from "../../model";
import { getAuctions, getResults } from "../guild/data";
import { useLoad } from "../guild/hooks";
import { say, source } from "../guild/source";
import { goodName } from "../guild/words";
import type { Auction, AuctionResult } from "../guild/types";
import "./ring.css";

export const LICENCE_WEEK = 5;

export function Licences({ showResults = true }: { showResults?: boolean }) {
  const auctions = useLoad(getAuctions, []);
  const results = useLoad(getResults, []);
  const held = useGame((s) => s.state?.licenses ?? []);
  const day = useGame((s) => s.state?.world.day ?? 0);
  const list = auctions.data ?? [];
  return (
    <div className="a2-rg-hall">
      {held.length > 0 && (
        <Paper tone="gold">
          <div className="a2-row" style={{ gap: 12 }}>
            <img src="/assets/ui/icon_license.png" alt="" width={44} height={44} />
            <div><b className="a2-display" style={{ fontSize: 17 }}>The Crown knows your name</b>
              <div className="a2-small">You hold the licence for {held.map(goodName).join(" and ")}.</div></div>
          </div>
        </Paper>
      )}
      {!auctions.data && !auctions.error && <div className="a2-gh-skel" />}
      {auctions.data && !list.length && !(showResults && results.data?.length) && (
        <Paper tone="solid">
          <div className="a2-rg-quiet">
            <img src="/assets/events/auction.png" alt="" />
            <div><b className="a2-display">No auction is posted today</b>
              <p className="a2-small" style={{ margin: "3px 0 0" }}>When the Crown posts one, the Crier says so and a sealed-bid card appears right here.</p></div>
          </div>
        </Paper>
      )}
      {list.map((a) => <AuctionCard key={a.id} a={a} day={day} onBid={auctions.reload} />)}
      {showResults && (results.data ?? []).slice(0, 2).map((r) => <ResultCard key={r.id} r={r} />)}
    </div>
  );
}

const step = (n: number) => (n >= 1000 ? 25 : n >= 200 ? 10 : 5);

function AuctionCard({ a, day, onBid }: { a: Auction; day: number; onBid: () => void }) {
  const coins = useGame((s) => s.state?.player.coins ?? 0);
  const start = a.myBid ?? Math.max(5, Math.min(coins, Math.round((coins * 0.2) / 5) * 5));
  const [bid, setBid] = useState(start);
  const [editing, setEditing] = useState(a.myBid == null);
  const [busy, setBusy] = useState(false);
  const [stamp, setStamp] = useState(0);
  const btn = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (a.myBid != null) { setBid(a.myBid); setEditing(false); } }, [a.myBid]);
  const days = a.closesDay - day;
  const when = days <= 0 ? "Closes tonight" : days === 1 ? "Closes tomorrow night" : `Closes in ${days} days`;
  const sealed = a.myBid != null;
  const over = bid > coins;

  async function seal() {
    if (busy || over || bid <= 0) return;
    setBusy(true);
    try {
      await source().post("/license-bids", { auction_id: a.id, amount: bid });
      sfx.play("stamp"); haptic("heavy"); fx.burst({ at: btn.current, n: 14, kind: "spark" });
      setStamp((n) => n + 1); setEditing(false);
      game().notify({ message: "Sealed. Not even Pip knows your number.", tone: "good" });
      onBid();
    } catch (e) { game().notify(say(e), true); }
    setBusy(false);
  }

  return (
    <Paper tone="solid" className="a2-rg-auction">
      <div className="a2-rg-auction__head">
        <GoodIcon good={a.good} size={52} />
        <div className="a2-grow">
          <h3>Crown licence: {goodName(a.good)}</h3>
          <div className="a2-row" style={{ gap: 6, flexWrap: "wrap", marginTop: 4 }}>
            <Tag tone="gold">{a.licences} {a.licences === 1 ? "licence" : "licences"}</Tag>
            <Tag tone={days <= 0 ? "terra" : "forest"}>{when}</Tag>
          </div>
        </div>
      </div>
      <p className="a2-body" style={{ margin: "10px 0 0" }}>
        The {a.licences === 1 ? "highest sealed bid wins" : `${a.licences} highest sealed bids win`} the right to make and sell {goodName(a.good)}. Winners pay what they bid, and nobody sees a number until the bell.
      </p>

      {sealed && !editing && (
        <div className="a2-rg-sealed" key={stamp}>
          <span className="a2-rg-wax" aria-hidden="true"><i /></span>
          <div className="a2-grow"><small>Your sealed bid</small><b className="a2-display"><Coin size={22} />{a.myBid!.toLocaleString()}</b></div>
          <Btn size="sm" onClick={() => setEditing(true)}>Change it</Btn>
        </div>
      )}

      {editing && (
        <div className="a2-rg-bid">
          <Stepper value={bid} onChange={setBid} min={1} max={Math.max(1, coins)} step={step(bid)} coin block label="Your sealed bid" />
          <div className="a2-rg-quick">
            {[10, 50, 100].map((n) => <button key={n} type="button" className="a2-rg-q" onClick={() => { sfx.play("tick"); setBid(Math.min(coins, bid + n)); }}>+{n}</button>)}
            <button type="button" className="a2-rg-q" onClick={() => { sfx.play("tick"); setBid(Math.max(1, Math.floor(coins / 2))); }}>Half my purse</button>
          </div>
          <p className="a2-small" style={{ margin: "2px 0 0" }}>
            {over ? "That is more than you hold." : `You hold ${coins.toLocaleString()} coppers. Keep that much in your purse at the bell, or the bid is forfeit.`}
          </p>
          <Btn ref={btn} variant="gold" size="lg" block busy={busy} disabled={over} onClick={seal}>{sealed ? "Re-seal at" : "Seal my bid at"} {bid.toLocaleString()}</Btn>
        </div>
      )}
    </Paper>
  );
}

const readKey = (id: string) => `a2_rg_read_${id}`;

/** After the bell: the sealed cards are turned over one at a time, lowest
    first, the cut drops in under the last winner, and then the numbers say
    what the top bidder left on the table. */
function ResultCard({ r }: { r: AuctionResult }) {
  const sorted = useMemo(() => [...r.bids].sort((a, b) => b.amount - a.amount), [r]);
  const n = sorted.length;
  const top = Math.max(1, ...sorted.map((b) => b.amount));
  const cut = sorted.findIndex((b) => !b.won);          // index of the first loser; -1 when everyone won
  const still = reducedMotion();
  const seenBefore = useMemo(() => { try { return localStorage.getItem(readKey(r.id)) === "1"; } catch { return false; } }, [r.id]);
  // `shown` counts cards turned over, from the bottom of the ladder up
  const [shown, setShown] = useState(seenBefore || still || n === 0 ? n : 0);
  const [reading, setReading] = useState(false);
  const timer = useRef<number | null>(null);
  const cutEl = useRef<HTMLLIElement>(null);
  useEffect(() => () => { if (timer.current) window.clearInterval(timer.current); }, []);

  function read() {
    if (reading || !n) return;
    if (timer.current) window.clearInterval(timer.current);
    setShown(0); setReading(true);
    sfx.play("bell"); haptic("heavy");
    let k = 0;
    timer.current = window.setInterval(() => {
      k++;
      const b = sorted[n - k];
      if (b?.won) { sfx.play(k === n ? "fanfare" : "stamp"); haptic(k === n ? "success" : "press"); }
      else { sfx.play("tick", { n: k }); haptic("tick"); }
      if (cut > 0 && k === n - cut) { sfx.play("thud"); fx.ring({ at: cutEl.current, color: "#E08A6A" }); }
      setShown(k);
      if (k >= n) {
        if (timer.current) window.clearInterval(timer.current);
        timer.current = null; setReading(false);
        try { localStorage.setItem(readKey(r.id), "1"); } catch { /* private window */ }
      }
    }, n > 8 ? 300 : 460);
  }

  const done = shown >= n;
  const winners = sorted.filter((b) => b.won);
  const topBid = winners[0]?.amount ?? null, lastWin = winners[winners.length - 1]?.amount ?? null;
  const firstLoser = cut >= 0 ? sorted[cut]?.amount ?? null : null;
  const you = sorted.find((b) => b.you) ?? null;
  const enough = firstLoser != null ? firstLoser + 1 : null;       // what would have been enough to win
  return (
    <Paper tone="solid" className={cx("a2-rg-result", done && "is-read")}>
      <div className="a2-rg-auction__head">
        <GoodIcon good={r.good} size={44} />
        <div className="a2-grow"><h3>The bell has rung</h3><p className="a2-small" style={{ margin: "2px 0 0" }}>{n} sealed {n === 1 ? "bid" : "bids"} for {r.licences} {goodName(r.good)} {r.licences === 1 ? "licence" : "licences"}</p></div>
        {done && n > 0 && !still && <Btn size="sm" variant="ghost" onClick={read}>Read again</Btn>}
      </div>
      {shown === 0 && !reading && n > 0 && (
        <div className="a2-rg-unread">
          <span className="a2-rg-wax" aria-hidden="true"><i /></span>
          <div className="a2-grow"><b className="a2-display">The cards are still face down</b><p className="a2-small" style={{ margin: "2px 0 0" }}>Madam Gavel turns them over one at a time, lowest first.</p></div>
        </div>
      )}
      <ol className="a2-rg-ladder" aria-live="polite">
        {sorted.map((b, i) => {
          const up = n - i <= shown;                     // this card has been turned over
          return (
            <React.Fragment key={b.merchant + i}>
              {i === cut && cut > 0 && <li ref={cutEl} className={cx("a2-rg-cut", shown >= n - cut && "is-in")} aria-hidden="true"><span>The cut: only the top {r.licences} win</span></li>}
              <li className={cx("a2-rg-rung", up ? "is-up" : "is-sealed", up && b.won && "is-won", up && b.you && "is-you")}>
                {up ? <Portrait name={b.merchant} src={portraitUrl(b.portrait)} size={36} /> : <span className="a2-rg-rung__seal" aria-hidden="true" />}
                <div className="a2-rg-rung__bar">{up && <i style={{ width: `${Math.max(10, (b.amount / top) * 100)}%` }} />}<span>{up ? (b.you ? "You" : b.merchant) : "Sealed"}</span></div>
                <b>{up ? <><Coin size={16} />{b.amount.toLocaleString()}</> : <span className="a2-rg-rung__q">?</span>}</b>
              </li>
            </React.Fragment>
          );
        })}
      </ol>
      {shown === 0 && !reading && n > 0 && <Btn variant="gold" size="lg" block shine onClick={read} sound={false} style={{ marginTop: 12 }}>Read out the bids</Btn>}
      {done && n > 0 && (
        <div className="a2-rg-sums">
          {topBid != null && lastWin != null && winners.length > 1 && (
            <div className="a2-rg-sum"><small>Top bid paid</small><b><Coin size={16} />{topBid.toLocaleString()}</b></div>
          )}
          {lastWin != null && <div className="a2-rg-sum"><small>{winners.length > 1 ? "Last winner paid" : "The winner paid"}</small><b><Coin size={16} />{lastWin.toLocaleString()}</b></div>}
          {enough != null && <div className="a2-rg-sum is-key"><small>Enough to win</small><b><Coin size={16} />{enough.toLocaleString()}</b></div>}
          <p className="a2-rg-sums__say">
            {you && you.won && enough != null && you.amount > enough ? `You won, and paid ${you.amount.toLocaleString()}. ${enough.toLocaleString()} would have done it, so the last ${(you.amount - enough).toLocaleString()} was more than you needed.`
              : you && you.won ? `You won at ${you.amount.toLocaleString()}, right on the edge. Hardly a copper wasted.`
              : you && lastWin != null ? `Your ${you.amount.toLocaleString()} fell ${(lastWin - you.amount + 1).toLocaleString()} short. You kept your coppers and lost the licence.`
              : topBid != null && enough != null && topBid > enough ? `The top bidder paid ${(topBid - enough).toLocaleString()} more than it took to win. Nobody could see that until the cards were turned.`
              : "Winners paid exactly what they wrote."}
          </p>
        </div>
      )}
    </Paper>
  );
}
