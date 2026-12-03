/* The price tag control: a chunky stepper around the tag itself, and under it
   a ruler that puts the number in context: what the Market pays as a notch,
   classmates' tags as portrait pins, your own past days as dots (greener
   means more of the people who looked paid), and a row of pips for the
   nearest price you have actually tried. Drag the knob or hold a button. */
import React, { useCallback, useEffect, useMemo, useRef } from "react";
import { haptic, sfx } from "../../../juice";
import { Coin, cx, Icon, Portrait } from "../../../ui";
import { portraitUrl } from "../../model";
import type { HistoryDay, Rival } from "./types";
import { goodIcon, snap, stepFor, unit } from "./words";

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** Press, or hold to repeat faster and faster. */
export function useHold(fn: () => void) {
  const live = useRef(fn);
  live.current = fn;
  const timers = useRef<{ t?: number; i?: number }>({});
  const stop = useCallback(() => { clearTimeout(timers.current.t); clearInterval(timers.current.i); }, []);
  useEffect(() => stop, [stop]);
  return {
    onPointerDown: (e: React.PointerEvent) => {
      if (e.button) return;
      e.preventDefault();
      stop();
      live.current();
      timers.current.t = window.setTimeout(() => { timers.current.i = window.setInterval(() => live.current(), 70); }, 380);
    },
    onPointerUp: stop, onPointerLeave: stop, onPointerCancel: stop,
    onKeyDown: (e: React.KeyboardEvent) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); live.current(); } },
  };
}

export function tagRange(going: number, extra: number[] = []): { lo: number; hi: number; step: number } {
  const step = stepFor(going || extra[0] || 10);
  const all = [going, ...extra].filter((n) => n > 0);
  const lo = snap(Math.min(going * 0.6, ...all.map((n) => n - 2 * step)), step);
  const hi = snap(Math.max(going * 1.5, ...all.map((n) => n + 2 * step)), step);
  return { lo: Math.max(step, lo), hi: Math.max(hi, lo + 10 * step), step };
}

/** The chunky − [tag] + row. */
export function TagStepper({ good, value, onChange, lo, hi, step, size = "lg", note }: {
  good: string; value: number; onChange: (v: number) => void; lo: number; hi: number; step: number;
  size?: "lg" | "md"; note?: React.ReactNode;
}) {
  const set = (v: number) => {
    const next = clamp(snap(v, step), lo, hi);
    if (next === value) { sfx.play("deny"); return; }
    sfx.play("tick"); haptic("tick");
    onChange(next);
  };
  const down = useHold(() => set(value - step));
  const up = useHold(() => set(value + step));
  return (
    <div className={cx("a2-tagstep", `a2-tagstep--${size}`)}>
      <button type="button" className="a2-tagstep__knob" aria-label="Lower the price" disabled={value <= lo} {...down}><Icon.minus /></button>
      <div className="a2-tagstep__tag" key={value} aria-live="polite">
        <img className="a2-tagstep__good" src={goodIcon(good)} alt="" draggable={false} />
        <b className="a2-num">{value.toLocaleString()}</b>
        <span className="a2-tagstep__unit"><Coin size={size === "lg" ? 18 : 14} />{note ?? `a ${unit(good)}`}</span>
      </div>
      <button type="button" className="a2-tagstep__knob" aria-label="Raise the price" disabled={value >= hi} {...up}><Icon.plus /></button>
    </div>
  );
}

export interface TagContext { good: string; going: number; rivals: Rival[]; history: HistoryDay[]; today?: number; /** what each of the last rush crowd would have paid */ crowd?: number[]; /** Pip's one recommended tag, when the town is sure enough to give one */ suggest?: number | null; /** what the Market's best buyer pays right now (live) */ pays?: number | null }

/** The nearest price this shop has actually tried, with how it went. */
export function nearestTried(history: HistoryDay[], value: number): HistoryDay | null {
  let best: HistoryDay | null = null;
  for (const d of history) {
    if (d.sold + d.walked <= 0) continue;
    if (!best || Math.abs(d.price - value) < Math.abs(best.price - value) || (Math.abs(d.price - value) === Math.abs(best.price - value) && d.day > best.day)) best = d;
  }
  return best;
}

export function TagRuler({ ctx, value, onChange, lo, hi, step }: {
  ctx: TagContext; value: number; onChange: (v: number) => void; lo: number; hi: number; step: number;
}) {
  const track = useRef<HTMLDivElement>(null);
  const pct = (p: number) => clamp(((p - lo) / (hi - lo)) * 100, 0, 100);
  const last = useRef(value);
  const fromX = (clientX: number) => {
    const r = track.current!.getBoundingClientRect();
    const v = clamp(snap(lo + ((clientX - r.left) / r.width) * (hi - lo), step), lo, hi);
    if (v !== last.current) { last.current = v; sfx.play("tick"); haptic("tick"); onChange(v); }
  };
  last.current = value;
  const drag = {
    onPointerDown: (e: React.PointerEvent) => { (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); fromX(e.clientX); },
    onPointerMove: (e: React.PointerEvent) => { if (e.buttons || e.pointerType === "touch") { if ((e.currentTarget as HTMLElement).hasPointerCapture(e.pointerId)) fromX(e.clientX); } },
  };
  // pins that would sit on top of each other are lifted into a second row
  const pins = useMemo(() => {
    const sorted = [...ctx.rivals].sort((a, b) => a.price - b.price);
    let prev = -99, row = 0;
    return sorted.map((r) => {
      const x = pct(r.price);
      row = x - prev < 13 ? (row + 1) % 2 : 0;
      prev = x;
      return { ...r, x, row };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ctx.rivals, lo, hi]);
  const dots = ctx.history.filter((d) => d.sold + d.walked > 0);
  const tried = nearestTried(dots, value);
  const n = tried ? tried.sold + tried.walked : 0;
  // a day has to pass before it is "yesterday": a rush rung an hour ago is "today"
  const when = tried && ctx.today != null ? (ctx.today - tried.day <= 0 ? "today" : ctx.today - tried.day === 1 ? "yesterday" : `${ctx.today - tried.day} days ago`) : "";
  // with the last crowd's purses in hand, the count is worked from the very budgets the reveal drew, at the tag on the rail now
  const crowd = ctx.crowd ?? [];
  const could = crowd.length ? crowd.filter((b) => b >= value).length : 0;
  return (
    <div className="a2-tagruler">
      <div className="a2-tagruler__rail" ref={track} {...drag} role="slider" tabIndex={0}
           aria-label="Price" aria-valuemin={lo} aria-valuemax={hi} aria-valuenow={value}
           onKeyDown={(e) => {
             if (e.key === "ArrowLeft" || e.key === "ArrowDown") { e.preventDefault(); onChange(clamp(value - step, lo, hi)); }
             if (e.key === "ArrowRight" || e.key === "ArrowUp") { e.preventDefault(); onChange(clamp(value + step, lo, hi)); }
           }}>
        <div className="a2-tagruler__pins">
          {pins.map((r) => (
            <span key={`${r.name}${r.price}`} className={cx("a2-tagruler__pin", r.row ? "a2-tagruler__pin--up" : false, r.price < value && "is-under")} style={{ left: `${r.x}%` }}>
              <Portrait name={r.name} src={portraitUrl(r.portrait)} size={24} />
              <i>{r.price}</i>
            </span>
          ))}
        </div>
        <div className="a2-tagruler__track">
          <div className="a2-tagruler__fill" style={{ width: `${pct(value)}%` }} />
          {dots.map((d) => {
            const share = d.sold / (d.sold + d.walked);
            return <span key={d.day} className="a2-tagruler__dot" title={`${d.sold} of ${d.sold + d.walked} bought, at ${d.price} on average`}
                         style={{ left: `${pct(d.price)}%`, background: `color-mix(in srgb, var(--sage-d) ${Math.round(share * 100)}%, var(--terra))` }} />;
          })}
          {(ctx.crowd ?? []).map((b, i) => (b >= lo && b <= hi ? <span key={`c${i}`} className={cx("a2-tagruler__crowd", b >= value && "is-in")} style={{ left: `${pct(b)}%` }} /> : null))}
          {(() => {
            // The Market mark and the walk-ins mark share one line under the rail. When they sit close together they
            // share one label, so the two words never stack on each other (or on the line of text below the rail).
            // only live numbers are marked: what the Market pays right now, and Pip's one tag (never a close or a "going price")
            const folk = ctx.suggest && ctx.suggest > lo && ctx.suggest < hi ? ctx.suggest : null;
            const pays = ctx.pays && ctx.pays > lo && ctx.pays < hi ? ctx.pays : 0;
            const close = folk != null && pays > 0 && Math.abs(pct(folk) - pct(pays)) < 26;
            return (<>
              {pays > 0 && <span className="a2-tagruler__going" style={{ left: `${close ? (pct(pays) + pct(folk!)) / 2 : pct(pays)}%` }}>
                {!close && <i />}<em>{close ? `Market pays ${pays} · Pip ${folk}` : `Market pays ${pays}`}</em></span>}
              {close && <span className="a2-tagruler__going a2-tagruler__going--tick" style={{ left: `${pct(pays)}%` }}><i /></span>}
              {folk != null && <span className={cx("a2-tagruler__going a2-tagruler__going--folk", close && "a2-tagruler__going--tick")} style={{ left: `${pct(folk)}%` }}><i />{!close && <em>Pip {folk}</em>}</span>}
            </>);
          })()}
          <span className="a2-tagruler__you" style={{ left: `${pct(value)}%` }}>YOU</span>
        </div>
      </div>
      <div className="a2-tagruler__pips">
        {crowd.length > 0 ? (
          <>
            <span className="a2-tagruler__piprow" aria-hidden>
              {Array.from({ length: Math.min(crowd.length, 16) }, (_, i) => <i key={i} className={i < Math.round((could / crowd.length) * Math.min(crowd.length, 16)) ? "is-on" : ""} />)}
            </span>
            <span className="a2-tagruler__piptext">
              <b>{could} of {crowd.length}</b> in your last rush could have paid <b>{value}</b>
            </span>
          </>
        ) : tried ? (
          <>
            <span className="a2-tagruler__piprow" aria-hidden>
              {Array.from({ length: Math.min(n, 16) }, (_, i) => <i key={i} className={i < Math.round((tried.sold / n) * Math.min(n, 16)) ? "is-on" : ""} />)}
            </span>
            <span className="a2-tagruler__piptext">
              <b>{tried.sold} of {n}</b> bought {when}, at <b>{tried.price}</b> on average
            </span>
          </>
        ) : !ctx.crowd?.length ? (
          <span className="a2-tagruler__piptext">No rush on record for this shelf yet. The next one draws the dots.</span>
        ) : null}
        {!!ctx.crowd?.length && (
          <span className="a2-tagruler__piptext a2-tagruler__crowdkey"><i className="a2-tagruler__crowd is-in" />Each tick is someone from your last rush. Tomorrow's street is a new draw.</span>
        )}
      </div>
    </div>
  );
}
