/* The instructor's backstage: dashboard, feed, interventions, pedagogy. */
import React, { useCallback, useEffect, useRef, useState } from "react";
import { api, getToken } from "./api";
import { Asset, GoodIcon, Sparkline } from "./legacy/ui";

type Notify = (msg: string, error?: boolean) => void;
type Prefill = { kind: string; params: Record<string, any> } | null;
/** Where a "This week" item lands: a lesson opened, an objective selected. */
type Focus = { lesson?: string; lo?: string; good?: string };

/** "supply_shock" -> "Supply shock" */
const titleize = (k: string) => {
  const s = k.replace(/_/g, " ");
  return s.charAt(0).toUpperCase() + s.slice(1);
};

const API_BASE = import.meta.env.VITE_API_URL || "";
const TAP = 44;          // the smallest thing a finger is asked to hit
const SMALL = 13;        // the smallest text on the console

/** Fetch a file with the session's bearer token and hand it to the browser as
    a download. A plain link cannot carry the token, so it used to land on a
    raw "missing bearer token" page. */
async function downloadFile(path: string, fallbackName: string): Promise<string> {
  const token = getToken();
  const res = await fetch(`${API_BASE}/api${path}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    cache: "no-store",
  });
  if (!res.ok) {
    let detail = res.statusText || `HTTP ${res.status}`;
    try {
      const data = await res.json();
      if (typeof data.detail === "string") detail = data.detail;
    } catch { /* keep the status text */ }
    if (res.status === 401) detail = "Your session has expired. Sign in again to export.";
    throw new Error(detail);
  }
  const named = /filename="?([^";]+)"?/.exec(res.headers.get("Content-Disposition") || "");
  const name = named?.[1] || fallbackName;
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  return name;
}

/** The Gini coefficient of the class's net worth, on its own 0 to 1 scale
    (the server stores basis points; an economist reads 0.21, never 2079). */
const giniOf = (v: any): number =>
  typeof v?.gini === "number" ? v.gini : Math.round((v?.gini_bp || 0) / 100) / 100;

function GiniLine({ vitals }: { vitals: any[] }) {
  const pts = (vitals || []).map(giniOf);
  if (pts.length < 2) return <div className="muted">not enough history yet</div>;
  const W = 340, H = 56, lo = Math.min(...pts), hi = Math.max(...pts), last = pts[pts.length - 1];
  const top = Math.max(0.5, Math.ceil(hi * 10) / 10);       // the axis starts at 0, always
  const X = (i: number) => 4 + (i / (pts.length - 1)) * (W - 50);
  const Y = (g: number) => H - 8 - (g / top) * (H - 20);
  const line = pts.map((g, i) => `${X(i).toFixed(1)},${Y(g).toFixed(1)}`).join(" ");
  return (
    <div>
      <svg className="sparkline" width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img"
           aria-label={`Gini coefficient of net worth, now ${last.toFixed(2)}`}
           style={{ maxWidth: "100%", height: "auto" }}>
        <line x1={4} x2={W - 46} y1={Y(0)} y2={Y(0)} stroke="#3b3023" strokeOpacity={0.25} />
        <polygon points={`${X(0)},${Y(0)} ${line} ${X(pts.length - 1)},${Y(0)}`} fill="#c4633e" opacity={0.12} />
        <polyline fill="none" stroke="#c4633e" strokeWidth={2.2} strokeLinejoin="round"
                  strokeLinecap="round" points={line} />
        <circle cx={X(pts.length - 1)} cy={Y(last)} r={3.4} fill="#c4633e" stroke="#fffdf6" strokeWidth={1.4} />
        <text x={X(pts.length - 1) + 7} y={Y(last) + 4} fontSize={13} fontWeight={700}
              fill="#3b3023">{last.toFixed(2)}</text>
        <text x={4} y={12} fontSize={10} fill="#6b5d49">{top.toFixed(1)}</text>
        <text x={4} y={H - 1} fontSize={10} fill="#6b5d49">0</text>
      </svg>
      <div className="muted" style={{ fontSize: SMALL, lineHeight: 1.4, marginBottom: 6 }}>
        {last.toFixed(2)} today; between {lo.toFixed(2)} and {hi.toFixed(2)} so far this term.
        0 means every merchant holds the same net worth, 1 means one merchant holds it all.
        This is a Gini of net worth, so wealth is the like-for-like comparison: across US
        households it is roughly 0.8, against about 0.4 for income after taxes and transfers.
      </div>
    </div>
  );
}

/** One good's day prices, with the days demand went unfilled marked under
    the line: a bar per day, as tall as the units that found no seller. A
    binding price ceiling shows here the night it is decreed. */
function PriceCard({ good, pts }: { good: string; pts: any[] }) {
  const seen = (pts || []).filter((p) => p.close != null);
  const short = (pts || []).filter((p) => (p.unfilled || 0) > 0);
  const W = 210, H = 56, B = 18;                       // B: the band the bars stand in
  const days = (pts || []).map((p) => p.day);
  const d0 = Math.min(...days), d1 = Math.max(...days);
  const X = (day: number) => 3 + ((day - d0) / Math.max(1, d1 - d0)) * (W - 6);
  const lo = Math.min(...seen.map((p) => p.close)), hi = Math.max(...seen.map((p) => p.close));
  const Y = (v: number) => H - 4 - ((v - lo) / Math.max(1, hi - lo)) * (H - 10);
  const top = Math.max(1, ...short.map((p) => p.unfilled));
  const last = seen[seen.length - 1];
  // The day a ceiling was decreed, the day's trades were done before it: the
  // price in force is the ceiling, and the day price is what came before.
  const decree = last && last.ceiling != null && last.before_decree;
  const worst = short.reduce((a: any, p: any) => (!a || p.unfilled >= a.unfilled ? p : a), null);
  const latest = short[short.length - 1];
  return (
    <div style={{ flex: "1 1 200px" }}>
      <div className="kicker" style={{ fontSize: SMALL }}>
        <GoodIcon good={good} size={16} /> {good}
        {!last ? "" : decree ? ` · ${last.ceiling} ceiling` : ` · ${last.close}`}</div>
      {decree && <div className="muted" style={{ fontSize: SMALL, lineHeight: 1.35 }}>
        Day {last.day} traded at {last.close} before the decree.</div>}
      {seen.length < 2 ? <div className="muted" style={{ fontSize: SMALL }}>not enough history yet</div> : (
        <svg className="sparkline" width={W} height={H + (short.length ? B : 0)}
             viewBox={`0 0 ${W} ${H + (short.length ? B : 0)}`} role="img"
             style={{ maxWidth: "100%", height: "auto" }}
             aria-label={`${good} day prices${latest ? `; unfilled demand of ${unitsWord(latest.unfilled)} on day ${latest.day}` : ""}`}>
          <polyline fill="none" stroke="#5c7a4f" strokeWidth={2} strokeLinejoin="round"
                    strokeLinecap="round"
                    points={seen.map((p) => `${X(p.day).toFixed(1)},${Y(p.close).toFixed(1)}`).join(" ")} />
          {short.length > 0 && <line x1={3} x2={W - 3} y1={H + B - 1} y2={H + B - 1}
                                     stroke="#3b3023" strokeOpacity={0.25} />}
          {short.map((p) => (
            <rect key={p.day} x={X(p.day) - 2.5} width={5} rx={1}
                  y={H + B - 1 - Math.max(2, (p.unfilled / top) * (B - 3))}
                  height={Math.max(2, (p.unfilled / top) * (B - 3))} fill="#c4633e">
              <title>{`Day ${p.day}: demand for ${unitsWord(p.unfilled)} went unfilled`}</title>
            </rect>
          ))}
        </svg>
      )}
      {latest && (
        <div style={{ fontSize: SMALL, lineHeight: 1.35, color: "var(--terracotta-dark)", fontWeight: 600 }}>
          Unfilled demand: {unitsWord(latest.unfilled)} on day {latest.day}
          {worst && worst.day !== latest.day ? ` (most: ${worst.unfilled} on day ${worst.day})` : ""}
        </div>
      )}
    </div>
  );
}

function unitsWord(n: number): string {
  return `${n} ${n === 1 ? "unit" : "units"}`;
}

function copyText(text: string, notify: Notify, done: string) {
  const p = navigator.clipboard?.writeText(text);
  if (p) p.then(() => notify(done)).catch(() => notify("Copying is blocked in this browser.", true));
  else notify("Copying is not available in this browser.", true);
}

const mailto = (email: string, nudge?: { subject: string; body: string }) =>
  `mailto:${email}?subject=${encodeURIComponent(nudge?.subject || "Checking in")}` +
  `&body=${encodeURIComponent(nudge?.body || "")}`;

// -- small controls (no native selects, no bare number boxes) ----------------------

/** A number with a minus and a plus either side. Typing is allowed too. */
function Stepper({ value, onChange, min = 0, max = 100000, step = 1, label, suffix, optional }: {
  value: number | ""; onChange: (v: number | "") => void; min?: number; max?: number;
  step?: number; label: string; suffix?: string; optional?: boolean;
}) {
  const places = step < 1 ? 1 : 0;
  const show = (v: number | "") => (v === "" || v == null ? "" : String(+(+v).toFixed(places)));
  const [text, setText] = useState(show(value));
  useEffect(() => { setText(show(value)); }, [value]);   // eslint-disable-line
  const clamp = (n: number) => +Math.min(max, Math.max(min, n)).toFixed(places);
  const commit = (raw: string) => {
    if (raw.trim() === "") { if (optional) onChange(""); else setText(show(value)); return; }
    const n = Number(raw);
    if (Number.isFinite(n)) onChange(clamp(n)); else setText(show(value));
  };
  const bump = (dir: number) => onChange(clamp((value === "" ? min : +value) + dir * step));
  const side: React.CSSProperties = { minWidth: TAP, minHeight: TAP, padding: 0, fontSize: 20, lineHeight: 1 };
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
      <button type="button" className="quiet" style={side} aria-label={`${label}: less`}
              onClick={() => bump(-1)}>−</button>
      <input type="text" inputMode={places ? "decimal" : "numeric"} aria-label={label} value={text}
             style={{ width: 78, minHeight: TAP, textAlign: "center" }}
             onChange={(e) => setText(e.target.value)} onBlur={(e) => commit(e.target.value)}
             onKeyDown={(e) => { if (e.key === "Enter") commit((e.target as HTMLInputElement).value); }} />
      <button type="button" className="quiet" style={side} aria-label={`${label}: more`}
              onClick={() => bump(1)}>+</button>
      {suffix && <span className="muted" style={{ fontSize: SMALL }}>{suffix}</span>}
    </span>
  );
}

/** One choice from a handful, as a row of buttons. */
function Chips<T extends string | number | boolean>({ options, value, onChange, label }: {
  options: [T, React.ReactNode][]; value: T | null; onChange: (v: T) => void; label: string;
}) {
  return (
    <div role="radiogroup" aria-label={label} style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
      {options.map(([v, text]) => (
        <button key={String(v)} type="button" role="radio" aria-checked={v === value}
                className={v === value ? "wood" : "quiet"}
                style={{ minHeight: TAP, padding: "6px 14px", fontSize: 13.5 }}
                onClick={() => onChange(v)}>{text}</button>
      ))}
    </div>
  );
}

/** One choice from a long list (a class of 120): a button that opens a
    searchable list in place. */
function Picker({ options, value, onChange, label, placeholder }: {
  options: [string, string][]; value: string; onChange: (v: string) => void;
  label: string; placeholder: string;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const current = options.find(([v]) => v === value);
  const shown = options.filter(([, t]) => t.toLowerCase().includes(q.trim().toLowerCase())).slice(0, 80);
  const choose = (v: string) => { onChange(v); setOpen(false); setQ(""); };
  return (
    <div style={{ position: "relative", display: "inline-block", minWidth: 230, maxWidth: "100%" }}>
      <button type="button" className="quiet" aria-haspopup="listbox" aria-expanded={open}
              aria-label={label} style={{ minHeight: TAP, width: "100%", textAlign: "left" }}
              onClick={() => setOpen(!open)}>
        {current ? current[1] : placeholder}</button>
      {open && (
        <div style={{ position: "absolute", zIndex: 30, top: "100%", left: 0, right: 0, marginTop: 4,
                      background: "#fffdf6", border: "1px solid var(--parchment-edge)",
                      borderRadius: 12, boxShadow: "0 10px 30px -10px rgba(18,14,6,0.45)",
                      padding: 8, maxHeight: 320, overflowY: "auto" }}>
          {options.length > 8 && (
            <input type="text" aria-label={`Search ${label}`} placeholder="Type to search"
                   value={q} onChange={(e) => setQ(e.target.value)}
                   style={{ width: "100%", minHeight: TAP, marginBottom: 6, boxSizing: "border-box" }} />
          )}
          <div role="listbox" aria-label={label}>
            {shown.map(([v, t]) => (
              <div key={v} role="option" aria-selected={v === value} tabIndex={0}
                   onClick={() => choose(v)}
                   onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") choose(v); }}
                   style={{ minHeight: TAP, display: "flex", alignItems: "center", padding: "0 10px",
                            borderRadius: 8, cursor: "pointer", fontSize: 14,
                            background: v === value ? "rgba(122,148,96,0.2)" : undefined }}>{t}</div>
            ))}
            {shown.length === 0 && <div className="muted" style={{ padding: 10 }}>No match.</div>}
          </div>
        </div>
      )}
    </div>
  );
}

// The console's own few rules. (theme.css turns `.place-tile` into the phone's
// bottom-bar tabs under 760px, so tiles inside a panel use `.ic-tile`.)
const CONSOLE_CSS = `
.ic-tile { background: rgba(248,242,226,0.96); border: 1px solid rgba(217,203,168,0.8);
  border-radius: 12px; padding: 10px 12px; text-align: left; cursor: pointer; color: var(--ink);
  min-height: 44px; box-sizing: border-box; box-shadow: var(--shadow-soft); font-size: 13px;
  line-height: 1.35; user-select: none; }
.ic-tile b { font-size: 14px; }
.ic-tile:focus-visible { outline: 3px solid var(--gold); outline-offset: 1px; }
.ic-tile.active { background: #fffdf6; box-shadow: 0 0 0 2px var(--gold), var(--shadow-soft); }
.ic-tile.on { background: var(--wood); color: var(--parchment); }
.ic-form { display: grid; grid-template-columns: minmax(90px, 150px) 1fr; gap: 10px 14px;
  align-items: center; margin-top: 10px; }
.ic-form > label { font-weight: 600; font-size: 13px; text-align: right; }
@media (max-width: 620px) {
  .ic-form { grid-template-columns: 1fr; gap: 4px 0; }
  .ic-form > label { text-align: left; margin-top: 8px; }
}
.ic .plaque, .ic .tag, .ic .kicker, .ic .muted { font-size: 13px; }
.ic a.ic-link { display: inline-block; padding: 12px 0; min-height: 20px; white-space: nowrap;
  color: var(--ink); font-weight: 600; text-decoration: underline;
  text-decoration-color: var(--gold); text-underline-offset: 3px; }
.ic a.ic-link:hover, .ic a.ic-link:focus-visible { color: var(--wood); }
@media (prefers-reduced-motion: reduce) { .ic-tile { transition: none; } }
/* A heatmap column header: the whole header is the button, so Tab reaches it. */
.ic button.ic-colbtn { display: block; width: 100%; min-width: 28px; padding: 4px 2px; margin: 0;
  background: none; box-shadow: none; border: 0; border-radius: 6px 6px 0 0; color: inherit;
  font: inherit; letter-spacing: normal; cursor: pointer; transition: none; }
.ic button.ic-colbtn:hover { background: rgba(122,148,96,0.12); filter: none; transform: none; box-shadow: none; }
.ic button.ic-colbtn:focus-visible { outline: 3px solid var(--gold); outline-offset: -3px; }
/* 16px fields: smaller text makes iPhone Safari zoom the page on focus. */
.ic input:where(:not([class*="a2-"])), .ic textarea:where(:not([class*="a2-"])) { font-size: 16px; }
/* Large monitors: a wider console, then larger type, instead of a narrow
   column of small cells in a sea of painted background. */
@media (min-width: 1500px) { .shell:has(.ic) { max-width: 1600px; } }
@media (min-width: 1800px) { .shell:has(.ic) { max-width: 1440px; zoom: 1.15; } }
@media (min-width: 2200px) { .shell:has(.ic) { max-width: 1400px; zoom: 1.3; } }
@media (min-width: 2800px) { .shell:has(.ic) { max-width: 1400px; zoom: 1.6; } }
`;

export function InstructorScreen({ wid, notify, tab: tabProp, setTab: setTabProp }: {
  wid: string; notify: Notify;
  tab?: string; setTab?: (t: string) => void;  // optionally controlled (tour)
}) {
  const [tabState, setTabState] = useState("dashboard");
  const tab = tabProp ?? tabState;
  const setTab = setTabProp ?? setTabState;
  const [prefill, setPrefill] = useState<Prefill>(null);
  const [focus, setFocus] = useState<Focus>({});
  const tabs: [string, string][] = [
    ["dashboard", "Dashboard"], ["feed", "Feed"], ["interventions", "Interventions"],
    ["heatmap", "Mastery"], ["gradebook", "Gradebook"], ["playbook", "Playbook"], ["finale", "Project & Wars"]];

  function respond(kind: string, params: Record<string, any>) {
    setPrefill({ kind, params });
    setTab("interventions");
  }
  function go(t: string, f?: Focus) {
    setFocus(f || {});
    setTab(t);
  }

  return (
    <div className="col ic">
      <style>{CONSOLE_CSS}</style>
      <div className="places" role="tablist" aria-label="Instructor console">
        {tabs.map(([t, label]) => (
          <div key={t} className={`place-tile ${tab === t ? "active" : ""}`}
               role="tab" aria-selected={tab === t} tabIndex={0}
               style={{ minHeight: TAP, fontSize: SMALL, display: "flex", alignItems: "center",
                        justifyContent: "center", padding: "6px 8px", boxSizing: "border-box" }}
               onClick={() => go(t)}
               onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") go(t); }}>{label}</div>
        ))}
      </div>
      {tab === "dashboard" && <Dashboard wid={wid} notify={notify} go={go} />}
      {tab === "feed" && <Feed wid={wid} notify={notify} onRespond={respond}
                               onRoster={() => go("dashboard")} />}
      {tab === "interventions" &&
        <Interventions wid={wid} notify={notify} prefill={prefill} focus={focus} />}
      {tab === "heatmap" && <Heatmap wid={wid} focusLo={focus.lo} />}
      {tab === "gradebook" && <Gradebook wid={wid} notify={notify} />}
      {tab === "playbook" && <Playbook wid={wid} notify={notify} />}
      {tab === "finale" && <Finale wid={wid} />}
    </div>
  );
}

function RulesChips({ rules, fishing, day }: { rules: any; fishing?: any; day: number }) {
  // Painted icons only (public/assets/ui); a chip without one is plain text.
  const chips: { icon: string; label: string; cls: string }[] = [];
  // A supply shock changes what the class gathers until the close of day `until - 1`.
  Object.entries(rules?.yields || {}).forEach(([g, y]: [string, any]) => {
    if (y && typeof y.mult === "number" && y.mult !== 1 && y.until > day)
      chips.push({ icon: "ui/icon_shock",
                   label: `${g} gathering at ${Math.round(y.mult * 100)}% through day ${y.until - 1}`,
                   cls: y.mult < 1 ? "heat-bad" : "heat-good" });
  });
  Object.entries(rules?.ceilings || {}).forEach(([g, p]) =>
    chips.push({ icon: "ui/icon_ceiling", label: `${g} ceiling ${p}`, cls: "heat-bad" }));
  Object.entries(rules?.floors || {}).forEach(([g, p]) =>
    chips.push({ icon: "ui/icon_floor", label: `${g} floor ${p}`, cls: "heat-good" }));
  Object.entries(rules?.taxes || {}).forEach(([g, t]) =>
    chips.push({ icon: "ui/icon_tax", label: `${g} tax ${t} a unit`, cls: "" }));
  Object.entries(rules?.subsidies || {}).forEach(([g, s]) =>
    chips.push({ icon: "ui/icon_subsidy", label: `${g} subsidy ${s} a unit`, cls: "" }));
  if (rules?.smog_tax_per_unit)
    chips.push({ icon: "ui/icon_levy", label: `soot levy ${rules.smog_tax_per_unit} a unit of smoke`, cls: "" });
  if (fishing?.closed)
    chips.push({ icon: "ui/icon_fish_closed", label: "fishery closed", cls: "heat-bad" });
  if (fishing?.quota)
    chips.push({ icon: "ui/icon_quota", label: `fishing quota ${fishing.quota} per merchant per day`, cls: "" });
  if (chips.length === 0)
    return <span className="muted">No shocks, price controls, taxes, subsidies or fishery rules in force.</span>;
  return <>{chips.map((c) => (
    <span key={`${c.icon}${c.label}`} className={`tag ${c.cls}`} style={{ fontSize: SMALL }}>
      <Asset slot={c.icon} glyph="" size={16} alt="" /> {c.label}</span>))}</>;
}

/** The half hour: what is worth the instructor's time this week, with rough
    minutes and a way to each (GET /instructor/this-week). */
function ThisWeek({ wid, go }: { wid: string; go: (tab: string, f?: Focus) => void }) {
  const [tw, setTw] = useState<any>(null);
  useEffect(() => {
    api.get(`/worlds/${wid}/instructor/this-week`).then(setTw).catch(() => setTw(null));
  }, [wid]);
  if (!tw) return null;
  return (
    <div className="panel">
      <div style={{ display: "flex", alignItems: "baseline", gap: 10, flexWrap: "wrap" }}>
        <h3 style={{ margin: 0 }}>This week</h3>
        <span className="plaque">Week {tw.week}, about {tw.minutes} minutes</span>
        {tw.concept && <span className="muted">{tw.concept}</span>}
      </div>
      <div style={{ display: "grid", gap: 12, marginTop: 12,
                    gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 250px), 1fr))" }}>
        {tw.items.map((it: any, i: number) => (
          <div key={it.key} style={{ display: "flex", flexDirection: "column", gap: 6,
                                     background: "#fffdf6", border: "1px solid var(--parchment-edge)",
                                     borderRadius: 12, padding: "12px 14px" }}>
            <div style={{ display: "flex", gap: 8, alignItems: "baseline" }}>
              <span aria-hidden style={{ fontWeight: 800, color: "var(--terracotta-dark)", fontSize: 18 }}>{i + 1}</span>
              <b style={{ fontSize: 15, lineHeight: 1.3 }}>{it.title}</b>
            </div>
            <div className="muted" style={{ fontSize: SMALL }}>
              {it.minutes ? `About ${it.minutes} minutes` : "Nothing to do here this week"}</div>
            {it.detail && <div style={{ fontSize: 13.5, lineHeight: 1.45 }}>{it.detail}</div>}
            {(it.students || []).map((s: any) => (
              <div key={s.player_id} style={{ fontSize: 13.5, lineHeight: 1.45 }}>
                <b>{s.merchant}</b>: {s.reasons.join("; ")}.{" "}
                {s.email && <a className="ic-link" href={mailto(s.email, s.nudge)}>Email {s.merchant.split(" ")[0]} a note</a>}
              </div>
            ))}
            {it.more > 0 && <div className="muted" style={{ fontSize: SMALL }}>
              {it.more} more on the Feed.</div>}
            {it.action && (
              <button className="quiet" style={{ marginTop: "auto", minHeight: TAP, alignSelf: "flex-start" }}
                      onClick={() => go(it.tab, { lesson: it.lesson_id, lo: it.lo_id, good: it.good })}>
                {it.action}</button>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

function Dashboard({ wid, notify, go }: {
  wid: string; notify: Notify; go: (tab: string, f?: Focus) => void;
}) {
  const [data, setData] = useState<any>(null);
  const load = useCallback(
    () => api.get(`/worlds/${wid}/instructor/dashboard`).then(setData).catch(() => {}),
    [wid]);
  useEffect(() => { load(); }, [load]);
  const [busy, setBusy] = useState(false);
  const [ending, setEnding] = useState(false);
  if (!data) return <div className="panel">Loading…</div>;

  async function act(path: string, body?: any, msg = "Done.") {
    if (busy) return;
    setBusy(true);
    try { await api.post(path, body); notify(msg); }
    catch (e: any) { notify(e.message, true); }
    // Reload either way: after a refusal the buttons must show the real day.
    await load();
    setBusy(false);
  }

  const w = data.world;
  return (
    <div className="col">
      <ThisWeek wid={wid} go={go} />
      <div className="row">
        <div className="panel grow">
          <h3>World vitals</h3>
          <div className="row" style={{ gap: 8, alignItems: "center" }}>
            <span className="plaque">Week {w.week}</span>
            <span className="plaque">Day {w.day}</span>
            <span className="plaque">{w.state.charAt(0).toUpperCase() + w.state.slice(1)}</span>
            <button className="quiet" style={{ minHeight: TAP }}
                    onClick={() => copyText(w.join_code, notify, "Join code copied.")}>
              Join code: <b>{w.join_code}</b> (copy)</button>
            {w.smog > 0 && <span className="plaque">
              <Asset slot="ui/icon_smog" glyph="" size={16} alt="" /> Smog {w.smog}</span>}
            <span className="plaque" title="fish stock">
              <GoodIcon good="fish" size={16} /> {w.fish_stock} fish in the harbour</span>
            {w.demo && <span className="plaque"
              title="Shared demo world: lifecycle buttons are disabled; interventions work.">
              <Asset slot="ui/icon_flask" glyph="" size={16} alt="" /> Demo world</span>}
          </div>
          {w.demo ? (
            <div className="muted" style={{ marginTop: 10 }}>
              This shared demo world runs and reseeds itself nightly, so the
              lifecycle controls are disabled here. Interventions and lessons
              remain available.
            </div>
          ) : (
            <div className="row" style={{ marginTop: 10, gap: 8, alignItems: "center" }}>
              {/* expected_day / expected_week: the server refuses a second
                  click that would close the next day or skip a week. */}
              <button disabled={busy} style={{ minHeight: TAP }} onClick={() =>
                act(`/worlds/${wid}/instructor/close-day`, { expected_day: w.day },
                    `Day ${w.day} closed.`)}>
                Run daily close</button>
              <button className="wood" disabled={busy} style={{ minHeight: TAP }} onClick={() =>
                act(`/worlds/${wid}/instructor/advance-week`, { expected_week: w.week },
                    `Week ${w.week} closed; week ${w.week + 1} is open.`)}>
                Advance week</button>
              {!ending ? (
                <button className="quiet" disabled={busy} style={{ minHeight: TAP }}
                        onClick={() => setEnding(true)}>End world…</button>
              ) : (
                <span style={{ display: "inline-flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                  <span style={{ fontSize: 13.5 }}>Ending stops trading and sends students their recaps.</span>
                  <button className="sell" disabled={busy} style={{ minHeight: TAP }} onClick={() => {
                    setEnding(false);
                    act(`/worlds/${wid}/instructor/state`, { state: "epilogue" }, "World moved to epilogue.");
                  }}>End the world now</button>
                  <button className="quiet" style={{ minHeight: TAP }} onClick={() => setEnding(false)}>Keep it running</button>
                </span>
              )}
            </div>
          )}
          <div style={{ marginTop: 8 }}><RulesChips rules={w.market_rules} fishing={w.fishing_rules} day={w.day} /></div>
        </div>
        <div className="panel grow">
          <h3>Vitals over time</h3>
          <div className="kicker" style={{ fontSize: SMALL }}>trade volume</div>
          <Sparkline points={data.vitals.map((v: any) => v.volume)} width={340} height={56} />
          <div className="kicker" style={{ fontSize: SMALL }}>wealth inequality (Gini coefficient)</div>
          <GiniLine vitals={data.vitals} />
          <div className="kicker" style={{ fontSize: SMALL }}>fish stock</div>
          <Sparkline points={data.vitals.map((v: any) => v.fish_stock)} width={340}
                     height={56} stroke="#4a7a96" />
        </div>
      </div>
      <div className="row">
        <div className="panel grow">
          <h3>Price charts</h3>
          <div className="muted" style={{ fontSize: SMALL, marginBottom: 6 }}>
            Each line is a good's day price, the figure the students' Market board, the Crier
            and Call It show. A bar under a line marks a day on which buyers at the going
            (or legal) price found nothing to buy: unfilled demand, in units.</div>
          <div className="row">
            {Object.entries(data.charts)
              .sort(([, a]: [string, any], [, b]: [string, any]) =>
                Number(b.some((p: any) => p.unfilled > 0)) - Number(a.some((p: any) => p.unfilled > 0)))
              .map(([good, pts]: [string, any]) => <PriceCard key={good} good={good} pts={pts} />)}
          </div>
        </div>
        <div className="panel" style={{ flex: "1 1 300px", maxWidth: 420 }}>
          <h3>Students</h3>
          <div className="muted" style={{ fontSize: SMALL, marginBottom: 4 }}>
            Purse in coppers and the last day each student was active.</div>
          {data.roster.map((p: any) => (
            <div key={p.player_id} style={{ display: "flex", gap: 8, fontSize: 14 }}>
              <span style={{ flex: 1 }}>{p.merchant}</span>
              <span className="muted">{p.coins.toLocaleString()}</span>
              <span className={w.day - p.last_active_day >= 5 ? "heat-bad" : "muted"}
                    title="last active">
                day {p.last_active_day}
              </span>
            </div>
          ))}
        </div>
      </div>
      {w.demo ? <RosterDemoPanel /> : <RosterPanel wid={wid} notify={notify} />}
    </div>
  );
}

/** Who may join: open (the class code is enough), an allow-list of email
    addresses, or one personal code per student. Choosing a mode opens its
    list; nothing changes for students until the instructor confirms. */
const ROSTER_MODES: [string, string, string][] = [
  ["open", "Open", "Anyone with the class join code can join."],
  ["emails", "Email allow-list",
   "Only the addresses on your list can join, each after signing in with the link emailed to it."],
  ["codes", "Personal codes", "Each student joins with a code of their own, usable once."],
];

/** The demo world's roster panel: what the controls are, with nothing to press. */
function RosterDemoPanel() {
  return (
    <div className="panel">
      <h3>Class roster and joining</h3>
      <div className="muted" style={{ marginBottom: 8 }}>
        In your own class you choose who may join. Joining is open by default;
        a roster limits a large section to the people you list and stops
        anyone joining twice. An email list can be pasted in or imported from
        a CSV roster file, and personal codes are generated here and copied
        out, one per student.
      </div>
      <div className="row" style={{ gap: 8 }}>
        {ROSTER_MODES.map(([m, name, hint]) => (
          <div key={m} className="ic-tile" aria-disabled="true"
               style={{ flex: "1 1 200px", cursor: "default", opacity: 0.8 }}>
            <b>{name}</b>{m === "open" && <span> (in force)</span>}
            <div>{hint}</div>
          </div>
        ))}
      </div>
      <div style={{ marginTop: 10, fontSize: 14 }}>
        Disabled in the shared demo; live in your own class.
      </div>
    </div>
  );
}

function RosterPanel({ wid, notify }: { wid: string; notify: Notify }) {
  const [r, setR] = useState<any>(null);
  const [emails, setEmails] = useState("");
  const [seats, setSeats] = useState<number | "">(30);
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    api.get(`/worlds/${wid}/instructor/roster`).then(setR).catch(() => {});
  }, [wid]);
  if (!r) return null;

  async function save(body: any, msg: string): Promise<boolean> {
    setBusy(true);
    let ok = false;
    try {
      const out = await api.post(`/worlds/${wid}/instructor/roster`, body);
      setR(out);
      ok = true;
      if (out.rejected?.length)
        notify(`Not valid addresses, skipped: ${out.rejected.slice(0, 5).join(", ")}`, true);
      else if (out.imported)
        notify(`${out.imported.found} addresses found in the file, ${out.imported.added} added to the list.`);
      else notify(msg);
    } catch (e: any) { notify(e.message, true); }
    setBusy(false);
    return ok;
  }
  async function importFile(file: File | undefined) {
    if (!file) return;
    const text = await file.text();
    await save({ import_text: text }, "Roster file imported.");
    if (fileRef.current) fileRef.current.value = "";
  }
  const modes = ROSTER_MODES;
  const label = (m: string) => modes.find(([x]) => x === m)![1];
  const view = pending ?? r.mode;                 // the list on show
  const changing = pending !== null && pending !== r.mode;
  const listed = r.counts.listed_emails, codes = r.counts.seats;
  const empty = pending === "emails" ? listed === 0 : pending === "codes" ? codes === 0 : false;
  const freeSeats = r.seats.filter((x: any) => !x.claimed);
  const turnOn = async (allowEmpty: boolean) => {
    const m = pending!;
    const ok = await save({ mode: m, allow_empty: allowEmpty },
      m === "open" ? "The roster is off: the class code is enough to join."
        : `Roster on: ${label(m).toLowerCase()}.`);
    if (ok) setPending(null);
  };
  return (
    <div className="panel">
      <h3>Class roster and joining</h3>
      <div className="muted" style={{ marginBottom: 8 }}>
        Joining is open by default: the class code is all a student needs. A
        roster limits the class to the people you list, which suits a large
        section and stops anyone joining twice. Students already in the class
        always stay in it. Choosing a mode below shows its list; nothing
        changes until you confirm.
      </div>
      <div className="row" style={{ gap: 8 }} role="radiogroup" aria-label="Who may join">
        {modes.map(([m, name, hint]) => (
          <div key={m} role="radio" aria-checked={r.mode === m} tabIndex={0}
               className={`ic-tile ${view === m ? "active" : ""}`}
               style={{ flex: "1 1 200px", opacity: busy ? 0.6 : 1 }}
               onClick={() => !busy && setPending(m === r.mode ? null : m)}
               onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") setPending(m === r.mode ? null : m); }}>
            <b>{name}</b>{r.mode === m && <span> (in force)</span>}
            <div>{hint}</div>
          </div>
        ))}
      </div>

      {changing && (
        <div className="moment-card notable" style={{ marginTop: 12 }}>
          {pending === "open" ? (
            <div style={{ fontSize: 14 }}>
              Turn the roster off? Anyone with the class code <b>{r.join_code}</b> will be able to join.</div>
          ) : pending === "emails" ? (
            <div style={{ fontSize: 14 }}>
              {empty
                ? <>The allow-list is empty. Add the class's addresses below first: turned on as it
                   stands, it would refuse every new student.</>
                : <>Turn on the email allow-list with <b>{listed} listed</b> ({r.counts.emails_joined} already
                   joined)? A new student whose address is not on the list will be refused.
                   The {r.counts.members} already in the class stay.</>}
            </div>
          ) : (
            <div style={{ fontSize: 14 }}>
              {empty
                ? <>There are no personal codes yet. Generate them below first: turned on as it
                   stands, this would refuse every new student.</>
                : <>Turn on personal codes with <b>{codes} codes</b> ({r.counts.seats_claimed} used)? The plain
                   class code will stop working for new students. The {r.counts.members} already in
                   the class stay.</>}
            </div>
          )}
          <div className="row" style={{ gap: 8, marginTop: 8, alignItems: "center" }}>
            <button disabled={busy || empty} style={{ minHeight: TAP }} onClick={() => turnOn(false)}>
              {pending === "open" ? "Turn the roster off"
                : pending === "emails" ? `Turn on the allow-list (${listed} listed)`
                : `Turn on personal codes (${codes} codes)`}</button>
            <button className="quiet" style={{ minHeight: TAP }} onClick={() => setPending(null)}>
              Leave it {r.mode === "open" ? "open" : "as it is"}</button>
            {empty && (
              <button className="quiet" disabled={busy} style={{ minHeight: TAP }} onClick={() => turnOn(true)}>
                Close joining to everyone new</button>
            )}
          </div>
        </div>
      )}

      {view === "emails" && (
        <div style={{ marginTop: 12 }}>
          <div className="row" style={{ alignItems: "flex-start", gap: 10 }}>
            <textarea rows={4} style={{ flex: "1 1 300px", minWidth: 0 }} value={emails}
                      aria-label="Addresses to add"
                      placeholder="Paste addresses, one per line or separated by commas"
                      onChange={(e) => setEmails(e.target.value)} />
            <div className="col" style={{ gap: 6, flex: "0 1 280px" }}>
              <button disabled={busy || !emails.trim()} style={{ minHeight: TAP }} onClick={async () => {
                if (await save({ add_emails: emails }, "Addresses added to the list.")) setEmails("");
              }}>Add to the list</button>
              <button className="quiet" disabled={busy} style={{ minHeight: TAP }}
                      onClick={() => fileRef.current?.click()}>
                Import a roster file (CSV)</button>
              <input ref={fileRef} type="file" accept=".csv,.txt,.tsv,text/csv,text/plain" hidden
                     aria-label="Roster file" onChange={(e) => importFile(e.target.files?.[0])} />
              <button className="quiet" disabled={busy} style={{ minHeight: TAP }} onClick={() =>
                save({ list_current: true }, "Everyone already in the class is on the list.")}>
                Add everyone already in the class ({r.counts.members})</button>
            </div>
          </div>
          <div className="muted" style={{ fontSize: SMALL, margin: "8px 0 4px" }}>
            {listed} on the list, {r.counts.emails_joined} joined. A roster exported from your
            LMS or registrar works as it is: every address in the file is taken and the
            other columns are ignored.</div>
          <div style={{ maxHeight: 200, overflowY: "auto" }}>
            {r.emails.map((e: any) => (
              <div key={e.email} style={{ display: "flex", gap: 8, fontSize: 13.5, alignItems: "center" }}>
                <span style={{ flex: 1, overflowWrap: "anywhere" }}>{e.email}</span>
                <span className="muted">{e.joined ? "joined" : "not yet joined"}</span>
                <button className="quiet" style={{ minHeight: 36, padding: "4px 10px", fontSize: SMALL }}
                        onClick={() => save({ remove_emails: [e.email] }, "Removed.")}>Remove</button>
              </div>
            ))}
          </div>
        </div>
      )}

      {view === "codes" && (
        <div style={{ marginTop: 12 }}>
          <div className="row" style={{ alignItems: "center", gap: 8 }}>
            <span style={{ fontSize: 14 }}>Generate</span>
            <Stepper value={seats} onChange={setSeats} min={1} max={200} step={5} label="Codes to generate" />
            <span style={{ fontSize: 14 }}>personal codes</span>
            <button disabled={busy || seats === ""} style={{ minHeight: TAP }} onClick={() =>
              save({ new_seats: seats }, `${seats} personal codes generated.`)}>Generate</button>
            {freeSeats.length > 0 && (
              <button className="quiet" style={{ minHeight: TAP }} onClick={() => copyText(
                freeSeats.map((x: any) => x.join_with).join("\n"), notify,
                `${freeSeats.length} unused codes copied, one per line.`)}>
                Copy unused codes</button>
            )}
          </div>
          <div className="muted" style={{ fontSize: SMALL, margin: "8px 0 4px" }}>
            {codes} codes, {r.counts.seats_claimed} used. A student types the
            whole code (for example {r.join_code}-ABC234) into the join box.</div>
          <div style={{ maxHeight: 200, overflowY: "auto", columns: "3 220px" }}>
            {r.seats.map((x: any) => (
              <div key={x.seat} style={{ fontSize: SMALL, breakInside: "avoid" }}>
                <code>{x.join_with}</code>{" "}
                <span className="muted">{x.claimed ? (x.merchant || "used") : "unused"}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {r.mode !== "open" && r.unlisted.length > 0 && (
        <div style={{ marginTop: 12 }}>
          <div className="kicker" style={{ fontSize: SMALL }}>{r.mode === "codes"
            ? "joined with the class code, before personal codes"
            : "in the class but not on the list"}</div>
          {r.unlisted.map((m: any) => (
            <div key={m.player_id} style={{ display: "flex", gap: 8, fontSize: 13.5 }}>
              <span style={{ flex: "0 1 200px" }}>{m.merchant}</span>
              <span className="muted" style={{ flex: 1, overflowWrap: "anywhere" }}>{m.email}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// What the one-click response to each detected-moment kind should be. An
// alert about a person (disengagement) is answered with a note to that
// person, never with a class-wide intervention.
const MOMENT_RESPONSES: Record<string, (good: string) => Prefill> = {
  // No amount here: the form fills one in from the good's own price.
  shortage: (g) => ({ kind: "subsidy", params: { good: g } }),
  price_spike: (g) => ({ kind: "supply_shock",
    params: { good: g, price_mult: 0.9, qty_mult: 1.6, days: 3 } }),
  price_crash: (g) => ({ kind: "demand_shock",
    params: { goods: [g], price_mult: 1.3, qty_mult: 1.5, days: 3 } }),
  seller_withdrawal: (g) => ({ kind: "repeal_ceiling", params: { good: g } }),
  market_concentration: (g) => ({ kind: "antitrust", params: { good: g } }),
  cartel_parallel_pricing: (g) => ({ kind: "antitrust", params: { good: g } }),
  fishery_depletion: () => ({ kind: "fishing_quota",
    params: { per_player_per_day: 3 } }),
  fishery_collapse: () => ({ kind: "fishing_quota",
    params: { per_player_per_day: 3 } }),
  smog_threshold: () => ({ kind: "smog_tax", params: { per_unit: 3 } }),
};

function goodOf(m: any): string {
  return m.payload?.good || "";
}

function Feed({ wid, notify, onRespond, onRoster }: {
  wid: string; notify: Notify;
  onRespond: (kind: string, params: Record<string, any>) => void;
  onRoster: () => void;
}) {
  const [feed, setFeed] = useState<any>(null);
  const load = useCallback(
    () => api.get(`/worlds/${wid}/instructor/feed`).then(setFeed).catch(() => {}), [wid]);
  useEffect(() => { load(); }, [load]);
  if (!feed) return <div className="panel">Loading…</div>;

  async function setHandled(id: string, handled: boolean) {
    try {
      await api.post(`/worlds/${wid}/instructor/moments/${id}/handled`, { handled });
      notify(handled ? "Marked as handled." : "Reopened.");
      await load();
    } catch (e: any) { notify(e.message, true); }
  }

  // Digest: collapse the daily drumbeat into one card per (kind, good).
  // A run of days is one episode: the same alert returning after a gap of more
  // than two days (a second ceiling, weeks later) is a card of its own, so a
  // lesson started today is not counted in with last week's decree.
  const groups = new Map<string, any[]>();
  const runs = new Map<string, { n: number; day: number }>();
  for (const m of [...feed.moments].sort((a: any, b: any) => a.day - b.day)) {
    const base = `${m.kind}|${goodOf(m)}`;
    const run = runs.get(base);
    const n = !run ? 0 : m.day - run.day > 2 ? run.n + 1 : run.n;
    runs.set(base, { n, day: m.day });
    const key = `${base}|${n}`;
    groups.set(key, [...(groups.get(key) || []), m]);
  }
  const sevRank: any = { alert: 2, notable: 1, info: 0 };
  const cards = [...groups.entries()].map(([key, ms]) => {
    const [kind, good] = key.split("|");
    const latest = ms.reduce((a, b) => (a.day >= b.day ? a : b));
    const sev = ms.reduce((s, m) => sevRank[m.severity] > sevRank[s] ? m.severity : s,
                          "info");
    const days = ms.map((m) => m.day);
    // An alert about people is settled when they are back or it was handled.
    const settled = kind === "disengagement" && (latest.resolved || latest.handled);
    return { key, kind, good, ms, latest, sev: settled ? "info" : sev, settled,
             dayLo: Math.min(...days), dayHi: Math.max(...days) };
  }).sort((a, b) => Number(a.settled) - Number(b.settled) || b.latest.day - a.latest.day
    || sevRank[b.sev] - sevRank[a.sev]);
  const checkIn: any[] = feed.check_in || [];

  return (
    <div className="row">
      <div className="panel grow">
        <h3>Students worth a word</h3>
        <div className="muted" style={{ marginBottom: 8 }}>
          The same list the Monday Brief carries: students who have gone quiet,
          skipped the Shop Rush, or sit well under the class on mastery, each
          with the number behind it. The note opens in your own mail program,
          ready to edit.
        </div>
        {checkIn.length === 0 && <div style={{ fontSize: 14, marginBottom: 6 }}>
          Nobody this week: every student has been active in the last three
          days and none is far under the class on mastery.</div>}
        {checkIn.map((s) => (
          <div key={s.player_id} className="moment-card info"
               style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
            <div style={{ flex: "1 1 260px", fontSize: 14 }}>
              <b>{s.merchant}</b>: {s.reasons.join("; ")}.
              <div className="muted" style={{ fontSize: SMALL }}>Last active on day {s.last_active_day}.</div>
            </div>
            {s.email && <a href={mailto(s.email, s.nudge)} style={{ textDecoration: "none" }}>
              <button className="quiet" style={{ minHeight: TAP }}>Email {s.merchant.split(" ")[0]} a note</button></a>}
          </div>
        ))}

        <h3 style={{ marginTop: 18 }}>Detected moments</h3>
        <div className="muted" style={{ marginBottom: 8 }}>
          Market events detected in your world, newest first. Repeated alerts are
          grouped, and a market event can be answered with a one-click response.
        </div>
        {(feed.suspected_alts || []).map((a: any) => (
          <div key={a.player_id} className={`moment-card ${a.severity}`}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <span className="kicker" style={{ letterSpacing: "0.1em", fontSize: SMALL }}>
                possible second account</span>
              <span className="muted" style={{ fontSize: SMALL }}>
                {a.day_lo === a.day_hi ? `day ${a.day_hi}` : `days ${a.day_lo} to ${a.day_hi}`}
              </span>
              {feed.roster_mode === "open" && (
                <button className="quiet" style={{ marginLeft: "auto", minHeight: TAP }}
                        onClick={onRoster}>Roster settings</button>
              )}
            </div>
            <div style={{ fontSize: 14, marginTop: 3 }}>
              <b>{a.merchant}</b>{a.email ? ` (${a.email})` : ""} may be a second account
              for <b>{a.counterpart.merchant}</b>
              {a.counterpart.email ? ` (${a.counterpart.email})` : ""}.
            </div>
            <ul style={{ margin: "4px 0 0", paddingLeft: 20, fontSize: SMALL }}>
              {a.reasons.map((reason: string, i: number) => <li key={i}>{reason}</li>)}
            </ul>
            <div className="muted" style={{ fontSize: SMALL, marginTop: 4 }}>
              This is a pattern in the trade record, not proof. Two friends who
              trade only with each other look the same.
            </div>
          </div>
        ))}
        {cards.length === 0 && <div className="muted">No notable events yet.
          As students trade, shortages, price spikes, and cartels will appear here.</div>}
        {cards.map((c) => (
          <div key={c.key} className={`moment-card ${c.sev}`} style={{ opacity: c.settled ? 0.75 : 1 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <span className="kicker" style={{ letterSpacing: "0.1em", fontSize: SMALL }}>
                {c.kind === "disengagement" ? "inactive students" : c.kind.replace(/_/g, " ")}
                {c.good ? `: ${c.good}` : ""}
              </span>
              {c.ms.length > 1 && <span className="count-badge" style={{ fontSize: SMALL }}>
                flagged on {c.ms.length} days</span>}
              <span className="muted" style={{ fontSize: SMALL }}>
                {c.dayLo === c.dayHi ? `day ${c.dayHi}` : `days ${c.dayLo} to ${c.dayHi}`}
              </span>
              {MOMENT_RESPONSES[c.kind] && (
                <button className="quiet" style={{ marginLeft: "auto", minHeight: TAP }}
                        onClick={() => {
                          const p = MOMENT_RESPONSES[c.kind](c.good);
                          if (p) onRespond(p.kind, p.params);
                        }}>
                  Respond</button>
              )}
            </div>
            {c.kind === "disengagement" ? (
              <div style={{ marginTop: 4 }}>
                {c.latest.resolved
                  ? <div style={{ fontSize: 14 }}>Resolved: everyone named here is active again.</div>
                  : c.latest.handled
                    ? <div style={{ fontSize: 14 }}>Marked as handled.</div> : null}
                {(c.latest.students || []).map((s: any) => (
                  <div key={s.player_id} style={{ display: "flex", gap: 10, alignItems: "center",
                                                  flexWrap: "wrap", fontSize: 14, marginTop: 4 }}>
                    <span style={{ flex: "1 1 240px" }}>
                      <b>{s.merchant}</b>: last active on day {s.last_active_day}
                      {s.back ? " (back in class)" : `, ${s.inactive_days} days ago`}.
                    </span>
                    {!s.back && s.email && <a href={mailto(s.email, s.nudge)} style={{ textDecoration: "none" }}>
                      <button className="quiet" style={{ minHeight: TAP }}>
                        Email {s.merchant.split(" ")[0]} a note</button></a>}
                  </div>
                ))}
                {!c.latest.resolved && (
                  <button className="quiet" style={{ minHeight: TAP, marginTop: 6 }}
                          onClick={() => setHandled(c.latest.id, !c.latest.handled)}>
                    {c.latest.handled ? "Reopen" : "Mark as handled"}</button>
                )}
              </div>
            ) : (
              <div style={{ fontSize: 14, marginTop: 3 }}>{c.latest.summary}</div>
            )}
            {c.ms.length > 1 && c.kind !== "disengagement" && (
              <details style={{ marginTop: 4 }}>
                <summary className="muted" style={{ cursor: "pointer", fontSize: SMALL, minHeight: 28 }}>
                  {c.ms.length - 1} earlier
                </summary>
                {c.ms.filter((m) => m !== c.latest)
                  .sort((a: any, b: any) => b.day - a.day)
                  .map((m: any) => (
                    <div key={m.id} className="muted" style={{ fontSize: SMALL }}>
                      day {m.day}: {m.summary}
                    </div>
                  ))}
              </details>
            )}
          </div>
        ))}
      </div>
      <div className="panel" style={{ flex: "1 1 300px", maxWidth: 460 }}>
        <h3>Events and interventions</h3>
        {feed.interventions.length === 0 &&
          <div className="muted">None yet. The course script and anything you
            run from the Interventions tab are listed here as the town heard them.</div>}
        {feed.interventions.map((i: any, idx: number) => (
          <div key={idx} className="crier-post">
            <div className="crier-kicker" style={{ fontSize: SMALL }}>day {i.day}: {titleize(i.kind)}</div>
            <div style={{ fontSize: 13.5 }}>{i.crier}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

// Per-parameter form fields; anything unlisted falls back to the JSON editor.
const PARAM_FIELDS: Record<string, { label: string; type: string; step?: number;
                                     min?: number; max?: number; def: any; hint?: string }> = {
  good: { label: "Good", type: "good", def: "grain" },
  goods: { label: "Goods", type: "goods", def: ["garments"] },
  // price and per_unit start from the chosen good's last close (scaled()).
  price: { label: "Price (coppers)", type: "number", min: 1, def: "" },
  per_unit: { label: "Per unit (coppers)", type: "number", def: "" },
  days: { label: "Days", type: "number", min: 1, max: 14, def: 3 },
  price_mult: { label: "Curve height (times)", type: "number", step: 0.1, min: 0.1, max: 5, def: 1.5,
                hint: "Shifts the curve, never the price: above 1, every seller asks more (a supply shock) or every buyer will pay more (a demand shock) for the same quantity. The market price follows from trading." },
  qty_mult: { label: "Curve width (times)", type: "number", step: 0.1, min: 0.1, max: 5, def: 0.5,
              hint: "The quantity offered or wanted at every price: below 1, scarcity; above 1, a glut." },
  per_player_per_day: { label: "Per merchant per day", type: "number", min: 1, max: 20, def: 3 },
  closed: { label: "Fishery", type: "bool", def: true },
  auction_id: { label: "Auction name", type: "text", def: "glowdye-1" },
  licenses: { label: "Licences for sale", type: "number", min: 1, max: 40, def: 4 },
  close_day_offset: { label: "Closes in (days)", type: "number", min: 1, max: 7, def: 2 },
  amount: { label: "Coppers per merchant", type: "number", step: 10, min: 0, def: 50 },
  player_id: { label: "Merchant", type: "player", def: "" },
  "player_id?": { label: "Merchant (optional)", type: "player", def: "" },
  divest_fraction: { label: "Share to divest", type: "number", step: 0.1, min: 0.1, max: 1, def: 0.5 },
  fine: { label: "Fine (coppers)", type: "number", step: 10, min: 0, def: 100 },
};

function Interventions({ wid, notify, prefill, focus }: {
  wid: string; notify: Notify; prefill: Prefill; focus: Focus;
}) {
  const [catalog, setCatalog] = useState<Record<string, any>>({});
  const [goods, setGoods] = useState<{ id: string; name: string; anchor?: number;
                                       last_close?: number }[]>([]);
  const [roster, setRoster] = useState<{ player_id: string; merchant: string }[]>([]);
  const [today, setToday] = useState(0);
  const [kind, setKind] = useState("supply_shock");
  const [params, setParams] = useState<Record<string, any>>(
    { good: "grain", price_mult: 1.6, qty_mult: 0.45, days: 5 });
  const [rawMode, setRawMode] = useState(false);
  const [rawText, setRawText] = useState("");
  const [scheduleDay, setScheduleDay] = useState<number | "">("");
  const [preview, setPreview] = useState("");

  useEffect(() => {
    api.get(`/worlds/${wid}/instructor/interventions`).then((out) => {
      setCatalog(out.catalog); setGoods(out.goods); setRoster(out.roster); setToday(out.day || 0);
    }).catch(() => {});
  }, [wid]);

  /** Amounts that depend on the good, on the game's price scale (grain
      trades near 8 coppers, tools near 270): a ceiling or floor starts at the
      good's last close, a tax or subsidy at about 15% of it, and a subsidy
      never above the good's usual price (the server refuses more). */
  const scaled = useCallback((k: string, goodId: string): Record<string, any> => {
    const g = goods.find((x) => x.id === goodId);
    const fields: string[] = catalog[k]?.params || [];
    if (!g) return {};
    const close = g.last_close ?? g.anchor ?? 0;
    const out: Record<string, any> = {};
    if (fields.includes("price")) out.price = close;
    if (fields.includes("per_unit") && fields.includes("good")) {
      const amount = Math.max(1, Math.round(close * 0.15));
      out.per_unit = k === "subsidy" ? Math.min(amount, g.anchor ?? amount) : amount;
    }
    return out;
  }, [goods, catalog]);

  const pick = useCallback((k: string, preset?: Record<string, any>) => {
    setKind(k); setPreview("");
    const defaults: Record<string, any> = {};
    for (const p of (catalog[k]?.params || [])) {
      defaults[p] = PARAM_FIELDS[p]?.def ?? "";
    }
    if (k === "smog_tax") defaults.per_unit = 3;
    const good = preset?.good ?? defaults.good;
    setParams({ ...defaults, ...(good ? scaled(k, good) : {}), ...(preset || {}) });
  }, [catalog, scaled]);

  useEffect(() => {
    if (prefill && catalog[prefill.kind]) pick(prefill.kind, prefill.params);
  }, [prefill, catalog, pick]);

  function effective(): Record<string, any> {
    if (rawMode) {
      try { return JSON.parse(rawText); } catch { return params; }
    }
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(params)) {
      if (v === "" || v == null) continue;
      out[k.replace(/\?$/, "")] = v;
    }
    return out;
  }

  async function run(schedule: boolean) {
    try {
      const body: any = { kind, params: effective() };
      if (schedule && scheduleDay !== "") body.schedule_day = scheduleDay;
      const out = await api.post(`/worlds/${wid}/instructor/interventions`, body);
      notify(out.scheduled ? `Scheduled for day ${scheduleDay}.` : `Done: ${out.crier}`);
    } catch (e: any) { notify(e.message, true); }
  }

  async function doPreview() {
    try {
      const out = await api.post(`/worlds/${wid}/instructor/interventions/preview`,
                                 { kind, params: effective() });
      setPreview(out.preview);
    } catch (e: any) { notify(e.message, true); }
  }

  function field(p: string) {
    const spec = PARAM_FIELDS[p];
    if (!spec) return null;
    const val = params[p];
    const set = (v: any) => setParams((cur) => ({ ...cur, [p]: v }));
    const chip: React.CSSProperties = {
      minHeight: TAP, padding: "6px 12px", fontSize: 13.5, display: "inline-flex",
      alignItems: "center", gap: 6 };
    return (
      <React.Fragment key={p}>
        <label>{spec.label}</label>
        <div>
          {spec.type === "good" && (
            <div role="radiogroup" aria-label="Good" style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
              {goods.map((g) => (
                <button key={g.id} type="button" role="radio" aria-checked={val === g.id}
                        className={val === g.id ? "wood" : "quiet"} style={chip}
                        onClick={() =>
                          // a new good is a new price scale: refill the amounts from it
                          setParams((cur) => ({ ...cur, good: g.id, ...scaled(kind, g.id) }))}>
                  <GoodIcon good={g.id} size={18} /> {g.name}</button>
              ))}
            </div>
          )}
          {spec.type === "goods" && (
            <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
              {goods.map((g) => {
                const on = (val || []).includes(g.id);
                return (
                  <button key={g.id} type="button" aria-pressed={on}
                          className={on ? "wood" : "quiet"} style={chip}
                          onClick={() => set(on ? val.filter((x: string) => x !== g.id)
                                               : [...(val || []), g.id])}>
                    <GoodIcon good={g.id} size={18} /> {g.name}
                  </button>
                );
              })}
            </div>
          )}
          {spec.type === "number" && (
            <Stepper value={val === undefined ? "" : val} onChange={set} label={spec.label}
                     step={spec.step || 1} min={spec.min ?? 0} max={spec.max ?? 100000} optional />
          )}
          {spec.type === "text" && (
            <input type="text" value={val} aria-label={spec.label} style={{ width: 180, minHeight: TAP }}
                   onChange={(e) => set(e.target.value)} />
          )}
          {spec.type === "bool" && (
            <Chips label={spec.label} value={!!val} onChange={set}
                   options={[[true, "Closed"], [false, "Open"]]} />
          )}
          {spec.type === "player" && (
            <Picker label={spec.label} placeholder="Choose a student" value={val || ""} onChange={set}
                    options={roster.map((r) => [r.player_id, r.merchant] as [string, string])} />
          )}
          {spec.hint && <div className="muted" style={{ fontSize: SMALL, marginTop: 2 }}>{spec.hint}</div>}
          {(p === "price" || (p === "per_unit" && "good" in params)) && (() => {
            const g = goods.find((x) => x.id === params.good);
            return g ? <div className="muted" style={{ fontSize: SMALL, marginTop: 2 }}>
              {g.name} last closed at {g.last_close ?? g.anchor}.</div> : null;
          })()}
        </div>
      </React.Fragment>
    );
  }

  return (
    <div className="col">
    <Lessons wid={wid} notify={notify} openId={focus.lesson} openGood={focus.good} />
    <div className="row">
      <div className="panel" style={{ flex: "1 1 260px", maxWidth: 360 }}>
        <h3>Single interventions</h3>
        {Object.entries(catalog).map(([k, v]: [string, any]) => (
          <div key={k} className={`ic-tile ${k === kind ? "on" : ""}`} tabIndex={0}
               aria-pressed={k === kind} style={{ marginBottom: 6 }}
               onClick={() => pick(k)}
               onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") pick(k); }}
               role="button">
            <b>{titleize(k)}</b>
            <div>{v.blurb}</div>
          </div>
        ))}
      </div>
      <div className="panel grow">
        <h3>{titleize(kind)}</h3>
        <div className="muted">Students experience interventions as in-world news
          from the Town Crier. Your name never appears.</div>
        {!rawMode ? (
          <div className="ic-form">
            {(catalog[kind]?.params || []).map((p: string) => field(p))}
          </div>
        ) : (
          <textarea rows={4} style={{ width: "100%", marginTop: 8, boxSizing: "border-box" }}
                    aria-label="Parameters as JSON"
                    value={rawText} onChange={(e) => setRawText(e.target.value)} />
        )}
        <div className="row" style={{ alignItems: "center", marginTop: 12, gap: 8 }}>
          <button className="quiet" style={{ minHeight: TAP }} onClick={doPreview}>Preview impact</button>
          <button style={{ minHeight: TAP }} onClick={() => run(false)}>Run it now</button>
        </div>
        <div className="row" style={{ alignItems: "center", marginTop: 8, gap: 8 }}>
          <span className="muted" style={{ fontSize: 13.5 }}>Or schedule it for the close of day</span>
          <Stepper value={scheduleDay} onChange={setScheduleDay} min={today || 0} max={49}
                   label="Day to schedule for" optional />
          <button className="wood" disabled={scheduleDay === ""} style={{ minHeight: TAP }}
                  onClick={() => run(true)}>Schedule</button>
          <button className="quiet" style={{ marginLeft: "auto", minHeight: TAP, fontSize: SMALL }}
                  onClick={() => {
                    if (!rawMode) setRawText(JSON.stringify(effective(), null, 1));
                    setRawMode(!rawMode);
                  }}>
            {rawMode ? "Back to the form" : "Edit as JSON"}</button>
        </div>
        {preview && <div className="pip-bubble" style={{ marginTop: 10 }}>{preview}</div>}
      </div>
    </div>
    </div>
  );
}

/** Lessons: a short, dated sequence of related interventions behind one
    click. Each card is its own preview: the exact steps, days and prices,
    and anything already in force that would muddy what the class sees. */
function Lessons({ wid, notify, openId, openGood }: {
  wid: string; notify: Notify; openId?: string; openGood?: string;
}) {
  const [data, setData] = useState<any>(null);
  const [open, setOpen] = useState<string | null>(openId || null);
  // lesson id -> good to run it on (the dashboard may send one: a good that is clear)
  const [swap, setSwap] = useState<Record<string, string>>(
    openId && openGood ? { [openId]: openGood } : {});
  const [busy, setBusy] = useState(false);
  const [stopping, setStopping] = useState<string | null>(null);
  const load = useCallback((sw: Record<string, string> = {}) => {
    const first = Object.entries(sw)[0];
    const q = first ? `?swap=${encodeURIComponent(`${first[0]}:${first[1]}`)}` : "";
    return api.get(`/worlds/${wid}/instructor/lessons${q}`).then(setData).catch(() => {});
  }, [wid]);
  useEffect(() => { load(openId && openGood ? { [openId]: openGood } : {}); }, [load, openId, openGood]);
  useEffect(() => { if (openId) setOpen(openId); }, [openId]);
  if (!data) return null;

  async function stop(lesson: any) {
    if (busy) return;
    setBusy(true);
    try {
      const out = await api.post(`/worlds/${wid}/instructor/lessons/stop`, { lesson_id: lesson.id });
      notify(`Lesson stopped: ${out.title}. ${out.summary}`);
      setStopping(null);
      await load();
    } catch (e: any) { notify(e.message, true); }
    setBusy(false);
  }
  async function launch(lesson: any) {
    if (busy) return;
    setBusy(true);
    try {
      const body: any = { lesson_id: lesson.id };
      if (swap[lesson.id]) body.good = swap[lesson.id];
      const out = await api.post(`/worlds/${wid}/instructor/lessons`, body);
      const later = out.scheduled.length
        ? ` ${out.scheduled.length} more step${out.scheduled.length === 1 ? "" : "s"} scheduled through day ${
            Math.max(...out.scheduled.map((x: any) => x.day))}.` : "";
      const skipped = (out.skipped || []).length
        ? ` ${out.skipped.length} step${out.skipped.length === 1 ? " was" : "s were"} skipped as already in force.` : "";
      const replaced = (out.replaced || []).length
        ? ` It replaces ${out.replaced.length} step${out.replaced.length === 1 ? "" : "s"} already on the course calendar.` : "";
      notify(`Lesson started: ${out.title}.${later}${skipped}${replaced}`);
      setSwap({});
      await load();
    } catch (e: any) { notify(e.message, true); }
    setBusy(false);
  }
  async function runOn(lessonId: string, good: string | null) {
    const next = good ? { [lessonId]: good } : {};
    setSwap(next);
    await load(next);
  }
  const sel = data.lessons.find((l: any) => l.id === open);
  return (
    <div className="panel">
      <h3>Lessons</h3>
      <div className="muted" style={{ marginBottom: 8 }}>
        A lesson runs several related interventions in order: the first step
        now, the rest at the daily close of the days shown. Open one to see
        exactly what it will do in this world before you start it.
      </div>
      <div className="row" style={{ gap: 8 }}>
        {data.lessons.map((l: any) => (
          <div key={l.id} role="button" tabIndex={0} aria-expanded={open === l.id}
               className={`ic-tile ${open === l.id ? "active" : ""}`}
               style={{ flex: "1 1 220px" }}
               onClick={() => setOpen(open === l.id ? null : l.id)}
               onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") setOpen(open === l.id ? null : l.id); }}>
            <b>{l.title}</b>{l.running && <span> (running)</span>}
            <div>{l.concept}</div>
          </div>
        ))}
      </div>
      {sel && (
        <div style={{ marginTop: 12 }}>
          <div style={{ fontSize: 14 }}>{sel.summary}</div>
          <ol style={{ margin: "10px 0 0", paddingLeft: 22, fontSize: 14, lineHeight: 1.45 }}>
            {sel.steps.map((st: any, i: number) => (
              <li key={i} style={{ marginBottom: 6 }}>
                <b>{st.skipped ? "Skipped" : st.when === "now" ? `Now (day ${st.day})` : titleize(st.when)}</b>
                <span className="muted">, {titleize(st.kind).toLowerCase()}.</span>{" "}
                <span className={st.skipped ? "muted" : undefined}>{st.what}</span>
              </li>
            ))}
          </ol>
          <div className="row" style={{ marginTop: 10, alignItems: "flex-start" }}>
            <div style={{ flex: "1 1 280px" }}>
              <div className="kicker" style={{ fontSize: SMALL }}>what to watch</div>
              <ul style={{ margin: "2px 0 0", paddingLeft: 20, fontSize: 13.5 }}>
                {sel.watch.map((x: string, i: number) => <li key={i}>{x}</li>)}</ul>
            </div>
            <div style={{ flex: "1 1 280px" }}>
              <div className="kicker" style={{ fontSize: SMALL }}>debrief questions</div>
              <ul style={{ margin: "2px 0 0", paddingLeft: 20, fontSize: 13.5 }}>
                {sel.debrief.map((x: string, i: number) => <li key={i}>{x}</li>)}</ul>
            </div>
          </div>
          {sel.conflicts.map((c: string, i: number) => (
            <div key={i} className="heat-bad" style={{ fontSize: 13.5, marginTop: 6 }}>{c}</div>
          ))}
          {(sel.confounds || []).length > 0 && (
            <div className="moment-card notable" style={{ marginTop: 10 }}>
              {sel.confounds.map((c: string, i: number) => (
                <div key={i} style={{ fontSize: 14 }}>{c}</div>
              ))}
              {(sel.alternatives || []).length > 0 && (
                <div className="row" style={{ gap: 6, marginTop: 8, alignItems: "center" }}>
                  <span style={{ fontSize: 13.5 }}>Run it on another good instead:</span>
                  {sel.alternatives.slice(0, 4).map((a: any) => (
                    <button key={a.good} className="quiet" disabled={busy}
                            style={{ minHeight: TAP, display: "inline-flex", alignItems: "center", gap: 6 }}
                            onClick={() => runOn(sel.id, a.good)}>
                      <GoodIcon good={a.good} size={18} /> {a.name}</button>
                  ))}
                </div>
              )}
            </div>
          )}
          {swap[sel.id] && (
            <div className="row" style={{ gap: 8, marginTop: 8, alignItems: "center" }}>
              <span style={{ fontSize: 14 }}>Previewing this lesson on <b>{swap[sel.id]}</b>.</span>
              <button className="quiet" style={{ minHeight: TAP }} onClick={() => runOn(sel.id, null)}>
                Back to its usual good</button>
            </div>
          )}
          <div className="row" style={{ alignItems: "center", marginTop: 10, gap: 10 }}>
            <button disabled={busy || !sel.available} style={{ minHeight: TAP }} onClick={() => launch(sel)}>
              {busy ? "Starting…" : sel.running ? "Running now" : "Start this lesson"}</button>
            <span className="muted" style={{ fontSize: 13.5, flex: "1 1 240px" }}>
              {sel.available
                ? `Runs through the close of day ${sel.ends_day}. Students see each step as news from the Town Crier.`
                : sel.unavailable_reason}</span>
          </div>
          {sel.can_stop && (
            <div className="moment-card" style={{ marginTop: 10 }}>
              <div style={{ fontSize: 14 }}>{sel.stop}</div>
              <div className="row" style={{ gap: 8, marginTop: 8, alignItems: "center" }}>
                {stopping === sel.id ? (
                  <>
                    <button className="sell" disabled={busy} style={{ minHeight: TAP }}
                            onClick={() => stop(sel)}>{busy ? "Stopping…" : "Stop it at tonight's close"}</button>
                    <button className="quiet" style={{ minHeight: TAP }} onClick={() => setStopping(null)}>
                      Keep it running</button>
                  </>
                ) : (
                  <button className="quiet" disabled={busy} style={{ minHeight: TAP }}
                          onClick={() => setStopping(sel.id)}>Stop this lesson…</button>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

const heatColor = (pct: number | null) =>
  pct == null ? "#eee" : pct > 70 ? "var(--sage)" : pct > 40 ? "#ecc473" : "var(--terracotta)";

function HeatLegend() {
  return (
    <div className="row" style={{ gap: 14, margin: "2px 0 10px", fontSize: 13 }}>
      {[["var(--sage)", "Above 70%: mastered"],
        ["#ecc473", "40 to 70%: developing"],
        ["var(--terracotta)", "Below 40%: needs teaching"],
        ["#eee", "Blank: not yet assessed"]].map(([bg, label]) => (
        <span key={label} style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
          <span style={{ width: 12, height: 12, borderRadius: 3, background: bg,
                         border: "1px solid rgba(0,0,0,0.12)" }} />
          <span className="muted">{label}</span>
        </span>
      ))}
    </div>
  );
}

/** Right-hand drill-down: the full Bloom-aligned objective, class stats,
    who needs a check-in, and the actual assessment items behind the column. */
function LoDetail({ lo, students }: { lo: any; students: any[] }) {
  const cells = students
    .map((s) => ({ id: s.player_id || s.merchant, merchant: s.merchant,
                   pct: s.scores[lo.id] == null
      ? null : Math.round(s.scores[lo.id] / 10) }));
  const assessed = cells.filter((c) => c.pct != null) as
    { id: string; merchant: string; pct: number }[];
  const buckets: [string, string, number][] = [
    ["Mastered", "var(--sage)", assessed.filter((c) => c.pct > 70).length],
    ["Developing", "#ecc473", assessed.filter((c) => c.pct > 40 && c.pct <= 70).length],
    ["Needs teaching", "var(--terracotta)", assessed.filter((c) => c.pct <= 40).length],
    ["Not yet assessed", "#ddd", cells.length - assessed.length],
  ];
  const max = Math.max(1, ...buckets.map(([, , n]) => n));
  const checkIn = [...assessed].sort((a, b) => a.pct - b.pct)
    .filter((c) => c.pct <= 55).slice(0, 3);
  return (
    <>
      <div className="kicker">week {lo.week} · {lo.bloom || "objective"}</div>
      <div style={{ fontSize: 14.5, fontWeight: 600, lineHeight: 1.45,
                    margin: "4px 0 10px" }}>{lo.text}</div>
      <div className="row" style={{ gap: 8, marginBottom: 10 }}>
        <span className="plaque">class average{" "}
          <b>{lo.class_avg == null ? "—" : `${lo.class_avg}%`}</b></span>
        <span className="plaque">{lo.assessed}/{students.length} assessed</span>
      </div>
      {buckets.map(([label, bg, n]) => (
        <div key={label} style={{ display: "flex", alignItems: "center",
                                  gap: 8, marginBottom: 4, fontSize: 13 }}>
          <span style={{ width: 110 }} className="muted">{label}</span>
          <div className="meter" style={{ flex: 1 }}>
            <span style={{ width: `${Math.round(100 * n / max)}%`, background: bg }} />
          </div>
          <b style={{ width: 18, textAlign: "right" }}>{n}</b>
        </div>
      ))}
      {checkIn.length > 0 && (
        <>
          <div className="kicker" style={{ marginTop: 12 }}>worth a check-in</div>
          {checkIn.map((c) => (
            <div key={c.id} style={{ display: "flex", fontSize: 13.5 }}>
              <span style={{ flex: 1 }}>{c.merchant}</span>
              <b className={c.pct <= 40 ? "heat-bad" : ""}>{c.pct}%</b>
            </div>
          ))}
        </>
      )}
      {lo.sample_items?.length > 0 && (
        <>
          <div className="kicker" style={{ marginTop: 12 }}>
            from the item bank ({lo.item_count} items)</div>
          {lo.sample_items.map((s: string, i: number) => (
            <div key={i} className="muted"
                 style={{ fontSize: 13, fontStyle: "italic", margin: "5px 0",
                          paddingLeft: 10,
                          borderLeft: "3px solid var(--parchment-edge)" }}>
              “{s}”
            </div>
          ))}
        </>
      )}
      <EvidenceLine counts={lo.evidence} label="evidence behind this column" />
      <div className="muted" style={{ fontSize: 13, marginTop: 12 }}>
        Students see this objective with their own score in Pip's Roost, on the
        Ledger of Seals, and can practice it there, so low cells often recover
        between lectures.
      </div>
    </>
  );
}

/** "41 tutor checks and practice items · 12 Shop Rush questions · 30 Call It
    records": where mastery evidence came from. */
function EvidenceLine({ counts, label }: { counts: any; label: string }) {
  const names: [string, string][] = [
    ["check", "tutor checks and practice items"],
    ["rush", "Shop Rush questions"],
    ["forecast", "Call It records"]];
  const parts = names.filter(([k]) => counts?.[k] > 0)
    .map(([k, name]) => `${counts[k].toLocaleString()} ${name}`);
  if (parts.length === 0) return null;
  return (
    <>
      <div className="kicker" style={{ marginTop: 12 }}>{label}</div>
      <div style={{ fontSize: 13 }}>{parts.join(" · ")}</div>
    </>
  );
}

function Heatmap({ wid, focusLo }: { wid: string; focusLo?: string }) {
  const [data, setData] = useState<any>(null);
  const [sel, setSel] = useState<string | null>(null);
  useEffect(() => {
    api.get(`/worlds/${wid}/instructor/heatmap`).then((d) => {
      setData(d);
      // Open on the objective that most needs lecture time.
      const assessed = d.los.filter((lo: any) => lo.class_avg != null);
      const weakest = assessed.sort((a: any, b: any) => a.class_avg - b.class_avg)[0];
      const asked = focusLo && d.los.find((lo: any) => lo.id === focusLo);
      setSel((asked || weakest || d.los[0])?.id ?? null);
    }).catch(() => {});
  }, [wid, focusLo]);
  if (!data) return <div className="panel">Loading…</div>;
  const empty = data.students.every((s: any) =>
    data.los.every((lo: any) => s.scores[lo.id] == null));
  const loLabel = (lo: any) => lo.short
    || titleize(lo.id.replace(/^ch\d+-/, "").replace(/-/g, "_"));
  const selected = data.los.find((lo: any) => lo.id === sel);

  // Week group headers: contiguous runs of lo.week.
  const weekSpans: { week: number; span: number }[] = [];
  for (const lo of data.los) {
    const last = weekSpans[weekSpans.length - 1];
    if (last && last.week === lo.week) last.span += 1;
    else weekSpans.push({ week: lo.week, span: 1 });
  }
  const weakest = data.los.filter((lo: any) => lo.class_avg != null)
    .sort((a: any, b: any) => a.class_avg - b.class_avg).slice(0, 2);

  if (empty) {
    return (
      <div className="panel">
        <h3>Mastery heatmap</h3>
        <div className="pip-bubble" style={{ maxWidth: 560 }}>
          No mastery evidence has been recorded yet. It arrives as students
          play: tutor checks and practice in Pip's Roost, the question after a
          Shop Rush, and the daily Call It forecast. Expect the first results
          within a day or two of class activity.
        </div>
      </div>
    );
  }

  return (
    <div className="col">
      <div className="panel" style={{ padding: "12px 16px" }}>
        <div className="row" style={{ alignItems: "center", gap: 10 }}>
          <h3 style={{ margin: 0 }}>Mastery heatmap</h3>
          <span className="plaque" title="The Gradebook's mastery averaged over the class: an objective with no evidence yet counts as 0. The same figure as the Dashboard and the Monday Brief.">
            class mastery <b>{data.class_graded ?? "—"}%</b></span>
          {data.class_avg != null && <span className="muted" style={{ fontSize: 13 }}>
            {data.class_avg}% on what has been assessed</span>}
          <span className="plaque">{data.students.length} students ×{" "}
            {data.los.length} objectives</span>
          {weakest.length > 0 && (
            <span className="muted" style={{ fontSize: 13 }}>
              Needs lecture time:{" "}
              {weakest.map((lo: any, i: number) => (
                <React.Fragment key={lo.id}>
                  {i > 0 && ", "}
                  <a style={{ cursor: "pointer", fontWeight: 600,
                              color: "var(--terracotta-dark)" }}
                     onClick={() => setSel(lo.id)}>
                    {loLabel(lo)} ({lo.class_avg}%)</a>
                </React.Fragment>
              ))}
            </span>
          )}
        </div>
        <div className="muted" style={{ marginTop: 4, fontSize: 13 }}>
          Every learning objective for every student, estimated from three
          kinds of evidence: tutor checks and practice, the question after a
          Shop Rush, and Call It forecasts (a forecast counts for less, because
          part of it is luck). Click any column for the full objective, the
          class picture, and where its evidence came from. The two right-hand
          columns are the same evidence averaged two ways: over the objectives a
          student has been assessed on, and as the Gradebook grades it, where an
          objective with no evidence yet counts as 0.
        </div>
        <EvidenceLine counts={data.evidence} label="evidence so far" />
      </div>
      <div className="row">
        <div className="panel grow" style={{ overflowX: "auto" }}>
          <HeatLegend />
          <table style={{ borderCollapse: "collapse", fontSize: 13 }}>
            <thead>
              <tr>
                <th />
                {weekSpans.map(({ week, span }, i) => (
                  <th key={week} colSpan={span}
                      style={{ fontSize: 13, fontWeight: 700, letterSpacing: "0.08em",
                               textTransform: "uppercase", color: "var(--ink-soft)",
                               borderLeft: i > 0 ? "2px solid var(--parchment-edge)" : undefined,
                               padding: "2px 0" }}>
                    wk {week}
                  </th>
                ))}
                <th />
              </tr>
              <tr>
                <th style={{ textAlign: "left", padding: 4, verticalAlign: "bottom" }}>Student</th>
                {data.los.map((lo: any) => (
                  <th key={lo.id} title={`${lo.bloom ? `[${lo.bloom}] ` : ""}${lo.text}`}
                      style={{ padding: 0, verticalAlign: "bottom",
                               fontSize: 13,
                               fontWeight: sel === lo.id ? 800 : 500,
                               background: sel === lo.id
                                 ? "rgba(122,148,96,0.14)" : undefined,
                               borderRadius: "6px 6px 0 0" }}>
                    <button type="button" className="ic-colbtn" aria-pressed={sel === lo.id}
                            aria-label={`Open objective: ${lo.text}`}
                            onClick={() => setSel(lo.id)}>
                      <span style={{ display: "block", writingMode: "vertical-rl",
                                     transform: "rotate(180deg)",
                                     height: 150, overflow: "hidden",
                                     textOverflow: "ellipsis", whiteSpace: "nowrap",
                                     margin: "0 auto" }}>
                        {loLabel(lo)}
                      </span>
                    </button>
                  </th>
                ))}
                <th style={{ fontSize: 13, verticalAlign: "bottom", padding: "4px 2px" }}
                    title="The average over the objectives this student has been assessed on">
                  <div style={{ writingMode: "vertical-rl", transform: "rotate(180deg)",
                                height: 150, margin: "0 auto", fontWeight: 700 }}>
                    On what is assessed
                  </div>
                </th>
                <th style={{ fontSize: 13, verticalAlign: "bottom", padding: "4px 2px" }}
                    title="The Gradebook's mastery: an objective with no evidence yet counts as 0">
                  <div style={{ writingMode: "vertical-rl", transform: "rotate(180deg)",
                                height: 150, margin: "0 auto", fontWeight: 700 }}>
                    Graded (blanks as 0)
                  </div>
                </th>
              </tr>
            </thead>
            <tbody>
              <tr style={{ borderBottom: "2px solid var(--parchment-edge)" }}>
                <td style={{ padding: 4, fontWeight: 700 }}>Class average</td>
                {data.los.map((lo: any) => (
                  <td key={lo.id} title={`${lo.text}: class ${lo.class_avg ?? "—"}%`}
                      onClick={() => setSel(lo.id)}
                      style={{ width: 30, height: 26, background: heatColor(lo.class_avg),
                               border: "1px solid #fff", textAlign: "center",
                               fontWeight: 700, cursor: "pointer" }}>
                    {lo.class_avg ?? ""}
                  </td>
                ))}
                <td style={{ textAlign: "center", fontWeight: 700 }}>
                  {data.class_avg ?? ""}</td>
                <td style={{ textAlign: "center", fontWeight: 700, padding: "0 6px" }}>
                  {data.class_graded ?? ""}</td>
              </tr>
              {data.students.map((s: any) => (
                <tr key={s.player_id || s.merchant}>
                  <td style={{ padding: 4 }}>{s.merchant}</td>
                  {data.los.map((lo: any) => {
                    const score = s.scores[lo.id];
                    const pct = score == null ? null : Math.round(score / 10);
                    return (
                      <td key={lo.id} title={`${s.merchant} — ${lo.text}: ${pct ?? "not yet assessed"}${pct == null ? "" : "%"}`}
                          onClick={() => setSel(lo.id)}
                          style={{ width: 30, height: 26, background: heatColor(pct),
                                   border: "1px solid #fff", textAlign: "center",
                                   cursor: "pointer",
                                   outline: sel === lo.id
                                     ? "1px solid rgba(59,48,35,0.25)" : undefined }}>
                        {pct ?? ""}
                      </td>
                    );
                  })}
                  <td style={{ textAlign: "center", fontWeight: 600,
                               color: "var(--ink-soft)" }}>
                    {s.avg ?? "—"}</td>
                  <td style={{ textAlign: "center", fontWeight: 600, padding: "0 6px" }}
                      title={`${s.assessed} of ${data.objectives ?? data.los.length} objectives assessed`}>
                    {s.graded ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="panel" style={{ flex: "1 1 300px", maxWidth: 420, alignSelf: "flex-start" }}>
          {selected
            ? <LoDetail lo={selected} students={data.students} />
            : <div className="muted">Click a column to inspect an objective.</div>}
        </div>
      </div>
    </div>
  );
}

/** The town project (a voluntary public good) and the Market Wars, read-only: GET /instructor/finale.
    Not a grade input; demo visitors are left out by the server. */
function Finale({ wid }: { wid: string }) {
  const [data, setData] = useState<any>(undefined);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api.get(`/worlds/${wid}/instructor/finale`).then(setData)
      .catch((e: any) => { setData(null); setError(e?.message || "Not available on this server."); });
  }, [wid]);
  if (data === undefined) return <div className="panel"><h3>Town project and Market Wars</h3><div className="muted">Loading…</div></div>;
  if (!data) return <div className="panel"><h3>Town project and Market Wars</h3><div className="muted">{error}</div></div>;
  const p = data.project, t = data.tournament;
  const STATE: Record<string, string> = { open: "Collecting", funded: "Funded", lit: "Built and in effect", failed: "Closed short; all contributions refunded" };
  const pct = (n: number) => `${Math.round(n)}%`;
  return (
    <div className="col">
      <div className="panel">
        <h3>Town project{p?.exists ? `: ${p.name}` : ""}</h3>
        {!p?.exists ? (
          <div className="muted">No town project has been announced in this world yet. It opens in week 5 of the standard script.</div>
        ) : (
          <>
            <div className="muted" style={{ marginBottom: 8 }}>A voluntary public good: every shop receives the benefit once it is
              funded, whether or not the student contributed. Contributions are public by name to students; non-contributors are shown
              to students only as a count.</div>
            <div className="row" style={{ flexWrap: "wrap", gap: 16, marginBottom: 8 }}>
              <div><b>{STATE[p.state] ?? titleize(String(p.state))}</b><div className="muted">status</div></div>
              <div><b>{Number(p.raised).toLocaleString()} / {Number(p.target).toLocaleString()}</b><div className="muted">raised ({pct(p.pct)})</div></div>
              <div><b>Day {p.announced_day} to {p.deadline_day}</b><div className="muted">window</div></div>
              <div><b>{p.givers} of {p.enrolled}</b><div className="muted">students contributed</div></div>
              <div><b>{Number(p.fair_share).toLocaleString()}</b><div className="muted">equal share per student</div></div>
              <div><b>{pct(p.top3_share_pct)}</b><div className="muted">given by the top three</div></div>
            </div>
            {Array.isArray(p.effects) && p.effects.length > 0 && (
              <div className="muted" style={{ marginBottom: 8 }}>Effect when funded: {p.effects.map((e: any) => e.text).join(" ")}</div>
            )}
            <table className="book">
              <thead><tr><th style={{ textAlign: "left" }}>Student</th><th style={{ textAlign: "left" }}>House</th><th>Contributed</th>
                <th>Gifts</th><th>Share of fund</th><th>Days</th>{p.state === "failed" && <th>Refunded</th>}</tr></thead>
              <tbody>
                {(p.merchants ?? []).map((m: any) => (
                  <tr key={m.player_id ?? m.merchant}>
                    <td style={{ textAlign: "left" }}>{m.merchant}</td>
                    <td style={{ textAlign: "left" }} className="muted">{(m.house ?? "").replace(/^House /, "")}</td>
                    <td>{m.coins ? Number(m.coins).toLocaleString() : <span className="muted">none</span>}</td>
                    <td>{m.gifts || ""}</td>
                    <td>{m.coins ? pct(m.share_pct) : ""}</td>
                    <td className="muted">{m.first_day != null ? (m.first_day === m.last_day ? `day ${m.first_day}` : `days ${m.first_day} to ${m.last_day}`) : ""}</td>
                    {p.state === "failed" && <td>{m.coins ? (m.refunded ? "yes" : "pending") : ""}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
      </div>
      <div className="panel">
        <h3>Market Wars</h3>
        {!t || t.status === "idle" ? (
          <div className="muted">The tournament has not started.{t?.first_day != null ? ` It runs days ${t.first_day} to ${t.last_day}.` : ""}</div>
        ) : (
          <>
            <div className="muted" style={{ marginBottom: 8 }}>{t.status === "over" ? "Final standings." : `In progress: day ${t.today}, running days ${t.first_day} to ${t.last_day}.`} Houses
              score from renown, rush stars, errands, correct forecasts and fish released, with a handicap for smaller houses. Coins do not score.</div>
            <table className="book">
              <thead><tr><th>Pos</th><th style={{ textAlign: "left" }}>House</th><th>Members</th><th>Score</th><th>Objectives met</th>
                {(t.houses?.[0]?.days ?? []).map((d: any) => <th key={d.day}>Day {d.day}</th>)}</tr></thead>
              <tbody>
                {(t.houses ?? []).map((h: any) => (
                  <tr key={h.house}>
                    <td>{h.pos}</td><td style={{ textAlign: "left" }}>{h.house}</td><td>{h.members}</td><td><b>{h.score}</b></td><td>{h.objectives_met}</td>
                    {(h.days ?? []).map((d: any) => <td key={d.day} title={`${d.points} points, ${d.bonus} bonus`}>{d.score}{d.objective_met ? <span className="muted"> (met)</span> : ""}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
            <table className="book" style={{ marginTop: 12 }}>
              <thead><tr><th style={{ textAlign: "left" }}>Student</th><th style={{ textAlign: "left" }}>House</th><th>Points</th><th>Active days</th>
                <th>Renown</th><th>Rush stars</th><th>Errands</th><th>Forecasts right</th><th>Fish released</th></tr></thead>
              <tbody>
                {(t.merchants ?? []).map((m: any) => (
                  <tr key={m.player_id ?? m.merchant}>
                    <td style={{ textAlign: "left" }}>{m.merchant}</td><td style={{ textAlign: "left" }} className="muted">{(m.house ?? "").replace(/^House /, "")}</td>
                    <td><b>{m.points}</b></td><td>{m.active_days}</td><td>{m.renown}</td><td>{m.stars}</td><td>{m.errands}</td><td>{m.calls}</td><td>{m.steward}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {Array.isArray(t.honours) && t.honours.length > 0 && (
              <div className="muted" style={{ marginTop: 8 }}>Individual honours: {t.honours.map((h: any) => `${h.label}, ${h.merchant ?? "not yet held"}${h.value != null ? ` (${h.value})` : ""}`).join("; ")}.</div>
            )}
          </>
        )}
      </div>
    </div>
  );
}


/** How the grade is built, where the instructor can see and change it: the
    two weights and how many full days a week count as full participation. */
function GradeSettings({ wid, notify, onSaved }: { wid: string; notify: Notify; onSaved: () => void }) {
  const [s, setS] = useState<any>(null);
  const [part, setPart] = useState<number | "">(50);
  const [days, setDays] = useState<number | "">(5);
  const [busy, setBusy] = useState(false);
  const take = (out: any) => {
    setS(out);
    setPart(Math.round(out.weights.participation * 100));
    setDays(out.participation.days_per_week);
  };
  useEffect(() => {
    api.get(`/worlds/${wid}/instructor/grade-settings`).then(take).catch(() => {});
  }, [wid]);
  if (!s) return null;
  const p = part === "" ? 0 : part;
  const dirty = p !== Math.round(s.weights.participation * 100) || days !== s.participation.days_per_week;
  async function save() {
    setBusy(true);
    try {
      const out = await api.post(`/worlds/${wid}/instructor/grade-weights`, {
        participation: p / 100, mastery: (100 - p) / 100,
        participation_days_per_week: days === "" ? undefined : days });
      take(out.settings);
      notify(`Saved: participation ${p}%, mastery ${100 - p}%.`);
      onSaved();
    } catch (e: any) { notify(e.message, true); }
    setBusy(false);
  }
  return (
    <div style={{ background: "#fffdf6", border: "1px solid var(--parchment-edge)", borderRadius: 12,
                  padding: "12px 14px", margin: "10px 0" }}>
      <b style={{ fontSize: 14 }}>How the grade is built</b>
      <div className="row" style={{ gap: 18, marginTop: 8, alignItems: "center" }}>
        <div>
          <div className="muted" style={{ fontSize: SMALL }}>Participation counts for</div>
          <Stepper value={part} onChange={setPart} min={0} max={100} step={5} suffix="%"
                   label="Participation weight in percent" />
        </div>
        <div>
          <div className="muted" style={{ fontSize: SMALL }}>Mastery counts for</div>
          <div style={{ minHeight: TAP, display: "flex", alignItems: "center", fontSize: 18, fontWeight: 700 }}>
            {100 - p}%</div>
        </div>
        <div>
          <div className="muted" style={{ fontSize: SMALL }}>Full participation is</div>
          <Stepper value={days} onChange={setDays} min={1} max={7} step={1} suffix="full days a week"
                   label="Full days a week for full participation" />
        </div>
        <button disabled={busy || !dirty} style={{ minHeight: TAP }} onClick={save}>
          {busy ? "Saving…" : dirty ? "Save and regrade" : "Saved"}</button>
      </div>
      <div className="muted" style={{ fontSize: SMALL, marginTop: 8 }}>
        Participation: {s.participation.rule} Mastery: {s.mastery_rule} Wealth, renown and rank
        are never graded.</div>
    </div>
  );
}

function Gradebook({ wid, notify }: { wid: string; notify: Notify }) {
  const [rows, setRows] = useState<any[]>([]);
  const [exporting, setExporting] = useState("");
  async function exportCsv(format: "standard" | "canvas") {
    if (exporting) return;
    setExporting(format);
    try {
      const name = await downloadFile(
        `/worlds/${wid}/instructor/gradebook.csv${format === "canvas" ? "?format=canvas" : ""}`,
        "agora-gradebook.csv");
      notify(`Gradebook saved as ${name}.`);
    } catch (e: any) { notify(e.message, true); }
    setExporting("");
  }
  const load = useCallback(
    () => api.get(`/worlds/${wid}/instructor/gradebook`).then(setRows).catch(() => {}), [wid]);
  useEffect(() => { load(); }, [load]);
  const noMastery = rows.length > 0 && rows.every((r) => r.mastery === 0);
  const pct = (x: number) => `${(x * 100).toFixed(0)}%`;
  return (
    <div className="panel">
      <h3>Gradebook</h3>
      <div className="row" style={{ alignItems: "center", gap: 8 }}>
        <div className="muted" style={{ flex: "1 1 320px" }}>Grades combine participation and
          concept mastery, in the proportions set below. Evidence counts the
          tutor checks, Shop Rush questions and Call It records behind each
          student's mastery figure. Both files are in percent, one row per
          student, with email, login id and section.</div>
        <button className="quiet" style={{ minHeight: TAP }} onClick={() => exportCsv("standard")}
                disabled={!!exporting || rows.length === 0}>
          {exporting === "standard" ? "Preparing…" : "Export CSV"}</button>
        <button className="quiet" style={{ minHeight: TAP }} onClick={() => exportCsv("canvas")}
                disabled={!!exporting || rows.length === 0}
                title="Student, ID, SIS User ID, SIS Login ID, Section, then the three scores with a Points Possible row">
          {exporting === "canvas" ? "Preparing…" : "Export for Canvas"}</button>
      </div>
      <GradeSettings wid={wid} notify={notify} onSaved={load} />
      {noMastery && (
        <div className="pip-bubble" style={{ maxWidth: 560, margin: "8px 0" }}>
          No mastery evidence has been recorded yet, so mastery is 0% and
          grades currently reflect participation only.
        </div>
      )}
      <div style={{ overflowX: "auto" }}>
      <table className="book" style={{ marginTop: 8, minWidth: 560 }}>
        <thead><tr><th style={{ textAlign: "left" }}>Student</th>
          <th title="Days with any activity, out of the days the world has been open since the student joined">
            Days active</th>
          <th>Participation</th>
          <th title="Graded mastery: the average across the objectives taught so far, where an objective with no evidence yet counts as 0. The Mastery tab shows it beside the average over what has been assessed.">
            Mastery (blanks as 0)</th><th>Grade</th><th>Objectives</th>
          <th title="Tutor checks and practice / Shop Rush questions / Call It records">
            Evidence</th></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.player_id || r.merchant}>
              <td style={{ textAlign: "left" }}>{r.merchant}</td>
              <td className="muted">{r.days_open != null ? `${r.days_active} of ${r.days_open}` : ""}</td>
              <td>{pct(r.participation)}</td>
              <td>{pct(r.mastery)}</td>
              <td><b>{pct(r.grade)}</b></td>
              <td>{r.los_assessed}/{r.los_total}</td>
              <td className="muted"
                  title="Tutor checks and practice / Shop Rush questions / Call It records">
                {r.evidence
                  ? `${r.evidence.check} / ${r.evidence.rush} / ${r.evidence.forecast}` : ""}</td>
            </tr>
          ))}
        </tbody>
      </table>
      </div>
    </div>
  );
}

/** Join hard-wrapped lines so a paragraph or list item is one line: the
    renderer below works a line at a time, and a bold span broken across two
    lines used to print its asterisks. A table row and a quoted line are
    blocks of their own. (The server sends tidy markdown; this keeps the
    console right for any text it is handed.) */
function unwrap(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.replace(/\r\n/g, "\n").split("\n")) {
    const cur = raw.trim();
    const prev = out.length ? out[out.length - 1] : "";
    if (cur && prev && !/^(#|\||>)/.test(prev) && !/^(#{1,6} |[-*] |\d+\. |>|\|)/.test(cur))
      out[out.length - 1] = `${prev} ${cur}`;
    else out.push(cur);
  }
  return out;
}

const cells = (row: string) => row.replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());
const isRule = (row: string) => /^\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?$/.test(row);

// Small renderer for the playbook's markdown: headings, bullet and numbered
// lists, tables, quoted callouts (teaching hooks), bold and italics. An
// asterisk without a partner is dropped, never printed.
function Markdown({ text }: { text: string }) {
  const inline = (s: string) => {
    const out: React.ReactNode[] = [];
    const re = /\*\*(?=\S)(.+?)\*\*|\*(?=[^\s*])([^*]+?)\*/g;
    const plain = (t: string) => t.replace(/\*/g, "");
    let last = 0, m: RegExpExecArray | null, k = 0;
    while ((m = re.exec(s))) {
      if (m.index > last) out.push(plain(s.slice(last, m.index)));
      out.push(m[1] ? <b key={k++}>{plain(m[1])}</b> : <i key={k++}>{m[2]}</i>);
      last = m.index + m[0].length;
    }
    if (last < s.length) out.push(plain(s.slice(last)));
    return out;
  };
  const blocks: React.ReactNode[] = [];
  let list: React.ReactNode[] = [];
  let table: string[] = [];
  let ordered = false;
  const flush = (k: string) => {
    if (list.length) {
      const style = { margin: "4px 0 10px", paddingLeft: 22 };
      blocks.push(ordered ? <ol key={k} style={style}>{list}</ol>
        : <ul key={k} style={style}>{list}</ul>);
      list = [];
    }
    if (table.length) {
      const rows = table.filter((r) => !isRule(r)).map(cells);
      const cell: React.CSSProperties = { textAlign: "left", padding: "5px 10px", verticalAlign: "top" };
      blocks.push(
        <div key={`t${k}`} style={{ overflowX: "auto", margin: "6px 0 10px" }}>
          <table className="book" style={{ fontSize: 13.5 }}>
            <thead><tr>{rows[0].map((c, i) => <th key={i} style={cell}>{inline(c)}</th>)}</tr></thead>
            <tbody>{rows.slice(1).map((r, j) => (
              <tr key={j}>{r.map((c, i) => <td key={i} style={cell}>{inline(c)}</td>)}</tr>))}</tbody>
          </table>
        </div>);
      table = [];
    }
  };
  unwrap(text).forEach((t, i) => {
    if (t.startsWith("|")) {
      if (list.length) flush(`f${i}`);
      table.push(t);
      return;
    }
    if (table.length) flush(`f${i}`);
    if (/^#{1,2} /.test(t)) {
      flush(`f${i}`);
      blocks.push(<h3 key={i} style={{ marginTop: 14 }}>{inline(t.replace(/^#+ /, ""))}</h3>);
    } else if (/^#{3,} /.test(t)) {
      flush(`f${i}`);
      blocks.push(<h4 key={i} style={{ marginTop: 10 }}>{inline(t.replace(/^#+ /, ""))}</h4>);
    } else if (t.startsWith(">")) {
      flush(`f${i}`);
      blocks.push(
        <div key={i} style={{ margin: "8px 0", padding: "8px 12px", borderRadius: 8,
                              background: "rgba(217,169,63,0.14)",
                              borderLeft: "4px solid var(--gold)" }}>
          {inline(t.replace(/^>\s?/, ""))}</div>);
    } else if (/^[-*] /.test(t)) {
      if (list.length && ordered) flush(`f${i}`);
      ordered = false;
      list.push(<li key={i}>{inline(t.slice(2))}</li>);
    } else if (/^\d+\. /.test(t)) {
      if (list.length && !ordered) flush(`f${i}`);
      ordered = true;
      list.push(<li key={i}>{inline(t.replace(/^\d+\. /, ""))}</li>);
    } else if (t === "") {
      flush(`f${i}`);
    } else {
      flush(`f${i}`);
      blocks.push(<p key={i} style={{ margin: "6px 0" }}>{inline(t)}</p>);
    }
  });
  flush("end");
  return <div style={{ fontSize: 14.5, lineHeight: 1.5 }}>{blocks}</div>;
}

function MondayBrief({ wid, notify }: { wid: string; notify: Notify }) {
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [demo, setDemo] = useState(false);
  const [sending, setSending] = useState(false);
  const [sentTo, setSentTo] = useState("");
  const [previewing, setPreviewing] = useState(false);
  const [preview, setPreview] = useState<any>(null);
  useEffect(() => {
    api.get(`/worlds/${wid}/instructor/digest/settings`)
      .then((out) => { setEnabled(out.enabled); setDemo(!!out.demo); })
      .catch(() => setEnabled(true));
  }, [wid]);
  async function toggle(next: boolean) {
    if (next === enabled) return;
    setEnabled(next);
    try {
      await api.post(`/worlds/${wid}/instructor/digest/settings`, { enabled: next });
      notify(next ? "The brief will be emailed each week." : "The weekly email is off.");
    } catch (e: any) { setEnabled(!next); notify(e.message, true); }
  }
  async function sendNow() {
    setSending(true); setSentTo("");
    try {
      const out = await api.post(`/worlds/${wid}/instructor/digest/send`, {});
      setSentTo(out.sent_to);
      notify(`Week ${out.week} brief sent to ${out.sent_to}.`);
    } catch (e: any) { notify(e.message, true); }
    setSending(false);
  }
  async function loadPreview() {
    setPreviewing(true);
    try {
      setPreview(await api.get(`/worlds/${wid}/instructor/digest/preview`));
    } catch (e: any) { notify(e.message, true); }
    setPreviewing(false);
  }
  return (
    <div className="panel">
      <h3>Monday Brief</h3>
      <div className="muted" style={{ marginBottom: 8 }}>
        Each Monday this playbook arrives by email with the sixty-second
        version on top: the week's biggest market story, class mastery, the
        objectives that need lecture time, the students to check in with and
        why, and the gradebook attached as CSV. No login required.
      </div>
      <div className="row" style={{ alignItems: "center", gap: 8 }}>
        <button onClick={loadPreview} disabled={previewing} style={{ minHeight: TAP }}>
          {previewing ? "Assembling from your class's week…"
            : preview ? "Rebuild the preview" : "Preview this week's brief"}</button>
        {!demo && <>
          <span style={{ fontSize: 13.5 }}>Weekly email:</span>
          <Chips label="Weekly email" value={enabled ?? true} onChange={toggle}
                 options={[[true, "On"], [false, "Off"]]} />
          <button className="quiet" onClick={sendNow} disabled={sending} style={{ minHeight: TAP }}>
            {sending ? "Sending…" : "Email me this week's brief now"}</button>
          {sentTo && <span className="muted">Sent to {sentTo}.</span>}
        </>}
        {demo && <span className="muted">
          In your own course this arrives by email every Monday with the
          gradebook attached. The demo world only previews it.</span>}
      </div>
      {preview && (
        <div style={{ marginTop: 12 }}>
          <div className="muted" style={{ fontSize: SMALL, marginBottom: 6 }}>
            To: <b>{preview.to}</b>. Subject: <b>{preview.subject}</b>
            {preview.attachments?.length > 0 &&
              <>. Attachment: {preview.attachments.join(", ")}</>}
          </div>
          <iframe title="Monday Brief preview" srcDoc={preview.html}
                  sandbox=""
                  style={{ width: "100%", height: 620, border:
                           "1px solid var(--parchment-edge)", borderRadius: 12,
                           background: "#efe9d8" }} />
        </div>
      )}
    </div>
  );
}

function Playbook({ wid, notify }: { wid: string; notify: Notify }) {
  const [week, setWeek] = useState<number | "">("");
  const [pb, setPb] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [polishing, setPolishing] = useState(false);
  const asked = useRef(0);

  /** A view is instant: the stored prose, or the plain notes. When the notes
      have no stored rewrite yet the model is asked once, in the background,
      and the page swaps to the result; it is kept for every later view. */
  async function open(w: number | "" = week, fresh = false) {
    const ticket = ++asked.current;
    setBusy(true);
    let got: any = null;
    try {
      const q = w === "" ? "" : `?week=${w}`;
      got = await api.get(`/worlds/${wid}/instructor/playbook${q}`);
      if (ticket === asked.current) setPb(got);
    } catch (e: any) { notify(e.message, true); }
    setBusy(false);
    if (!got || ticket !== asked.current || !(got.can_polish || fresh)) return;
    setPolishing(true);
    try {
      const out = await api.post(`/worlds/${wid}/instructor/playbook/polish`,
                                 { week: w === "" ? null : w, fresh });
      if (ticket === asked.current) setPb(out);
    } catch { /* the plain notes stay on screen */ }
    if (ticket === asked.current) setPolishing(false);
  }
  const weeks: [number | "", string][] = [["", "This week"],
    ...[1, 2, 3, 4, 5, 6, 7].map((w) => [w, `Week ${w}`] as [number, string])];
  return (
    <div className="col">
    <div className="panel">
      <h3>Lecture playbook</h3>
      <div className="muted" style={{ marginBottom: 8 }}>
        A lecture-prep brief assembled from your class's own data: what
        happened in the market, what the class predicted in Call It, how the
        Shop Rush went, which objectives need attention, and discussion
        questions tied to decisions your students made. The same brief is
        emailed every Monday.
      </div>
      <div role="radiogroup" aria-label="Week" style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
        {weeks.map(([w, name]) => (
          <button key={String(w)} type="button" role="radio" aria-checked={pb != null && w === week}
                  className={pb != null && w === week ? "wood" : "quiet"} disabled={busy}
                  style={{ minHeight: TAP, padding: "6px 14px" }}
                  onClick={() => { setWeek(w); open(w); }}>{name}</button>
        ))}
      </div>
      {!pb && (
        <div className="row" style={{ marginTop: 10 }}>
          <button onClick={() => open()} disabled={busy} style={{ minHeight: TAP }}>
            {busy ? "Assembling from your class's data…" : "Open the playbook"}</button>
        </div>
      )}
      {pb && (
        <>
          <div className="row" style={{ alignItems: "center", gap: 8, marginTop: 10 }}>
            <span className="muted" style={{ fontSize: 13.5, flex: "1 1 260px" }}>
              {polishing ? "Showing the plain notes. The written version is on its way and will replace them here."
                : pb.polished ? "Written from this week's figures and kept, so it opens at once until the figures change."
                : "The plain notes, straight from the class's figures."}</span>
            {pb.polished && !polishing && (
              <button className="quiet" style={{ minHeight: TAP }} disabled={busy}
                      onClick={() => open(week, true)}>Write it again</button>
            )}
            <button className="quiet" style={{ minHeight: TAP }} onClick={() =>
              copyText(pb.markdown, notify, "Playbook copied as Markdown.")}>
              Copy as Markdown</button>
          </div>
          <div style={{ background: "#fffdf6", padding: "8px 18px 14px",
                        borderRadius: 12,
                        border: "1px solid var(--parchment-edge)", marginTop: 10 }}>
            <Markdown text={pb.markdown} />
          </div>
        </>
      )}
    </div>
    <MondayBrief wid={wid} notify={notify} />
    </div>
  );
}
