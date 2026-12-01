/* THE LEDGER OF SEALS: what you have shown Pip you understand. Weeks are
   pages; each skill is a wax seal that fills bronze, then silver, then gold.
   Tap a seal for the plain name, the formal objective, what counted as
   evidence, and practice. Grades grow from this, never from the purse. */
import React, { useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { reducedMotion, sfx } from "../../../juice";
import { Btn, cx, Eyebrow, Icon, Loading, Sheet, Tag } from "../../../ui";
import { useGame } from "../../store";
import { usePipData } from "../../pip/data";
import { pipReact } from "../../pip/mood";
import { BAND_WORD, CapCount, featherWord, WaxSeal } from "../../pip/parts";
import { capIsLossy, plumeOf } from "../../pip/plume";
import type { Band, EvidenceRow, Skill } from "../../pip/types";

const NEXT: Record<Band, string> = {
  unseen: "Not pressed yet. One answer on this idea starts the seal.",
  bronze: "Bronze: you have made a start. A few more good answers turn it silver.",
  silver: "Silver: you mostly have it. Keep answering well and it goes gold.",
  gold: "Gold: you have shown this one. The odd question keeps it warm.",
};
const SEAL_LINE: Record<Band, string> = {
  unseen: "Untouched so far. Fancy a first go at it?",
  bronze: "A start. A few more good answers and it turns silver.",
  silver: "Nearly yours, that one.",
  gold: "Gold. I would not test you on that one twice. Much.",
};
const SOURCE: Record<EvidenceRow["source"], string> = { check: "A letter from Pip", rush: "Pip's question after a rush", forecast: "A forecast you called", other: "Something you did in town" };

function EvidenceIcon({ source }: { source: EvidenceRow["source"] }) {
  if (source === "forecast") return <span className="a2-ledger__evicon"><img src="/assets/ui/feather_1.png" alt="" /></span>;
  if (source === "rush") return <span className="a2-ledger__evicon"><img src="/assets/ui/bell.png" alt="" /></span>;
  return <span className="a2-ledger__evicon"><img src="/assets/ui/letter_sealed.png" alt="" /></span>;
}

function SkillSheet({ skill, locked, onClose, onPractice }: { skill: Skill | null; locked: boolean; onClose: () => void; onPractice: (s: Skill) => void }) {
  // keep the last skill on the page while the sheet slides shut
  const lastRef = React.useRef<Skill | null>(skill);
  if (skill) lastRef.current = skill;
  const s = skill ?? lastRef.current;
  return (
    <Sheet open={!!skill} onClose={onClose} title={s?.short} sub={s ? `${BAND_WORD[s.band]}${s.pct != null ? `, ${s.pct}% over ${s.attempts} ${s.attempts === 1 ? "answer" : "answers"}` : ""}` : undefined}
           icon={s ? <WaxSeal tone={s.band} size={52} /> : undefined}
           footer={s ? <Btn variant="gold" block size="lg" onClick={() => onPractice(s)}>{locked ? "Peek ahead: try a question" : "Practise this"}</Btn> : undefined}>
      {s && (
        <div className="a2-ledger__sheet">
          <p className="a2-ledger__next">{NEXT[s.band]}</p>
          <div className="a2-ledger__block">
            <Eyebrow>The formal objective</Eyebrow>
            <blockquote>{s.text}</blockquote>
            {s.bloom && <Tag>{s.bloom}</Tag>}
          </div>
          <div className="a2-ledger__block">
            <Eyebrow>What counted</Eyebrow>
            {s.sources.check + s.sources.rush + s.sources.forecast > 0 && (
              <p className="a2-ledger__counts">
                {[[s.sources.check, "letter", "letters"], [s.sources.rush, "rush question", "rush questions"], [s.sources.forecast, "forecast", "forecasts"]].filter(([n]) => (n as number) > 0)
                  .map(([n, one, many]) => `${n} ${n === 1 ? one : many}`).join(", ")}
              </p>
            )}
            {s.evidence.length === 0 ? (
              <p className="a2-ledger__none">
                {s.attempts > 0 ? `${s.attempts} ${s.attempts === 1 ? "answer" : "answers"} so far.` : "Nothing yet."} Letters, the question after a rush and the reason behind a forecast all land here when they touch this idea.
              </p>
            ) : (
              <ul className="a2-ledger__ev">
                {s.evidence.slice(0, 6).map((e, i) => (
                  <li key={i}>
                    <EvidenceIcon source={e.source} />
                    <span className="a2-grow">{e.note ?? SOURCE[e.source]}{e.day != null && <small> day {e.day}</small>}</span>
                    {e.correct != null && <span className={e.correct ? "a2-ledger__ok" : "a2-ledger__no"}>{e.correct ? <Icon.check /> : <Icon.close />}</span>}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </Sheet>
  );
}

/** The forecaster's record: feathers in the cap, and how often each level of "sure" turned out right. */
function Forecaster() {
  const past = usePipData((s) => s.past);
  const lossy = usePipData((s) => capIsLossy(s.forecast));
  useEffect(() => { void usePipData.getState().loadPast(); }, []);
  const plume = useMemo(() => (past && past.length ? plumeOf(past, lossy) : null), [past, lossy]);
  if (!plume) return null;
  const cert = plume.calib[2], rate = cert.said ? cert.right / cert.said : null;
  const verdict = rate == null ? "You have never said Certain. Cautious, or modest?"
    : cert.said < 2 ? "One Certain so far. Too early to judge your swagger."
    : rate >= 0.67 ? "When you say Certain you usually are. Carry on."
    : rate >= 0.5 ? "Your Certain is a coin toss with good posture."
    : "You say Certain more often than the market agrees.";
  return (
    <div className="a2-caller">
      <div className="a2-caller__head">
        <div><Eyebrow>Your forecasting record</Eyebrow><b className="a2-caller__title">{plume.title}</b></div>
        <CapCount n={plume.feathers} />
      </div>
      <div className="a2-caller__rows">
        {[3, 2, 1].map((n) => {
          const c = plume.calib[n - 1];
          return (
            <div key={n} className="a2-caller__row">
              <span className="a2-caller__word">{featherWord(n)}</span>
              <span className="a2-caller__track" aria-hidden="true">{c.said > 0 && <i style={{ width: `${Math.max(4, (c.right / c.said) * 100)}%` }} />}</span>
              <span className="a2-caller__num">{c.said === 0 ? "not yet" : `right ${c.right} of ${c.said}`}</span>
            </div>
          );
        })}
      </div>
      <p className="a2-caller__say">{verdict}{plume.next && plume.next.need > 0 ? ` ${plume.next.need} more ${plume.next.need === 1 ? "feather" : "feathers"} to ${plume.next.title}.` : ""}</p>
    </div>
  );
}

export function Ledger({ onPractice }: { onPractice: (s: Skill) => void }) {
  const skills = usePipData((s) => s.skills);
  const failed = usePipData((s) => s.skillsError);
  const nowWeek = useGame((s) => s.state?.world.week ?? 1);
  const [week, setWeek] = useState<number | null>(null);
  const [dir, setDir] = useState(1);
  const [open, setOpen] = useState<Skill | null>(null);
  useEffect(() => { void usePipData.getState().loadSkills(); }, []);

  const weeks = useMemo(() => [...new Set((skills ?? []).map((s) => s.week))].sort((a, b) => a - b), [skills]);
  const cur = week ?? (weeks.includes(nowWeek) ? nowWeek : weeks.filter((w) => w <= nowWeek).pop() ?? weeks[0] ?? 1);
  const still = reducedMotion();

  if (!skills) {
    return failed
      ? <div className="a2-ledger a2-ledger--empty"><p>The ledger is stuck shut. Give it a moment.</p><Btn onClick={() => usePipData.getState().loadSkills(true)}>Try again</Btn></div>
      : <Loading label="Pip opens the ledger" />;
  }
  if (!skills.length) return <div className="a2-ledger a2-ledger--empty"><p>The term has not started, so the ledger is blank. Come back when the market opens.</p></div>;

  const count = (b: Band) => skills.filter((s) => s.band === b).length;
  const pressed = skills.length - count("unseen");
  const page = skills.filter((s) => s.week === cur);
  const turn = (w: number) => { if (w === cur) return; setDir(w > cur ? 1 : -1); setWeek(w); sfx.play("page"); };
  const idx = weeks.indexOf(cur);

  return (
    <div className="a2-ledger">
      <div className="a2-ledger__sum">
        <div className="a2-ledger__total"><b className="a2-num">{pressed}</b><span>of {skills.length} seals pressed</span></div>
        <div className="a2-ledger__tally">
          {(["gold", "silver", "bronze"] as Band[]).map((b) => (
            <span key={b} className="a2-ledger__tallyone"><WaxSeal tone={b} size={26} /><b className="a2-num">{count(b)}</b><small>{BAND_WORD[b].toLowerCase()}</small></span>
          ))}
        </div>
      </div>

      <div className="a2-ledger__tabs" role="tablist" aria-label="Weeks">
        {weeks.map((w) => {
          const ws = skills.filter((s) => s.week === w), done = ws.filter((s) => s.band !== "unseen").length;
          return (
            <button key={w} type="button" role="tab" aria-selected={w === cur} className={cx("a2-ledger__tab", w === cur && "is-on", w > nowWeek && "is-ahead", w === nowWeek && "is-now")} onClick={() => turn(w)}>
              <b>Wk {w}</b><small>{w > nowWeek ? "ahead" : `${done}/${ws.length}`}</small>
            </button>
          );
        })}
      </div>

      <div className="a2-ledger__book">
        <AnimatePresence mode="wait" initial={false} custom={dir}>
          <motion.div key={cur} className="a2-ledger__page" custom={dir}
                      initial={still ? false : { opacity: 0, x: 36 * dir, rotateY: -10 * dir }} animate={{ opacity: 1, x: 0, rotateY: 0 }} exit={still ? undefined : { opacity: 0, x: -36 * dir }} transition={{ duration: 0.22 }}>
            <div className="a2-ledger__pagehead">
              <h3>Week {cur}</h3>
              <span>{cur === nowWeek ? "This week" : cur > nowWeek ? "Not opened yet. Peek if you like." : `${page.filter((s) => s.band !== "unseen").length} of ${page.length} pressed`}</span>
            </div>
            <div className="a2-ledger__grid">
              {page.map((s, i) => (
                <motion.button key={s.lo_id} type="button" className={cx("a2-ledger__seal", `is-${s.band}`, cur > nowWeek && "is-ahead")} onClick={() => { sfx.play("pop"); pipReact("ledger", SEAL_LINE[s.band], 3200); setOpen(s); }}
                               initial={still ? false : { opacity: 0, scale: 0.7 }} animate={{ opacity: 1, scale: 1 }} transition={{ type: "spring", stiffness: 420, damping: 22, delay: 0.03 * i }}>
                  <WaxSeal tone={s.band} size={76} pct={s.band === "unseen" ? null : s.pct} />
                  <span>{s.short}</span>
                </motion.button>
              ))}
            </div>
          </motion.div>
        </AnimatePresence>
        <div className="a2-ledger__turn">
          <Btn size="sm" variant="ghost" disabled={idx <= 0} onClick={() => turn(weeks[idx - 1])} icon={<Icon.back />}>Earlier</Btn>
          <span className="a2-ledger__fine">Your grade grows from these seals, never from your purse.</span>
          <Btn size="sm" variant="ghost" disabled={idx >= weeks.length - 1} onClick={() => turn(weeks[idx + 1])}>Later <Icon.chevron /></Btn>
        </div>
      </div>

      <Forecaster />

      <SkillSheet skill={open} locked={!!open && open.week > nowWeek} onClose={() => setOpen(null)} onPractice={(s) => { setOpen(null); onPractice(s); }} />
    </div>
  );
}
