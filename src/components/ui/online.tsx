"use client";

import { useEffect, useRef, useState } from "react";
import type { VoiceStatus, VoiceSystem } from "@/game/net/voice";
import type { Settings, StartLocation } from "@/game/types";
import { COURSES, type CourseId } from "@/game/race/courses";
import type { NetStatus } from "@/game/net/client";
import { AIRCRAFT, SKINS } from "@/game/aircraft/catalog";
import { DEFAULT_MISSILES, MAX_PLAYERS, MISSILE_CHOICES, cleanName, crewAllowed, isBattleMode, normalizeRoomCode, type BattleRow, type PlayerInfo, type RaceResult, type RoomInfo, type RoomListing, type RoomMode, type RoomOptions } from "@/game/net/protocol";
import { DOGFIGHT_KILLS, HOSTILE_FORCE } from "@/game/combat/weapons";
import { CHAPTERS, DIFFICULTIES, DIFFICULTY, TEAMS, TEAM_KILLS, chapterFor, type Difficulty } from "@/game/combat/campaign";
import { ARENAS } from "@/game/combat/arena";
import type { WorldId } from "@/game/geo/worlds";
import { startName } from "./meta";
import { t } from "../i18n";
import { ScreenFrame } from "./common";
import { CoursePicker, Medal } from "./race";
import { Icon, type IconName } from "./icons";
import { formatRaceTime } from "../hud/Hud";
import { hex, type Me } from "../net/api";
import { RankInsignia, XpSummary } from "./pilot";
import type { ProgressResult } from "@/game/progression/progress";
import { titleById } from "@/game/progression/cosmetics";

export interface ChatLine { id: number; slot: number; name: string; text: string; color: number; system?: boolean }

const START_NAMES: Record<StartLocation, string> = {
  kathmandu: "Kathmandu runway", lukla: "Lukla runway", "pokhara-air": "Over Pokhara", "everest-air": "Near Everest",
};

const startLabel = (s: StartLocation, world?: WorldId) => (world === "real" ? startName(s, true) : START_NAMES[s]);

/** Address of a room, on the map it flies on. */
export const roomPath = (code: string, world: WorldId) => `/play?flags=${world === "real" ? "" : "-"}realWorld&room=${code}`;

export const MODE_META: Record<RoomMode, { icon: IconName; label: string; blurb: string }> = {
  free: { icon: "explore", label: "Explore", blurb: "Fly together: share a jet, formate on a friend, talk on the radio." },
  race: { icon: "race", label: "Race", blurb: "Gate-to-gate race. Fastest time wins." },
  combat: { icon: "strike", label: "Strike", blurb: `Story missions: squads against waves of ${HOSTILE_FORCE.name} fighters.` },
  dogfight: { icon: "dogfight", label: "Dogfight", blurb: `Pilots against pilots: two teams to ${TEAM_KILLS} kills, or everyone for themselves to ${DOGFIGHT_KILLS}.` },
};
const MODE_ORDER: RoomMode[] = ["free", "race", "combat", "dogfight"];

/** One-line description of a room for listings and headers. */
export function roomLine(r: { world?: WorldId; mode: RoomMode; course: CourseId; start: StartLocation; difficulty: Difficulty; teams: boolean }): string {
  if (r.mode === "race") return COURSES[r.course].name;
  if (r.mode === "combat") { const c = chapterFor(r.start); return `Ch. ${c.n} ${c.title} · ${DIFFICULTY[r.difficulty].label}`; }
  if (r.mode === "dogfight") return `${r.teams ? "Teams" : "Free-for-all"} · ${ARENAS[r.start].name}`;
  return `Explore · ${startLabel(r.start, r.world)}`;
}

function DifficultyPicker({ value, onChange }: { value: Difficulty; onChange: (d: Difficulty) => void }) {
  return (
    <div>
      <div className="grid grid-cols-3 gap-2">
        {DIFFICULTIES.map((d) => (
          <button key={d} type="button" className="btn text-sm" aria-pressed={value === d} onClick={() => onChange(d)}
            style={{ borderColor: value === d ? "var(--accent-2)" : undefined }}>{DIFFICULTY[d].label}</button>
        ))}
      </div>
      <p className="field-label mt-1.5">{DIFFICULTY[value].blurb}</p>
    </div>
  );
}

function ChapterPicker({ value, onChange }: { value: StartLocation; onChange: (s: StartLocation) => void }) {
  return (
    <div className="grid grid-cols-2 gap-2">
      {CHAPTERS.map((c) => (
        <button key={c.start} type="button" className="btn flex-col items-start gap-0 text-left text-sm" aria-pressed={value === c.start} onClick={() => onChange(c.start)}
          style={{ borderColor: value === c.start ? "var(--accent-2)" : undefined }}>
          <span className="font-bold">{c.n}. {c.title}</span>
          <span className="field-label">{c.place} · {c.waves} waves</span>
        </button>
      ))}
    </div>
  );
}

function ArenaPicker({ value, onChange }: { value: StartLocation; onChange: (s: StartLocation) => void }) {
  return (
    <div className="grid grid-cols-2 gap-2">
      {(Object.keys(START_NAMES) as StartLocation[]).map((s) => (
        <button key={s} type="button" className="btn text-sm" aria-pressed={value === s} onClick={() => onChange(s)}
          style={{ borderColor: value === s ? "var(--accent-2)" : undefined }}>{ARENAS[s].name}</button>
      ))}
    </div>
  );
}

function TeamsToggle({ value, onChange }: { value: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="grid grid-cols-2 gap-2">
      <button type="button" className="btn text-sm" aria-pressed={value} onClick={() => onChange(true)} style={{ borderColor: value ? "var(--accent)" : undefined }}>
        <span className="team-name" style={{ ["--team" as string]: TEAMS[0].css }}>{TEAMS[0].name}</span>&nbsp;vs&nbsp;<span className="team-name" style={{ ["--team" as string]: TEAMS[1].css }}>{TEAMS[1].name}</span>
      </button>
      <button type="button" className="btn text-sm" aria-pressed={!value} onClick={() => onChange(false)} style={{ borderColor: !value ? "var(--accent)" : undefined }}>Free-for-all</button>
    </div>
  );
}

/** Missiles per jet (Strike and Dogfight rooms). */
function MissilePicker({ value, onChange }: { value: number; onChange: (n: number) => void }) {
  return (
    <div>
      <div className="grid grid-cols-6 gap-1.5">
        {MISSILE_CHOICES.map((n) => (
          <button key={n} type="button" className="btn px-0 text-sm tabular-nums" aria-pressed={value === n} onClick={() => onChange(n)}
            style={{ borderColor: value === n ? "var(--accent-2)" : undefined }}>{n}</button>
        ))}
      </div>
      <p className="field-label mt-1.5">{value === 0 ? "Guns only: no missiles, pure dogfighting." : `Each jet carries ${value} missile${value === 1 ? "" : "s"}, refilled on respawn.`}</p>
    </div>
  );
}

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
export function OnlineHub({ settings, preview, me, status, rooms, error, busy, onIdentify, onAccount, onQuick, onCreate, onJoin, onRefresh, onBack }: {
  /** Real Nepal: Explore rooms only. */
  preview?: boolean;
  settings: Settings; me: Me | null; status: NetStatus; rooms: RoomListing[]; error: string | null; busy: boolean;
  onIdentify: (name: string) => void; onAccount: () => void; onQuick: (mode: RoomMode) => void;
  onCreate: (mode: RoomMode, o: RoomOptions) => void;
  onJoin: (code: string) => void; onRefresh: () => void; onBack: () => void;
}) {
  const L = settings.language;
  const [name, setName] = useState(() => (typeof localStorage !== "undefined" ? localStorage.getItem("himaljet:nick") ?? "" : ""));
  const [code, setCode] = useState("");
  const [creating, setCreating] = useState(false);
  const [mode, setMode] = useState<RoomMode>(preview ? "free" : "race");
  const [course, setCourse] = useState<CourseId>("phewa");
  const [laps, setLaps] = useState(COURSES.phewa.defaultLaps);
  const [start, setStart] = useState<StartLocation>(preview ? "kathmandu" : "pokhara-air");
  const modes = preview ? MODE_ORDER.slice(0, 1) : MODE_ORDER;
  const [isPublic, setPublic] = useState(true);
  const [difficulty, setDifficulty] = useState<Difficulty>("pilot");
  const [teams, setTeams] = useState(true);
  const [missiles, setMissiles] = useState(DEFAULT_MISSILES);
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
    <ScreenFrame title={t("multiplayer", L)} icon="rooms" onBack={onBack} backLabel={t("back", L)} wide>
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
          <div className={`mb-3 grid gap-2 ${preview ? "" : "grid-cols-2 sm:grid-cols-4"}`}>
            {modes.map((m) => (
              <button key={m} type="button" className="btn flex-col gap-1 py-2" aria-pressed={mode === m} onClick={() => setMode(m)}>
                <Icon name={MODE_META[m].icon} size={20} />
                <span className="text-sm font-bold">{MODE_META[m].label}</span>
              </button>
            ))}
          </div>
          <p className="field-label mb-3">{MODE_META[mode].blurb}</p>
          {mode === "race" ? (
            <CoursePicker settings={settings} course={course} laps={laps} onChange={(c, l) => { setCourse(c); setLaps(l); }} />
          ) : mode === "combat" ? (
            <div className="mb-3 grid gap-3">
              <ChapterPicker value={start} onChange={setStart} />
              <DifficultyPicker value={difficulty} onChange={setDifficulty} />
              <div className="field-label uppercase tracking-wider">Missiles per jet</div>
              <MissilePicker value={missiles} onChange={setMissiles} />
            </div>
          ) : mode === "dogfight" ? (
            <div className="mb-3 grid gap-3">
              <TeamsToggle value={teams} onChange={setTeams} />
              <ArenaPicker value={start} onChange={setStart} />
              <div className="field-label uppercase tracking-wider">Missiles per jet</div>
              <MissilePicker value={missiles} onChange={setMissiles} />
            </div>
          ) : (
            <div className="mb-3 grid grid-cols-2 gap-2">
              {(Object.keys(START_NAMES) as StartLocation[]).map((s) => (
                <button key={s} type="button" className="btn text-sm" aria-pressed={start === s} onClick={() => setStart(s)}
                  style={{ borderColor: start === s ? "var(--accent-2)" : undefined }}>{startLabel(s, preview ? "real" : "classic")}</button>
              ))}
            </div>
          )}
          <label className="my-3 flex cursor-pointer items-center gap-3">
            <input type="checkbox" className="h-5 w-5" checked={isPublic} onChange={(e) => setPublic(e.target.checked)} />
            <span className="text-sm font-semibold">List in open rooms (anyone can join)</span>
          </label>
          <div className="grid grid-cols-2 gap-2">
            <button type="button" className="btn" onClick={() => setCreating(false)}>{t("cancel", L)}</button>
            <button type="button" className="btn btn-primary" disabled={busy} onClick={() => onCreate(mode, { course, laps, start, isPublic, difficulty, teams, missiles })}>{t("createRoom", L)}</button>
          </div>
        </div>
      ) : (
        <div className="grid gap-5 md:grid-cols-2">
          <div className="grid content-start gap-2.5">
            <div className="field-label uppercase tracking-wider">Quick join</div>
            <div className={`grid gap-2 ${preview ? "" : "grid-cols-2"}`}>
              {modes.map((m) => (
                <button key={m} type="button" className={`btn h-12 ${m === "combat" ? "btn-primary" : ""}`} disabled={busy} onClick={() => onQuick(m)}>{MODE_META[m].icon} {MODE_META[m].label}</button>
              ))}
            </div>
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
                        <span className="text-sm">{MODE_META[r.mode].icon} {MODE_META[r.mode].label} · {roomLine(r)}</span>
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
        {lines.length === 0 && <p className="field-label">No messages yet. Say hi.</p>}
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

/** Live voice panel: our mic and who's on which channel (crew, formation, radio). */
export function VoicePanel({ voice, enabled, onToggle, compact = false }: { voice: VoiceSystem | null; enabled: boolean; onToggle?: (on: boolean) => void; compact?: boolean }) {
  const [st, setSt] = useState<VoiceStatus | null>(() => voice?.status ?? null);
  useEffect(() => {
    if (!voice) return;
    return voice.events.on("status", setSt);
  }, [voice]);
  const CH: Record<string, [string, string]> = { crew: ["INTERCOM", "#3ddc84"], formation: ["FORMATION", "#5fb8ff"], radio: ["RADIO", "#ffcc33"] };
  const micText = !st || !enabled ? "Voice off" : st.mic === "ok" ? "Mic on" : st.mic === "asking" ? "Allow the microphone…" : st.mic === "denied" ? "Mic blocked: listening only" : st.mic === "none" ? "No mic: listening only" : "Voice off";
  return (
    <div className={`rounded-xl ${compact ? "p-2" : "p-3"}`} style={{ background: compact ? "rgba(0,0,0,0.35)" : "var(--panel-2)" }}>
      <div className="flex items-center gap-2">
        {onToggle && (
          <button type="button" className="btn min-h-0 px-3 py-1.5 text-sm" aria-pressed={enabled} onClick={() => onToggle(!enabled)}
            style={{ borderColor: enabled ? "var(--good)" : undefined }}><Icon name="mic" size={16} /> {enabled ? "Voice on" : "Join voice"}</button>
        )}
        <span className="field-label flex-1 text-xs">{micText}</span>
        {st?.tx && <span className="rounded px-1.5 text-[10px] font-black" style={{ background: CH[st.tx][1], color: "#000" }}>TX {CH[st.tx][0]}</span>}
        {enabled && st?.mic === "ok" && (
          <span className="relative inline-block h-2 w-12 overflow-hidden rounded bg-black/40" aria-hidden>
            <span className="absolute inset-y-0 left-0 transition-[width] duration-150" style={{ width: `${Math.round(st.level * 100)}%`, background: "var(--good)" }} />
          </span>
        )}
      </div>
      {enabled && st && st.peers.length > 0 && (
        <ul className="mt-2 grid gap-1">
          {st.peers.map((p) => (
            <li key={p.slot} className="flex items-center gap-2 text-xs">
              <span className="inline-block h-2.5 w-2.5 rounded-full transition-all duration-150"
                style={{ background: p.level > 0.08 ? CH[p.channel][1] : "rgba(255,255,255,0.25)", boxShadow: p.level > 0.08 ? `0 0 ${4 + p.level * 10}px ${CH[p.channel][1]}` : "none" }} />
              <Swatch color={p.color} size={10} />
              <span className="flex-1 truncate font-semibold">{p.name}</span>
              <span className="text-[10px] font-black" style={{ color: CH[p.channel][1] }}>{CH[p.channel][0]}</span>
              <span className="w-16 text-right text-[10px]" style={{ color: p.state === "connected" ? "var(--good)" : p.state === "failed" ? "var(--warn)" : "var(--muted)" }}>
                {p.state === "connected" ? "linked" : p.state === "failed" ? "retrying" : "linking…"}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export interface CrewActions {
  onBoard: (owner: number) => void;
  onUnboard: () => void;
  onKick: () => void;
  /** Ask the other crew member to swap seats (pilot ⇄ weapons). */
  onSwap: () => void;
  /** Accept the pending swap request. */
  onAccept: () => void;
}

/** Room lobby: jets and crews, readiness, host settings, voice, invite link and chat. */
export function Lobby({ settings, room, slot, status, chat, crewReq, voice, voiceOn, crew, onVoice, onReady, onConfig, onTeam, onStart, onLeave, onChat, onFly, onHangar }: {
  settings: Settings; room: RoomInfo; slot: number; status: NetStatus; chat: ChatLine[];
  crewReq: { from: number } | null; voice: VoiceSystem | null; voiceOn: boolean; crew: CrewActions; onVoice: (on: boolean) => void;
  onReady: (ready: boolean) => void; onConfig: (o: RoomOptions) => void; onTeam: (team: number) => void;
  onStart: () => void; onLeave: () => void; onChat: (text: string) => void; onFly: () => void; onHangar: () => void;
}) {
  const L = settings.language;
  const [copied, setCopied] = useState(false);
  const me = room.players.find((p) => p.slot === slot);
  const isHost = room.hostSlot === slot;
  const others = room.players.filter((p) => p.slot !== room.hostSlot);
  const allReady = others.every((p) => p.ready);
  const battle = isBattleMode(room.mode);
  const seats = crewAllowed(room.mode) && (room.mode === "free" || room.phase === "lobby" || room.phase === "results");
  const link = typeof location !== "undefined" ? `${location.origin}${room.world === "real" ? roomPath(room.code, room.world) : `/play?room=${room.code}`}` : "";
  const copy = async () => {
    try {
      if (navigator.share && /Mobi|Android/i.test(navigator.userAgent)) await navigator.share({ title: "Himal Jet", url: link });
      else await navigator.clipboard.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch { /* cancelled */ }
  };
  const c = COURSES[room.course];
  const bySlot = new Map(room.players.map((p) => [p.slot, p]));
  const owners = room.players.filter((p) => p.crewOf === null);
  const myJet = me ? me.crewOf ?? me.slot : -1;
  const reqName = crewReq ? bySlot.get(crewReq.from)?.name ?? "Your crew" : "";
  const title = MODE_META[room.mode].label;
  const cfg = (patch: Partial<RoomOptions>) => onConfig({
    course: room.course, laps: room.laps, start: room.start, isPublic: room.isPublic, difficulty: room.difficulty, teams: room.teams, missiles: room.missiles, ...patch,
  });
  const chapter = chapterFor(room.start);
  const teamPlay = room.mode === "dogfight" && room.teams;
  const myTeam = me ? (bySlot.get(myJet)?.team ?? -1) : -1;

  const jetCard = (o: PlayerInfo) => {
    const mate = o.seat2 !== null ? bySlot.get(o.seat2) : undefined;
    const mine = o.slot === myJet;
    const canBoard = seats && !!me && !mine && o.seat2 === null && me.seat2 === null && o.slot !== slot;
    const lead = o.formWith !== null ? bySlot.get(o.formWith) : undefined;
    const roleOf = (p: PlayerInfo) => (crewAllowed(room.mode) && mate ? `${o.flyer === p.slot ? "✈ Pilot" : ""}${o.flyer === p.slot && o.gunner === p.slot ? " · " : ""}${o.gunner === p.slot ? "◎ Weapons" : ""}` : "");
    const line = (p: PlayerInfo, back: boolean) => (
      <div className={`flex items-center gap-2 ${back ? "pl-5" : ""}`}>
        {back && <span className="field-label">↳</span>}
        <Swatch color={p.color} size={back ? 11 : 14} />
        {p.level ? <RankInsignia level={p.level} size={back ? 16 : 20} title={`Level ${p.level} (online, verified)`} /> : null}
        <span className="min-w-0 flex-1 truncate font-semibold">
          {p.name}{p.guest ? <span className="field-label"> · guest</span> : null}
          {p.title && titleById.has(p.title) ? <span className="field-label"> · {titleById.get(p.title)!.name}</span> : null}
          {roleOf(p) && <span className="ml-1.5 text-[11px] font-bold" style={{ color: "var(--accent-2)" }}>{roleOf(p)}</span>}
        </span>
        {p.voice && <span title="On voice" aria-label="On voice" className="text-xs">🎙</span>}
        {p.host && <span className="text-xs font-bold" style={{ color: "var(--gold)" }}>★ {t("host", L)}</span>}
        {room.mode !== "free" && !p.host && (
          <span className="text-xs font-bold" style={{ color: p.ready ? "var(--good)" : "var(--muted)" }}>{p.ready ? `✓ ${t("ready", L)}` : t("notReady", L)}</span>
        )}
        <span className="w-12 text-right text-xs tabular-nums" style={{ color: p.ping > 200 ? "var(--warn)" : "var(--muted)" }}>{p.ping ? `${p.ping}ms` : ""}</span>
      </div>
    );
    return (
      <li key={o.slot} className="grid gap-1 rounded-xl px-3 py-2 transition-[outline-color] duration-300" style={{ background: "var(--panel-2)", outline: mine ? "1px solid var(--accent-2)" : "1px solid transparent" }}>
        {line(o, false)}
        {mate && line(mate, true)}
        <div className="field-label pl-5 text-[11px]">✈ {AIRCRAFT[o.aircraft]?.name ?? "Himal F-7"} · {SKINS[o.skin]?.name ?? "Himal grey"}</div>
        {lead && <div className="field-label pl-5 text-xs">⟶ flying on {lead.name}&apos;s wing{o.formPos ? ` (#${o.formPos})` : ""}</div>}
        {seats && (canBoard || (mine && mate)) && (
          <div className="flex flex-wrap justify-end gap-1.5 pt-0.5">
            {canBoard && <button type="button" className="btn min-h-0 px-2.5 py-1 text-xs" onClick={() => crew.onBoard(o.slot)}>＋ Take back seat</button>}
            {mine && mate && <button type="button" className="btn min-h-0 px-2.5 py-1 text-xs" onClick={crew.onSwap}>⇄ Swap seats</button>}
            {mine && mate && me?.crewOf !== null && <button type="button" className="btn min-h-0 px-2.5 py-1 text-xs" onClick={crew.onUnboard}>Leave seat</button>}
            {mine && mate && me?.crewOf === null && <button type="button" className="btn min-h-0 px-2.5 py-1 text-xs" onClick={crew.onKick}>Remove {mate.name}</button>}
          </div>
        )}
      </li>
    );
  };

  return (
    <ScreenFrame title={`${title} · ${room.code}`} icon={MODE_META[room.mode].icon} wide
      footer={
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn" onClick={onLeave}>← {t("leaveRoom", L)}</button>
          <div className="flex-1" />
          {room.mode === "free" ? (
            <button type="button" className="btn btn-primary h-12 px-6" onClick={onFly}><Icon name="play" size={15} /> {me?.crewOf !== null ? "Climb aboard" : t("takeOff", L)}</button>
          ) : isHost ? (
            <button type="button" className="btn btn-primary h-12 px-6" disabled={!allReady || status !== "open"} style={{ opacity: allReady ? 1 : 0.5 }} onClick={onStart}>
              <Icon name="play" size={15} /> {battle ? `Start ${room.mode === "combat" ? (others.length ? "mission" : "solo mission") : "dogfight"}` : t("startRace", L)}{!allReady ? ` (${others.filter((p) => p.ready).length}/${others.length} ready)` : ""}
            </button>
          ) : (
            <button type="button" className="btn btn-primary h-12 px-6" onClick={() => onReady(!me?.ready)}>
              {me?.ready ? `✓ ${t("ready", L)}` : t("ready", L)}
            </button>
          )}
        </div>
      }>
      {crewReq && (
        <div className="screen-enter mb-3 flex flex-wrap items-center gap-2 rounded-xl border px-3 py-2 text-sm" style={{ borderColor: "var(--gold)" }}>
          <span className="flex-1"><b>{reqName}</b> wants to swap seats with you.</span>
          <button type="button" className="btn btn-primary min-h-0 px-3 py-1.5 text-sm" onClick={crew.onAccept}>Accept</button>
        </div>
      )}
      <div className="grid gap-4 md:grid-cols-2">
        <div className="grid content-start gap-3">
          <div className="flex items-center gap-2">
            <StatusPill status={status} lang={L} />
            <button type="button" className="btn min-h-0 flex-1 py-2 text-sm" onClick={copy}><Icon name="link" size={16} /> {copied ? t("copied", L) : t("copyLink", L)}</button>
          </div>
          {me?.crewOf === null && (
            <button type="button" className="btn min-h-0 justify-between py-2 text-sm" onClick={onHangar}>
              <span className="inline-flex items-center gap-2"><Icon name="hangar" size={16} /> {AIRCRAFT[settings.aircraft].name} · {SKINS[settings.skin].name}</span><span className="font-bold" style={{ color: "var(--accent-2)" }}>Hangar →</span>
            </button>
          )}
          <div>
            <h3 className="field-label mb-1.5 uppercase tracking-wider">
              {crewAllowed(room.mode) ? `Jets ${owners.length} · ${t("players", L).toLowerCase()} ${room.players.length}/${MAX_PLAYERS}` : `${t("players", L)} ${room.players.length}/${MAX_PLAYERS}`}
            </h3>
            {teamPlay ? (
              <div className="grid gap-2.5">
                {[0, 1].map((tm) => (
                  <div key={tm} className="rounded-xl p-2" style={{ boxShadow: `inset 0 0 0 1px ${TEAMS[tm].css}55`, background: `${TEAMS[tm].css}0d` }}>
                    <div className="mb-1.5 flex items-center justify-between px-1">
                      <span className="text-sm font-black" style={{ color: TEAMS[tm].css }}>{TEAMS[tm].name}</span>
                      {me?.crewOf === null && myTeam !== tm && room.phase !== "battle" && room.phase !== "countdown" && (
                        <button type="button" className="btn min-h-0 px-2.5 py-1 text-xs" onClick={() => onTeam(tm)}>Join</button>
                      )}
                    </div>
                    <ul className="grid gap-1.5">{owners.filter((o) => o.team === tm).map(jetCard)}</ul>
                  </div>
                ))}
              </div>
            ) : (
              <ul className="grid gap-1.5">{owners.map(jetCard)}</ul>
            )}
          </div>
          <VoicePanel voice={voice} enabled={voiceOn} onToggle={onVoice} />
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
            <CoursePicker settings={settings} course={room.course} laps={room.laps} onChange={(co, l) => cfg({ course: co, laps: l })} />
            <label className="mt-2 flex cursor-pointer items-center gap-3">
              <input type="checkbox" className="h-5 w-5" checked={room.isPublic} onChange={(e) => cfg({ isPublic: e.target.checked })} />
              <span className="text-sm font-semibold">List in open rooms</span>
            </label>
          </div>
        ) : (
          <div className="grid content-start gap-3">
            {room.mode === "combat" && (
              <div className="rounded-xl p-4" style={{ background: "var(--panel-2)" }}>
                <div className="field-label uppercase tracking-wider">Briefing · Chapter {chapter.n} · {DIFFICULTY[room.difficulty].label}</div>
                <div className="mt-1 text-lg font-black">{chapter.title}</div>
                <p className="mt-1 text-sm leading-relaxed">{chapter.briefing}</p>
              </div>
            )}
            {room.mode === "combat" && isHost && (
              <div className="grid gap-3">
                <h3 className="field-label uppercase tracking-wider">Chapter</h3>
                <ChapterPicker value={room.start} onChange={(st) => cfg({ start: st })} />
                <h3 className="field-label uppercase tracking-wider">Difficulty</h3>
                <DifficultyPicker value={room.difficulty} onChange={(d) => cfg({ difficulty: d })} />
                <h3 className="field-label uppercase tracking-wider">Missiles per jet</h3>
                <MissilePicker value={room.missiles} onChange={(n) => cfg({ missiles: n })} />
              </div>
            )}
            {room.mode === "dogfight" && isHost && (
              <div className="grid gap-3">
                <h3 className="field-label uppercase tracking-wider">Format</h3>
                <TeamsToggle value={room.teams} onChange={(v) => cfg({ teams: v })} />
                <h3 className="field-label uppercase tracking-wider">Arena</h3>
                <ArenaPicker value={room.start} onChange={(st) => cfg({ start: st })} />
                <h3 className="field-label uppercase tracking-wider">Missiles per jet</h3>
                <MissilePicker value={room.missiles} onChange={(n) => cfg({ missiles: n })} />
              </div>
            )}
            <div className="field-label rounded-xl p-4 leading-relaxed" style={{ background: "var(--panel-2)" }}>
              {room.mode === "race" ? (
                "The host picks the course and starts the race when everyone is ready. Fly through every gate in order; crash and you respawn at the last gate."
              ) : room.mode === "free" ? (
                <>Everyone spawns {startLabel(room.start, room.world).toLowerCase()}. Take a friend&apos;s back seat to fly as a crew, or press <b>L</b> in flight to formate on the nearest jet: the autopilot flies you onto their wing and holds it (move the stick hard to break away). Voice: the crew hears each other on the intercom, formations share an open channel, and <b>V</b> keys the radio to everyone.</>
              ) : room.mode === "combat" ? (
                <>{chapter.waves} waves of <b>{HOSTILE_FORCE.name}</b> fighters over the {ARENAS[room.start].name}, and the <b>{chapter.leader}</b> in the last. Enemies show <b style={{ color: "#ff4a3d" }}>red</b> on the minimap and the HUD; friends <b style={{ color: "#5fb8ff" }}>blue</b>. The nearest target locks by itself: keep it near the nose until LOCK, then fire (<b>K</b>). The gun (<b>J</b>) hits where the small circle sits. Flares <b>X</b>. Two to a jet: the back seat runs the weapons, and <b>Y</b> swaps seats.</>
              ) : teamPlay ? (
                <><b className="team-name" style={{ ["--team" as string]: TEAMS[0].css }}>{TEAMS[0].name}</b> against <b className="team-name" style={{ ["--team" as string]: TEAMS[1].css }}>{TEAMS[1].name}</b> over the {ARENAS[room.start].name}: first team to {TEAM_KILLS} kills wins. Teammates are blue and can&apos;t be hit. Lock <b>R</b>, missiles <b>K</b>, gun <b>J</b>, flares <b>X</b>.</>
              ) : (
                <>Free-for-all over the {ARENAS[room.start].name}: first jet to {DOGFIGHT_KILLS} kills wins. Lock with <b>R</b>, missiles <b>K</b>, gun <b>J</b>, flares <b>X</b>. Crews share the kills.</>
              )}
            </div>
          </div>
        )}
      </div>
    </ScreenFrame>
  );
}

/** Battle results: mission outcome (co-op) or the dogfight table. */
export function BattleResults({ settings, results, victory, mode, waves, start, difficulty, winnerTeam, teamKills, slot, isHost, onRematch, onLeave, xp }: {
  settings: Settings; results: BattleRow[]; victory: boolean; mode: RoomMode; waves: number; start: StartLocation; difficulty: Difficulty;
  winnerTeam: number | null; teamKills: [number, number] | null; slot: number; isHost: boolean;
  onRematch: () => void; onLeave: () => void;
  /** What this battle earned (progression on). */
  xp?: ProgressResult | null;
}) {
  const L = settings.language;
  const coop = mode === "combat";
  const chapter = chapterFor(start);
  const sorted = [...results].sort((a, b) => b.score - a.score || b.kills - a.kills || a.deaths - b.deaths);
  const mine = sorted.find((r) => r.slot === slot);
  const winner = sorted[0];
  const headline = coop ? (victory ? "MISSION SUCCESS" : "MISSION FAILED")
    : teamKills ? (winnerTeam === null ? "DRAW" : mine?.team === winnerTeam ? "VICTORY" : `${TEAMS[winnerTeam].name.toUpperCase()} WINS`)
    : winner ? (winner.slot === slot || winner.jet === mine?.jet ? "VICTORY" : `${winner.name.toUpperCase()} WINS`) : "DOGFIGHT OVER";
  return (
    <ScreenFrame title={`${t("results", L)} · ${MODE_META[mode].label}`}
      footer={
        <div className="grid grid-cols-2 gap-2">
          <button type="button" className="btn" onClick={onLeave}>{t("leaveRoom", L)}</button>
          <button type="button" className="btn btn-primary" onClick={onRematch} disabled={!isHost} style={{ opacity: isHost ? 1 : 0.6 }}>
            ↻ {isHost ? t("rematch", L) : "Waiting for host…"}
          </button>
        </div>
      }>
      <div className="mb-4 text-center">
        <div className="screen-enter text-4xl font-black tracking-wider sm:text-5xl" style={{ color: coop ? (victory ? "var(--good)" : "var(--warn)") : "var(--gold)" }}>{headline}</div>
        {coop && (
          <div className="field-label mt-1">
            Chapter {chapter.n}: {chapter.title} · {DIFFICULTY[difficulty].label}.{" "}
            {victory ? `All ${chapter.waves} waves destroyed${chapter.n < 4 ? ". The next chapter is open." : ". The Himalaya are free!"}` : `Held out to wave ${Math.max(1, waves)} of ${chapter.waves}.`}
          </div>
        )}
        {teamKills && (
          <div className="mt-2 text-2xl font-black tabular-nums">
            <span className="team-name" style={{ ["--team" as string]: TEAMS[0].css }}>{TEAMS[0].name} {teamKills[0]}</span> <span className="field-label">–</span> <span className="team-name" style={{ ["--team" as string]: TEAMS[1].css }}>{teamKills[1]} {TEAMS[1].name}</span>
          </div>
        )}
        {mine && <div className="mt-2 text-lg font-bold">{mine.kills} kills · {mine.deaths} losses · {mine.score.toLocaleString()} pts</div>}
      </div>
      <ol className="grid gap-1.5">
        {sorted.map((r, i) => (
          <li key={r.slot} className="flex items-center gap-3 rounded-xl px-3 py-2" style={{ background: "var(--panel-2)", outline: r.slot === slot ? "1px solid var(--accent-2)" : undefined }}>
            <span className="w-8 text-lg font-black">{i < 3 ? <Medal kind={(["gold", "silver", "bronze"] as const)[i]} size={20} /> : i + 1}</span>
            <Swatch color={r.team >= 0 ? TEAMS[r.team].color : r.color} size={14} />
            <span className="flex-1 truncate font-semibold">{r.name}{r.jet !== r.slot ? <span className="field-label"> · crew</span> : null}</span>
            <span className="w-24 text-right font-mono text-sm tabular-nums">{r.kills}K / {r.deaths}D</span>
            <span className="w-16 text-right font-mono font-bold tabular-nums">{r.score}</span>
          </li>
        ))}
      </ol>
      {xp && <XpSummary result={xp} />}
    </ScreenFrame>
  );
}

/** Online race results (podium + table). */
export function NetResults({ settings, results, slot, isHost, courseName, onRematch, onLeave, xp }: {
  settings: Settings; results: RaceResult[]; slot: number; isHost: boolean; courseName: string; onRematch: () => void; onLeave: () => void;
  /** What this race earned (progression on). */
  xp?: ProgressResult | null;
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
            <span className="w-8 text-lg font-black">{r.place ? (r.place <= 3 ? <Medal kind={(["gold", "silver", "bronze"] as const)[r.place - 1]} size={20} /> : r.place) : i + 1}</span>
            <Swatch color={r.color} size={14} />
            <span className="flex-1 truncate font-semibold">{r.name}</span>
            <span className="font-mono tabular-nums">{r.timeMs !== null ? formatRaceTime(r.timeMs) : `${t("dnf", L)} · ${r.gates} gates`}</span>
          </li>
        ))}
      </ol>
      {xp && <XpSummary result={xp} />}
    </ScreenFrame>
  );
}
