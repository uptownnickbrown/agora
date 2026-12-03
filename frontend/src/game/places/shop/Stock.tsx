/* Stock and price: pick a good from the pack, pile it on a shelf, hang a tag
   on it. One sheet, two steps: the list (shelves, then the pack) and the
   editor for one good. */
import React, { useEffect, useMemo, useRef, useState } from "react";
import { fx, haptic, sfx } from "../../../juice";
import { Btn, Coin, cx, Empty, GoodIcon, Icon, PriceTag, Sheet } from "../../../ui";
import { game } from "../../store";
import { errorLine, shopApi } from "./api";
import { useShopMemory } from "./memory";
import { tagRange, TagRuler, TagStepper, useHold } from "./TagRuler";
import { crowdToday, marketFor, marketWords, recommend, tagVerdict } from "./verdict";
import type { Front, Shelf } from "./types";
import { count, goodIcon, goodName, snap, stepFor, unit } from "./words";

interface Line { good_id: string; onShelf: number; held: number; price: number | null; going: number; shelf: Shelf | null }

function linesOf(front: Front): Line[] {
  const out = new Map<string, Line>();
  for (const s of front.shelves) out.set(s.good_id, { good_id: s.good_id, onShelf: s.qty, held: 0, price: s.price, going: s.going, shelf: s });
  for (const p of front.stockable) {
    const cur = out.get(p.good_id);
    if (cur) { cur.held = p.held; cur.going = cur.going || p.going; }
    else out.set(p.good_id, { good_id: p.good_id, onShelf: 0, held: p.held, price: null, going: p.going, shelf: null });
  }
  return [...out.values()];
}

/** A little heap of one good: the more there is, the taller it piles. */
export function Pile({ good, n, max = 12, size = 30 }: { good: string; n: number; max?: number; size?: number }) {
  const shown = Math.min(n, max);
  return (
    <span className="a2-pile" style={{ ["--pile" as any]: `${size}px` }} aria-hidden>
      {Array.from({ length: shown }, (_, i) => (
        <img key={i} src={goodIcon(good)} alt="" draggable={false}
             style={{ ["--i" as any]: i, ["--row" as any]: i % 2 }} />
      ))}
      {n === 0 && <span className="a2-pile__bare" />}
    </span>
  );
}

function QtyControl({ good, value, max, onChange }: { good: string; value: number; max: number; onChange: (n: number) => void }) {
  const set = (n: number) => {
    const next = Math.max(0, Math.min(max, n));
    if (next === value) { sfx.play("deny"); return; }
    sfx.play(next > value ? "plop" : "tap"); haptic("tick");
    onChange(next);
  };
  const less = useHold(() => set(value - 1));
  const more = useHold(() => set(value + 1));
  return (
    <div className="a2-qty">
      <div className="a2-qty__board">
        <button type="button" className="a2-tagstep__knob" aria-label="Take one off the shelf" disabled={value <= 0} {...less}><Icon.minus /></button>
        <div className="a2-qty__mid">
          <Pile good={good} n={value} max={14} size={34} />
          <span className="a2-qty__n"><b className="a2-num" key={value}>{value}</b> on the shelf</span>
        </div>
        <button type="button" className="a2-tagstep__knob" aria-label="Put one more on the shelf" disabled={value >= max} {...more}><Icon.plus /></button>
      </div>
      <div className="a2-qty__quick">
        <span className="a2-small">{max - value > 0 ? `${max - value} left in your pack` : `No more ${goodName(good).toLowerCase()} in your pack`}</span>
        <span className="a2-spacer" />
        {value > 0 && <button type="button" className="a2-linkbtn" onClick={() => set(0)}>Clear the shelf</button>}
        {value < max && <button type="button" className="a2-linkbtn a2-linkbtn--strong" onClick={() => set(max)}>Put out all {max}</button>}
      </div>
    </div>
  );
}

/** A good with none on the shelf and none in the pack: say so, and point at the two places more comes from. */
function NoneLeft({ line, onBack }: { line: Line; onBack: () => void }) {
  const name = goodName(line.good_id).toLowerCase();
  const y = line.shelf?.yesterday;
  return (
    <div className="a2-stock a2-stock--none">
      <div className="a2-stock__none">
        <Pile good={line.good_id} n={0} size={34} />
        <p><b>No {name} left.</b> The shelf is bare and so is your pack{y && y.sold > 0 ? `: the last ${y.sold} sold at ${y.price}` : ""}. More comes from two places.</p>
      </div>
      <button type="button" className="a2-stockrow a2-stock__way" onClick={() => { sfx.play("whoosh"); onBack(); game().go("market", { params: { good: line.good_id, side: "buy" } }); }}>
        <img src="/assets/ui/icon_basket.png" alt="" width={44} height={44} draggable={false} />
        <span className="a2-grow">
          <b>Buy {name} at the Market</b>
          <small>{marketFor(line.good_id)?.asks != null ? <>Stalls sell at <Coin size={13} /> {marketFor(line.good_id)!.asks} right now. Walk-ins pay more than that at your counter.</> : "See what the stalls are asking today."}</small>
        </span>
        <Icon.chevron />
      </button>
      <button type="button" className="a2-stockrow a2-stock__way" onClick={() => { sfx.play("whoosh"); onBack(); game().go("workshop"); }}>
        <img src="/assets/ui/effort_token.png" alt="" width={44} height={44} draggable={false} />
        <span className="a2-grow">
          <b>Make more at the Workshop</b>
          <small>Your effort turns into goods there. The bench shows what pays best today.</small>
        </span>
        <Icon.chevron />
      </button>
      <div className="a2-stock__foot">
        <Btn variant="paper" block onClick={onBack}>Back</Btn>
      </div>
    </div>
  );
}

function Editor({ line, front, onDone }: { line: Line; front: Front; onDone: (saved: boolean) => void }) {
  const history = front.history[line.good_id] ?? [];
  const today = game().state?.world.day;
  const mem = useShopMemory();
  const dots = mem.dots[line.good_id] ?? null;
  const max = line.onShelf + line.held;
  // a bare shelf starts at about one rush's worth (the town's own figure when it sends one), not the whole pack
  const rushWorth = (front.stockable.find((p) => p.good_id === line.good_id)?.suggest ?? line.shelf?.suggest)?.qty ?? 0;
  const startQty = line.onShelf > 0 ? line.onShelf : Math.min(max, Math.max(1, rushWorth > 0 ? Math.min(line.held, rushWorth) : line.held));
  const [qty, setQty] = useState(startQty);
  // the one recommended tag for this many units (shop/verdict.ts): the sheet, the look-over and the shelf row all read it
  const rec = recommend({ good: line.good_id, going: line.going, qty, dots, today });
  const crowd = crowdToday(dots, line.going, today);
  const mk = marketFor(line.good_id);
  // the ruler is scaled around live numbers only: the Market's two prices, Pip's tag, the classmates' tags and the shop's own
  const anchor = mk?.asks ?? mk?.pays ?? rec?.price ?? line.price ?? line.going;
  const range = useMemo(
    () => tagRange(anchor, [line.price ?? 0, rec?.price ?? 0, mk?.pays ?? 0, mk?.asks ?? 0, ...(line.shelf?.rivals ?? []).map((r) => r.price), ...history.map((h) => h.price)]),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [line.good_id],
  );
  // a new shelf starts at Pip's tag, else at what a stall sells for
  const start = line.price ?? rec?.price ?? snap(anchor || 10, stepFor(anchor || 10));
  const [price, setPrice] = useState(start);
  const [busy, setBusy] = useState(false);
  const foot = useRef<HTMLDivElement>(null);
  const ctx = { good: line.good_id, going: line.going, rivals: line.shelf?.rivals ?? [], history, today, crowd: crowd?.map(([b]) => b), suggest: rec?.basis === "town" ? rec.price : null, pays: mk?.pays ?? null };
  const hint = tagVerdict({ good: line.good_id, price, going: line.going, rivals: ctx.rivals, qty, history, dots, today, grand: !!front.rush.grand_opening });
  // the chip moves the tag or the pile, never both, and never to a tag the stepper cannot reach
  const fixTo = hint.fix?.price != null && hint.fix.price >= range.lo && hint.fix.price <= range.hi ? hint.fix.price : null;
  const fixQty = hint.fix?.qty != null && hint.fix.qty <= max ? hint.fix.qty : null;
  const changed = price !== line.price || qty !== line.onShelf;
  const y = line.shelf?.yesterday;

  const save = async () => {
    setBusy(true);
    try {
      await shopApi().setShelf(line.good_id, price, qty);
      sfx.play("stamp"); haptic("success");
      fx.burst({ at: foot.current, kind: "spark", n: 14, dist: 80 });
      // said where it happened, not in a toast (a toast sat on top of the Open button's note)
      fx.floatText({ at: foot.current, text: qty > 0 ? `${count(line.good_id, qty)} out at ${price}` : `${goodName(line.good_id)} back in your pack`, tone: "note", dy: -70, dur: 1400 });
      onDone(true);
    } catch (e) {
      game().notify({ message: errorLine(e), tone: "error" });
      setBusy(false);
    }
  };

  if (max <= 0) return <NoneLeft line={line} onBack={() => onDone(false)} />;

  return (
    <div className="a2-stock">
      <QtyControl good={line.good_id} value={qty} max={max} onChange={setQty} />
      <div className="a2-stock__tag">
        <div className="a2-stock__head">
          <span className="a2-shoplabel">Your {goodName(line.good_id).toLowerCase()} tag</span>
          {mk && marketWords(line.good_id, mk) && <span className="a2-small">{marketWords(line.good_id, mk).replace(/^t/, "T")}</span>}
        </div>
        <TagStepper good={line.good_id} value={price} onChange={setPrice} {...range} />
        <TagRuler ctx={ctx} value={price} onChange={setPrice} {...range} />
        <div className={cx("a2-stock__hint", `a2-stock__hint--${hint.tone}`)} key={hint.line}>
          <p>{hint.line}</p>
          {fixTo != null && fixTo !== price ? (
            <button type="button" className="a2-stock__fix" onClick={() => { sfx.play("stamp"); haptic("tick"); setPrice(fixTo); }}>
              <Coin size={16} />{hint.fix!.label}
            </button>
          ) : fixQty != null && fixQty !== qty ? (
            <button type="button" className="a2-stock__fix" onClick={() => { sfx.play("plop"); haptic("tick"); setQty(fixQty); }}>{hint.fix!.label}</button>
          ) : null}
        </div>
        {/* the Market's two numbers already head this sheet: the aside only says something new */}
        {hint.aside && !hint.aside.startsWith("Right now") && <p className="a2-small a2-stock__aside">{hint.aside}</p>}
        {y && <p className="a2-small a2-stock__y">Yesterday at <b>{y.price}</b>: {y.sold} sold{y.walked ? `, ${y.walked} walked away` : ""}.</p>}
      </div>
      <div className="a2-stock__foot" ref={foot}>
        <Btn variant="paper" onClick={() => onDone(false)}>Back</Btn>
        <Btn variant="gold" block busy={busy} disabled={!changed || (qty === 0 && line.onShelf === 0)} onClick={save} sound={false}>
          {qty === 0 ? "Take it all down" : qty !== line.onShelf ? `Put out ${count(line.good_id, qty)} at ${price}` : `Tag it at ${price}`}
        </Btn>
      </div>
    </div>
  );
}

export function StockSheet({ open, onClose, front, focus, onSaved }: {
  open: boolean; onClose: () => void; front: Front; focus?: string | null; onSaved: (good_id: string) => void;
}) {
  const [good, setGood] = useState<string | null>(focus ?? null);
  useEffect(() => { if (open) setGood(focus ?? null); }, [open, focus]);
  const lines = useMemo(() => linesOf(front), [front]);
  const line = lines.find((l) => l.good_id === good) ?? null;
  const shelved = lines.filter((l) => l.onShelf > 0 || l.shelf);
  const pack = lines.filter((l) => !(l.onShelf > 0 || l.shelf) && l.held > 0);
  return (
    <Sheet open={open} onClose={onClose} wide
           title={line ? goodName(line.good_id) : "Stock and price"}
           sub={line ? `Priced per ${unit(line.good_id)}` : "What goes on the shelf, and what the tag says"}
           icon={line ? <GoodIcon good={line.good_id} size={44} /> : <img src="/assets/ui/icon_basket.png" alt="" width={44} height={44} />}>
      {line ? (
        <Editor key={line.good_id} line={line} front={front}
                onDone={(saved) => { if (saved) onSaved(line.good_id); if (focus || saved) onClose(); else setGood(null); }} />
      ) : lines.length === 0 ? (
        <Empty title="Nothing to sell yet" action={<Btn variant="gold" onClick={() => { onClose(); game().go("workshop"); }}>Go and make something</Btn>}>
          Your pack is empty. Gather or craft at the Workshop, or buy at the Market, then come back and put it out.
        </Empty>
      ) : (
        <div className="a2-stocklist">
          {shelved.length > 0 && <span className="a2-shoplabel">On your shelves</span>}
          {shelved.map((l) => (
            <button type="button" key={l.good_id} className="a2-stockrow" onClick={() => { sfx.play("tap"); setGood(l.good_id); }}>
              <GoodIcon good={l.good_id} size={44} />
              <span className="a2-grow">
                <b>{goodName(l.good_id)}</b>
                <small>{l.onShelf > 0 ? `${l.onShelf} on the shelf` : "Shelf is bare"}{l.held > 0 ? `, ${l.held} more in your pack` : ""}</small>
              </span>
              {l.price != null && <PriceTag value={l.price} size="sm" tilt={-2} />}
              <Icon.chevron />
            </button>
          ))}
          {pack.length > 0 && <span className="a2-shoplabel">In your pack</span>}
          {pack.map((l) => (
            <button type="button" key={l.good_id} className="a2-stockrow a2-stockrow--pack" onClick={() => { sfx.play("tap"); setGood(l.good_id); }}>
              <GoodIcon good={l.good_id} size={44} />
              <span className="a2-grow">
                <b>{goodName(l.good_id)}</b>
                <small>{l.held} in your pack{marketFor(l.good_id)?.pays != null ? `; the Market pays ${marketFor(l.good_id)!.pays}` : ""}</small>
              </span>
              <span className="a2-stockrow__add">Put out</span>
            </button>
          ))}
        </div>
      )}
    </Sheet>
  );
}
