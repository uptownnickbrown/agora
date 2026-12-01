/* Pip's perch. He lives in the nav (fifth slot) and opens into a Sheet: a
   bottom sheet on phones, a dialog on desktop. Opaque paper, never floating
   over the game, and he never opens on his own. The conversation inside is
   the v1 chat + quiz panel until Pip is rebuilt in stage 3. */
import React from "react";
import { PipPanel } from "../../legacy/pip";
import { Sheet } from "../../ui";
import { useGame } from "../store";
import "../../theme.css";

export function PipSheet() {
  const pip = useGame((s) => s.pip);
  const wid = useGame((s) => s.wid);
  const close = useGame((s) => s.closePip);
  const go = useGame((s) => s.go);
  const notify = useGame((s) => s.notify);
  const refresh = useGame((s) => s.refresh);
  if (!wid) return null;
  return (
    <Sheet open={pip.open} onClose={close} label="Professor Pip" className="a2-pipsheet">
      <div className="a2-legacy pip-host">
        <PipPanel wid={wid} mode={pip.mode}
                  setMode={(m) => useGame.setState({ pip: { open: true, mode: m } })}
                  notify={(m, e) => notify(m, e)} refresh={() => { refresh(); }}
                  onGoStudy={() => { close(); go("roost"); }} />
      </div>
    </Sheet>
  );
}
