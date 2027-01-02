import type { AircraftId, PaintMod, SkinId } from "./aircraft/catalog";
// Shared types between the engine (src/game) and the React shell. No React or Three imports here.

export type GameMode = "mission" | "score" | "free" | "race" | "combat" | "dogfight" | "landing" | "challenge";
export type StartLocation = "kathmandu" | "lukla" | "pokhara-air" | "everest-air";
/** Airports that only the real world has. */
export type RealAirport =
  | "dhangadhi" | "surkhet" | "nepalgunj" | "simikot" | "jumla" | "lumbini" | "jomsom" | "pokhara" | "bharatpur" | "simara" | "janakpur" | "tumlingtar" | "biratnagar" | "bhadrapur";
export type Start = StartLocation | RealAirport;
export type ViewMode = "chase-near" | "chase-far" | "cockpit" | "wingtip" | "topdown" | "cinematic" | "freelook";
export const VIEW_MODES: ViewMode[] = ["chase-near", "chase-far", "cockpit", "wingtip", "topdown", "cinematic", "freelook"];
export type WorldThemeId = "morning" | "noon" | "sunset" | "night" | "snowy" | "auto";
export const WORLD_THEMES: WorldThemeId[] = ["morning", "noon", "sunset", "night", "snowy", "auto"];
export type UiTheme = "nepal" | "dark" | "light" | "contrast";
export type HudColor = "green" | "amber" | "cyan";
/** Post-processing colour grade presets. */
export type GradeId = "natural" | "military" | "golden" | "cold" | "storm" | "night";
export const GRADE_IDS: readonly GradeId[] = ["natural", "military", "golden", "cold", "storm", "night"];

/**
 * How much the flight computer helps. All three share the same alpha and G limits, so no level
 * flies faster or turns tighter than another (fair in races and dogfights):
 * - arcade: wings level themselves, banked turns hold the nose up, and the jet refuses to stall.
 * - assisted: the rate-command fly-by-wire on its own (the original handling).
 * - sim: less filtering (more inertia and overshoot) and harsher stalls with a wing drop.
 */
export type AssistLevel = "arcade" | "assisted" | "sim";
export const ASSIST_LEVELS: readonly AssistLevel[] = ["arcade", "assisted", "sim"];

export type QualityPreset = "auto" | "low" | "medium" | "high" | "ultra" | "cinematic";
export type Language = "en" | "ne";
export type ControlScheme = "auto" | "keyboard" | "touch";
export type TouchSteer = "joystick" | "drag" | "tilt";

export type Action =
  | "pitchUp" | "pitchDown" | "rollLeft" | "rollRight" | "yawLeft" | "yawRight"
  | "throttleUp" | "throttleDown" | "afterburner" | "view" | "map" | "pause" | "guide"
  | "fullscreen" | "theme" | "gear" | "mute"
  // combat, crew, formation and radio
  | "fire" | "missile" | "target" | "flares" | "formation" | "controls" | "radio" | "intercom";

export interface TouchGroupLayout { x: number; y: number; hidden: boolean }
export type TouchGroup = "stick" | "throttle" | "yaw" | "buttons";

export interface Settings {
  quality: QualityPreset;
  bloom: boolean;
  motionBlur: boolean;
  /** Colour grade used with post-processing (High and above). */
  grade: GradeId;
  showFps: boolean;
  volume: { master: number; engine: number; effects: number; music: number };
  muted: boolean;
  music: boolean;
  bindings: Record<Action, string[]>;
  invertY: boolean;
  /** Flight-computer help. */
  assist: AssistLevel;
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
  /** Less camera shake, gentler field-of-view changes and no screen flashes. */
  reducedMotion: boolean;
  /** Text size for the HUD, labels and menus (0.85..1.4). */
  hudScale: number;
  /** Send anonymous usage statistics (off also when the browser sends Do Not Track). */
  analytics: boolean;
  units: { speed: "kmh" | "mph"; alt: "m" | "ft" };
  language: Language;
  orientation: "landscape" | "any";
  copilotVoice: boolean;
  voice: {
    /** Voice chat in multiplayer rooms. */
    enabled: boolean;
    /** Crew intercom: always open (hot mic) or push-to-talk. */
    intercom: "open" | "ptt";
    /** In formation, the flight's channel is open (no button needed). */
    formationOpen: boolean;
    /** Radio effect (band-limited, static with distance) on other jets' voices. */
    radioFx: boolean;
    volume: number;
  };
  hints: boolean;
  /** Solo races: fly against a see-through ghost of your best run (kept in this browser). */
  raceGhost: boolean;
  startLocation: StartLocation;
  /** The same choice for the real world, which has more airports. */
  realStart: Start;
  /** Real world only: fly the mountain plane instead of the chosen jet. */
  mountainPlane: boolean;
  /** Real world only: show live aircraft instead of simulated ones; use Nepal's present time and weather. */
  liveTraffic: boolean;
  liveSky: boolean;
  tutorialDone: boolean;
  /** Hangar: the aircraft type and paint scheme to fly. */
  aircraft: AircraftId;
  skin: SkinId;
  /** Hangar: the player's own tweaks per paint (the curated paints themselves never change). */
  paintMods: Partial<Record<SkinId, PaintMod>>;
  /** Hangar: starred paints. */
  favPaints: SkinId[];
  /** Hangar: preview lighting. */
  hangarLight: HangarLight;
}

/** Hangar preview lighting: "world" keeps the current world theme. */
export type HangarLight = "world" | "daylight" | "golden" | "overcast" | "night";
export const HANGAR_LIGHTS: readonly HangarLight[] = ["world", "daylight", "golden", "overcast", "night"];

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
  /** Every place flown past (himals and landmarks), for the pilot's passport. Absent in old saves. */
  places?: string[];
  /** Sink rate at the last touchdown (m/s), when the flight ended landed. */
  landingSink?: number;
  outcome: "crashed" | "landed" | "completed" | "ended" | "timeup";
  /** Race runs: course, laps and finish time (ms, null when not finished). */
  race?: { course: string; laps: number; timeMs: number | null; gates: number; total: number; online: boolean; clean?: boolean };
  /** Distance flown (m). Absent in old saves. */
  distance?: number;
  /** Landing Challenge runs. */
  landing?: LandingRecord;
  /** Phase 10 challenge runs (airshow and the others). */
  challenge?: ChallengeRecord;
}

/** A challenge attempt (Aerobatic Airshow and the other Phase 10 challenges). */
export interface ChallengeRecord {
  kind: string;
  variant: string;
  difficulty: string;
  /** 0..10,000. */
  score: number;
  medal: "gold" | "silver" | "bronze" | null;
  fail: string | null;
  /** Headline numbers for the results screen. */
  stats: Array<{ label: string; value: string }>;
  parts: Array<{ label: string; points: number; max: number; detail: string }>;
}

/** Challenge HUD data (reused object). */
export interface ChallengeTelemetry {
  /** Panel: challenge name, then variant and difficulty. */
  title: string;
  sub: string;
  /** The big line (what to do now) and the line under it. */
  big: string;
  line: string;
  /** Progress, e.g. "3/5". */
  progress: string;
  /** Seconds left (-1 to hide). */
  timeLeft: number;
  /** Centre cue (judging calls, warnings). */
  cue: string;
  cueTone: "info" | "good" | "warn";
  /** Bottom status row. */
  status: string;
  statusTone: "info" | "good" | "warn";
  /** Show the on-screen marker (the engine projects the challenge's target into gateMarker). */
  marker: boolean;
  /** Distance to the target (m), and how far above (+) or below it is. */
  markerDist: number;
  markerDy: number;
}

/** A Landing Challenge attempt, as the results screen and the save keep it. */
export interface LandingRecord {
  approach: string;
  difficulty: string;
  /** 0..10,000. */
  score: number;
  medal: "gold" | "silver" | "bronze" | null;
  /** Why it failed, if it did (crash, short, offside, overrun, timeup). */
  fail: string | null;
  /** Touchdown: sink (m/s), metres from the aim point (+ past it), metres off the centreline (+ right), heading error (degrees). */
  sink: number | null;
  zone: number | null;
  centre: number | null;
  align: number | null;
  bounces: number;
  /** Metres rolled from touchdown to the stop (null if it never stopped). */
  rollout: number | null;
  hoops: number;
  hoopsTotal: number;
  /** Score breakdown for the results screen. */
  parts: Array<{ label: string; points: number; max: number; detail: string }>;
}

/** Landing Challenge HUD data (reused object). */
export interface LandingTelemetry {
  name: string;
  difficulty: string;
  phase: "approach" | "final" | "rollout" | "done";
  guidance: boolean;
  /** Metres to fly to the aim point. */
  toAim: number;
  glideDots: number;
  locDots: number;
  /** Turn to follow the path (degrees, + right). */
  steer: number;
  refKmh: number;
  /** Sink rate now (m/s, + down). */
  sink: number;
  timeLeft: number;
  hoops: number;
  hoopsTotal: number;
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
  /** Battle HUD data (null outside a battle). */
  combat: CombatTelemetry | null;
  /** Shared-jet seat (null when flying alone). */
  crew: CrewTelemetry | null;
  /** Formation autopilot (null when not in formation). */
  formation: FormationTelemetry | null;
  /** Landing Challenge (null outside it). */
  landing: LandingTelemetry | null;
  /** Phase 10 challenges (null outside them). */
  challenge: ChallengeTelemetry | null;
}

export interface CrewTelemetry {
  /** This seat flies the jet / works the weapons. */
  flying: boolean;
  weapons: boolean;
  pilot: string;
  wso: string;
  /** The other crew member asked for the controls. */
  request: boolean;
}

export interface FormationTelemetry {
  leader: string;
  /** Wing position: 1 right, 2 left, 3 far right, 4 far left. */
  pos: number;
  dist: number;
  locked: boolean;
}

/** A dot on the minimap / big map: another jet, a bandit or a missile. */
export interface MapContact {
  id: number;
  x: number;
  z: number;
  /** Radians, 0 = north (-Z), clockwise. */
  heading: number;
  /** traffic: simulated civil aircraft in the real world. */
  kind: "friend" | "enemy" | "leader" | "missile" | "threat" | "traffic";
  name: string;
  color: number;
}

export interface CombatMarker {
  id: number;
  kind: "bandit" | "enemy" | "friend";
  name: string;
  x: number;
  y: number;
  /** On screen (else: pinned to the screen edge toward it). */
  visible: boolean;
  dist: number;
  /** Health 0..1. */
  hp: number;
  target: boolean;
  locked: boolean;
}

export interface CombatTelemetry {
  active: boolean;
  mode: "combat" | "dogfight";
  hp: number;
  alive: boolean;
  respawnIn: number;
  ammo: number;
  missiles: number;
  flares: number;
  /** This seat works the weapons. */
  weapons: boolean;
  lock: "none" | "seek" | "locked";
  lockProgress: number;
  targetName: string;
  targetDist: number;
  /** Closest incoming missile: 0 none … 1 about to hit; bearing relative to the nose (deg, + right). */
  warning: number;
  warnBearing: number;
  /** Gun boresight and lead pipper (screen px). */
  bore: { x: number; y: number; visible: boolean };
  pipper: { x: number; y: number; visible: boolean };
  hitMarker: number;
  damage: number;
  /** The nose is on the lead pipper inside gun range: firing now hits. */
  gunSolution: boolean;
  /** Battle status line: wave and bandits left, team score or kills (from the server, once a second). */
  status: string;
  /** Missiles each jet carries in this room. */
  missileLoad: number;
  /** Our missiles in flight (screen position, distance to their target, seconds to impact). */
  shots: MissileTrack[];
}

export interface MissileTrack {
  id: number;
  x: number;
  y: number;
  visible: boolean;
  target: string;
  dist: number;
  tti: number;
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
  /** deltaMs: against the personal-best ghost at this gate (negative = ahead), when there is one. */
  gate: { k: number; total: number; splitMs: number; finish: boolean; deltaMs: number | null };
  runEnd: RunSummary;
  crash: void;
  hint: { text: string };
  contextLost: boolean;
  action: Action; // one-shot actions the shell handles (pause, map, guide, theme, fullscreen)
  /** auto: the game changed quality on its own (frame-rate guard), not the player. */
  qualityChanged: { tier: number; scale: number; auto: boolean };
  /** The jet left the ground for the first time this run. */
  takeoff: void;
  /** A run started (solo or online) in this mode. */
  runStart: { mode: GameMode };
  /** An in-flight feature was used (for usage statistics). */
  feature: { name: string };
  viewChanged: ViewMode;
  themeChanged: WorldThemeId;
}
