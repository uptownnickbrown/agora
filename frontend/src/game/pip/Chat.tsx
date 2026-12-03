/* The conversation with Pip: bubbles, a typing indicator and three things worth
   asking, drawn from where the student stands. The same conversation shows in
   the Roost and in the nav sheet. It never opens on its own. */
import React, { useEffect, useMemo, useRef, useState } from "react";
import { haptic, sfx } from "../../juice";
import { cx, Icon } from "../../ui";
import { useGame } from "../store";
import { PIP_GREETING, suggestPrompts, usePipData } from "./data";
import { Md, PipFace, TypingDots } from "./parts";
import "./pip.css";

export function Chat({ className, placeholder = "Ask Pip anything..." }: { className?: string; placeholder?: string }) {
  const state = useGame((s) => s.state);
  const wid = useGame((s) => s.wid);
  const msgs = usePipData((s) => s.msgs);
  const busy = usePipData((s) => s.chatBusy);
  const spent = usePipData((s) => s.chatSpent);
  const forecast = usePipData((s) => s.forecast);
  const [draft, setDraft] = useState("");
  const listRef = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  // A phone keyboard covers the bottom of the page without resizing it. While the box is focused, lift the
  // composer by however much of the chat the keyboard hides, so it is always the last row you can see.
  useEffect(() => {
    const vv = window.visualViewport, el = rootRef.current;
    if (!vv || !el) return;
    const fit = () => {
      const typing = el.contains(document.activeElement) && /^(INPUT|TEXTAREA)$/.test(document.activeElement?.tagName ?? "");
      const hidden = typing ? Math.ceil(el.getBoundingClientRect().bottom - (vv.offsetTop + vv.height)) : 0;
      const pad = hidden > 0 ? `${hidden}px` : "";
      if (el.style.paddingBottom !== pad) {
        el.style.paddingBottom = pad;
        const list = listRef.current;
        if (pad && list) list.scrollTop = list.scrollHeight;
      }
    };
    vv.addEventListener("resize", fit); vv.addEventListener("scroll", fit);
    el.addEventListener("focusin", fit); el.addEventListener("focusout", fit);
    return () => { vv.removeEventListener("resize", fit); vv.removeEventListener("scroll", fit); el.removeEventListener("focusin", fit); el.removeEventListener("focusout", fit); };
  }, []);

  useEffect(() => { void usePipData.getState().loadChat(); }, [wid]);
  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: msgs.length > 1 ? "smooth" : "auto" });
  }, [msgs.length, busy]);

  const asked = useMemo(() => msgs.filter((m) => m.role === "user").map((m) => m.content), [msgs]);
  const prompts = useMemo(() => suggestPrompts(state, forecast, asked), [state, forecast, asked]);
  const send = (text: string) => {
    if (!text.trim() || busy) return;
    sfx.play("whoosh"); haptic("tap");
    setDraft("");
    void usePipData.getState().send(text);
  };
  const fresh = msgs.length === 0;
  const last = msgs[msgs.length - 1];

  return (
    <div className={cx("a2-pipchat", className)} ref={rootRef}>
      <div className="a2-pipchat__list" ref={listRef} aria-live="polite">
        <div className="a2-pipmsg a2-pipmsg--pip"><PipFace size={32} /><p>{PIP_GREETING}</p></div>
        {msgs.map((m, i) => (m.role === "user" ? (
          <div key={i} className="a2-pipmsg a2-pipmsg--me"><p>{m.content}</p></div>
        ) : (
          <div key={i} className={cx("a2-pipmsg a2-pipmsg--pip", m.failed && "is-failed")}>
            <PipFace size={32} pose={m.failed ? "concerned" : i === msgs.length - 1 ? "talking" : "idle"} />
            <p>
              <Md text={m.content} />
              {m.failed && <button type="button" className="a2-pipmsg__retry" onClick={() => usePipData.getState().retry()}>Ask again</button>}
            </p>
          </div>
        )))}
        {busy && <div className="a2-pipmsg a2-pipmsg--pip"><PipFace size={32} pose="thinking" /><p><TypingDots /></p></div>}
        {fresh && !busy && (
          <div className="a2-pipchat__starters">
            <span className="a2-pipchat__cue">Try one of these</span>
            {prompts.map((p) => <button key={p} type="button" className="a2-pipchat__starter" onClick={() => send(p)}>{p}</button>)}
          </div>
        )}
      </div>
      {spent && <p className="a2-pipchat__spent">Pip has talked himself hoarse today, so he is answering from his notes until dawn. Short, plain questions work best.</p>}
      {!fresh && !busy && !draft && last?.role === "tutor" && (
        <div className="a2-pipchat__prompts" role="list" aria-label="Things to ask">
          {prompts.map((p) => <button key={p} type="button" role="listitem" className="a2-pipchat__prompt" onClick={() => send(p)}>{p}</button>)}
        </div>
      )}
      <form className="a2-pipcomposer" onSubmit={(e) => { e.preventDefault(); send(draft); }}>
        <input className="a2-pipcomposer__input" value={draft} maxLength={600} placeholder={placeholder} aria-label="Your question for Pip" enterKeyHint="send"
               onChange={(e) => setDraft(e.target.value)} />
        <button type="submit" className="a2-pipcomposer__send" disabled={!draft.trim() || busy} aria-label="Send"><Icon.up /></button>
      </form>
    </div>
  );
}
