"use client";

import { useEffect, useRef } from "react";
import { AIRCRAFT, SKINS, applyMod } from "@/game/aircraft/catalog";
import type { RunSummary, Settings, Stats, WorldThemeId, ViewMode } from "@/game/types";
import { HIMALS } from "@/game/himals/himals";
import { t } from "../i18n";
import { ScreenFrame } from "./common";
import { formatDuration } from "../device";
import { COURSES, type CourseId } from "@/game/race/courses";
import { formatRaceTime } from "../hud/Hud";
import { Medal, medalFor } from "./race";
import { Icon, type IconName } from "./icons";
import { skinBackground } from "./hangar";
import { MODE_META, START_NAME, type MenuMode } from "./meta";
import { RankChip, XpSummary } from "./pilot";
import type { Progress, ProgressResult } from "@/game/progression/progress";

export type { MenuMode };


const MENU_MODES = Object.keys(MODE_META) as MenuMode[];

const hexColor = (n: number) => `#${n.toString(16).padStart(6, "0")}`;

export function MainMenu({ settings, stats, onFly, onMode, onGuide, onHistory, onSettings, onOnline, onBoards, onAccount, onHangar, account, progress, onPilot }: {
  settings: Settings; stats: Stats; onFly: () => void; onMode: (m: MenuMode) => void; onGuide: () => void; onHistory: () => void; onSettings: () => void; onHangar: () => void;
  onOnline: () => void; onBoards: () => void; onAccount: () => void;
  /** Pilot progress, when progression is switched on. */
  progress?: Progress; onPilot?: () => void;
  /** Signed-in name and colour, if any. */
  account: { name: string; color: number; guest: boolean } | null;
}) {
  const L = settings.language;
  const first = !settings.tutorialDone;
  // Enter flies straight away (without parking a focus ring on the button at load)
  const flyRef = useRef(onFly);
  useEffect(() => { flyRef.current = onFly; });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Enter" && (document.activeElement === document.body || !document.activeElement)) { e.preventDefault(); flyRef.current(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const found = stats.himalsDiscovered.length;
  const skin = applyMod(SKINS[settings.skin], settings.paintMods[settings.skin]);
  const tools: Array<[IconName, string, () => void]> = [
    ["rooms", "Rooms", onOnline], ["trophy", L === "ne" ? t("leaderboards", L) : "Rankings", onBoards], ["guide", t("guide", L), onGuide],
    ["history", t("history", L), onHistory], ["settings", t("settings", L), onSettings],
  ];
  return (
    <div className="main-menu absolute inset-0 z-30 safe-t safe-b safe-l safe-r">
      <div className="mm-top">
        {/* a full page load, so the game releases WebGL, audio and its socket */}
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
        <a href="/" className="mm-home" aria-label="Himal Jet home"><Icon name="back" size={16} /> <span className="mm-homelabel">Himal Jet home</span></a>
        <div className="flex min-w-0 items-center gap-2">
        {progress && onPilot && <RankChip progress={progress} onClick={onPilot} />}
        <button type="button" className="mm-chip" onClick={onAccount} aria-label={account ? `Account: ${account.name}` : t("account", L)}>
          {account ? (
            <span className="mm-avatar" style={{ background: hexColor(account.color) }} aria-hidden>{account.name.slice(0, 1).toUpperCase()}</span>
          ) : (
            <span className="mm-avatar" style={{ background: "rgba(255,255,255,0.12)" }} aria-hidden><Icon name="user" size={16} /></span>
          )}
          <span className="min-w-0 text-left leading-tight">
            <span className="block max-w-[10rem] truncate text-sm font-semibold">{account ? account.name : "Sign in"}</span>
            <span className="block text-[0.68rem] text-white/80">{account ? (account.guest ? "Guest pilot" : "Pilot profile") : "Save times online"}</span>
          </span>
        </button>
        </div>
      </div>

      <div className="mm-body mm-enter">
        <div className="mm-brand">
          <div className="flex items-center gap-3">
            <span className="mm-mark" aria-hidden>
              <svg viewBox="0 0 24 24" width="62%" height="62%"><path d="M2 19.5 9 7l3.4 5.6L15 8.5l7 11z" fill="currentColor" /></svg>
            </span>
            <h1 className="mm-word">{L === "ne" ? "हिमाल" : "Himal"} <span>{L === "ne" ? "जेट" : "Jet"}</span></h1>
          </div>
          <p className="mm-tag mt-3 max-w-sm text-[0.95rem] text-white/80">{t("tagline", L)}</p>
        </div>

        <div className="mm-fly">
          <button type="button" className="mm-flybtn" onClick={onFly}>
            <span className="mm-flyicon" aria-hidden><Icon name="play" size={20} /></span>
            <span className="min-w-0">
              <span className="block text-lg font-extrabold leading-tight">{first ? "First flight" : "Fly now"}</span>
              <span className="block truncate text-[0.8rem]">
                {first ? "A short guided take-off from Kathmandu" : `Explore · ${START_NAME[settings.startLocation]} · ${AIRCRAFT[settings.aircraft].name}`}
              </span>
            </span>
            <span className="ui-kbd hidden sm:inline-grid" aria-hidden>Enter</span>
          </button>
        </div>

        <nav className="mm-modes" aria-label="Game modes">
          <div className="ui-cap mb-0.5 text-white/80">Modes</div>
          {MENU_MODES.map((id) => {
            const m = MODE_META[id];
            return (
              <button key={id} type="button" className="mm-mode" style={{ ["--mode" as string]: m.color }} onClick={() => onMode(id)}>
                <span className="mm-modeicon" aria-hidden><Icon name={m.icon} size={19} /></span>
                <span className="min-w-0">
                  <span className="block font-bold leading-tight">{m.label}</span>
                  <span className="mm-modeline block truncate text-[0.78rem] text-[var(--muted)]">{m.line}</span>
                </span>
                <Icon name="chevron" size={16} className="mm-chev" />
              </button>
            );
          })}
        </nav>

        <div className="mm-more">
          <button type="button" className="mm-jet" onClick={onHangar}>
            <span className="mm-swatch" style={{ background: skinBackground(skin) }} aria-hidden />
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-bold leading-tight">{AIRCRAFT[settings.aircraft].name} <span className="font-normal text-[var(--muted)]">· {SKINS[settings.skin].name}</span></span>
              <span className="block text-[0.75rem] text-[var(--muted)]">Hangar: change jet and paint</span>
            </span>
            <Icon name="hangar" size={18} style={{ color: "var(--gold)" }} />
          </button>
          <div className="mm-tools">
            {tools.map(([icon, label, on]) => (
              <button key={icon} type="button" className="mm-tool" onClick={on}>
                <Icon name={icon} size={19} />
                <span className="max-w-full truncate">{label}</span>
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="mm-foot">
        <dl className="mm-stats text-[0.7rem] text-white/65">
          <div className="mm-stat"><dt className="ui-cap text-white/75">{t("best", L)}</dt><dd><b>{stats.highScore.toLocaleString()}</b></dd></div>
          <div className="mm-stat">
            <dt className="ui-cap text-white/75">Himals</dt>
            <dd><b>{found}/{HIMALS.length}</b>
              <span className="mm-segs" aria-hidden>{HIMALS.map((h, i) => <i key={h.id} className={i < found ? "on" : ""} />)}</span>
            </dd>
          </div>
          <div className="mm-stat"><dt className="ui-cap text-white/75">{t("flights", L)}</dt><dd><b>{stats.flights}</b></dd></div>
        </dl>
      </div>
    </div>
  );
}

const THEME_NAMES: Record<WorldThemeId, string> = { morning: "Morning", noon: "Noon", sunset: "Sunset", night: "Night", snowy: "Snow", auto: "Auto" };
const VIEW_NAMES: Record<ViewMode, string> = {
  "chase-near": "Chase (near)", "chase-far": "Chase (far)", cockpit: "Cockpit", wingtip: "Wingtip", topdown: "Top-down", cinematic: "Cinematic", freelook: "Free-look",
};

export function PauseMenu({ settings, onResume, onRestart, onEnd, onSettings, onGuide, onTheme, onView, online = false }: {
  settings: Settings; onResume: () => void; onRestart: () => void; onEnd: () => void; onSettings: () => void; onGuide: () => void;
  onTheme: (id: WorldThemeId) => void; onView: (v: ViewMode) => void; online?: boolean;
}) {
  const L = settings.language;
  return (
    <ScreenFrame title={t("paused", L)} kicker={online ? t("online", L) : undefined}>
      {online && <p className="field-label mb-3">Online play keeps running: your jet flies straight and level until you resume.</p>}
      <div className="grid gap-2">
        <button type="button" className="btn btn-primary h-13 text-base" onClick={onResume}><Icon name="play" size={16} /> {t("resume", L)} <span className="ui-kbd ml-1 hidden sm:inline-grid" aria-hidden>Esc</span></button>
        <div className="grid grid-cols-2 gap-2">
          <button type="button" className="btn" onClick={onSettings}><Icon name="settings" size={18} /> {t("settings", L)}</button>
          <button type="button" className="btn" onClick={onGuide}><Icon name="guide" size={18} /> {t("guide", L)}</button>
          {!online && <button type="button" className="btn" onClick={onRestart}><Icon name="restart" size={18} /> {t("restart", L)}</button>}
          <button type="button" className={`btn ${online ? "col-span-2" : ""}`} onClick={onEnd}><Icon name="stop" size={16} /> {online ? t("leaveRoom", L) : t("endFlight", L)}</button>
        </div>
        <div className="mt-3">
          <div className="ui-cap mb-1.5">{t("theme", L)}</div>
          <div className="flex flex-wrap gap-1.5">
            {(Object.keys(THEME_NAMES) as WorldThemeId[]).map((id) => (
              <button key={id} type="button" className="btn min-h-[40px] px-3 py-1.5 text-sm" aria-pressed={settings.worldTheme === id} onClick={() => onTheme(id)}>
                {THEME_NAMES[id]}
              </button>
            ))}
          </div>
        </div>
        <div className="mt-1">
          <div className="ui-cap mb-1.5">{t("view", L)}</div>
          <div className="flex flex-wrap gap-1.5">
            {(Object.keys(VIEW_NAMES) as ViewMode[]).map((v) => (
              <button key={v} type="button" className="btn min-h-[40px] px-3 py-1.5 text-sm" aria-pressed={settings.view === v} onClick={() => onView(v)}>{VIEW_NAMES[v]}</button>
            ))}
          </div>
        </div>
      </div>
    </ScreenFrame>
  );
}

export function GameOver({ summary, settings, best, onAgain, onReplay, onMenu, canReplay, raceBest, medals, xp }: {
  summary: RunSummary; settings: Settings; best: number; onAgain: () => void; onReplay: () => void; onMenu: () => void; canReplay: boolean;
  /** Solo race: the stored best for this course (after this run) and the medal times. */
  raceBest?: number; medals?: { gold: number; silver: number; bronze: number };
  /** What this flight earned, when progression is switched on. */
  xp?: ProgressResult | null;
}) {
  const L = settings.language;
  const race = summary.race;
  const heading = race ? (race.timeMs !== null ? t("raceFinished", L) : summary.outcome === "crashed" ? t("crashed", L) : t("ended", L)) : null;
  const ft = settings.units.alt === "ft", mph = settings.units.speed === "mph";
  const title = t(summary.outcome === "crashed" ? "crashed" : summary.outcome === "landed" ? "landed" : summary.outcome === "completed" ? "completed" : summary.outcome === "timeup" ? "timeup" : "ended", L);
  const stat = (k: string, v: string) => (
    <div className="rounded-[var(--radius)] border p-3" style={{ background: "var(--panel-2)", borderColor: "var(--border)" }}>
      <div className="ui-cap">{k}</div>
      <div className="ui-num mt-0.5 text-lg font-bold">{v}</div>
    </div>
  );
  return (
    <ScreenFrame title={heading ?? title}
      footer={
        <div className="grid grid-cols-3 gap-2">
          <button type="button" className="btn btn-primary" onClick={onAgain}><Icon name="restart" size={17} /> {race ? t("raceAgain", L) : t("flyAgain", L)}</button>
          <button type="button" className="btn" onClick={onReplay} disabled={!canReplay}><Icon name="eye" size={17} /> {t("watchReplay", L)}</button>
          <button type="button" className="btn" onClick={onMenu}><Icon name="home" size={17} /> {t("mainMenu", L)}</button>
        </div>
      }>
      {race ? (
        <div className="mb-4 text-center">
          <div className="ui-cap">{COURSES[race.course as CourseId]?.name ?? race.course}</div>
          <div className="ui-num mt-1 text-5xl font-black">{race.timeMs !== null ? formatRaceTime(race.timeMs) : t("dnf", L)}</div>
          {race.timeMs !== null && medals && (() => {
            const m = medalFor(race.timeMs, medals);
            return <div className="mt-1 inline-flex items-center gap-1.5 text-lg font-bold">{m ? <><Medal kind={m} size={22} /> {t(m === "gold" ? "medalGold" : m === "silver" ? "medalSilver" : "medalBronze", L)}</> : <><Medal kind="bronze" size={22} /> in {formatRaceTime(medals.bronze * 1000)}</>}</div>;
          })()}
          {summary.newBest ? (
            <div className="mt-2 inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-sm font-bold" style={{ background: "var(--gold)", color: "#1a1200" }}><Icon name="trophy" size={15} /> {t("newBest", L)}</div>
          ) : raceBest !== undefined ? <div className="field-label mt-1">{t("bestTime", L)}: {formatRaceTime(raceBest)}</div> : null}
          <div className="field-label mt-1">{t("gate", L)} {race.gates}/{race.total}</div>
        </div>
      ) : (
      <div className="mb-4 text-center">
        <div className="ui-cap">{t("score", L)}</div>
        <div className="ui-num mt-1 text-5xl font-black">{summary.score.toLocaleString()}</div>
        {summary.newBest ? (
          <div className="mt-2 inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-sm font-bold" style={{ background: "var(--gold)", color: "#1a1200" }}><Icon name="trophy" size={15} /> {t("newBest", L)}</div>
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
      {xp && <XpSummary result={xp} />}
    </ScreenFrame>
  );
}
