/* Your catch book: every species with its silhouette until you land it and
   three weight stars to chase after you do, the shelf of things that are not
   fish, the trophy wall, and where you stand as a friend of the harbour. */
import React from "react";
import { Art, cx, Eyebrow, Meter, Paper } from "../../../ui";
import { Stars } from "./CatchCard";
import { JUNK, recall, starMarks, starsOf } from "./extras";
import type { DocksState, LogEntry, Trophy } from "./types";
import { lb } from "./words";

const LEGENDS: { name: string; art: string; hint: string }[] = [
  { name: "A Remarkably Smug Trout", art: "fish/ledger_carp", hint: "Smug in any water, if it likes your bait." },
  { name: "Old Whiskerjaw", art: "fish/saltharbor_bream", hint: "They say it only bites in the Deep." },
  { name: "The Gilded Leviathan", art: "fish/moonlit_pike", hint: "Nobody has seen it. Everybody has a story." },
];

function Entry({ e }: { e: LogEntry }) {
  if (!e.discovered) {
    return (
      <li className="a2-dkl__sp is-dark">
        <div className="a2-dkl__img"><Art src={`/assets/${e.art}.webp`} alt="An unknown fish" /></div>
        <b>Not yet landed</b>
        <span>Try {e.waters.length === 1 ? (e.waters[0] === "deep" ? "the Deep" : "the Shallows") : "either water"}</span>
      </li>
    );
  }
  const n = starsOf(e.species_id, e.best_weight);
  const marks = starMarks(e.species_id);
  const nextAt = !marks || n >= 3 ? null : n === 2 ? marks.gold : marks.silver;
  return (
    <li className={cx("a2-dkl__sp", n >= 3 && "is-full")}>
      <div className="a2-dkl__img"><Art src={`/assets/${e.art}.webp`} alt={e.name} /></div>
      <b>{e.name}</b>
      <div className="a2-dkl__starline">
        <Stars n={n} label={`${n} of 3 stars`} />
        <span>{nextAt ? `next at ${lb(nextAt)}` : n >= 3 ? "a whopper" : ""}</span>
      </div>
      <span>{e.count} landed, best {lb(e.best_weight)}</span>
      {e.note && <q>{e.note}</q>}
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
            <span>{t ? `${lb(t.weight)}, day ${t.day}${t.released ? ", let go" : ""}` : l.hint}</span>
          </li>
        );
      })}
    </ul>
  );
}

export function Book({ s, mem }: { s: DocksState; mem?: ReturnType<typeof recall> }) {
  const m = s.mine;
  const st = m.steward;
  const stars = m.collection.reduce((n, e) => n + starsOf(e.species_id, e.best_weight), 0);
  const junk = mem?.junk ?? {};
  const junkFound = JUNK.filter((j) => junk[j.id]).length;
  return (
    <>
      <Paper className="a2-dkl" aria-label="Your catch book">
        <div className="a2-dkl__head"><Eyebrow>Your catch book</Eyebrow><span className="a2-num">{m.species_found} of {m.species_total} fish, {stars} of {m.species_total * 3} stars</span></div>
        <p className="a2-dkl__lede">Landing a fish earns its first star. A heavy one earns the second, a whopper the third.</p>
        {!!mem?.textbook && (
          <p className="a2-dkl__form"><b>Textbook</b><span>{mem.textbook} landed with a clean cast and a clean strike. Best run: {mem.best} in a row.</span></p>
        )}
        <ul className="a2-dkl__grid">{m.collection.map((e) => <Entry key={e.species_id} e={e} />)}</ul>
      </Paper>
      <Paper className="a2-dkl" aria-label="Things that are not fish">
        <div className="a2-dkl__head"><Eyebrow>Things that are not fish</Eyebrow><span className="a2-num">{junkFound} of {JUNK.length}</span></div>
        <p className="a2-dkl__lede">{junkFound ? "The harbour gives these up now and then. Each one is yours to keep." : "Not every cast lands a fish. Some land something stranger."}</p>
        <ul className="a2-dkl__junk">
          {JUNK.map((j) => {
            const n = junk[j.id] ?? 0;
            return (
              <li key={j.id} className={cx(!n && "is-dark")}>
                <div className="a2-dkl__img"><Art src={j.art} alt={n ? j.name : "Something not yet hauled up"} /></div>
                <b>{n ? j.name : "Not yet hauled up"}</b>
                {n > 1 && <em className="a2-num" aria-label={`${n} of these`}>{n}</em>}
              </li>
            );
          })}
        </ul>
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
