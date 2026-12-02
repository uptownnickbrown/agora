/* Your Shop in the Lab: every room at every stage of a merchant's life, on a
   mock shop server that lives in memory (fetched lazily, never in the live
   chunk), so the rush can be PLAYED with no backend.

     /src/game/places/shop/lab.html?preset=late&view=rush      one full-page harness
     <ShopLabSection />                                        the gallery block (drop into Lab.tsx)

   preset: fresh | mid | late | tycoon     view: home | stock | rush | reveal | dress | row     pre=1 (the look-over before the bell)
   tagx=2 (the first shelf tagged at twice the going price: the pre-flight warning, and walk-outs first in the rush)
   seed=N (a different crowd)   dur=14 (a short rush: the last ten seconds come quickly)
   hold=1 (customers wait, the clock is long: for screenshots)   drop=N (the Nth action loses its connection)
   shut=1 (today's rush already used)   fixture=1 with view=reveal (the canned late-game reveal from fixtures.ts)
   stage 4: cast=deep,tight,touchy,pair,upsell,fond,warm,wary,blank,some,plenty,offer,rival (the first customers, scripted)
   grand=1 (never rushed: the next rush is the grand opening)   tokens=N (bell tokens held)   spent=1 (free rushes used: the token door)
   cheered=1 (today's stamp already given)   coins=N
   stage 5: bare=1 (bare shelves and a bell token: a supplier's crate)   wars=1 (the Market Wars are on: house crest in the shop)
   (grades, spots for coins, the rent lease and closing-time customers are on every preset; tycoon and late wear some gilt)
   final round: bare=1&pack=1 (bare shelves, goods in the pack: stocking is the gold button, the crate is second)
   bare=1&crate=1 (the look-over before a crate is taken)   shut=1&tokens=0 (shut with an empty rope: the errands are the way to a bell)
   view=dress&lease=1 (the Dress room opened on its lease, as the landlord's strip on the home opens it)
   trust round: thin=1 (two goods out for a full street and a token to ring: the bell asks first)
   numbers round: restock=1 (this morning's rush rang with 14 bread and 8 fish; the shelves ran down: "Stock like last time") */
import React, { useEffect, useState } from "react";
import type { Me } from "../../../api";
import { FxLayer } from "../../../juice";
import { Eyebrow } from "../../../ui";
import { FIXTURE_WID, fixtureSignals, fixtureState } from "../../fixtures";
import { GameShell, useA2Ground } from "../../Game";
import { PLACES } from "../../places";
import { useGame } from "../../store";
import { useMockShop } from "./api";
import { fixtureReveal } from "./fixtures";
import type { CastRole, MockPreset } from "./mock";
import { Reveal } from "./Reveal";
import { Shop, ShopView } from "./Shop";
import "../../../styles/base.css";
import "../../game.css";
import "./shop.css";

const ME: Me = { user_id: "fixture-user", email: "maya@agora-u.edu", display_name: "Maya Okafor", is_instructor: false, is_admin: false, worlds: [] };
export const SHOP_LAB_URL = "/src/game/places/shop/lab.html";

/** The Market Wars on their second day, with Ring the Bells as the house objective (GET /tournament, trimmed). */
const WARS_ON = {
  status: "active", title: "The Market Wars", today: 46, day: 2, of: 4,
  objective: { key: "ring_the_bells", title: "Ring the Bells", blurb: "Earn rush stars together.", source: "stars", unit: "stars", where: "shop", target: 30, progress: 14, met: false, bonus: 80 },
  race: [
    { house: { id: "h1", key: "anchor", name: "House Anchor", short: "Anchor", color: "#2F5D7C" }, pos: 1, score: 512, members: 4 },
    { house: { id: "h2", key: "lantern", name: "House Lantern", short: "Lantern", color: "#C28A1E" }, pos: 2, score: 455, members: 4 },
    { house: { id: "h3", key: "bellows", name: "House Bellows", short: "Bellows", color: "#A0452B" }, pos: 3, score: 402, members: 4, you: true },
  ],
  me: { house: { id: "h3", key: "bellows", name: "House Bellows", short: "Bellows", color: "#A0452B" }, counts: true, points: 96, today: { points: 12, sources: [{ key: "stars", label: "Rush stars", unit: "stars", units: 2, cap: 8, points: 12, where: "shop" }] } },
  rules: { sources: [{ key: "stars", label: "Rush stars", unit: "star", points: 6, cap: 8, where: "shop" }] },
};

const LIFE: Record<MockPreset, { coins: number; renown: number; day: number }> = {
  fresh: { coins: 120, renown: 0, day: 1 },
  mid: { coins: 640, renown: 340, day: 23 },
  late: { coins: 2480, renown: 1541, day: 41 },
  tycoon: { coins: 6120, renown: 3260, day: 47 },
};

/** The shell standing in the shop, on one of the fixture merchants. */
export function ShopLabPage() {
  const [views, setViews] = useState<React.ComponentProps<typeof GameShell>["views"] | null>(null);
  useA2Ground(true);
  useEffect(() => {
    const q = new URLSearchParams(location.search);
    const preset = (["fresh", "mid", "late", "tycoon"].includes(q.get("preset") ?? "") ? q.get("preset") : "mid") as MockPreset;
    const view = (q.get("view") ?? "home") as ShopView;
    const hold = q.get("hold") === "1";
    const life = { ...LIFE[preset], ...(q.has("coins") ? { coins: Number(q.get("coins")) || 0 } : {}) };
    useMockShop({
      preset, coins: life.coins, seed: Number(q.get("seed")) || undefined, dropAt: Number(q.get("drop")) || undefined,
      duration: hold ? 3000 : Number(q.get("dur")) || undefined, patienceX: hold ? 400 : 1, shut: q.get("shut") === "1", answerIndex: 2, tagX: Number(q.get("tagx")) || undefined,
      cast: (q.get("cast")?.split(",").filter(Boolean) as CastRole[] | undefined) ?? undefined, grand: q.has("grand") ? q.get("grand") === "1" : undefined,
      tokens: q.has("tokens") ? Number(q.get("tokens")) : undefined, spent: q.get("spent") === "1", cheered: q.get("cheered") === "1",
      bare: q.get("bare") === "1", pack: q.get("pack") === "1", thin: q.get("thin") === "1", restock: q.get("restock") === "1",
    });
    const state = fixtureState({ player: { coins: life.coins, renown: life.renown, shop_name: "The Woolly Ledger", portrait: "avatars/a07" }, world: { day: life.day } } as any);
    (state.player as any).rank = undefined;
    useGame.setState({
      wid: FIXTURE_WID, status: "ready", offline: true, state,
      signals: { ...fixtureSignals, ...(q.get("wars") === "1" ? { wars: WARS_ON as any } : {}), loadedAt: Date.now() }, place: "shop", from: null, crierSeenDay: 22, moments: [],
      refresh: async () => useGame.getState().state,
      refreshSignals: async () => {},
      checkDawn: async () => false,
    });
    const Screen = view === "reveal" && q.get("void") === "1"
      ? () => <Reveal data={{ ...fixtureReveal(), customers: [], curves: {}, question: null, revenue: 0, units: 0, walked: 0, stars: 0, tips: 0, renown: 0, grand_opening: true, void: true }} sessionId="fixture-void"
                      next={{ rush: { available: true, used_today: 0, limit: 2, open_session_id: null, last: null, free_left: 2, needs_token: false, tokens: null, grand_opening: true, encore: false, regulars: [] }, stocked: true }}
                      onAgain={() => { location.search = `?preset=mid&view=rush&grand=1`; }} onHome={() => { location.search = `?preset=${preset}`; }} onDress={() => {}} />
      : view === "reveal" && q.get("fixture") === "1"
      ? () => <Reveal data={fixtureReveal()} sessionId="fixture-rush" onHome={() => { location.search = `?preset=${preset}`; }} onDress={() => { location.search = `?preset=${preset}&view=dress`; }} />
      : () => <Shop initial={view} preflight={q.get("pre") === "1"} crateLook={q.get("crate") === "1"} />;
    setViews({ ...Object.fromEntries(PLACES.map((p) => [p.id, () => null])), shop: Screen } as any);
  }, []);
  if (!views) return null;
  return <><GameShell me={ME} onLeave={() => { location.href = "/?lab"; }} views={views} /><FxLayer /></>;
}

const SHOTS: { label: string; q: string }[] = [
  { label: "Home, a first morning (bare shelves)", q: "preset=fresh" },
  { label: "Home, mid-course", q: "preset=mid" },
  { label: "Home, a Merchant's grand front", q: "preset=late" },
  { label: "Home, a Magnate with every spot dressed", q: "preset=tycoon" },
  { label: "Home, shut for today (no bells: where do they come from?)", q: "preset=mid&shut=1" },
  { label: "Stock and price", q: "preset=mid&view=stock" },
  { label: "Before the bell, all in order", q: "preset=mid&pre=1" },
  { label: "Before the bell, a tag at double the market", q: "preset=mid&pre=1&tagx=2" },
  { label: "The rush (play it)", q: "preset=mid&view=rush" },
  { label: "The rush, late game, held still", q: "preset=late&view=rush&hold=1" },
  { label: "The rush, too dear: match the going price", q: "preset=mid&view=rush&hold=1&tagx=2" },
  { label: "The rush, the last ten seconds", q: "preset=mid&view=rush&dur=14" },
  { label: "The rush, a dropped line on the 2nd action", q: "preset=mid&view=rush&drop=2" },
  { label: "The reveal: asks, pairs, the Market compared, the street remembers", q: "preset=mid&view=reveal" },
  { label: "The reveal, late game, two goods", q: "preset=late&view=reveal&fixture=1" },
  { label: "Dress the shop, nothing owned", q: "preset=fresh&view=dress" },
  { label: "Dress the shop: the price ladder, mid-course", q: "preset=mid&view=dress" },
  { label: "Dress the shop, every hook full: the top rank and prestige", q: "preset=tycoon&view=dress" },
  { label: "Shop Row: a stamp to give", q: "preset=mid&view=row" },
  { label: "Home: bare shelves, goods in the pack (stock first, the crate second)", q: "preset=mid&bare=1&pack=1" },
  { label: "Home: the look-over before a crate is taken", q: "preset=mid&bare=1&crate=1" },
  { label: "Home: shut with an empty rope, the errands lead to a bell", q: "preset=mid&shut=1&tokens=0" },
  { label: "Home: nearly bare shelves, the bell asks first", q: "preset=mid&thin=1" },
  { label: "Home: the landlord's cut tonight (late game, a share of takings)", q: "preset=late" },
  { label: "Dress: opened on the lease", q: "preset=late&view=dress&lease=1" },
  // stage 4: a decision on every customer, pacing, money that matters, cheers
  { label: "S4 home: the grand opening is next", q: "preset=mid&grand=1" },
  { label: "S4 home: free rush spent, a bell token opens it again", q: "preset=mid&spent=1&tokens=2" },
  { label: "S4 rush: the grand opening, Pip at your elbow", q: "preset=mid&view=rush&hold=1&grand=1" },
  { label: "S4 rush: room in the purse (ring, ask, push your luck)", q: "preset=mid&view=rush&hold=1&cast=plenty,tight,touchy,deep" },
  { label: "S4 rush: a tight purse, counting coins", q: "preset=mid&view=rush&hold=1&cast=tight,plenty" },
  { label: "S4 rush: a prickly one (a failed ask walks)", q: "preset=mid&view=rush&hold=1&cast=touchy,plenty" },
  { label: "S4 rush: two for a little less", q: "preset=mid&view=rush&hold=1&cast=pair,upsell" },
  { label: "S4 rush: an old friend comes back", q: "preset=mid&view=rush&hold=1&cast=fond,warm" },
  { label: "S4 rush: a wary regular", q: "preset=mid&view=rush&hold=1&cast=wary,fond" },
  { label: "S4 rush: nothing to read", q: "preset=mid&view=rush&hold=1&cast=blank,deep" },
  { label: "S4 rush: a haggle with a tell", q: "preset=mid&view=rush&hold=1&cast=offer,rival" },
  { label: "S4 rush: counter pieces and a deep purse (late game)", q: "preset=late&view=rush&hold=1&cast=deep" },
  { label: "S4 dress: a fuller purse (showpieces in reach)", q: "preset=mid&view=dress&coins=2600" },
  { label: "S4 Shop Row: today's stamp given", q: "preset=mid&view=row&cheered=1" },
  // stage 5: things to want, honest clocks, the Wars at the counter
  { label: "S5 dress: grades on every piece, a spot for coppers, the lease compared (a rich shop)", q: "preset=tycoon&view=dress&coins=9315" },
  { label: "S5 dress: mid-course, a first grade within reach", q: "preset=mid&view=dress&coins=1400" },
  { label: "S5 home: bare shelves, a bell token and a supplier's crate", q: "preset=mid&bare=1&tokens=2" },
  { label: "S5 rush: a crate on consignment", q: "preset=mid&view=rush&hold=1&bare=1&tokens=2" },
  { label: "Final rush: too dear, a lower price for that one customer (the tag stays put)", q: "preset=mid&view=rush&hold=1&tagx=2" },
  { label: "Final reveal: the shelf plan before ringing again (fetch from the back, keep the tag or try the sweet spot)", q: "preset=late&view=reveal" },
  { label: "Final reveal: a grand opening, then the encore on a full shelf (play it through)", q: "preset=mid&grand=1&view=rush&dur=20" },
  { label: "Final stock sheet: opening-day tag advice (fresh shop)", q: "preset=fresh" },
  { label: "S5 rush: the grand opening, clock stopped while Pip coaches", q: "preset=mid&view=rush&grand=1" },
  { label: "S5 rush: the Wars are on (stars fly to the house crest)", q: "preset=late&view=rush&hold=1&wars=1&cast=plenty,plenty,plenty,plenty" },
  { label: "S5 home: the Wars are on, Ring the Bells day", q: "preset=late&wars=1" },
  { label: "S5 reveal: the read of the room, the kit at work, who was still outside", q: "preset=late&view=reveal" },
  { label: "S5 reveal: a grand opening nobody was served at (it does not count)", q: "preset=mid&view=reveal&void=1" },
  { label: "S5 Shop Row: gilt trims and a First Patron's plaque", q: "preset=mid&view=row" },
  { label: "Numbers: Stock like last time (the last rush's shelves at today's tags, what is short said plainly)", q: "preset=mid&restock=1" },
];

/** A gallery block for Lab.tsx: phone-sized frames of each state. */
export function ShopLabSection() {
  return (
    <div className="a2-lab__frames">
      {SHOTS.map((s) => (
        <figure key={s.label} className="a2-lab__frame">
          <div style={{ width: 390 * 0.8, height: 844 * 0.8 }}>
            <iframe src={`${SHOP_LAB_URL}?${s.q}`} title={s.label} width={390} height={844} loading="lazy" style={{ transform: "scale(.8)", transformOrigin: "0 0", border: 0 }} />
          </div>
          <figcaption><Eyebrow>{s.label}</Eyebrow> <a href={`${SHOP_LAB_URL}?${s.q}`} target="_blank" rel="noreferrer">open</a></figcaption>
        </figure>
      ))}
    </div>
  );
}

/** The name my NOTES entry used. */
export const ShopLab = ShopLabSection;
