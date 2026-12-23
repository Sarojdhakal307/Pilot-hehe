// Shared types between the engine (src/game) and the React shell. No React or Three imports here.

export type GameMode = "mission" | "score" | "free" | "race";
export type StartLocation = "kathmandu" | "lukla" | "pokhara-air" | "everest-air";
export type ViewMode = "chase-near" | "chase-far" | "cockpit" | "wingtip" | "topdown" | "cinematic" | "freelook";
export const VIEW_MODES: ViewMode[] = ["chase-near", "chase-far", "cockpit", "wingtip", "topdown", "cinematic", "freelook"];
export type WorldThemeId = "morning" | "noon" | "sunset" | "night" | "snowy" | "auto";
export const WORLD_THEMES: WorldThemeId[] = ["morning", "noon", "sunset", "night", "snowy", "auto"];
export type UiTheme = "nepal" | "dark" | "light" | "contrast";
export type HudColor = "green" | "amber" | "cyan";
export type QualityPreset = "auto" | "low" | "medium" | "high";
export type Language = "en" | "ne";
export type ControlScheme = "auto" | "keyboard" | "touch";
export type TouchSteer = "joystick" | "drag" | "tilt";

export type Action =
  | "pitchUp" | "pitchDown" | "rollLeft" | "rollRight" | "yawLeft" | "yawRight"
  | "throttleUp" | "throttleDown" | "afterburner" | "view" | "map" | "pause" | "guide"
  | "fullscreen" | "theme" | "gear" | "mute";

export interface TouchGroupLayout { x: number; y: number; hidden: boolean }
export type TouchGroup = "stick" | "throttle" | "yaw" | "buttons";

export interface Settings {
  quality: QualityPreset;
  bloom: boolean;
  motionBlur: boolean;
  showFps: boolean;
  volume: { master: number; engine: number; effects: number; music: number };
  muted: boolean;
  music: boolean;
  bindings: Record<Action, string[]>;
  invertY: boolean;
  sensitivity: { pitch: number; roll: number; yaw: number };
  mouseFlight: boolean;
  gamepad: boolean;
  controlScheme: ControlScheme;
  touch: {
    steer: TouchSteer;
    size: number; // 0.6..1.6
    opacity: number; // 0.2..1
    sensitivity: number; // 0.5..2
    deadZone: number; // 0..0.4
    haptics: boolean;
    layout: Record<TouchGroup, TouchGroupLayout>;
  };
  view: ViewMode;
  worldTheme: WorldThemeId;
  uiTheme: UiTheme;
  hudColor: HudColor;
  colorBlind: boolean;
  units: { speed: "kmh" | "mph"; alt: "m" | "ft" };
  language: Language;
  orientation: "landscape" | "any";
  copilotVoice: boolean;
  hints: boolean;
  startLocation: StartLocation;
  tutorialDone: boolean;
}

export interface FlightRecord {
  id: string;
  date: number; // epoch ms
  mode: GameMode;
  score: number;
  duration: number; // s
  maxSpeed: number; // km/h
  minAgl: number; // m
  maxAgl: number; // m
  himals: string[];
  outcome: "crashed" | "landed" | "completed" | "ended" | "timeup";
  /** Race runs: course, laps and finish time (ms, null when not finished). */
  race?: { course: string; laps: number; timeMs: number | null; gates: number; total: number; online: boolean };
}

export interface Stats {
  highScore: number;
  totalFlightTime: number;
  flights: number;
  himalsDiscovered: string[];
}

/** Mutable per-frame data the engine writes and the HUD reads. Never put this in React state. */
export interface Telemetry {
  score: number;
  multiplier: number;
  combo: number;
  agl: number;
  msl: number;
  speed: number; // km/h
  heading: number; // degrees, 0 = north
  pitch: number; // degrees
  roll: number; // degrees
  throttle: number; // 0..1
  afterburner: boolean;
  gForce: number;
  gearDown: boolean;
  onGround: boolean;
  stall: boolean;
  pullUp: boolean;
  outOfBounds: boolean;
  mach: number;
  fps: number;
  timeLeft: number; // s, score attack only (-1 otherwise)
  x: number;
  z: number;
  nearest: { id: string; name: string; dist: number; bearing: number; height: number } | null;
  visited: number;
  totalHimals: number;
  /** Race progress (null outside a race). */
  race: RaceTelemetry | null;
}

export interface RaceTelemetry {
  phase: "countdown" | "racing" | "finished" | "spectating";
  courseName: string;
  /** Seconds until the start (countdown phase). */
  countdown: number;
  /** Race clock in ms (0 before the start; frozen at the finish). */
  timeMs: number;
  /** Gates passed and gates needed to finish. */
  k: number;
  total: number;
  lap: number;
  laps: number;
  loop: boolean;
  /** Next gate: straight-line distance (m), bearing (deg, 0 = north) and height difference (m). */
  gateDist: number;
  gateBearing: number;
  gateDy: number;
  /** Current position among racers (0 when unknown, e.g. solo). */
  position: number;
  racers: number;
  /** Respawn countdown in seconds after a crash (0 when flying). */
  respawnIn: number;
  online: boolean;
}

/** Screen-space name tag for another player's jet. */
export interface RemoteTag {
  slot: number;
  name: string;
  color: number;
  x: number;
  y: number;
  visible: boolean;
  dist: number;
  rank: number;
}

export interface RunSummary extends FlightRecord {
  newBest: boolean;
}

export interface EngineEvents {
  progress: { value: number; label: string };
  ready: void;
  error: { message: string };
  popup: { text: string; points: number; kind: "bonus" | "himal" | "combo" | "warn" };
  himal: { id: string; name: string; height: number };
  gate: { k: number; total: number; splitMs: number; finish: boolean };
  runEnd: RunSummary;
  crash: void;
  hint: { text: string };
  contextLost: boolean;
  action: Action; // one-shot actions the shell handles (pause, map, guide, theme, fullscreen)
  qualityChanged: { tier: number; scale: number };
  viewChanged: ViewMode;
  themeChanged: WorldThemeId;
}
