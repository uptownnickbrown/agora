/* The caravan visitor, your shop (the v2 Shop falls back to it on an old server), and the docks. */
import React, { useCallback, useEffect, useRef, useState } from "react";
import { api, PlayerState } from "../api";
import { Asset, Confetti, GoodIcon } from "./ui";

type Notify = (msg: string, error?: boolean) => void;

/* -- the caravan visitor: one haggle a day ------------------------------------- */

export function ShopScreen({ state, wid, notify, refresh }: {
  state: PlayerState; wid: string; notify: Notify; refresh: () => void;
}) {
  const [listings, setListings] = useState<any[]>([]);
  // Default to something this player can actually shelve this week (bread is
  // not traded in week 1, which used to leave the form posting a locked good).
  const [good, setGood] = useState(() =>
    state.goods.find((g) => (state.inventory[g.id] || 0) > 0)?.id
    || (state.goods.some((g) => g.id === "bread") ? "bread" : state.goods[0]?.id || "grain"));
  const [price, setPrice] = useState(50);
  const [qty, setQty] = useState(5);
  // Start the tag at the Market's going price for the chosen good (a grain is
  // worth a few coppers, a tapestry hundreds), until the merchant types one.
  const [going, setGoing] = useState<Record<string, number>>({});
  const priceTouched = useRef(false);
  useEffect(() => {
    let live = true;
    api.maybe("GET", `/worlds/${wid}/market/board`).then((b: any) => {
      if (!live || !Array.isArray(b?.goods)) return;
      setGoing(Object.fromEntries(b.goods.filter((g: any) => g?.going > 0).map((g: any) => [g.id, g.going])));
    }).catch(() => {});
    return () => { live = false; };
  }, [wid]);
  useEffect(() => {
    if (!priceTouched.current && going[good]) setPrice(going[good]);
  }, [good, going]);

  const load = useCallback(
    () => api.get(`/worlds/${wid}/shop`).then(setListings).catch(() => {}),
    [wid]);
  useEffect(() => { load(); }, [load]);

  async function list() {
    try {
      await api.post(`/worlds/${wid}/shop`, { good_id: good, price, qty });
      notify("Shelf stocked. Passersby will judge your prices overnight.");
      await load(); refresh();
    } catch (e: any) { notify(e.message, true); }
  }

  const sellable = state.goods.filter((g) => (state.inventory[g.id] || 0) > 0
    || listings.some((l) => l.good_id === g.id));
  const till = listings.reduce((s, l) => s + (l.sold_yesterday || 0) * l.price, 0);

  return (
    <div className="row">
      <div className="panel grow">
        <h3><Asset slot="places/shop" glyph="🏪" size={20} /> Your shop window</h3>
        {till > 0 && (
          <div className="pb-banner" style={{ marginBottom: 10 }}>
            Last night's till: {till.toLocaleString()}c while you slept
          </div>
        )}
        <div className="muted" style={{ marginBottom: 8 }}>
          Post your prices and the town browses them every night. The sales
          that follow trace out your own little demand curve, live and in
          the wild.
        </div>
        <div className="row" style={{ alignItems: "center" }}>
          <select value={good} onChange={(e) => { priceTouched.current = false; setGood(e.target.value); }}>
            {state.goods.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name} ({state.inventory[g.id] || 0} held)
              </option>
            ))}
          </select>
          <label>price <input type="number" min={1} value={price} style={{ width: 72 }}
                              onChange={(e) => { priceTouched.current = true; setPrice(+e.target.value); }} /></label>
          {going[good] ? <span className="muted">going price {going[good]}</span> : null}
          <label>stock <input type="number" min={0} value={qty} style={{ width: 64 }}
                              onChange={(e) => setQty(+e.target.value)} /></label>
          <button onClick={list}>Stock shelf</button>
        </div>
        <hr className="divider" />
        {listings.map((l) => (
          <div key={l.good_id}>
            <div className="shelf">
              {Array.from({ length: Math.min(l.qty, 9) }, (_, i) => (
                <GoodIcon key={i} good={l.good_id} size={30} />
              ))}
              {l.qty > 9 && <span style={{ color: "var(--parchment)",
                fontFamily: "var(--font-display)" }}>+{l.qty - 9}</span>}
              {l.qty === 0 && <span style={{ color: "var(--parchment)", opacity: 0.7,
                fontStyle: "italic", fontSize: 13 }}>sold out. Restock?</span>}
              <span className="price-tag">{l.price}c</span>
            </div>
            <div className="muted" style={{ marginTop: -4, marginBottom: 8 }}>
              <b>{l.good_id}</b> · {l.qty} on shelf
              {l.sold_yesterday > 0 &&
                <b className="heat-good"> · {l.sold_yesterday} sold last night</b>}
              {" "}· {l.sold_total} all-time
            </div>
          </div>
        ))}
        {listings.length === 0 && (
          <div style={{ textAlign: "center", padding: "16px 0" }}>
            <div className="shelf" style={{ justifyContent: "center" }}>
              <span style={{ color: "var(--parchment)", opacity: 0.7,
                             fontStyle: "italic" }}>bare boards…</span>
            </div>
            <div className="muted">Empty shelves, merchant. Stock something.
              {sellable.length > 0 && <> You're holding {sellable.slice(0, 3)
                .map((g) => g.name).join(", ")}, ready to shelve.</>}
            </div>
          </div>
        )}
      </div>
      <div className="panel" style={{ flex: "0 1 300px" }}>
        <h3><Asset slot="ui/icon_finery" glyph="✨" size={20} /> Your finery</h3>
        <div className="kicker">cosmetics</div>
        {state.cosmetics.length === 0 &&
          <div className="muted">None yet. Earn prestige, or buy a little swagger
            at the Luxury Boutique in the Guild Hall.</div>}
        <div className="row" style={{ gap: 8 }}>
          {state.cosmetics.map((c) => (
            <div key={c} style={{ textAlign: "center", width: 76 }}>
              <Asset slot={`cosmetics/${c}`} glyph="🎀" size={56} alt={c} />
              <div className="muted" style={{ fontSize: 11 }}>{c.replace(/_/g, " ")}</div>
            </div>
          ))}
        </div>
        <div className="kicker" style={{ marginTop: 10 }}>achievements</div>
        {state.achievements.length === 0 &&
          <div className="muted">None yet. Go achieve something.</div>}
        {state.achievements.map((a) => <span key={a.id} className="tag">
          <Asset slot={a.trophy ? "ui/icon_trophy" : "ui/icon_medal"}
                 glyph={a.trophy ? "🏆" : "🏅"} size={13} /> {a.name}</span>)}
      </div>
    </div>
  );
}

const TROPHIES: { name: string; short: string; slug: string }[] = [
  { name: "A Remarkably Smug Trout", short: "Smug Trout", slug: "smug_trout" },
  { name: "Old Whiskerjaw", short: "Old Whiskerjaw", slug: "old_whiskerjaw" },
  { name: "The Gilded Leviathan", short: "Gilded Leviathan", slug: "gilded_leviathan" },
];
const trophySlug = (name: string) =>
  TROPHIES.find((t) => t.name === name)?.slug || "";

// idle -> waiting (line out) -> strike (reel NOW) -> reeling -> reveal
type DockPhase = "idle" | "waiting" | "strike" | "reeling";

export function Docks({ state, wid, notify, refresh }: {
  state: PlayerState; wid: string; notify: Notify; refresh: () => void;
}) {
  const [phase, setPhase] = useState<DockPhase>("idle");
  const [nibbling, setNibbling] = useState(false);
  const [caption, setCaption] = useState("");
  const [result, setResult] = useState<any>(null);
  const [catches, setCatches] = useState<any[]>([]);
  const timers = useRef<number[]>([]);
  const pending = useRef<any>(null);
  const revealed = useRef(false);

  useEffect(() => () => { timers.current.forEach(clearTimeout); }, []);
  const later = (fn: () => void, ms: number) => {
    timers.current.push(window.setTimeout(fn, ms));
  };

  function reveal(auto = false) {
    if (revealed.current || !pending.current) return;
    revealed.current = true;
    const o = pending.current;
    setPhase("reeling");
    setCaption(auto ? "It very nearly took the rod with it…" : "You strike!");
    later(() => {
      setPhase("idle");
      setCaption("");
      setResult(o);
      setCatches((c) => [o, ...c].slice(0, 6));
      if (o.trophy) notify(`${o.trophy}! Onto the trophy wall it goes.`);
      else if (o.personal_best) notify("A new personal best!");
      else if (o.qty) notify(`Landed ${o.qty} fish.`);
      refresh();
    }, 900);
  }

  async function cast() {
    setPhase("waiting");
    setResult(null);
    setCaption("The line settles on the water…");
    let out: any;
    try {
      out = await api.post(`/worlds/${wid}/fishing/cast`);
    } catch (e: any) {
      notify(e.message, true);
      setPhase("idle");
      setCaption("");
      return;
    }
    // The catch is already decided — everything below is showmanship.
    pending.current = out;
    revealed.current = false;
    const bite = out.bite_ms as number;
    for (let n = 0; n < out.nibbles; n++) {
      const at = bite * (0.3 + 0.25 * n);
      later(() => {
        setNibbling(true);
        setCaption("Something brushes the line…");
      }, at);
      later(() => {
        setNibbling(false);
        setCaption("…and drifts away.");
      }, at + 550);
    }
    later(() => {
      setNibbling(false);
      setPhase("strike");
      setCaption("");
      // dawdle too long and it hooks itself — nobody loses a fish to a meeting
      later(() => reveal(true), 4000);
    }, bite);
  }

  const quota = state.world.fishing_rules?.quota;
  const closed = state.world.fishing_rules?.closed;
  const myTrophies = state.achievements
    .filter((a) => a.trophy)
    .map((a) => a.name);

  return (
    <div className="row">
      <div className="panel grow" style={{ maxWidth: 640 }}>
        <h3><Asset slot="places/docks" glyph="🎣" size={20} /> The Docks</h3>
        <div className="docks-scene">
          <img src="/assets/places/docks_scene.png" alt="The docks at dusk" />
          {phase === "waiting" && (
            <span className={`bobber ${nibbling ? "nibbling" : ""}`} />
          )}
          {phase === "waiting" && nibbling && <span className="ripple" />}
          {phase === "strike" && <span className="strike-flash" />}
        </div>
        <div style={{ textAlign: "center", marginTop: 12, minHeight: 120 }}>
          {closed && <div className="heat-bad" style={{ marginBottom: 6 }}>
            The fishery is closed by royal order.</div>}
          {quota != null && !closed &&
            <div className="heat-bad" style={{ marginBottom: 6 }}>
              Royal quota: {quota} fish per merchant per day.</div>}

          {phase === "idle" && (
            <button onClick={cast} disabled={!!closed}
                    style={{ fontSize: 17, padding: "12px 34px" }}>
              Cast the line
              <span style={{ opacity: 0.85, fontWeight: 500, marginLeft: 8 }}>
                <Asset slot="ui/effort_token" glyph="●" size={14} alt="" /> 3 effort
              </span>
            </button>
          )}
          {phase === "waiting" && (
            <button disabled style={{ fontSize: 17, padding: "12px 34px" }}>
              The line is out…
            </button>
          )}
          {phase === "strike" && (
            <button className="reel-button" style={{ padding: "12px 40px" }}
                    onClick={() => reveal()}>
              Something's on! Reel it in!
            </button>
          )}
          {phase === "reeling" && (
            <button disabled style={{ fontSize: 17, padding: "12px 34px" }}>
              The rod bends…
            </button>
          )}
          {caption && <div className="muted" style={{ fontStyle: "italic",
                                                      marginTop: 8 }}>{caption}</div>}

          {result && phase === "idle" && (
            <div style={{ marginTop: 10 }}>
              {result.qty > 0 ? (
                <>
                  <div style={{ display: "flex", justifyContent: "center",
                                flexWrap: "wrap" }}>
                    {result.fish.map((f: any, i: number) => (
                      <div key={i} className={`catch-card ${f.size_class}`}
                           style={{ animationDelay: `${i * 0.12}s` }}>
                        <GoodIcon good="fish" size={f.size_class === "prize" ? 44
                          : f.size_class === "keeper" ? 34 : 24} />
                        <span className="species">{f.species}</span>
                        <span className="dram">{(f.weight / 10).toFixed(0)} dram
                          {f.size_class === "prize" ? " · a prize!" : ""}</span>
                      </div>
                    ))}
                  </div>
                  {result.personal_best && (
                    <div className="pb-banner">
                      New personal best: {(result.weight / 10).toFixed(0)} dram in one cast
                    </div>
                  )}
                </>
              ) : (
                <div className="muted" style={{ fontStyle: "italic" }}>
                  {result.miss_flavor}</div>
              )}
              {result.trophy && (
                <div style={{ marginTop: 8 }}>
                  <Confetti />
                  <Asset slot={`trophies/${trophySlug(result.trophy)}`}
                         glyph="🏆" size={84} alt={result.trophy} />
                  <div style={{ fontFamily: "var(--font-display)", fontSize: 17 }}>
                    {result.trophy}!</div>
                </div>
              )}
              <div className="muted" style={{ fontStyle: "italic", marginTop: 6 }}>
                {result.stock_hint}
              </div>
            </div>
          )}
          <div className="muted" style={{ marginTop: 12 }}>
            The fishery belongs to everyone. Which is to say: to no one.
          </div>
        </div>
      </div>

      <div className="col" style={{ flex: "0 1 300px" }}>
        <div className="panel">
          <h3><Asset slot="ui/icon_trophy" glyph="🏆" size={20} /> Trophy wall</h3>
          <div className="trophy-wall">
            {TROPHIES.map(({ name, short, slug }) => (
              <div key={name}
                   className={`trophy-slot ${myTrophies.includes(name) ? "" : "empty"}`}
                   title={myTrophies.includes(name) ? name : `${name} — uncaught`}>
                <Asset slot={`trophies/${slug}`} glyph="🐟" size={64} alt={name} />
                <div>{myTrophies.includes(name) ? short : "???"}</div>
              </div>
            ))}
          </div>
          <div className="muted" style={{ marginTop: 8 }}>
            Holding {state.inventory.fish || 0} fish · sell them in the Market
            before they get philosophical.
          </div>
        </div>
        {catches.length > 0 && (
          <div className="panel">
            <h3>Today's casts</h3>
            {catches.map((c, i) => (
              <div key={i} className="muted" style={{ fontSize: 13 }}>
                {c.qty > 0
                  ? <><GoodIcon good="fish" size={14} /> {c.qty}{" "}
                      ({(c.weight / 10).toFixed(0)} dram)</>
                  : "bare hook"}
                {c.trophy && <> · <Asset slot="ui/icon_trophy" glyph="🏆"
                                         size={13} /> {c.trophy}</>}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
