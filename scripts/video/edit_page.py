"""A review page for a rendered edit: the player, the shot list with timecodes, and a notes box.

  backend/.venv/bin/python scripts/video/edit_page.py --stem qa/video/agora_tour_edit1 --title "Agora tour, edit 1"

Writes <stem>.html next to the films (qa/video/edit1.html for edit 1, served by review_server.py at
http://localhost:8790/edit1.html). The page plays <stem>.mp4 with <stem>.vtt as a captions track and
offers the other cuts beside it (<stem>_captions.mp4 with captions burned in, <stem>_music.mp4 with
the bed) on the same timeline. Clicking a shot jumps to it. Notes save through the review server into
decisions.json, as a section of `notes` headed by the edit's name, so the storyboard page shows them too.
"""
from __future__ import annotations

import argparse
import html
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import OUT, ROOT, load_tour  # noqa: E402

CSS = """
:root{--paper:#fbf6e7;--card:#fffdf6;--ink:#3b3023;--mute:#7a6a55;--line:#e6dcc4;--accent:#2d4a3a;--hi:#f3e6bf}
@media (prefers-color-scheme: dark){:root{--paper:#1d1a15;--card:#26221b;--ink:#efe6d2;--mute:#b3a68f;--line:#3d362b;--accent:#9cc4a8;--hi:#3a3222}}
*{box-sizing:border-box}body{margin:0;background:var(--paper);color:var(--ink);font:16px/1.5 system-ui,-apple-system,Segoe UI,sans-serif}
main{max-width:1180px;margin:0 auto;padding:24px 16px 64px}h1{font:600 28px/1.2 Georgia,serif;margin:0 0 4px}
.sub{color:var(--mute);margin:0 0 18px}video{width:100%;border-radius:10px;background:#000;display:block}
.cuts{display:flex;flex-wrap:wrap;gap:8px;margin:12px 0 6px}.cuts button{border:1px solid var(--line);background:var(--card);color:var(--ink);
border-radius:999px;padding:6px 14px;font:inherit;cursor:pointer}.cuts button[aria-pressed=true]{background:var(--accent);color:var(--paper);border-color:var(--accent)}
.grid{display:grid;grid-template-columns:1fr 360px;gap:24px;margin-top:18px}@media (max-width:900px){.grid{grid-template-columns:1fr}}
table{width:100%;border-collapse:collapse;font-size:14px}td{padding:6px 8px;border-bottom:1px solid var(--line);vertical-align:top}
td.t{font-variant-numeric:tabular-nums;white-space:nowrap;color:var(--mute)}tr{cursor:pointer}tr:hover td{background:var(--hi)}
tr.on td{background:var(--hi)}td b{font-weight:600}.beat td{cursor:default;background:none!important;font-weight:600;padding-top:14px;color:var(--accent)}
.todo{font-size:12px;color:#b4562e;margin-left:6px}textarea{width:100%;min-height:260px;border:1px solid var(--line);border-radius:8px;
background:var(--card);color:var(--ink);font:inherit;padding:10px}.side{position:sticky;top:12px;align-self:start}
.row{display:flex;gap:8px;align-items:center;margin:8px 0}.row button{border:1px solid var(--line);background:var(--card);color:var(--ink);border-radius:8px;
padding:6px 12px;font:inherit;cursor:pointer}.fine{font-size:13px;color:var(--mute)}a{color:var(--accent)}
"""

JS = r"""
const D = /*DATA*/;
const v = document.getElementById('v'), rows = [...document.querySelectorAll('tr[data-t]')];
document.querySelectorAll('.cuts button').forEach(b => b.onclick = () => {
  const t = v.currentTime, playing = !v.paused; v.src = b.dataset.src; v.currentTime = t;
  v.addEventListener('loadedmetadata', () => { v.currentTime = t; if (playing) v.play(); }, {once: true});
  document.querySelectorAll('.cuts button').forEach(x => x.setAttribute('aria-pressed', x === b)); });
rows.forEach(r => r.onclick = () => { v.currentTime = +r.dataset.t + 0.01; v.play(); });
const clock = t => Math.floor(t / 60) + ':' + String(Math.floor(t % 60)).padStart(2, '0');
v.ontimeupdate = () => { let on = null; rows.forEach(r => { if (v.currentTime >= +r.dataset.t) on = r; });
  rows.forEach(r => r.classList.toggle('on', r === on)); };
const box = document.getElementById('notes'), st = document.getElementById('st'), HEAD = '--- ' + D.name + ' ---';
document.getElementById('stamp').onclick = () => { const r = rows.filter(r => v.currentTime >= +r.dataset.t).pop();
  box.value += (box.value && !box.value.endsWith('\n') ? '\n' : '') + '[' + clock(v.currentTime) + (r ? ' ' + r.dataset.id : '') + '] '; box.focus(); queue(); };
function split(all) { const i = (all || '').indexOf(HEAD); if (i < 0) return [all || '', ''];
  const rest = all.slice(i + HEAD.length).replace(/^\n/, ''); const j = rest.indexOf('\n--- '); return [all.slice(0, i).replace(/\n+$/, ''), j < 0 ? rest : rest.slice(0, j)]; }
let timer = null; function queue() { try { localStorage.setItem('edit-notes-' + D.name, box.value); } catch (e) {} st.textContent = 'Not saved yet';
  clearTimeout(timer); timer = setTimeout(save, 900); }
async function save() { try { const a = await (await fetch('/answers', {cache: 'no-store'})).json();
    if (!a || !a.version) throw new Error('no answers on the server');
    const [before] = split(a.notes || ''); a.notes = (before ? before + '\n\n' : '') + (box.value.trim() ? HEAD + '\n' + box.value.trim() : '');
    a.updated_at = new Date().toISOString(); a.submitted_at = a.submitted_at || null;
    const r = await fetch('/answers', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(a)});
    if (!r.ok) throw new Error(await r.text()); st.textContent = 'Saved ' + new Date().toLocaleTimeString(); }
  catch (e) { st.textContent = 'Could not save to the review server; the notes are kept in this browser.'; } }
box.oninput = queue;
(async () => { let local = null; try { local = localStorage.getItem('edit-notes-' + D.name); } catch (e) {}
  try { const a = await (await fetch('/answers', {cache: 'no-store'})).json(); const [, mine] = split(a.notes || '');
    box.value = mine || local || ''; st.textContent = mine ? 'Loaded your saved notes' : 'Notes save as you type'; }
  catch (e) { box.value = local || ''; st.textContent = 'Opened without the review server: notes stay in this browser.'; } })();
"""


def clock(t: float) -> str:
    return f"{int(t // 60)}:{t % 60:05.2f}"


def main() -> int:
    ap = argparse.ArgumentParser(description="Write a review page for a rendered edit.")
    ap.add_argument("--stem", default=str(OUT / "agora_tour_edit1"))
    ap.add_argument("--title", default="Agora tour, edit 1")
    ap.add_argument("--page", default=None, help="the page to write (default qa/video/edit1.html for edit 1)")
    ap.add_argument("--intro", default="")
    ap.add_argument("--landing", help="a folder under qa/video holding tour.webm, tour.mp4, tour.vtt and tour-poster.jpg: the page then "
                                      "plays exactly those, the way the landing page will (native player, captions off until switched on)")
    a = ap.parse_args()
    stem = Path(a.stem) if Path(a.stem).is_absolute() else ROOT / a.stem
    plan = json.loads(stem.with_suffix(".plan.json").read_text())
    spec = load_tour()
    specs = {f"{b['id']}/{s.get('id')}": s for b in spec["beats"] for s in b.get("shots") or []}
    titles = {b["id"]: b.get("title", b["id"]) for b in spec["beats"]}
    page = Path(a.page) if a.page else stem.parent / "edit1.html"
    cuts = [("Clean, captions as a track", stem.name + ".mp4"), ("Captions burned in", stem.name + "_captions.mp4"),
            ("With the music bed", stem.name + "_music.mp4")]
    cuts = [(lab, f) for lab, f in cuts if (stem.parent / f).exists()]
    rows, last = [], None
    for k, s in enumerate(plan["shots"]):
        beat = s["id"].split("/")[0]
        if beat != last:
            rows.append(f"<tr class='beat'><td colspan='3'>{html.escape(titles.get(beat, beat))}</td></tr>")
            last = beat
        sp = specs.get(s["id"], {})
        todo = "<span class='todo'>to be captured</span>" if sp.get("todo") else ""
        rows.append(f"<tr data-t='{s['from']}' data-id='{html.escape(s['id'])}'><td class='t'>{k + 1}</td><td class='t'>{clock(s['from'])}<br>{s['to'] - s['from']:.1f} s</td>"
                    f"<td><b>{html.escape(s['id'].split('/')[1])}</b>{todo}<br>{html.escape(str(sp.get('sees', '')))}</td></tr>")
    data = {"name": a.title}
    if a.landing:
        L = html.escape(a.landing.strip("/"))
        player = (f"<video id='v' controls playsinline preload='none' poster='{L}/tour-poster.jpg'>"
                  f"<source src='{L}/tour.webm' type='video/webm'><source src='{L}/tour.mp4' type='video/mp4'>"
                  f"<track kind='captions' src='{L}/tour.vtt' srclang='en' label='English'></video>"
                  "<p class='fine'>Captions are off until you switch them on in the player (the CC button, or the menu in Safari).</p>")
    else:
        player = (f"<video id='v' controls playsinline preload='metadata' src='{html.escape(cuts[0][1])}' poster='{html.escape(stem.name)}.jpg'>"
                  f"<track kind='captions' src='{html.escape(stem.name)}.vtt' srclang='en' label='English'></video>"
                  "<div class='cuts'>" + "".join(f"<button type='button' data-src='{html.escape(f)}' aria-pressed='{str(i == 0).lower()}'>{html.escape(lab)}</button>"
                                                 for i, (lab, f) in enumerate(cuts)) + "</div>")
    body = (f"<main><h1>{html.escape(a.title)}</h1><p class='sub'>{len(plan['shots'])} shots, {plan['seconds']:.1f} seconds. {html.escape(a.intro)}</p>"
            + player +
            "<div class='grid'><div><table><tbody>" + "".join(rows) + "</tbody></table></div>"
            "<div class='side'><h2 style='font:600 18px Georgia,serif;margin:0 0 6px'>Notes</h2>"
            "<div class='row'><button type='button' id='stamp'>Note at this moment</button><span class='fine' id='st'></span></div>"
            "<textarea id='notes' aria-label='Notes on this edit' placeholder='Anything to change. The button above adds the time and the shot.'></textarea>"
            "<p class='fine'>Saved with your storyboard answers. Click any shot to jump to it.</p></div></div></main>")
    out = ("<!doctype html><html lang='en'><head><meta charset='utf-8'><meta name='viewport' content='width=device-width, initial-scale=1'>"
           f"<title>{html.escape(a.title)}</title><style>{CSS}</style></head><body>{body}<script>"
           + JS.replace("/*DATA*/", json.dumps(data)) + "</script></body></html>")
    page.write_text(out)
    print(f"{page} ({len(cuts)} cuts)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
