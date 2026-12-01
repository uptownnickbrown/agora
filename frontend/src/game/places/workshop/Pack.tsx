/* The pack, as a desk-side panel on wide screens: what you hold and what it
   is worth at going prices. */
import React from "react";
import { GoodIcon, Paper, Price } from "../../../ui";
import { useW } from "./data";

export function Pack() {
  const { state, going } = useW();
  const rows = Object.entries(state.inventory).filter(([, n]) => n > 0)
    .map(([id, n]) => ({ id, n, name: state.goods.find((g) => g.id === id)?.name || id, worth: n * going(id) }))
    .sort((a, b) => b.worth - a.worth);
  const total = rows.reduce((s, r) => s + r.worth, 0);
  return (
    <Paper className="a2-wk-pack-panel">
      <h3 className="a2-h">Your pack</h3>
      <p className="a2-small">Worth about <Price value={Math.round(total)} /> at going prices.</p>
      <ul>
        {rows.map((r) => (
          <li key={r.id}>
            <GoodIcon good={r.id} size={30} />
            <span className="a2-grow"><b>{r.name}</b><i>{r.n.toLocaleString()}</i></span>
            <Price value={Math.round(r.worth)} />
          </li>
        ))}
        {rows.length === 0 && <li className="a2-small">Nothing yet. A little work in the fields fixes that.</li>}
      </ul>
    </Paper>
  );
}
