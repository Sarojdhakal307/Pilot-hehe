"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Engine } from "@/game/engine";
import type { Action, GameMode, RunSummary, Settings, StartLocation, TouchGroup, TouchGroupLayout } from "@/game/types";
import { defaultSettings } from "@/game/settings";
import { loadSave, writeSave, recordFlight, EMPTY_STATS, type SaveData } from "@/game/storage/storage";
import { PLACES } from "@/game/himals/himals";
import { detectDevice, enterImmersive, toggleFullscreen, useMediaQuery, WakeLock, speak } from "./device";
import { t } from "./i18n";
import { Splash } from "./ui/Splash";
import { Hud } from "./hud/Hud";
import { TouchControls } from "./touch/TouchControls";
import { MainMenu, ModeSelect, PauseMenu, GameOver } from "./ui/menus";
import { SettingsScreen } from "./ui/SettingsScreen";
import { GuideScreen } from "./ui/GuideScreen";
import { HistoryScreen } from "./ui/HistoryScreen";
import { Tutorial, BigMap, Toasts, RotateOverlay, type ToastItem } from "./ui/overlays";

type Screen = "loading" | "menu" | "modes" | "settings" | "guide" | "history" | "game" | "pause" | "gameover" | "replay" | "layout" | "error";

const TERRAIN_URL = "/terrain/nepal-v1.bin";

/**
 * The single-page shell. Owns screens, settings and saved data; mounts the engine once so the
 * WebGL context lives for the whole session. Per-frame values never enter React state.
 */
export default function GameApp() {
  const [device] = useState(detectDevice);
  const [save, setSave] = useState<SaveData>(() => loadSave(defaultSettings(device.touch, device.lowEnd)));
  const settings = save.settings;
  const [screen, setScreen] = useState<Screen>("loading");
  const [returnTo, setReturnTo] = useState<Screen>("menu");
  const [progress, setProgress] = useState({ value: 0, label: "Starting…" });
  const [error, setError] = useState<string | null>(null);
  const [engine, setEngine] = useState<Engine | null>(null);
  const [summary, setSummary] = useState<RunSummary | null>(null);
  const [mapOpen, setMapOpen] = useState(false);
  const [tutorial, setTutorial] = useState(false);
  const [initialMode, setInitialMode] = useState<GameMode>("score");
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [contextLost, setContextLost] = useState(false);
  const [canReplay, setCanReplay] = useState(false);
  const [tipIndex] = useState(() => Math.floor(Math.random() * 6));
  const containerRef = useRef<HTMLDivElement>(null);
  const wake = useRef(new WakeLock());
  const lastRun = useRef<{ mode: GameMode; start: StartLocation }>({ mode: "score", start: "kathmandu" });
  const portrait = useMediaQuery("(orientation: portrait)");

  const isTouchScheme = settings.controlScheme === "touch" || (settings.controlScheme === "auto" && device.touch);

  // Latest values for event handlers registered once.
  const latest = useRef({ save, screen, settings, tutorial });
  useEffect(() => { latest.current = { save, screen, settings, tutorial }; });

  const updateSettings = useCallback((fn: (s: Settings) => Settings) => {
    setSave((prev) => ({ ...prev, settings: fn(prev.settings) }));
  }, []);

  const toast = useCallback((text: string, kind: ToastItem["kind"]) => {
    const id = Date.now() + Math.random();
    setToasts((list) => [...list.slice(-2), { id, text, kind }]);
    window.setTimeout(() => setToasts((list) => list.filter((x) => x.id !== id)), kind === "hint" ? 5200 : 4200);
  }, []);

  // ---------------------------------------------------------------- engine lifecycle (once)
  useEffect(() => {
    const container = containerRef.current!;
    const eng = new Engine({ container, settings: latest.current.settings, isMobile: device.mobile, terrainUrl: TERRAIN_URL });
    // handle for automated browser tests and console debugging; stripped from production builds
    if (process.env.NODE_ENV !== "production") (window as unknown as { __himalJet?: Engine }).__himalJet = eng;
    const offs = [
      eng.events.on("progress", (p) => setProgress(p)),
      eng.events.on("ready", () => { setEngine(eng); setScreen("menu"); }),
      eng.events.on("contextLost", (lost) => setContextLost(lost)),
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
  }, [device.mobile]);

  // Persist + push settings into the engine and the document whenever they change.
  useEffect(() => {
    writeSave(save);
  }, [save]);
  useEffect(() => {
    engine?.applySettings(settings);
    const html = document.documentElement;
    html.dataset.ui = settings.uiTheme;
    html.dataset.hud = settings.hudColor;
    html.dataset.cb = String(settings.colorBlind);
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

  const startRun = useCallback((mode: GameMode, start: StartLocation, withTutorial: boolean) => {
    if (!engine) return;
    engine.audio.unlock();
    engine.audio.click();
    if (device.touch) void enterImmersive(latest.current.settings.orientation === "landscape");
    lastRun.current = { mode, start };
    engine.startRun(mode, start);
    setTutorial(withTutorial);
    setSummary(null);
    setMapOpen(false);
    setScreen("game");
    void wake.current.acquire();
  }, [engine, device.touch]);

  const toMenu = useCallback(() => {
    engine?.stopReplay();
    engine?.toMenu();
    setTutorial(false);
    setMapOpen(false);
    setScreen("menu");
    void wake.current.release();
  }, [engine]);

  const openOverlay = useCallback((s: "settings" | "guide", from: Screen) => {
    if (from === "game") engine?.pause();
    setReturnTo(from === "game" ? "pause" : from);
    setScreen(s);
  }, [engine]);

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
        updateSettings((s) => ({ ...s, worldTheme: eng.nextTheme() }));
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
        const { save: cur } = latest.current;
        const ranked = sum.mode !== "free";
        const { data, newBest } = recordFlight(cur, sum, ranked);
        setSave(data);
        setSummary({ ...sum, newBest });
        setCanReplay(true);
        setTutorial(false);
        setMapOpen(false);
        setScreen("gameover");
        void wake.current.release();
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
  }, [engine, onAction, toast]);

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
      else if (screen === "history" || screen === "modes") setScreen("menu");
      else if (screen === "layout") setScreen("settings");
      else if (screen === "replay") { engine.stopReplay(); setScreen("gameover"); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [engine, screen, returnTo]);

  const finishTutorial = useCallback(() => {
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
          </div>
        </div>
      )}

      {engine && inRun && (
        <Hud engine={engine} settings={settings} dimmed={screen === "pause"} showButtons={!isTouchScheme}
          onButton={(a) => (a === "pause" ? pauseGame() : onAction(a))} />
      )}
      {engine && screen === "game" && isTouchScheme && <TouchControls engine={engine} settings={settings} onAction={onAction} />}
      {engine && screen === "game" && tutorial && <Tutorial engine={engine} settings={settings} isTouch={isTouchScheme} onDone={finishTutorial} />}
      {engine && screen === "game" && mapOpen && <BigMap engine={engine} settings={settings} onClose={() => setMapOpen(false)} />}

      {screen === "menu" && (
        <MainMenu settings={settings} stats={save.stats}
          onPlay={() => { setInitialMode("score"); setScreen("modes"); }}
          onFree={() => { setInitialMode("free"); setScreen("modes"); }}
          onMissions={() => { setInitialMode("mission"); setScreen("modes"); }}
          onGuide={() => openOverlay("guide", "menu")}
          onHistory={() => setScreen("history")}
          onSettings={() => openOverlay("settings", "menu")} />
      )}
      {screen === "modes" && (
        <ModeSelect settings={settings} stats={save.stats} initialMode={initialMode} onBack={() => setScreen("menu")}
          onStartChange={(s) => updateSettings((x) => ({ ...x, startLocation: s }))} onStart={startRun} />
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
          onClear={() => setSave((prev) => ({ ...prev, history: [], stats: { ...EMPTY_STATS, himalsDiscovered: [] } }))} />
      )}
      {screen === "pause" && engine && (
        <PauseMenu settings={settings} onResume={resumeGame}
          onRestart={() => startRun(lastRun.current.mode, lastRun.current.start, false)}
          onEnd={() => engine.endRun()}
          onSettings={() => openOverlay("settings", "pause")} onGuide={() => openOverlay("guide", "pause")}
          onTheme={(id) => updateSettings((s) => ({ ...s, worldTheme: id }))}
          onView={(v) => updateSettings((s) => ({ ...s, view: v }))} />
      )}
      {screen === "gameover" && summary && engine && (
        <GameOver summary={summary} settings={settings} best={save.stats.highScore} canReplay={canReplay}
          onAgain={() => startRun(lastRun.current.mode, lastRun.current.start, false)}
          onReplay={() => { if (engine.startReplay()) setScreen("replay"); else setCanReplay(false); }}
          onMenu={toMenu} />
      )}
      {screen === "replay" && engine && (
        <div className="absolute bottom-6 left-1/2 z-30 -translate-x-1/2 safe-b">
          <button type="button" className="btn btn-primary" onClick={() => { engine.stopReplay(); setScreen("gameover"); }}>■ {t("stopReplay", L)}</button>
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
