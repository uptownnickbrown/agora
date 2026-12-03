/* The Lab: /?lab. A fixture-driven gallery of the whole presentation system,
   with no login and no API.

     /?lab                                   the gallery
     /?lab=shell                             the real game shell on fixtures
       &variant=night                        ...in one of the eight repaints
       &place=market                         ...standing in a place
       &hud=2                                ...as one of fixtureHudStates
       &dev=1                                ...with the playtest drawer available
       &moment=dawn                          ...with a moment on stage (any key of fixtureMoments)
       &arrival=gate                         ...mid cold open (gate face wagon guide cheer end; &late=1: the Market
                                               lesson as it runs after the grand opening)

   The gallery shows the shell inside iframes, because an iframe has its own
   viewport: the phone frame really is 390 wide, so every media query and
   every hook behaves exactly as it does on a phone. */
import React, { useEffect, useMemo, useState } from "react";
import { AnimatePresence } from "motion/react";
import type { Me } from "../../api";
import { fx, FxLayer, haptic, HapticName, RollNumber, sfx, SfxName, useMuted } from "../../juice";
import {
  Art, Badge, Btn, Chip, Coin, Empty, Eyebrow, Field, GoodIcon, Icon, IconBtn, Loading, Meter, Paper, Plaque,
  Portrait, Price, PriceTag, Seg, Sheet, Stepper, Tag,
} from "../../ui";
import {
  FIXTURE_WID, fixtureEvents, fixtureHudStates, fixtureMoments, fixtureSignals, fixtureState,
} from "../fixtures";
import { GameShell, useA2Ground } from "../Game";
import { isVariant, portraitUrl, RANKS } from "../model";
import { MomentView } from "../moments/MomentStage";
import { projectFunded, projectLit, projectMatch, projectNew, projectOpen, stage4Moments, state4, warsActive, warsOver, warsSoon } from "./stage4";
import { Stage4Section } from "./Stage4Section";
import { patronBrief, patronFirst, stage5Moments } from "./stage5";
import { Stage5Section } from "./Stage5Section";
import { MAP_PLACES, PlaceId, PLACES, resolvePlace, TOWN_VARIANTS, TownVariant } from "../places";
import { PlaceScene } from "../places/PlaceScene";
import { parseHash, useGame } from "../store";
import { TownMap } from "../town/TownMap";
import type { Moment } from "../types";
import { Frame, shellUrl } from "./frames";
import { ArrivalSection } from "./ArrivalSection";
import { MomentsSection } from "./MomentsSection";
import { arrival, useArrival } from "../arrival/flow";
import { pipSay } from "../pip/perch";
import { REPAINT_LINES } from "../town/TownView";
// The place Labs are their own pages (lab.html, dev server only); the gallery
// frames them, loaded lazily so the Lab chunk stays small.
const MarketLabSection = React.lazy(() => import("../places/market/MarketLab").then((m) => ({ default: m.MarketLabSection })));
const WorkshopLabSection = React.lazy(() => import("../places/workshop/WorkshopLab").then((m) => ({ default: m.WorkshopLabSection })));
const ShopLabSection = React.lazy(() => import("../places/shop/ShopLab").then((m) => ({ default: m.ShopLabSection })));
const RoostLabSection = React.lazy(() => import("../places/roost/RoostLab").then((m) => ({ default: m.RoostLabSection })));
const CrierLabSection = React.lazy(() => import("../places/crier/CrierLab").then((m) => ({ default: m.CrierLabSection })));
const DocksLabSection = React.lazy(() => import("../places/docks/DocksLab").then((m) => ({ default: m.DocksLabSection })));
const GuildLabSection = React.lazy(() => import("../places/guild/GuildLab").then((m) => ({ default: m.GuildLabSection })));
const RingLabSection = React.lazy(() => import("../places/ring/RingLab").then((m) => ({ default: m.RingLabSection })));
const CaravanLabSection = React.lazy(() => import("../places/caravan/CaravanLab").then((m) => ({ default: m.CaravanLabSection })));
import "../../styles/base.css";
import "../game.css";
import "./lab.css";

const cap = (s: string) => s[0].toUpperCase() + s.slice(1);

/* ───────── the shell on fixtures ───────── */

const LAB_ME: Me = {
  user_id: "fixture-user", email: "maya@agora-u.edu", display_name: "Maya Okafor",
  is_instructor: false, is_admin: false, worlds: [],
};

function LabPlace({ place }: { place: Exclude<PlaceId, "town"> }) {
  const go = useGame((s) => s.go);
  return (
    <PlaceScene place={place} narrow>
      <Paper>
        <Eyebrow>Scene wrapper</Eyebrow>
        <p className="a2-body" style={{ margin: "6px 0 12px" }}>
          The painted band, the title and the way back come from <code>PlaceScene</code>. Everything under the band
          is the place's own screen, scrolling inside the stage between the two rails.
        </p>
        <Btn variant="gold" onClick={() => go("town")}>Back to town</Btn>
      </Paper>
      {[0, 1, 2].map((i) => (
        <Paper key={i} tone={i === 1 ? "solid" : "card"}>
          <div className="a2-row">
            <GoodIcon good={["bread", "garments", "fish"][i]} size={40} />
            <div className="a2-grow">
              <b>{["Bread", "Garments", "Fish"][i]}</b>
              <p className="a2-small">A sample row, to show the content column and its rhythm.</p>
            </div>
            <Price value={[139, 251, 46][i]} />
          </div>
        </Paper>
      ))}
    </PlaceScene>
  );
}

const LAB_VIEWS = Object.fromEntries(
  PLACES.map((p) => [p.id, () => <LabPlace place={p.id as Exclude<PlaceId, "town">} />]),
) as unknown as React.ComponentProps<typeof GameShell>["views"];

function LabPip() {
  const open = useGame((s) => s.pip.open);
  const close = useGame((s) => s.closePip);
  return (
    <Sheet open={open} onClose={close} title="Professor Pip" sub="His perch is the fifth slot of the nav."
           icon={<Art src="/assets/pip/pip_idle.png" style={{ width: 44, height: 44 }} />}>
      <Empty art="/assets/pip/pip_talking.png" title="Pip only talks in a real world">
        In the game this sheet holds his chat and checks. He never opens on his own.
      </Empty>
    </Sheet>
  );
}

/** Every moment the Lab can stage: the shared fixtures plus stage 4's (lab/stage4.ts). */
const ALL_MOMENTS: Record<string, Moment> = { ...fixtureMoments, ...stage4Moments, ...stage5Moments };

function LabShell({ q }: { q: URLSearchParams }) {
  const [ready, setReady] = useState(false);
  useA2Ground(true);
  useEffect(() => {
    const base = q.get("s4") ? state4() : fixtureHudStates[Number(q.get("hud")) || 0]?.state ?? fixtureState();
    const finale = q.get("finale"), proj = q.get("project");
    const wars = finale === "active" ? warsActive : finale === "over" ? warsOver : finale === "soon" ? warsSoon : null;
    const project = proj === "open" ? projectOpen : proj === "funded" ? projectFunded : proj === "lit" ? projectLit : proj === "new" ? projectNew : proj === "match" ? projectMatch : null;
    const state0 = q.get("dev") || q.get("demo") ? { ...base, world: { ...base.world, dev: !!q.get("dev"), demo: !!q.get("demo") } } : base;
    // Stage 5: a plaque on the Patrons' Wall (`patron=mine|first`).
    const pat = q.get("patron");
    const state = pat ? { ...state0, player: { ...state0.player, patron: pat === "first" ? patronFirst : patronBrief } } : state0;
    const variant = q.get("variant");
    const stage = (key: string) => {
      const m = ALL_MOMENTS[key];
      if (m) useGame.getState().pushMoment({ ...m, key: `lab:${key}:${Date.now()}` });
    };
    useGame.setState({
      wid: FIXTURE_WID, status: "ready", offline: true, state, signals: { ...fixtureSignals, loadedAt: Date.now(), wars, project },
      place: resolvePlace(q.get("place")), from: null, crierSeenDay: 22, moments: [],
      devVariant: isVariant(variant) ? variant : null,
      // No server here: the reads resolve to the fixtures they already hold.
      refresh: async () => useGame.getState().state,
      refreshSignals: async () => {},
      checkDawn: async () => { stage("dawn"); return true; },
    });
    const moment = q.get("moment");
    if (moment) stage(moment);
    const perch = q.get("perch");
    if (perch) window.setTimeout(() => pipSay(perch as any, { good: "wool", rank: "Trader", n: 31, line: REPAINT_LINES[variant ?? ""] }, { force: true }), 800);
    const arr = q.get("arrival");
    if (arr) {
      arrival().start(arr as any, { rehearsal: true, late: q.get("late") === "1" });
      if (arr === "cheer" || arr === "end") useArrival.setState({ sale: { coins: 148, good: "wool", qty: 3 } });
    }
    const onPop = () => {
      const s = useGame.getState();
      const place = resolvePlace(parseHash().view);
      if (place !== s.place) useGame.setState({ from: s.place, place });
    };
    window.addEventListener("popstate", onPop);
    setReady(true);
    return () => window.removeEventListener("popstate", onPop);
  }, [q]);
  if (!ready) return null;
  return <GameShell me={LAB_ME} onLeave={() => { location.href = "/?lab"; }} views={LAB_VIEWS} pip={<LabPip />} />;
}

/* ───────── gallery pieces ───────── */

function Section({ id, title, lede, children }: { id: string; title: string; lede?: string; children: React.ReactNode }) {
  return (
    <section className="a2-lab__sec" id={id}>
      <header>
        <h2 className="a2-h">{title}</h2>
        {lede && <p className="a2-small">{lede}</p>}
      </header>
      {children}
    </section>
  );
}

function Spec({ label, wide, children }: { label: string; wide?: boolean; children: React.ReactNode }) {
  return (
    <div className={wide ? "a2-lab__spec a2-lab__spec--wide" : "a2-lab__spec"}>
      <Eyebrow>{label}</Eyebrow>
      <div className="a2-lab__specbody">{children}</div>
    </div>
  );
}

/* ───────── sections ───────── */

function Atoms() {
  const [qty, setQty] = useState(3);
  const [price, setPrice] = useState(149);
  const [seg, setSeg] = useState<"sell" | "buy">("sell");
  const [chip, setChip] = useState("all");
  const [sheet, setSheet] = useState(false);
  const [busy, setBusy] = useState(false);
  return (
    <div className="a2-lab__grid">
      <Spec label="Btn: the gold primary, lg / md / sm" wide>
        <Btn variant="gold" size="lg" shine>Open the shop</Btn>
        <Btn variant="gold">Sell 2 now</Btn>
        <Btn variant="gold" size="sm">Collect</Btn>
        <Btn variant="gold" disabled>Sold out</Btn>
        <Btn variant="gold" busy={busy} onClick={() => { setBusy(true); window.setTimeout(() => setBusy(false), 1400); }}>Tap for busy</Btn>
      </Spec>
      <Spec label="Btn: the other variants" wide>
        <Btn>Paper</Btn>
        <Btn variant="sage">Sage</Btn>
        <Btn variant="terra">Terra</Btn>
        <Btn variant="forest">Forest</Btn>
        <Btn variant="wood">Wood</Btn>
        <Btn variant="ghost">Ghost</Btn>
        <Btn icon={<Coin size={18} />}>With an icon</Btn>
        <Btn size="sm" icon={<Icon.refresh size={16} />}>Small</Btn>
      </Spec>
      <Spec label="Btn block">
        <Btn variant="gold" size="lg" block>Start the day</Btn>
        <Btn block>Not now</Btn>
      </Spec>
      <Spec label="IconBtn">
        <IconBtn label="Back" icon={<Icon.back />} />
        <IconBtn label="Close" icon={<Icon.close />} />
        <IconBtn label="Help" icon={<Icon.help />} size="sm" />
        <span className="a2-lab__felt"><IconBtn dark label="Menu" icon={<Icon.menu />} /><IconBtn dark label="Sound" icon={<Icon.soundOn />} /></span>
      </Spec>
      <Spec label="Stepper">
        <Stepper value={qty} onChange={setQty} min={1} max={12} label="Quantity" />
        <Stepper value={price} onChange={setPrice} min={1} max={999} coin label="Price" />
        <Stepper value={qty} onChange={setQty} min={1} max={12} size="sm" label="Quantity, small" />
      </Spec>
      <Spec label="Seg and Chip">
        <Seg value={seg} onChange={setSeg} options={[{ id: "sell", label: "I'm selling" }, { id: "buy", label: "I'm buying", count: 2 }]} />
        <div className="a2-row" style={{ flexWrap: "wrap" }}>
          {["all", "food", "cloth"].map((c) => <Chip key={c} on={chip === c} onClick={() => setChip(c)}>{cap(c)}</Chip>)}
          <Chip icon={<GoodIcon good="bread" size={18} />} count={4}>Bread</Chip>
        </div>
      </Spec>
      <Spec label="Tag, Badge, Plaque, Eyebrow">
        <div className="a2-row" style={{ flexWrap: "wrap" }}>
          <Tag>Plain</Tag><Tag tone="gold">+15 renown</Tag><Tag tone="sage">In your pack</Tag>
          <Tag tone="terra">Scarce</Tag><Tag tone="forest">Open</Tag><Tag tone="rose">Festival</Tag>
        </div>
        <div className="a2-row" style={{ gap: 14 }}>
          <Badge count={3} /><Badge count={12} tone="gold" /><Badge tone="forest" count={1} /><Badge />
        </div>
        <div className="a2-row" style={{ flexWrap: "wrap" }}>
          <Plaque>Market</Plaque><Plaque tone="paper">The Crier</Plaque><Plaque tone="forest">Guild Hall</Plaque><Plaque size="lg">Your Shop</Plaque>
        </div>
      </Spec>
      <Spec label="Price and PriceTag">
        <div className="a2-row" style={{ gap: 16, alignItems: "baseline" }}>
          <span className="a2-hero"><Price value={1284} /></span>
          <Price value={149} /><Price value={9} tone="up">&nbsp;up</Price><Price value={8} tone="down">&nbsp;down</Price>
        </div>
        <div className="a2-row" style={{ gap: 20, padding: "6px 4px" }}>
          <PriceTag value={96} size="sm" /><PriceTag value={149} /><PriceTag value={248} size="lg" tilt={4} />
        </div>
      </Spec>
      <Spec label="Meter">
        <Meter value={0.28} tone="gold" size="lg" label="Rank progress" />
        <Meter value={26} max={40} tone="forest" label="Effort" />
        <Meter value={0.7} tone="terra" label="Patience" />
        <Meter value={0.15} tone="rose" label="Time left" />
      </Spec>
      <Spec label="Portrait: painted, wax seal, rank ring">
        <div className="a2-row" style={{ gap: 12, flexWrap: "wrap" }}>
          <Portrait name="Maya Okafor" src={portraitUrl("avatars/a07")} size={64} ring={0.28} />
          <Portrait name="Diego Santos" src={portraitUrl("avatars/a03")} size={48} />
          <Portrait name="Aisha Bello" src={portraitUrl("avatars/a02")} size={40} badge="II" />
          <Portrait name="Jonah Whitfield" size={48} ring={0.8} />
          <Portrait name="Priya Raman" size={40} />
          <Portrait name="Old Tam" size={32} />
        </div>
      </Spec>
      <Spec label="GoodIcon and Coin">
        <div className="a2-row" style={{ flexWrap: "wrap", gap: 10 }}>
          {["grain", "wool", "wood", "fish", "herbs", "ore", "flour", "lumber", "cloth", "bread", "garments", "tools"].map((g) => <GoodIcon key={g} good={g} size={36} />)}
          <Coin size={30} /><Coin />
        </div>
      </Spec>
      <Spec label="Rank emblems">
        <div className="a2-row" style={{ flexWrap: "wrap", gap: 10 }}>
          {RANKS.map((r) => (
            <span key={r.id} className="a2-lab__rank">
              <Art src={`/assets/rank/${r.id}.webp`} fallback={null} />
              <small>{r.name}</small>
            </span>
          ))}
        </div>
      </Spec>
      <Spec label="Paper: card, solid, gold, forest, sunk" wide>
        <div className="a2-lab__papers">
          <Paper><b>Card</b><p className="a2-small">The default surface for information.</p></Paper>
          <Paper tone="solid"><b>Solid</b><p className="a2-small">Opaque, for cards over a painting.</p></Paper>
          <Paper tone="gold"><b>Gold</b><p className="a2-small">A reward or the thing to do next.</p></Paper>
          <Paper tone="forest"><b>Forest</b><p className="a2-small" style={{ color: "inherit", opacity: .8 }}>Felt, for rails and night.</p></Paper>
          <Paper tone="sunk"><b>Sunk</b><p className="a2-small">A well for inputs and tallies.</p></Paper>
          <Paper onClick={() => fx.burst({ at: "purse" })}><b>Pressable</b><p className="a2-small">Pass onClick and it presses.</p></Paper>
        </div>
      </Spec>
      <Spec label="Sheet, Field, Loading, Empty">
        <Btn onClick={() => setSheet(true)}>Open a sheet</Btn>
        <Field label="Shop name" placeholder="The Woolly Ledger" />
        <Loading label="Counting the till" />
      </Spec>
      <Spec label="Empty">
        <Empty title="Nothing on the shelves">Stock something and the passing trade will find it.</Empty>
      </Spec>
      <Sheet open={sheet} onClose={() => setSheet(false)} title="Set your price" sub="A bottom sheet on phones, a dialog on desktop."
             icon={<GoodIcon good="bread" size={40} />}
             footer={<><Btn onClick={() => setSheet(false)}>Not now</Btn><Btn variant="gold" block onClick={() => setSheet(false)}>Tag it at {price}</Btn></>}>
        <div className="a2-col" style={{ alignItems: "center", padding: "8px 0 4px" }}>
          <PriceTag value={price} size="lg" />
          <Stepper value={price} onChange={setPrice} min={1} max={999} coin block label="Price per loaf" />
          <p className="a2-small">The going price is 139. Nine of twelve paid this much yesterday.</p>
        </div>
      </Sheet>
    </div>
  );
}

const SFX_NOTES: Partial<Record<SfxName, string>> = {
  tap: "any small control", press: "gold and large buttons", tick: "steppers, rulers", pop: "toasts, chips",
  coin: "one coin lands", coins: "a purse of them", ching: "a sale rings up", bell: "the shop bell",
  chime: "good news", success: "a task done", star: "renown, a streak star", whoosh: "into a place",
  page: "back to town, next card", thud: "a crate lands", stamp: "a seal, a signature", open: "a chest opens",
  fanfare: "trophies", rankup: "a new rank", dawn: "the dawn report", deny: "cannot do that", sad: "a walk-out",
  plop: "a bobber, a fountain", coo: "Pip",
};

function Juice({ addPurse }: { addPurse: (n: number) => void }) {
  const muted = useMuted();
  const at = (e: React.MouseEvent) => e.currentTarget;
  return (
    <div className="a2-lab__grid">
      <Spec label={`sfx.play(name): ${sfx.names.length} cues${muted ? " (sound is off)" : ""}`} wide>
        {sfx.names.map((n) => (
          <button key={n} type="button" className="a2-lab__cue" onClick={() => sfx.play(n)}>
            <b>{n}</b><span>{SFX_NOTES[n] ?? ""}</span>
          </button>
        ))}
      </Spec>
      <Spec label="fx: coins fly to the purse (top right)" wide>
        <Btn variant="gold" sound={false} onClick={(e) => fx.coins({ from: at(e), amount: 12, onDone: () => addPurse(12) })}>fx.coins +12</Btn>
        <Btn variant="gold" sound={false} onClick={(e) => fx.coins({ from: at(e), amount: 149, onDone: () => addPurse(149) })}>fx.coins +149</Btn>
        <Btn variant="gold" sound={false} onClick={(e) => fx.coins({ from: at(e), amount: 1200, onDone: () => addPurse(1200) })}>fx.coins +1,200</Btn>
        <Btn sound={false} onClick={(e) => fx.fly({ src: "/assets/goods/bread.png", from: at(e), to: "purse", n: 3, size: 34 })}>fx.fly bread</Btn>
        <Btn sound={false} onClick={(e) => { fx.floatText({ at: at(e), text: "−60", tone: "loss", coin: true }); addPurse(-60); }}>spend 60</Btn>
      </Spec>
      <Spec label="fx: bursts and confetti">
        <Btn onClick={(e) => fx.burst({ at: at(e) })}>burst spark</Btn>
        <Btn onClick={(e) => fx.burst({ at: at(e), kind: "dot", n: 16 })}>burst dot</Btn>
        <Btn onClick={(e) => fx.burst({ at: at(e), kind: "confetti", n: 22, dist: 110 })}>burst confetti</Btn>
        <Btn onClick={() => fx.confetti()}>fx.confetti</Btn>
        <Btn onClick={(e) => fx.ring({ at: at(e) })}>fx.ring</Btn>
      </Spec>
      <Spec label="fx: float text, shake, bump">
        <Btn onClick={(e) => fx.floatText({ at: at(e), text: "+149", coin: true })}>gain</Btn>
        <Btn onClick={(e) => fx.floatText({ at: at(e), text: "−18 upkeep", tone: "loss" })}>loss</Btn>
        <Btn onClick={(e) => fx.floatText({ at: at(e), text: "+15 renown", tone: "star" })}>star</Btn>
        <Btn onClick={(e) => fx.floatText({ at: at(e), text: "3rd in line", tone: "note" })}>note</Btn>
        <Btn variant="terra" sound="deny" onClick={() => fx.shake()}>fx.shake</Btn>
        <Btn onClick={() => fx.bump("purse")}>fx.bump purse</Btn>
      </Spec>
      <Spec label="haptic(name): phones with a vibration motor">
        {(["tap", "press", "tick", "success", "heavy", "error", "coin"] as HapticName[]).map((h) => (
          <Btn key={h} size="sm" onClick={() => haptic(h)}>{h}</Btn>
        ))}
      </Spec>
    </div>
  );
}

function Hub() {
  const [variant, setVariant] = useState<TownVariant>("day");
  const [place, setPlace] = useState<PlaceId>("town");
  return (
    <>
      <div className="a2-lab__thumbs">
        {TOWN_VARIANTS.map((v) => (
          <div key={v} role="button" tabIndex={0} aria-pressed={v === variant}
               className={v === variant ? "a2-lab__thumb is-on" : "a2-lab__thumb"}
               onClick={() => setVariant(v)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setVariant(v); } }}>
            <TownMap variant={v} still />
            <span>{cap(v)}</span>
          </div>
        ))}
      </div>
      <div className="a2-row" style={{ flexWrap: "wrap", margin: "14px 0" }}>
        <Chip on={place === "town"} onClick={() => setPlace("town")}>Town</Chip>
        {MAP_PLACES.map((p) => <Chip key={p.id} on={place === p.id} onClick={() => setPlace(p.id)}>{p.short}</Chip>)}
      </div>
      <div className="a2-lab__frames">
        <Frame label="Phone, 390 x 844" w={390} h={844} scale={0.8} src={shellUrl({ variant, place })} />
        <Frame label="Desktop, 1280 x 800" w={1280} h={800} scale={0.62} src={shellUrl({ variant, place })} />
      </div>
    </>
  );
}

function HudStates() {
  return (
    <div className="a2-lab__hud">
      {fixtureHudStates.map((h, i) => (
        <div key={h.label} className="a2-lab__hudrow">
          <Eyebrow>{h.label}</Eyebrow>
          <div className="a2-lab__frames">
            <Frame label="Phone" w={390} h={60} src={shellUrl({ hud: i, variant: "day", dev: h.state.world.dev ? 1 : null })} />
            <Frame label="Desktop" w={1280} h={64} scale={0.62} src={shellUrl({ hud: i, variant: "day", dev: h.state.world.dev ? 1 : null })} />
          </div>
        </div>
      ))}
    </div>
  );
}

const MOMENT_CARDS: { key: string; title: string; note: string; art?: string }[] = [
  { key: "dawnPage", title: "Dawn, the morning page", note: "From the third morning on: one page with the till, standing, yesterday's call, stalls, movers, works, news and where to start.", art: "/assets/town/day_sm.webp" },
  { key: "dawn", title: "Dawn, card by card", note: "The first two mornings: one card per tap, behind the Lift the shutters cover.", art: "/assets/town/day_sm.webp" },
  { key: "dawnQuiet", title: "Dawn, a quiet first night", note: "Sections with nothing to say are left out.", art: "/assets/town/dusk_sm.webp" },
  { key: "chest", title: "Streak purse", note: "Day six: the chest opens and the coins fly.", art: "/assets/ui/coin.png" },
  { key: "chestFirst", title: "Streak purse, day one", note: "No coppers yet, just the promise.", art: "/assets/ui/icon_flame.png" },
  { key: "crates", title: "Errand crates", note: "Three errands done: pick one of three.", art: "/assets/ui/effort_token.png" },
  { key: "achievement", title: "Achievement", note: "A wax seal and a line about how.", art: "/assets/pip/pip_idle.png" },
  { key: "trophy", title: "Trophy", note: "The bigger reveal, with a fanfare.", art: "/assets/recap/laurel.png" },
  { key: "rankup", title: "Rank up", note: "Shopkeeper to Trader, and what it unlocks.", art: "/assets/rank/trader.webp" },
  { key: "welcome", title: "Welcome card", note: "The first thing a new merchant sees.", art: "/assets/events/merchant.png" },
];

function Moments({ play }: { play: (key: string) => void }) {
  return (
    <>
      <div className="a2-lab__moments">
        {MOMENT_CARDS.map((m) => (
          <Paper key={m.key} pad="flush" className="a2-lab__moment" onClick={() => play(m.key)}>
            <span className="a2-lab__momentart a2-lab__momentart--icon"><Art src={m.art!} fallback={null} /></span>
            <span className="a2-lab__momenttext"><b>{m.title}</b><small>{m.note}</small></span>
          </Paper>
        ))}
      </div>
      <Eyebrow className="a2-lab__sub">Event cards: one per painting, each with the repaint it brings</Eyebrow>
      <div className="a2-lab__moments">
        {fixtureEvents.map((e) => (
          <Paper key={e.art} pad="flush" className="a2-lab__moment" onClick={() => play(`event:${e.art}`)}>
            <span className="a2-lab__momentart"><Art src={`/assets/events/${e.art}.png`} fallback={null} /></span>
            <span className="a2-lab__momenttext"><b>{e.title}</b><small>{e.variant ? `Town repaints: ${e.variant}` : "No repaint"}</small></span>
          </Paper>
        ))}
      </div>
    </>
  );
}

const NAV: [string, string][] = [
  ["atoms", "Atoms"], ["juice", "Sound and FX"], ["hub", "Town and shell"], ["arrival", "Cold open"], ["hud", "HUD"], ["moments", "Moments"], ["chest", "Chest and perch"], ["stage4", "Rewards and finale"],
  ...(import.meta.env.DEV ? [["market", "Market"], ["workshop", "Workshop"], ["shop", "Shop"], ["roost", "Pip's Roost"], ["crier", "The Crier"], ["docks", "The Docks"], ["parlour", "Guild and parlours"]] as [string, string][] : []),
  ["dev", "Playtest"],
];

function LabIndex() {
  useA2Ground(true);
  const muted = useMuted();
  const [purse, setPurse] = useState(1284);
  const [moment, setMoment] = useState<Moment | null>(null);
  const play = (key: string) => {
    const m = ALL_MOMENTS[key];
    if (m) setMoment({ ...m, key: `${key}:${Date.now()}` });
  };
  // Scroll the page, not the shell: the gallery is an ordinary document.
  useEffect(() => { document.documentElement.classList.add("a2-lab-on"); return () => document.documentElement.classList.remove("a2-lab-on"); }, []);

  return (
    <div className="a2 a2-lab">
      <header className="a2-lab__bar">
        <Art src="/assets/brand/agora_crest.png" className="a2-lab__crest" />
        <b>AGORA Lab</b>
        <nav>{NAV.map(([id, label]) => <a key={id} href={`#${id}`}>{label}</a>)}</nav>
        <span className="a2-spacer" />
        <span className="a2-lab__purse" data-fx-target="purse"><img src="/assets/ui/coin.png" alt="" /><RollNumber value={purse} /></span>
        <IconBtn dark label={muted ? "Turn sound on" : "Turn sound off"} icon={muted ? <Icon.soundOff /> : <Icon.soundOn />} onClick={() => sfx.toggle()} />
      </header>

      <main className="a2-lab__page">
        <div className="a2-lab__intro">
          <h1 className="a2-h">The painted table</h1>
          <p className="a2-body">
            Every atom, sound, effect, repaint and moment of the game, running on fixtures. No login and no server.
          </p>
        </div>

        <Section id="atoms" title="Atoms" lede="import { Btn, Paper, Sheet, Chip, Stepper, Meter, Portrait, GoodIcon, Coin, Plaque, PriceTag } from '../ui'">
          <Atoms />
        </Section>

        <Section id="juice" title="Sound and FX" lede="import { sfx, fx, haptic, RollNumber } from '../juice'. Everything honours the mute switch and prefers-reduced-motion.">
          <Juice addPurse={(n) => setPurse((p) => Math.max(0, p + n))} />
        </Section>

        <Section id="hub" title="Town and shell" lede="The real shell on fixtures, at true device widths. Pick a repaint, then a place to see its scene header.">
          <Hub />
        </Section>

        <Section id="arrival" title="The cold open" lede="A new merchant's first ninety seconds: the gate, the sign painter, the wagon, then a guided first sale on the real screens. Rehearsals never write memory.">
          <ArrivalSection />
        </Section>

        <Section id="hud" title="HUD states" lede="One row on every size. Portrait with the rank ring, coppers, effort, the streak flame, sound, menu.">
          <HudStates />
        </Section>

        <Section id="moments" title="Moments" lede="One stage, one queue, tap to continue. Tap a card to play it here.">
          <Moments play={play} />
        </Section>
        <Section id="chest" title="The chest, Pip's perch and hub life" lede="The day's capstone at each beat, Pip choosing a corner that covers nothing, and the town repaint explained once. Frames are live shells on fixtures.">
          <MomentsSection />
        </Section>

        <Section id="stage4" title="Rewards that matter, and the finale" lede="The dawn with rent and a banked rush, the Market Wars race, the lighthouse fund and yesterday's carts; bell tokens in the chest and the crates; rank-ups that say what they open; the hub in week seven.">
          <Stage4Section play={play} />
        </Section>

        <Section id="stage5" title="Something to want" lede="Stage 5 in the shell: the phone's morning in three beats, rent as a lease, a new week's opening, the last day of the Wars, a fund that filled after the close, the Patrons' Wall, the grand order, the prize cart, and the errand chest as a choice.">
          <Stage5Section play={play} />
        </Section>

        {import.meta.env.DEV && (
          <React.Suspense fallback={null}>
            <Section id="market" title="Market Square" lede="The board and the lane on a pretend market with a real little matching engine. Each frame is the place's own Lab page (dev server only).">
              <MarketLabSection />
            </Section>
            <Section id="workshop" title="Workshop and Fields" lede="Fields, Bench, Works and Kitchen on fixtures, from a first morning to a tycoon's yard.">
              <WorkshopLabSection />
            </Section>
            <Section id="shop" title="Your Shop" lede="The shopfront, stocking, a playable rush on a mock server, the reveal, dressing and Shop Row.">
              <ShopLabSection />
            </Section>
            <Section id="roost" title="Pip's Roost" lede="The desk, Call It from slip to seal to reveal, today's letter, the chat and the Ledger of Seals on an in-memory Pip.">
              <RoostLabSection />
            </Section>
            <Section id="crier" title="The Crier" lede="The front page, stamps, back numbers and the quiet-day and empty editions.">
              <CrierLabSection />
            </Section>
            <Section id="docks" title="The Docks" lede="Cast, strike, reel, the catch card, the harbour gauge and the catch book on a pretend harbour you can fish.">
              <DocksLabSection />
            </Section>
            <Section id="parlour" title="Guild Hall, Tavern, Caravan, Ring" lede="Six Guild rooms, Common Threads, the haggle and the trade route, and the Ring on a pretend server where every button works.">
              <GuildLabSection />
            </Section>
            <Section id="ring" title="The Auction Ring" lede="Bells, the cart on the clock, rivals, grabs, the reveal and the Crown licences on a pretend server whose clock really runs.">
              <RingLabSection />
            </Section>
            <Section id="caravan" title="The Caravan conversation" lede="Five travellers, every mood and ending, and the reveal with the surplus bar, on an in-memory haggle.">
              <CaravanLabSection />
            </Section>
          </React.Suspense>
        )}

        <Section id="dev" title="Playtest drawer" lede="In a real world the wrench appears only when the server says state.world.dev. Here it runs against fixtures, so server buttons answer with a toast.">
          <div className="a2-lab__frames">
            <Frame label="Phone, drawer available (tap the wrench)" w={390} h={844} scale={0.8} src={shellUrl({ variant: "day", dev: 1 })} />
          </div>
        </Section>
      </main>

      <AnimatePresence mode="wait">
        {moment && <MomentView key={moment.key} moment={moment} onDone={() => setMoment(null)} purse={purse} who="Maya Okafor" />}
      </AnimatePresence>
      <FxLayer />
    </div>
  );
}

export function Lab() {
  const q = useMemo(() => new URLSearchParams(location.search), []);
  return q.get("lab") === "shell" ? <LabShell q={q} /> : <LabIndex />;
}
