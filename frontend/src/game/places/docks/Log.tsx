/* Your catch book: every species with its silhouette until you land it, the
   trophy wall, and where you stand as a friend of the harbour. */
import React from "react";
import { Art, cx, Eyebrow, Meter, Paper } from "../../../ui";
import type { DocksState, LogEntry, Trophy } from "./types";
import { lb } from "./words";

const LEGENDS: { name: string; art: string; hint: string }[] = [
  { name: "A Remarkably Smug Trout", art: "fish/ledger_carp", hint: "Smug in any water, if it likes your bait." },
  { name: "Old Whiskerjaw", art: "fish/saltharbor_bream", hint: "They say it only bites in the Deep." },
  { name: "The Gilded Leviathan", art: "fish/moonlit_pike", hint: "Nobody has seen it. Everybody has a story." },
];

function Entry({ e }: { e: LogEntry }) {
  return (
    <li className={cx("a2-dkl__sp", !e.discovered && "is-dark")}>
      <div className="a2-dkl__img"><Art src={`/assets/${e.art}.webp`} alt={e.discovered ? e.name : "An unknown fish"} /></div>
      <b>{e.discovered ? e.name : "Not yet landed"}</b>
      {e.discovered
        ? <span>{e.count} landed · best {lb(e.best_weight)}</span>
        : <span>Try {e.waters.length === 1 ? (e.waters[0] === "deep" ? "the Deep" : "the Shallows") : "either water"}</span>}
    </li>
  );
}

function TrophyShelf({ got }: { got: Trophy[] }) {
  return (
    <ul className="a2-dkl__wall">
      {LEGENDS.map((l) => {
        const t = got.find((x) => x.name === l.name);
        return (
          <li key={l.name} className={cx("a2-dkl__plaque", !t && "is-empty")}>
            <div className="a2-dkl__frame"><Art src={`/assets/${t?.art ?? l.art}.webp`} alt={t ? l.name : "An empty plaque"} /></div>
            <b>{t ? l.name : "Waiting for a legend"}</b>
            <span>{t ? `${lb(t.weight)} · day ${t.day}${t.released ? " · let go" : ""}` : l.hint}</span>
          </li>
        );
      })}
    </ul>
  );
}

export function Book({ s }: { s: DocksState }) {
  const m = s.mine;
  const st = m.steward;
  return (
    <>
      <Paper className="a2-dkl" aria-label="Your catch book">
        <div className="a2-dkl__head"><Eyebrow>Your catch book</Eyebrow><span className="a2-num">{m.species_found} of {m.species_total}</span></div>
        <ul className="a2-dkl__grid">{m.collection.map((e) => <Entry key={e.species_id} e={e} />)}</ul>
      </Paper>
      <Paper className="a2-dkl" aria-label="The trophy wall">
        <div className="a2-dkl__head"><Eyebrow>Trophy wall</Eyebrow><span className="a2-num">{m.trophies.length ? new Set(m.trophies.map((t) => t.name)).size : 0} of {LEGENDS.length}</span></div>
        <TrophyShelf got={m.trophies} />
      </Paper>
      <Paper className="a2-dkl a2-dkl--stew" aria-label="Your steward tally">
        <Eyebrow>Your steward tally</Eyebrow>
        <div className="a2-dkl__tier">
          <b>{st.tier?.name ?? "Not yet a friend of the harbour"}</b>
          <span className="a2-num">{st.released} let go</span>
        </div>
        {st.next ? (
          <>
            <Meter value={st.released - (st.tier?.floor ?? 0)} max={st.next.at - (st.tier?.floor ?? 0)} tone="forest" label="Toward the next title" />
            <p className="a2-small">{st.next.to_go} more back in the water makes you {st.next.name}.</p>
          </>
        ) : <p className="a2-small">The harbour knows your name.</p>}
      </Paper>
    </>
  );
}
