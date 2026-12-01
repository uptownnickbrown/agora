/* Crown licences: sealed bids. The Ring shows it as its main event and the
   Guild Hall's Charters room shows the same thing. Before week 5 there is an
   honest gate instead; after the close, who bid what (when the server says). */
import React, { useEffect, useMemo, useRef, useState } from "react";
import { Btn, Coin, GoodIcon, Paper, Portrait, Stepper, Tag, cx } from "../../../ui";
import { fx, haptic, sfx } from "../../../juice";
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
      {auctions.data && !list.length && (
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

function ResultCard({ r }: { r: AuctionResult }) {
  const top = Math.max(1, ...r.bids.map((b) => b.amount));
  const sorted = useMemo(() => [...r.bids].sort((a, b) => b.amount - a.amount), [r]);
  const cut = sorted.findIndex((b) => !b.won);
  return (
    <Paper tone="solid" className="a2-rg-result">
      <div className="a2-rg-auction__head">
        <GoodIcon good={r.good} size={44} />
        <div className="a2-grow"><h3>The bell has rung</h3><p className="a2-small" style={{ margin: "2px 0 0" }}>Who bid what for the {goodName(r.good)} licences</p></div>
      </div>
      <ol className="a2-rg-ladder">
        {sorted.map((b, i) => (
          <React.Fragment key={b.merchant + i}>
            {i === cut && cut > 0 && <li className="a2-rg-cut" aria-hidden="true"><span>The cut: only the top {r.licences} won</span></li>}
            <li className={cx("a2-rg-rung", b.won && "is-won", b.you && "is-you")} style={{ animationDelay: `${i * 110}ms` }}>
              <Portrait name={b.merchant} src={portraitUrl(b.portrait)} size={36} />
              <div className="a2-rg-rung__bar"><i style={{ width: `${Math.max(10, (b.amount / top) * 100)}%` }} /><span>{b.you ? "You" : b.merchant}</span></div>
              <b><Coin size={16} />{b.amount.toLocaleString()}</b>
            </li>
          </React.Fragment>
        ))}
      </ol>
      <p className="a2-small" style={{ margin: "10px 0 0" }}>Winners paid what they bid. Look at the gap between the top bid and the last winner: that gap was money left on the table.</p>
    </Paper>
  );
}
