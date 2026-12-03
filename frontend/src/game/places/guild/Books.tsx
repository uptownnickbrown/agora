import React, { useState } from "react";
import { Btn, Coin, Eyebrow, Paper, Seg, Sheet } from "../../../ui";
import { RollNumber, fx, haptic, sfx } from "../../../juice";
import { game, useGame } from "../../store";
import { say, source } from "./source";
import { Charters } from "./Charters";
import { LOAN } from "./words";

/** The fourth door: the Guild's ledger (your page, the loan) and its charters (licences, compacts). */
export function BooksRoom({ start = "ledger" }: { start?: "ledger" | "charters" }) {
  const [tab, setTab] = useState<"ledger" | "charters">(start);
  return (
    <>
      <Seg value={tab} onChange={setTab} options={[{ id: "ledger", label: "Your page" }, { id: "charters", label: "Charters" }]} />
      {tab === "ledger" ? <Books /> : <Charters />}
    </>
  );
}

export function Books() {
  const state = useGame((s) => s.state)!;
  const coins = state.player.coins;
  const owed = state.loan?.outstanding ?? 0;
  const worth = state.player.net_worth;
  const [ask, setAsk] = useState(false);
  const [busy, setBusy] = useState(false);
  const canAsk = owed === 0 && coins < LOAN.under;

  async function take() {
    setBusy(true);
    try {
      await source().post("/fresh-start");
      sfx.play("coins"); haptic("success");
      fx.coins({ from: { x: window.innerWidth / 2, y: window.innerHeight * 0.62 }, amount: LOAN.amount });
      setAsk(false);
      await game().refresh();
      game().notify({ message: "The Guild believes in second acts. Mind the interest.", tone: "good" });
    } catch (e) { setAsk(false); game().notify(say(e), true); }
    setBusy(false);
  }

  const why = owed > 0 ? "You already carry a loan. Pay it down first."
    : coins >= LOAN.under ? `You hold ${coins.toLocaleString()} coppers. The Guild only lends when you are under ${LOAN.under}.`
    : null;

  return (
    <>
      <div className="a2-gh__grid2">
        <Paper tone="solid">
          <Eyebrow>Your page in the books</Eyebrow>
          <ul className="a2-gh-ledger" style={{ marginTop: 8 }}>
            <li><span>In your purse</span><b><Coin size={18} /><RollNumber value={coins} /></b></li>
            <li className={owed ? "is-owed" : ""}><span>Owed to the Guild</span><b>{owed ? <><Coin size={18} />{owed.toLocaleString()}</> : "Nothing"}</b></li>
            {typeof worth === "number" && <li><span>Worth, all told</span><b><Coin size={18} />{worth.toLocaleString()}</b></li>}
          </ul>
        </Paper>

        <Paper tone={owed ? "solid" : "solid"}>
          <div className="a2-gh-owed">
            <Eyebrow>A fresh start</Eyebrow>
            {owed > 0 ? (
              <>
                <div className="big"><Coin size={34} />{owed.toLocaleString()}</div>
                <p className="a2-body" style={{ margin: 0 }}>You owe the Guild this much. Each night it takes a fifth of whatever you hold above {LOAN.cushion} coppers, and a copper or so of interest is added.</p>
              </>
            ) : (
              <p className="a2-body" style={{ margin: 0 }}>Gone broke? The Guild lends {LOAN.amount} coppers to anyone under {LOAN.under}, so a bad week never ends your run.</p>
            )}
            <ul className="a2-gh-terms">
              <li><span>1</span><span>You get <b>{LOAN.amount} coppers</b> straight away, and you owe the same back.</span></li>
              <li><span>2</span><span>Interest is gentle but real: <b>{(LOAN.rateBp / 100).toFixed(1)}% a day</b>, never less than a copper.</span></li>
              <li><span>3</span><span>Every night the Guild collects <b>a fifth of what you hold above {LOAN.cushion}</b> until it is paid.</span></li>
              <li><span>4</span><span>One loan at a time. Nothing here touches your grade.</span></li>
            </ul>
            <Btn variant={canAsk ? "gold" : "paper"} block disabled={!canAsk} onClick={() => setAsk(true)}>Ask for a fresh start</Btn>
            {why && <p className="a2-gh-fine">{why}</p>}
          </div>
        </Paper>
      </div>

      <Sheet open={ask} onClose={() => !busy && setAsk(false)} title="Take the Guild's loan?" sub="Read the small print first."
             icon={<img src="/assets/ui/icon_lifering.png" alt="" width={40} height={40} />}
             footer={<div className="a2-col" style={{ gap: 8 }}><Btn variant="gold" block busy={busy} onClick={take}>Take {LOAN.amount} coppers</Btn><Btn variant="ghost" block onClick={() => setAsk(false)}>Not yet</Btn></div>}>
        <ul className="a2-gh-terms">
          <li><span>+</span><span>{LOAN.amount} coppers land in your purse now.</span></li>
          <li><span>-</span><span>You owe {LOAN.amount} back, plus {(LOAN.rateBp / 100).toFixed(1)}% a day.</span></li>
          <li><span>-</span><span>Each night a fifth of what you hold above {LOAN.cushion} coppers goes to the Guild.</span></li>
        </ul>
      </Sheet>
    </>
  );
}
