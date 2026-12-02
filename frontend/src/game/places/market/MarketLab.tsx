/* Market Square in the Lab: the board and the lanes at every stage of a
   course, on a pretend market that really deals (fixtures.ts), so the ruler,
   the big button, stalls, signs and Crown decrees can all be played with no
   backend. The town keeps trading by itself while you watch.

     /src/game/places/market/lab.html?scenario=late&good=bread&side=sell    one full-page harness
     <MarketLabSection />                                                    the gallery block (drop into Lab.tsx)

   scenario: fresh | mid | late | thin | rains (the morning a drought ended; shelf=0 drops the shop tag) | spike (bread falls in a drought) | capped | shortage (the lesson day: buyers queued at a bread cap)     good: any good id (omit for the board)     side: sell | buy
   view=curves opens on the staircase      alive=0 freezes the town (steady screenshots)      tight=N: a purse of exactly N from the cheapest stalls of good
   beat=mysale | undercut | outbid | sellout | jump (&at=ms) stages that moment      click=<sel>|<sel> taps in turn */
import React, { useEffect, useState } from "react";
import type { Me } from "../../../api";
import { FxLayer } from "../../../juice";
import { Eyebrow } from "../../../ui";
import { FIXTURE_WID, fixtureSignals, fixtureState } from "../../fixtures";
import { GameShell, useA2Ground } from "../../Game";
import { PLACES } from "../../places";
import { useGame } from "../../store";
import { primeLane, setMarketSource } from "./data";
import { makeMockMarket, MARKET_BEATS, MARKET_SCENARIOS, MarketBeat, MarketScenario, MOCK_GOODS } from "./fixtures";
import { Market } from "./index";
import "../../../styles/base.css";
import "../../game.css";

const ME: Me = { user_id: "fixture-user", email: "maya@agora-u.edu", display_name: "Maya Okafor", is_instructor: false, is_admin: false, worlds: [] };
const VIEWS = { ...Object.fromEntries(PLACES.map((p) => [p.id, () => null])), market: Market } as unknown as React.ComponentProps<typeof GameShell>["views"];

export const MARKET_LAB_URL = "/src/game/places/market/lab.html";

/** The shell standing in the market, on one of the pretend towns. */
export function MarketLabPage() {
  const [ready, setReady] = useState(false);
  useA2Ground(true);
  useEffect(() => {
    const q = new URLSearchParams(location.search);
    const sc = ((q.get("scenario") ?? "") in MARKET_SCENARIOS ? q.get("scenario") : "mid") as MarketScenario;
    const side = q.get("side");
    const base = fixtureState();
    const mock = makeMockMarket(sc, {
      alive: q.get("alive") !== "0",
      // ?tight=3: a purse of exactly what 3 from the cheapest stalls of ?good cost (less than 3 x the dearest of them)
      tight: q.get("tight") && q.get("good") ? { good: q.get("good")!, qty: Number(q.get("tight")) || 2 } : undefined,
      onPurse: (coins, inventory, open_orders) => {
        const s = useGame.getState().state;
        if (s) useGame.setState({ state: { ...s, player: { ...s.player, coins }, inventory, open_orders } });
      },
    });
    setMarketSource(mock);
    // "rains": this device watched the drought, and this morning it is gone (weather.ts keeps that memory)
    try {
      if (sc === "rains") {
        localStorage.setItem(`a2_mk_spells_${FIXTURE_WID}`, JSON.stringify({ "drought|grain": { seen: mock.setup.day - 1, until: mock.setup.day - 1 } }));
        localStorage.removeItem(`a2_mk_overseen_${FIXTURE_WID}`);
      } else localStorage.removeItem(`a2_mk_spells_${FIXTURE_WID}`);
    } catch { /* private window */ }
    // ?stand=14&from=ring: the Auction Ring's "leave my price" (the price rides in the address, as the store writes it)
    const stand = Number(q.get("stand")) || undefined;
    primeLane(q.get("good"), side === "buy" || side === "sell" ? side : undefined, q.get("view") === "curves", stand ? { price: stand, qty: Number(q.get("qty")) || undefined, from: "ring" } : undefined);
    useGame.setState({
      wid: FIXTURE_WID, status: "ready", offline: true,
      state: {
        ...base,
        world: { ...base.world, week: mock.setup.week, day: mock.setup.day, conditions: [], headline: null },
        player: { ...base.player, coins: mock.coins() },
        inventory: mock.held(), open_orders: mock.orders(),
        goods: MOCK_GOODS.map((g) => ({ id: g.id, name: g.name, tier: g.tier, gatherable: g.tier === "raw", license_required: !!g.licence, aptitude: false })),
        badges: q.get("cart") === "1" ? { ...(base.badges ?? {}), ring_cart_open: true } : base.badges,
        licenses: mock.setup.licensed ? MOCK_GOODS.filter((g) => g.licence).map((g) => g.id) : [],
      } as typeof base,
      signals: {
        ...fixtureSignals, loadedAt: Date.now(),
        shop: sc === "rains" && q.get("shelf") !== "0"
          ? { ...(fixtureSignals.shop ?? { listings: 1, stocked: 1, soldYesterday: 0 }), shelves: [{ good: "bread", name: "Bread", qty: 6, price: 343, going: 171 }] }
          : fixtureSignals.shop,
      }, place: "market", from: null, crierSeenDay: mock.setup.day, moments: [],
      refresh: async () => useGame.getState().state,
      refreshSignals: async () => {},
      checkDawn: async () => false,
    });
    // ?beat=undercut (also mysale, outbid, sellout, jump) stages that moment a few seconds in; __mk lets a test fire more
    (window as unknown as { __mk?: unknown }).__mk = mock;
    // ?click=<selector>|<selector> taps those in turn once the screen is up (the gallery's posed states)
    const clicks = (q.get("click") ?? "").split("|").filter(Boolean);
    const tc = clicks.map((sel, i) => window.setTimeout(() => { document.querySelector<HTMLElement>(sel)?.click(); }, 1400 + i * 450));
    const beat = q.get("beat") as MarketBeat | null;
    const t = beat && MARKET_BEATS.includes(beat) ? window.setTimeout(() => { mock.nudge(beat, q.get("good") ?? undefined); }, Number(q.get("at") ?? 2500)) : 0;
    setReady(true);
    return () => { window.clearTimeout(t); tc.forEach((x) => window.clearTimeout(x)); mock.stop(); setMarketSource(null); };
  }, []);
  if (!ready) return null;
  return <><GameShell me={ME} onLeave={() => { location.href = "/?lab"; }} views={VIEWS} pip={null} /><FxLayer /></>;
}

const SHOTS: { label: string; q: string }[] = [
  { label: "Board: hot today, your stalls and signs", q: "scenario=mid" },
  { label: "Board, a first morning", q: "scenario=fresh" },
  { label: "Board, late game", q: "scenario=late" },
  { label: "The morning the drought ended", q: "scenario=rains" },
  { label: "First sale: one tap sells", q: "scenario=fresh&good=wool" },
  { label: "Point at a buyer: sell to them and everyone keener", q: "scenario=mid&good=bread&click=.a2-who--buyer:nth-child(3) .a2-who__in" },
  { label: "A purse that covers the walked cost exactly: the button's total is what you pay", q: "scenario=mid&good=flour&side=buy&alive=0&tight=3&click=.a2-mdk__qb:last-child|.a2-mdk__qb:last-child" },
  { label: "Point at a stall: buy from here", q: "scenario=mid&good=garments&side=buy&click=.a2-who--stall:nth-child(2) .a2-who__in" },
  { label: "The ruler, and where your stall would stand", q: "scenario=mid&good=flour&side=sell&click=.a2-mdk__price|.a2-mdk__nb:last-child|.a2-mdk__nb:last-child|.a2-mdk__nb:last-child|.a2-mdk__nb:last-child" },
  { label: "A deal: step up, goods cross, coins arc", q: "scenario=mid&good=bread&alive=0&click=.a2-who--buyer:nth-child(3) .a2-who__in|.a2-cta" },
  { label: "Your stall sells while you watch", q: "scenario=mid&good=bread&alive=0&beat=mysale" },
  { label: "You were undercut", q: "scenario=mid&good=bread&alive=0&beat=undercut&at=500" },
  { label: "Your sign was outbid", q: "scenario=mid&good=wool&side=buy&alive=0&beat=outbid&at=500" },
  { label: "The front stall sells out", q: "scenario=mid&good=bread&alive=0&beat=sellout" },
  { label: "Your own stall: tap it, or drag its tag", q: "scenario=late&good=tools&click=.a2-who.is-mine .a2-who__in" },
  { label: "A cart of yours is on the clock", q: "scenario=mid&alive=0&cart=1" },
  { label: "Leave my price: a sign for bread from the Ring", q: "scenario=mid&good=flour&side=buy&stand=88&qty=3&cart=1&alive=0" },
  { label: "Leave my price: a stall for wool from the Ring", q: "scenario=mid&good=wool&side=sell&stand=11&qty=6&alive=0" },
  { label: "See the curves", q: "scenario=mid&good=bread&view=curves" },
  { label: "Board: Drought, yet falling (bread), and the figures named", q: "scenario=spike&alive=0" },
  { label: "Lane: a tag the price defies, and Pip's why", q: "scenario=spike&good=bread&alive=0" },
  { label: "Pip's why, opened", q: "scenario=spike&good=bread&alive=0&click=.a2-against" },
  { label: "A price cap on bread", q: "scenario=late&good=bread" },
  { label: "Board: bread capped the morning after a drought spike (no \"yet falling\")", q: "scenario=capped&alive=0" },
  { label: "Lane: held down by the Crown, one loaf at the cap (too few for a shortage strip)", q: "scenario=capped&good=bread&alive=0" },
  { label: "Shortage by nightfall: buyers queued at the cap, none for sale", q: "scenario=shortage&good=bread&alive=0&side=buy" },
  { label: "Shortage by nightfall: the curves shade the gap at the cap", q: "scenario=shortage&good=bread&alive=0&side=buy&view=curves" },
  { label: "Shortage by nightfall: wanted against offered, and Pip's why", q: "scenario=shortage&good=bread&alive=0&side=buy&click=.a2-against" },
  { label: "Held down by the Crown: Pip names the shortage", q: "scenario=capped&good=bread&alive=0&click=.a2-against" },
  { label: "Taxed tools, two stalls open", q: "scenario=late&good=tools" },
  { label: "Glowdye needs a Crown licence", q: "scenario=late&good=glowdye&side=sell" },
  { label: "A price floor on grain", q: "scenario=late&good=grain&side=buy" },
  { label: "No stalls at all", q: "scenario=thin&good=bread" },
  { label: "Nobody buying", q: "scenario=thin&good=garments" },
];

/** A gallery block for Lab.tsx: phone-sized frames of each state. */
export function MarketLabSection() {
  return (
    <div className="a2-lab__frames">
      {SHOTS.map((s) => (
        <figure key={s.q} className="a2-lab__frame">
          <div style={{ width: 390 * 0.8, height: 844 * 0.8 }}>
            <iframe src={`${MARKET_LAB_URL}?${s.q}`} title={s.label} width={390} height={844} loading="lazy" style={{ transform: "scale(.8)" }} />
          </div>
          <figcaption><Eyebrow>{s.label}</Eyebrow> <a href={`${MARKET_LAB_URL}?${s.q}`} target="_blank" rel="noreferrer">open</a></figcaption>
        </figure>
      ))}
    </div>
  );
}
