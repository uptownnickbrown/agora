/* The streak purse: a chest you open yourself. Closed and wobbling, then the
   lid goes up, the count rolls, and the coins fly to your purse. The amount
   is the one the server already paid; this only performs it. */
import React, { useEffect, useRef, useState } from "react";
import { motion } from "motion/react";
import { fx, haptic, reducedMotion, RollNumber, sfx } from "../../juice";
import { Btn } from "../../ui";
import { rewardScale } from "../model";
import { bellRope, streakRingsBell, useGame } from "../store";
import type { BellToken, Moment } from "../types";
import { heavier, TokenNote } from "./Crates";
import { MomentCtx, MomentFrame } from "./MomentStage";

export function ChestArt({ open, onClick }: { open: boolean; onClick?: () => void }) {
  return (
    <div className={`a2-chest ${open ? "is-open" : "is-closed"}`} onClick={onClick} role="img" aria-label="A chest from the Guild">
      <svg viewBox="0 0 200 180">
        <defs>
          <linearGradient id="a2c-wood" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#B08A5E" /><stop offset="1" stopColor="#7A5B3C" /></linearGradient>
          <linearGradient id="a2c-lid" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#C29A6B" /><stop offset="1" stopColor="#8A6A48" /></linearGradient>
          <linearGradient id="a2c-gold" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#F7DC8B" /><stop offset="1" stopColor="#D09C2F" /></linearGradient>
          <radialGradient id="a2c-glow" cx=".5" cy=".5" r=".5"><stop offset="0" stopColor="#FFF6D2" /><stop offset=".5" stopColor="#F3D683" stopOpacity=".85" /><stop offset="1" stopColor="#F3D683" stopOpacity="0" /></radialGradient>
        </defs>
        <ellipse className="a2-chest__glow" cx="100" cy="72" rx="96" ry="64" fill="url(#a2c-glow)" />
        {/* inside of the chest, seen when the lid lifts */}
        <path d="M30 90 L170 90 L162 74 L38 74 Z" fill="#3F2E1F" />
        <g className="a2-chest__coins">
          {[[62, 80], [84, 73], [108, 77], [130, 72], [146, 81], [96, 84], [120, 85], [74, 86]].map(([x, y], i) => (
            <g key={i}><ellipse cx={x} cy={y} rx="13" ry="10" fill="url(#a2c-gold)" stroke="#6F5210" strokeWidth="2.5" /><ellipse cx={x} cy={y - 1} rx="7" ry="5" fill="none" stroke="#8F6A16" strokeWidth="1.5" opacity=".7" /></g>
          ))}
        </g>
        {/* body */}
        <rect x="24" y="88" width="152" height="76" rx="10" fill="url(#a2c-wood)" stroke="#3F2E1F" strokeWidth="4" />
        <path d="M62 90 V162 M100 90 V162 M138 90 V162" stroke="#3F2E1F" strokeOpacity=".28" strokeWidth="2" />
        <rect x="40" y="88" width="16" height="76" fill="url(#a2c-gold)" stroke="#6F5210" strokeWidth="2.5" />
        <rect x="144" y="88" width="16" height="76" fill="url(#a2c-gold)" stroke="#6F5210" strokeWidth="2.5" />
        <rect x="24" y="88" width="152" height="12" rx="4" fill="#5E4630" stroke="#3F2E1F" strokeWidth="3" />
        {/* lid */}
        <g className="a2-chest__lid">
          <path d="M22 90 V64 Q22 26 62 26 H138 Q178 26 178 64 V90 Z" fill="url(#a2c-lid)" stroke="#3F2E1F" strokeWidth="4" strokeLinejoin="round" />
          <path d="M40 89 V43 Q46 28 56 27 V89 Z" fill="url(#a2c-gold)" stroke="#6F5210" strokeWidth="2.5" />
          <path d="M160 89 V43 Q154 28 144 27 V89 Z" fill="url(#a2c-gold)" stroke="#6F5210" strokeWidth="2.5" />
          <path d="M30 50 Q100 34 170 50" fill="none" stroke="#FFF6D2" strokeOpacity=".35" strokeWidth="4" strokeLinecap="round" />
          <rect x="86" y="72" width="28" height="34" rx="6" fill="url(#a2c-gold)" stroke="#6F5210" strokeWidth="3" />
          <circle cx="100" cy="86" r="4.5" fill="#3F2E1F" /><rect x="98" y="88" width="4" height="10" rx="1.5" fill="#3F2E1F" />
        </g>
      </svg>
    </div>
  );
}

export function ChestMoment({ m, ctx }: { m: Extract<Moment, { kind: "chest" }>; ctx: MomentCtx }) {
  const [open, setOpen] = useState(false);
  const [tokenUp, setTokenUp] = useState(false);
  const chest = useRef<HTMLDivElement>(null);
  const bell = useRef<HTMLDivElement>(null);
  const heavy = heavier(rewardScale(m.week));
  // A streak milestone on a stage-4 server: the token waits at the shop door, so ask the rope whether it fit.
  const [token, setToken] = useState<BellToken | null>(m.token ?? null);
  useEffect(() => {
    if (!m.askRope || m.token) return;
    let live = true;
    bellRope().then((r) => {
      if (!live || !r) return;
      if (r.waiting.includes("streak")) setToken({ granted: 1, tokens: r.held, cap: r.cap });
      else if (r.held >= r.cap) setToken({ granted: 0, tokens: r.held, cap: r.cap, capped: true });
    });
    return () => { live = false; };
  }, [m.askRope, m.token]);
  const tokenRef = useRef(token);
  tokenRef.current = token;
  // The purse has been holding these coppers back since the day began (store.detectMoments), so the count in the
  // corner starts short and climbs as each coin lands. A chest staged by hand (the dev drawer, the Lab) holds its own.
  const left = useRef(m.coins);
  const staged = useRef(false);
  useEffect(() => {
    if (staged.current) return;
    staged.current = true;
    if (!m.held && m.coins > 0) ctx.hold(m.coins);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const settle = () => { if (left.current > 0) { ctx.release(left.current); left.current = 0; } };
  const leave = () => { settle(); ctx.done(); };
  const openIt = () => {
    if (open) { leave(); return; }
    setOpen(true);
    sfx.play("open");
    haptic("heavy");
    window.setTimeout(() => {
      fx.burst({ at: chest.current, n: 20, dist: 130 });
      let k = 0, landed = 0;
      fx.coins({
        from: chest.current, amount: m.coins, to: "purse", quiet: true,
        onLand: (_i, n) => {
          const upto = Math.round((m.coins * ++k) / n);
          const step = Math.min(left.current, upto - landed);
          landed = upto;
          if (step > 0) { left.current -= step; ctx.release(step); }
        },
        onDone: () => {
          settle(); fx.bump("purse");
          // A streak milestone rings a bell token too: it comes out last, on its own beat.
          const tk = tokenRef.current;
          if (tk) window.setTimeout(() => {
            setTokenUp(true);
            if ((tk.granted ?? 0) > 0) { sfx.play("bell"); haptic("success"); window.setTimeout(() => fx.burst({ at: bell.current, n: 14, dist: 80 }), 60); }
          }, reducedMotion() ? 0 : 250);
        },
      });
    }, reducedMotion() ? 0 : 320);
  };
  useEffect(() => { ctx.bind(openIt); ctx.skip(leave); });
  useEffect(() => { sfx.play("pop"); }, []);

  const day = ((m.streak - 1) % 7) + 1;
  // The days on this week's track that also ring a bell token (the server's own rule), shown from day one.
  const ringOn = useGame((s) => s.state?.badges?.ring != null);
  const bellAt = (i: number) => ringOn && streakRingsBell(m.streak - day + i + 1);
  const nextBell = ringOn ? Array.from({ length: 7 }, (_, i) => i).find((i) => i + 1 > day && bellAt(i)) : undefined;
  return (
    <MomentFrame ctx={ctx} hint={open ? "Tap to continue" : "Tap the chest"}
                 foot={<Btn variant="gold" size="lg" shine={!open} onClick={openIt}>{open ? "Into the purse" : "Open it"}</Btn>}>
      <div className={`a2-rays ${open ? "" : "a2-rays--soft"}`} />
      <div className="a2-m-eyebrow">{m.title ?? "The Guild's purse"}</div>
      <h1 className="a2-m-title">{m.streak === 1 ? "A streak begins" : `${m.streak} days running`}</h1>
      <div ref={chest}><ChestArt open={open} onClick={(e?: any) => { e?.stopPropagation?.(); openIt(); }} /></div>
      {open ? (
        <motion.div className="a2-m-hero" initial={reducedMotion() ? false : { scale: 0.4, opacity: 0 }} animate={{ scale: 1, opacity: 1 }}
                    transition={{ type: "spring", stiffness: 380, damping: 18, delay: 0.25 }}>
          <img src="/assets/ui/coin.png" alt="" />
          <RollNumber value={m.coins} from={0} duration={900} format={(n) => `+${n}`} />
        </motion.div>
      ) : (
        <p className="a2-m-sub">Something is rattling in there.</p>
      )}
      <div className="a2-ladder7" aria-label={`Day ${day} of this week's streak`}>
        {Array.from({ length: 7 }, (_, i) => (
          <i key={i} className={`${i < day ? "is-on" : ""} ${i === day - 1 ? "is-today" : ""} ${bellAt(i) ? "is-bell" : ""}`} style={{ "--i": i } as React.CSSProperties}>
            {bellAt(i) ? <img src="/assets/ui/bell.png" alt={`Day ${i + 1}: a bell token`} /> : i + 1}
          </i>
        ))}
      </div>
      {open && token && tokenUp && <div ref={bell}><TokenNote t={token} from="the Guild" /></div>}
      {open && <p className="a2-m-sub">Come back tomorrow and the purse grows heavier.{nextBell != null ? ` Day ${nextBell + 1} of the track rings a bell token: an extra rush at your shop.` : ""}{heavy && m.week ? ` Week ${m.week} purses hold ${heavy} what they did in week one.` : ""}</p>}
    </MomentFrame>
  );
}
