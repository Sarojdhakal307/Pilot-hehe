"use client";

import { useEffect, useRef, useState } from "react";
import type { Settings, StartLocation } from "@/game/types";
import { COURSES, type CourseId } from "@/game/race/courses";
import type { NetStatus } from "@/game/net/client";
import { MAX_PLAYERS, cleanName, normalizeRoomCode, type RaceResult, type RoomInfo, type RoomListing, type RoomMode } from "@/game/net/protocol";
import { t } from "../i18n";
import { ScreenFrame } from "./common";
import { CoursePicker, MEDAL_ICON } from "./race";
import { formatRaceTime } from "../hud/Hud";
import { hex, type Me } from "../net/api";

export interface ChatLine { id: number; slot: number; name: string; text: string; color: number; system?: boolean }

const START_NAMES: Record<StartLocation, string> = {
  kathmandu: "Kathmandu runway", lukla: "Lukla runway", "pokhara-air": "Over Pokhara", "everest-air": "Near Everest",
};

function StatusPill({ status, lang }: { status: NetStatus; lang: Settings["language"] }) {
  if (status === "idle") return null;
  const label = status === "open" ? t("online", lang) : status === "connecting" ? t("connecting", lang) : status === "reconnecting" ? t("reconnecting", lang) : t("offline", lang);
  const color = status === "open" ? "var(--good)" : status === "closed" ? "var(--muted)" : "var(--gold)";
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-bold" style={{ background: "var(--panel-2)", color }}>
      <span className="inline-block h-2 w-2 rounded-full" style={{ background: color }} />{label}
    </span>
  );
}

export function Swatch({ color, size = 12 }: { color: number; size?: number }) {
  return <span className="inline-block shrink-0 rounded-full" style={{ width: size, height: size, background: hex(color), boxShadow: "0 0 0 1px rgba(255,255,255,0.4)" }} />;
}

/** Multiplayer hub: identity, quick match, create/join rooms, open room list. */
export function OnlineHub({ settings, me, status, rooms, error, busy, onIdentify, onAccount, onQuick, onCreate, onJoin, onRefresh, onBack }: {
  settings: Settings; me: Me | null; status: NetStatus; rooms: RoomListing[]; error: string | null; busy: boolean;
  onIdentify: (name: string) => void; onAccount: () => void; onQuick: (mode: RoomMode) => void;
  onCreate: (o: { mode: RoomMode; course: CourseId; laps: number; start: StartLocation; isPublic: boolean }) => void;
  onJoin: (code: string) => void; onRefresh: () => void; onBack: () => void;
}) {
  const L = settings.language;
  const [name, setName] = useState(() => (typeof localStorage !== "undefined" ? localStorage.getItem("himaljet:nick") ?? "" : ""));
  const [code, setCode] = useState("");
  const [creating, setCreating] = useState(false);
  const [mode, setMode] = useState<RoomMode>("race");
  const [course, setCourse] = useState<CourseId>("phewa");
  const [laps, setLaps] = useState(COURSES.phewa.defaultLaps);
  const [start, setStart] = useState<StartLocation>("pokhara-air");
  const [isPublic, setPublic] = useState(true);
  const user = me?.user ?? null;
  const connected = status === "open";
  const needsName = !connected && !user;
  const nameOk = cleanName(name) !== null;
  const codeOk = normalizeRoomCode(code) !== null;

  useEffect(() => {
    if (!connected) return;
    onRefresh();
    const id = window.setInterval(onRefresh, 5000);
    return () => clearInterval(id);
  }, [connected, onRefresh]);

  return (
    <ScreenFrame title={t("multiplayer", L)} onBack={onBack} backLabel={t("back", L)} wide>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <StatusPill status={status} lang={L} />
        {user && (
          <button type="button" className="btn min-h-0 gap-2 px-3 py-1.5 text-sm" onClick={onAccount}>
            <Swatch color={user.color} /> {user.name}{user.guest ? " (guest)" : ""}
          </button>
        )}
        {me && !me.online && <span className="field-label">Accounts are off on this server: you play as a temporary guest.</span>}
      </div>
      {error && <div className="mb-3 rounded-xl border px-3 py-2 text-sm" role="alert" style={{ borderColor: "var(--warn)", color: "var(--warn)" }}>{error}</div>}

      {needsName ? (
        <form className="grid max-w-md gap-3" onSubmit={(e) => { e.preventDefault(); if (nameOk) { localStorage.setItem("himaljet:nick", name.trim()); onIdentify(name.trim()); } }}>
          <label className="grid gap-1">
            <span className="field-label">{t("nickname", L)}</span>
            <input className="input" value={name} maxLength={16} autoComplete="nickname" placeholder="e.g. Sherpa_Ace" onChange={(e) => setName(e.target.value)} />
            <span className="field-label">2–16 letters, numbers, spaces, _ . -</span>
          </label>
          <button type="submit" className="btn btn-primary h-12" disabled={!nameOk || busy} style={{ opacity: nameOk && !busy ? 1 : 0.5 }}>
            {busy ? t("connecting", L) : `▶ ${t("playAsGuest", L)}`}
          </button>
          {me?.online && <button type="button" className="btn" onClick={onAccount}>{t("signIn", L)} / {t("signUp", L)}</button>}
        </form>
      ) : !connected ? (
        <p className="py-8 text-center" style={{ color: "var(--muted)" }}>{t("connecting", L)}</p>
      ) : creating ? (
        <div>
          <div className="mb-3 grid grid-cols-2 gap-2">
            {(["race", "free"] as const).map((m) => (
              <button key={m} type="button" className="btn" aria-pressed={mode === m} onClick={() => setMode(m)}
                style={{ borderColor: mode === m ? "var(--accent)" : undefined }}>{m === "race" ? `🏁 ${t("race", L)}` : `☁ ${t("freeFlight", L)}`}</button>
            ))}
          </div>
          {mode === "race" ? (
            <CoursePicker settings={settings} course={course} laps={laps} onChange={(c, l) => { setCourse(c); setLaps(l); }} />
          ) : (
            <div className="mb-3 grid grid-cols-2 gap-2">
              {(Object.keys(START_NAMES) as StartLocation[]).map((s) => (
                <button key={s} type="button" className="btn text-sm" aria-pressed={start === s} onClick={() => setStart(s)}
                  style={{ borderColor: start === s ? "var(--accent-2)" : undefined }}>{START_NAMES[s]}</button>
              ))}
            </div>
          )}
          <label className="my-3 flex cursor-pointer items-center gap-3">
            <input type="checkbox" className="h-5 w-5" checked={isPublic} onChange={(e) => setPublic(e.target.checked)} />
            <span className="text-sm font-semibold">List in open rooms (anyone can join)</span>
          </label>
          <div className="grid grid-cols-2 gap-2">
            <button type="button" className="btn" onClick={() => setCreating(false)}>{t("cancel", L)}</button>
            <button type="button" className="btn btn-primary" disabled={busy} onClick={() => onCreate({ mode, course, laps, start, isPublic })}>{t("createRoom", L)}</button>
          </div>
        </div>
      ) : (
        <div className="grid gap-5 md:grid-cols-2">
          <div className="grid content-start gap-2.5">
            <button type="button" className="btn btn-primary h-14 text-lg" disabled={busy} onClick={() => onQuick("race")}>🏁 {t("quickRace", L)}</button>
            <button type="button" className="btn h-12" disabled={busy} onClick={() => onQuick("free")}>☁ {t("quickFree", L)}</button>
            <button type="button" className="btn h-12" onClick={() => setCreating(true)}>＋ {t("createRoom", L)}</button>
            <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (codeOk) onJoin(normalizeRoomCode(code)!); }}>
              <input className="input flex-1 text-center font-mono text-lg uppercase tracking-[0.3em]" aria-label={t("roomCode", L)} placeholder="ABCD" maxLength={4}
                value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} autoCapitalize="characters" autoComplete="off" spellCheck={false} />
              <button type="submit" className="btn" disabled={!codeOk || busy} style={{ opacity: codeOk ? 1 : 0.5 }}>{t("joinRoom", L)}</button>
            </form>
          </div>
          <div>
            <h3 className="field-label mb-2 uppercase tracking-wider">{t("publicRooms", L)}</h3>
            {rooms.length === 0 ? (
              <p className="rounded-xl p-4 text-sm" style={{ background: "var(--panel-2)", color: "var(--muted)" }}>{t("noRooms", L)}</p>
            ) : (
              <ul className="grid gap-1.5">
                {rooms.map((r) => (
                  <li key={r.code}>
                    <button type="button" className="flex w-full items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left" disabled={busy}
                      style={{ borderColor: "var(--border)", background: "var(--panel-2)" }} onClick={() => onJoin(r.code)}>
                      <span>
                        <span className="font-mono font-bold">{r.code}</span>{" "}
                        <span className="text-sm">{r.mode === "race" ? COURSES[r.course].name : t("freeFlight", L)}</span>
                        <span className="field-label block">{t("host", L)}: {r.host} · {r.phase === "lobby" || r.phase === "free" ? "waiting" : r.phase}</span>
                      </span>
                      <span className="text-sm font-bold tabular-nums">{r.players}/{MAX_PLAYERS}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </ScreenFrame>
  );
}

export function ChatBox({ lines, onSend, lang }: { lines: ChatLine[]; onSend: (text: string) => void; lang: Settings["language"] }) {
  const [text, setText] = useState("");
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => { list.current?.scrollTo({ top: list.current.scrollHeight }); }, [lines]);
  return (
    <div className="flex min-h-0 flex-col rounded-xl" style={{ background: "var(--panel-2)" }}>
      <div ref={list} className="scroll-y h-40 flex-1 px-3 py-2 text-sm" aria-live="polite">
        {lines.length === 0 && <p className="field-label">Say hi 👋</p>}
        {lines.map((l) => (
          <p key={l.id} className={l.system ? "field-label italic" : ""}>
            {!l.system && <b style={{ color: hex(l.color) }}>{l.name}: </b>}{l.text}
          </p>
        ))}
      </div>
      <form className="flex gap-2 border-t p-2" style={{ borderColor: "var(--border)" }} onSubmit={(e) => { e.preventDefault(); if (text.trim()) { onSend(text.trim()); setText(""); } }}>
        <input className="input min-h-0 flex-1 py-1.5 text-sm" aria-label={t("chat", lang)} maxLength={140} value={text} onChange={(e) => setText(e.target.value)} placeholder={t("chat", lang)} />
        <button type="submit" className="btn min-h-0 px-3 py-1.5 text-sm">{t("send", lang)}</button>
      </form>
    </div>
  );
}

/** Room lobby: players, readiness, host settings, invite link and chat. */
export function Lobby({ settings, room, slot, status, chat, onReady, onConfig, onStart, onLeave, onChat, onFly }: {
  settings: Settings; room: RoomInfo; slot: number; status: NetStatus; chat: ChatLine[];
  onReady: (ready: boolean) => void; onConfig: (course: CourseId, laps: number, start: StartLocation, isPublic: boolean) => void;
  onStart: () => void; onLeave: () => void; onChat: (text: string) => void; onFly: () => void;
}) {
  const L = settings.language;
  const [copied, setCopied] = useState(false);
  const me = room.players.find((p) => p.slot === slot);
  const isHost = room.hostSlot === slot;
  const others = room.players.filter((p) => p.slot !== room.hostSlot);
  const allReady = others.every((p) => p.ready);
  const link = typeof location !== "undefined" ? `${location.origin}/?room=${room.code}` : "";
  const copy = async () => {
    try {
      if (navigator.share && /Mobi|Android/i.test(navigator.userAgent)) await navigator.share({ title: "Himal Jet race", url: link });
      else await navigator.clipboard.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch { /* cancelled */ }
  };
  const c = COURSES[room.course];
  return (
    <ScreenFrame title={`${room.mode === "race" ? t("race", L) : t("freeFlight", L)} · ${room.code}`} wide
      footer={
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn" onClick={onLeave}>← {t("leaveRoom", L)}</button>
          <div className="flex-1" />
          {room.mode === "free" ? (
            <button type="button" className="btn btn-primary h-12 px-6" onClick={onFly}>✈ {t("takeOff", L)}</button>
          ) : isHost ? (
            <button type="button" className="btn btn-primary h-12 px-6" disabled={!allReady || status !== "open"} style={{ opacity: allReady ? 1 : 0.5 }} onClick={onStart}>
              🏁 {t("startRace", L)}{!allReady ? ` (${others.filter((p) => p.ready).length}/${others.length} ready)` : ""}
            </button>
          ) : (
            <button type="button" className="btn btn-primary h-12 px-6" onClick={() => onReady(!me?.ready)}>
              {me?.ready ? `✓ ${t("ready", L)}` : t("ready", L)}
            </button>
          )}
        </div>
      }>
      <div className="grid gap-4 md:grid-cols-2">
        <div className="grid content-start gap-3">
          <div className="flex items-center gap-2">
            <StatusPill status={status} lang={L} />
            <button type="button" className="btn min-h-0 flex-1 py-2 text-sm" onClick={copy}>🔗 {copied ? t("copied", L) : t("copyLink", L)}</button>
          </div>
          <div>
            <h3 className="field-label mb-1.5 uppercase tracking-wider">{t("players", L)} {room.players.length}/{MAX_PLAYERS}</h3>
            <ul className="grid gap-1.5">
              {room.players.map((p) => (
                <li key={p.slot} className="flex items-center gap-2 rounded-xl px-3 py-2" style={{ background: "var(--panel-2)", outline: p.slot === slot ? "1px solid var(--accent-2)" : undefined }}>
                  <Swatch color={p.color} size={14} />
                  <span className="flex-1 truncate font-semibold">{p.name}{p.guest ? <span className="field-label"> · guest</span> : null}</span>
                  {p.host && <span className="text-xs font-bold" style={{ color: "var(--gold)" }}>★ {t("host", L)}</span>}
                  {room.mode === "race" && !p.host && (
                    <span className="text-xs font-bold" style={{ color: p.ready ? "var(--good)" : "var(--muted)" }}>{p.ready ? `✓ ${t("ready", L)}` : t("notReady", L)}</span>
                  )}
                  <span className="w-12 text-right text-xs tabular-nums" style={{ color: p.ping > 200 ? "var(--warn)" : "var(--muted)" }}>{p.ping ? `${p.ping}ms` : ""}</span>
                </li>
              ))}
            </ul>
          </div>
          {room.mode === "race" && (
            <div className="rounded-xl p-3" style={{ background: "var(--panel-2)" }}>
              <div className="font-bold">{c.name}{c.loop ? ` · ${room.laps} ${t("laps", L).toLowerCase()}` : ""}</div>
              <div className="field-label">{c.blurb}</div>
            </div>
          )}
          <ChatBox lines={chat} onSend={onChat} lang={L} />
        </div>
        {room.mode === "race" && isHost ? (
          <div>
            <h3 className="field-label mb-2 uppercase tracking-wider">{t("course", L)}</h3>
            <CoursePicker settings={settings} course={room.course} laps={room.laps} onChange={(co, l) => onConfig(co, l, room.start, room.isPublic)} />
            <label className="mt-2 flex cursor-pointer items-center gap-3">
              <input type="checkbox" className="h-5 w-5" checked={room.isPublic} onChange={(e) => onConfig(room.course, room.laps, room.start, e.target.checked)} />
              <span className="text-sm font-semibold">List in open rooms</span>
            </label>
          </div>
        ) : (
          <div className="field-label rounded-xl p-4" style={{ background: "var(--panel-2)" }}>
            {room.mode === "race"
              ? "The host picks the course and starts the race when everyone is ready. Fly through every gate in order; crash and you respawn at the last gate."
              : `Everyone spawns ${START_NAMES[room.start].toLowerCase()}. Crashes just bounce you back up. Share the link to invite friends.`}
          </div>
        )}
      </div>
    </ScreenFrame>
  );
}

/** Online race results (podium + table). */
export function NetResults({ settings, results, slot, isHost, courseName, onRematch, onLeave }: {
  settings: Settings; results: RaceResult[]; slot: number; isHost: boolean; courseName: string; onRematch: () => void; onLeave: () => void;
}) {
  const L = settings.language;
  const mine = results.find((r) => r.slot === slot);
  return (
    <ScreenFrame title={`${t("results", L)} · ${courseName}`}
      footer={
        <div className="grid grid-cols-2 gap-2">
          <button type="button" className="btn" onClick={onLeave}>{t("leaveRoom", L)}</button>
          <button type="button" className="btn btn-primary" onClick={onRematch} disabled={!isHost} style={{ opacity: isHost ? 1 : 0.6 }}>
            ↻ {isHost ? t("rematch", L) : "Waiting for host…"}
          </button>
        </div>
      }>
      {mine && (
        <div className="mb-4 text-center">
          <div className="text-5xl font-black">{mine.place ? `${mine.place === 1 ? "🏆 " : ""}P${mine.place}` : t("dnf", L)}</div>
          {mine.timeMs !== null && <div className="font-mono text-2xl font-bold">{formatRaceTime(mine.timeMs)}</div>}
          {mine.best && <div className="mt-2 inline-block rounded-full px-3 py-1 text-sm font-bold" style={{ background: "var(--gold)", color: "#1a1200" }}>{t("newBest", L)}</div>}
        </div>
      )}
      <ol className="grid gap-1.5">
        {results.map((r, i) => (
          <li key={r.slot} className="flex items-center gap-3 rounded-xl px-3 py-2" style={{ background: "var(--panel-2)", outline: r.slot === slot ? "1px solid var(--accent-2)" : undefined }}>
            <span className="w-8 text-lg font-black">{r.place ? (r.place <= 3 ? MEDAL_ICON[(["gold", "silver", "bronze"] as const)[r.place - 1]] : r.place) : i + 1}</span>
            <Swatch color={r.color} size={14} />
            <span className="flex-1 truncate font-semibold">{r.name}</span>
            <span className="font-mono tabular-nums">{r.timeMs !== null ? formatRaceTime(r.timeMs) : `${t("dnf", L)} · ${r.gates} gates`}</span>
          </li>
        ))}
      </ol>
    </ScreenFrame>
  );
}
