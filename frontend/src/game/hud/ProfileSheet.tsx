/* The sign painter: name your shop and pick a face. The parts live in
   profile.tsx (the cold open reuses them); this is the sheet around them. */
import React from "react";
import { Btn, Sheet } from "../../ui";
import { game, useGame } from "../store";
import { ProfileFields, ShopSign, useProfileEditor } from "./profile";

export function ProfileSheet() {
  const open = useGame((s) => s.profileOpen);
  const setOpen = useGame((s) => s.setProfileOpen);
  const merchant = useGame((s) => s.state?.player.merchant) ?? "Merchant";
  const aptitude = useGame((s) => s.state?.player.aptitude);
  const ed = useProfileEditor(open, (out) => {
    game().notify({ message: `The sign reads "${out.shop_name}".`, tone: "good", sound: false });
    setOpen(false);
  });
  return (
    <Sheet open={open} onClose={() => setOpen(false)} title="Your sign and your face"
           sub="What the town reads over your door, and who it sees behind the counter."
           footer={<Btn variant="gold" block busy={ed.busy} disabled={!ed.canSave} onClick={() => ed.save()}>Hang the sign</Btn>}>
      {ed.profile && <ShopSign ed={ed} merchant={merchant} />}
      <ProfileFields ed={ed} aptitude={aptitude} onEnter={() => ed.save()} />
      {ed.error && <p className="a2-profile__error" role="alert">{ed.error}</p>}
    </Sheet>
  );
}
