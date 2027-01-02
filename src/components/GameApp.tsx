"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Engine } from "@/game/engine";
import type { Action, GameMode, RunSummary, Settings, Start, TouchGroup, TouchGroupLayout } from "@/game/types";
import { defaultSettings } from "@/game/settings";
import { loadSave, writeSave, recordFlight, EMPTY_STATS, type SaveData } from "@/game/storage/storage";
import { PLACES } from "@/game/himals/himals";
import { detectDevice, enterImmersive, toggleFullscreen, useMediaQuery, WakeLock, speak } from "./device";
import { t } from "./i18n";
import { Splash } from "./ui/Splash";
import { Hud } from "./hud/Hud";
import { TouchControls } from "./touch/TouchControls";
import { CLASSIC_URL, MainMenu, PauseMenu, GameOver, type MenuMode } from "./ui/menus";
import { useMenuNav } from "./ui/nav";
import { ExploreSelect, StrikeSelect, DogfightSelect, loadStrikeProgress, saveStrikeWin, type StrikeProgress } from "./ui/modes";
import { SettingsScreen } from "./ui/SettingsScreen";
import { GuideScreen } from "./ui/GuideScreen";
import { HistoryScreen } from "./ui/HistoryScreen";
import { Tutorial, BigMap, Toasts, RotateOverlay, type ToastItem } from "./ui/overlays";
import { RaceSelect } from "./ui/race";
import { HangarScreen } from "./ui/hangar";
import { OnlineHub, Lobby, roomPath, NetResults, BattleResults, VoicePanel, type ChatLine, type CrewActions } from "./ui/online";
import { AccountScreen, LeaderboardScreen } from "./ui/account";
import { api, ApiError, type Me } from "./net/api";
import { NetClient, type NetStatus } from "@/game/net/client";
import { DEFAULT_MISSILES, isBattleMode, normalizeRoomCode, type BattleRow, type RaceResult, type RoomInfo, type RoomListing, type RoomMode, type RoomOptions } from "@/game/net/protocol";
import { chapterFor, type Difficulty } from "@/game/combat/campaign";
import { VoiceSystem } from "@/game/net/voice";
import { analytics } from "@/game/analytics/client";
import { HOSTILE_FORCE } from "@/game/combat/weapons";
import { COURSES, type CourseId } from "@/game/race/courses";
import { raceKey } from "@/game/storage/storage";
import { flag } from "@/game/flags";
import { chooseWorld } from "@/game/geo/worlds";
import { applyBattle, applyRacePlace, equip, mergeResults, mergeVerified, type Progress, type ProgressResult } from "@/game/progression/progress";
import type { AchievementContext } from "@/game/progression/achievements";
import { levelFor, rankFor } from "@/game/progression/levels";
import { PilotScreen } from "./ui/pilot";
import { loadGhost, saveGhostIfBest } from "@/game/race/ghost";
import { COURSE_IDS } from "@/game/race/courses";
import { START_NAME } from "./ui/meta";
import { classicStart, startsIn } from "@/game/world/starts";
import { ReplayControls, PhotoPanel } from "./ui/replay";
import { deleteReplay, listReplays, loadReplay, saveReplay, type ReplayMeta } from "@/game/replay/tape";
import { LandingSelect } from "./ui/landing";
import { ChallengeHub, ChallengeSelect } from "./ui/challenge";
import { CHALLENGES, challengeKey, nextChallenge, variantOf, type ChallengeDifficulty, type ChallengeKind } from "@/game/challenge/defs";
import { APPROACHES, DIFFICULTY, landingKey, nextApproach, type ApproachId, type LandingDifficulty } from "@/game/landing/landing";

type Screen = "loading" | "menu" | "modes" | "settings" | "guide" | "history" | "game" | "pause" | "gameover" | "replay" | "photo" | "layout" | "error"
  | "race" | "online" | "lobby" | "netresults" | "account" | "boards" | "strike" | "dogfight" | "hangar" | "pilot" | "landing" | "challenges" | "challenge";

const WORLD = chooseWorld(flag("realWorld"));
/** The true-scale world is a preview: Explore only (alone or in rooms), and its flights don't count towards anything saved. */
const PREVIEW = WORLD.id === "real";
const PROGRESSION = flag("progression") && !PREVIEW;
const achievementCtx = (): AchievementContext => ({ strike: loadStrikeProgress() });

/** Something to do on the game server once connected (the player may first have to pick a name). */
type NetAction = { kind: "create"; mode: RoomMode; opts: RoomOptions; solo: boolean } | { kind: "quick"; mode: RoomMode };
interface BattleOutcome { results: BattleRow[]; mode: RoomMode; victory: boolean; waves: number; winner: number | null; teamKills: [number, number] | null }

type LastRun = { kind: "run"; mode: GameMode; start: Start } | { kind: "race"; course: CourseId; laps: number }
  | { kind: "landing"; approach: ApproachId; difficulty: LandingDifficulty }
  | { kind: "challenge"; challenge: ChallengeKind; variant: string; difficulty: ChallengeDifficulty; passed?: boolean };
const STARTS = startsIn(WORLD.id);

/** The run after this one: the next course, or the next start location in the same mode. */
function nextRun(r: LastRun): { run: LastRun; label: string } | null {
  if (r.kind === "challenge") {
    const n = nextChallenge(r.challenge, r.variant, r.difficulty, !!r.passed);
    return n && {
      run: { kind: "challenge", challenge: r.challenge, ...n },
      label: `Next: ${n.variant !== r.variant ? variantOf(r.challenge, n.variant).name : CHALLENGES[r.challenge].levels[n.difficulty].name}`,
    };
  }
  if (r.kind === "landing") {
    const n = nextApproach(r.approach, r.difficulty);
    return n && { run: { kind: "landing", ...n }, label: `Next: ${APPROACHES[n.approach].name}${n.difficulty !== r.difficulty ? ` · ${DIFFICULTY[n.difficulty].name}` : ""}` };
  }
  if (r.kind === "race") {
    const c = COURSE_IDS[(COURSE_IDS.indexOf(r.course) + 1) % COURSE_IDS.length];
    return { run: { kind: "race", course: c, laps: COURSES[c].defaultLaps }, label: `Next: ${COURSES[c].name}` };
  }
  if (r.mode === "race" || r.mode === "combat" || r.mode === "dogfight") return null;
  const s = STARTS[(STARTS.indexOf(r.start) + 1) % STARTS.length];
  return { run: { kind: "run", mode: r.mode, start: s }, label: `Next: ${START_NAME[s]}` };
}


/**
 * The single-page shell. Owns screens, settings and saved data; mounts the engine once so the
 * WebGL context lives for the whole session. Per-frame values never enter React state.
 */
export default function GameApp() {
  const [device] = useState(detectDevice);
  const [save, setSave] = useState<SaveData>(() => loadSave(defaultSettings(device.touch, device.lowEnd), achievementCtx()));
  /** What the last flight earned (results screen). */
  const [lastXp, setLastXp] = useState<ProgressResult | null>(null);
  /** Results extras: the course best before this run, and the run after this one. */
  /** What the last online round earned: the flight plus its place or battle, merged when close together. */
  const [netXp, setNetXp] = useState<ProgressResult | null>(null);
  const netXpRef = useRef<{ r: ProgressResult; at: number } | null>(null);
  const pushNetXp = useCallback((r: ProgressResult) => {
    const prev = netXpRef.current, now = Date.now();
    const merged = prev && now - prev.at < 20_000 ? mergeResults(prev.r, r) : r;
    netXpRef.current = { r: merged, at: now };
    setNetXp(merged);
  }, []);
  const [prevRaceBest, setPrevRaceBest] = useState<number | undefined>(undefined);
  const [prevLandingBest, setPrevLandingBest] = useState<number | undefined>(undefined);
  const [prevChallengeBest, setPrevChallengeBest] = useState<number | undefined>(undefined);
  const [challengeKind, setChallengeKind] = useState<ChallengeKind>("airshow");
  const [nextUp, setNextUp] = useState<{ run: LastRun; label: string } | null>(null);
  const settings = save.settings;
  const [screen, setScreen] = useState<Screen>("loading");
  const [returnTo, setReturnTo] = useState<Screen>("menu");
  const [hangarFrom, setHangarFrom] = useState<"menu" | "lobby" | "gameover">("menu");
  const [progress, setProgress] = useState({ value: 0, label: "Starting…" });
  const [error, setError] = useState<string | null>(null);
  const [engine, setEngine] = useState<Engine | null>(null);
  const [summary, setSummary] = useState<RunSummary | null>(null);
  const [mapOpen, setMapOpen] = useState(false);
  const [tutorial, setTutorial] = useState(false);
  const [strikeProgress, setStrikeProgress] = useState<StrikeProgress>(loadStrikeProgress);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [contextLost, setContextLost] = useState(false);
  const [canReplay, setCanReplay] = useState(false);
  /** The replay on screen: this flight (from the results) or one saved in the browser (from History). */
  const [replayOf, setReplayOf] = useState<{ saved: ReplayMeta | null; title: string }>({ saved: null, title: "" });
  const [replayHud, setReplayHud] = useState(false);
  const [replaySaved, setReplaySaved] = useState(false);
  /** Bumped when a saved replay is added or deleted, so the History list reads them again. */
  const [replayVer, setReplayVer] = useState(0);
  const [tipIndex] = useState(() => Math.floor(Math.random() * 6));
  const containerRef = useRef<HTMLDivElement>(null);
  const wake = useRef(new WakeLock());
  const lastTier = useRef(-1);
  const lastRun = useRef<LastRun>({ kind: "run", mode: "score", start: "kathmandu" });
  // multiplayer
  const netRef = useRef<NetClient | null>(null);
  const [me, setMe] = useState<Me | null>(null);
  const [netStatus, setNetStatus] = useState<NetStatus>("idle");
  const [room, setRoom] = useState<RoomInfo | null>(null);
  const [slot, setSlot] = useState(-1);
  const [rooms, setRooms] = useState<RoomListing[]>([]);
  const [chat, setChat] = useState<ChatLine[]>([]);
  const [netResults, setNetResults] = useState<{ results: RaceResult[]; course: string } | null>(null);
  const [battleResults, setBattleResults] = useState<BattleOutcome | null>(null);
  const [crewReq, setCrewReq] = useState<{ from: number; flyer: number; gunner: number } | null>(null);
  const [voice, setVoice] = useState<VoiceSystem | null>(null);
  const [netError, setNetError] = useState<string | null>(null);
  const [netBusy, setNetBusy] = useState(false);
  const [accountFrom, setAccountFrom] = useState<Screen>("menu");
  const pendingJoin = useRef<string | null>(null);
  const pendingNet = useRef<NetAction | null>(null);
  /** A solo Strike room: start it as soon as it exists, and come back to the Strike menu afterwards. */
  const soloStrike = useRef<"starting" | "flying" | null>(null);
  const racingStart = useRef<number | null>(null);
  const onRoomRef = useRef<(r: RoomInfo | null, net: NetClient) => void>(() => {});
  const goOnlineRef = useRef<() => void>(() => {});
  const runPendingRef = useRef<(net: NetClient) => void>(() => {});
  const refreshRooms = useCallback(() => netRef.current?.list(), []);
  const portrait = useMediaQuery("(orientation: portrait)");

  const isTouchScheme = settings.controlScheme === "touch" || (settings.controlScheme === "auto" && device.touch);

  // Latest values for event handlers registered once.
  const latest = useRef({ save, screen, settings, tutorial, me, room });
  useEffect(() => { latest.current = { save, screen, settings, tutorial, me, room }; });

  const updateSettings = useCallback((fn: (s: Settings) => Settings) => {
    setSave((prev) => ({ ...prev, settings: fn(prev.settings) }));
  }, []);

  const showcase = useCallback((on: boolean) => engine?.setShowcase(on), [engine]);
  const toast = useCallback((text: string, kind: ToastItem["kind"]) => {
    const id = Date.now() + Math.random();
    setToasts((list) => [...list.slice(-2), { id, text, kind }]);
    window.setTimeout(() => setToasts((list) => list.filter((x) => x.id !== id)), kind === "hint" ? 5200 : 4200);
  }, []);

  /** Announces a level-up and new achievements (when progression is on). */
  const celebrate = useCallback((r: ProgressResult) => {
    if (!PROGRESSION) return;
    if (r.levelAfter > r.levelBefore) {
      const promoted = rankFor(r.levelAfter).i > rankFor(r.levelBefore).i;
      toast(promoted ? `Promoted: ${rankFor(r.levelAfter).name} · level ${r.levelAfter}` : `Level ${r.levelAfter}`, "himal");
    }
    for (const a of r.earned.slice(0, 2)) toast(`Achievement: ${a.name}`, "himal");
  }, [toast]);

  /** Applies progress from an event outside a flight (race place, battle) to the save straight away. */
  const addProgress = useCallback((fn: (p: Progress) => ProgressResult): ProgressResult => {
    const r = fn(latest.current.save.progress);
    latest.current.save = { ...latest.current.save, progress: r.progress };
    setSave((prev) => ({ ...prev, progress: r.progress }));
    celebrate(r);
    return r;
  }, [celebrate]);

  // ---------------------------------------------------------------- engine lifecycle (once)
  useEffect(() => {
    const container = containerRef.current!;
    const eng = new Engine({ container, settings: latest.current.settings, isMobile: device.mobile, world: WORLD });
    // handle for automated browser tests and console debugging; stripped from production builds
    if (process.env.NODE_ENV !== "production") (window as unknown as { __himalJet?: Engine }).__himalJet = eng;
    const offs = [
      eng.events.on("progress", (p) => setProgress(p)),
      eng.events.on("ready", () => {
        setEngine(eng);
        setScreen("menu");
        const st = latest.current.settings, me0 = latest.current.me;
        analytics.start(st.analytics, { registered: !!me0?.user && !me0.user.guest, tier: eng.qualityTier });
        analytics.track("load", { ms: Math.round(performance.now()) });
        analytics.funnel("menu");
        // back from Google sign-in (/api/auth/google/callback): say how it went, then tidy the URL
        const qs = new URLSearchParams(window.location.search), auth = qs.get("auth");
        if (auth) {
          if (!qs.get("room")) window.history.replaceState(null, "", window.location.pathname);
          const AUTH_TEXT: Record<string, string> = {
            google: "Signed in with Google.", cancelled: "Google sign-in was cancelled.", expired: "Google sign-in took too long. Try again.",
            busy: "Too many sign-in attempts. Wait a minute.", unavailable: "Google sign-in isn't set up on this server.", error: "Google sign-in failed. Try again.",
          };
          if (AUTH_TEXT[auth]) toast(AUTH_TEXT[auth], auth === "google" ? "himal" : "hint");
        }
        // invite links: /?room=ABCD opens the multiplayer hub and joins once connected
        const code = normalizeRoomCode(qs.get("room"));
        if (code) {
          pendingJoin.current = code;
          window.history.replaceState(null, "", window.location.pathname);
          window.setTimeout(() => goOnlineRef.current(), 0);
        }
      }),
      eng.events.on("contextLost", (lost) => { setContextLost(lost); if (lost) analytics.error("webgl", "context lost"); }),
      // usage statistics (see game/analytics): what was played, the onboarding steps, quality changes
      eng.events.on("runStart", ({ mode }) => {
        const st = latest.current.settings;
        analytics.track("mode", { mode });
        analytics.track("aircraft", { aircraft: st.aircraft, paint: st.skin });
        analytics.funnel("flight");
      }),
      eng.events.on("takeoff", () => analytics.funnel("takeoff")),
      eng.events.on("himal", () => analytics.funnel("landmark")),
      eng.events.on("gate", () => analytics.funnel("gate")),
      eng.events.on("feature", ({ name }) => analytics.feature(name)),
      eng.events.on("qualityChanged", (q) => {
        if (q.auto && q.tier !== lastTier.current) analytics.track("quality_auto", { from: lastTier.current, to: q.tier });
        lastTier.current = q.tier;
      }),
    ];
    eng.init().catch((e: unknown) => {
      if ((e as Error)?.name === "AbortError") return;
      console.error(e);
      setError(e instanceof Error ? e.message : String(e));
      setScreen("error");
    });
    return () => {
      offs.forEach((off) => off());
      eng.dispose();
      setEngine(null);
    };
  }, [device.mobile, toast]);

  // Persist + push settings into the engine and the document whenever they change.
  useEffect(() => {
    writeSave(save);
  }, [save]);
  // usage statistics: which settings change (names only), the opt-out, and when we're flying
  const prevSettings = useRef(settings);
  useEffect(() => {
    const prev = prevSettings.current;
    prevSettings.current = settings;
    if (prev === settings) return;
    if (prev.analytics !== settings.analytics) analytics.setAllowed(settings.analytics);
    for (const k of Object.keys(settings) as (keyof Settings)[]) {
      if (k === "tutorialDone" || JSON.stringify(prev[k]) === JSON.stringify(settings[k])) continue;
      analytics.once(`setting:${k}`, "setting", { key: k });
      if (k === "paintMods") analytics.feature("customiser");
    }
  }, [settings]);
  useEffect(() => {
    analytics.setFlying(screen === "game");
    if (screen === "hangar" || screen === "guide" || screen === "replay" || screen === "photo") analytics.feature(screen);
    if (screen !== "game") return;
    const t = window.setInterval(() => { if (engine) analytics.sampleFps(engine.telemetry.fps, engine.qualityTier); }, 1000);
    return () => window.clearInterval(t);
  }, [screen, engine]);
  useEffect(() => { if (mapOpen) analytics.feature("map"); }, [mapOpen]);
  useEffect(() => {
    engine?.applySettings(settings);
    const html = document.documentElement;
    html.dataset.ui = settings.uiTheme;
    html.dataset.hud = settings.hudColor;
    html.dataset.cb = String(settings.colorBlind);
    // the text size setting scales menus too (globals.css: --ui-zoom)
    html.style.setProperty("--ui-zoom", String(settings.hudScale));
    html.lang = settings.language === "ne" ? "ne" : "en";
  }, [engine, settings]);

  // ---------------------------------------------------------------- run control
  const pauseGame = useCallback(() => {
    if (!engine || latest.current.screen !== "game") return;
    engine.pause();
    setMapOpen(false);
    setScreen("pause");
    void wake.current.release();
  }, [engine]);

  const resumeGame = useCallback(() => {
    if (!engine) return;
    engine.audio.unlock();
    engine.resume();
    setScreen("game");
    void wake.current.acquire();
  }, [engine]);

  const startRun = useCallback((mode: GameMode, start: Start, withTutorial: boolean) => {
    if (!engine) return;
    engine.audio.unlock();
    engine.audio.click();
    if (device.touch) void enterImmersive(latest.current.settings.orientation === "landscape");
    lastRun.current = { kind: "run", mode, start };
    engine.startRun(mode, start);
    setTutorial(withTutorial);
    setSummary(null);
    setMapOpen(false);
    setScreen("game");
    void wake.current.acquire();
  }, [engine, device.touch]);

  const startSoloRace = useCallback((course: CourseId, laps: number) => {
    if (!engine) return;
    const built = engine.course(course, laps);
    if (!built) return;
    engine.audio.unlock();
    engine.audio.click();
    if (device.touch) void enterImmersive(latest.current.settings.orientation === "landscape");
    lastRun.current = { kind: "race", course, laps };
    // race against your personal best, kept in this browser
    engine.setGhost(latest.current.settings.raceGhost ? loadGhost(course, laps) : null);
    engine.startRace({ course: built, slot: 0, startAt: performance.now() + 3600, clock: () => performance.now(), online: false });
    setTutorial(false);
    setSummary(null);
    setMapOpen(false);
    setScreen("game");
    void wake.current.acquire();
  }, [engine, device.touch]);

  const startLanding = useCallback((approach: ApproachId, difficulty: LandingDifficulty) => {
    if (!engine) return;
    engine.audio.unlock();
    engine.audio.click();
    if (device.touch) void enterImmersive(latest.current.settings.orientation === "landscape");
    lastRun.current = { kind: "landing", approach, difficulty };
    engine.startLanding(approach, difficulty);
    analytics.feature("landing");
    setTutorial(false);
    setSummary(null);
    setMapOpen(false);
    setScreen("game");
    void wake.current.acquire();
  }, [engine, device.touch]);

  const startChallenge = useCallback((kind: ChallengeKind, variant: string, difficulty: ChallengeDifficulty) => {
    if (!engine) return;
    engine.audio.unlock();
    engine.audio.click();
    if (device.touch) void enterImmersive(latest.current.settings.orientation === "landscape");
    lastRun.current = { kind: "challenge", challenge: kind, variant, difficulty };
    engine.startChallenge(kind, variant, difficulty);
    analytics.feature(kind);
    setTutorial(false);
    setSummary(null);
    setMapOpen(false);
    setScreen("game");
    void wake.current.acquire();
  }, [engine, device.touch]);

  const startLast = useCallback((r: LastRun) => {
    if (r.kind === "race") startSoloRace(r.course, r.laps);
    else if (r.kind === "landing") startLanding(r.approach, r.difficulty);
    else if (r.kind === "challenge") startChallenge(r.challenge, r.variant, r.difficulty);
    else startRun(r.mode, r.start, false);
  }, [startRun, startSoloRace, startLanding, startChallenge]);
  const runAgain = useCallback(() => startLast(lastRun.current), [startLast]);

  const toMenu = useCallback(() => {
    engine?.stopReplay();
    engine?.toMenu();
    setTutorial(false);
    setMapOpen(false);
    setScreen("menu");
    void wake.current.release();
  }, [engine]);

  // ---- replays and photo mode (all in this browser: nothing goes to the server)
  const savedReplays = useMemo(() => (screen === "history" && !PREVIEW ? listReplays() : []), [screen, replayVer]); // eslint-disable-line react-hooks/exhaustive-deps
  const runLabel = useCallback((): string => {
    const r = lastRun.current;
    return r.kind === "race" ? `${COURSES[r.course]?.name ?? r.course}${r.laps > 1 ? ` · ${r.laps} laps` : ""}` 
      : r.kind === "landing" ? `${APPROACHES[r.approach].name} · ${DIFFICULTY[r.difficulty].name}`
      : r.kind === "challenge" ? `${CHALLENGES[r.challenge].name} · ${variantOf(r.challenge, r.variant).name} · ${CHALLENGES[r.challenge].levels[r.difficulty].name}` : START_NAME[r.start];
  }, []);
  const watchReplay = useCallback(() => {
    if (!engine) return;
    if (!engine.startReplay()) { setCanReplay(false); return; }
    setReplayOf({ saved: null, title: runLabel() });
    setScreen("replay");
  }, [engine, runLabel]);
  const saveThisReplay = useCallback(() => {
    if (!engine || !summary) return;
    const tape = engine.flightTape();
    if (!tape) return;
    const res = saveReplay(tape, { at: Date.now(), mode: summary.race ? "race" : summary.mode, label: runLabel(), aircraft: settings.aircraft, paint: settings.skin, theme: settings.worldTheme });
    if (res.ok) {
      setReplaySaved(true);
      setReplayVer((v) => v + 1);
      analytics.feature("replay_save");
      toast(res.dropped ? `Replay saved. ${res.dropped} older replay${res.dropped > 1 ? "s" : ""} removed to make room.` : "Replay saved in this browser · find it in History", "info");
    } else toast(res.reason === "too-big" ? "This replay is too long to save" : "Couldn't save the replay: this browser's storage is full", "hint");
  }, [engine, summary, settings.aircraft, settings.skin, settings.worldTheme, runLabel, toast]);
  const playSaved = useCallback((m: ReplayMeta) => {
    if (!engine) return;
    const tape = loadReplay(m.id);
    if (!tape) {
      toast("That replay couldn't be read, so it was removed", "hint");
      deleteReplay(m.id);
      setReplayVer((v) => v + 1);
      return;
    }
    if (!engine.startReplay(tape, { aircraft: m.aircraft, paint: m.paint })) return;
    analytics.feature("replay_saved_play");
    setReplayOf({ saved: m, title: m.label });
    setScreen("replay");
  }, [engine, toast]);
  const closeReplay = useCallback(() => {
    if (!engine) return;
    engine.stopReplay();
    setReplayHud(false);
    if (replayOf.saved) { engine.toMenu(); setScreen("history"); }
    else setScreen("gameover");
  }, [engine, replayOf]);
  const pausePhoto = useCallback(() => {
    if (engine?.setPhoto(true)) setScreen("photo");
  }, [engine]);

  const openOverlay = useCallback((s: "settings" | "guide", from: Screen) => {
    if (from === "game") engine?.pause();
    setReturnTo(from === "game" ? "pause" : from);
    setScreen(s);
  }, [engine]);

  // ---------------------------------------------------------------- pilot progression
  /** Signed-in pilots pick up online progress the server refereed (a new browser starts from it). */
  const adoptMe = useCallback((m: Me) => {
    setMe(m);
    const xp = m.user && m.progress ? m.progress.xp : null;
    if (xp !== null) setSave((prev) => ({ ...prev, progress: mergeVerified(prev.progress, xp) }));
  }, []);

  const equipCosmetic = useCallback((change: Partial<Progress["equipped"]>) => {
    const cur = latest.current.save.progress;
    const next = equip(cur, change);
    if (next === cur) return;
    latest.current.save = { ...latest.current.save, progress: next };
    setSave((prev) => ({ ...prev, progress: next }));
    // the title other pilots see is checked by the server against the level it refereed
    if (change.title && latest.current.me?.user) {
      api.setTitle(change.title)
        .then((r) => setMe((m) => (m ? { ...m, progress: r.progress } : m)))
        .catch((e: unknown) => {
          if (e instanceof ApiError && e.status === 422) toast("Saved here. Other pilots see this title once your online level reaches it.", "hint");
        });
    }
  }, [toast]);

  useEffect(() => {
    if (!PROGRESSION || !engine) return;
    api.me().then(adoptMe).catch(() => { /* offline or no database: local progress only */ });
  }, [engine, adoptMe]);

  // ---------------------------------------------------------------- multiplayer
  const refreshMe = useCallback(async (): Promise<Me | null> => {
    try {
      const m = await api.me();
      adoptMe(m);
      return m;
    } catch (e) {
      setNetError(e instanceof ApiError ? e.message : "Can't reach the server.");
      return null;
    }
  }, [adoptMe]);

  const getNet = useCallback((): NetClient => {
    if (netRef.current) return netRef.current;
    const net = new NetClient(WORLD.id);
    netRef.current = net;
    let chatId = 0;
    const sys = (text: string) => setChat((c) => [...c.slice(-80), { id: ++chatId, slot: -1, name: "", text, color: 0, system: true }]);
    net.events.on("status", (st) => setNetStatus(st));
    net.events.on("welcome", () => {
      setNetError(null);
      setNetBusy(false);
      const code = pendingJoin.current;
      pendingJoin.current = null;
      if (code) net.join(code);
      else runPendingRef.current(net);
    });
    net.events.on("room", (r) => {
      setRoom(r);
      setSlot(net.slot);
      setNetBusy(false);
      if (!r) { setChat([]); setNetResults(null); setBattleResults(null); setCrewReq(null); }
      onRoomRef.current(r, net);
    });
    net.events.on("list", (l) => setRooms(l));
    net.events.on("chat", (m) => {
      const color = net.room?.players.find((p) => p.slot === m.slot)?.color ?? 0xffffff;
      setChat((c) => [...c.slice(-80), { id: ++chatId, slot: m.slot, name: m.name, text: m.text, color }]);
      if (latest.current.screen === "game" && m.slot !== net.slot) toast(`${m.name}: ${m.text}`, "hint");
    });
    net.events.on("error", (msg) => {
      setNetBusy(false);
      setNetError(msg);
      if (soloStrike.current) {
        // a solo mission that couldn't start: show the room so the player sees what happened
        soloStrike.current = null;
        setScreen(net.room ? "lobby" : "online");
      }
      if (latest.current.screen === "game") toast(msg, "info");
    });
    // the invite is for a room on the other map: each map needs its own page load
    net.events.on("world", ({ code, world }) => window.location.assign(roomPath(code, world)));
    net.events.on("left", (reason) => { toast(reason, "info"); sys(reason); });
    net.events.on("refused", () => {
      setNetBusy(false);
      // usually a missing/expired session: re-check who we are so the hub can ask for a name
      void refreshMe().then((m) => {
        if (m && !m.user) setNetError(null);
        else setNetError("Couldn't connect to the game server. Retrying…");
      });
    });
    net.events.on("fin", (f) => {
      const p = net.room?.players.find((x) => x.slot === f.slot);
      if (p && f.slot !== net.slot) toast(`${p.name} finished P${f.place}`, "himal");
      if (p) sys(`${p.name} finished P${f.place}`);
    });
    net.events.on("results", (r) => {
      setNetResults({ results: r.results, course: r.course });
      const mine = r.results.find((x) => x.slot === net.slot);
      if (mine) pushNetXp(addProgress((p) => applyRacePlace(p, mine.place, r.results.length, achievementCtx())));
    });
    // battles: results, kill feed and wave calls
    net.events.on("battle", (b) => {
      setBattleResults({ results: b.results, mode: b.mode, victory: b.victory, waves: b.waves, winner: b.winner, teamKills: b.teamKills });
      const r = net.room;
      if (b.mode === "combat" && b.victory && r) setStrikeProgress(saveStrikeWin(classicStart(r.start), r.difficulty));
      const mine = b.results.find((x) => x.slot === net.slot);
      if (mine && r && (b.mode === "combat" || b.mode === "dogfight")) {
        const me = r.players.find((x) => x.slot === net.slot);
        const top = [...b.results].sort((x, y) => y.score - x.score)[0];
        const won = b.mode === "combat" ? b.victory
          : b.teamKills ? b.winner !== null && mine.team === b.winner
          : !!top && top.score > 0 && (top.slot === mine.slot || top.jet === mine.jet);
        const jets = new Set(r.players.map((x) => x.crewOf ?? x.slot));
        pushNetXp(addProgress((p) => applyBattle(p, {
          mode: b.mode as "combat" | "dogfight", kills: mine.kills, won, difficulty: r.difficulty,
          coop: jets.size >= 2, crewed: !!me && (me.crewOf !== null || me.seat2 !== null),
        }, achievementCtx())));
      }
    });
    const nameOf = (id: number | null) => {
      if (id === null) return "Terrain";
      if (id >= 100) return `${HOSTILE_FORCE.name} ${HOSTILE_FORCE.callsigns[id % HOSTILE_FORCE.callsigns.length]}`;
      const ps = net.room?.players ?? [];
      const p = ps.find((x) => x.slot === id);
      const mate = p?.seat2 != null ? ps.find((x) => x.slot === p.seat2) : undefined;
      return p ? (mate ? `${p.name} & ${mate.name}` : p.name) : "?";
    };
    net.events.on("kill", (k) => {
      if (latest.current.screen !== "game") return;
      // bandits shot down by other jets stay out of the feed in co-op (too many); our own and players' always show
      const mineJet = net.jetSlot;
      if (k.victim >= 100 && k.by !== mineJet && net.room?.mode === "combat") return;
      const how = k.kind === "missile" ? "🚀" : k.kind === "gun" ? "▸▸" : "💥";
      toast(`${nameOf(k.by)} ${how} ${nameOf(k.victim)}`, k.victim === mineJet ? "info" : k.by === mineJet ? "himal" : "hint");
    });
    net.events.on("wave", (w) => {
      const leader = w.wave === w.waves && net.room ? chapterFor(classicStart(net.room.start)).leader : null;
      if (latest.current.screen === "game") {
        toast(leader ? `FINAL WAVE: the ${leader} leads ${w.count - 1} fighters in. Follow the red arrows!` : `WAVE ${w.wave}/${w.waves}: ${w.count} ${HOSTILE_FORCE.name} fighters inbound`, "himal");
      }
      sys(`Wave ${w.wave} of ${w.waves}`);
    });
    net.events.on("crewreq", (r) => {
      setCrewReq(r);
      const name = net.room?.players.find((p) => p.slot === r.from)?.name ?? "Your crew";
      if (latest.current.screen === "game") {
        const key = (latest.current.settings.bindings.controls[0] ?? "KeyY").replace(/^Key/, "");
        toast(`${name} wants to swap seats. Press ${key} to accept.`, "hint");
      }
    });
    net.events.on("crew", () => setCrewReq(null));
    return net;
  }, [refreshMe, toast, addProgress, pushNetXp]);

  // the engine renders remote jets once a connection exists
  useEffect(() => {
    if (engine && netRef.current) engine.attachNet(netRef.current);
  }, [engine, netStatus]);

  // in-flight voice (one per connection)
  useEffect(() => {
    const net = netRef.current;
    if (!engine || !net || voice) return;
    const v = new VoiceSystem(net, {
      held: (a) => latest.current.screen === "game" && engine.input.isHeld(a),
      squelch: (open) => engine.audio.squelch(open),
      distanceTo: (slot) => engine.distanceTo(slot),
    }, latest.current.settings.voice);
    setVoice(v);
  }, [engine, netStatus, voice]);
  useEffect(() => () => voice?.dispose(), [voice]);
  useEffect(() => { voice?.applySettings(settings.voice); }, [voice, settings.voice]);
  const setVoiceOn = useCallback((on: boolean) => {
    updateSettings((s) => ({ ...s, voice: { ...s.voice, enabled: on } }));
    void voice?.setEnabled(on); // inside the click: lets the browser ask for the microphone
    if (on) analytics.feature("voice");
  }, [voice, updateSettings]);
  const crewActions: CrewActions = {
    onBoard: (owner) => { analytics.feature("crew"); netRef.current?.board(owner); },
    onUnboard: () => netRef.current?.unboard(),
    onKick: () => netRef.current?.kickCrew(),
    onSwap: () => {
      const net = netRef.current, jet = net?.jetInfo;
      if (!net || !jet || jet.seat2 === null) return;
      const other = jet.slot === net.slot ? jet.seat2 : jet.slot;
      if (jet.flyer === net.slot) net.roles(other, net.slot);
      else net.roles(net.slot, other);
      toast("Swap requested", "info");
    },
    onAccept: () => {
      if (!crewReq) return;
      netRef.current?.roles(crewReq.flyer, crewReq.gunner);
      setCrewReq(null);
    },
  };

  const goOnline = useCallback(async () => {
    setNetError(null);
    setScreen("online");
    const net = getNet();
    if (net.connected) { net.list(); return; }
    const m = await refreshMe();
    if (m?.user) { setNetBusy(true); net.connect(); }
  }, [getNet, refreshMe]);

  /** Do something on the game server (create or quick-join a room), connecting first if needed. */
  const execNet = useCallback((net: NetClient, a: NetAction) => {
    setNetBusy(true);
    setNetError(null);
    if (a.kind === "create") net.create(a.mode, a.opts);
    else net.quick(a.mode);
    analytics.feature(a.kind === "create" ? "mp_create" : "mp_join");
  }, []);
  const runNet = useCallback((a: NetAction) => {
    soloStrike.current = a.kind === "create" && a.solo ? "starting" : null;
    engine?.audio.unlock();
    // solo Strike stays on its menu while the room is made; everything else goes through the hub to the lobby
    if (!soloStrike.current) setScreen("online");
    const net = netRef.current;
    if (net?.connected) { execNet(net, a); return; }
    pendingNet.current = a;
    void goOnline();
  }, [engine, execNet, goOnline]);
  useEffect(() => {
    runPendingRef.current = (net) => {
      const a = pendingNet.current;
      pendingNet.current = null;
      if (a) execNet(net, a);
    };
  }, [execNet]);

  /** Nickname entered in the hub: guest account (with a database) or a temporary name (without). */
  const identify = useCallback(async (name: string) => {
    const net = getNet();
    setNetBusy(true);
    setNetError(null);
    try {
      const m = latest.current.me ?? (await refreshMe());
      if (m?.online) {
        await api.guest(name);
        await refreshMe();
        net.connect();
      } else {
        net.connect(name);
      }
    } catch (e) {
      setNetBusy(false);
      setNetError(e instanceof ApiError ? e.message : "Couldn't sign you in.");
    }
  }, [getNet, refreshMe]);

  const leaveRoom = useCallback(() => {
    netRef.current?.leave();
    analytics.feature("mp_leave");
    racingStart.current = null;
    engine?.toMenu();
    setNetResults(null);
    setBattleResults(null);
    setMapOpen(false);
    setScreen(soloStrike.current ? "strike" : "online");
    soloStrike.current = null;
    void wake.current.release();
  }, [engine]);

  // room phase drives the screens: lobby → countdown/race → results → lobby (rematch)
  useEffect(() => {
    onRoomRef.current = (r, net) => {
      const eng = engine;
      if (!eng) return;
      const sc = latest.current.screen;
      if (!r) {
        racingStart.current = null;
        if (sc === "lobby" || sc === "netresults") setScreen("online");
        else if (sc === "game" || sc === "pause") {
          eng.toMenu();
          setScreen("online");
          void wake.current.release();
        }
        return;
      }
      const meP = r.players.find((p) => p.slot === net.slot);
      if (isBattleMode(r.mode)) {
        if (r.phase === "lobby" && soloStrike.current === "starting" && r.hostSlot === net.slot && r.players.length === 1) {
          // solo Strike: no lobby, straight into the countdown
          soloStrike.current = "flying";
          net.start();
          return;
        }
        if (r.phase === "lobby") {
          racingStart.current = null;
          if (sc === "online" || sc === "netresults" || sc === "game" || sc === "pause") {
            if (sc === "game" || sc === "pause") eng.toMenu();
            setBattleResults(null);
            setScreen("lobby");
          }
        } else if ((r.phase === "countdown" || r.phase === "battle") && r.startAt && racingStart.current !== r.startAt) {
          racingStart.current = r.startAt;
          const jet = meP?.crewOf ?? net.slot;
          // spawn order: teams spawn on opposite sides of the ring (slots 0-3 and 4-7)
          const myTeam = r.players.find((p) => p.slot === jet)?.team ?? -1;
          const owners = r.players.filter((p) => p.crewOf === null && (myTeam < 0 || p.team === myTeam));
          eng.audio.unlock();
          if (device.touch) void enterImmersive(latest.current.settings.orientation === "landscape");
          eng.startBattle({
            mode: r.mode as "combat" | "dogfight", start: classicStart(r.start), index: Math.max(0, owners.findIndex((p) => p.slot === jet)) + (myTeam > 0 ? 4 : 0),
            startAt: r.startAt, clock: () => net.serverNow(),
          });
          setBattleResults(null);
          setSummary(null);
          setMapOpen(false);
          setTutorial(false);
          setScreen("game");
          void wake.current.acquire();
        } else if (r.phase === "results") {
          racingStart.current = null;
          eng.endBattle();
          if (sc === "game" || sc === "pause" || sc === "online" || sc === "lobby") {
            setMapOpen(false);
            setScreen("netresults");
            void wake.current.release();
          }
        }
        return;
      }
      if (r.mode === "free") {
        if (sc === "online") setScreen("lobby");
        return;
      }
      if (r.phase === "lobby") {
        racingStart.current = null;
        if (sc === "online" || sc === "netresults" || sc === "game" || sc === "pause") {
          if (sc === "game" || sc === "pause") eng.toMenu();
          setNetResults(null);
          setScreen("lobby");
        }
      } else if ((r.phase === "countdown" || r.phase === "racing") && r.startAt && racingStart.current !== r.startAt) {
        const built = eng.course(r.course, r.laps);
        if (!built) return;
        racingStart.current = r.startAt;
        const grid = Math.max(0, r.players.findIndex((p) => p.slot === net.slot));
        eng.audio.unlock();
        if (device.touch) void enterImmersive(latest.current.settings.orientation === "landscape");
        eng.startRace({ course: built, slot: grid, startAt: r.startAt, clock: () => net.serverNow(), online: true, spectating: !!meP?.spectating });
        setNetResults(null);
        setSummary(null);
        setMapOpen(false);
        setTutorial(false);
        setScreen("game");
        void wake.current.acquire();
      } else if (r.phase === "results") {
        racingStart.current = null;
        if (eng.isRunning || eng.state === "crashed") eng.endRace();
        if (sc !== "account" && sc !== "settings" && sc !== "guide") setScreen("netresults");
      }
    };
  }, [engine, device.touch]);

  const flyFreeRoom = useCallback(() => {
    if (!engine || !room) return;
    engine.audio.unlock();
    if (device.touch) void enterImmersive(latest.current.settings.orientation === "landscape");
    lastRun.current = { kind: "run", mode: "free", start: room.start };
    engine.startRun("free", room.start);
    setSummary(null);
    setScreen("game");
    void wake.current.acquire();
  }, [engine, room, device.touch]);

  useEffect(() => {
    goOnlineRef.current = () => void goOnline();
  }, [goOnline]);

  const inRoom = !!room;

  const onAction = useCallback((a: Action) => {
    const { screen: sc } = latest.current;
    const eng = engine;
    if (!eng) return;
    switch (a) {
      case "pause":
        if (sc === "game") pauseGame();
        else if (sc === "pause") resumeGame();
        break;
      case "map":
        if (sc === "game") setMapOpen((m) => !m);
        break;
      case "guide":
        if (sc === "game" || sc === "pause") openOverlay("guide", sc);
        break;
      case "view":
        if (sc === "game" || sc === "pause") updateSettings((s) => ({ ...s, view: eng.cycleView() }));
        break;
      case "theme":
        updateSettings((s) => ({ ...s, worldTheme: eng.nextTheme(), ...(PREVIEW ? { liveSky: false } : {}) }));
        break;
      case "fullscreen":
        void toggleFullscreen();
        break;
      case "mute":
        updateSettings((s) => ({ ...s, muted: !s.muted }));
        break;
      case "gear":
        if (sc === "game") eng.toggleGear();
        break;
    }
  }, [engine, pauseGame, resumeGame, openOverlay, updateSettings]);

  // engine events that need the current shell state
  useEffect(() => {
    if (!engine) return;
    const offs = [
      engine.events.on("action", (a) => onAction(a)),
      engine.events.on("runEnd", (sum) => {
        const { save: cur, me: who } = latest.current;
        if (PREVIEW) {
          // distances differ from the classic world, so its records and progress stay untouched
          setSummary({ ...sum, newBest: false });
          setNextUp(null);
          setLastXp(null);
          setCanReplay(true);
          setTutorial(false);
          setMapOpen(false);
          setScreen("gameover");
          void wake.current.release();
          return;
        }
        const ranked = sum.mode !== "free";
        setPrevRaceBest(sum.race ? cur.raceBests[raceKey(sum.race.course, sum.race.laps)] : undefined);
        setPrevLandingBest(sum.landing ? cur.landingBests?.[landingKey(sum.landing.approach, sum.landing.difficulty)] : undefined);
        setPrevChallengeBest(sum.challenge ? cur.challengeBests?.[challengeKey(sum.challenge.kind, sum.challenge.variant, sum.challenge.difficulty)] : undefined);
        if (sum.challenge && lastRun.current.kind === "challenge") lastRun.current = { ...lastRun.current, passed: sum.challenge.medal !== null };
        setNextUp(sum.race?.online ? null : nextRun(lastRun.current));
        // a finished solo race becomes the ghost to beat, if it is the fastest kept
        if (sum.race && !sum.race.online && sum.race.timeMs !== null) {
          const g = engine.finishedGhost;
          if (g && latest.current.settings.raceGhost && saveGhostIfBest(g)) toast("Ghost saved: race this run next time.", "info");
        }
        const { data, newBest, progress: gained } = recordFlight(cur, sum, ranked, achievementCtx());
        latest.current.save = data;
        setSave(data);
        setSummary({ ...sum, newBest });
        setLastXp(gained);
        if (sum.race?.online || sum.mode === "combat" || sum.mode === "dogfight") pushNetXp(gained);
        celebrate(gained);
        // global leaderboards (signed-in or guest accounts); online races are saved by the game server
        if (who?.online && who.user) {
          if (sum.race && !sum.race.online && sum.race.timeMs !== null) void api.postTime(sum.race.course, sum.race.laps, sum.race.timeMs).catch(() => {});
          else if ((sum.mode === "score" || sum.mode === "mission") && sum.score > 0) {
            void api.postScore({ mode: sum.mode, score: sum.score, duration: sum.duration, maxSpeed: sum.maxSpeed, himals: sum.himals.length }).catch(() => {});
          }
        }
        if (sum.race?.online) {
          setTutorial(false);
          setMapOpen(false);
          void wake.current.release();
          return; // the room's results screen takes over
        }
        setCanReplay(true);
        setReplaySaved(false);
        setTutorial(false);
        setMapOpen(false);
        setScreen("gameover");
        void wake.current.release();
      }),
      engine.events.on("gate", ({ k, total, splitMs, finish, deltaMs }) => {
        // split against the personal-best ghost: green when ahead
        const split = deltaMs === null ? "" : ` · ${deltaMs <= 0 ? "−" : "+"}${(Math.abs(deltaMs) / 1000).toFixed(2)}`;
        if (finish) {
          if (split) engine.events.emit("popup", { text: `FINISH${split}`, points: 0, kind: deltaMs! <= 0 ? "combo" : "warn" });
          return;
        }
        const m = Math.floor(splitMs / 60000), sec = ((splitMs % 60000) / 1000).toFixed(1).padStart(4, "0");
        engine.events.emit("popup", { text: `${t("gate", latest.current.settings.language)} ${k}/${total} · ${m}:${sec}${split}`, points: 0, kind: deltaMs !== null && deltaMs > 0 ? "warn" : "bonus" });
      }),
      engine.events.on("hint", ({ text }) => {
        const s = latest.current.settings;
        if (!s.hints) return;
        toast(text, "hint");
        if (s.copilotVoice) speak(text, s.language);
      }),
      engine.events.on("himal", ({ id, name, height }) => {
        const s = latest.current.settings;
        const isNew = !latest.current.save.stats.himalsDiscovered.includes(id);
        const place = PLACES.find((p) => p.id === id);
        const label = s.language === "ne" && place ? place.nameNe : name;
        const h = s.units.alt === "ft" ? `${Math.round(height * 3.281).toLocaleString()} ft` : `${height.toLocaleString()} m`;
        toast(`${label} — ${h}${isNew && place?.kind === "himal" ? " · NEW DISCOVERY!" : ""}`, "himal");
      }),
    ];
    return () => offs.forEach((off) => off());
  }, [engine, onAction, toast, celebrate, pushNetXp]);

  // pause when the tab is hidden or loses focus; keep audio and wake lock in sync
  useEffect(() => {
    if (!engine) return;
    const onVis = () => {
      const hidden = document.visibilityState === "hidden";
      engine.audio.setHidden(hidden);
      if (hidden) pauseGame();
      else void wake.current.refresh();
    };
    const onBlur = () => pauseGame();
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("blur", onBlur);
    return () => {
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("blur", onBlur);
    };
  }, [engine, pauseGame]);

  // warn before closing the tab mid-flight (e.g. an accidental Ctrl+W)
  useEffect(() => {
    if (screen !== "game" && screen !== "pause") return;
    const onBefore = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener("beforeunload", onBefore);
    return () => window.removeEventListener("beforeunload", onBefore);
  }, [screen]);

  // keyboard shortcuts outside a run (menus): Escape goes back
  useEffect(() => {
    if (!engine) return;
    engine.input.setActionsEnabled(screen === "game" || screen === "pause");
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== "Escape" || engine.input.capturing) return;
      if (screen === "settings" || screen === "guide") setScreen(returnTo);
      else if (screen === "history" || screen === "modes" || screen === "race" || screen === "boards" || screen === "online" || screen === "strike" || screen === "dogfight" || screen === "pilot" || screen === "challenges") setScreen("menu");
      else if (screen === "landing" || screen === "challenge") setScreen("challenges");
      else if (screen === "account") setScreen(accountFrom);
      else if (screen === "layout") setScreen("settings");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [engine, screen, returnTo, accountFrom]);

  // arrow keys and a gamepad move between menu buttons on every screen outside the flight itself
  useMenuNav(!!engine && screen !== "game" && screen !== "loading" && screen !== "error" && screen !== "replay" && screen !== "photo" && screen !== "layout");

  const finishTutorial = useCallback((skipped?: boolean) => {
    analytics.feature(skipped ? "tutorial_skip" : "tutorial_done");
    setTutorial(false);
    updateSettings((s) => ({ ...s, tutorialDone: true }));
  }, [updateSettings]);

  const onLayout = useCallback((g: TouchGroup, l: TouchGroupLayout) => {
    updateSettings((s) => ({ ...s, touch: { ...s.touch, layout: { ...s.touch.layout, [g]: l } } }));
  }, [updateSettings]);

  const L = settings.language;
  const inRun = screen === "game" || screen === "pause";
  const showRotate = device.touch && settings.orientation === "landscape" && portrait && screen !== "loading";

  return (
    <div className="game-root" onPointerDown={() => engine?.audio.unlock()}>
      <div ref={containerRef} className="absolute inset-0" aria-hidden />

      {screen === "loading" && <Splash progress={progress.value} label={progress.label} tip={tipIndex} />}
      {screen === "error" && (
        <div className="absolute inset-0 z-50 grid place-items-center p-6">
          <div className="panel max-w-md p-6 text-center">
            <h2 className="mb-2 text-xl font-bold">{t("errorTitle", L)}</h2>
            <p className="mb-4 text-sm" style={{ color: "var(--muted)" }}>{error}. WebGL 2 and a modern browser are required.</p>
            <button type="button" className="btn btn-primary" onClick={() => window.location.reload()}>{t("retry", L)}</button>
            {PREVIEW && <a className="btn mt-2" href={CLASSIC_URL}>Back to the classic world</a>}
          </div>
        </div>
      )}

      {engine && inRun && (
        <Hud engine={engine} settings={settings} dimmed={screen === "pause"} showButtons={!isTouchScheme}
          onButton={(a) => (a === "pause" ? pauseGame() : onAction(a))} />
      )}
      {inRoom && settings.voice.enabled && (screen === "game" || screen === "pause") && (
        <div className="pointer-events-none absolute left-2 top-[118px] z-20 w-[min(240px,46vw)] fade-in safe-l">
          <VoicePanel voice={voice} enabled compact />
        </div>
      )}
      {engine && screen === "game" && isTouchScheme && (
        <TouchControls engine={engine} settings={settings} onAction={onAction}
          combat={!!room && isBattleMode(room.mode)} online={inRoom && room?.mode !== "race"} voice={inRoom && settings.voice.enabled} />
      )}
      {engine && screen === "game" && tutorial && <Tutorial engine={engine} settings={settings} isTouch={isTouchScheme} onDone={finishTutorial} />}
      {engine && screen === "game" && mapOpen && <BigMap engine={engine} settings={settings} onClose={() => setMapOpen(false)} />}

      {screen === "menu" && (
        <MainMenu settings={settings} stats={save.stats} preview={PREVIEW}
          // one tap to the air: Explore from the chosen start, or the guided first flight
          onFly={() => (settings.tutorialDone || PREVIEW ? startRun("mission", PREVIEW ? settings.realStart : settings.startLocation, false) : startRun("free", "kathmandu", true))}
          onMode={(m: MenuMode) => { engine?.audio.click(); setScreen(m === "explore" ? "modes" : m); }}
          onGuide={() => openOverlay("guide", "menu")}
          onHistory={() => setScreen("history")}
          onHangar={() => { engine?.audio.click(); setHangarFrom("menu"); setScreen("hangar"); }}
          onSettings={() => openOverlay("settings", "menu")}
          onOnline={() => void goOnline()}
          onBoards={() => { void refreshMe(); setScreen("boards"); }}
          onAccount={() => { void refreshMe(); setAccountFrom("menu"); setScreen("account"); }}
          account={me?.user ? { name: me.user.name, color: me.user.color, guest: me.user.guest } : null}
          progress={PROGRESSION ? save.progress : undefined}
          onPilot={() => { engine?.audio.click(); analytics.feature("pilot"); setScreen("pilot"); }} />
      )}
      {screen === "pilot" && (
        <PilotScreen settings={settings} progress={save.progress} ctx={achievementCtx()}
          account={me?.user ? { name: me.user.name, guest: me.user.guest } : null}
          verified={me?.user && me.progress ? { level: me.progress.level, xp: me.progress.xp, title: me.progress.title } : null}
          onEquip={equipCosmetic} onBack={() => setScreen("menu")} />
      )}
      {screen === "modes" && (
        <ExploreSelect settings={settings} preview={PREVIEW} stats={save.stats} onBack={() => setScreen("menu")}
          onStartChange={(s) => updateSettings((x) => (PREVIEW ? { ...x, realStart: s } : { ...x, startLocation: classicStart(s) }))}
          onUpdate={(patch) => updateSettings((x) => ({ ...x, ...patch }))}
          // Explore = the mission rules (score, himal beams, bonus for all ten); the tutorial flies the forgiving free mode
          onSolo={(start, tut) => startRun(tut ? "free" : "mission", start, tut)}
          onTogether={(start) => runNet({ kind: "create", mode: "free", solo: false, opts: { course: "phewa", laps: 1, start, isPublic: true, difficulty: "pilot", teams: false, missiles: DEFAULT_MISSILES } })} />
      )}
      {screen === "strike" && (
        <StrikeSelect settings={settings} progress={strikeProgress} busy={netBusy} onBack={() => setScreen("menu")}
          onSolo={(start, difficulty) => runNet({ kind: "create", mode: "combat", solo: true, opts: { course: "phewa", laps: 1, start, isPublic: false, difficulty, teams: false, missiles: DEFAULT_MISSILES } })}
          onSquad={(start, difficulty) => runNet({ kind: "create", mode: "combat", solo: false, opts: { course: "phewa", laps: 1, start, isPublic: true, difficulty, teams: false, missiles: DEFAULT_MISSILES } })}
          onJoin={() => runNet({ kind: "quick", mode: "combat" })} />
      )}
      {screen === "dogfight" && (
        <DogfightSelect settings={settings} busy={netBusy} onBack={() => setScreen("menu")}
          onQuick={() => runNet({ kind: "quick", mode: "dogfight" })}
          onCreate={(start, teams) => runNet({ kind: "create", mode: "dogfight", solo: false, opts: { course: "phewa", laps: 1, start, isPublic: true, difficulty: "pilot", teams, missiles: DEFAULT_MISSILES } })} />
      )}
      {screen === "settings" && engine && (
        <SettingsScreen settings={settings} isTouch={device.touch} onBack={() => setScreen(returnTo)}
          onChange={(s) => updateSettings(() => s)} onEditLayout={() => setScreen("layout")}
          onCapture={(on) => engine.input.setCapturing(on)} />
      )}
      {screen === "layout" && engine && (
        <div className="absolute inset-0 z-30 bg-black/50">
          <TouchControls engine={engine} settings={{ ...settings, touch: { ...settings.touch, steer: settings.touch.steer === "drag" ? "joystick" : settings.touch.steer } }} editing onLayout={onLayout} onAction={() => {}} />
          <div className="panel absolute left-1/2 top-1/2 w-[min(90vw,360px)] -translate-x-1/2 -translate-y-1/2 p-4 text-center">
            <p className="mb-3 text-sm">Drag the outlined controls to where your thumbs rest.</p>
            <button type="button" className="btn btn-primary" onClick={() => setScreen("settings")}>Done</button>
          </div>
        </div>
      )}
      {screen === "guide" && <GuideScreen settings={settings} stats={save.stats} isTouch={isTouchScheme} onBack={() => setScreen(returnTo)} />}
      {screen === "history" && (
        <HistoryScreen settings={settings} stats={save.stats} history={save.history} onBack={() => setScreen("menu")}
          replays={savedReplays} onPlayReplay={playSaved} onDeleteReplay={(m) => { deleteReplay(m.id); setReplayVer((v) => v + 1); }}
          onClear={() => setSave((prev) => ({ ...prev, history: [], stats: { ...EMPTY_STATS, himalsDiscovered: [] }, modeBests: {} }))} />
      )}
      {screen === "pause" && engine && (
        <PauseMenu settings={settings} onResume={resumeGame} online={inRoom}
          onRestart={runAgain}
          onEnd={() => (inRoom ? leaveRoom() : engine.endRun())}
          onSettings={() => openOverlay("settings", "pause")} onGuide={() => openOverlay("guide", "pause")}
          onTheme={(id) => updateSettings((s) => ({ ...s, worldTheme: id, ...(PREVIEW ? { liveSky: false } : {}) }))}
          onLiveSky={PREVIEW ? () => updateSettings((s) => ({ ...s, liveSky: true })) : undefined}
          onView={(v) => updateSettings((s) => ({ ...s, view: v }))} onPhoto={inRoom ? undefined : pausePhoto} />
      )}
      {screen === "gameover" && summary && engine && (
        <GameOver summary={summary} settings={settings} best={save.stats.highScore} canReplay={canReplay}
          raceBest={summary.race ? save.raceBests[raceKey(summary.race.course, summary.race.laps)] : undefined}
          prevRaceBest={prevRaceBest} prevLandingBest={prevLandingBest} prevChallengeBest={prevChallengeBest}
          next={!inRoom && nextUp ? { label: nextUp.label, run: () => { lastRun.current = nextUp.run; startLast(nextUp.run); } } : null}
          onHangar={inRoom ? undefined : () => {
            // the hangar needs the jet on show: back to the flyover, then return here (the replay is gone)
            engine.audio.click(); engine.stopReplay(); engine.toMenu(); setCanReplay(false);
            setHangarFrom("gameover"); setScreen("hangar");
          }}
          medals={summary.race ? engine.course(summary.race.course as CourseId, summary.race.laps)?.medals : undefined}
          onAgain={inRoom ? leaveRoom : runAgain}
          onReplay={watchReplay}
          onMenu={toMenu} xp={PROGRESSION ? lastXp : null} />
      )}
      {screen === "replay" && engine && replayHud && (
        <Hud engine={engine} settings={settings} dimmed={false} showButtons={false} onButton={() => {}} />
      )}
      {screen === "replay" && engine && (
        <ReplayControls engine={engine} hud={replayHud} onHud={setReplayHud} onClose={closeReplay} title={replayOf.title}
          onSave={replayOf.saved || PREVIEW ? undefined : saveThisReplay} saved={replaySaved} onToast={(text) => toast(text, "info")} />
      )}
      {screen === "photo" && engine && (
        <PhotoPanel engine={engine} onClose={() => { engine.setPhoto(false); setScreen("pause"); }} onToast={(text) => toast(text, "info")} />
      )}

      {screen === "landing" && engine && (
        <LandingSelect settings={settings} bests={save.landingBests ?? {}} onBack={() => setScreen("challenges")} onStart={startLanding} />
      )}
      {screen === "challenges" && engine && (
        <ChallengeHub settings={settings} landingBests={save.landingBests ?? {}} challengeBests={save.challengeBests ?? {}} onBack={() => setScreen("menu")}
          onLanding={() => { engine.audio.click(); setScreen("landing"); }}
          onOpen={(k) => { engine.audio.click(); setChallengeKind(k); setScreen("challenge"); }} />
      )}
      {screen === "challenge" && engine && (
        <ChallengeSelect key={challengeKind} kind={challengeKind} settings={settings} bests={save.challengeBests ?? {}} onBack={() => setScreen("challenges")} onStart={startChallenge} />
      )}
      {screen === "race" && engine && (
        <RaceSelect settings={settings} engine={engine} bests={save.raceBests} onBack={() => setScreen("menu")} onStart={startSoloRace} />
      )}
      {screen === "online" && (
        <OnlineHub settings={settings} preview={PREVIEW} me={me} status={netStatus} rooms={rooms} error={netError} busy={netBusy}
          onIdentify={(n) => void identify(n)}
          onAccount={() => { setAccountFrom("online"); setScreen("account"); }}
          onQuick={(m) => { setNetBusy(true); setNetError(null); netRef.current?.quick(m); }}
          onCreate={(mode, o) => { setNetBusy(true); setNetError(null); netRef.current?.create(mode, o); }}
          onJoin={(c) => { setNetBusy(true); setNetError(null); analytics.feature("mp_join"); netRef.current?.join(c); }}
          onRefresh={refreshRooms}
          onBack={() => { setScreen("menu"); }} />
      )}
      {screen === "lobby" && room && (
        <Lobby settings={settings} room={room} slot={slot} status={netStatus} chat={chat}
          crewReq={crewReq} voice={voice} voiceOn={settings.voice.enabled} crew={crewActions} onVoice={setVoiceOn}
          onReady={(r) => netRef.current?.ready(r)}
          onConfig={(o) => netRef.current?.send({ t: "config", ...o })}
          onTeam={(team) => netRef.current?.send({ t: "team", team })}
          onStart={() => netRef.current?.start()}
          onLeave={leaveRoom}
          onChat={(text) => netRef.current?.chat(text)}
          onFly={flyFreeRoom} onHangar={() => { setHangarFrom("lobby"); setScreen("hangar"); }} />
      )}
      {screen === "hangar" && (
        <HangarScreen settings={settings} preview={PREVIEW} engine={engine} onShowcase={showcase} level={PROGRESSION ? levelFor(save.progress.xp).level : null}
          onUpdate={(patch) => updateSettings((x) => ({ ...x, ...patch }))}
          onBack={() => setScreen(hangarFrom === "lobby" && room ? "lobby" : hangarFrom === "gameover" && summary ? "gameover" : "menu")} />
      )}
      {screen === "netresults" && room && battleResults && (
        <BattleResults settings={settings} results={battleResults.results} victory={battleResults.victory} mode={battleResults.mode}
          waves={battleResults.waves} start={classicStart(room.start)} difficulty={room.difficulty as Difficulty}
          winnerTeam={battleResults.winner} teamKills={battleResults.teamKills} slot={slot} isHost={room.hostSlot === slot}
          onRematch={() => netRef.current?.rematch()} onLeave={leaveRoom} xp={PROGRESSION ? netXp : null} />
      )}
      {screen === "netresults" && room && netResults && !battleResults && (
        <NetResults settings={settings} results={netResults.results} slot={slot} isHost={room.hostSlot === slot}
          courseName={COURSES[netResults.course as CourseId]?.name ?? netResults.course}
          onRematch={() => netRef.current?.rematch()} onLeave={leaveRoom} xp={PROGRESSION ? netXp : null} />
      )}
      {screen === "account" && (
        <AccountScreen settings={settings} me={me} onBack={() => setScreen(accountFrom)}
          onChanged={() => {
            void refreshMe();
            // a new identity needs a new socket so the server sees the new session
            const net = netRef.current;
            if (net && net.status !== "idle") { net.disconnect(); net.connect(); }
          }} />
      )}
      {screen === "boards" && <LeaderboardScreen settings={settings} me={me} onBack={() => setScreen("menu")} />}
      {inRoom && (screen === "game" || screen === "pause") && netStatus !== "open" && (
        <div className="absolute left-1/2 top-16 z-40 -translate-x-1/2 rounded-full px-4 py-1.5 text-sm font-bold" style={{ background: "rgba(0,0,0,0.6)", color: "var(--gold)" }}>
          {t("reconnecting", L)}
        </div>
      )}

      <Toasts items={toasts} />
      {contextLost && (
        <div className="absolute inset-0 z-[70] grid place-items-center bg-black/70 text-white"><p>{t("contextLost", L)}</p></div>
      )}
      {showRotate && <RotateOverlay lang={L} onPortrait={() => updateSettings((s) => ({ ...s, orientation: "any" }))} />}
    </div>
  );
}

