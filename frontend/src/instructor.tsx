/* The instructor's backstage: dashboard, feed, interventions, pedagogy. */
import React, { useCallback, useEffect, useState } from "react";
import { api, getToken } from "./api";
import { Asset, GoodIcon, Sparkline } from "./legacy/ui";

type Notify = (msg: string, error?: boolean) => void;
type Prefill = { kind: string; params: Record<string, any> } | null;

/** "supply_shock" -> "Supply shock" */
const titleize = (k: string) => {
  const s = k.replace(/_/g, " ");
  return s.charAt(0).toUpperCase() + s.slice(1);
};

const API_BASE = import.meta.env.VITE_API_URL || "";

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

function copyText(text: string, notify: Notify, done: string) {
  const p = navigator.clipboard?.writeText(text);
  if (p) p.then(() => notify(done)).catch(() => notify("Copying is blocked in this browser.", true));
  else notify("Copying is not available in this browser.", true);
}

export function InstructorScreen({ wid, notify, tab: tabProp, setTab: setTabProp }: {
  wid: string; notify: Notify;
  tab?: string; setTab?: (t: string) => void;  // optionally controlled (tour)
}) {
  const [tabState, setTabState] = useState("dashboard");
  const tab = tabProp ?? tabState;
  const setTab = setTabProp ?? setTabState;
  const [prefill, setPrefill] = useState<Prefill>(null);
  const tabs: [string, string][] = [
    ["dashboard", "Dashboard"], ["feed", "Feed"], ["interventions", "Interventions"],
    ["heatmap", "Mastery"], ["gradebook", "Gradebook"], ["playbook", "Playbook"], ["finale", "Project & Wars"]];

  function respond(kind: string, params: Record<string, any>) {
    setPrefill({ kind, params });
    setTab("interventions");
  }

  return (
    <div className="col">
      <div className="places">
        {tabs.map(([t, label]) => (
          <div key={t} className={`place-tile ${tab === t ? "active" : ""}`}
               onClick={() => setTab(t)} role="button">{label}</div>
        ))}
      </div>
      {tab === "dashboard" && <Dashboard wid={wid} notify={notify} />}
      {tab === "feed" && <Feed wid={wid} onRespond={respond}
                               onRoster={() => setTab("dashboard")} />}
      {tab === "interventions" &&
        <Interventions wid={wid} notify={notify} prefill={prefill} />}
      {tab === "heatmap" && <Heatmap wid={wid} />}
      {tab === "gradebook" && <Gradebook wid={wid} notify={notify} />}
      {tab === "playbook" && <Playbook wid={wid} notify={notify} />}
      {tab === "finale" && <Finale wid={wid} />}
    </div>
  );
}

function RulesChips({ rules, fishing, day }: { rules: any; fishing?: any; day: number }) {
  const chips: { icon: string; glyph: string; label: string; cls: string }[] = [];
  // A supply shock changes what the class gathers until the close of day `until - 1`.
  Object.entries(rules?.yields || {}).forEach(([g, y]: [string, any]) => {
    if (y && typeof y.mult === "number" && y.mult !== 1 && y.until > day)
      chips.push({ icon: "ui/icon_scale", glyph: "",
                   label: `${g} gathering at ${Math.round(y.mult * 100)}% through day ${y.until - 1}`,
                   cls: y.mult < 1 ? "heat-bad" : "heat-good" });
  });
  Object.entries(rules?.ceilings || {}).forEach(([g, p]) =>
    chips.push({ icon: "ui/icon_scale", glyph: "⚖️",
                 label: `${g} ceiling ${p}`, cls: "heat-bad" }));
  Object.entries(rules?.floors || {}).forEach(([g, p]) =>
    chips.push({ icon: "ui/icon_scale", glyph: "⚖️",
                 label: `${g} floor ${p}`, cls: "heat-good" }));
  Object.entries(rules?.taxes || {}).forEach(([g, t]) =>
    chips.push({ icon: "ui/icon_tax", glyph: "🏛️",
                 label: `${g} tax ${t}/unit`, cls: "" }));
  Object.entries(rules?.subsidies || {}).forEach(([g, s]) =>
    chips.push({ icon: "ui/icon_subsidy", glyph: "🎁",
                 label: `${g} subsidy ${s}/unit`, cls: "" }));
  if (rules?.smog_tax_per_unit)
    chips.push({ icon: "ui/icon_smog", glyph: "🏭",
                 label: `soot levy ${rules.smog_tax_per_unit}/unit of smoke`, cls: "" });
  if (fishing?.closed)
    chips.push({ icon: "ui/icon_scale", glyph: "", label: "fishery closed", cls: "heat-bad" });
  if (fishing?.quota)
    chips.push({ icon: "ui/icon_scale", glyph: "",
                 label: `fishing quota ${fishing.quota} per merchant per day`, cls: "" });
  if (chips.length === 0)
    return <span className="muted">No shocks, price controls, taxes, subsidies or fishery rules in force.</span>;
  return <>{chips.map((c) => (
    <span key={`${c.icon}${c.label}`} className={`tag ${c.cls}`}>
      <Asset slot={c.icon} glyph={c.glyph} size={14} /> {c.label}</span>))}</>;
}

function Dashboard({ wid, notify }: { wid: string; notify: Notify }) {
  const [data, setData] = useState<any>(null);
  const load = useCallback(
    () => api.get(`/worlds/${wid}/instructor/dashboard`).then(setData).catch(() => {}),
    [wid]);
  useEffect(() => { load(); }, [load]);
  const [busy, setBusy] = useState(false);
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
      <div className="row">
        <div className="panel grow">
          <h3>World vitals</h3>
          <div className="row">
            <span className="plaque">Week {w.week}</span>
            <span className="plaque">Day {w.day}</span>
            <span className="plaque">{w.state.charAt(0).toUpperCase() + w.state.slice(1)}</span>
            <span className="plaque" style={{ cursor: "pointer" }}
                  title="Click to copy"
                  onClick={() => copyText(w.join_code, notify, "Join code copied.")}>
              Join code: <b>{w.join_code}</b> ⧉</span>
            {w.smog > 0 && <span className="plaque">
              <Asset slot="ui/icon_smog" glyph="🏭" size={14} /> Smog {w.smog}</span>}
            <span className="plaque" title="fish stock">
              <GoodIcon good="fish" size={14} /> {w.fish_stock}</span>
            {w.demo && <span className="plaque"
              title="Shared demo world: lifecycle buttons are disabled; interventions work.">
              <Asset slot="ui/icon_flask" glyph="🧪" size={14} /> Demo world</span>}
          </div>
          {w.demo ? (
            <div className="muted" style={{ marginTop: 10 }}>
              This shared demo world runs and reseeds itself nightly, so the
              lifecycle controls are disabled here. Interventions and lessons
              remain available.
            </div>
          ) : (
            <div className="row" style={{ marginTop: 10 }}>
              {/* expected_day / expected_week: the server refuses a second
                  click that would close the next day or skip a week. */}
              <button disabled={busy} onClick={() =>
                act(`/worlds/${wid}/instructor/close-day`, { expected_day: w.day },
                    `Day ${w.day} closed.`)}>
                Run daily close</button>
              <button className="wood" disabled={busy} onClick={() =>
                act(`/worlds/${wid}/instructor/advance-week`, { expected_week: w.week },
                    `Week ${w.week} closed; week ${w.week + 1} is open.`)}>
                Advance week</button>
              <button className="quiet" disabled={busy}
                title="Moves the world to its epilogue: trading stops and students see their recaps."
                onClick={() =>
                  act(`/worlds/${wid}/instructor/state`, { state: "epilogue" },
                      "World moved to epilogue.")}>End world</button>
            </div>
          )}
          <div style={{ marginTop: 8 }}><RulesChips rules={w.market_rules} fishing={w.fishing_rules} day={w.day} /></div>
        </div>
        <div className="panel grow">
          <h3>Vitals over time</h3>
          <div className="kicker">trade volume</div>
          <Sparkline points={data.vitals.map((v: any) => v.volume)} width={340} height={56} />
          <div className="kicker">wealth gini (bp)</div>
          <Sparkline points={data.vitals.map((v: any) => v.gini_bp)} width={340} height={56}
                     stroke="#c4633e" />
          <div className="kicker">fish stock</div>
          <Sparkline points={data.vitals.map((v: any) => v.fish_stock)} width={340}
                     height={56} stroke="#4a7a96" />
        </div>
      </div>
      <div className="row">
        <div className="panel grow">
          <h3>Price charts</h3>
          <div className="row">
            {Object.entries(data.charts).map(([good, pts]: [string, any]) => (
              <div key={good} style={{ flex: "1 1 200px" }}>
                <div className="kicker"><GoodIcon good={good} size={16} /> {good}</div>
                <Sparkline points={pts.map((p: any) => p.close)} width={210} height={56} />
              </div>
            ))}
          </div>
        </div>
        <div className="panel" style={{ flex: "0 1 320px" }}>
          <h3>Students</h3>
          <div className="muted" style={{ fontSize: 12, marginBottom: 4 }}>
            Purse in coppers and the last day each student was active.</div>
          {data.roster.map((p: any) => (
            <div key={p.player_id} style={{ display: "flex", gap: 8 }}>
              <span style={{ flex: 1 }}>{p.merchant}</span>
              <span className="muted">{p.coins.toLocaleString()}c</span>
              <span className={w.day - p.last_active_day >= 5 ? "heat-bad" : "muted"}
                    title="last active">
                day {p.last_active_day}
              </span>
            </div>
          ))}
        </div>
      </div>
      {!w.demo && <RosterPanel wid={wid} notify={notify} />}
    </div>
  );
}

/** Who may join: open (the class code is enough), an allow-list of email
    addresses, or one personal code per student. */
function RosterPanel({ wid, notify }: { wid: string; notify: Notify }) {
  const [r, setR] = useState<any>(null);
  const [emails, setEmails] = useState("");
  const [seats, setSeats] = useState(30);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api.get(`/worlds/${wid}/instructor/roster`).then(setR).catch(() => {});
  }, [wid]);
  if (!r) return null;

  async function save(body: any, msg: string) {
    setBusy(true);
    try {
      const out = await api.post(`/worlds/${wid}/instructor/roster`, body);
      setR(out);
      if (out.rejected?.length)
        notify(`Not valid addresses, skipped: ${out.rejected.slice(0, 5).join(", ")}`, true);
      else notify(msg);
    } catch (e: any) { notify(e.message, true); }
    setBusy(false);
  }
  const modes: [string, string, string][] = [
    ["open", "Open", "Anyone with the class join code can join."],
    ["emails", "Email allow-list", "Only accounts whose address is on the list can join."],
    ["codes", "Personal codes", "Each student joins with a code of their own, usable once."],
  ];
  const freeSeats = r.seats.filter((x: any) => !x.claimed);
  return (
    <div className="panel">
      <h3>Class roster and joining</h3>
      <div className="muted" style={{ marginBottom: 8 }}>
        Registration is open by default, which lets a student create a second
        account and pass its starting purse to the first. A roster limits the
        class to the people you list. Students already in the class stay in it.
      </div>
      <div className="row" style={{ gap: 8 }}>
        {modes.map(([m, label, hint]) => (
          <div key={m} role="button" title={hint}
               className={`place-tile ${r.mode === m ? "active" : ""}`}
               style={{ flex: "1 1 180px", textAlign: "left", padding: "8px 12px",
                        opacity: busy ? 0.6 : 1 }}
               onClick={() => !busy && r.mode !== m && save({ mode: m },
                 m === "open" ? "The roster is off: the class code is enough to join."
                   : `Roster on: ${label.toLowerCase()}.`)}>
            <b>{label}</b>
            <div style={{ fontSize: 12 }}>{hint}</div>
          </div>
        ))}
      </div>

      {r.mode === "emails" && (
        <div style={{ marginTop: 12 }}>
          <div className="row" style={{ alignItems: "flex-start" }}>
            <textarea rows={4} style={{ flex: "1 1 320px" }} value={emails}
                      placeholder="Paste addresses, one per line or separated by commas"
                      onChange={(e) => setEmails(e.target.value)} />
            <div className="col" style={{ gap: 6 }}>
              <button disabled={busy || !emails.trim()} onClick={async () => {
                await save({ add_emails: emails }, "Addresses added to the roster.");
                setEmails("");
              }}>Add to roster</button>
              <button className="quiet" disabled={busy} onClick={() =>
                save({ list_current: true }, "Everyone already in the class is on the roster.")}>
                Add everyone already in the class</button>
            </div>
          </div>
          <div className="muted" style={{ fontSize: 12.5, margin: "8px 0 4px" }}>
            {r.counts.listed_emails} on the roster, {r.counts.emails_joined} joined.</div>
          <div style={{ maxHeight: 180, overflowY: "auto" }}>
            {r.emails.map((e: any) => (
              <div key={e.email} style={{ display: "flex", gap: 8, fontSize: 13.5 }}>
                <span style={{ flex: 1 }}>{e.email}</span>
                <span className="muted">{e.joined ? "joined" : "not yet joined"}</span>
                <a style={{ cursor: "pointer" }} title="Remove from the roster"
                   onClick={() => save({ remove_emails: [e.email] }, "Removed.")}>remove</a>
              </div>
            ))}
          </div>
        </div>
      )}

      {r.mode === "codes" && (
        <div style={{ marginTop: 12 }}>
          <div className="row" style={{ alignItems: "center" }}>
            <label>Generate
              <input type="number" min={1} max={200} value={seats}
                     style={{ width: 64, margin: "0 6px" }}
                     onChange={(e) => setSeats(Math.max(1, +e.target.value || 1))} />
              personal codes</label>
            <button disabled={busy} onClick={() =>
              save({ new_seats: seats }, `${seats} personal codes generated.`)}>Generate</button>
            {freeSeats.length > 0 && (
              <button className="quiet" onClick={() => copyText(
                freeSeats.map((x: any) => x.join_with).join("\n"), notify,
                `${freeSeats.length} unused codes copied, one per line.`)}>
                Copy unused codes</button>
            )}
          </div>
          <div className="muted" style={{ fontSize: 12.5, margin: "8px 0 4px" }}>
            {r.counts.seats} codes, {r.counts.seats_claimed} used. A student types the
            whole code (for example {r.join_code}-ABC234) into the join box.</div>
          <div style={{ maxHeight: 180, overflowY: "auto", columns: "3 220px" }}>
            {r.seats.map((x: any) => (
              <div key={x.seat} style={{ fontSize: 13, breakInside: "avoid" }}>
                <code>{x.join_with}</code>{" "}
                <span className="muted">{x.claimed ? (x.merchant || "used") : "unused"}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {r.mode !== "open" && r.unlisted.length > 0 && (
        <div style={{ marginTop: 12 }}>
          <div className="kicker">{r.mode === "codes"
            ? "joined with the class code, before personal codes"
            : "in the class but not on the roster"}</div>
          {r.unlisted.map((m: any) => (
            <div key={m.player_id} style={{ display: "flex", gap: 8, fontSize: 13.5 }}>
              <span style={{ flex: "0 1 200px" }}>{m.merchant}</span>
              <span className="muted" style={{ flex: 1 }}>{m.email}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// What the one-click response to each detected-moment kind should be.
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
  disengagement: () => ({ kind: "stimulus", params: { amount: 50 } }),
};

function goodOf(m: any): string {
  return m.payload?.good || "";
}

function Feed({ wid, onRespond, onRoster }: {
  wid: string; onRespond: (kind: string, params: Record<string, any>) => void;
  onRoster: () => void;
}) {
  const [feed, setFeed] = useState<any>(null);
  useEffect(() => {
    api.get(`/worlds/${wid}/instructor/feed`).then(setFeed).catch(() => {});
  }, [wid]);
  if (!feed) return <div className="panel">Loading…</div>;

  // Digest: collapse the daily drumbeat into one card per (kind, good).
  const groups = new Map<string, any[]>();
  for (const m of feed.moments) {
    const key = `${m.kind}|${goodOf(m)}`;
    groups.set(key, [...(groups.get(key) || []), m]);
  }
  const sevRank: any = { alert: 2, notable: 1, info: 0 };
  const cards = [...groups.entries()].map(([key, ms]) => {
    const [kind, good] = key.split("|");
    const latest = ms.reduce((a, b) => (a.day >= b.day ? a : b));
    const sev = ms.reduce((s, m) => sevRank[m.severity] > sevRank[s] ? m.severity : s,
                          "info");
    const days = ms.map((m) => m.day);
    return { key, kind, good, ms, latest, sev,
             dayLo: Math.min(...days), dayHi: Math.max(...days) };
  }).sort((a, b) => b.latest.day - a.latest.day
    || sevRank[b.sev] - sevRank[a.sev]);

  return (
    <div className="row">
      <div className="panel grow">
        <h3>Detected moments</h3>
        <div className="muted" style={{ marginBottom: 8 }}>
          Market events detected in your world, newest first. Repeated alerts are
          grouped, and each can be answered with a one-click response.
        </div>
        {(feed.suspected_alts || []).map((a: any) => (
          <div key={a.player_id} className={`moment-card ${a.severity}`}>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <span className="kicker" style={{ letterSpacing: "0.1em" }}>
                possible second account</span>
              <span className="muted" style={{ fontSize: 11 }}>
                {a.day_lo === a.day_hi ? `day ${a.day_hi}` : `days ${a.day_lo}–${a.day_hi}`}
              </span>
              {feed.roster_mode === "open" && (
                <button className="quiet" style={{ marginLeft: "auto",
                                                   padding: "2px 10px", fontSize: 12 }}
                        onClick={onRoster}>Roster settings</button>
              )}
            </div>
            <div style={{ fontSize: 14, marginTop: 3 }}>
              <b>{a.merchant}</b>{a.email ? ` (${a.email})` : ""} may be a second account
              for <b>{a.counterpart.merchant}</b>
              {a.counterpart.email ? ` (${a.counterpart.email})` : ""}.
            </div>
            <ul style={{ margin: "4px 0 0", paddingLeft: 20, fontSize: 13 }}>
              {a.reasons.map((reason: string, i: number) => <li key={i}>{reason}</li>)}
            </ul>
            <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>
              This is a pattern in the trade record, not proof. Two friends who
              trade only with each other look the same.
            </div>
          </div>
        ))}
        {cards.length === 0 && <div className="muted">No notable events yet.
          As students trade, shortages, price spikes, and cartels will appear here.</div>}
        {cards.map((c) => (
          <div key={c.key} className={`moment-card ${c.sev}`}>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <span className="kicker" style={{ letterSpacing: "0.1em" }}>
                {c.kind.replace(/_/g, " ")}{c.good ? ` · ${c.good}` : ""}
              </span>
              <span className="count-badge">×{c.ms.length}</span>
              <span className="muted" style={{ fontSize: 11 }}>
                {c.dayLo === c.dayHi ? `day ${c.dayHi}` : `days ${c.dayLo}–${c.dayHi}`}
              </span>
              {MOMENT_RESPONSES[c.kind] && (
                <button className="quiet" style={{ marginLeft: "auto",
                                                   padding: "2px 10px", fontSize: 12 }}
                        onClick={() => {
                          const p = MOMENT_RESPONSES[c.kind](c.good);
                          if (p) onRespond(p.kind, p.params);
                        }}>
                  Respond</button>
              )}
            </div>
            <div style={{ fontSize: 14, marginTop: 3 }}>{c.latest.summary}</div>
            {c.ms.length > 1 && (
              <details style={{ marginTop: 4 }}>
                <summary className="muted" style={{ cursor: "pointer", fontSize: 12 }}>
                  {c.ms.length - 1} earlier
                </summary>
                {c.ms.filter((m) => m !== c.latest)
                  .sort((a: any, b: any) => b.day - a.day)
                  .map((m: any) => (
                    <div key={m.id} className="muted" style={{ fontSize: 12 }}>
                      day {m.day}: {m.summary}
                    </div>
                  ))}
              </details>
            )}
          </div>
        ))}
      </div>
      <div className="panel" style={{ flex: "0 1 340px" }}>
        <h3>Events and interventions</h3>
        {feed.interventions.length === 0 &&
          <div className="muted">None yet. The course script and anything you
            run from the Interventions tab are listed here as the town heard them.</div>}
        {feed.interventions.map((i: any, idx: number) => (
          <div key={idx} className="crier-post">
            <div className="crier-kicker">day {i.day} · {titleize(i.kind)}</div>
            <div style={{ fontSize: 13 }}>{i.crier}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

// Per-parameter form fields; anything unlisted falls back to the JSON editor.
const PARAM_FIELDS: Record<string, { label: string; type: string; step?: number;
                                     def: any; hint?: string }> = {
  good: { label: "Good", type: "good", def: "grain" },
  goods: { label: "Goods", type: "goods", def: ["garments"] },
  // price and per_unit start from the chosen good's last close (scaled()).
  price: { label: "Price (coppers)", type: "number", def: "" },
  per_unit: { label: "Per unit (coppers)", type: "number", def: "" },
  days: { label: "Days", type: "number", def: 3 },
  price_mult: { label: "Price multiplier", type: "number", step: 0.1, def: 1.5,
                hint: "Above 1, NPCs pay and charge more." },
  qty_mult: { label: "Quantity multiplier", type: "number", step: 0.1, def: 0.5,
              hint: "Below 1 creates scarcity; above 1, a glut." },
  per_player_per_day: { label: "Per merchant per day", type: "number", def: 3 },
  closed: { label: "Fishery closed?", type: "bool", def: true },
  auction_id: { label: "Auction ID", type: "text", def: "glowdye-1" },
  licenses: { label: "Licenses for sale", type: "number", def: 4 },
  close_day_offset: { label: "Closes in (days)", type: "number", def: 2 },
  amount: { label: "Coppers per merchant", type: "number", def: 50 },
  player_id: { label: "Merchant", type: "player", def: "" },
  "player_id?": { label: "Merchant (optional)", type: "player", def: "" },
  divest_fraction: { label: "Divest fraction", type: "number", step: 0.1, def: 0.5 },
  fine: { label: "Fine (coppers)", type: "number", def: 100 },
};

function Interventions({ wid, notify, prefill }: {
  wid: string; notify: Notify; prefill: Prefill;
}) {
  const [catalog, setCatalog] = useState<Record<string, any>>({});
  const [goods, setGoods] = useState<{ id: string; name: string; anchor?: number;
                                       last_close?: number }[]>([]);
  const [roster, setRoster] = useState<{ player_id: string; merchant: string }[]>([]);
  const [kind, setKind] = useState("supply_shock");
  const [params, setParams] = useState<Record<string, any>>(
    { good: "grain", price_mult: 1.6, qty_mult: 0.45, days: 5 });
  const [rawMode, setRawMode] = useState(false);
  const [rawText, setRawText] = useState("");
  const [scheduleDay, setScheduleDay] = useState<number | "">("");
  const [preview, setPreview] = useState("");

  useEffect(() => {
    api.get(`/worlds/${wid}/instructor/interventions`).then((out) => {
      setCatalog(out.catalog); setGoods(out.goods); setRoster(out.roster);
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
    return (
      <React.Fragment key={p}>
        <label>{spec.label}</label>
        <div>
          {spec.type === "good" && (
            <select value={val} onChange={(e) => {
              // a new good is a new price scale: refill the amounts from it
              const g = e.target.value;
              setParams((cur) => ({ ...cur, good: g, ...scaled(kind, g) }));
            }}>
              {goods.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
            </select>
          )}
          {spec.type === "goods" && (
            <div className="row" style={{ gap: 6 }}>
              {goods.map((g) => {
                const on = (val || []).includes(g.id);
                return (
                  <span key={g.id} className="tag"
                        style={{ cursor: "pointer",
                                 background: on ? "var(--sage)" : undefined,
                                 color: on ? "#fff" : undefined }}
                        onClick={() => set(on ? val.filter((x: string) => x !== g.id)
                                             : [...(val || []), g.id])}>
                    {g.name}
                  </span>
                );
              })}
            </div>
          )}
          {spec.type === "number" && (
            <input type="number" step={spec.step || 1} value={val}
                   style={{ width: 110 }}
                   onChange={(e) => set(e.target.value === "" ? ""
                     : +e.target.value)} />
          )}
          {spec.type === "text" && (
            <input value={val} style={{ width: 160 }}
                   onChange={(e) => set(e.target.value)} />
          )}
          {spec.type === "bool" && (
            <select value={String(val)} onChange={(e) => set(e.target.value === "true")}>
              <option value="true">yes</option>
              <option value="false">no</option>
            </select>
          )}
          {spec.type === "player" && (
            <select value={val} onChange={(e) => set(e.target.value)}>
              <option value="">Choose…</option>
              {roster.map((r) => (
                <option key={r.player_id} value={r.player_id}>{r.merchant}</option>
              ))}
            </select>
          )}
          {spec.hint && <span className="muted" style={{ marginLeft: 8,
            fontSize: 12 }}>{spec.hint}</span>}
          {(p === "price" || (p === "per_unit" && "good" in params)) && (() => {
            const g = goods.find((x) => x.id === params.good);
            return g ? <span className="muted" style={{ marginLeft: 8, fontSize: 12 }}>
              {g.name} last closed at {g.last_close ?? g.anchor}.</span> : null;
          })()}
        </div>
      </React.Fragment>
    );
  }

  return (
    <div className="col">
    <Lessons wid={wid} notify={notify} />
    <div className="row">
      <div className="panel" style={{ flex: "0 1 300px" }}>
        <h3>Catalog</h3>
        {Object.entries(catalog).map(([k, v]: [string, any]) => (
          <div key={k} className="place-tile"
               style={{ textAlign: "left", marginBottom: 6, padding: "6px 10px",
                        background: k === kind ? "var(--wood)" : undefined,
                        color: k === kind ? "var(--parchment)" : undefined }}
               onClick={() => pick(k)}
               role="button">
            <b>{titleize(k)}</b>
            <div style={{ fontSize: 12 }}>{v.blurb}</div>
          </div>
        ))}
      </div>
      <div className="panel grow">
        <h3>{titleize(kind)}</h3>
        <div className="muted">Students experience interventions as in-world news
          from the Town Crier. Your name never appears.</div>
        {!rawMode ? (
          <div className="form-grid">
            {(catalog[kind]?.params || []).map((p: string) => field(p))}
          </div>
        ) : (
          <textarea rows={4} style={{ width: "100%", marginTop: 8 }}
                    value={rawText} onChange={(e) => setRawText(e.target.value)} />
        )}
        <div className="row" style={{ alignItems: "center", marginTop: 10 }}>
          <button className="quiet" onClick={doPreview}>Preview impact</button>
          <button onClick={() => run(false)}>Execute now</button>
          <label className="muted">or schedule for day:
            <input type="number" style={{ width: 64, marginLeft: 6 }}
                   value={scheduleDay}
                   onChange={(e) => setScheduleDay(
                     e.target.value === "" ? "" : +e.target.value)} />
          </label>
          <button className="wood" disabled={scheduleDay === ""}
                  onClick={() => run(true)}>Schedule</button>
          <button className="quiet" style={{ marginLeft: "auto", fontSize: 12 }}
                  onClick={() => {
                    if (!rawMode) setRawText(JSON.stringify(effective(), null, 1));
                    setRawMode(!rawMode);
                  }}>
            {rawMode ? "Form" : "Raw JSON"}</button>
        </div>
        {preview && <div className="pip-bubble" style={{ marginTop: 10 }}>{preview}</div>}
      </div>
    </div>
    </div>
  );
}

/** Lessons: a short, dated sequence of related interventions behind one
    click. Each card is its own preview: the exact steps, days and prices. */
function Lessons({ wid, notify }: { wid: string; notify: Notify }) {
  const [data, setData] = useState<any>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(
    () => api.get(`/worlds/${wid}/instructor/lessons`).then(setData).catch(() => {}),
    [wid]);
  useEffect(() => { load(); }, [load]);
  if (!data) return null;

  async function launch(lesson: any) {
    if (busy) return;
    setBusy(true);
    try {
      const out = await api.post(`/worlds/${wid}/instructor/lessons`,
                                 { lesson_id: lesson.id });
      const later = out.scheduled.length
        ? ` ${out.scheduled.length} more step${out.scheduled.length === 1 ? "" : "s"} scheduled through day ${
            Math.max(...out.scheduled.map((x: any) => x.day))}.` : "";
      notify(`Lesson started: ${out.title}.${later}`);
      await load();
    } catch (e: any) { notify(e.message, true); }
    setBusy(false);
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
          <div key={l.id} role="button"
               className={`place-tile ${open === l.id ? "active" : ""}`}
               style={{ flex: "1 1 220px", textAlign: "left", padding: "8px 12px" }}
               onClick={() => setOpen(open === l.id ? null : l.id)}>
            <b>{l.title}</b>
            <div style={{ fontSize: 12 }}>{l.concept}</div>
          </div>
        ))}
      </div>
      {sel && (
        <div style={{ marginTop: 12 }}>
          <div style={{ fontSize: 14 }}>{sel.summary}</div>
          <table className="book" style={{ marginTop: 8 }}>
            <thead><tr><th style={{ textAlign: "left" }}>When</th>
              <th style={{ textAlign: "left" }}>Intervention</th>
              <th style={{ textAlign: "left" }}>What it does</th></tr></thead>
            <tbody>
              {sel.steps.map((st: any, i: number) => (
                <tr key={i}>
                  <td style={{ textAlign: "left", whiteSpace: "nowrap" }}>
                    {st.when === "now" ? `Now (day ${st.day})` : titleize(st.when)}</td>
                  <td style={{ textAlign: "left", whiteSpace: "nowrap" }}>{titleize(st.kind)}</td>
                  <td style={{ textAlign: "left" }}>{st.what}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="row" style={{ marginTop: 10, alignItems: "flex-start" }}>
            <div style={{ flex: "1 1 280px" }}>
              <div className="kicker">what to watch</div>
              <ul style={{ margin: "2px 0 0", paddingLeft: 20, fontSize: 13 }}>
                {sel.watch.map((x: string, i: number) => <li key={i}>{x}</li>)}</ul>
            </div>
            <div style={{ flex: "1 1 280px" }}>
              <div className="kicker">debrief questions</div>
              <ul style={{ margin: "2px 0 0", paddingLeft: 20, fontSize: 13 }}>
                {sel.debrief.map((x: string, i: number) => <li key={i}>{x}</li>)}</ul>
            </div>
          </div>
          {sel.conflicts.map((c: string, i: number) => (
            <div key={i} className="heat-bad" style={{ fontSize: 13, marginTop: 6 }}>{c}</div>
          ))}
          <div className="row" style={{ alignItems: "center", marginTop: 10 }}>
            <button disabled={busy || !sel.available} onClick={() => launch(sel)}>
              {busy ? "Starting…" : "Start this lesson"}</button>
            <span className="muted" style={{ fontSize: 13 }}>
              {sel.available
                ? `Runs through day ${sel.ends_day}. Students see each step as news from the Town Crier.`
                : sel.unavailable_reason}</span>
          </div>
        </div>
      )}
    </div>
  );
}

const heatColor = (pct: number | null) =>
  pct == null ? "#eee" : pct > 70 ? "var(--sage)" : pct > 40 ? "#ecc473" : "var(--terracotta)";

function HeatLegend() {
  return (
    <div className="row" style={{ gap: 14, margin: "2px 0 10px", fontSize: 12 }}>
      {[["var(--sage)", "Above 70%: mastered"],
        ["#ecc473", "40–70%: developing"],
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
                                  gap: 8, marginBottom: 4, fontSize: 12.5 }}>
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
                 style={{ fontSize: 12.5, fontStyle: "italic", margin: "5px 0",
                          paddingLeft: 10,
                          borderLeft: "3px solid var(--parchment-edge)" }}>
              “{s}”
            </div>
          ))}
        </>
      )}
      <EvidenceLine counts={lo.evidence} label="evidence behind this column" />
      <div className="muted" style={{ fontSize: 12, marginTop: 12 }}>
        Students see this objective with their own score in Pip's Study and can
        practice it directly, so low cells often recover between lectures.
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

function Heatmap({ wid }: { wid: string }) {
  const [data, setData] = useState<any>(null);
  const [sel, setSel] = useState<string | null>(null);
  useEffect(() => {
    api.get(`/worlds/${wid}/instructor/heatmap`).then((d) => {
      setData(d);
      // Open on the objective that most needs lecture time.
      const assessed = d.los.filter((lo: any) => lo.class_avg != null);
      const weakest = assessed.sort((a: any, b: any) => a.class_avg - b.class_avg)[0];
      setSel((weakest || d.los[0])?.id ?? null);
    }).catch(() => {});
  }, [wid]);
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
          <span className="plaque">class average <b>{data.class_avg ?? "—"}%</b></span>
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
          class picture, and where its evidence came from.
        </div>
        <EvidenceLine counts={data.evidence} label="evidence so far" />
      </div>
      <div className="row">
        <div className="panel grow" style={{ overflowX: "auto" }}>
          <HeatLegend />
          <table style={{ borderCollapse: "collapse", fontSize: 12 }}>
            <thead>
              <tr>
                <th />
                {weekSpans.map(({ week, span }, i) => (
                  <th key={week} colSpan={span}
                      style={{ fontSize: 10, fontWeight: 700, letterSpacing: "0.08em",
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
                      onClick={() => setSel(lo.id)}
                      style={{ padding: "4px 2px", verticalAlign: "bottom",
                               fontSize: 10, cursor: "pointer",
                               fontWeight: sel === lo.id ? 800 : 500,
                               background: sel === lo.id
                                 ? "rgba(122,148,96,0.14)" : undefined,
                               borderRadius: "6px 6px 0 0" }}>
                    <div style={{ writingMode: "vertical-rl",
                                  transform: "rotate(180deg)",
                                  height: 130, overflow: "hidden",
                                  textOverflow: "ellipsis", whiteSpace: "nowrap",
                                  margin: "0 auto" }}>
                      {loLabel(lo)}
                    </div>
                  </th>
                ))}
                <th style={{ fontSize: 10, verticalAlign: "bottom", padding: "4px 2px" }}>
                  <div style={{ writingMode: "vertical-rl", transform: "rotate(180deg)",
                                height: 130, margin: "0 auto", fontWeight: 700 }}>
                    Average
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
                      style={{ width: 26, height: 22, background: heatColor(lo.class_avg),
                               border: "1px solid #fff", textAlign: "center",
                               fontWeight: 700, cursor: "pointer" }}>
                    {lo.class_avg ?? ""}
                  </td>
                ))}
                <td style={{ textAlign: "center", fontWeight: 700 }}>
                  {data.class_avg ?? ""}</td>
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
                          style={{ width: 26, height: 22, background: heatColor(pct),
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
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="panel" style={{ flex: "0 0 340px", alignSelf: "flex-start" }}>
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

function Gradebook({ wid, notify }: { wid: string; notify: Notify }) {
  const [rows, setRows] = useState<any[]>([]);
  const [exporting, setExporting] = useState(false);
  async function exportCsv() {
    if (exporting) return;
    setExporting(true);
    try {
      const name = await downloadFile(`/worlds/${wid}/instructor/gradebook.csv`,
                                      "agora-gradebook.csv");
      notify(`Gradebook saved as ${name}.`);
    } catch (e: any) { notify(e.message, true); }
    setExporting(false);
  }
  useEffect(() => {
    api.get(`/worlds/${wid}/instructor/gradebook`).then(setRows).catch(() => {});
  }, [wid]);
  const noMastery = rows.length > 0 && rows.every((r) => r.mastery === 0);
  return (
    <div className="panel">
      <h3>Gradebook</h3>
      <div className="row" style={{ alignItems: "center" }}>
        <div className="muted" style={{ flex: 1 }}>Grades combine participation and
          concept mastery. In-game wealth is never graded. Evidence counts the
          tutor checks, Shop Rush questions and Call It records behind each
          student's mastery figure.</div>
        <button className="quiet" onClick={exportCsv} disabled={exporting || rows.length === 0}>
          {exporting ? "Preparing…" : "Export CSV"}</button>
      </div>
      {noMastery && (
        <div className="pip-bubble" style={{ maxWidth: 560, margin: "8px 0" }}>
          No mastery evidence has been recorded yet, so mastery is 0% and
          grades currently reflect participation only.
        </div>
      )}
      <table className="book" style={{ marginTop: 8 }}>
        <thead><tr><th style={{ textAlign: "left" }}>Student</th><th>Participation</th>
          <th>Mastery</th><th>Grade</th><th>Objectives</th>
          <th title="Tutor checks and practice / Shop Rush questions / Call It records">
            Evidence</th></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.player_id || r.merchant}>
              <td style={{ textAlign: "left" }}>{r.merchant}</td>
              <td>{(r.participation * 100).toFixed(0)}%</td>
              <td>{(r.mastery * 100).toFixed(0)}%</td>
              <td><b>{(r.grade * 100).toFixed(0)}%</b></td>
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
  );
}

/** Join hard-wrapped lines so a paragraph or list item is one line: the
    renderer below works a line at a time, and a bold span broken across two
    lines used to print its asterisks. (The server sends tidy markdown; this
    keeps the console right for any text it is handed.) */
function unwrap(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.replace(/\r\n/g, "\n").split("\n")) {
    const cur = raw.trim();
    const prev = out.length ? out[out.length - 1] : "";
    if (cur && prev && !prev.startsWith("#") && !/^(#{1,6} |[-*] |\d+\. |> )/.test(cur))
      out[out.length - 1] = `${prev} ${cur}`;
    else out.push(cur);
  }
  return out;
}

// Small renderer for the playbook's markdown: headings, bullet and numbered
// lists, bold and italics. An asterisk without a partner is dropped.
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
  let ordered = false;
  const flush = (k: string) => {
    if (list.length) {
      const style = { margin: "4px 0 10px", paddingLeft: 22 };
      blocks.push(ordered ? <ol key={k} style={style}>{list}</ol>
        : <ul key={k} style={style}>{list}</ul>);
      list = [];
    }
  };
  unwrap(text).forEach((t, i) => {
    if (/^#{1,2} /.test(t)) {
      flush(`f${i}`);
      blocks.push(<h3 key={i} style={{ marginTop: 14 }}>{inline(t.replace(/^#+ /, ""))}</h3>);
    } else if (/^#{3,} /.test(t)) {
      flush(`f${i}`);
      blocks.push(<h4 key={i} style={{ marginTop: 10 }}>{inline(t.replace(/^#+ /, ""))}</h4>);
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
  return <div style={{ fontSize: 14.5 }}>{blocks}</div>;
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
  async function toggle() {
    const next = !enabled;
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
        objectives that need lecture time, students who may need a nudge, and
        the gradebook attached as CSV. No login required.
      </div>
      <div className="row" style={{ alignItems: "center" }}>
        <button onClick={loadPreview} disabled={previewing}>
          {previewing ? "Assembling from your class's week…"
            : preview ? "Rebuild the preview" : "Preview this week's brief"}</button>
        {!demo && <>
          <label style={{ display: "inline-flex", alignItems: "center", gap: 6,
                          cursor: "pointer" }}>
            <input type="checkbox" checked={enabled ?? true} onChange={toggle} />
            Email me the brief each week
          </label>
          <button className="quiet" onClick={sendNow} disabled={sending}>
            {sending ? "Sending…" : "Email me this week's brief now"}</button>
          {sentTo && <span className="muted">Sent to {sentTo}.</span>}
        </>}
        {demo && <span className="muted">
          In your own course this arrives by email every Monday with the
          gradebook attached. The demo world only previews it.</span>}
      </div>
      {preview && (
        <div style={{ marginTop: 12 }}>
          <div className="muted" style={{ fontSize: 12.5, marginBottom: 6 }}>
            To: <b>{preview.to}</b> · Subject: <b>{preview.subject}</b>
            {preview.attachments?.length > 0 &&
              <> · attachment: {preview.attachments.join(", ")}</>}
          </div>
          <iframe title="Monday Brief preview" srcDoc={preview.html}
                  sandbox=""
                  style={{ width: "100%", height: 560, border:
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
  async function generate(w: number | "" = week) {
    setBusy(true);
    try {
      const q = w === "" ? "" : `?week=${w}`;
      setPb(await api.get(`/worlds/${wid}/instructor/playbook${q}`));
    } catch (e: any) { notify(e.message, true); }
    setBusy(false);
  }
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
      <div className="row" style={{ alignItems: "center" }}>
        <label>
          <select value={week} style={{ marginRight: 4 }}
                  onChange={(e) => setWeek(
                    e.target.value === "" ? "" : +e.target.value)}>
            <option value="">This week</option>
            {[1, 2, 3, 4, 5, 6, 7].map((w) => (
              <option key={w} value={w}>Week {w}</option>
            ))}
          </select>
        </label>
        <button onClick={() => generate()} disabled={busy}>
          {busy ? "Assembling from your class's data…"
            : pb ? "Rebuild" : "Open the playbook"}</button>
        {pb && <button className="quiet" onClick={() =>
          copyText(pb.markdown, notify, "Playbook copied as Markdown.")}>
          Copy Markdown</button>}
      </div>
      {pb && (
        <div style={{ background: "#fffdf6", padding: "8px 18px 14px",
                      borderRadius: 12,
                      border: "1px solid var(--parchment-edge)", marginTop: 10 }}>
          <Markdown text={pb.markdown} />
        </div>
      )}
    </div>
    <MondayBrief wid={wid} notify={notify} />
    </div>
  );
}
