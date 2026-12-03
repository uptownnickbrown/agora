/* The pack, as a desk-side panel on wide screens: what you hold and what it
   the Market pays for it now (the one live selling price, nothing else). */
import React from "react";
import { GoodIcon, Paper, Price } from "../../../ui";
import { useW } from "./data";

export function Pack() {
  const { state, px } = useW();
  const rows = Object.entries(state.inventory).filter(([, n]) => n > 0)
    .map(([id, n]) => { const p = px.pays(id); return { id, n, name: state.goods.find((g) => g.id === id)?.name || id, each: p, worth: p != null ? n * p : null }; })
    .sort((a, b) => (b.worth ?? -1) - (a.worth ?? -1));
  const total = rows.reduce((s, r) => s + (r.worth ?? 0), 0);
  return (
    <Paper className="a2-wk-pack-panel">
      <h3 className="a2-h">Your pack</h3>
      <p className="a2-small">At what the Market pays each now: <Price value={Math.round(total)} />. A big pile sold at once fetches less, buyer by buyer.</p>
      <ul>
        {rows.map((r) => (
          <li key={r.id}>
            <GoodIcon good={r.id} size={30} />
            <span className="a2-grow"><b>{r.name}</b><i>{r.n.toLocaleString()}</i></span>
            {r.worth != null ? <Price value={Math.round(r.worth)} /> : <small className="a2-small">no buyer now</small>}
          </li>
        ))}
        {rows.length === 0 && <li className="a2-small">Nothing yet. A little work in the fields fixes that.</li>}
      </ul>
    </Paper>
  );
}
