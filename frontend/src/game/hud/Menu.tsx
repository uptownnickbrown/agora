/* The portrait/menu sheet: who you are (merchant, rank, renown), then the
   housekeeping that used to squat in the top bar (Worlds, Sign out). */
import React from "react";
import { setToken } from "../../api";
import type { Me } from "../../api";
import { sfx, useMuted } from "../../juice";
import { Art, Btn, Icon, Meter, Paper, Portrait, Sheet, Tag } from "../../ui";
import { houseOf, patronOf, portraitUrl, RANKS, rankOf, streakOf } from "../model";
import { BrassPlaque } from "../moments/Dawn";
import { useGame } from "../store";
import { honoursCount } from "./honours";

const lower = (t: string) => (t ? t[0].toLowerCase() + t.slice(1).replace(/\.$/, "") : t);

export function MenuSheet({ open, onClose, me, onLeave }: {
  open: boolean; onClose: () => void; me: Me; onLeave: () => void;
}) {
  const state = useGame((s) => s.state);
  const streakCache = useGame((s) => s.streakCache);
  const setInstructorView = useGame((s) => s.setInstructorView);
  const setDevOpen = useGame((s) => s.setDevOpen);
  const setProfileOpen = useGame((s) => s.setProfileOpen);
  const setHonoursOpen = useGame((s) => s.setHonoursOpen);
  const go = useGame((s) => s.go);
  const muted = useMuted();
  if (!state) return null;
  const honours = honoursCount(state);
  const rank = rankOf(state);
  const house = houseOf(state);
  const standing = state.player.standing;
  const streak = streakOf(state, streakCache);
  // Stage 5: the Patrons' Wall. `player.patron` is null until the first plaque, and absent on an older server.
  const patron = patronOf(state);
  const wallKnown = "patron" in (state.player as object);
  const toWall = () => { onClose(); go("guild", { params: { room: "patrons" } }); };

  return (
    <Sheet open={open} onClose={onClose} label="Your merchant">
      <div className="a2-id">
        <Portrait name={state.player.merchant} src={portraitUrl(state.player.portrait)} size={68}
                  ring={rank.known ? rank.progress : 0} />
        <div className="a2-grow">
          <h3>{state.player.shop_name || state.player.merchant}</h3>
          <p>
            {state.player.shop_name ? `${state.player.merchant} · ` : ""}{rank.name}
            {house ? ` · ${house.name}` : ""}
          </p>
          <div className="a2-row" style={{ marginTop: 6, flexWrap: "wrap" }}>
            <Tag tone="sage">{state.player.aptitude} specialist</Tag>
            <Tag tone="gold">{streak} day streak</Tag>
            {standing?.pos != null && <Tag tone="forest">{standing.pos} of {standing.of} by worth</Tag>}
            {state.world.demo && <Tag>Demo world</Tag>}
          </div>
        </div>
      </div>

      {patron && (
        <button type="button" className="a2-id__plaque" onClick={toWall} aria-label={`Your plaque on the Patrons' Wall: ${patron.best?.fixture ?? "a plaque"}. ${patron.total.toLocaleString()} coppers endowed.`}>
          <BrassPlaque text={patron.best?.fixture ?? "A plaque on the Patrons' Wall"} sub={patron.first_patron ? "First Patron of Agora" : undefined} first={patron.first_patron} />
          <span>{patron.total.toLocaleString()} coppers endowed{patron.plaques && patron.plaques > 1 ? ` across ${patron.plaques} plaques` : ""}. The town will not forget it.</span>
        </button>
      )}

      {rank.known && (
        <Paper pad="tight">
          <div className="a2-rankbar">
            <div className="a2-rankbar__row">
              <b className="a2-row" style={{ gap: 8 }}><Art src={`/assets/rank/${rank.id}.webp`} style={{ width: 34, height: 34, objectFit: "contain" }} fallback={null} />{rank.name}</b>
              <span>{rank.next ? `${rank.renown.toLocaleString()} / ${rank.next.at.toLocaleString()} renown to ${rank.next.name}` : `${rank.renown.toLocaleString()} renown`}</span>
            </div>
            <Meter value={rank.progress} tone="gold" size="lg" label="Progress to the next rank" />
            <div className="a2-ladder" role="img" aria-label={`Rank ${rank.index + 1} of ${RANKS.length}: ${rank.name}`}>
              {RANKS.map((r, i) => (
                <span key={r.name} title={r.name} className={i < rank.index ? "is-done" : i === rank.index ? "is-here" : ""} />
              ))}
            </div>
            <p className="a2-rankbar__next">
              {rank.next
                ? <>Renown ranks you up. <b>{Math.max(0, rank.next.at - rank.renown).toLocaleString()} more</b> makes you a {rank.next.name}: {lower(RANKS.find((r) => r.name === rank.next!.name)?.perk ?? "new doors open")}.</>
                : "The top of the ladder. The town tips its hat."}
            </p>
          </div>
        </Paper>
      )}

      <div className="a2-menu">
        {rank.known && (
          <button type="button" className="a2-menu__item" onClick={() => { onClose(); setProfileOpen(true); }}>
            <Art src="/assets/places/shop.png" />
            <span>Your sign and your face<small>{state.player.profile_set?.shop_name === false ? "Name your shop and pick a portrait" : "Rename the shop or change your portrait"}</small></span>
          </button>
        )}
        {wallKnown && (
          <button type="button" className="a2-menu__item" onClick={toWall}>
            <Art src="/assets/ui/icon_patron_lamp.png" fallback={<img src="/assets/ui/icon_lighthouse.png" alt="" />} />
            <span>The Patrons' Wall<small>{patron ? (patron.first_patron ? "You hold the title of First Patron" : "Your plaque, and who has endowed the most") : "Put your shop's name on the town, for good"}</small></span>
          </button>
        )}
        <button type="button" className="a2-menu__item" onClick={() => { onClose(); setHonoursOpen(true); }}>
          <Art src="/assets/ui/icon_medal_gold.png" />
          <span>Honours<small>Medals and trophies, earned and still to earn</small></span>
          <b className="a2-menu__count">{honours.have} of {honours.of}</b>
        </button>
        <button type="button" className="a2-menu__item" onClick={() => sfx.toggle()}>
          {muted ? <Icon.soundOff /> : <Icon.soundOn />}
          <span>Sound and haptics<small>{muted ? "Off" : "On"}</small></span>
        </button>
        {(state.world.week >= 7 || state.world.state === "epilogue") && (
          <button type="button" className="a2-menu__item" onClick={() => { onClose(); go("recap"); }}>
            <Art src="/assets/recap/laurel.png" />
            <span>Your story<small>The term, as your merchant lived it</small></span>
          </button>
        )}
        {me.is_instructor && (
          <button type="button" className="a2-menu__item" onClick={() => { onClose(); setInstructorView(true); }}>
            <Icon.eye />
            <span>Instructor view<small>The console for this world</small></span>
          </button>
        )}
        {state.world.dev && (
          <button type="button" className="a2-menu__item" onClick={() => { onClose(); setDevOpen(true); }}>
            <Icon.wrench />
            <span>Playtest drawer<small>Grant, skip days, replay moments</small></span>
          </button>
        )}
        <button type="button" className="a2-menu__item" onClick={() => { onClose(); onLeave(); }}>
          <Icon.globe />
          <span>Worlds<small>{me.worlds.length > 1 ? `You belong to ${me.worlds.length} worlds` : "Join or switch worlds"}</small></span>
        </button>
        <button type="button" className="a2-menu__item" onClick={() => { setToken(null); location.assign("/"); }}>
          <Icon.door />
          <span>Sign out<small>{me.email}</small></span>
        </button>
      </div>
    </Sheet>
  );
}

/** What the two currencies (and the flame) mean. Opens from any HUD chip. */
export function GuideSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const state = useGame((s) => s.state);
  const streakCache = useGame((s) => s.streakCache);
  const go = useGame((s) => s.go);
  if (!state) return null;
  const cap = state.effort_cap || 40, perDay = state.effort_per_day || 20;
  const spill = Math.max(0, state.player.effort + perDay - cap);
  return (
    <Sheet open={open} onClose={onClose} title="Your purse and your day"
           footer={<Btn variant="gold" size="lg" onClick={() => { onClose(); go("workshop"); }}>Put effort to work</Btn>}>
      <div className="a2-guide">
        <Paper pad="tight">
          <div className="a2-guide__row">
            <img src="/assets/ui/coin.png" alt="" />
            <div>
              <b>{state.player.coins.toLocaleString()} coppers</b>
              <p>Your money. Sell at the Market or in your shop to earn it. Spend it on goods, works and finery. There is no cap.</p>
              <p>Each night the landlord takes the shop's rent: a fixed part, plus a share of what the shop took that day. The fixed part is the same whatever you sell; the share is a little out of every sale.</p>
            </div>
          </div>
        </Paper>
        <Paper pad="tight" tone={spill > 0 ? "gold" : "card"}>
          <div className="a2-guide__row">
            <img src="/assets/ui/effort_token.png" alt="" />
            <div>
              <b>{state.player.effort} of {cap} effort</b>
              <p>
                Your energy for gathering, crafting and fishing. You wake to +{perDay} each dawn, up to {cap}.
                {spill > 0 ? ` Spend at least ${spill} today or it spills over the cap and is lost.` : " Anything over the cap at dawn is lost."}
              </p>
            </div>
          </div>
        </Paper>
        <Paper pad="tight">
          <div className="a2-guide__row">
            <img src="/assets/ui/icon_flame.png" alt="" />
            <div>
              <b>{streakOf(state, streakCache)} day streak</b>
              <p>Come back each day and the Guild leaves a purse in your till. The longer the streak, the heavier the purse.</p>
            </div>
          </div>
        </Paper>
      </div>
    </Sheet>
  );
}
