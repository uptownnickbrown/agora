/* Pip's sheet, opened from his slot in the nav: the same conversation as in
   the Roost, plus two shortcuts to today's Call It and today's letter. A
   bottom sheet on phones, a dialog on desktop. He never opens on his own. */
import React, { useEffect } from "react";
import { cx, Icon, Sheet } from "../../ui";
import { useGame } from "../store";
import { Chat } from "./Chat";
import { usePipData } from "./data";
import { usePipMood } from "./mood";
import { PipFace, WaxSeal } from "./parts";
import "./pip.css";
// Load-bearing: this file is in the game's main chunk, and the v1 sheet reaches the instructor console only
// through this import (instructor.tsx does not import it). It styles nothing that carries an a2- class.
import "../../theme.css";

export type RoostView = "desk" | "call" | "letter" | "ledger" | "chat";

/** Walk to a room of the Roost from anywhere. */
export function openRoost(view: RoostView, extra?: Record<string, string>) {
  const g = useGame.getState();
  g.closePip();
  g.go("roost", { params: view === "desk" ? { ...extra } : { view, ...extra } });
}

export function PipShortcuts({ highlight, className }: { highlight?: "call" | "letter" | null; className?: string }) {
  const letterWaiting = useGame((s) => !!s.state?.check_available);
  const forecast = usePipData((s) => s.forecast);
  const status = usePipData((s) => s.forecastStatus);
  const today = forecast?.today ?? null;
  const pickLabel = today?.mine ? today.options.find((o) => o.id === today.mine!.pick)?.label ?? "Sealed" : null;
  return (
    <div className={cx("a2-pipcuts", className)}>
      {status !== "none" && (
        <button type="button" className={cx("a2-pipcuts__btn", today && !today.mine && "is-waiting", highlight === "call" && "is-hot")} onClick={() => openRoost("call")}>
          <WaxSeal tone={today?.mine ? "wax" : "unseen"} size={38} />
          <span><b>Call it</b><small>{!today ? "Tomorrow's question is on its way" : pickLabel ? `Sealed: ${pickLabel}` : "Today's forecast is open"}</small></span>
          <Icon.chevron />
        </button>
      )}
      <button type="button" className={cx("a2-pipcuts__btn", letterWaiting && "is-waiting", highlight === "letter" && "is-hot")} onClick={() => openRoost("letter")}>
        <img className="a2-pipcuts__letter" src={letterWaiting ? "/assets/ui/letter_sealed.png" : "/assets/ui/letter_open.png"} alt="" />
        <span><b>Today's letter</b><small>{letterWaiting ? "Sealed and waiting" : "Answered for today"}</small></span>
        <Icon.chevron />
      </button>
    </div>
  );
}

export function PipSheet() {
  const pip = useGame((s) => s.pip);
  const wid = useGame((s) => s.wid);
  const close = useGame((s) => s.closePip);
  const pose = usePipMood((s) => s.pose);
  useEffect(() => { if (pip.open) void usePipData.getState().loadForecast(); }, [pip.open, wid]);
  if (!wid) return null;
  return (
    <Sheet open={pip.open} onClose={close} title="Professor Pip" sub="Market pigeon, tenured. Ask him anything." className="a2-pipsheet"
           icon={<PipFace size={46} pose={pose} />}>
      <PipShortcuts highlight={pip.mode === "check" ? "letter" : null} />
      <Chat className="a2-pipchat--sheet" />
    </Sheet>
  );
}
