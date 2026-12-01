/* The sign painter: name your shop and pick a face. Reads and writes
   /profile; the server owns the rules (length, taken names) and answers a
   refusal with a sentence, which is shown as it comes. */
import React, { useEffect, useState } from "react";
import { api } from "../../api";
import { haptic, sfx } from "../../juice";
import { Btn, cx, Field, Loading, Portrait, Sheet } from "../../ui";
import { portraitUrl } from "../model";
import { game, useGame } from "../store";

interface Profile {
  merchant: string;
  shop_name: string; shop_name_custom?: boolean;
  portrait: string; portrait_custom?: boolean;
  portraits: string[];
  limits?: { shop_name_min?: number; shop_name_max?: number };
}

export function ProfileSheet() {
  const open = useGame((s) => s.profileOpen);
  const setOpen = useGame((s) => s.setProfileOpen);
  const wid = useGame((s) => s.wid);
  const offline = useGame((s) => s.offline);
  const merchant = useGame((s) => s.state?.player.merchant) ?? "Merchant";
  const [profile, setProfile] = useState<Profile | null>(null);
  const [name, setName] = useState("");
  const [face, setFace] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !wid || offline) return;
    let live = true;
    setError(null);
    api.maybe<Profile>("GET", `/worlds/${wid}/profile`).then((p) => {
      if (!live) return;
      if (!p) { setError("The sign painter is out today. Try again later."); return; }
      setProfile(p);
      // A name the merchant never chose is only a suggestion: start empty.
      setName(p.shop_name_custom ? p.shop_name : "");
      setFace(p.portrait);
    }).catch((e: any) => { if (live) setError(e?.message || "The sign painter is out today."); });
    return () => { live = false; };
  }, [open, wid, offline]);

  const min = profile?.limits?.shop_name_min ?? 2, max = profile?.limits?.shop_name_max ?? 28;
  const trimmed = name.trim();
  const nameChanged = !!profile && trimmed.length > 0 && trimmed !== (profile.shop_name_custom ? profile.shop_name : "");
  const faceChanged = !!profile && face !== profile.portrait;
  const canSave = !!profile && !busy && (nameChanged || faceChanged) && (!nameChanged || trimmed.length >= min);

  async function save() {
    if (!wid || !profile || !canSave) return;
    setBusy(true); setError(null);
    try {
      const body: Record<string, string> = {};
      if (nameChanged) body.shop_name = trimmed;
      if (faceChanged) body.portrait = face;
      const out: Profile = await api.post(`/worlds/${wid}/profile`, body);
      sfx.play("stamp"); haptic("success");
      await game().refresh();
      game().refreshSignals(true);
      game().notify({ message: `The sign reads "${out?.shop_name ?? trimmed}".`, tone: "good", sound: false });
      setOpen(false);
    } catch (e: any) {
      sfx.play("deny"); haptic("error");
      const why = String(e?.message || "The sign painter shakes his head. Try another name.");
      setError(why.charAt(0).toUpperCase() + why.slice(1) + (/[.!?]$/.test(why) ? "" : "."));
    } finally { setBusy(false); }
  }

  return (
    <Sheet open={open} onClose={() => setOpen(false)} title="Your sign and your face"
           sub="What the town reads over your door, and who it sees behind the counter."
           footer={<Btn variant="gold" block busy={busy} disabled={!canSave} onClick={save}>Hang the sign</Btn>}>
      {!profile && !error && <Loading label="Fetching the sign painter" />}
      {profile && (
        <>
          <div className="a2-profile__preview">
            <Portrait name={merchant} src={portraitUrl(face)} size={72} />
            <div className="a2-grow">
              <b>{trimmed || profile.shop_name}</b>
              <span>{merchant}, proprietor</span>
            </div>
          </div>
          <Field label="Shop name" value={name} maxLength={max} placeholder={profile.shop_name}
                 autoComplete="off" spellCheck={false}
                 onChange={(e) => { setName(e.target.value); setError(null); }}
                 onKeyDown={(e) => { if (e.key === "Enter") save(); }} />
          <div className="a2-profile__faces" role="radiogroup" aria-label="Portrait">
            {profile.portraits.map((p) => (
              <button key={p} type="button" role="radio" aria-checked={p === face} aria-label={`Portrait ${p.slice(-2)}`}
                      className={cx("a2-profile__face", p === face && "is-on")}
                      onClick={() => { setFace(p); sfx.play("tick"); haptic("tick"); }}>
                <img src={portraitUrl(p)} alt="" loading="lazy" />
              </button>
            ))}
          </div>
        </>
      )}
      {error && <p className="a2-profile__error" role="alert">{error}</p>}
    </Sheet>
  );
}
