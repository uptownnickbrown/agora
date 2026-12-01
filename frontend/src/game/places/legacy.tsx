/* The v1 screens, mounted inside the new Scene so the whole game is playable
   today. Each wrapper is one registry entry; places are replaced one at a
   time (see FRONTEND.md, "Add or replace a place") and their wrapper is
   deleted. What is left: Docks, the Roost's Study, Your Story, and the Shop
   fallback for servers without the v2 shop. Nothing here adds
   behaviour: it adapts the store to the old `{state, wid, notify, refresh}`
   props and sits the old markup on parchment (`.a2-legacy`). */
import React, { useCallback } from "react";
import { Docks, ShopScreen } from "../../legacy/places";
import { Study } from "../../legacy/study";
import { Recap } from "../../legacy/town";
import { Art, Btn, Empty, Paper } from "../../ui";
import { useGame } from "../store";
import { PlaceScene } from "./PlaceScene";
import "../../theme.css";

/** A legacy screen that throws must not take the shell down with it. */
class Boundary extends React.Component<{ children: React.ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  render() {
    if (this.state.error) {
      return (
        <Empty art="/assets/pip/pip_concerned.png" title="This corner of town tripped over itself"
               action={<Btn onClick={() => this.setState({ error: null })}>Try again</Btn>}>
          Nothing was lost. Give it another go, or head back to town.
        </Empty>
      );
    }
    return this.props.children;
  }
}

function Legacy({ children }: { children: React.ReactNode }) {
  return <div className="a2-legacy"><Boundary>{children}</Boundary></div>;
}

/** The props every v1 screen expects, fed from the store. */
function useLegacy() {
  const state = useGame((s) => s.state)!;
  const wid = useGame((s) => s.wid)!;
  const notify = useGame((s) => s.notify);
  const refreshStore = useGame((s) => s.refresh);
  const refreshSignals = useGame((s) => s.refreshSignals);
  const refresh = useCallback(() => { refreshStore().then(() => refreshSignals(true)); }, [refreshStore, refreshSignals]);
  const say = useCallback((m: string, e?: boolean) => notify(m, e), [notify]);
  return { state, wid, notify: say, refresh };
}

export function ShopPlace() {
  const p = useLegacy();
  return <PlaceScene place="shop" title={p.state.player.shop_name || undefined}><Legacy><ShopScreen {...p} /></Legacy></PlaceScene>;
}

export function DocksPlace() {
  const p = useLegacy();
  return <PlaceScene place="docks"><Legacy><Docks {...p} /></Legacy></PlaceScene>;
}

export function RoostPlace() {
  const p = useLegacy();
  const openPip = useGame((s) => s.openPip);
  return (
    <PlaceScene place="roost">
      <Paper pad="tight">
        <div className="a2-row" style={{ gap: 12 }}>
          <Art src="/assets/pip/pip_idle.png" style={{ width: 56, height: 56, objectFit: "contain", flex: "none" }} />
          <div className="a2-grow">
            <h3 className="a2-h">Professor Pip is in</h3>
            <p className="a2-small">Ask him anything about your markets. He has opinions.</p>
          </div>
          <Btn variant="gold" onClick={() => openPip("chat")}>Talk to Pip</Btn>
        </div>
      </Paper>
      <Legacy><Study {...p} /></Legacy>
    </PlaceScene>
  );
}

export function RecapPlace() {
  const p = useLegacy();
  const go = useGame((s) => s.go);
  // The server only binds the story in week seven: do not knock before then (it answers 403).
  const ready = p.state.world.week >= 7 || p.state.world.state === "epilogue" || p.state.world.state === "archived";
  if (!ready) {
    return (
      <PlaceScene place="recap" narrow>
        <Empty art="/assets/pip/pip_ledger.png" title="Your story is still being written"
               action={<Btn variant="gold" onClick={() => go("town")}>Back to town</Btn>}>
          The binder opens in the last week of term, with your whole run laid out. Keep trading and I will keep notes.
        </Empty>
      </PlaceScene>
    );
  }
  return <PlaceScene place="recap" narrow><Legacy><Recap wid={p.wid} /></Legacy></PlaceScene>;
}

