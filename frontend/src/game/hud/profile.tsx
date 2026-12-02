/* The sign painter's parts, shared by the ProfileSheet (menu, Today card) and
   the cold open's "name your shop" scene. The hook owns the server round trip
   (GET and POST /profile); the server decides what a legal name is and answers
   a refusal with a sentence, which is shown as it comes. */
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "../../api";
import { haptic, sfx } from "../../juice";
import { Chip, cx, Field, Icon, Loading, Portrait } from "../../ui";
import { portraitUrl } from "../model";
import { game, useGame } from "../store";

export interface Profile {
  merchant: string;
  shop_name: string; shop_name_custom?: boolean;
  portrait: string; portrait_custom?: boolean;
  portraits: string[];
  limits?: { shop_name_min?: number; shop_name_max?: number };
}

const sentence = (why: string) => why.charAt(0).toUpperCase() + why.slice(1) + (/[.!?]$/.test(why) ? "" : ".");

export function useProfileEditor(active: boolean, onSaved?: (out: Profile) => void) {
  const wid = useGame((s) => s.wid);
  const offline = useGame((s) => s.offline);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [name, setName] = useState("");
  const [face, setFace] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!active || !wid) return;
    if (offline) {
      // The Lab has no server: a plausible painter, so the scene can be seen.
      const portraits = Array.from({ length: 16 }, (_, i) => `avatars/a${String(i + 1).padStart(2, "0")}`);
      setProfile({ merchant: "Maya Okafor", shop_name: "Maya's", portrait: portraits[6], portraits, limits: { shop_name_min: 2, shop_name_max: 28 } });
      setName("Maya's"); setFace(portraits[6]);
      return;
    }
    let live = true;
    setError(null);
    api.maybe<Profile>("GET", `/worlds/${wid}/profile`).then((p) => {
      if (!live) return;
      if (!p) { setError("The sign painter is out today. Try again later."); return; }
      setProfile(p);
      // The field holds a real name from the start: the one already over the door, or the town's suggestion for a
      // merchant who has not chosen yet. (It used to show the suggestion as grey placeholder text over a dead button.)
      setName(p.shop_name ?? "");
      setFace(p.portrait);
    }).catch((e: any) => { if (live) setError(e?.message || "The sign painter is out today."); });
    return () => { live = false; };
  }, [active, wid, offline]);

  const min = profile?.limits?.shop_name_min ?? 2, max = profile?.limits?.shop_name_max ?? 28;
  const trimmed = name.trim();
  // A suggested name becomes the merchant's own the moment they hang it, so the button is live before a key is pressed.
  const nameChanged = !!profile && trimmed.length > 0 && (!profile.shop_name_custom || trimmed !== profile.shop_name);
  const faceChanged = !!profile && face !== profile.portrait;
  const canSave = !!profile && !busy && (nameChanged || faceChanged) && (!nameChanged || trimmed.length >= min);

  const save = useCallback(async () => {
    if (!wid || !profile || !canSave) return null;
    setBusy(true); setError(null);
    try {
      let out: Profile;
      if (offline) out = { ...profile, shop_name: trimmed || profile.shop_name, portrait: face };
      else {
        const body: Record<string, string> = {};
        if (nameChanged) body.shop_name = trimmed;
        if (faceChanged) body.portrait = face;
        out = await api.post(`/worlds/${wid}/profile`, body);
      }
      sfx.play("stamp"); haptic("success");
      if (!offline) { await game().refresh(); game().refreshSignals(true); }
      onSaved?.(out);
      return out;
    } catch (e: any) {
      sfx.play("deny"); haptic("error");
      setError(sentence(String(e?.message || "The sign painter shakes his head. Try another name")));
      return null;
    } finally { setBusy(false); }
  }, [wid, profile, canSave, offline, trimmed, face, nameChanged, faceChanged, onSaved]);

  return {
    profile, name, setName: (v: string) => { setName(v); setError(null); }, face, setFace,
    busy, error, canSave, save, max, trimmed,
  };
}
export type ProfileEditor = ReturnType<typeof useProfileEditor>;

/** Shop names to pick from, so a phone never meets a blank text box. */
const IDEAS: Record<string, string[]> = {
  wool: ["The Golden Fleece", "Fleece & Fortune", "Thimble & Thread", "Baa-gain Barn", "Cosy Corner Wool", "The Woolly Wagon", "Purl & Pound", "Ewe Turn Wool", "Skein & Sons", "The Cloud Flock"],
  wood: ["Timber & Tuck", "Knotty Pine Co.", "Axe & Anvil", "The Oak Barrel", "Stump & Sons", "Sawdust Street", "Plank & Penny", "The Merry Log", "Birch & Bough", "Cedar & Co."],
  grain: ["Golden Sheaf", "Crumb & Copper", "The Daily Loaf", "Harvest Moon Goods", "Granary & Co.", "Full Barn Trading", "Chaff & Charm", "The Bushel Basket", "Rye & Shine", "Wheat Wagon"],
};
const ANY = ["Copper & Co.", "The Lucky Penny", "Penny Lane Goods", "Brass Button Trading", "The Merry Merchant", "Fair Coin & Co.", "Tuppence Trading", "The Busy Bee Stall", "Gold Thimble Goods", "Odds & Ends Emporium"];

const hash = (s: string) => { let h = 7; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0; return h; };

/** Three names to try. A classmate's name is taken by the server, so each
    merchant starts at a different place in the pool, and "more ideas" moves on. */
export function nameIdeas(aptitude: string | undefined, round: number, seed = ""): string[] {
  const pool = [...(IDEAS[aptitude ?? ""] ?? []), ...ANY];
  const start = hash(seed) % pool.length;
  return [0, 1, 2].map((i) => pool[(start + round * 3 + i) % pool.length]);
}

/** The wooden sign over the door, live as you type. */
export function ShopSign({ ed, merchant, compact }: { ed: ProfileEditor; merchant: string; compact?: boolean }) {
  const text = ed.trimmed || ed.profile?.shop_name || "Your shop";
  return (
    <div className={cx("a2-profile__preview", compact && "is-compact")}>
      <Portrait name={merchant} src={portraitUrl(ed.face)} size={compact ? 60 : 72} />
      <div className="a2-grow">
        <b key={text} className={ed.trimmed ? "is-typed" : undefined}>{text}</b>
        <span>{merchant}, proprietor</span>
      </div>
    </div>
  );
}

export function ProfileFields({ ed, aptitude, ideas = true, strip, onEnter }: { ed: ProfileEditor; aptitude?: string; ideas?: boolean; strip?: boolean; onEnter?: () => void }) {
  const [round, setRound] = useState(0);
  const merchant = useGame((s) => s.state?.player.id) ?? "";
  const picks = useMemo(() => nameIdeas(aptitude, round, merchant), [aptitude, round, merchant]);
  // The server refuses a name another shop on the Row already wears: offer fresh ones.
  const taken = !!ed.error && /already/i.test(ed.error);
  useEffect(() => { if (taken) setRound((r) => r + 1); }, [taken]);
  const { profile } = ed;
  if (!profile) return ed.error ? null : <Loading label="Fetching the sign painter" />;
  return (
    <>
      <Field label="Shop name" value={ed.name} maxLength={ed.max} placeholder={profile.shop_name}
             autoComplete="off" spellCheck={false}
             onFocus={(e) => { if (!profile.shop_name_custom && ed.name === profile.shop_name) e.currentTarget.select(); }}
             onChange={(e) => ed.setName(e.target.value)}
             onKeyDown={(e) => { if (e.key === "Enter") onEnter?.(); }} />
      {ideas && (
        <div className="a2-profile__ideas" aria-label="Name ideas">
          {picks.map((n) => <Chip key={n} on={ed.trimmed === n} onClick={() => ed.setName(n)}>{n}</Chip>)}
          <button type="button" className="a2-profile__shuffle" aria-label="More ideas"
                  onClick={() => { sfx.play("tick"); haptic("tick"); setRound((r) => r + 1); }}>
            <Icon.refresh />
          </button>
        </div>
      )}
      <div className={cx("a2-profile__faces", strip && "is-strip")} role="radiogroup" aria-label="Portrait">
        {profile.portraits.map((p) => (
          <button key={p} type="button" role="radio" aria-checked={p === ed.face} aria-label={`Portrait ${p.slice(-2)}`}
                  className={cx("a2-profile__face", p === ed.face && "is-on")}
                  onClick={() => { ed.setFace(p); sfx.play("tick"); haptic("tick"); }}>
            <img src={portraitUrl(p)} alt="" loading="lazy" />
          </button>
        ))}
      </div>
    </>
  );
}
