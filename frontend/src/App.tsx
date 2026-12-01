/* The front door: sign in, the magic-link and demo entries, the world picker,
   then the game. Everything a student sees here is in the v2 system; the
   instructor console (reached through the game shell when /state answers 403)
   keeps the legacy look. */
import React, { useCallback, useEffect, useState } from "react";
import { api, ApiError, getToken, Me, setToken } from "./api";
import { Game, Splash, useA2Ground } from "./game/Game";
import { Toasts } from "./game/hud/Toasts";
import { variantOf } from "./game/model";
import { townArt } from "./game/places";
import { parseHash, hashFor, plainMessage, sentence, useGame } from "./game/store";
import { haptic, sfx } from "./juice";
import { Art, Btn, Field, Icon, Paper, Seg, Sheet, Tag } from "./ui";
import "./styles/base.css";
import "./game/game.css";
import "./app.css";

export { parseHash };

function writeHash(wid: string | null) {
  const next = hashFor(wid);
  if (location.hash !== next) history.replaceState(null, "", next === "#" ? location.pathname + location.search : next);
}

export default function App() {
  const [me, setMe] = useState<Me | null>(null);
  const [worldId, setWorldIdState] = useState<string | null>(parseHash().wid);
  const [authChecked, setAuthChecked] = useState(false);
  const notify = useGame((s) => s.notify);

  const setWorldId = useCallback((wid: string | null) => {
    setWorldIdState(wid);
    writeHash(wid);
  }, []);

  const loadMe = useCallback(async () => {
    if (!getToken()) { setAuthChecked(true); return; }
    try {
      const m: Me = await api.get("/auth/me");
      setMe(m);
      const fromHash = parseHash().wid;
      if (fromHash && m.worlds.some((w) => w.world_id === fromHash)) {
        setWorldIdState(fromHash);
      } else if (m.worlds.length === 1) {
        setWorldIdState(m.worlds[0].world_id);
        writeHash(m.worlds[0].world_id);
      } else {
        setWorldIdState(null);
        if (fromHash) {
          writeHash(null);
          notify("That link is to a town you have not joined. Pick one of yours, or join with its code.");
        }
      }
    } catch { setToken(null); }
    setAuthChecked(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => { loadMe(); }, [loadMe]);

  // A hand-edited or pasted address while the app is open: another of your towns opens it, a town you
  // are not in sends you to the picker with a word of why, and no town at all is the picker.
  useEffect(() => {
    if (!me) return;
    const onHash = () => {
      const { wid } = parseHash();
      if (wid === worldId) return;
      if (wid && me.worlds.some((w) => w.world_id === wid)) { setWorldIdState(wid); return; }
      if (wid) {
        setWorldId(null);
        notify("That link is to a town you have not joined. Pick one of yours, or join with its code.");
      } else if (!location.hash || location.hash === "#") setWorldIdState(null);
    };
    window.addEventListener("hashchange", onHash);
    window.addEventListener("popstate", onHash);
    return () => { window.removeEventListener("hashchange", onHash); window.removeEventListener("popstate", onHash); };
  }, [me, worldId, setWorldId, notify]);

  // Magic-link landing: /?magic=<token> from the sign-in email.
  useEffect(() => {
    const magic = new URLSearchParams(location.search).get("magic");
    if (!magic) return;
    api.post("/auth/magic/redeem", { token: magic }).then((out) => {
      setToken(out.token);
      history.replaceState(null, "", "/");
      loadMe();
    }).catch(() => {
      history.replaceState(null, "", "/");
      notify("That sign-in link is invalid or expired. Request a new one.", true);
    });
  }, [loadMe, notify]);

  // One-click demo entry from the landing page: /?demo=student|instructor.
  // An explicit demo link always wins: visitors hop between the student and
  // instructor demos, and localStorage is shared across tabs, so an existing
  // session must not swallow the click. Reload boots clean on the new token.
  useEffect(() => {
    const demo = new URLSearchParams(location.search).get("demo");
    if (!demo) return;
    const role = demo === "instructor" ? "instructor" : "student";
    api.post(`/demo/${role}`).then((out) => {
      setToken(out.token);
      localStorage.setItem("agora_tour", out.role);
      history.replaceState(null, "", `/#/${out.world_id}`);
      location.reload();
    }).catch(() => {
      // Strip ?demo= so the reload can't loop, then boot normally.
      history.replaceState(null, "", "/");
      location.reload();
    });
  }, []);

  const demoing = !!new URLSearchParams(location.search).get("demo");
  if (!authChecked || demoing) {
    return <Splash>{demoing ? "Saddling a merchant for you…" : "Unrolling the map…"}</Splash>;
  }

  if (me && worldId) return <Game me={me} wid={worldId} onLeave={() => setWorldId(null)} />;

  return (
    <Door>
      {!me
        ? <AuthCard onAuthed={loadMe} />
        : <WorldPicker me={me} onPick={setWorldId} onRefresh={loadMe} />}
    </Door>
  );
}

/** The painted threshold behind sign-in and the world picker. */
function Door({ children }: { children: React.ReactNode }) {
  useA2Ground(true);
  const variant = variantOf(null);
  return (
    <div className="a2 a2-door" data-variant={variant}>
      <div className="a2-door__art" style={{ backgroundImage: `url(${townArt(variant)})` }} />
      <div className="a2-door__brand">
        <Art src="/assets/brand/agora_crest.png" />
        <h1>AGORA</h1>
        <p>Run a shop. Work the market. Learn how an economy thinks.</p>
      </div>
      <div className="a2-door__deck a2-parchment">{children}</div>
      <Toasts />
    </div>
  );
}

function AuthCard({ onAuthed }: { onAuthed: () => void }) {
  const notify = useGame((s) => s.notify);
  const [mode, setMode] = useState<"login" | "register">(
    () => (localStorage.getItem("agora_returning") ? "login" : "register"));
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  // The server's refusal ("names use letters, numbers, spaces and ' . -") is shown under the form, where the fix is.
  const [err, setErr] = useState<string | null>(null);
  const [errKey, setErrKey] = useState(0);
  const edit = (fn: (v: string) => void) => (e: React.ChangeEvent<HTMLInputElement>) => { fn(e.target.value); if (err) setErr(null); };

  async function go(e?: React.FormEvent) {
    e?.preventDefault();
    if (busy) return;
    setBusy(true);
    setErr(null);
    try {
      if (mode === "register") {
        const out = await api.post("/auth/register", {
          email, display_name: name, password: password || null,
        });
        setToken(out.token);
      } else if (password) {
        const out = await api.post("/auth/login", { email, password });
        setToken(out.token);
      } else {
        const req = await api.post("/auth/magic/request", { email });
        if (req.dev_token) {
          const out = await api.post("/auth/magic/redeem", { token: req.dev_token });
          setToken(out.token);
        } else {
          notify({ message: "Check your email for a sign-in link.", tone: "good" });
          setBusy(false);
          return;
        }
      }
      localStorage.setItem("agora_returning", "1");
      sfx.play("success");
      onAuthed();
    } catch (e2: any) {
      const status = e2 instanceof ApiError ? e2.status : 0;
      const msg = plainMessage(String(e2?.message || ""));
      if (status >= 400 && status < 500 && msg) {
        // A refusal about what was typed: say it under the form, and let the form shrug.
        setErr(sentence(msg)); setErrKey((k) => k + 1);
        sfx.play("deny"); haptic("error");
      } else notify(msg || "That did not work. Try again.", true);
    }
    setBusy(false);
  }

  return (
    <form className="a2-col" onSubmit={go}>
      <Seg value={mode} onChange={(m) => { setMode(m); setErr(null); }}
           options={[{ id: "register", label: "New merchant" }, { id: "login", label: "Returning" }]} />
      <Field label="Email" type="email" autoComplete="email" inputMode="email" placeholder="you@school.edu"
             value={email} onChange={edit(setEmail)} required />
      {mode === "register" && (
        <Field label="Merchant name" autoComplete="nickname" placeholder="What the town will call you" maxLength={40}
               value={name} onChange={edit(setName)} required aria-invalid={!!err && /name/i.test(err)} />
      )}
      <Field label={mode === "login" ? "Password" : "Password (optional)"} type="password"
             autoComplete={mode === "login" ? "current-password" : "new-password"}
             value={password} onChange={edit(setPassword)} />
      {err && <p key={errKey} className="a2-formerr" role="alert">{err}</p>}
      <Btn type="submit" variant="gold" size="lg" block shine busy={busy}>
        {mode === "register" ? "Enter the Agora" : "Sign in"}
      </Btn>
      <p className="a2-small" style={{ textAlign: "center" }}>
        {mode === "login"
          ? "No password? Leave it blank and we'll email you a sign-in link."
          : "Your instructor will give you a join code for your class's town."}
      </p>
    </form>
  );
}

function WorldPicker({ me, onPick, onRefresh }: {
  me: Me; onPick: (wid: string) => void; onRefresh: () => void;
}) {
  const notify = useGame((s) => s.notify);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [creating, setCreating] = useState(false);
  const [courseTitle, setCourseTitle] = useState("Econ 101");
  const [sectionName, setSectionName] = useState("Section A");
  const [joinErr, setJoinErr] = useState<string | null>(null);

  async function join(e?: React.FormEvent) {
    e?.preventDefault();
    if (!code.trim() || busy) return;
    setBusy(true);
    setJoinErr(null);
    try {
      const out = await api.post("/join", { join_code: code.trim() });
      // The shell stages the arrival once the town has loaded.
      sessionStorage.setItem("a2_welcome", JSON.stringify({ wid: out.world_id, merchant: out.merchant, aptitude: out.aptitude }));
      onRefresh(); onPick(out.world_id);
    } catch (err: any) {
      const msg = plainMessage(String(err?.message || ""));
      if (err instanceof ApiError && err.status >= 400 && err.status < 500 && msg) {
        setJoinErr(sentence(msg)); sfx.play("deny"); haptic("error");
      } else notify(msg || "That code did not open any gate.", true);
    }
    setBusy(false);
  }

  async function createWorld(e?: React.FormEvent) {
    e?.preventDefault();
    try {
      const out = await api.post("/instructor/worlds", {
        course_title: courseTitle, section_name: sectionName,
      });
      notify({ message: `World created. Join code: ${out.join_code}`, tone: "good" });
      setCreating(false);
      onRefresh(); onPick(out.world_id);
    } catch (err: any) { notify(err.message, true); }
  }

  return (
    <div className="a2-col">
      <div className="a2-row" style={{ justifyContent: "space-between" }}>
        <h2 className="a2-h">{me.worlds.length ? "Your towns" : `Welcome, ${me.display_name}`}</h2>
        <Btn variant="ghost" size="sm" onClick={() => { setToken(null); location.assign("/"); }}>Sign out</Btn>
      </div>
      {me.worlds.length === 0 && (
        <p className="a2-body">You are not in a town yet. Enter the join code from your instructor and your wagon rolls in.</p>
      )}
      {me.worlds.map((w) => (
        <Paper key={w.world_id} onClick={() => onPick(w.world_id)} className="a2-worldrow">
          <span className="a2-worldrow__in">
            <Art src="/assets/ui/icon_globe.png" />
            <span className="a2-grow">
              <b>{w.merchant}</b>
              <small>Week {w.week}</small>
            </span>
            {w.state !== "active" && <Tag tone={w.state === "onboarding" ? "gold" : undefined}>{w.state}</Tag>}
            <Icon.chevron size={18} />
          </span>
        </Paper>
      ))}
      <form className="a2-joinrow" onSubmit={join}>
        <Field label="Join code" placeholder="e.g. f028cb95" autoCapitalize="none" autoCorrect="off" spellCheck={false}
               value={code} onChange={(e) => { setCode(e.target.value); setJoinErr(null); }} />
        <Btn type="submit" variant="gold" busy={busy} disabled={!code.trim()}>Join</Btn>
      </form>
      {joinErr && <p className="a2-formerr" role="alert">{joinErr}</p>}
      <div style={{ textAlign: "center" }}>
        <Btn variant="ghost" size="sm" onClick={() => setCreating(true)}>Instructors: create a world</Btn>
      </div>

      <Sheet open={creating} onClose={() => setCreating(false)} title="Create a world"
             sub="A 7-week Agora Standard world for one course section. Students join with the code; the simulation runs itself from there.">
        <form className="a2-col" onSubmit={createWorld}>
          <Field label="Course" value={courseTitle} onChange={(e) => setCourseTitle(e.target.value)} required />
          <Field label="Section" value={sectionName} onChange={(e) => setSectionName(e.target.value)} required />
          <Btn type="submit" variant="forest" size="lg" block>Create world</Btn>
        </form>
      </Sheet>
    </div>
  );
}
