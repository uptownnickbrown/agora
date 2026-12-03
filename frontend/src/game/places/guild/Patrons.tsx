/* The Patrons' Wall: where coppers turn into standing.

   A merchant endows town fixtures in rising tiers (a street lamp, a bench, a
   well, the market clock, a statue, then a stone that only grows). Each one
   is permanent, public and named after the shop, and hangs here as a brass
   plaque. The biggest giver holds the title First Patron, and it changes
   hands. An endowment pays renown and nothing else: no customers, no Wars
   points. Pip says so on the room's own wall.

   The room: who holds the title (and how far off it you are), the one plaque
   you could put up next (drawn before you pay for it), the ladder of
   fixtures, the wall, and the patrons by total. Endowing asks once, then the
   plaque is hammered on: four rivets, renown, and the title if it moved.
   Everything comes from GET /patrons (patrons.ts). */
import React, { useEffect, useMemo, useRef, useState } from "react";
import { Art, Btn, Coin, Meter, Paper, Portrait, Sheet, Stepper, Tag, cx } from "../../../ui";
import { fx, haptic, reducedMotion, RollNumber, sfx } from "../../../juice";
import { portraitUrl } from "../../model";
import { game, useGame } from "../../store";
import { ordinal } from "./hooks";
import { endow, type PatronNext, type Patrons, type PatronTier, type Plaque } from "./patronData";
import { say } from "./source";
import { TitlePlaque, type HeldTitle } from "./Titles";
import "./patrons.css";

export const PATRON_ICON = "/assets/ui/stamp_laurel.png";

/* The title, remembered on this device: the day somebody out-gives you, the Guild can say so. */
const heldKey = (wid: string | null) => `a2_patron_held_${wid ?? "w"}`;
const readHeld = (wid: string | null) => { try { const v = localStorage.getItem(heldKey(wid)); return v == null ? null : Number(v); } catch { return null; } };
const writeHeld = (wid: string | null, v: number | null) => { try { if (v == null) localStorage.removeItem(heldKey(wid)); else localStorage.setItem(heldKey(wid), String(v)); } catch { /* private window */ } };
/** Did this merchant hold First Patron the last time this device looked, and has it since moved? */
export function titleLost(wid: string | null, p: Patrons | null): { who: string; by: number; back: number } | null {
  if (!p || p.me.firstPatron || !p.firstPatron || p.me.total <= 0 || readHeld(wid) == null) return null;
  const by = Math.max(1, p.firstPatron.total - p.me.total);
  return { who: p.firstPatron.shop || p.firstPatron.name, by, back: p.me.toFirst ?? by + 1 };
}
/** A plaque that would take most of the purse: the room says so instead of cheering it on. */
export const leavesThin = (coins: number, price: number) => price > 0 && coins >= price && coins - price < Math.max(250, coins * 0.25);

/** Where a gift would put you on the wall, and who it passes: the nearest rival, not only the First Patron. */
function standingAfter(p: Patrons, gift: number): { place: number; of: number; passed: string | null; ahead: { shop: string; by: number } | null } | null {
  if (gift <= 0) return null;
  const rows = p.ranking.filter((r) => !r.me);
  if (!rows.length) return null;
  const after = p.me.total + gift;
  const front = rows.filter((r) => r.total >= after);          // a tie leaves the earlier giver in front
  const passed = rows.filter((r) => r.total < after && (p.me.rank == null || r.rank < p.me.rank));
  const top = passed[0] ?? null;
  const near = front[front.length - 1] ?? null;
  return { place: front.length + 1, of: rows.length + 1, passed: top ? top.shop || top.name : null, ahead: near ? { shop: near.shop || near.name, by: near.total - after + 1 } : null };
}

/** The real gifts it takes to get strictly past `target` coppers on the wall (numbers round): the fixtures in the
    order the town sells them, then steps on the stone. A tie stays with the earlier giver, so it must be past, not level. */
export function giftsPast(p: Patrons, target: number): { names: string[]; cost: number } | null {
  let total = p.me.total, cost = 0;
  const names: string[] = [];
  if (total > target) return { names, cost };
  for (const t of p.tiers.filter((x) => x.state !== "owned")) {
    if (total > target) break;
    total += t.price; cost += t.price; names.push(`the ${t.name.toLowerCase()}`);
  }
  if (total <= target) {
    const step = Math.max(1, p.stone.step), n = Math.ceil((target - total + 1) / step);
    total += n * step; cost += n * step; names.push(`${(n * step).toLocaleString()} on your stone`);
  }
  return names.length ? { names, cost } : null;
}
const listOf = (xs: string[]) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);
/** "The lamp and the bench, 3,700, take it." in words a student can act on. */
export function pathWords(g: { names: string[]; cost: number }, verb: string): string {
  if (g.names.length > 3) return `${g.names.length} more gifts, ${g.cost.toLocaleString()} in all, ${verb}.`;
  if (g.names.length === 1) verb = verb.replace(/^(\w+)/, "$1s");   // "the bench, 2,500, takes you ..."
  const s = listOf(g.names);
  return `${s.charAt(0).toUpperCase()}${s.slice(1)}, ${g.cost.toLocaleString()}${g.names.length > 1 ? " in all" : ""}, ${verb}.`;
}

/** The title, as a plaque the holder can share. */
export function patronTitle(p: Patrons | null, me: { merchant: string; shop: string }): HeldTitle | null {
  if (!p || !p.me.firstPatron) return null;
  return {
    key: "first_patron", title: "First Patron of Agora", eyebrow: "The title is yours, for now", who: me.merchant, shop: me.shop,
    line: `${p.me.total.toLocaleString()} coppers endowed`, art: PATRON_ICON,
    foot: p.me.best ? `Latest gift to the town: ${p.me.best.fixture}.` : undefined,
  };
}

/* The six fixtures, embossed. Line art in the plaque's own brass, so no painting is needed. */
export function FixtureGlyph({ tier, size = 44 }: { tier: string; size?: number }) {
  const g: Record<string, React.ReactNode> = {
    lamp: <><path d="M24 44V22" /><path d="M17 44h14" /><path d="M18 22h12l-2-10h-8z" fill="currentColor" fillOpacity=".28" /><path d="M20 12h8l-4-6z" /><path d="M24 15v4" /></>,
    bench: <><path d="M8 20h32v6H8z" fill="currentColor" fillOpacity=".28" /><path d="M6 30h36" /><path d="M10 26v4M38 26v4" /><path d="M11 30v10M37 30v10" /><path d="M11 36h26" /></>,
    well: <><path d="M10 30h28v12H10z" fill="currentColor" fillOpacity=".28" /><path d="M13 30V14M35 30V14" /><path d="M9 14l15-8 15 8z" /><path d="M24 14v8" /><path d="M21 22h6v5h-6z" /><path d="M10 36h28" /></>,
    clock: <><circle cx="24" cy="20" r="13" fill="currentColor" fillOpacity=".2" /><path d="M24 12v8l6 4" /><path d="M18 33l-3 11h18l-3-11" /><path d="M24 7v2M24 31v2M11 20h2M35 20h2" /></>,
    statue: <><path d="M12 44h24v-6H12z" fill="currentColor" fillOpacity=".28" /><path d="M16 38h16v-4H16z" /><circle cx="24" cy="10" r="4" /><path d="M24 14v12M24 18l8-6M24 19l-6 5M24 26l-4 8M24 26l4 8" /></>,
    plaque: <><path d="M7 15h34v20H7z" fill="currentColor" fillOpacity=".26" /><path d="M14 22h20M14 28h13" /><circle cx="11" cy="19" r="1" /><circle cx="37" cy="19" r="1" /><circle cx="11" cy="31" r="1" /><circle cx="37" cy="31" r="1" /></>,
    stone: <><path d="M10 44V18c0-8 6-12 14-12s14 4 14 12v26z" fill="currentColor" fillOpacity=".24" /><path d="M16 20h16M16 26h16M16 32h10" /><path d="M6 44h36" /></>,
  };
  return (
    <svg className="a2-pt-glyph" viewBox="0 0 48 48" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {g[tier] ?? g.stone}
    </svg>
  );
}
const TierArt = ({ t, size = 44 }: { t: { id: string; icon?: string | null }; size?: number }) =>
  t.icon ? <Art src={`/assets/${t.icon}.png`} style={{ width: size, height: size, objectFit: "contain" }} fallback={<FixtureGlyph tier={t.id} size={size} />} /> : <FixtureGlyph tier={t.id} size={size} />;

/** One brass plaque, as it hangs on the wall. */
export function Brass({ p, fresh, small }: { p: Pick<Plaque, "tier" | "fixture" | "name" | "day" | "coins" | "me">; fresh?: boolean; small?: boolean }) {
  return (
    <div className={cx("a2-plq", p.me && "is-me", fresh && "is-fresh", small && "is-small")}>
      <i className="a2-plq__rivet" /><i className="a2-plq__rivet" /><i className="a2-plq__rivet" /><i className="a2-plq__rivet" />
      <span className="a2-plq__glyph"><FixtureGlyph tier={p.tier} size={small ? 30 : 38} /></span>
      <span className="a2-plq__txt">
        <b>{p.fixture}</b>
        <small>{p.name || "A gift to the town"}{p.day ? `, day ${p.day}` : ""}</small>
      </span>
      <span className="a2-plq__coins"><Coin size={14} />{p.coins.toLocaleString()}</span>
    </div>
  );
}

export function PatronsRoom({ data, setData, reload }: { data: Patrons; setData: (p: Patrons) => void; reload: () => void }) {
  const coins = useGame((s) => s.state?.player.coins ?? 0);
  const merchant = useGame((s) => s.state?.player.merchant ?? "You");
  const shop = useGame((s) => s.state?.player.shop_name ?? "");
  const day = useGame((s) => s.state?.world.day ?? 0);
  const [ask, setAsk] = useState<{ next: PatronNext; coins: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [freshId, setFreshId] = useState<string | null>(null);
  const [moved, setMoved] = useState<string | null>(null);
  const wallRef = useRef<HTMLDivElement>(null);
  const nextRef = useRef<HTMLDivElement>(null);
  const next = data.me.next;
  const stone = next?.tier === "stone" || (data.stone.open && !next);
  const step = data.stone.step;
  const stoneMax = Math.max(step, Math.min(data.stone.maxCoins, Math.floor(coins / step) * step));
  const [gift, setGift] = useState(step);
  useEffect(() => { setGift((g) => Math.max(step, Math.min(stoneMax, g))); }, [step, stoneMax]);
  const price = stone ? gift : next?.price ?? 0;
  const renown = stone ? Math.round((gift / step) * data.stone.renownPerStep) : next?.renown ?? 0;
  const short = Math.max(0, price - coins);
  const fixture = next?.fixture || (stone ? data.me.best?.fixture ?? `${shop} Statue` : "");
  const title = patronTitle(data, { merchant, shop });
  const fp = data.firstPatron;
  const wid = useGame((s) => s.wid);
  const thin = short === 0 && leavesThin(coins, price);
  const after = useMemo(() => standingAfter(data, price), [data, price]);
  // The rung above you (not the top of the wall): a rival a mid-table purse can actually catch.
  const above = data.me.rank && data.me.rank > 2 ? data.ranking.find((r) => r.rank === data.me.rank! - 1) ?? null : null;
  const farFirst = data.me.toFirst != null && data.me.toFirst > Math.max(coins, price);
  // The real way to the title and to the next rung: gifts that exist, never "1 more from you".
  const toTitle = fp && !data.me.firstPatron ? giftsPast(data, fp.total) : null;
  const toAbove = above ? giftsPast(data, above.total) : null;
  // Losing the title is an event: the room says who took it, by how much, and what takes it back.
  const [lost, setLost] = useState<{ who: string; by: number; back: number } | null>(null);
  useEffect(() => {
    if (data.me.firstPatron) { writeHeld(wid, data.me.total); setLost(null); return; }
    const l = titleLost(wid, data);
    if (!l) return;
    setLost(l); writeHeld(wid, null);   // told once: the next visit is an ordinary one
    if ((navigator as any).userActivation?.hasBeenActive !== false) { sfx.play("sad"); haptic("heavy"); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wid, data.me.firstPatron, data.me.total, fp?.total]);

  async function confirm() {
    if (!ask || busy) return;
    setBusy(true);
    try {
      const out = await endow(ask.next.tier === "stone" ? { coins: ask.coins } : { tier: ask.next.tier });
      setAsk(null);
      const still = reducedMotion();
      sfx.play("coins"); haptic("coin");
      const land = () => {
        if (out.patrons) setData(out.patrons); else reload();
        setFreshId(out.plaque?.id ?? "new");
        // four rivets, then the renown
        [0, 1, 2, 3].forEach((k) => window.setTimeout(() => { sfx.play(k === 3 ? "thud" : "tick", { n: k * 2 }); haptic(k === 3 ? "heavy" : "tick"); }, still ? 0 : 420 + k * 130));
        window.setTimeout(() => {
          const el = wallRef.current?.querySelector(".a2-plq.is-fresh") ?? wallRef.current;
          fx.burst({ at: el, n: 16, kind: "spark", dist: 90 });
          if (out.renownGained > 0) { sfx.play("star"); fx.floatText({ at: el, text: `+${out.renownGained} renown`, tone: "star" }); }
          if (out.title?.moved && out.title.toMe) { setMoved(out.title.line); window.setTimeout(() => { sfx.play("fanfare"); haptic("success"); if (!still) fx.confetti(); }, still ? 0 : 500); }
        }, still ? 0 : 980);
        wallRef.current?.scrollIntoView({ behavior: still ? "auto" : "smooth", block: "start" });
      };
      fx.fly({ src: "/assets/ui/coin.png", from: document.querySelector('[data-fx-target="purse"]') ? "purse" : nextRef.current, to: wallRef.current ?? nextRef.current, n: Math.min(12, 4 + Math.round(out.paid / 1500)), size: 24, arc: 100, stagger: 55, onDone: land });
      void game().refresh();
    } catch (e) { sfx.play("deny"); game().notify(say(e), true); reload(); }
    setBusy(false);
  }

  return (
    <div className="a2-pt">
      {/* who holds the title */}
      {title ? <TitlePlaque t={title} /> : (
        <Paper tone="solid" className="a2-pt-first">
          <img className="a2-pt-first__laurel" src={PATRON_ICON} alt="" />
          <div className="a2-grow">
            <span className="a2-eyebrow">First Patron of Agora</span>
            {fp ? (
              <>
                <div className="a2-pt-first__who"><Portrait name={fp.name} src={portraitUrl(fp.portrait)} size={36} /><b>{fp.shop || fp.name}</b></div>
                <p>{fp.name} has endowed <b>{fp.total.toLocaleString()}</b> coppers{fp.sinceDay ? ` and has held the title since day ${fp.sinceDay}` : ""}.{data.me.toFirst == null || data.me.toFirst <= 0 ? null
                  : !farFirst && toTitle ? <> {pathWords(toTitle, "take it")}</>
                    : above && toAbove ? <> Nearer to hand: {pathWords(toAbove, ((af) => `take you to ${ordinal(af?.place ?? above.rank)} on the wall, past ${af?.passed ?? above.shop ?? above.name}`)(standingAfter(data, toAbove.cost)))}</>
                      : data.me.total > 0 ? <> The title is {data.me.toFirst.toLocaleString()} coppers away from you.{toTitle ? ` ${pathWords(toTitle, "take it")}` : " A plaque at a time."}</>
                        : <> You do not need the title to be on the wall: the first plaque is {(data.tiers[0]?.price ?? price).toLocaleString()}.</>}</p>
                {data.me.total > 0 && fp.total > 0 && <Meter value={Math.min(data.me.total, fp.total)} max={fp.total} tone="gold" label={`You have endowed ${data.me.total} against ${fp.total}`} />}
              </>
            ) : <p><b>Nobody holds the title yet.</b> The first plaque on the wall takes it, and after that it goes to whoever has given the town the most.</p>}
          </div>
        </Paper>
      )}
      {moved && <p className="a2-pt-moved" role="status"><img src={PATRON_ICON} alt="" />{moved}</p>}
      {lost && !moved && (
        <div className="a2-pt-lost" role="status">
          <img src="/assets/pip/pip_astonished.png" alt="" onError={(e) => { e.currentTarget.style.display = "none"; }} />
          <span className="a2-grow">
            <b>{lost.who} has taken First Patron from you.</b>
            <span>They out-gave you by {lost.by.toLocaleString()}. {toTitle ? pathWords(toTitle, "win it back") : `${lost.back.toLocaleString()} more on the wall takes the title back.`}</span>
          </span>
        </div>
      )}

      <div className="a2-gh__grid2">
        <div className="a2-col" style={{ gap: 12, minWidth: 0 }}>
          {/* the one plaque you could put up next */}
          {(next || stone) && (
            <Paper tone="solid" className="a2-pt-next">
              <div ref={nextRef} className="a2-pt-next__head">
                <span className="a2-eyebrow">{stone ? "Add to your stone" : data.me.plaques.length ? "Your next gift to the town" : "Your first gift to the town"}</span>
                <h3>{stone ? "Your statue stands. Now the stone grows." : `A ${(next!.name).toLowerCase()} with your shop's name on it`}</h3>
              </div>
              <div className="a2-pt-next__preview" aria-label={`How the plaque would read: ${fixture}`}>
                <Brass p={{ tier: stone ? "stone" : next!.tier, fixture, name: merchant, day, coins: stone ? (data.me.plaques.find((x) => x.tier === "statue")?.coins ?? 0) + gift : price, me: true }} />
              </div>
              {stone && (
                <Stepper value={gift} onChange={setGift} min={step} max={stoneMax} step={step} coin block label="Coppers to add to your stone" />
              )}
              <ul className="a2-pt-next__facts">
                <li><img src="/assets/fx/star.webp" alt="" /><span><b>+{renown} renown</b>, one for every hundred coppers. Renown is what ranks and prestige stars are made of.</span></li>
                <li><img src={PATRON_ICON} alt="" /><span>Permanent and public: here, on Shop Row and in the Crier.</span></li>
                {after && (
                  <li><img src="/assets/ui/icon_trophy.png" alt="" /><span>{after.place === 1
                    ? (data.me.firstPatron ? <><b>You keep First Patron</b>, and it puts the title further out of everyone else's reach.</>
                      : <><b>It would take First Patron</b>{fp ? ` from ${fp.shop || fp.name}` : ""}.</>)
                    : <><b>{ordinal(after.place)} of {after.of} on the wall</b>{after.passed ? `, past ${after.passed}` : ""}.{after.ahead ? (after.ahead.by <= 1 ? ` You would be level with ${after.ahead.shop}, who stays one place ahead: ties go to the earlier gift.` : ` ${after.ahead.shop} would still be ${(after.ahead.by - 1).toLocaleString()} coppers ahead.`) : ""}</>}</span></li>
                )}
              </ul>
              {short > 0 ? (
                <div className="a2-pt-short">
                  <Meter value={Math.min(coins, price)} max={Math.max(1, price)} tone="gold" size="lg" label={`${coins} of ${price} coppers`} />
                  <span><b>{short.toLocaleString()}</b> coppers short of {price.toLocaleString()}. {short <= price * 0.35 ? "One good rush would do it." : "Something to save for."}</span>
                </div>
              ) : (
                <Btn variant={thin ? "paper" : "gold"} size="lg" block shine={!thin} onClick={() => { sfx.play("page"); setAsk({ next: next ?? { tier: "stone", name: "Add to your stone", price: gift, renown, affordable: true, short: 0, fixture, step }, coins: gift }); }} data-act="endow">
                  {stone ? `Add ${gift.toLocaleString()} to your stone` : `Endow it for ${price.toLocaleString()}`}
                </Btn>
              )}
              {thin && <p className="a2-pt-thin">That would leave you <b>{(coins - price).toLocaleString()}</b> coppers for stock and tomorrow's rush. The wall is not going anywhere: most merchants endow from a full purse.</p>}
              <p className="a2-pt-pip"><img src="/assets/pip/pip_pointing.png" alt="" onError={(e) => { e.currentTarget.style.display = "none"; }} /><span><b>Pip:</b> {data.pip}</span></p>
            </Paper>
          )}

          {/* the ladder of fixtures */}
          <Paper tone="solid" className="a2-pt-ladder">
            <div className="a2-gh__head"><div><h3>What the town still needs</h3><p className="a2-gh__lede">One fixture at a time, each dearer than the last. After the statue, your stone only grows.</p></div></div>
            <ol>
              {data.tiers.map((t) => <TierStep key={t.id} t={t} />)}
              <li className={cx("a2-pt-step", data.stone.open ? "is-next" : "is-later")}>
                <span className="a2-pt-step__art"><FixtureGlyph tier="stone" size={30} /></span>
                <b>Your stone</b><small>{data.stone.step.toLocaleString()} a step</small>
              </li>
            </ol>
          </Paper>
        </div>

        <div className="a2-col" style={{ gap: 12, minWidth: 0 }}>
          {/* the wall */}
          <Paper tone="solid" className="a2-pt-wallcard">
            <div className="a2-gh__head"><div><h3>The wall</h3><p className="a2-gh__lede">{data.wall.length ? "Every gift to the town, newest first." : "Bare brick, so far."}</p></div>
              {data.wall.length > 0 && <Tag tone="gold">{data.wall.length} {data.wall.length === 1 ? "plaque" : "plaques"}</Tag>}</div>
            <div className="a2-pt-wall" ref={wallRef}>
              {data.wall.map((p) => <Brass key={p.id} p={p} fresh={p.id === freshId || (freshId === "new" && p.me && p === data.wall.find((x) => x.me))} />)}
              {!data.wall.length && <div className="a2-pt-wall__bare"><FixtureGlyph tier="lamp" size={40} /><span>The first plaque is {(data.tiers[0]?.price ?? 1200).toLocaleString()} coppers away, and it takes the title with it.</span></div>}
            </div>
          </Paper>

          {/* the patrons, by what they have given */}
          {data.ranking.length > 0 && (
            <Paper tone="solid">
              <div className="a2-gh__head"><div><h3>The patrons</h3><p className="a2-gh__lede">{data.me.rank ? `You are ${ordinal(data.me.rank)} of ${data.ranking.length}. Ties go to the earlier gift.` : "By coppers endowed, and ties go to the earlier gift. Your name is not on it yet."}</p></div></div>
              <ul className="a2-gh-people">
                {data.ranking.map((r) => (
                  <li key={r.playerId || r.rank} className={cx("a2-gh-person", r.me && "is-you")}>
                    <span className="a2-pt-rank">{r.rank}</span>
                    <Portrait name={r.name} src={portraitUrl(r.portrait)} size={40} />
                    <div className="a2-gh-person__who">
                      <b><span>{r.shop || r.name}</span>{r.me && <i className="a2-gh-youtag">you</i>}</b>
                      <small>{r.firstPatron && <img src={PATRON_ICON} alt="" />}<span>{r.firstPatron ? "First Patron, " : ""}{r.plaques} {r.plaques === 1 ? "plaque" : "plaques"}{r.house ? `, ${r.house.short}` : ""}</span></small>
                    </div>
                    <div className="a2-gh-person__val"><RollNumber value={r.total} /><small>endowed</small></div>
                  </li>
                ))}
              </ul>
            </Paper>
          )}
        </div>
      </div>

      <Sheet open={!!ask} onClose={() => !busy && setAsk(null)} title={ask?.next.tier === "stone" ? "Add to your stone?" : `Endow the ${(ask?.next.name ?? "fixture").toLowerCase()}?`}
             sub="It is for good. Nobody can take a plaque down, you included."
             footer={ask && <Btn variant="gold" size="lg" block busy={busy} onClick={confirm} data-act="endow-confirm">Hammer it on for {(ask.next.tier === "stone" ? ask.coins : ask.next.price).toLocaleString()}</Btn>}>
        {ask && (
          <div className="a2-pt-ask">
            <Brass p={{ tier: ask.next.tier, fixture: ask.next.fixture || fixture, name: merchant, day, coins: ask.next.tier === "stone" ? ask.coins : ask.next.price, me: true }} />
            <ul className="a2-pt-next__facts">
              <li><img src="/assets/ui/coin.png" alt="" /><span><b>{(ask.next.tier === "stone" ? ask.coins : ask.next.price).toLocaleString()} coppers</b> leave your purse. You keep {Math.max(0, coins - (ask.next.tier === "stone" ? ask.coins : ask.next.price)).toLocaleString()}, and your worth on the standings drops by the same, because a plaque is not counted in worth.</span></li>
              {leavesThin(coins, ask.next.tier === "stone" ? ask.coins : ask.next.price) && (
                <li className="is-warn"><img src="/assets/pip/pip_concerned.png" alt="" onError={(e) => { e.currentTarget.style.display = "none"; }} /><span><b>That is nearly your whole purse.</b> Empty shelves tomorrow would cost you more than a plaque earns. It will still be here next week.</span></li>
              )}
              <li><img src="/assets/fx/star.webp" alt="" /><span><b>+{ask.next.tier === "stone" ? Math.round((ask.coins / step) * data.stone.renownPerStep) : ask.next.renown} renown</b> comes back. Coppers buy no Market Wars points: neither this renown nor any honour a plaque brings counts for your house.</span></li>
              <li><img src="/assets/pip/pip_pointing.png" alt="" onError={(e) => { e.currentTarget.style.display = "none"; }} /><span>{data.pip}</span></li>
            </ul>
          </div>
        )}
      </Sheet>
    </div>
  );
}

function TierStep({ t }: { t: PatronTier }) {
  return (
    <li className={cx("a2-pt-step", `is-${t.state}`)} title={t.blurb}>
      <span className="a2-pt-step__art"><TierArt t={t} size={30} />{t.state === "owned" && <img className="a2-pt-step__seal" src="/assets/ui/seal_gold.png" alt="" />}</span>
      <b>{t.name}</b>
      <small>{t.state === "owned" ? "Yours" : t.price.toLocaleString()}</small>
    </li>
  );
}

/** A line for the Hall: the wall exists, and what your next plaque is. */
export function PatronCard({ data, onOpen }: { data: Patrons; onOpen: () => void }) {
  const coins = useGame((s) => s.state?.player.coins ?? 0);
  const next = data.me.next;
  const wid = useGame((s) => s.wid);
  const lost = titleLost(wid, data);
  // "You can endow today" is only cheered when it would not empty the purse.
  const can = !!next && coins >= next.price && !leavesThin(coins, next.price);
  if (lost) {
    return (
      <button type="button" className="a2-gh-town is-patron is-match" onClick={() => { sfx.play("page"); onOpen(); }}>
        <span className="a2-gh-town__art a2-pt-cardart"><FixtureGlyph tier={next?.tier ?? "stone"} size={34} /></span>
        <span className="a2-grow">
          <b>{lost.who} has taken First Patron from you</b>
          <small><b className="a2-gh-town__hot">They out-gave you by {lost.by.toLocaleString()}. See the wall.</b></small>
        </span>
      </button>
    );
  }
  return (
    <button type="button" className={cx("a2-gh-town is-patron", can && "is-match")} onClick={() => { sfx.play("page"); onOpen(); }}>
      <span className="a2-gh-town__art a2-pt-cardart"><FixtureGlyph tier={next?.tier ?? "stone"} size={34} /></span>
      <span className="a2-grow">
        <b>{data.me.firstPatron ? "You are First Patron of Agora" : "The Patrons' Wall"}</b>
        <small>{next
          ? can ? <b className="a2-gh-town__hot">You can endow {next.tier === "stone" ? "your stone" : `a ${next.name.toLowerCase()}`} today: +{next.renown} renown.</b>
            : `Next: ${next.fixture || next.name}, ${next.price.toLocaleString()} coppers for +${next.renown} renown.`
          : "Every fixture bears your shop's name."}</small>
      </span>
    </button>
  );
}
