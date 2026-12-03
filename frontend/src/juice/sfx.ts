/* Sound: every cue is synthesised with WebAudio, so there are no audio files
   to ship or load. The context is created on the first pointer or key press
   (browsers require a gesture), and mute persists in localStorage.

     import { sfx } from "../juice";
     sfx.play("coin");            // one coin landing
     sfx.play("coin", { n: 4 });  // the same cue four semitone-steps brighter
     sfx.play("fanfare");

   Add a cue by adding an entry to CUES; the Lab lists them automatically. */
import { useSyncExternalStore } from "react";

type ToneOpts = { t?: number; type?: OscillatorType; g?: number; to?: number | null; at?: number; a?: number };
type NoiseOpts = { t?: number; f?: number; q?: number; g?: number; type?: BiquadFilterType; at?: number; to?: number | null };

const MUTE_KEY = "a2_muted";
const MASTER = 0.9;

let ctx: AudioContext | null = null;
let out: GainNode | null = null;
let muted = readMuted();
const listeners = new Set<() => void>();

function readMuted(): boolean {
  try { return localStorage.getItem(MUTE_KEY) === "1"; } catch { return false; }
}

function init() {
  if (ctx) {
    if (ctx.state === "suspended") ctx.resume().catch(() => {});
    return;
  }
  const AC: typeof AudioContext | undefined =
    (window as any).AudioContext || (window as any).webkitAudioContext;
  if (!AC) return;
  try {
    ctx = new AC();
    out = ctx.createGain();
    out.gain.value = muted ? 0 : MASTER;
    const comp = ctx.createDynamicsCompressor();
    out.connect(comp);
    comp.connect(ctx.destination);
  } catch {
    ctx = null; out = null;
  }
}

function tone(f: number, { t = 0.12, type = "sine", g = 0.2, to = null, at = 0, a = 0.005 }: ToneOpts = {}) {
  if (!ctx || !out) return;
  const t0 = ctx.currentTime + at;
  const o = ctx.createOscillator();
  const v = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(f, t0);
  if (to) o.frequency.exponentialRampToValueAtTime(to, t0 + t);
  v.gain.setValueAtTime(0.0001, t0);
  v.gain.exponentialRampToValueAtTime(g, t0 + a);
  v.gain.exponentialRampToValueAtTime(0.0001, t0 + t);
  o.connect(v); v.connect(out);
  o.start(t0); o.stop(t0 + t + 0.03);
}

function noise({ t = 0.15, f = 800, q = 1, g = 0.2, type = "lowpass", at = 0, to = null }: NoiseOpts = {}) {
  if (!ctx || !out) return;
  const t0 = ctx.currentTime + at;
  const n = Math.max(1, Math.floor(ctx.sampleRate * t));
  const buf = ctx.createBuffer(1, n, ctx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
  const src = ctx.createBufferSource();
  src.buffer = buf;
  const fl = ctx.createBiquadFilter();
  fl.type = type;
  fl.frequency.setValueAtTime(f, t0);
  if (to) fl.frequency.exponentialRampToValueAtTime(to, t0 + t);
  fl.Q.value = q;
  const v = ctx.createGain();
  v.gain.setValueAtTime(g, t0);
  v.gain.exponentialRampToValueAtTime(0.0001, t0 + t);
  src.connect(fl); fl.connect(v); v.connect(out);
  src.start(t0);
}

/** n semitones above the base pitch. */
const st = (n: number) => Math.pow(2, n / 12);

/* The cue sheet. `n` is an optional step (a streak count, a coin index) that
   lifts the pitch so repeated cues climb instead of droning. */
const CUES = {
  /** a light UI tap: tabs, chips, hotspots */
  tap: (n = 0) => { tone(520 * st(n), { t: 0.04, type: "square", g: 0.04 }); noise({ t: 0.02, f: 3000, type: "highpass", g: 0.025 }); },
  /** a big button going down */
  press: () => { tone(180, { t: 0.09, to: 120, g: 0.16 }); noise({ t: 0.03, f: 1800, g: 0.05 }); },
  /** a stepper notch or ruler tick */
  tick: (n = 0) => tone(1200 * st(n), { t: 0.035, type: "square", g: 0.03 }),
  /** something appears: a card, a badge, a customer */
  pop: (n = 0) => tone(420 * st(n), { t: 0.09, to: 880 * st(n), g: 0.13 }),
  /** one coin landing in the purse */
  coin: (n = 0) => {
    const b = 1568 * st(Math.min(n, 12));
    tone(b, { t: 0.08, type: "triangle", g: 0.12 });
    tone(b * 1.5, { t: 0.2, g: 0.09, at: 0.035 });
    noise({ t: 0.03, f: 6500, type: "highpass", g: 0.035 });
  },
  /** a purse of coins tipping out */
  coins: () => { for (let i = 0; i < 6; i++) { const b = 1568 * st(i * 2); tone(b, { t: 0.07, type: "triangle", g: 0.09, at: i * 0.055 }); tone(b * 1.5, { t: 0.16, g: 0.06, at: i * 0.055 + 0.03 }); } },
  /** the till: a sale rung up */
  ching: () => [1568, 1976, 2349, 3136].forEach((f, i) => tone(f, { t: 0.22, type: "triangle", g: 0.09, at: i * 0.05 })),
  /** the shop bell */
  bell: () => { [1, 2.01, 2.76, 4.1].forEach((m, i) => tone(830 * m, { t: 1.5 - i * 0.28, g: 0.16 / (i + 1.2) })); noise({ t: 0.03, f: 5000, type: "highpass", g: 0.06 }); },
  /** a soft two-note confirmation */
  chime: () => { tone(1175, { t: 0.2, g: 0.06 }); tone(1568, { t: 0.3, g: 0.06, at: 0.09 }); },
  /** success: an errand ticked, a right answer */
  success: () => { tone(784, { t: 0.12, type: "triangle", g: 0.1 }); tone(1047, { t: 0.14, type: "triangle", g: 0.1, at: 0.08 }); tone(1568, { t: 0.28, type: "triangle", g: 0.09, at: 0.16 }); },
  /** a star earned */
  star: () => { tone(1319, { t: 0.12, g: 0.08 }); tone(1760, { t: 0.18, g: 0.08, at: 0.07 }); tone(2637, { t: 0.25, g: 0.05, at: 0.14 }); },
  /** scene travel, sheets sliding */
  whoosh: () => noise({ t: 0.25, f: 400, to: 2600, q: 0.8, type: "bandpass", g: 0.07 }),
  /** paper: a card turning over, the Crier unfolding */
  page: () => { noise({ t: 0.11, f: 2400, to: 900, q: 0.7, type: "bandpass", g: 0.07 }); noise({ t: 0.05, f: 5200, type: "highpass", g: 0.025, at: 0.05 }); },
  /** something heavy set down: a crate, a building */
  thud: () => { tone(140, { t: 0.22, to: 52, g: 0.34 }); noise({ t: 0.13, f: 280, g: 0.16 }); },
  /** an ink stamp: SOLD, a seal */
  stamp: () => { tone(95, { t: 0.22, to: 42, g: 0.45 }); noise({ t: 0.09, f: 1400, g: 0.2 }); },
  /** a chest lid creaking open */
  open: () => { tone(160, { t: 0.28, to: 310, type: "sawtooth", g: 0.035 }); noise({ t: 0.22, f: 700, to: 1800, q: 2.5, type: "bandpass", g: 0.06 }); tone(1047, { t: 0.3, g: 0.07, at: 0.24 }); tone(1568, { t: 0.4, g: 0.06, at: 0.3 }); },
  /** the big one: trophies, day done */
  fanfare: () => [523, 659, 784, 1047, 1319].forEach((f, i) => tone(f, { t: 0.34, type: "triangle", g: 0.11, at: i * 0.085 })),
  /** a rank earned: brass-ish rising fifths with a held top note */
  rankup: () => {
    [392, 523, 659, 784].forEach((f, i) => { tone(f, { t: 0.2, type: "sawtooth", g: 0.045, at: i * 0.11 }); tone(f * 2, { t: 0.22, type: "triangle", g: 0.07, at: i * 0.11 }); });
    tone(1047, { t: 0.9, type: "triangle", g: 0.12, at: 0.46 }); tone(1319, { t: 0.9, g: 0.07, at: 0.46 }); tone(1568, { t: 0.9, g: 0.05, at: 0.5 });
  },
  /** morning: three warm rising notes for the dawn report */
  dawn: () => { [392, 494, 587, 784].forEach((f, i) => { tone(f, { t: 0.7 - i * 0.08, g: 0.08, at: i * 0.16, a: 0.03 }); tone(f * 2, { t: 0.5, g: 0.025, at: i * 0.16 + 0.02, a: 0.03 }); }); },
  /** a gentle no: can't afford, wrong guess */
  deny: () => { tone(220, { t: 0.09, type: "square", g: 0.05 }); tone(175, { t: 0.14, type: "square", g: 0.05, at: 0.09 }); },
  /** a small loss: a customer walks, a miss */
  sad: () => { tone(349, { t: 0.2, to: 233, type: "triangle", g: 0.09 }); tone(233, { t: 0.3, to: 175, type: "triangle", g: 0.08, at: 0.17 }); },
  /** a drop into water: bobbers, fountains */
  plop: () => { tone(620, { t: 0.13, to: 180, g: 0.14 }); noise({ t: 0.09, f: 1200, to: 400, q: 1.2, type: "bandpass", g: 0.06, at: 0.02 }); },
  /** Pip: a quick two-syllable coo */
  coo: () => { tone(540, { t: 0.11, to: 690, type: "triangle", g: 0.07 }); tone(700, { t: 0.16, to: 560, type: "triangle", g: 0.07, at: 0.12 }); },
} satisfies Record<string, (n?: number) => void>;

export type SfxName = keyof typeof CUES;
const TABLE: Record<SfxName, (n?: number) => void> = CUES;

function emit() { listeners.forEach((l) => l()); }

export const sfx = {
  /** Every cue name, for the Lab's soundboard. */
  names: Object.keys(CUES) as SfxName[],

  /** Play a cue. Silent (and cheap) while muted or before the first gesture. */
  play(name: SfxName, opts: { n?: number } = {}) {
    if (muted) return;
    init();
    if (!ctx) return;
    try { TABLE[name](opts.n ?? 0); } catch { /* audio must never break play */ }
  },

  get muted() { return muted; },

  setMuted(next: boolean) {
    muted = next;
    try { localStorage.setItem(MUTE_KEY, next ? "1" : "0"); } catch { /* private mode */ }
    if (out) out.gain.value = next ? 0 : MASTER;
    emit();
    if (!next) sfx.play("pop", { n: 4 });
  },

  toggle() { sfx.setMuted(!muted); },

  /** Create or resume the audio context. Called on the first user gesture. */
  unlock: init,

  subscribe(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn); }; },
};

/** React hook: `const muted = useMuted()`. */
export function useMuted(): boolean {
  return useSyncExternalStore(sfx.subscribe, () => muted, () => false);
}

if (typeof window !== "undefined") {
  const unlock = () => { if (!muted) init(); };
  window.addEventListener("pointerdown", unlock, { capture: true, passive: true });
  window.addEventListener("keydown", unlock, { capture: true, passive: true });
}
