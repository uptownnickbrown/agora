/* The town project: a lighthouse the class can choose to pay for. The
   painting is the progress bar: it starts as the builder's pencil plan and
   turns to paint from the rocks up as coppers come in, and the lamp lights
   when the fund is full. Under it: the target and the deadline, what EVERY
   shop gets if it is funded (givers or not), a gift control that previews
   your coppers on the painting before you commit, and the givers by name. */
import React, { useEffect, useMemo, useRef, useState } from "react";
import { Art, Btn, Chip, Meter, Paper, Portrait, Stepper, Tag, cx } from "../../../ui";
import { fx, haptic, reducedMotion, RollNumber, sfx } from "../../../juice";
import { portraitUrl } from "../../model";
import { game, useGame } from "../../store";
import { contribute, matchFor, type Project } from "./finale";
import { Gate } from "./parts";
import { say } from "./source";
import paintingUrl from "./art/lighthouse.webp";
import iconUrl from "./art/icon_lighthouse.webp";

export const LIGHTHOUSE_ICON = iconUrl;
export const LIGHTHOUSE_ART = paintingUrl;

/* Where the tower sits in the painting, as fractions of its height. */
const BASE = 0.79, TOP = 0.05;
const LAMP = { x: 0.501, y: 0.205 };
/** How much of the painting is in colour for a given share raised. */
const lineAt = (pct: number) => (BASE - Math.max(0, Math.min(1, pct)) * (BASE - TOP)) * 100;

const EFFECT_ART: Record<string, string> = { harbour: "/assets/ui/stamp_fish.png", effort: "/assets/ui/effort_token.png", walk_ins: "/assets/ui/icon_basket.png" };
const plural = (n: number, one: string, many = one + "s") => `${n.toLocaleString()} ${n === 1 ? one : many}`;

export function LighthouseRoom({ project, setProject, reload, week }: {
  project: Project | null; setProject: (p: Project) => void; reload: () => void; week: number;
}) {
  if (!project || !project.exists) {
    if (week < 5) {
      return (
        <Gate art={paintingUrl} pos="50% 22%" title="The town project" week={5} now={week}>
          From week 5 the town can fund a lighthouse together. Anyone may give, nobody has to, and if it is built it helps every shop alike.
        </Gate>
      );
    }
    return (
      <div className="a2-gh-gate a2-paper a2-paper--solid" style={{ padding: 0 }}>
        <div className="a2-gh-gate__art a2-lh-sketch" style={{ backgroundImage: `url(${paintingUrl})`, backgroundPosition: "50% 22%" }} />
        <div className="a2-gh-gate__body">
          <h3>The town project</h3>
          <p>The Guild is still drawing up the plans. When the fund opens, the whole class can choose to pay in, and if it is built it helps every shop alike.</p>
        </div>
      </div>
    );
  }
  return <Fund p={project} setProject={setProject} reload={reload} />;
}

function Fund({ p, setProject, reload }: { p: Project; setProject: (p: Project) => void; reload: () => void }) {
  const coins = useGame((s) => s.state?.player.coins ?? 0);
  const paintRef = useRef<HTMLDivElement>(null);
  const lineRef = useRef<HTMLSpanElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const [busy, setBusy] = useState(false);
  const [flash, setFlash] = useState<string | null>(null);
  // The slip you are handed after a gift: which giver you are, what is still to find, and what happens next.
  const [slip, setSlip] = useState<{ taken: number; matched: number; first: boolean; nth: number; mine: number } | null>(null);
  const slipRef = useRef<HTMLDivElement>(null);
  // On a short phone the slip lands just under the fold: nudge it into view once the coins have landed.
  useEffect(() => {
    if (!slip) return;
    const t = window.setTimeout(() => slipRef.current?.scrollIntoView({ behavior: reducedMotion() ? "auto" : "smooth", block: "nearest" }), reducedMotion() ? 0 : 900);
    return () => window.clearTimeout(t);
  }, [slip]);

  // A purse too light to give still sees the control (with a kind note), never a "closed" card.
  const open = p.state === "open" && (p.me.canGive || (p.daysLeft > 0 && coins < Math.max(1, p.me.min || 10)));
  // While the Guild is matching, the gift that fills the fund is smaller than what is missing: never ask for more than that.
  const finish = Math.max(0, Math.min(p.giftToFinish || p.remaining, p.remaining));
  const max = Math.max(0, Math.min(p.me.max || Math.min(coins, finish), finish));
  const min = Math.max(1, Math.min(p.me.min || 10, max || 10));
  const fairLeft = Math.max(0, p.fairShare - p.me.given);
  const suggest = () => Math.max(min, Math.min(max, fairLeft > 0 ? roundTo(fairLeft, 10) : min));
  const [gift, setGift] = useState(suggest);
  useEffect(() => { setGift((g) => Math.max(min, Math.min(max, g))); }, [min, max]);

  const add = open ? matchFor(p, gift) : 0;          // what the Guild puts in beside this gift
  const lands = gift + add;
  const giveRef = useRef<HTMLDivElement>(null);
  const pct = p.target ? p.raised / p.target : 0;
  const afterPct = p.target ? Math.min(1, (p.raised + (open ? lands : 0)) / p.target) : 0;
  const lit = p.state === "lit";
  const full = p.state === "funded" || lit;

  async function give(ev: React.MouseEvent<HTMLButtonElement>) {
    if (busy || !open || gift < min) return;
    setBusy(true);
    const from = ev.currentTarget;
    const firstGift = p.me.given === 0;
    try {
      const out = await contribute(gift);
      const n = Math.max(3, Math.min(12, Math.round(Math.log2(Math.max(2, out.taken)) * 1.4)));
      sfx.play("coins"); haptic("coin");
      // On a phone the gift button sits below the painting: bring the painting back into view so you watch it fill.
      const frame = paintRef.current;
      const r = frame?.getBoundingClientRect();
      if (frame && r && (r.bottom < 120 || r.top > window.innerHeight * 0.45)) {
        frame.scrollIntoView({ behavior: reducedMotion() ? "auto" : "smooth", block: "center" });
        if (!reducedMotion()) await new Promise((res) => window.setTimeout(res, 520));
      }
      fx.fly({
        src: "/assets/ui/coin.png", from: document.querySelector('[data-fx-target="purse"]') ? "purse" : from, to: lineRef.current ?? paintRef.current ?? from, n, size: 24, arc: 110, stagger: 60,
        onLand: (i) => { sfx.play("coin", { n: i }); },
        onDone: () => {
          if (out.project) setProject(out.project);
          sfx.play(out.funded ? "fanfare" : "chime"); haptic("success");
          window.setTimeout(() => {
            fx.floatText({ at: lineRef.current ?? paintRef.current, text: `+${out.taken.toLocaleString()} for the lamp`, tone: "gain", coin: true });
            if (out.matched > 0) window.setTimeout(() => { sfx.play("coins"); fx.floatText({ at: lineRef.current ?? paintRef.current, text: `+${out.matched.toLocaleString()} from the Guild`, tone: "star", coin: true, dy: -38 }); }, reducedMotion() ? 0 : 380);
            if (out.renown?.gained) window.setTimeout(() => fx.floatText({ at: paintRef.current ?? from, text: `+${out.renown!.gained} renown`, tone: "star", dy: -70 }), reducedMotion() ? 0 : 650);
            if (out.funded) { fx.confetti(); setFlash("funded"); }
            else { fx.burst({ at: lineRef.current ?? paintRef.current, n: 14, kind: "spark" }); setFlash("gave"); }
            const np = out.project;
            setSlip({ taken: out.taken, matched: out.matched, first: firstGift, nth: np ? np.giversCount : p.giversCount + (firstGift ? 1 : 0), mine: np ? np.me.given : p.me.given + out.taken });
            if (!out.funded && !reducedMotion()) window.setTimeout(() => { sfx.play("stamp"); haptic("heavy"); }, 520);
            const me = listRef.current?.querySelector(".is-you");
            if (me) { me.classList.remove("a2-lh-stamped"); void (me as HTMLElement).offsetWidth; me.classList.add("a2-lh-stamped"); }
          }, reducedMotion() ? 0 : 450);
        },
      });
      game().refresh();
    } catch (e) { game().notify(say(e), true); sfx.play("deny"); reload(); }
    setBusy(false);
  }

  return (
    <div className="a2-lh">
      {open && p.match.active && (
        <button type="button" className="a2-lh-match" onClick={() => { sfx.play("page"); giveRef.current?.scrollIntoView({ behavior: reducedMotion() ? "auto" : "smooth", block: "center" }); }}>
          <img src="/assets/folk/guildmaster.webp" alt="" draggable={false} />
          <span className="a2-grow">
            <b>Today the Guild {p.match.pct === 100 ? "doubles your gift" : `adds ${p.match.pct} to every hundred you give`}.</b>
            <span>{p.remaining.toLocaleString()} to go, and a gift of <em>{finish.toLocaleString()}</em> would finish it: you could be the one who lights the lamp. The Guild has {p.match.capLeft.toLocaleString()} of its {p.match.cap.toLocaleString()} left to match.</span>
            <Meter value={p.match.capLeft} max={Math.max(1, p.match.cap)} tone="gold" label={`${p.match.capLeft} of ${p.match.cap} coppers of match left`} />
          </span>
        </button>
      )}
      {open && !p.match.active && p.match.on && nightsLeft(p) >= 1 && (
        <p className="a2-lh-matchsoon"><img src="/assets/ui/coin.png" alt="" />If the fund is still short on its last day, the Guild helps finish it. A gift today could finish it first.</p>
      )}
      <div className="a2-lh__grid">
        <Paper tone="solid" pad="flush" className={cx("a2-lh-paint", full && "is-full", lit && "is-lit", p.state === "failed" && "is-failed")}>
          <div className="a2-lh-paint__frame" ref={paintRef} style={{ "--line": `${lineAt(full ? 1.2 : pct)}%`, "--after": `${lineAt(afterPct)}%`, "--lx": `${LAMP.x * 100}%`, "--ly": `${LAMP.y * 100}%` } as React.CSSProperties}>
            <img className="a2-lh-paint__plan" src={paintingUrl} alt="" draggable={false} />
            {open && afterPct > pct && <img className="a2-lh-paint__ghost" src={paintingUrl} alt="" draggable={false} />}
            <img className="a2-lh-paint__done" src={paintingUrl} alt={`${p.name}, ${p.pct}% funded`} draggable={false} />
            {!full && p.state !== "failed" && (
              <span className="a2-lh-paint__line" ref={lineRef}><i /><b key={p.pct}>{p.pct}%</b></span>
            )}
            {lit && <><span className="a2-lh-paint__glow" aria-hidden="true" /><span className="a2-lh-paint__beam" aria-hidden="true" /></>}
            <span className="a2-lh-paint__plate">{full ? (lit ? "Lit" : "Funded") : p.state === "failed" ? "Closed short" : "Raised so far"}</span>
          </div>
          <div className="a2-lh-paint__nums">
            <div><RollNumber value={p.raised} /><small>of {p.target.toLocaleString()} coppers{p.match.matched > 0 ? `, ${p.match.matched.toLocaleString()} of it the Guild's match` : ""}</small></div>
            {p.state === "open" && <Closes p={p} />}
          </div>
          {p.state === "open" && p.remaining > 0 && nightsLeft(p) <= 1 && !slip && (
            <p className="a2-lh-call">
              <b>{p.remaining.toLocaleString()} to find by {nightsLeft(p) === 0 ? "tonight's bell" : "tomorrow night"}.</b>{" "}
              {p.match.active && finish < p.remaining ? `With the Guild matching, ${finish.toLocaleString()} from the town would do it${p.silent > 0 ? `: about ${roundTo(finish / Math.max(1, p.merchants), 10).toLocaleString()} a shop` : ""}.`
                : p.merchants > 0 ? `That is about ${roundTo(p.remaining / p.merchants, 10).toLocaleString()} from every shop${p.silent > 0 ? `, or ${roundTo(p.remaining / p.silent, 10).toLocaleString()} from each of the ${p.silent} who have not given` : ""}.` : ""}
              {" "}If it falls short, every copper goes home and nobody gets the light.
            </p>
          )}
          {slip && p.state === "open" && (
            <div className="a2-lh-slip" role="status" key={slip.mine} ref={slipRef}>
              <span className="a2-lh-slip__no" aria-hidden="true"><small>{slip.first ? "Giver" : "Given"}</small><b>{slip.first ? `#${slip.nth}` : slip.mine.toLocaleString()}</b></span>
              <span className="a2-grow">
                <b>{slip.first ? `You are giver number ${slip.nth}.` : `That makes ${slip.mine.toLocaleString()} from you.`}{slip.matched > 0 ? ` The Guild put ${slip.matched.toLocaleString()} beside it.` : ""}</b>
                <span>{p.remaining.toLocaleString()} to go. {nextBeat(p)}</span>
              </span>
            </div>
          )}
          <Days p={p} />
        </Paper>

        <div className="a2-col" style={{ gap: 12, minWidth: 0 }}>
          <Paper tone="solid" className="a2-lh-what">
            <h3>{full ? (lit ? "What the light gives every shop" : "What every shop gets when it is lit") : p.state === "failed" ? "What every shop would have had" : "If it is funded, every shop gets"}</h3>
            <ul>
              {p.effects.map((e) => <li key={e.key}><img src={EFFECT_ART[e.key] ?? "/assets/fx/star.webp"} alt="" /><span>{e.text}</span></li>)}
              {!p.effects.length && <li><img src="/assets/fx/star.webp" alt="" /><span>A brighter harbour for the whole town.</span></li>}
            </ul>
            <p className="a2-lh-what__all"><b>Whether or not they gave.</b> {p.silent > 0 && p.state === "failed" ? `${plural(p.silent, "merchant", "merchants")} put in nothing, and ${p.silent === 1 ? "that shop" : "their shops"} would have shared the light all the same.` : p.silent > 0 && !lit ? `${plural(p.silent, "merchant has", "merchants have")} not put in a copper, and the light would shine on their shops just the same.` : "The light shines on givers and non-givers alike."}</p>
          </Paper>

          {open ? (
            <Paper tone="solid" className={cx("a2-lh-give", p.match.active && "is-match")}>
              <div className="a2-lh-give__head" ref={giveRef}>
                <h3>Put in some coppers</h3>
                <span className="a2-small">You hold {coins.toLocaleString()}</span>
              </div>
              {max < min ? (
                <p className="a2-gh__lede">You need at least {min} coppers to give. The fund will still be here when your purse fills up.</p>
              ) : (
                <>
                  <Stepper value={gift} onChange={setGift} min={min} max={max} step={10} coin block label="Coppers to give" />
                  <div className="a2-lh-chips">
                    <Chip on={gift === min} onClick={() => setGift(min)}>Just {min}</Chip>
                    {fairLeft > 0 && roundTo(fairLeft, 10) <= max && roundTo(fairLeft, 10) > min && <Chip on={gift === roundTo(fairLeft, 10)} onClick={() => setGift(roundTo(fairLeft, 10))}>A fair share {roundTo(fairLeft, 10)}</Chip>}
                    {finish <= max && finish > min && <Chip on={gift === finish} onClick={() => setGift(finish)}>Finish it {finish.toLocaleString()}</Chip>}
                  </div>
                  {add > 0 && (
                    <div className="a2-lh-eq" role="img" aria-label={`Your ${gift} and the Guild's ${add} put ${lands} into the lamp`}>
                      <span><b>{gift.toLocaleString()}</b><small>from you</small></span><i aria-hidden="true">+</i>
                      <span className="is-guild"><b>{add.toLocaleString()}</b><small>from the Guild</small></span><i aria-hidden="true">=</i>
                      <span className="is-sum"><b key={lands}>{lands.toLocaleString()}</b><small>into the lamp</small></span>
                    </div>
                  )}
                  <p className="a2-lh-give__preview">
                    {lands >= p.remaining ? <>That fills the fund. <b>The lamp gets built.</b></> : <>That takes it to <b>{Math.floor(afterPct * 100)}%</b>, with {(p.remaining - lands).toLocaleString()} still to find.</>}
                    {p.match.active && add < gift && lands < p.remaining && <> The Guild's purse runs dry at {p.match.capLeft.toLocaleString()}.</>}
                  </p>
                  <Btn variant="gold" size="lg" block shine={!p.me.given || p.match.active} busy={busy} onClick={give}>Put in {gift.toLocaleString()} coppers</Btn>
                  <p className="a2-small" style={{ margin: "8px 0 0", color: "var(--ink3)" }}>
                    {p.me.given ? `You have given ${p.me.given.toLocaleString()} so far.` : "Your first gift puts your name on the list and earns 5 renown."} A gift comes off your worth on the standings, copper for copper; a shop that gives nothing keeps its worth and gets the same light. {p.refundRule}
                  </p>
                </>
              )}
            </Paper>
          ) : (
            <Paper tone={full ? "gold" : "solid"} className={cx("a2-lh-state", full && "has-art")}>
              {full && <Art className="a2-lh-state__art" src={lit ? "/assets/ui/lighthouse_lit.png" : "/assets/ui/lighthouse_building.png"} />}
              {flash === "funded" || p.state === "funded" ? <><h3>{flash === "funded" || p.filledBy?.you ? "Your gift filled it" : "The fund is full"}</h3><p>{p.filledBy && !p.filledBy.you && flash !== "funded" ? `${p.filledBy.merchant} put in the gift that filled it. ` : ""}{p.lightDay ? `The Guild lights the lamp at the close of day ${p.lightDay - 1}.` : "The Guild is building it now."} {p.me.given ? `You gave ${p.me.given.toLocaleString()}.` : ""}{p.match.matched > 0 ? ` The Guild's last-day match added ${p.match.matched.toLocaleString()}.` : ""}</p></>
                : lit ? <><h3>The lighthouse is lit</h3><p>{p.litDay ? `Since day ${p.litDay}. ` : ""}{p.me.given ? `You helped build it with ${p.me.given.toLocaleString()} coppers, and those ${p.me.given.toLocaleString()} came off your worth on the standings.${p.silent > 0 ? ` The ${plural(p.silent, "merchant", "merchants")} who gave nothing kept theirs and get the same light. That is the free-rider problem.` : ""}` : `You did not give, and it lights your shop all the same: your worth on the standings is untouched, and the givers' went down by what they gave. That is the free-rider problem.`}</p></>
                  : p.state === "failed" ? <><h3>The fund closed short</h3><p>{p.raised.toLocaleString()} of {p.target.toLocaleString()} by the deadline. Every copper went home{p.me.refunded ? `, including your ${p.me.refunded.toLocaleString()}` : ""}.</p></>
                    : <><h3>The fund is closed</h3><p>{p.refundRule}</p></>}
            </Paper>
          )}
        </div>
      </div>

      <Paper tone="solid" className="a2-lh-givers">
        <div className="a2-gh__head"><div><h3>The givers</h3><p className="a2-gh__lede">Every gift is public, here and in the Crier.</p></div>
          <Tag tone="gold">{plural(p.giversCount, "giver")}</Tag></div>
        <ul className="a2-gh-people" ref={listRef}>
          {p.givers.map((g) => (
            <li key={g.id} className={cx("a2-gh-person", g.you && "is-you")}>
              <Portrait name={g.merchant} src={portraitUrl(g.portrait)} size={40} />
              <div className="a2-gh-person__who">
                <b><span>{g.merchant}</span>{g.you && <i className="a2-gh-youtag">you</i>}{full && p.filledBy && (p.filledBy.you ? g.you : g.merchant === p.filledBy.merchant) && <i className="a2-gh-youtag is-near">Last copper</i>}</b>
                <span className="a2-lh-share"><i style={{ width: `${Math.max(3, (g.coins / Math.max(1, p.raised)) * 100)}%` }} /></span>
              </div>
              <div className="a2-gh-person__val">{g.coins.toLocaleString()}<small>coppers</small></div>
            </li>
          ))}
          {p.match.matched > 0 && (
            <li className="a2-gh-person is-guild">
              <Portrait name="The Guild" src="/assets/folk/guildmaster.webp" size={40} />
              <div className="a2-gh-person__who">
                <b><span>The Guild's match</span></b>
                <small><span>Copper for copper on the last day</span></small>
                <span className="a2-lh-share is-guild"><i style={{ width: `${Math.max(3, (p.match.matched / Math.max(1, p.raised)) * 100)}%` }} /></span>
              </div>
              <div className="a2-gh-person__val">{p.match.matched.toLocaleString()}<small>coppers</small></div>
            </li>
          )}
          {!p.givers.length && <li className="a2-small" style={{ padding: "8px 0" }}>Nobody has given yet. The first name on the list is still free.</li>}
        </ul>
        {p.silent > 0 && (
          <div className="a2-lh-silent">
            <span className="a2-lh-silent__dots" aria-hidden="true">{Array.from({ length: Math.min(p.silent, 14) }, (_, i) => <i key={i} />)}</span>
            <span>{plural(p.silent, "merchant")} {p.state === "failed" ? "gave nothing" : `${p.silent === 1 ? "has" : "have"} given nothing yet`}. Their names are never posted.</span>
          </div>
        )}
      </Paper>
    </div>
  );
}

/** The days from the announcement to the deadline: when the town gave, and where today is. */
function Days({ p }: { p: Project }) {
  const days = useMemo(() => {
    if (!p.deadlineDay || p.deadlineDay < p.announcedDay) return [];
    const by = new Map(p.history.map((h) => [h.day, h]));
    const out = [];
    for (let d = p.announcedDay; d <= p.deadlineDay && out.length < 21; d++) out.push({ d, coins: by.get(d)?.coins ?? 0, matched: by.get(d)?.matched ?? 0 });
    return out;
  }, [p]);
  if (days.length < 2) return null;
  const top = Math.max(1, ...days.map((x) => x.coins + x.matched));
  return (
    <div className="a2-lh-cal" aria-label={`Gifts by day, deadline day ${p.deadlineDay}`}>
      {days.map((x) => (
        <span key={x.d} className={cx(x.d === p.today && "is-today", x.d < p.today && "is-past", x.d === p.deadlineDay && "is-end")} title={`Day ${x.d}: ${x.coins} coppers${x.matched ? `, and ${x.matched} from the Guild` : ""}`}>
          {x.matched > 0 && <i className="is-match" style={{ height: Math.max(4, Math.round((x.matched / top) * 34)) }} />}
          <i style={{ height: x.coins ? Math.max(5, Math.round((x.coins / top) * 34)) : 0 }} />
          <small>{x.d === p.deadlineDay ? "End" : x.d === p.today ? "Today" : x.d}</small>
        </span>
      ))}
    </div>
  );
}

const roundTo = (n: number, step: number) => Math.ceil(n / step) * step;

/** Nights until the fund closes: 0 is tonight. One number, from the deadline day, so the page cannot be read two ways. */
const nightsLeft = (p: Project) => Math.max(0, p.deadlineDay && p.today ? p.deadlineDay - p.today : p.daysLeft - 1);
/** "tonight" | "tomorrow night" | "on the night of day 40". */
export function closesWhen(p: Project): string {
  const n = nightsLeft(p);
  return n === 0 ? "tonight" : n === 1 ? "tomorrow night" : p.deadlineDay ? `on the night of day ${p.deadlineDay}` : `in ${n} nights`;
}
function Closes({ p }: { p: Project }) {
  const n = nightsLeft(p);
  return (
    <div className={cx("a2-lh-days", n <= 1 && "is-soon")} aria-label={`The fund closes ${closesWhen(p)}`}>
      <small>Closes</small>
      <b>{n === 0 ? "Tonight" : n === 1 ? "Tomorrow" : `Day ${p.deadlineDay || p.today + n}`}</b>
      <small>{n === 0 ? "at the bell" : n === 1 ? `night, day ${p.deadlineDay || p.today + 1}` : `at that night's bell`}</small>
    </div>
  );
}
/** What happens next for the fund, after a gift: the Guild's match, or the night it closes. */
function nextBeat(p: Project): string {
  const m = p.match;
  if (m.active) return m.capLeft > 0 ? `The Guild still has ${m.capLeft.toLocaleString()} to match today, and the fund closes tonight.` : "The Guild's purse is spent, and the fund closes tonight.";
  // Before the match day the Guild's help is never sold as a reason to hold back: the class can fill it first.
  return `The fund closes ${closesWhen(p)}, and anyone in town can finish it before then.`;
}
