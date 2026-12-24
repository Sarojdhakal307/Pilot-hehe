"use client";

import { useState } from "react";
import type { GameMode, RunSummary, Settings, StartLocation, Stats, WorldThemeId, ViewMode } from "@/game/types";
import { HIMALS } from "@/game/himals/himals";
import { t } from "../i18n";
import { ScreenFrame } from "./common";
import { formatDuration } from "../device";
import { COURSES, type CourseId } from "@/game/race/courses";
import { formatRaceTime } from "../hud/Hud";
import { MEDAL_ICON, medalFor } from "./race";

export function MainMenu({ settings, stats, onPlay, onFree, onMissions, onGuide, onHistory, onSettings, onRace, onOnline, onBoards, onAccount, account }: {
  settings: Settings; stats: Stats; onPlay: () => void; onFree: () => void; onMissions: () => void; onGuide: () => void; onHistory: () => void; onSettings: () => void;
  onRace: () => void; onOnline: () => void; onBoards: () => void; onAccount: () => void;
  /** Signed-in name and colour, if any. */
  account: { name: string; color: number; guest: boolean } | null;
}) {
  const L = settings.language;
  return (
    <div className="main-menu absolute inset-0 z-30 flex flex-col justify-between safe-t safe-b safe-l safe-r" style={{ background: "linear-gradient(90deg, rgba(5,10,28,0.82) 0%, rgba(5,10,28,0.45) 45%, transparent 75%)" }}>
      <div className="menu-body screen-enter flex flex-1 flex-col justify-center gap-6 px-4 sm:px-10">
        <div>
          <div className="mb-2 flex items-center gap-2">
            <span className="inline-block h-1.5 w-10 rounded" style={{ background: "#dc143c" }} />
            <span className="inline-block h-1.5 w-6 rounded" style={{ background: "#2f6fe0" }} />
          </div>
          <h1 className="text-5xl font-black tracking-tight text-white drop-shadow-lg sm:text-7xl">
            {L === "ne" ? "हिमाल" : "Himal"} <span style={{ color: "#ff3355" }}>{L === "ne" ? "जेट" : "Jet"}</span>
          </h1>
          <p className="mt-2 max-w-md text-base text-white/85 drop-shadow sm:text-lg">{t("tagline", L)}</p>
        </div>
        <nav className="flex max-w-sm flex-col gap-2.5 whitespace-nowrap" aria-label="Main menu">
          <div className="grid grid-cols-2 gap-2.5">
            <button type="button" className="btn btn-primary h-14 text-lg" onClick={onPlay}>✈ {t("play", L)}</button>
            <button type="button" className="btn btn-primary h-14 text-lg" style={{ background: "var(--accent-2)" }} onClick={onOnline}>👥 {t("multiplayer", L)}</button>
          </div>
          <div className="menu-grid grid grid-cols-2 gap-2.5">
            <button type="button" className="btn" onClick={onRace}>🏁 {t("race", L)}</button>
            <button type="button" className="btn" onClick={onFree}>{t("freeFlight", L)}</button>
            <button type="button" className="btn" onClick={onMissions}>{t("missions", L)}</button>
            <button type="button" className="btn" onClick={onBoards}>🏆 {t("leaderboards", L)}</button>
            <button type="button" className="btn" onClick={onGuide}>{t("guide", L)}</button>
            <button type="button" className="btn" onClick={onHistory}>{t("history", L)}</button>
            <button type="button" className="btn" onClick={onSettings}>⚙ {t("settings", L)}</button>
            <button type="button" className="btn truncate" onClick={onAccount}>
              {account ? <><span className="inline-block h-3 w-3 shrink-0 rounded-full" style={{ background: `#${account.color.toString(16).padStart(6, "0")}` }} /> <span className="truncate">{account.name}</span></> : <>👤 {t("account", L)}</>}
            </button>
          </div>
        </nav>
      </div>
      <div className="flex flex-wrap gap-x-6 gap-y-1 px-4 pb-2 text-sm text-white/75 sm:px-10">
        <span>{t("best", L)}: <b className="text-white">{stats.highScore.toLocaleString()}</b></span>
        <span>{t("discovered", L)}: <b className="text-white">{stats.himalsDiscovered.length}/{HIMALS.length}</b></span>
        <span>{t("flights", L)}: <b className="text-white">{stats.flights}</b></span>
        {/* a full page load, so the game releases WebGL, audio and its socket */}
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
        <a href="/" className="ml-auto underline-offset-4 hover:text-white hover:underline">← Himal Jet home</a>
      </div>
    </div>
  );
}

const MODES: Array<[GameMode, "modeMission" | "modeScore" | "modeFree", "modeMissionDesc" | "modeScoreDesc" | "modeFreeDesc"]> = [
  ["score", "modeScore", "modeScoreDesc"],
  ["mission", "modeMission", "modeMissionDesc"],
  ["free", "modeFree", "modeFreeDesc"],
];
const STARTS: Array<[StartLocation, "startKathmandu" | "startLukla" | "startPokhara" | "startEverest"]> = [
  ["kathmandu", "startKathmandu"], ["lukla", "startLukla"], ["pokhara-air", "startPokhara"], ["everest-air", "startEverest"],
];

export function ModeSelect({ settings, initialMode, stats, onBack, onStart, onStartChange }: {
  settings: Settings; initialMode: GameMode; stats: Stats; onBack: () => void;
  onStart: (mode: GameMode, start: StartLocation, tutorial: boolean) => void; onStartChange: (s: StartLocation) => void;
}) {
  const L = settings.language;
  const [mode, setMode] = useState<GameMode>(initialMode);
  const [tutorial, setTutorial] = useState(!settings.tutorialDone);
  const start = settings.startLocation;
  return (
    <ScreenFrame title={t("takeOff", L)} onBack={onBack} backLabel={t("back", L)}
      footer={<button type="button" className="btn btn-primary h-14 w-full text-lg" onClick={() => onStart(tutorial ? "free" : mode, tutorial ? "kathmandu" : start, tutorial)}>✈ {t("takeOff", L)}</button>}>
      <h3 className="field-label mb-2 uppercase tracking-wider">{t("mode", L)}</h3>
      <div className="mb-5 grid gap-2">
        {MODES.map(([m, label, desc]) => (
          <button key={m} type="button" onClick={() => setMode(m)} aria-pressed={mode === m}
            className="rounded-xl border p-3 text-left transition-colors"
            style={{ borderColor: mode === m ? "var(--accent)" : "var(--border)", background: mode === m ? "color-mix(in srgb, var(--accent) 14%, transparent)" : "var(--panel-2)" }}>
            <div className="font-bold">{t(label, L)}</div>
            <div className="field-label">{t(desc, L)}</div>
            {m === "mission" && <div className="mt-1 text-xs" style={{ color: "var(--gold)" }}>{t("discovered", L)}: {stats.himalsDiscovered.length}/{HIMALS.length}</div>}
          </button>
        ))}
      </div>
      <h3 className="field-label mb-2 uppercase tracking-wider">{t("start", L)}</h3>
      <div className="mb-5 grid grid-cols-2 gap-2">
        {STARTS.map(([s, label]) => (
          <button key={s} type="button" onClick={() => onStartChange(s)} aria-pressed={start === s}
            className="rounded-xl border p-3 text-left text-sm font-semibold"
            style={{ borderColor: start === s ? "var(--accent-2)" : "var(--border)", background: start === s ? "color-mix(in srgb, var(--accent-2) 16%, transparent)" : "var(--panel-2)" }}>
            {s.endsWith("air") ? "☁ " : "🛫 "}{t(label, L)}
          </button>
        ))}
      </div>
      <label className="flex cursor-pointer items-center gap-3 rounded-xl border p-3" style={{ borderColor: "var(--border)" }}>
        <input type="checkbox" className="h-5 w-5 accent-[var(--accent)]" checked={tutorial} onChange={(e) => setTutorial(e.target.checked)} />
        <span className="text-sm font-semibold">{t("tutorialOffer", L)}</span>
      </label>
    </ScreenFrame>
  );
}

const THEME_ICONS: Record<WorldThemeId, string> = { morning: "🌅", noon: "☀", sunset: "🌇", night: "🌙", snowy: "❄", auto: "🔄" };
const VIEW_NAMES: Record<ViewMode, string> = {
  "chase-near": "Chase (near)", "chase-far": "Chase (far)", cockpit: "Cockpit", wingtip: "Wingtip", topdown: "Top-down", cinematic: "Cinematic", freelook: "Free-look",
};

export function PauseMenu({ settings, onResume, onRestart, onEnd, onSettings, onGuide, onTheme, onView, online = false }: {
  settings: Settings; onResume: () => void; onRestart: () => void; onEnd: () => void; onSettings: () => void; onGuide: () => void;
  onTheme: (id: WorldThemeId) => void; onView: (v: ViewMode) => void; online?: boolean;
}) {
  const L = settings.language;
  return (
    <ScreenFrame title={online ? `${t("paused", L)} · ${t("online", L)}` : t("paused", L)}>
      {online && <p className="field-label mb-3">Online play keeps running: your jet flies straight and level until you resume.</p>}
      <div className="grid gap-2.5">
        <button type="button" className="btn btn-primary h-14 text-lg" onClick={onResume}>▶ {t("resume", L)}</button>
        <div className="grid grid-cols-2 gap-2.5">
          <button type="button" className="btn" onClick={onSettings}>⚙ {t("settings", L)}</button>
          <button type="button" className="btn" onClick={onGuide}>? {t("guide", L)}</button>
          {!online && <button type="button" className="btn" onClick={onRestart}>↻ {t("restart", L)}</button>}
          <button type="button" className={`btn ${online ? "col-span-2" : ""}`} onClick={onEnd}>■ {online ? t("leaveRoom", L) : t("endFlight", L)}</button>
        </div>
        <div className="mt-2">
          <div className="field-label mb-1.5">{t("theme", L)}</div>
          <div className="flex flex-wrap gap-1.5">
            {(Object.keys(THEME_ICONS) as WorldThemeId[]).map((id) => (
              <button key={id} type="button" className="btn min-h-0 px-3 py-2 text-sm capitalize" aria-pressed={settings.worldTheme === id}
                style={{ borderColor: settings.worldTheme === id ? "var(--accent)" : undefined }} onClick={() => onTheme(id)}>
                {THEME_ICONS[id]} {id}
              </button>
            ))}
          </div>
        </div>
        <div>
          <div className="field-label mb-1.5">{t("view", L)}</div>
          <div className="flex flex-wrap gap-1.5">
            {(Object.keys(VIEW_NAMES) as ViewMode[]).map((v) => (
              <button key={v} type="button" className="btn min-h-0 px-3 py-2 text-sm" aria-pressed={settings.view === v}
                style={{ borderColor: settings.view === v ? "var(--accent)" : undefined }} onClick={() => onView(v)}>{VIEW_NAMES[v]}</button>
            ))}
          </div>
        </div>
      </div>
    </ScreenFrame>
  );
}

export function GameOver({ summary, settings, best, onAgain, onReplay, onMenu, canReplay, raceBest, medals }: {
  summary: RunSummary; settings: Settings; best: number; onAgain: () => void; onReplay: () => void; onMenu: () => void; canReplay: boolean;
  /** Solo race: the stored best for this course (after this run) and the medal times. */
  raceBest?: number; medals?: { gold: number; silver: number; bronze: number };
}) {
  const L = settings.language;
  const race = summary.race;
  const heading = race ? (race.timeMs !== null ? t("raceFinished", L) : summary.outcome === "crashed" ? t("crashed", L) : t("ended", L)) : null;
  const ft = settings.units.alt === "ft", mph = settings.units.speed === "mph";
  const title = t(summary.outcome === "crashed" ? "crashed" : summary.outcome === "landed" ? "landed" : summary.outcome === "completed" ? "completed" : summary.outcome === "timeup" ? "timeup" : "ended", L);
  const stat = (k: string, v: string) => (
    <div className="rounded-xl p-3" style={{ background: "var(--panel-2)" }}>
      <div className="field-label">{k}</div>
      <div className="text-lg font-bold tabular-nums">{v}</div>
    </div>
  );
  return (
    <ScreenFrame title={heading ?? title}
      footer={
        <div className="grid grid-cols-3 gap-2">
          <button type="button" className="btn btn-primary" onClick={onAgain}>↻ {race ? t("raceAgain", L) : t("flyAgain", L)}</button>
          <button type="button" className="btn" onClick={onReplay} disabled={!canReplay} style={{ opacity: canReplay ? 1 : 0.4 }}>▶ {t("watchReplay", L)}</button>
          <button type="button" className="btn" onClick={onMenu}>{t("mainMenu", L)}</button>
        </div>
      }>
      {race ? (
        <div className="mb-4 text-center">
          <div className="field-label uppercase tracking-widest">{COURSES[race.course as CourseId]?.name ?? race.course}</div>
          <div className="font-mono text-5xl font-black tabular-nums">{race.timeMs !== null ? formatRaceTime(race.timeMs) : t("dnf", L)}</div>
          {race.timeMs !== null && medals && (() => {
            const m = medalFor(race.timeMs, medals);
            return <div className="mt-1 text-lg font-bold">{m ? `${MEDAL_ICON[m]} ${t(m === "gold" ? "medalGold" : m === "silver" ? "medalSilver" : "medalBronze", L)}` : `${MEDAL_ICON.bronze} in ${formatRaceTime(medals.bronze * 1000)}`}</div>;
          })()}
          {summary.newBest ? (
            <div className="mt-2 inline-block rounded-full px-3 py-1 text-sm font-bold" style={{ background: "var(--gold)", color: "#1a1200" }}>🏆 {t("newBest", L)}</div>
          ) : raceBest !== undefined ? <div className="field-label mt-1">{t("bestTime", L)}: {formatRaceTime(raceBest)}</div> : null}
          <div className="field-label mt-1">{t("gate", L)} {race.gates}/{race.total}</div>
        </div>
      ) : (
      <div className="mb-4 text-center">
        <div className="field-label uppercase tracking-widest">{t("score", L)}</div>
        <div className="text-5xl font-black tabular-nums">{summary.score.toLocaleString()}</div>
        {summary.newBest ? (
          <div className="mt-2 inline-block rounded-full px-3 py-1 text-sm font-bold" style={{ background: "var(--gold)", color: "#1a1200" }}>🏆 {t("newBest", L)}</div>
        ) : (
          <div className="field-label mt-1">{t("best", L)}: {best.toLocaleString()}{summary.mode === "free" ? " · Free Flight is unranked" : ""}</div>
        )}
      </div>
      )}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {stat(t("duration", L), formatDuration(summary.duration))}
        {stat(t("maxSpeed", L), mph ? `${Math.round(summary.maxSpeed * 0.621)} mph` : `${summary.maxSpeed} km/h`)}
        {stat(t("lowest", L), ft ? `${Math.round(summary.minAgl * 3.281)} ft` : `${summary.minAgl} m`)}
        {stat(t("highest", L), ft ? `${Math.round(summary.maxAgl * 3.281).toLocaleString()} ft` : `${summary.maxAgl.toLocaleString()} m`)}
        {!race && stat(t("visited", L), `${summary.himals.length}/${HIMALS.length}`)}
        {stat(t("mode", L), summary.mode === "mission" ? "Mission" : summary.mode === "score" ? "Score Attack" : summary.mode === "race" ? t("modeRace", L) : "Free Flight")}
      </div>
      {summary.himals.length > 0 && (
        <p className="field-label mt-3">{summary.himals.map((id) => HIMALS.find((h) => h.id === id)?.name).join(" · ")}</p>
      )}
    </ScreenFrame>
  );
}
