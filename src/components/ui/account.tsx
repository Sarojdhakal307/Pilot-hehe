"use client";

import { useEffect, useState } from "react";
import type { Settings } from "@/game/types";
import { COURSES, COURSE_IDS, type CourseId } from "@/game/race/courses";
import { PLAYER_COLORS, cleanName } from "@/game/net/protocol";
import { t } from "../i18n";
import { ScreenFrame, Tabs } from "./common";
import { Swatch } from "./online";
import { formatRaceTime } from "../hud/Hud";
import { api, ApiError, hex, type BoardRow, type Me } from "../net/api";

/** Sign up / sign in / profile. Guests keep their results when they create an account. */
export function AccountScreen({ settings, me, onBack, onChanged }: {
  settings: Settings; me: Me | null; onBack: () => void; onChanged: () => void;
}) {
  const L = settings.language;
  const user = me?.user ?? null;
  const [tab, setTab] = useState<"login" | "signup">(user?.guest ? "signup" : "login");
  const [name, setName] = useState(user?.name ?? "");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [color, setColor] = useState(user?.color ?? PLAYER_COLORS[0]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; ok: boolean } | null>(null);
  // signing in/out swaps the user: refill the profile form (state adjusted during render, no effect)
  const [formFor, setFormFor] = useState(user?.id);
  if (user?.id !== formFor) {
    setFormFor(user?.id);
    setName(user?.name ?? "");
    setColor(user?.color ?? PLAYER_COLORS[0]);
    if (user && !user.guest) setTab("login");
  }

  const run = async (fn: () => Promise<unknown>, okText: string) => {
    setBusy(true);
    setMsg(null);
    try {
      await fn();
      setMsg({ text: okText, ok: true });
      setPassword("");
      onChanged();
    } catch (e) {
      setMsg({ text: e instanceof ApiError ? e.message : "Something went wrong.", ok: false });
    } finally {
      setBusy(false);
    }
  };

  if (me && !me.online) {
    return (
      <ScreenFrame title={t("account", L)} onBack={onBack} backLabel={t("back", L)}>
        <p>Accounts and leaderboards need the database, which isn&apos;t configured on this server. Multiplayer still works with a nickname.</p>
      </ScreenFrame>
    );
  }

  const stats = me?.stats;
  const signedIn = user && !user.guest;
  return (
    <ScreenFrame title={t("account", L)} onBack={onBack} backLabel={t("back", L)}>
      {msg && <div className="mb-3 rounded-xl border px-3 py-2 text-sm" role="status" style={{ borderColor: msg.ok ? "var(--good)" : "var(--warn)", color: msg.ok ? "var(--good)" : "var(--warn)" }}>{msg.text}</div>}
      {user && (
        <div className="mb-4 rounded-xl p-3" style={{ background: "var(--panel-2)" }}>
          <div className="flex items-center gap-2 font-bold"><Swatch color={user.color} size={16} /> {user.name}</div>
          <div className="field-label">{user.guest ? "Guest — create an account to keep your results on any device." : user.email}</div>
          {stats && (
            <div className="mt-2 grid grid-cols-4 gap-2 text-center text-sm">
              {([["Races", stats.races], ["Wins", stats.wins], ["Podiums", stats.podiums], ["Best score", stats.bestScore.toLocaleString()]] as const).map(([k, v]) => (
                <div key={k}><div className="field-label">{k}</div><div className="font-bold">{v}</div></div>
              ))}
            </div>
          )}
          {stats && stats.bestTimes.length > 0 && (
            <ul className="mt-2 grid gap-0.5 text-sm">
              {stats.bestTimes.map((b) => (
                <li key={`${b.course}${b.laps}`} className="flex justify-between">
                  <span>{COURSES[b.course as CourseId]?.name ?? b.course}{COURSES[b.course as CourseId]?.loop ? ` ×${b.laps}` : ""}</span>
                  <span className="font-mono">{formatRaceTime(b.timeMs)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {user && (
        <form className="mb-5 grid gap-3" onSubmit={(e) => { e.preventDefault(); void run(() => api.profile(name.trim(), color), "Profile saved."); }}>
          <h3 className="field-label uppercase tracking-wider">Profile</h3>
          <input className="input" aria-label={t("nickname", L)} value={name} maxLength={16} onChange={(e) => setName(e.target.value)} />
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Jet colour">
            {PLAYER_COLORS.map((c) => (
              <button key={c} type="button" role="radio" aria-checked={color === c} aria-label={hex(c)} onClick={() => setColor(c)}
                className="h-9 w-9 rounded-full" style={{ background: hex(c), outline: color === c ? "3px solid var(--text)" : "none", outlineOffset: 2 }} />
            ))}
          </div>
          <button type="submit" className="btn" disabled={busy || !cleanName(name)}>Save profile</button>
        </form>
      )}

      {!signedIn && (
        <>
          {me?.google && (
            <>
              {/* a full navigation: the server sends the browser on to Google and back */}
              <a href="/api/auth/google" className="btn mb-3 flex h-12 w-full items-center justify-center gap-2 font-bold" aria-disabled={busy}>
                <GoogleMark /> Continue with Google
              </a>
              <div className="field-label mb-3 text-center">{user?.guest ? "Your guest results move to the account." : "Signs you up if you're new."} Or use an email and password:</div>
            </>
          )}
          <Tabs tabs={[["login", t("signIn", L)], ["signup", t("signUp", L)]]} value={tab} onChange={setTab} />
          <form className="grid gap-3" onSubmit={(e) => {
            e.preventDefault();
            if (tab === "login") void run(() => api.login(email.trim(), password), "Signed in.");
            else void run(() => api.signup(name.trim(), email.trim(), password), "Account created. Your guest results are saved to it.");
          }}>
            {tab === "signup" && (
              <input className="input" aria-label={t("nickname", L)} placeholder={t("nickname", L)} value={name} maxLength={16} autoComplete="nickname" onChange={(e) => setName(e.target.value)} />
            )}
            <input className="input" type="email" aria-label={t("email", L)} placeholder={t("email", L)} value={email} autoComplete="email" onChange={(e) => setEmail(e.target.value)} />
            <input className="input" type="password" aria-label={t("password", L)} placeholder={`${t("password", L)} (8+ characters)`} value={password}
              autoComplete={tab === "login" ? "current-password" : "new-password"} minLength={tab === "signup" ? 8 : undefined} onChange={(e) => setPassword(e.target.value)} />
            <button type="submit" className="btn btn-primary h-12" disabled={busy}>{tab === "login" ? t("signIn", L) : t("signUp", L)}</button>
          </form>
        </>
      )}
      {user && (
        <button type="button" className="btn mt-4 w-full" disabled={busy} onClick={() => void run(() => api.logout(), "Signed out.")}>{t("signOut", L)}</button>
      )}
    </ScreenFrame>
  );
}

/** Google's "G", in its own colours (Google's sign-in branding asks for it unchanged). */
function GoogleMark() {
  return (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  );
}

type Board = CourseId | "score" | "mission";

export function LeaderboardScreen({ settings, me, onBack }: { settings: Settings; me: Me | null; onBack: () => void }) {
  const L = settings.language;
  const [board, setBoard] = useState<Board>("phewa");
  const [laps, setLaps] = useState(COURSES.phewa.defaultLaps);
  const [rows, setRows] = useState<BoardRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const isRace = board !== "score" && board !== "mission";

  useEffect(() => {
    let live = true;
    const req = isRace ? api.raceBoard(board, laps) : api.scoreBoard(board);
    req.then((r) => { if (live) { setRows(r.rows); setError(null); } })
      .catch((e: unknown) => { if (live) { setRows([]); setError(e instanceof ApiError ? e.message : "Could not load."); } });
    return () => { live = false; };
  }, [board, laps, isRace]);

  const pick = (b: Board) => {
    setRows(null);
    setBoard(b);
    if (b !== "score" && b !== "mission") setLaps(COURSES[b].defaultLaps);
  };

  return (
    <ScreenFrame title={t("leaderboards", L)} icon="trophy" onBack={onBack} backLabel={t("back", L)} wide>
      <Tabs<Board> tabs={[...COURSE_IDS.map((id) => [id, COURSES[id].name] as [Board, string]), ["mission", "Explore"]]} value={board} onChange={pick} />
      {isRace && COURSES[board].loop && (
        <div className="mb-3 flex items-center gap-2">
          <span className="field-label">{t("laps", L)}</span>
          {[1, 2, 3, 4, 5].map((n) => (
            <button key={n} type="button" className="btn h-9 min-h-0 w-9 px-0 text-sm" aria-pressed={laps === n}
              style={{ borderColor: laps === n ? "var(--accent)" : undefined }} onClick={() => { setRows(null); setLaps(n); }}>{n}</button>
          ))}
        </div>
      )}
      {error && <p className="mb-2 text-sm" style={{ color: "var(--warn)" }}>{error}</p>}
      {rows === null ? <p className="field-label py-6 text-center">{t("loading", L)}…</p> : rows.length === 0 && !error ? (
        <p className="field-label py-6 text-center">No times yet. Be the first!</p>
      ) : (
        <ol className="grid gap-1">
          {rows.map((r) => (
            <li key={r.userId} className="flex items-center gap-3 rounded-lg px-3 py-1.5" style={{ background: "var(--panel-2)", outline: r.userId === me?.user?.id ? "1px solid var(--accent-2)" : undefined }}>
              <span className="w-7 font-black tabular-nums">{r.rank}</span>
              <Swatch color={r.color} />
              <span className="flex-1 truncate font-semibold">{r.name}{r.guest ? <span className="field-label"> · guest</span> : null}</span>
              <span className="font-mono tabular-nums">{isRace ? formatRaceTime(r.value) : r.value.toLocaleString()}</span>
            </li>
          ))}
        </ol>
      )}
    </ScreenFrame>
  );
}
