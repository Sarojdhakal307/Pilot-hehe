"use client";

import { useEffect, useRef } from "react";
import { AIRCRAFT, SKINS, applyMod, chosenAircraft } from "@/game/aircraft/catalog";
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
import { LandingResults } from "./landing";
import { ChallengeResults, anyChallenge } from "./challenge";
import { CHALLENGES, variantOf, type ChallengeDifficulty, type ChallengeKind } from "@/game/challenge/defs";
import { APPROACHES, DIFFICULTY, type ApproachId, type LandingDifficulty } from "@/game/landing/landing";
import { recordsBroken, type BrokenRecord, type Progress, type ProgressResult } from "@/game/progression/progress";

export type { MenuMode };


// modes still behind a feature flag stay off the menu until they are finished
const menuModes = () => (Object.keys(MODE_META) as MenuMode[]).filter((m) => m !== "challenges" || anyChallenge());

/** Leaves the Real Nepal preview (and forgets it in this browser). */
export const CLASSIC_URL = "/play?flags=-realWorld";

const hexColor = (n: number) => `#${n.toString(16).padStart(6, "0")}`;

export function MainMenu({ settings, stats, onFly, onMode, onGuide, onHistory, onSettings, onOnline, onBoards, onAccount, onHangar, account, progress, onPilot, preview }: {
  settings: Settings; stats: Stats; onFly: () => void; onMode: (m: MenuMode) => void; onGuide: () => void; onHistory: () => void; onSettings: () => void; onHangar: () => void;
  onOnline: () => void; onBoards: () => void; onAccount: () => void;
  /** Pilot progress, when progression is switched on. */
  progress?: Progress; onPilot?: () => void;
  /** The true-scale preview: Explore only, alone or in rooms; no rankings. */
  preview?: boolean;
  /** Signed-in name and colour, if any. */
  account: { name: string; color: number; guest: boolean } | null;
}) {
  const L = settings.language;
  const first = !settings.tutorialDone && !preview;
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
  const online: Array<[IconName, string, () => void]> = [["rooms", "Rooms", onOnline], ["trophy", L === "ne" ? t("leaderboards", L) : "Rankings", onBoards]];
  const tools: Array<[IconName, string, () => void]> = [
    ...(preview ? online.slice(0, 1) : online), ["guide", t("guide", L), onGuide],
    ["history", t("history", L), onHistory], ["settings", t("settings", L), onSettings],
  ];
  const plane = AIRCRAFT[chosenAircraft(settings, preview ? "real" : "classic")].name;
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
          {preview && (
            <p className="mt-2 max-w-sm text-sm text-white/80">
              Real Nepal preview: the whole country at true distances. Flights here aren&apos;t saved.{" "}
              {/* a full page load: the other world needs a fresh engine */}
              <a href={CLASSIC_URL} className="underline">Back to the classic world</a>
            </p>
          )}
        </div>

        <div className="mm-fly">
          <button type="button" className="mm-flybtn" onClick={onFly}>
            <span className="mm-flyicon" aria-hidden><Icon name="play" size={20} /></span>
            <span className="min-w-0">
              <span className="block text-lg font-extrabold leading-tight">{first ? "First flight" : "Fly now"}</span>
              <span className="block truncate text-[0.8rem]">
                {first ? "A short guided take-off from Kathmandu" : `Explore · ${START_NAME[preview ? settings.realStart : settings.startLocation]} · ${plane}`}
              </span>
            </span>
            <span className="ui-kbd hidden sm:inline-grid" aria-hidden>Enter</span>
          </button>
        </div>

        <nav className="mm-modes" style={preview ? { alignContent: "center" } : undefined} aria-label="Game modes">
          <div className="ui-cap mb-0.5 text-white/80">Modes</div>
          {(preview ? (["explore"] as MenuMode[]) : menuModes()).map((id) => {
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
              <span className="block text-sm font-bold leading-tight">{plane} <span className="font-normal text-[var(--muted)]">· {SKINS[settings.skin].name}</span></span>
              <span className="block text-[0.75rem] text-[var(--muted)]">Hangar: change {preview ? "aircraft" : "jet"} and paint</span>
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

export function PauseMenu({ settings, onResume, onRestart, onEnd, onSettings, onGuide, onTheme, onLiveSky, onView, onPhoto, online = false }: {
  settings: Settings; onResume: () => void; onRestart: () => void; onEnd: () => void; onSettings: () => void; onGuide: () => void;
  onTheme: (id: WorldThemeId) => void;
  /** Real world only: follow Nepal's present time and weather. */
  onLiveSky?: () => void; onView: (v: ViewMode) => void; online?: boolean;
  /** Solo only: the world stops, so the moment can be photographed. */
  onPhoto?: () => void;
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
          {onPhoto && <button type="button" className="btn col-span-2" onClick={onPhoto}><Icon name="camera" size={18} /> Photo mode</button>}
        </div>
        <div className="mt-3">
          <div className="ui-cap mb-1.5">{t("theme", L)}</div>
          <div className="flex flex-wrap gap-1.5">
            {(Object.keys(THEME_NAMES) as WorldThemeId[]).map((id) => (
              <button key={id} type="button" className="btn min-h-[40px] px-3 py-1.5 text-sm" aria-pressed={settings.worldTheme === id && !(onLiveSky && settings.liveSky)} onClick={() => onTheme(id)}>
                {THEME_NAMES[id]}
              </button>
            ))}
            {onLiveSky && <button type="button" className="btn min-h-[40px] px-3 py-1.5 text-sm" aria-pressed={settings.liveSky} onClick={onLiveSky}>Nepal now</button>}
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

/** A quick action on the results screen. */
export interface NextAction {
  label: string;
  run: () => void;
}

const MODE_NAME: Record<string, string> = { mission: "Explore", score: "Score Attack", free: "Free Flight", race: "Race", combat: "Strike", dogfight: "Dogfight", landing: "Landing Challenge", challenge: "Challenge" };

function recordText(r: BrokenRecord, mph: boolean, ft: boolean): [string, string] {
  const f = (v: number) => {
    switch (r.unit) {
      case "kmh": return mph ? `${Math.round(v * 0.621).toLocaleString()} mph` : `${Math.round(v).toLocaleString()} km/h`;
      case "s": return formatDuration(v);
      case "km": return mph ? `${(v / 1609).toFixed(1)} mi` : `${(v / 1000).toFixed(1)} km`;
      case "m": return ft ? `${Math.round(v * 3.281).toLocaleString()} ft` : `${Math.round(v).toLocaleString()} m`;
      case "mps": return `${v.toFixed(2)} m/s`;
      case "kills": return String(v);
    }
  };
  return [f(r.value), f(r.before)];
}

export function GameOver({ summary, settings, best, onAgain, onReplay, onMenu, onHangar, next, canReplay, raceBest, prevRaceBest, medals, xp, prevLandingBest, prevChallengeBest }: {
  summary: RunSummary; settings: Settings; best: number; onAgain: () => void; onReplay: () => void; onMenu: () => void; canReplay: boolean;
  /** Open the hangar (and come back here). */
  onHangar?: () => void;
  /** The next race or mission, if there is one. */
  next?: NextAction | null;
  /** Solo race: the stored best for this course after this run, the best before it, and the medal times. */
  raceBest?: number; prevRaceBest?: number; medals?: { gold: number; silver: number; bronze: number };
  /** What this flight earned, when progression is switched on. */
  xp?: ProgressResult | null;
  /** Landing Challenge: the best score for this approach and difficulty before this attempt. */
  prevLandingBest?: number;
  /** Challenges: the best score for this kind, variant and difficulty before this attempt. */
  prevChallengeBest?: number;
}) {
  const L = settings.language;
  const race = summary.race;
  const ft = settings.units.alt === "ft", mph = settings.units.speed === "mph";
  const outcome = t(summary.outcome === "crashed" ? "crashed" : summary.outcome === "landed" ? "landed" : summary.outcome === "completed" ? "completed" : summary.outcome === "timeup" ? "timeup" : "ended", L);
  const land = summary.landing;
  const ch = summary.challenge;
  const chDef = ch ? CHALLENGES[ch.kind as ChallengeKind] : undefined;
  const heading = ch ? (ch.fail === null ? (summary.outcome === "timeup" ? t("timeup", L) : "Challenge complete") : ch.fail === "crash" ? t("crashed", L) : chDef?.failText[ch.fail] ?? t("ended", L)) : land ? (land.fail === null ? t("landed", L) : land.fail === "crash" ? t("crashed", L) : "Missed landing") : race ? (race.timeMs !== null ? t("raceFinished", L) : summary.outcome === "crashed" ? t("crashed", L) : t("ended", L)) : outcome;
  const kicker = ch ? `${chDef?.name ?? ch.kind} · ${chDef ? variantOf(chDef.kind, ch.variant).name : ch.variant} · ${chDef?.levels[ch.difficulty as ChallengeDifficulty]?.name ?? ch.difficulty}` : land ? `${MODE_NAME.landing} · ${APPROACHES[land.approach as ApproachId]?.name ?? land.approach} · ${DIFFICULTY[land.difficulty as LandingDifficulty]?.name ?? land.difficulty}` : race ? `${MODE_NAME.race} · ${COURSES[race.course as CourseId]?.name ?? race.course}${race.laps > 1 ? ` · ${race.laps} laps` : ""}` : MODE_NAME[summary.mode] ?? summary.mode;
  const medal = race && race.timeMs !== null && medals ? medalFor(race.timeMs, medals) : null;
  const delta = race && race.timeMs !== null && prevRaceBest !== undefined ? race.timeMs - prevRaceBest : null;
  const broken = xp ? recordsBroken(xp) : [];
  const dist = summary.distance ?? 0;
  const stats: Array<[string, string]> = [
    [t("duration", L), race && race.timeMs !== null ? formatRaceTime(race.timeMs) : formatDuration(summary.duration)],
    [t("maxSpeed", L), mph ? `${Math.round(summary.maxSpeed * 0.621)} mph` : `${summary.maxSpeed} km/h`],
    ["Distance", dist ? (mph ? `${(dist / 1609).toFixed(1)} mi` : `${(dist / 1000).toFixed(1)} km`) : "—"],
    [t("lowest", L), ft ? `${Math.round(summary.minAgl * 3.281)} ft` : `${summary.minAgl} m`],
    [t("highest", L), ft ? `${Math.round(summary.maxAgl * 3.281).toLocaleString()} ft` : `${summary.maxAgl.toLocaleString()} m`],
    race ? [t("gate", L), `${race.gates}/${race.total}`] : [t("visited", L), `${summary.himals.length}/${HIMALS.length}`],
  ];
  const chip = (icon: IconName, text: string, tone: "gold" | "good" | "plain" = "plain") => (
    <span className={`rs-chip rs-${tone}`}><Icon name={icon} size={14} /> {text}</span>
  );
  return (
    <ScreenFrame title={heading} kicker={kicker} wide
      footer={
        // two rows (main actions, then the rest); one row on short screens (globals.css .rs-actions)
        <div className="rs-actions">
          <button type="button" className="btn btn-primary" style={{ gridColumn: next ? "span 3" : "span 6" }} onClick={onAgain}><Icon name="restart" size={17} /> <span className="truncate">{race ? t("raceAgain", L) : t("flyAgain", L)}</span></button>
          {next && <button type="button" className="btn" style={{ gridColumn: "span 3" }} onClick={next.run}><span className="truncate">{next.label}</span> <Icon name="chevron" size={16} /></button>}
          <button type="button" className="btn rs-minor" style={{ gridColumn: onHangar ? "span 2" : "span 3" }} onClick={onReplay} disabled={!canReplay} aria-label="Replay"><Icon name="eye" size={17} /> <span className="rs-lbl truncate">Replay</span></button>
          {onHangar && <button type="button" className="btn rs-minor" style={{ gridColumn: "span 2" }} onClick={onHangar} aria-label="Hangar"><Icon name="hangar" size={17} /> <span className="rs-lbl truncate">Hangar</span></button>}
          <button type="button" className="btn rs-minor" style={{ gridColumn: onHangar ? "span 2" : "span 3" }} onClick={onMenu} aria-label={t("mainMenu", L)}><Icon name="home" size={17} /> <span className="rs-lbl truncate">{t("mainMenu", L)}</span></button>
        </div>
      }>
      {ch ? <ChallengeResults rec={ch} newBest={summary.newBest} prevBest={prevChallengeBest} /> : land ? <LandingResults rec={land} newBest={summary.newBest} prevBest={prevLandingBest} ft={ft} /> : <>
      <div className="rs-hero">
        <div className="min-w-0">
          <div className="ui-cap">{race ? "Time" : t("score", L)}</div>
          <div className="ui-num rs-big">{race ? (race.timeMs !== null ? formatRaceTime(race.timeMs) : t("dnf", L)) : summary.score.toLocaleString()}</div>
          <div className="field-label mt-0.5">
            {race
              ? delta !== null ? <span className="ui-num" style={{ color: delta < 0 ? "var(--good)" : "var(--muted)" }}>{delta < 0 ? "−" : "+"}{(Math.abs(delta) / 1000).toFixed(2)} s against your best</span>
                : raceBest !== undefined ? `${t("bestTime", L)}: ${formatRaceTime(raceBest)}` : race.timeMs !== null ? "First finish on this course" : `${race.gates} of ${race.total} gates`
              : `${t("best", L)}: ${best.toLocaleString()}${summary.mode === "free" ? " · Free Flight is unranked" : ""}`}
          </div>
        </div>
        <div className="flex flex-wrap justify-end gap-1.5">
          {summary.newBest && chip("trophy", race ? "Personal best" : t("newBest", L).replace(/!$/, ""), "gold")}
          {medal && <span className="rs-chip rs-plain"><Medal kind={medal} size={15} /> {t(medal === "gold" ? "medalGold" : medal === "silver" ? "medalSilver" : "medalBronze", L)}</span>}
          {!medal && race && race.timeMs !== null && medals && <span className="rs-chip rs-plain"><Medal kind="bronze" size={15} /> in {formatRaceTime(medals.bronze * 1000)}</span>}
          {race?.clean && chip("check", "Clean flight", "good")}
          {summary.outcome === "landed" && summary.landingSink !== undefined && chip("runway", `${summary.landingSink.toFixed(1)} m/s touchdown`, summary.landingSink < 1.5 ? "good" : "plain")}
        </div>
      </div>

      <dl className="rs-stats">
        {stats.map(([k, v]) => <div key={k}><dt className="ui-cap">{k}</dt><dd className="ui-num">{v}</dd></div>)}
      </dl>

      {summary.himals.length > 0 && (
        <p className="field-label mt-3">{summary.himals.map((id) => HIMALS.find((h) => h.id === id)?.name).join(" · ")}</p>
      )}
      </>}

      {broken.length > 0 && (
        <section className="mt-4" aria-label="Records broken">
          <h3 className="ui-cap mb-1">Records broken</h3>
          <ul className="pl-spec">
            {broken.map((r) => {
              const [now, was] = recordText(r, mph, ft);
              return <li key={r.label}><span className="inline-flex items-center gap-1.5"><Icon name="star" size={14} style={{ color: "var(--gold)" }} /> {r.label}</span><span className="ui-num font-bold">{now} <span className="font-normal" style={{ color: "var(--muted)" }}>was {was}</span></span></li>;
            })}
          </ul>
        </section>
      )}
      {xp && <XpSummary result={xp} />}
    </ScreenFrame>
  );
}
