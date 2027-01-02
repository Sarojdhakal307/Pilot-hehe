import * as THREE from "three";
import { Emitter } from "./core/events";
import { clamp, damp, DEG, angleDiff, wrap360 } from "./core/math";
import type {
  EngineEvents, GameMode, GradeId, LandingTelemetry, Settings, Start, StartLocation, Telemetry, ViewMode, WorldThemeId, FlightRecord, Action,
} from "./types";
import { VIEW_MODES, WORLD_THEMES } from "./types";
import { loadTerrain } from "./terrain/format";
import { HeightField, applyFlatZones } from "./terrain/heightfield";
import type { Landscape } from "./terrain/surface";
import type { TerrainView } from "./terrain/view";
import { StreamedWorld } from "./stream/streamed";
import { tileSize } from "./stream/tiles";
import { AirportScene, pavementTexture } from "./effects/airport";
import { loadSatellite, satelliteRect } from "./world/satellite";
import { drawPavement, kathmanduAirport, type Airport, type Pavement } from "./world/airport";
import { stopsOnGround } from "./traffic/schedule";
import { BuildingLook } from "./stream/buildings";
import { TreeLook } from "./stream/trees";
import { realRunways } from "./world/runway";
import type { JetSpec } from "./physics/aero";
import { REAL_PROJECTION, type WorldProfile } from "./geo/worlds";
import { TerrainSystem } from "./terrain/chunks";
import { createStreamedMaterial, createTerrainMaterials, EARTH_CURVE, MAX_CITIES, type TerrainUniforms } from "./terrain/material";
import { Environment } from "./effects/environment";
import type { ThemeParams } from "./world/themes";
import { createNoiseTexture } from "./effects/noiseTexture";
import { Sky } from "./effects/sky";
import { Clouds, SnowPlumes, createCumulusTexture, createPuffTexture } from "./effects/clouds";
import { Explosion, Snowfall, SpeedLines } from "./effects/particles";
import { Trail } from "./effects/trails";
import { Trees, CityLights, BrakeChute, Runways, Beacons } from "./effects/ground";
import { PostFX, type PhotoPass } from "./effects/postfx";
import { Aircraft } from "./physics/flight";
import { airDensity, msToKmh, speedOfSound } from "./physics/aero";
import { JetModel } from "./aircraft/jetModel";
import { EnvProbe } from "./effects/envmap";
import { AIRCRAFT, chosenAircraft, isAircraft, isSkin, paintKey, type AircraftId, type PaintMod, type SkinId } from "./aircraft/catalog";
import { CameraRig } from "./camera/cameraRig";
import { Input } from "./input/input";
import { buffetAmount, rollAmount, touchdownIntensity } from "./audio/mix";
import { AudioSystem } from "./audio/audio";
import { ScoreKeeper } from "./scoring/scoring";
import { modeModule, type ModeHost, type ModeModule } from "./modes";
import { QualityManager, TIERS } from "./quality/quality";
import { HIMALS, PLACES, CITIES, type Place } from "./himals/himals";
import { runwaysWorld, runwayZones, crestLine, headingVector, type RunwayWorld } from "./world/world";
import { Gates } from "./race/gates";
import { COURSES, RaceTracker, buildCourse, gateIndexFor, gridSlot, respawnPoint, type BuiltCourse, type CourseId } from "./race/courses";
import { RemotePlayers } from "./net/remotes";
import { Fleet } from "./traffic/fleet";
import { LiveFeed, type LiveState } from "./live/feed";
import { LiveTraffic } from "./live/liveTraffic";
import { liveSky } from "./live/sky";
import { GhostRecorder, ghostPose, type GhostData, type GhostPose } from "./race/ghost";
import { TAPE_HZ, TapeRecorder, tapePose, tapeDuration, emptyPose, TF_AB, TF_GEAR, TF_GROUND, type Tape, type TapeEvent } from "./replay/tape";
import type { ReplayCam } from "./camera/cameraRig";
import { APPROACHES, DIFFICULTY, approachSpeed, approachStart, fullPath, landingFrame, pathMarks, withFlaps, type ApproachId, type LandingDifficulty } from "./landing/landing";
import { ApproachHoops } from "./landing/hoops";
import type { LandingRun } from "./modes/landing";
import type { ChallengeRun } from "./modes/challenge";
import { SESSIONS } from "./challenge/registry";
import { CHALLENGE_HOOP_RADIUS, type ChallengeCtx, type ChallengeWeather } from "./challenge/session";
import type { ChallengeDifficulty, ChallengeKind } from "./challenge/defs";
import type { NetClient } from "./net/client";
import { FLAG_AB, FLAG_CRASHED, FLAG_GEAR, FLAG_GROUND, FLAG_RESPAWN, STATE_HZ, type Handoff, type StateTuple } from "./net/protocol";
import { INTERP_DELAY_MS, type Pose } from "./net/interp";
import type { ChallengeTelemetry, CombatMarker, MapContact, CrewTelemetry, FormationTelemetry, RaceTelemetry, RemoteTag } from "./types";
import { CombatController, type BattleKind, type CombatHost } from "./combat/controller";
import { CombatFx } from "./combat/effects";
import { arenaSpawn, type Spawn } from "./combat/arena";
import { ENT_ID_BASE, HOSTILE_FORCE, RESPAWN_MS } from "./combat/weapons";
import { FormationAutopilot, type LeaderState } from "./flight/formation";

const STEP = 1 / 120;
const RESPAWN_SECONDS = 2.5;
const RACE_SPEED = 190;

export interface PlaceWorld extends Place {
  x: number;
  y: number;
  z: number;
}

/** Implemented by the React HUD; called once per rendered frame with mutable data (no allocations). */
export interface HudSink {
  update(t: Telemetry, labels: Float32Array, fx: ScreenFx, dt: number): void;
}

export interface ScreenFx {
  sunX: number;
  sunY: number;
  sunVis: number;
  gTunnel: number; // 0..1 grey-out at high G
  redout: number; // 0..1 at strong negative G
  flash: number; // crash / sonic boom flash
}

export interface EngineOptions {
  container: HTMLElement;
  settings: Settings;
  isMobile: boolean;
  world: WorldProfile;
}

export interface BattleOptions {
  mode: BattleKind;
  start: StartLocation;
  /** Spawn index (the jet's order in the room). */
  index: number;
  /** Battle start on the server clock (ms). */
  startAt: number;
  clock: () => number;
}

export interface BattleRun extends BattleOptions {
  respawnIn: number;
  deaths: number;
  goShown: boolean;
  countdownShown: number;
}

export interface RaceOptions {
  course: BuiltCourse;
  /** Grid slot (0-based) behind the start line. */
  slot: number;
  /** Start time on `clock`'s timeline (ms). */
  startAt: number;
  /** Race clock in ms: performance.now() solo, the server clock online. */
  clock: () => number;
  online: boolean;
  /** Joined mid-race: fly the course unranked. */
  spectating?: boolean;
}

export interface RaceRun extends RaceOptions {
  tracker: RaceTracker;
  finishMs: number | null;
  /** Solo runs: records this run as a ghost, and the personal-best ghost to race against. */
  rec: GhostRecorder | null;
  ghost: GhostData | null;
  /** The finished run's ghost (solo, once over the line). */
  ghostOut: GhostData | null;
  /** No crash or terrain strike so far. */
  clean: boolean;
  /** Last tracked point (for gate crossing). */
  lx: number; ly: number; lz: number; lt: number;
  respawnIn: number;
  countdownShown: number;
  goShown: boolean;
}

type State = "loading" | "attract" | "playing" | "paused" | "crashed" | "ended" | "replay";

interface ReplayRun {
  tape: Tape;
  /** Seconds into the tape. */
  t: number;
  speed: number;
  paused: boolean;
  /** Next event to fire. */
  ev: number;
  /** State to return to. */
  from: State;
  /** Between a crash and a respawn the jet is gone. */
  hidden: boolean;
  cam: ReplayCam;
  endsInCrash: boolean;
}

/** Replay playback, for the controls. */
export interface ReplayInfo {
  t: number;
  duration: number;
  paused: boolean;
  speed: number;
  cam: ReplayCam;
  events: readonly TapeEvent[];
}

/** Photo mode settings (photo mode only: none of this touches normal play). */
export interface PhotoSettings {
  /** Depth of field: 0 off .. 1 strongest. */
  aperture: number;
  /** Focus distance in metres; 0 focuses on the jet. */
  focus: number;
  /** Motion blur: shutter open time, 0 off .. 1 (1/15 s). */
  shutter: number;
  grade: GradeId;
  /** Exposure in stops, -2..2. */
  exposure: number;
  /** Vignette 0..1 (added to the grade's own). */
  vignette: number;
}

export const DEFAULT_PHOTO: PhotoSettings = { aperture: 0.35, focus: 0, shutter: 0.4, grade: "natural", exposure: 0, vignette: 0 };

interface AcSnap {
  pos: THREE.Vector3; vel: THREE.Vector3; quat: THREE.Quaternion; prevPos: THREE.Vector3; prevQuat: THREE.Quaternion; rates: THREE.Vector3;
  throttle: number; afterburner: boolean; gearDown: boolean; gearT: number; onGround: boolean; agl: number; mach: number; gForce: number; alpha: number;
  surfaces: { aileron: number; elevator: number; rudder: number };
}

function snapAircraft(ac: Aircraft): AcSnap {
  return {
    pos: ac.pos.clone(), vel: ac.vel.clone(), quat: ac.quat.clone(), prevPos: ac.prevPos.clone(), prevQuat: ac.prevQuat.clone(), rates: ac.rates.clone(),
    throttle: ac.throttle, afterburner: ac.afterburner, gearDown: ac.gearDown, gearT: ac.gearT, onGround: ac.onGround, agl: ac.agl, mach: ac.mach,
    gForce: ac.gForce, alpha: ac.alpha, surfaces: { ...ac.surfaces },
  };
}

function restoreAircraft(ac: Aircraft, s: AcSnap): void {
  ac.pos.copy(s.pos); ac.vel.copy(s.vel); ac.quat.copy(s.quat); ac.prevPos.copy(s.prevPos); ac.prevQuat.copy(s.prevQuat); ac.rates.copy(s.rates);
  ac.throttle = s.throttle; ac.afterburner = s.afterburner; ac.gearDown = s.gearDown; ac.gearT = s.gearT; ac.onGround = s.onGround;
  ac.agl = s.agl; ac.mach = s.mach; ac.gForce = s.gForce; ac.alpha = s.alpha;
  Object.assign(ac.surfaces, s.surfaces);
}

const _v = new THREE.Vector3(), _v2 = new THREE.Vector3(), _q = new THREE.Quaternion(), _euler = new THREE.Euler(0, 0, 0, "YXZ");
const _up = new THREE.Vector3(), _right = new THREE.Vector3(), _fwd = new THREE.Vector3();
const _cv = new THREE.Vector3();
const _vaporLight = new THREE.Color(), _vaporAmb = new THREE.Color();
const _state: StateTuple = [0, 0, 0, 0, 0, 0, 1, 0, 0, 0];
const _pose: Pose = { x: 0, y: 0, z: 0, qx: 0, qy: 0, qz: 0, qw: 1, speed: 0, throttle: 0, flags: 0 };
const _vel = { x: 0, y: 0, z: 0 };
const COMPASS = ["north", "north-east", "east", "south-east", "south", "south-west", "west", "north-west"];

export class Engine {
  readonly events = new Emitter<EngineEvents>();
  readonly input = new Input();
  readonly audio = new AudioSystem();
  readonly telemetry: Telemetry = {
    score: 0, multiplier: 1, combo: 0, agl: 0, msl: 0, speed: 0, heading: 0, pitch: 0, roll: 0, throttle: 0, afterburner: false,
    gForce: 1, gearDown: true, onGround: false, stall: false, pullUp: false, outOfBounds: false, mach: 0, fps: 60, timeLeft: -1,
    x: 0, z: 0, nearest: null, visited: 0, totalHimals: HIMALS.length, race: null, combat: null, crew: null, formation: null, landing: null, challenge: null,
  };
  readonly fx: ScreenFx = { sunX: 0, sunY: 0, sunVis: 0, gTunnel: 0, redout: 0, flash: 0 };
  /** Per place: screen x, screen y (CSS px), visible (0/1), distance (m). */
  labels = new Float32Array(PLACES.length * 4);
  places: PlaceWorld[] = [];
  runways: RunwayWorld[] = [];
  hf: Landscape | null = null;
  state: State = "loading";
  mode: GameMode = "free";
  /** The rules of the current mode (see modes/). */
  private run: ModeModule = modeModule("free");
  private readonly modeHost: ModeHost = this.buildModeHost();
  /** Visited flags for PLACES in the current run. */
  visited: boolean[] = PLACES.map(() => false);

  private settings: Settings;
  private opts: EngineOptions;
  private renderer!: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private rig: CameraRig;
  private env = new Environment();
  private terrain: TerrainView | null = null;
  private terrainUniforms: TerrainUniforms | null = null;
  /** How fast distant ground drops away (the real world is round; the classic one is flat). */
  private curve = 0;
  /** Simulated air traffic (real world only), and its clock when flying alone (ms). */
  private fleet: Fleet | null = null;
  /** Live aircraft and weather (real world only, when the player asks for them). */
  private liveFeed: LiveFeed | null = null;
  private liveTraffic: LiveTraffic | null = null;
  private liveSkyOn = false;
  private soloClock = Date.now();
  private disposables: Array<{ dispose(): void }> = [];
  private satellite: Awaited<ReturnType<typeof loadSatellite>> | null = null;
  /** Real world only. Called again after a lost graphics context, because the decoded pictures aren't kept. */
  private loadSatellite: (() => void) | null = null;
  private sky!: Sky;
  private clouds!: Clouds;
  private plumes: SnowPlumes | null = null;
  private explosion!: Explosion;
  private snow!: Snowfall;
  private speedLines!: SpeedLines;
  private trailL!: Trail;
  private trailR!: Trail;
  private contrail!: Trail;
  /** Smoothed cloud immersion of the camera, 0..1. */
  private cloudK = 0;
  private trees!: Trees;
  private cityLights: CityLights | null = null;
  private runwayFx: Runways | null = null;
  private airport: { plan: Airport; pave: Pavement } | null = null;
  private airportFx: AirportScene | null = null;
  private chuteFx: BrakeChute | null = null;
  private beacons: Beacons | null = null;
  private post: PostFX | null = null;
  /** A post-processing pipeline whose shaders are still compiling (see switchPost). */
  private postNext: PostFX | null = null;
  private postJob = 0;
  private envProbe: EnvProbe | null = null;
  private envAcc = 0;
  private jet = new JetModel();
  /** National accent on a jet of our own (others see us in our player colour). */
  private static readonly OWN_ACCENT = 0xc8102e;
  private gates = new Gates();
  /** Landing Challenge: the attempt in progress, its approach hoops and HUD data. */
  private landing: LandingRun | null = null;
  private hoops = new ApproachHoops();
  private landingTm: LandingTelemetry = {
    name: "", difficulty: "", phase: "approach", guidance: true, toAim: 0, glideDots: 0, locDots: 0, steer: 0, refKmh: 0, sink: 0, timeLeft: -1, hoops: 0, hoopsTotal: 0,
  };
  /** Phase 10 challenges: the attempt, its HUD data, weather, marker target, rings and gates. */
  private challenge: ChallengeRun | null = null;
  private challengeTm: ChallengeTelemetry = {
    title: "", sub: "", big: "", line: "", progress: "", timeLeft: -1, cue: "", cueTone: "info", status: "", statusTone: "info", marker: false, markerDist: 0, markerDy: 0,
  };
  private cWeather: ChallengeWeather = { fog: 0, snow: 0, turbulence: 0 };
  private cTarget: THREE.Vector3 | null = null;
  private cHoops = new ApproachHoops(CHALLENGE_HOOP_RADIUS);
  private cHoopNext = 0;
  private cGateK = -1;
  private cGroup = new THREE.Group();
  private readonly challengeCtx: ChallengeCtx = this.buildChallengeCtx();
  private remotes: RemotePlayers;
  private remoteExplosion: Explosion | null = null;
  private net: NetClient | null = null;
  private netOffs: Array<() => void> = [];
  private stateAcc = 0;
  private respawnFlagUntil = 0;
  private race: RaceRun | null = null;
  /** Ghost for the next solo race (set before startRace), and its see-through jet. */
  private nextGhost: GhostData | null = null;
  private ghostJet: JetModel | null = null;
  private ghostMat: THREE.MeshBasicMaterial | null = null;
  private ghostPose: GhostPose = { x: 0, y: 0, z: 0, qx: 0, qy: 0, qz: 0, qw: 1 };
  private battle: BattleRun | null = null;
  private combat: CombatController | null = null;
  /** Which seat we're in: the jet's owner slot, and whether we fly it / work its weapons. */
  private seat = { aboard: false, flying: true, weapons: true, owner: -1 };
  private crewTm: CrewTelemetry = { flying: true, weapons: true, pilot: "", wso: "", request: false };
  private crewRequest: { from: number; flyer: number; gunner: number } | null = null;
  private pendingHandoff: Handoff | null = null;
  private tookControlAt = -99;
  private mirrorHas = false;
  private formation = new FormationAutopilot();
  private formTm: FormationTelemetry = { leader: "", pos: 0, dist: 0, locked: false };
  private formLeader: LeaderState = { pos: new THREE.Vector3(), quat: new THREE.Quaternion(), vel: new THREE.Vector3() };
  private formOverride = 0;
  /** Leader we're formating on (owner slot), from the room. */
  private formSlot: number | null = null;
  private formPos = 0;
  private formValid = false;
  private battleSpawn: Spawn | null = null;

  private raceTm: RaceTelemetry = {
    phase: "countdown", courseName: "", countdown: 0, timeMs: 0, k: 0, total: 0, lap: 1, laps: 1, loop: false,
    gateDist: 0, gateBearing: 0, gateDy: 0, position: 0, racers: 0, respawnIn: 0, online: false,
  };
  /** Solo race clock (ms): stops while paused, unlike performance.now(). */
  private soloMs = 0;
  /** Online sessions never freeze the simulation: "pause" only hands the stick to neutral. */
  private onlineHold = false;
  private ac = new Aircraft();
  private quality: QualityManager;
  private score: ScoreKeeper;
  private hud: HudSink | null = null;
  private raf = 0;
  private last = 0;
  private acc = 0;
  private time = 0;
  private disposed = false;
  private abort = new AbortController();
  private resizeObs: ResizeObserver | null = null;
  private renderPos = new THREE.Vector3();
  private renderQuat = new THREE.Quaternion();
  private ownView = { pos: this.renderPos, quat: this.renderQuat, vel: new THREE.Vector3(), alive: true };
  private viewport = { w: 1, h: 1 };
  private lastRebake = 0;
  private pausedFrame = 0;

  // run state
  private runTime = 0;
  private stats = { maxSpeed: 0, minAgl: Infinity, maxAgl: 0, distance: 0 };
  private valleyTimer = 0;
  private valley = false;
  private pullUpTimer = 0;
  private boomArmed = true;
  private audioGear = true;
  private tookOff = false;
  private crashTimer = 0;
  private landedTimer = 0;
  private completeTimer = -1;
  private hintTimer = 0;
  private highTimer = 0;
  private stallHintAt = -99;
  private hapticAt = -99;
  private touchedDown = false;
  /** Sink rate (m/s) at the latest touchdown. */
  private lastSink = 0;
  private runEnded = false;

  // attract mode
  private attractCurve: THREE.CatmullRomCurve3 | null = null;
  private attractT = 0;
  private attractY = 4000;
  private attractBank = 0;
  private attractPrevHeading = 0;

  /** The flight so far (last 5 minutes), for replays. */
  private tape = new TapeRecorder();
  private replay: ReplayRun | null = null;
  private replayPose = emptyPose();
  /** Aircraft state before a replay took it over, put back afterwards. */
  private acSnap: AcSnap | null = null;
  /** A saved replay put on the aircraft it was flown with. */
  private replayLook = false;
  /** Photo mode (from a replay or a paused solo flight). */
  private photo: PhotoSettings | null = null;
  private photoPass: PhotoPass = { aperture: 0, focus: 30, jetDist: 30, shift: new THREE.Vector3(), jetShift: new THREE.Vector3(), exposure: 1, vignette: 0 };
  private pointers = new Map<number, { x: number; y: number }>();
  private pinch = 0;

  constructor(opts: EngineOptions) {
    this.opts = opts;
    this.settings = opts.settings;
    this.quality = new QualityManager(opts.settings.quality, opts.isMobile);
    this.ac.assist = opts.settings.assist;
    this.setLook(this.ownCraft, opts.settings.skin, Engine.OWN_ACCENT, opts.settings.paintMods[opts.settings.skin]);
    this.rig = new CameraRig(1);
    this.remotes = new RemotePlayers((at) => {
      this.remoteExplosion?.trigger(at);
      if (at.distanceTo(this.rig.camera.position) < 6000) this.audio.explosion();
    });
    this.score = new ScoreKeeper((text, points, kind) => {
      this.events.emit("popup", { text, points, kind });
      if (kind !== "warn") this.audio.bonus();
    });
    // moments worth finding on the replay timeline
    this.events.on("gate", (e) => this.tape.mark(e.finish ? "finish" : "gate"));
    this.events.on("himal", () => this.tape.mark("place"));
  }

  // ---------------------------------------------------------------- lifecycle

  async init(): Promise<void> {
    const { container } = this.opts;
    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.opts.isMobile, powerPreference: "high-performance", stencil: false, preserveDrawingBuffer: false,
    });
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    const canvas = this.renderer.domElement;
    canvas.style.width = "100%";
    canvas.style.height = "100%";
    canvas.style.display = "block";
    canvas.style.touchAction = "none";
    container.appendChild(canvas);
    canvas.addEventListener("webglcontextlost", this.onContextLost);
    canvas.addEventListener("webglcontextrestored", this.onContextRestored);
    canvas.addEventListener("pointerdown", this.onCanvasPointerDown);
    canvas.addEventListener("wheel", this.onCanvasWheel, { passive: false });
    window.addEventListener("pointercancel", this.onCanvasPointerUp);
    window.addEventListener("pointermove", this.onCanvasPointerMove);
    window.addEventListener("pointerup", this.onCanvasPointerUp);

    this.scene.fog = this.env.fog;
    this.envProbe = new EnvProbe(this.renderer, this.env);
    this.scene.add(this.env.sunLight, this.env.sunLight.target, this.env.hemiLight, this.rig.camera);
    this.env.setTheme(this.settings.worldTheme, true);
    this.input.applySettings(this.settings);
    this.input.attach(window);
    this.input.onAction = (a) => this.handleAction(a);

    this.resizeObs = new ResizeObserver(() => this.resize());
    this.resizeObs.observe(container);
    this.resize();

    this.events.emit("progress", { value: 0.02, label: "Downloading Himalayan terrain…" });
    if (this.opts.world.id === "real") await this.loadReal();
    else await this.loadClassic();
    if (this.disposed) return;
    this.events.emit("progress", { value: 0.66, label: "Preparing shaders…" });
    await this.warmShaders();
    if (this.disposed) return;
    this.events.emit("progress", { value: 0.7, label: "Building terrain…" });

    // start the loop (menu flyover) and wait until the first terrain rings have streamed in
    this.startAttract();
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.frame);
    await new Promise<void>((resolve) => {
      const id = window.setInterval(() => {
        this.events.emit("progress", { value: 0.7 + this.terrain!.initialProgress * 0.28, label: "Building terrain…" });
      }, 150);
      const done = () => { clearInterval(id); resolve(); };
      this.abort.signal.addEventListener("abort", done);
      this.terrain!.onInitialReady = done;
    });
    if (this.disposed) return;
    this.events.emit("progress", { value: 1, label: "Ready" });
    this.events.emit("ready", undefined);
  }

  /** The 3x compressed map: one file with the whole country. */
  private async loadClassic(): Promise<void> {
    const data = await loadTerrain(this.opts.world.terrainUrl, (f) => this.events.emit("progress", { value: 0.02 + f * 0.6, label: "Downloading Himalayan terrain…" }), this.abort.signal);
    if (this.disposed) return;
    this.events.emit("progress", { value: 0.64, label: "Shaping the mountains…" });
    await new Promise((r) => setTimeout(r, 0));

    const zones = runwayZones(data.header);
    applyFlatZones(data.header, data.heights, zones);
    const hf = new HeightField(data.header, data.heights, data.water, zones);
    this.hf = hf;
    this.runways = runwaysWorld(data.header);
    this.places = PLACES.map((p) => this.placeWorld(hf, p));
    const noise = createNoiseTexture();
    const mats = createTerrainMaterials(this.env, data.header, data.water, noise);
    this.disposables.push(noise, mats.near, mats.far, mats.waterTex);
    const { cities, discs } = this.placeCities(hf, mats.uniforms, data.header.compression);
    this.terrain = new TerrainSystem(hf, mats.near, mats.far, TIERS[this.quality.tier].terrain, discs);
    this.buildWorld(hf, cities);
  }

  /** Nepal at true scale: tiles streamed around the camera. */
  private async loadReal(): Promise<void> {
    const world = await StreamedWorld.open(this.opts.world.terrainUrl, REAL_PROJECTION, this.abort.signal);
    if (this.disposed) return;
    this.curve = EARTH_CURVE;
    this.env.useReal();
    const noise = createNoiseTexture();
    const look = createStreamedMaterial(this.env, noise, tileSize(world.frame, world.manifest.maxZ));
    const plan = kathmanduAirport(REAL_PROJECTION), pave = drawPavement(plan), paved = pavementTexture(pave);
    this.airport = { plan, pave };
    look.stream.uAirport.value = paved.texture;
    look.stream.uAirportRect.value = paved.rect;
    this.disposables.push(noise, look.material, look.waterTex, look.blank, paved.texture);
    // not waited for: the ground is drawn without it until it is there
    this.loadSatellite = () => {
      const s = look.stream, old = this.satellite;
      s.uSat.value = 0;
      s.uSatLight.value = s.uSatColour.value = look.blank;
      this.satellite = null;
      old?.light.dispose();
      old?.colour.dispose();
      loadSatellite(this.quality.tier >= 2, this.abort.signal).then((got) => {
        if (this.disposed || this.satellite) { got.light.dispose(); got.colour.dispose(); return; }
        this.satellite = got;
        s.uSatLight.value = got.light;
        s.uSatColour.value = got.colour;
        s.uSatRect.value = satelliteRect(REAL_PROJECTION);
        s.uSat.value = 1;
      }).catch((e) => { if (!this.disposed) console.warn("No satellite ground colour:", e); });
    };
    this.loadSatellite();
    const { cities } = this.placeCities(world, look.uniforms, 1);
    this.terrain = world;
    this.runways = realRunways(REAL_PROJECTION);
    await world.start({ material: look.material, ...look.stream, buildings: new BuildingLook(this.env, EARTH_CURVE), trees: new TreeLook(this.env, EARTH_CURVE) }, TIERS[this.quality.tier].terrain, this.runways,
      (f) => this.events.emit("progress", { value: 0.02 + f * 0.6, label: "Downloading Himalayan terrain…" }));
    if (this.disposed) return;
    this.hf = world;
    this.places = PLACES.map((p) => {
      const peak = world.manifest.peaks[p.id];
      const strip = p.id === "lukla" ? this.runways.find((r) => r.id === "lukla") : undefined;
      const at = strip ?? world.projection.toWorld(peak?.lon ?? p.lon, peak?.lat ?? p.lat);
      return { ...p, x: at.x, y: p.height, z: at.z };
    });
    this.buildWorld(world, cities);
  }

  /** City positions for ground colour, lights and tree clearings. */
  private placeCities(ground: Landscape, uniforms: TerrainUniforms, compression: number) {
    this.terrainUniforms = uniforms;
    const cities = CITIES.slice(0, MAX_CITIES).map((c) => {
      const p = ground.projection.toWorld(c.lon, c.lat);
      return { x: p.x, z: p.z, r: (c.r * 1000) / compression, lights: c.lights };
    });
    cities.forEach((c, i) => uniforms.uCities.value[i].set(c.x, c.z, c.r, 0));
    const crest = crestLine(ground.projection, compression);
    uniforms.uCrest.value.set(crest.a, crest.b);
    return { cities, discs: new Float32Array(cities.flatMap((c) => [c.x, c.z, c.r * 0.7])) };
  }

  /**
   * Turn post-processing on or off without a freeze. The other pipeline draws the world with
   * different shader variants, so those are compiled in the background first (in parallel where
   * the driver allows) while the current pipeline keeps drawing, and only then swapped in.
   */
  private switchPost(want: boolean, msaa: number, immediate: boolean): void {
    const r = this.renderer;
    if (!r) return;
    const job = ++this.postJob;
    this.postNext?.dispose();
    this.postNext = null;
    if (want === !!this.post) return;
    if (want) {
      const next = new PostFX(r, msaa);
      next.setGrade(this.settings.grade);
      if (immediate) { this.post = next; return; }
      this.postNext = next;
      void this.compileFor(next).then(() => {
        if (job !== this.postJob || this.disposed) return;
        this.postNext = null;
        this.post = next;
        next.setGrade(this.settings.grade);
        next.bloom = this.settings.bloom ? this.env.params.bloom : 0;
        this.resize();
      });
    } else {
      const drop = () => { this.post?.dispose(); this.post = null; this.resize(); };
      if (immediate) { drop(); return; }
      void this.compileFor(null).then(() => { if (job === this.postJob && !this.disposed) drop(); });
    }
  }

  /** Compile every shader the given pipeline (null: drawing straight to the screen) will need. */
  private async compileFor(post: PostFX | null): Promise<void> {
    const r = this.renderer;
    if (!r || !this.terrain) return;
    // stand-ins for objects that only appear later (terrain chunks stream in from workers)
    const extra = new THREE.Group();
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 0, 1], 3));
    geo.setAttribute("normal", new THREE.Float32BufferAttribute([0, 1, 0, 0, 1, 0, 0, 1, 0], 3));
    for (const m of this.terrain.materials) extra.add(new THREE.Mesh(geo, m));
    // the reflection probe turns on the env-map variant of every lit material: bake it first
    this.env.update(0, this.time);
    if (this.envProbe && !this.scene.environment) this.scene.environment = this.envProbe.update();
    this.scene.updateMatrixWorld(true);
    try {
      const before = new Set(r.info.programs ?? []);
      const job = post
        ? post.warm(this.scene, this.rig.camera, extra)
        : Promise.all([r.compileAsync(this.scene, this.rig.camera), r.compileAsync(extra, this.rig.camera, this.scene)]);
      // compileAsync only watches each material's current program, and mid-flight the next frame
      // switches materials back to the variant on screen: wait for every new program instead
      const fresh = (r.info.programs ?? []).filter((pr) => !before.has(pr)) as unknown as { isReady(): boolean }[];
      const linked = new Promise<void>((res) => {
        // without KHR_parallel_shader_compile there is no way to ask, so don't wait
        if (!r.extensions.has("KHR_parallel_shader_compile")) { res(); return; }
        const check = () => { if (fresh.every((pr) => pr.isReady())) res(); else setTimeout(check, 16); };
        check();
      });
      // never hold the game hostage: a driver without parallel compile just carries on
      await Promise.race([Promise.all([job, linked]), new Promise((res) => setTimeout(res, 15000))]);
    } catch {
      // compiling early is an optimisation; the first draw compiles anything that failed here
    }
    geo.dispose();
  }

  /**
   * Compiles the programs the first frames need in parallel (KHR_parallel_shader_compile) while the
   * loading screen is up. Without this, each program links synchronously on its first draw, which
   * froze the main thread for several seconds on a cold shader cache.
   */
  private async warmShaders(): Promise<void> {
    const t0 = performance.now();
    await this.compileFor(this.post);
    this.shaderWarmMs = Math.round(performance.now() - t0);
  }

  /** How long the shader warm-up took at load (diagnostics). */
  shaderWarmMs = 0;

  dispose(): void {
    this.disposed = true;
    this.abort.abort();
    cancelAnimationFrame(this.raf);
    this.resizeObs?.disconnect();
    this.input.detach();
    this.audio.dispose();
    window.removeEventListener("pointermove", this.onCanvasPointerMove);
    window.removeEventListener("pointerup", this.onCanvasPointerUp);
    window.removeEventListener("pointercancel", this.onCanvasPointerUp);
    if (this.renderer) {
      const c = this.renderer.domElement;
      c.removeEventListener("webglcontextlost", this.onContextLost);
      c.removeEventListener("webglcontextrestored", this.onContextRestored);
      c.removeEventListener("pointerdown", this.onCanvasPointerDown);
      c.removeEventListener("wheel", this.onCanvasWheel);
    }
    this.terrain?.dispose();
    for (const d of this.disposables) d.dispose();
    this.satellite?.light.dispose();
    this.satellite?.colour.dispose();
    this.jet.dispose();
    this.ghostJet?.dispose();
    this.ghostMat?.dispose();
    this.gates.dispose();
    this.hoops.dispose();
    this.cHoops.dispose();
    this.remotes.dispose();
    this.combat?.dispose();
    this.detachNet();
    this.post?.dispose();
    this.postNext?.dispose();
    this.envProbe?.dispose();
    if (this.renderer) {
      this.renderer.dispose();
      this.renderer.forceContextLoss();
      this.renderer.domElement.remove();
    }
    this.events.clear();
    this.scene.clear();
  }

  setHud(h: HudSink | null): void {
    this.hud = h;
  }

  private placeWorld(hf: HeightField, p: Place): PlaceWorld {
    const w = hf.projection.toWorld(p.lon, p.lat);
    let x = w.x, z = w.z, y = hf.heightAt(x, z);
    if (p.kind === "himal") {
      // snap to the highest terrain nearby (the grid smooths summits slightly off their true spot)
      for (let dz = -1500; dz <= 1500; dz += 150) for (let dx = -1500; dx <= 1500; dx += 150) {
        const h = hf.heightAt(w.x + dx, w.z + dz);
        if (h > y) { y = h; x = w.x + dx; z = w.z + dz; }
      }
    }
    return { ...p, x, y, z };
  }

  private buildWorld(hf: Landscape, cities: Array<{ x: number; z: number; r: number; lights: number }>): void {
    const tier = TIERS[this.quality.tier];
    const puff = createPuffTexture(), cumulus = this.curve ? createCumulusTexture() : null;
    this.disposables.push(puff);
    if (cumulus) this.disposables.push(cumulus);
    const terrain = this.terrain!;
    this.scene.add(terrain.group);
    this.env.update(0, 0);
    terrain.setSun(this.env.uniforms.uSunDir.value);
    this.env.bakedSun.copy(this.env.uniforms.uSunDir.value);

    this.sky = new Sky(this.env);
    this.clouds = cumulus ? new Clouds(this.env, cumulus, 1500, true) : new Clouds(this.env, puff);
    this.explosion = new Explosion(this.env, puff);
    this.remoteExplosion = new Explosion(this.env, puff, 160);
    this.snow = new Snowfall(this.env);
    this.speedLines = new SpeedLines(this.env);
    // vortex cores: thin camera-facing tubes that only spread a little before fading
    this.trailL = new Trail(80, 0.24, 1.5, 0xffffff, 0.03, 2.2, true);
    this.trailR = new Trail(80, 0.24, 1.5, 0xffffff, 0.03, 2.2, true);
    this.contrail = new Trail(120, 1.2, 6, 0xf4f6fa, 0.08);
    this.trees = new Trees(this.curve ? 1 : tier.trees); // the real world draws its own
    // the streamed world lights its real buildings and towns instead
    const real = this.opts.world.id === "real";
    this.cityLights = new CityLights(this.env, hf, real ? [] : cities, real ? 0 : tier.villages);
    this.runwayFx = new Runways(this.runways);
    this.runwayFx.curve = this.curve;
    if (this.curve) {
      this.chuteFx = new BrakeChute();
      this.scene.add(this.chuteFx.group);
      this.disposables.push(this.chuteFx);
      this.fleet = new Fleet(hf.projection, this.runways);
      this.fleet.curve = this.curve;
      this.scene.add(this.fleet.group);
      this.disposables.push(this.fleet);
      this.airportFx = new AirportScene(this.env, this.curve, this.airport!.plan, this.airport!.pave, this.fleet.parkedModels, stopsOnGround(hf.projection));
      this.scene.add(this.airportFx.group);
      this.disposables.push(this.airportFx);
      const live = this.liveTraffic = new LiveTraffic(hf.projection);
      this.liveFeed = new LiveFeed((d) => live.receive(d.planes!, d.now));
      this.syncLiveSky(true);
    }
    const himalPlaces = this.places.filter((p) => p.kind === "himal");
    this.plumes = new SnowPlumes(this.env, puff, himalPlaces.map((p) => new THREE.Vector3(p.x, p.y, p.z)));
    this.beacons = new Beacons(this.places.map((p) => new THREE.Vector3(p.x, p.y + 50, p.z)));
    this.beacons.curve = this.curve;
    for (const o of [this.sky.mesh, this.clouds.mesh, this.explosion.mesh, this.snow.points, this.speedLines.mesh, this.trailL.mesh,
      this.trailR.mesh, this.contrail.mesh, this.trees.group, this.cityLights.points, this.runwayFx.group, this.plumes.mesh, this.beacons.group, this.jet.group,
      this.gates.group, this.hoops.group, this.cHoops.group, this.cGroup, this.remotes.group, this.remoteExplosion.mesh]) {
      this.scene.add(o);
    }
    this.disposables.push(this.sky, this.clouds, this.explosion, this.snow, this.speedLines, this.trailL, this.trailR, this.contrail,
      this.trees, this.cityLights, this.runwayFx, this.plumes, this.beacons, this.remoteExplosion);
    this.combat = new CombatController(this.combatHost(), new CombatFx(this.env, puff));
    this.scene.add(this.combat.group);
    this.applyTier(true);
  }

  // ---------------------------------------------------------------- settings / quality

  applySettings(s: Settings): void {
    const prev = this.settings;
    this.settings = s;
    this.ac.assist = s.assist;
    this.rig.reducedMotion = s.reducedMotion;
    this.input.applySettings(s);
    this.audio.setVolumes(s);
    if (s.quality !== prev.quality) {
      this.quality.setPreset(s.quality, this.opts.isMobile);
      this.applyTier();
    }
    if (this.post) {
      this.post.bloom = s.bloom ? this.env.params.bloom : 0;
      this.post.blur = 0;
      this.post.setGrade(s.grade);
    }
    const theme = this.previewTheme ?? s.worldTheme;
    if (theme !== this.env.theme) this.env.setTheme(theme);
    this.syncLiveSky();
    if (s.aircraft !== prev.aircraft || s.mountainPlane !== prev.mountainPlane || paintKey(s.skin, s.paintMods[s.skin]) !== paintKey(prev.skin, prev.paintMods[prev.skin])) {
      this.net?.setPlane(this.ownCraft, s.skin, this.ownMod());
      this.syncSeat();
    }
    if (s.view !== this.rig.mode && (this.state === "playing" || this.state === "paused")) this.rig.setMode(s.view, this.ac.pos);
  }

  /** immediate: build the post pipeline now (at load, where warmShaders follows). */
  private applyTier(immediate = false, auto = false): void {
    const tier = TIERS[this.quality.tier];
    this.terrain?.setQuality(tier.terrain);
    this.jet.setDetail(this.quality.tier);
    this.remotes?.setDetail(this.quality.tier);
    this.trees?.setCapacity(tier.trees);
    if (this.plumes) this.plumes.mesh.visible = tier.plumes;
    // true distances are three times the classic map's: see further, or the great peaks would never show
    const far = tier.far * (this.opts.world.id === "real" ? 1.6 : 1);
    this.rig.camera.far = far;
    this.env.uniforms.uFar.value = far;
    this.switchPost(tier.postfx || !!this.photo, tier.msaa, immediate);
    if (this.post) this.post.bloom = this.settings.bloom ? this.env.params.bloom : 0;
    this.resize();
    this.events.emit("qualityChanged", { tier: this.quality.tier, scale: this.quality.scale, auto });
  }

  private resize(): void {
    if (!this.renderer) return;
    const el = this.opts.container;
    const w = Math.max(1, el.clientWidth), h = Math.max(1, el.clientHeight);
    this.viewport.w = w;
    this.viewport.h = h;
    const tier = TIERS[this.quality.tier];
    const dpr = window.devicePixelRatio || 1;
    const cap = Math.min(tier.pixelRatioCap, this.opts.isMobile ? 1.5 : 2.5);
    // supersampling renders above the screen's density (sharper edges and distant detail)
    const pr = Math.min(tier.supersample ? Math.max(dpr * 1.5, 1.5) : dpr, cap) * this.quality.scale;
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(w, h, false);
    this.rig.camera.aspect = w / h;
    this.rig.camera.updateProjectionMatrix();
    this.post?.setSize(Math.floor(w * pr), Math.floor(h * pr));
  }

  // ---------------------------------------------------------------- runs

  /** Switch to a mode's rules; the previous mode drops its own state. */
  private enterMode(mode: GameMode): void {
    this.tookOff = false;
    this.events.emit("runStart", { mode });
    const next = modeModule(mode);
    if (next !== this.run) this.run.teardown(this.modeHost);
    this.run = next;
    this.mode = mode;
  }

  private buildModeHost(): ModeHost {
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const self = this;
    return {
      get ac() { return self.ac; },
      get audio() { return self.audio; },
      get events() { return self.events; },
      get fx() { return self.fx; },
      get score() { return self.score; },
      get places() { return self.places; },
      get visited() { return self.visited; },
      get state() { return self.state; },
      get runTime() { return self.runTime; },
      get touchedDown() { return self.touchedDown; },
      get valley() { return self.valley; },
      get race() { return self.race; },
      get battle() { return self.battle; },
      get net() { return self.net; },
      get raceTm() { return self.raceTm; },
      get landing() { return self.landing; },
      get landingTm() { return self.landingTm; },
      get challenge() { return self.challenge; },
      get challengeTm() { return self.challengeTm; },
      get challengeCtx() { return self.challengeCtx; },
      get lastSink() { return self.lastSink; },
      get completeTimer() { return self.completeTimer; },
      set completeTimer(v: number) { self.completeTimer = v; },
      get landedTimer() { return self.landedTimer; },
      set landedTimer(v: number) { self.landedTimer = v; },
      haptic: (pattern) => self.haptic(pattern),
      finish: (outcome) => self.finish(outcome),
      clearRace: () => { self.race = null; self.gates.setCourse(null); },
      clearBattle: () => self.endCombat(),
      clearLanding: () => self.clearLanding(),
      clearChallenge: () => self.clearChallenge(),
    };
  }

  private buildChallengeCtx(): ChallengeCtx {
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const self = this;
    return {
      get ac() { return self.ac; },
      get hf() { return self.hf!; },
      get audio() { return self.audio; },
      get fx() { return self.fx; },
      get places() { return self.places; },
      get runways() { return self.runways; },
      get runTime() { return self.runTime; },
      get lastSink() { return self.lastSink; },
      get weather() { return self.cWeather; },
      get time() { return self.time; },
      get renderLag() { return Math.max(0, STEP - self.acc); },
      get group() { return self.cGroup; },
      popup: (text, kind) => self.events.emit("popup", { text, points: 0, kind }),
      haptic: (p) => self.haptic(p),
      setTarget: (p) => { self.cTarget = p ? (self.cTarget ?? new THREE.Vector3()).set(p.x, p.y, p.z) : null; },
      setHoops: (h) => { self.cHoops.set(h); self.cHoopNext = 0; },
      setNextHoop: (i) => { self.cHoopNext = i; },
      setCourse: (c) => { self.gates.setCourse(c); self.cGateK = c ? 0 : -1; },
      setNextGate: (k) => { self.cGateK = k; },
    };
  }

  startRun(mode: GameMode, start: Start): void {
    const hf = this.hf;
    if (!hf) return;
    this.enterMode(mode);
    let x = 0, z = 0, y = 0, heading = 0, speed = 0, onGround = true;
    const r = this.runways.find((rw) => rw.id === start);
    if (r) {
      const at = this.lineUp(r);
      // friends starting together line up one behind the other (the classic world keeps its one spot)
      const queue = this.curve && this.online ? Math.max(0, this.net!.jetSlot) * (r.length < 1000 ? 18 : 40) : 0;
      x = at.x + Math.sin(r.heading) * queue;
      z = at.z - Math.cos(r.heading) * queue;
      heading = r.heading;
      y = hf.heightAt(x, z) + 2.3;
    } else {
      const at = this.airStart(start);
      x = at.x;
      z = at.z;
      heading = at.heading;
      // clear everything along the first 6 km of the flight path (Khumbu walls rise fast)
      const d = headingVector(heading);
      let clear = hf.heightAt(x, z) + 700;
      for (let s = 0; s <= 6000; s += 250) {
        for (const side of [-600, 0, 600]) {
          clear = Math.max(clear, hf.heightAt(x + d.x * s - d.z * side, z + d.z * s + d.x * side) + 350);
        }
      }
      y = clear;
      speed = AIRCRAFT[this.ownCraft].spec.propSpeed ? 75 : 190;
      onGround = false;
    }
    this.ac.reset(x, y, z, heading, speed, onGround);
    this.input.reset(onGround ? 0 : 0.75);
    this.score.reset();
    // the landmark you start at counts as already visited: no free bonus for spawning there
    this.visited = this.places.map((p) => p.kind !== "himal" && Math.hypot(x - p.x, z - p.z) < 2600);
    this.runTime = 0;
    this.stats = { maxSpeed: 0, minAgl: Infinity, maxAgl: 0, distance: 0 };
    this.crashTimer = 0;
    this.landedTimer = 0;
    this.completeTimer = -1;
    this.hintTimer = 8;
    this.highTimer = 0;
    this.touchedDown = false;
    this.runEnded = false;
    this.boomArmed = true;
    this.tape.clear();
    this.trailL.clear();
    this.trailR.clear();
    this.contrail.clear();
    this.jet.group.visible = true;
    this.acc = 0;
    this.renderPos.copy(this.ac.pos);
    this.renderQuat.copy(this.ac.quat);
    this.rig.setMode(this.settings.view, this.ac.pos, true);
    this.state = "playing";
    this.input.flightEnabled = true;
    this.input.actionsEnabled = true;
    this.audio.unlock();
    const where = r?.name ? r.name : start === "kathmandu" ? "Kathmandu runway 02" : start === "lukla" ? "Lukla runway 06" : "the air";
    this.events.emit("hint", { text: onGround ? `Cleared for take-off from ${where}. Full throttle, then pull up gently.` : "You have control. Dive low for maximum points!" });
  }

  /**
   * Landing Challenge: airborne at the start of the approach, on the path, at approach speed.
   * Cadet starts with the gear down and hoops to fly through; Ace has neither hoops nor guidance.
   */
  startLanding(approachId: ApproachId, difficulty: LandingDifficulty): void {
    const hf = this.hf;
    const a = APPROACHES[approachId], diff = DIFFICULTY[difficulty];
    const rw = this.runways.find((r) => r.id === a.runway);
    if (!hf || !a || !diff || !rw) return;
    this.enterMode("landing");
    const frame = landingFrame(rw, a.reverse);
    const s = approachStart(a, frame);
    const baseSpec = AIRCRAFT[this.settings.aircraft].spec, flapSpec = withFlaps(baseSpec);
    const ref = approachSpeed(flapSpec, frame.level);
    // gear up (Pilot, Ace) means no flaps yet, so the start is faster: slowing down is part of the job
    this.ac.reset(s.x, s.y, s.z, s.heading, (diff.gearDown ? ref : approachSpeed(baseSpec, frame.level)) + 8, false);
    this.ac.spec = diff.gearDown ? flapSpec : baseSpec;
    // start trimmed on the path
    const n = fullPath(a)[1];
    this.trimAircraft(s.heading, Math.atan2(a.path[0][2] - n[2], Math.hypot(n[0] - a.path[0][0], n[1] - a.path[0][1])));
    if (diff.gearDown) { this.ac.gearDown = true; this.ac.gearT = 1; }
    this.input.reset(0.4);
    this.score.reset();
    const hoops = diff.guidance ? pathMarks(a, frame, 420, 250) : null;
    this.hoops.set(hoops);
    this.landing = {
      approach: a, difficulty, frame, refSpeed: ref, baseSpec, flapSpec, hoops: hoops ? this.hoops : null, nextHoop: 0, hoopsHit: 0,
      touchdown: null, bounces: 0, inAir: false, stopTimer: 0, stopped: false, rollout: 0, fail: null, endTimer: -1, score: null, gustT: 0,
    };
    this.visited = this.places.map(() => false); // the landing mode never visits places: no bonuses, no passport stamps
    this.runTime = 0;
    this.stats = { maxSpeed: 0, minAgl: Infinity, maxAgl: 0, distance: 0 };
    this.crashTimer = 0;
    this.landedTimer = 0;
    this.completeTimer = -1;
    this.hintTimer = 9999;
    this.highTimer = 0;
    this.touchedDown = false;
    this.runEnded = false;
    this.boomArmed = true;
    this.tape.clear();
    this.trailL.clear();
    this.trailR.clear();
    this.contrail.clear();
    this.jet.group.visible = true;
    this.acc = 0;
    this.renderPos.copy(this.ac.pos);
    this.renderQuat.copy(this.ac.quat);
    this.rig.setMode(this.settings.view, this.ac.pos, true);
    this.state = "playing";
    this.input.flightEnabled = true;
    this.input.actionsEnabled = true;
    this.audio.unlock();
    this.events.emit("hint", { text: diff.gearDown ? `${a.name}: follow the hoops down to the runway.` : `${a.name}: lower the gear (G) and follow the path down.` });
  }

  /** Nose up at the angle of attack that holds the jet on a straight path descending at `descent` (rad). */
  private trimAircraft(heading: number, descent: number): void {
    const sp = this.ac.spec, v = this.ac.speed;
    const cl = (sp.mass * 9.81 * Math.cos(descent)) / (0.5 * airDensity(this.ac.pos.y) * v * v * sp.wingArea);
    const alpha = Math.min(sp.alphaStall * 0.7, cl / sp.clAlpha);
    _euler.set(alpha - descent, -heading, 0, "YXZ");
    this.ac.quat.setFromEuler(_euler);
    this.ac.vel.set(Math.sin(heading) * Math.cos(descent), -Math.sin(descent), -Math.cos(heading) * Math.cos(descent)).multiplyScalar(v);
    this.ac.prevQuat.copy(this.ac.quat);
  }

  /** A Phase 10 challenge: the kind's session picks the start; the rest is shared. */
  startChallenge(kind: ChallengeKind, variant: string, difficulty: ChallengeDifficulty): void {
    const hf = this.hf;
    const make = SESSIONS[kind];
    if (!hf || !make) return;
    this.enterMode("challenge");
    this.clearChallenge(); // a restart stays in the same mode, so the old attempt is dropped here
    this.ac.spec = AIRCRAFT[this.settings.aircraft].spec;
    const session = make(this.challengeCtx, variant, difficulty);
    const s = session.start;
    this.ac.reset(s.x, s.y, s.z, s.heading, s.speed, false);
    this.trimAircraft(s.heading, 0);
    if (s.gearDown) { this.ac.gearDown = true; this.ac.gearT = 1; }
    this.input.reset(s.throttle ?? 0.75);
    this.score.reset();
    this.challenge = { kind, variant, difficulty, session, endTimer: -1, decided: false, fail: null, timeLeftAtEnd: 0 };
    this.visited = this.places.map(() => false); // challenges never visit places
    this.runTime = 0;
    this.stats = { maxSpeed: 0, minAgl: Infinity, maxAgl: 0, distance: 0 };
    this.crashTimer = 0;
    this.landedTimer = 0;
    this.completeTimer = -1;
    this.hintTimer = 9999;
    this.highTimer = 0;
    this.touchedDown = false;
    this.runEnded = false;
    this.boomArmed = true;
    this.tape.clear();
    this.trailL.clear();
    this.trailR.clear();
    this.contrail.clear();
    this.jet.group.visible = true;
    this.acc = 0;
    this.renderPos.copy(this.ac.pos);
    this.renderQuat.copy(this.ac.quat);
    this.rig.setMode(this.settings.view, this.ac.pos, true);
    this.state = "playing";
    this.input.flightEnabled = true;
    this.input.actionsEnabled = true;
    this.audio.unlock();
    this.events.emit("hint", { text: session.hint });
  }

  /** Drops the challenge attempt, its visuals and its weather. */
  private clearChallenge(): void {
    this.challenge?.session.dispose(this.challengeCtx);
    this.challenge = null;
    this.cWeather.fog = 0;
    this.cWeather.snow = 0;
    this.cWeather.turbulence = 0;
    this.cTarget = null;
    this.cHoops.set(null);
    if (this.cGateK >= 0 && !this.race) this.gates.setCourse(null);
    this.cGateK = -1;
  }

  /** Time trial (solo) or a networked race: grid start, countdown, gates, respawns. */
  startRace(opts: RaceOptions): void {
    const hf = this.hf;
    if (!hf) return;
    this.enterMode("race");
    const g = gridSlot(opts.course, opts.slot);
    this.ac.reset(g.x, g.y, g.z, g.heading, RACE_SPEED, false);
    this.input.reset(0.75);
    this.score.reset();
    this.visited = this.places.map(() => false); // checkpoints are skipped in races (see gameplay)
    this.runTime = 0;
    this.stats = { maxSpeed: 0, minAgl: Infinity, maxAgl: 0, distance: 0 };
    this.crashTimer = 0;
    this.landedTimer = 0;
    this.completeTimer = -1;
    this.hintTimer = 9999;
    this.highTimer = 0;
    this.touchedDown = false;
    this.runEnded = false;
    this.boomArmed = true;
    this.tape.clear();
    this.trailL.clear();
    this.trailR.clear();
    this.contrail.clear();
    this.jet.group.visible = true;
    this.acc = 0;
    this.renderPos.copy(this.ac.pos);
    this.renderQuat.copy(this.ac.quat);
    this.rig.setMode(this.settings.view, this.ac.pos, true);
    this.state = "playing";
    this.onlineHold = false;
    this.input.flightEnabled = true;
    this.input.actionsEnabled = true;
    this.audio.unlock();
    if (!opts.online) {
      // solo: a clock that stops while paused; startAt is relative to now
      const lead = opts.startAt - opts.clock();
      this.soloMs = 0;
      opts = { ...opts, clock: () => this.soloMs, startAt: lead };
    }
    const solo = !opts.online && !opts.spectating;
    this.race = {
      ...opts, tracker: new RaceTracker(opts.course), finishMs: null,
      rec: solo ? new GhostRecorder() : null, ghost: solo ? this.nextGhost : null, ghostOut: null, clean: true,
      lx: g.x, ly: g.y, lz: g.z, lt: opts.clock(), respawnIn: 0, countdownShown: 99, goShown: false,
    };
    this.gates.setCourse(opts.course);
    this.raceTm.courseName = opts.course.def.name;
    this.raceTm.total = opts.course.total;
    this.raceTm.laps = opts.course.laps;
    this.raceTm.loop = opts.course.def.loop;
    if (opts.spectating) this.events.emit("hint", { text: "A race is under way: fly the course — you'll race in the next round." });
  }

  /** The personal-best ghost to race against in the next solo race (null for none). */
  setGhost(g: GhostData | null): void {
    this.nextGhost = g;
  }

  /** The ghost of the solo race that just finished, if it was completed. */
  get finishedGhost(): GhostData | null {
    return this.race?.ghostOut ?? null;
  }

  /** The see-through jet that flies the ghost's line (built once, on first use). */
  private updateGhost(night: number): void {
    const r = this.race;
    const show = !!r?.ghost && (this.state === "playing" || this.state === "crashed" || this.state === "paused") && r.goShown
      && ghostPose(r.ghost, r.clock() - r.startAt, this.ghostPose);
    if (!show) { if (this.ghostJet) this.ghostJet.group.visible = false; return; }
    if (this.ghostJet && this.ghostJet.aircraft !== this.settings.aircraft) {
      this.scene.remove(this.ghostJet.group);
      this.ghostJet.dispose();
      this.ghostJet = null;
    }
    if (!this.ghostJet) {
      const jet = new JetModel({ aircraft: this.settings.aircraft, skin: "himal", flag: false });
      jet.setDetail(0);
      this.ghostMat = new THREE.MeshBasicMaterial({ color: 0xa8ecff, transparent: true, opacity: 0.42, depthWrite: false });
      // keep the airframe, drop flames, lights and glows: one shared translucent material
      jet.group.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        const mat = m.material as THREE.Material;
        if (mat instanceof THREE.MeshStandardMaterial) m.material = this.ghostMat!;
        else m.visible = false;
        m.castShadow = false;
        m.receiveShadow = false;
      });
      jet.update({ aileron: 0, elevator: 0, rudder: 0 }, 0, 0.8, false, 0, night);
      this.ghostJet = jet;
      this.scene.add(jet.group);
    }
    const g = this.ghostJet, p = this.ghostPose;
    g.group.visible = true;
    g.group.position.set(p.x, p.y, p.z);
    g.group.quaternion.set(p.qx, p.qy, p.qz, p.qw);
  }

  /** True while the race countdown holds the jet on the grid. */
  private get raceHold(): boolean {
    const r = this.race;
    return !!r && !r.spectating && r.clock() < r.startAt;
  }

  /** Co-op against AI waves, or a dogfight: airborne spawn in the arena, countdown, weapons. */
  startBattle(opts: BattleOptions): void {
    const hf = this.hf;
    if (!hf) return;
    this.enterMode(opts.mode);
    this.spawnInArena(opts, opts.index);
    this.score.reset();
    this.visited = this.places.map(() => true); // no sightseeing bonuses in a fight
    this.runTime = 0;
    this.stats = { maxSpeed: 0, minAgl: Infinity, maxAgl: 0, distance: 0 };
    this.completeTimer = -1;
    this.hintTimer = 9999;
    this.runEnded = false;
    this.tape.clear();
    this.onlineHold = false;
    this.battle = { ...opts, respawnIn: 0, deaths: 0, goShown: false, countdownShown: 99 };
    this.combat?.start(opts.mode);
    this.rig.setMode(this.settings.view, this.ac.pos, true);
    this.audio.unlock();
  }

  private spawnInArena(opts: BattleOptions, index: number): void {
    const s = arenaSpawn(this.hf!, opts.start, index, opts.mode === "combat" ? "coop" : "ffa");
    this.battleSpawn = s;
    this.ac.reset(s.x, s.y, s.z, s.heading, 215, false);
    this.input.reset(0.8);
    this.crashTimer = 0;
    this.landedTimer = 0;
    this.touchedDown = false;
    this.boomArmed = true;
    this.trailL.clear();
    this.trailR.clear();
    this.contrail.clear();
    this.jet.group.visible = true;
    this.acc = 0;
    this.renderPos.copy(this.ac.pos);
    this.renderQuat.copy(this.ac.quat);
    this.state = "playing";
    this.input.flightEnabled = !this.onlineHold;
    this.input.actionsEnabled = true;
    this.formation.reset();
  }

  /** Holds the jet at its spawn until the battle starts. */
  private get battleHold(): boolean {
    const b = this.battle;
    return !!b && b.clock() < b.startAt;
  }

  /** The room's battle is over: stop fighting (the results screen takes over). */
  endBattle(): void {
    if (!this.battle) return;
    this.endCombat();
    this.runEnded = true;
    this.state = "ended";
    this.input.flightEnabled = false;
    this.audio.setWarning(false);
  }

  private endCombat(): void {
    this.battle = null;
    this.battleSpawn = null;
    if (this.combat?.active) this.combat.stop();
  }

  /** Back in the arena after being shot down (the server revives us on FLAG_RESPAWN). */
  private battleRespawn(): void {
    const b = this.battle!;
    b.deaths++;
    this.spawnInArena(b, b.index + b.deaths * 3);
    this.respawnFlagUntil = this.time + 0.5;
    b.respawnIn = 0;
    this.combat?.rearm();
    this.tape.markNext("respawn");
    this.rig.setMode(this.settings.view, this.ac.pos, true);
    this.events.emit("popup", { text: "BACK IN THE FIGHT", points: 0, kind: "warn" });
  }

  /** Countdown to the battle start (s), or 0. */
  get battleCountdown(): number {
    const b = this.battle;
    return b ? Math.max(0, (b.startAt - b.clock()) / 1000) : 0;
  }

  /** Distance from our jet to another jet (owner slot), or Infinity. */
  distanceTo(slot: number): number {
    const p = this.remotes.poseOf(slot);
    return p ? p.pos.distanceTo(this.renderPos) : Infinity;
  }

  /** The seat we're in (for the shell). */
  get seatInfo(): { aboard: boolean; flying: boolean; weapons: boolean } {
    return this.seat;
  }

  get combatMarkers(): CombatMarker[] {
    return this.combat?.markers ?? [];
  }

  // ---------------------------------------------------------------- combat host

  private combatHost(): CombatHost {
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const self = this;
    return {
      get net() { return self.net!; },
      audio: this.audio,
      popup: (text, kind) => this.events.emit("popup", { text, points: 0, kind }),
      shake: (a) => this.rig.shake(a),
      flash: (a) => { this.fx.flash = Math.max(this.fx.flash, a); },
      remotePose: (slot) => this.remotes.poseOf(slot),
      own: () => {
        const o = this.ownView;
        o.vel.copy(this.ac.vel);
        o.alive = this.state !== "crashed";
        return o;
      },
      shotDown: () => this.shotDown(),
      nameOf: (id) => this.nameOf(id),
    };
  }

  private nameOf(id: number): string {
    if (id >= ENT_ID_BASE) return this.combat?.banditName(id) ?? HOSTILE_FORCE.callsigns[id % HOSTILE_FORCE.callsigns.length];
    const players = this.net?.room?.players ?? [];
    const p = players.find((q) => q.slot === id);
    if (!p) return "";
    const mate = p.seat2 !== null ? players.find((q) => q.slot === p.seat2) : undefined;
    return mate ? `${p.name} & ${mate.name}` : p.name;
  }

  private shotDown(): void {
    if (this.state === "playing") {
      this.crash();
      if (this.battle) this.battle.respawnIn = RESPAWN_MS / 1000;
    }
  }

  // ---------------------------------------------------------------- crews

  /** Hangar: orbit the camera around our jet (menu background only). */
  /** Hangar camera: drag to orbit, zoom, reset and automatic turning. */
  showcaseOrbit(dx: number, dy: number): void { this.rig.showcaseOrbit(dx, dy); }
  showcaseZoom(f: number): void { this.rig.showcaseZoom(f); }
  showcaseReset(): void { this.rig.showcaseReset(); }
  setShowcaseAuto(on: boolean): void { this.rig.showAuto = on; }

  /**
   * Hangar preview lighting: a world theme shown while the hangar is open, or null to return to
   * the player's own world theme.
   */
  /** A lighting preview the hangar holds over the world theme (null: show the world theme). */
  private previewTheme: WorldThemeId | null = null;
  setPreviewTheme(theme: WorldThemeId | null): void {
    this.previewTheme = theme;
    const want = theme ?? this.settings.worldTheme;
    if (want !== this.env.theme) this.env.setTheme(want);
    this.syncLiveSky();
  }

  /** Nepal's real time of day and weather, when chosen. The hangar's preview lighting goes first. */
  private syncLiveSky(instant = false): void {
    const on = !!this.liveFeed && this.settings.liveSky && !this.previewTheme;
    if (on === this.liveSkyOn) return;
    this.liveSkyOn = on;
    const feed = this.liveFeed;
    this.env.setLive(on ? (out: ThemeParams) => liveSky(feed!.now(), feed!.weather, out) : null, instant);
  }

  /** Whether the aircraft around us are live, and why not when they were asked for. */
  get liveAircraft(): LiveState {
    return this.liveFeed?.planes ?? "off";
  }

  setShowcase(on: boolean): void {
    this.rig.setShowcase(on, this.renderPos);
  }

  /** The aircraft we chose for this world. */
  private get ownCraft(): AircraftId {
    return chosenAircraft(this.settings, this.opts.world.id);
  }

  /** Our tweaks on the paint we picked, if any. */
  private ownMod(): PaintMod | undefined {
    return this.settings.paintMods[this.settings.skin];
  }

  /** Builds the jet we fly (or ride in) for an aircraft type and paint, and flies it with that type's performance. */
  private setLook(aircraft: AircraftId, skin: SkinId, accent: number, mod?: PaintMod): void {
    if (this.jet.aircraft !== aircraft || this.jet.skinKey !== paintKey(skin, mod)) {
      const old = this.jet;
      const next = new JetModel({ aircraft, skin, accent, mod });
      next.setDetail(this.quality.tier);
      next.group.visible = old.group.visible;
      next.group.position.copy(old.group.position);
      next.group.quaternion.copy(old.group.quaternion);
      if (old.group.parent) old.group.parent.add(next.group);
      old.group.removeFromParent();
      old.dispose();
      this.jet = next;
    } else this.jet.setLivery(accent);
    this.ac.spec = AIRCRAFT[aircraft].spec;
  }

  /** Reads our seat (pilot / weapons) and formation from the room. */
  private syncSeat(): void {
    const net = this.net, seat = this.seat;
    const me = net?.meInfo, jet = net?.jetInfo;
    const wasFlying = seat.flying;
    if (!net || !me || !jet) {
      seat.aboard = false; seat.flying = true; seat.weapons = true; seat.owner = -1;
      this.crewRequest = null;
      this.setLook(this.ownCraft, this.settings.skin, Engine.OWN_ACCENT, this.ownMod());
    } else {
      seat.aboard = jet.seat2 !== null;
      seat.owner = jet.slot;
      seat.flying = jet.flyer === net.slot;
      seat.weapons = jet.gunner === net.slot;
      if (!seat.aboard) this.crewRequest = null;
      // the shared jet wears its owner's colours; a jet of our own keeps the national livery
      if (jet.slot === net.slot) this.setLook(this.ownCraft, this.settings.skin, Engine.OWN_ACCENT, this.ownMod());
      else this.setLook(jet.aircraft, jet.skin, jet.color, jet.mod);
      const name = (s: number) => net.room?.players.find((q) => q.slot === s)?.name ?? "";
      this.crewTm.pilot = name(jet.flyer);
      this.crewTm.wso = name(jet.gunner);
    }
    this.crewTm.flying = seat.flying;
    this.crewTm.weapons = seat.weapons;
    this.crewTm.request = !!this.crewRequest;
    if (wasFlying && !seat.flying) this.mirrorHas = false;
    // formation, as the server has it
    const fw = seat.flying && jet ? jet.formWith : null;
    if (fw !== this.formSlot) {
      this.formation.reset();
      if (fw === null && this.formSlot !== null) this.input.controls.throttle = clamp(this.ac.throttle, 0, 1);
      this.formSlot = fw;
      this.formOverride = 0;
    }
    this.formPos = jet?.formPos ?? 0;
  }

  /** The jet's state for the next pilot (we hand over the controls). */
  private makeHandoff(): Handoff {
    const ac = this.ac, p = ac.pos, q = ac.quat, v = ac.vel;
    return [p.x, p.y, p.z, q.x, q.y, q.z, q.w, v.x, v.y, v.z, clamp(ac.throttle, 0, 1), ac.gearDown ? 1 : 0];
  }

  /** We have the stick: continue from the jet's state as the last pilot left it. */
  private takeControls(hs: Handoff | null): void {
    const ac = this.ac, hf = this.hf;
    if (hs && hf) {
      ac.pos.set(hs[0], hs[1], hs[2]);
      ac.quat.set(hs[3], hs[4], hs[5], hs[6]).normalize();
      ac.vel.set(hs[7], hs[8], hs[9]);
      ac.throttle = hs[10];
      ac.gearDown = hs[11] > 0.5;
      ac.gearT = ac.gearDown ? 1 : 0;
      ac.rates.set(0, 0, 0);
      ac.prevPos.copy(ac.pos);
      ac.prevQuat.copy(ac.quat);
      const agl = ac.pos.y - hf.heightAt(ac.pos.x, ac.pos.z);
      ac.onGround = agl < 3 && ac.speed < 60;
      ac.everAirborne = true;
      this.renderPos.copy(ac.pos);
      this.renderQuat.copy(ac.quat);
    }
    this.acc = 0;
    this.input.reset(clamp(ac.throttle, 0, 1));
    this.tookControlAt = this.time;
    if (this.state === "playing") this.events.emit("popup", { text: "YOU HAVE CONTROL", points: 0, kind: "combo" });
  }

  /** The Controls key: accept a swap, offer one, or ask for the stick. */
  private controlsAction(): void {
    const net = this.net, jet = net?.jetInfo;
    if (!net || !jet || jet.seat2 === null) {
      this.events.emit("popup", { text: "FLYING SOLO", points: 0, kind: "warn" });
      return;
    }
    const me = net.slot, other = jet.slot === me ? jet.seat2 : jet.slot;
    const req = this.crewRequest;
    if (req) {
      net.roles(req.flyer, req.gunner, this.seat.flying ? this.makeHandoff() : null);
      this.crewRequest = null;
      this.crewTm.request = false;
      return;
    }
    if (this.seat.flying) {
      net.roles(other, me, this.makeHandoff());
      this.events.emit("popup", { text: "SWAP OFFERED", points: 0, kind: "warn" });
    } else {
      net.roles(me, other, null);
      this.events.emit("popup", { text: "CONTROLS REQUESTED", points: 0, kind: "warn" });
    }
  }

  /** Back seat: the jet moves as its pilot flies it (the owner's snapshots). */
  private updateMirror(dt: number): void {
    const net = this.net, hf = this.hf, ac = this.ac;
    const st = net?.players.get(this.seat.owner);
    if (!net || !hf || !st) return;
    const t = net.serverNow() - INTERP_DELAY_MS;
    if (!st.buffer.sample(t, _pose)) return;
    ac.prevPos.copy(ac.pos);
    ac.prevQuat.copy(ac.quat);
    ac.pos.set(_pose.x, _pose.y, _pose.z);
    ac.quat.set(_pose.qx, _pose.qy, _pose.qz, _pose.qw);
    if (st.buffer.velocity(t, _vel)) {
      // felt load factor from the change of velocity across the jet's up axis
      _v.set(_vel.x - ac.vel.x, _vel.y - ac.vel.y, _vel.z - ac.vel.z).divideScalar(Math.max(dt, 1e-3));
      _up.set(0, 1, 0).applyQuaternion(ac.quat);
      const g = 1 + _v.dot(_up) / 9.81;
      ac.gForce += (clamp(g, -3, 10) - ac.gForce) * damp(4, dt);
      ac.vel.set(_vel.x, _vel.y, _vel.z);
    }
    ac.throttle = _pose.throttle;
    ac.afterburner = (_pose.flags & FLAG_AB) !== 0;
    ac.gearDown = (_pose.flags & FLAG_GEAR) !== 0;
    ac.gearT += ((ac.gearDown ? 1 : 0) - ac.gearT) * damp(2, dt);
    ac.onGround = (_pose.flags & FLAG_GROUND) !== 0;
    ac.agl = ac.pos.y - hf.heightAt(ac.pos.x, ac.pos.z);
    ac.mach = ac.speed / speedOfSound(ac.pos.y);
    if (!this.mirrorHas) {
      this.mirrorHas = true;
      ac.prevPos.copy(ac.pos);
      ac.prevQuat.copy(ac.quat);
    }
    this.renderPos.copy(ac.pos);
    this.renderQuat.copy(ac.quat);
  }

  /** The jet we're in is flying (not destroyed) according to the server. */
  private ownerAlive(): boolean {
    const st = this.net?.players.get(this.seat.owner);
    if (!st || st.hp <= 0) return false;
    return st.buffer.sample(this.net!.serverNow() - INTERP_DELAY_MS, _pose) && (_pose.flags & FLAG_CRASHED) === 0;
  }

  // ---------------------------------------------------------------- formation

  /** The Formation key: join the nearest friendly jet ahead, or break away. */
  private formationAction(): void {
    const net = this.net, jet = net?.jetInfo;
    if (!net || !jet) {
      this.events.emit("popup", { text: "FORMATION NEEDS AN ONLINE ROOM", points: 0, kind: "warn" });
      return;
    }
    if (!this.seat.flying) {
      this.events.emit("popup", { text: "ONLY THE PILOT CAN FORMATE", points: 0, kind: "warn" });
      return;
    }
    if (jet.formWith !== null || this.formSlot !== null) {
      this.breakFormation("FORMATION BREAK");
      return;
    }
    if (this.mode === "dogfight") {
      this.events.emit("popup", { text: "NO FORMATIONS IN A DOGFIGHT", points: 0, kind: "warn" });
      return;
    }
    const ac = this.ac;
    if (ac.spec.fixedGear) {
      this.events.emit("popup", { text: "TOO SLOW FOR FORMATION", points: 0, kind: "warn" });
      return;
    }
    _fwd.set(0, 0, -1).applyQuaternion(ac.quat);
    let best: number | null = null, bestScore = Infinity;
    for (const p of net.room?.players ?? []) {
      if (p.crewOf !== null || p.slot === jet.slot) continue;
      const pose = this.remotes.poseOf(p.slot);
      if (!pose) continue;
      _v.subVectors(pose.pos, ac.pos);
      const d = _v.length();
      if (d > 8000) continue;
      const ahead = _v.dot(_fwd) > 0;
      const score = d * (ahead ? 1 : 2.5);
      if (score < bestScore) { bestScore = score; best = p.slot; }
    }
    if (best === null) {
      this.events.emit("popup", { text: "NO JET WITHIN 8 KM", points: 0, kind: "warn" });
      return;
    }
    net.form(best);
    this.events.emit("popup", { text: `JOINING ${this.nameOf(best).toUpperCase()}`, points: 0, kind: "combo" });
    this.events.emit("feature", { name: "formation" });
    this.audio.click();
  }

  private breakFormation(reason: string): void {
    this.net?.form(null);
    if (this.formSlot !== null) this.input.controls.throttle = clamp(this.ac.throttle, 0, 1);
    this.formSlot = null;
    this.formation.reset();
    this.formOverride = 0;
    this.events.emit("popup", { text: reason, points: 0, kind: "warn" });
  }

  /** Samples the leader once a frame (the autopilot smooths between). */
  private updateLeader(): boolean {
    const net = this.net, slot = this.formSlot;
    if (!net || slot === null) return false;
    const st = net.players.get(slot);
    if (!st) return false;
    const t = net.serverNow() - INTERP_DELAY_MS;
    if (!st.buffer.sample(t, _pose) || (_pose.flags & FLAG_CRASHED) !== 0) return false;
    const L = this.formLeader;
    L.pos.set(_pose.x, _pose.y, _pose.z);
    L.quat.set(_pose.qx, _pose.qy, _pose.qz, _pose.qw);
    if (st.buffer.velocity(t, _vel)) L.vel.set(_vel.x, _vel.y, _vel.z);
    else L.vel.set(0, 0, -1).applyQuaternion(L.quat).multiplyScalar(_pose.speed);
    this.formLeaderThrottle = _pose.throttle;
    return true;
  }
  private formLeaderThrottle = 0.7;

  /** One autopilot step in formation. Returns false when the pilot (or the ground) breaks it. */
  private formationStep(): boolean {
    const c = this.input.controls, ac = this.ac, hf = this.hf!;
    const stick = Math.max(Math.abs(c.pitch), Math.abs(c.roll));
    this.formOverride = stick > 0.6 ? this.formOverride + STEP : Math.max(0, this.formOverride - STEP * 2);
    if (this.formOverride > 0.35) { this.breakFormation("STICK OVERRIDE"); return false; }
    this.formation.step(STEP, ac, this.formLeader, this.formPos);
    ac.agl = ac.pos.y - hf.heightAt(ac.pos.x, ac.pos.z);
    if (ac.agl < 60) { this.breakFormation("TERRAIN — FORMATION BREAK"); return false; }
    ac.gForce = this.formation.g;
    ac.mach = ac.speed / speedOfSound(ac.pos.y);
    ac.throttle += (this.formLeaderThrottle - ac.throttle) * 0.02;
    ac.afterburner = ac.throttle > 0.95;
    ac.onGround = false;
    ac.stalling = false;
    ac.gearDown = false;
    ac.gearT = Math.max(0, ac.gearT - STEP);
    ac.rates.set(0, 0, 0);
    return true;
  }

  /** Connects multiplayer: remote jets render, and our state streams to the room. */
  attachNet(net: NetClient): void {
    if (this.net === net) return;
    this.detachNet();
    this.net = net;
    net.setPlane(this.ownCraft, this.settings.skin, this.ownMod());
    const sync = () => {
      if (net.room) this.remotes.setPlayers(net.room.players, net.jetSlot);
      else this.remotes.clear();
      this.syncSeat();
    };
    sync();
    this.netOffs.push(
      net.events.on("room", sync),
      net.events.on("crew", ({ flyer, gunner, hs }) => {
        const flying = flyer === net.slot, was = this.seat.flying;
        this.seat.flying = flying;
        this.seat.weapons = gunner === net.slot;
        this.crewTm.flying = flying;
        this.crewTm.weapons = this.seat.weapons;
        this.crewRequest = null;
        this.crewTm.request = false;
        if (flying && (!was || hs)) this.takeControls(hs);
        else if (!flying && was) {
          this.mirrorHas = false;
          this.formation.reset();
          this.formSlot = null;
          if (this.state === "playing") this.events.emit("popup", { text: this.seat.weapons ? "WEAPONS SEAT" : "BACK SEAT", points: 0, kind: "warn" });
        }
      }),
      net.events.on("crewreq", (r) => {
        this.crewRequest = r;
        this.crewTm.request = true;
        this.audio.click();
      }),
    );
  }

  detachNet(): void {
    for (const off of this.netOffs) off();
    this.netOffs = [];
    this.endCombat();
    this.net = null;
    this.remotes.clear();
    this.syncSeat();
  }

  private tagList: RemoteTag[] = [];
  /** Other players first, then the nearest simulated traffic. Reused between calls. */
  get remoteTags(): RemoteTag[] {
    if (!this.fleet) return this.remotes.tags;
    const out = this.tagList;
    out.length = 0;
    out.push(...this.remotes.tags, ...this.fleet.tags);
    return out;
  }

  private courseCache = new Map<string, BuiltCourse>();
  /** A course built on this terrain (same gates as the server builds). Null before the terrain loads. */
  course(id: CourseId, laps?: number): BuiltCourse | null {
    if (!this.hf) return null;
    const key = `${id}:${laps ?? ""}`;
    let c = this.courseCache.get(key);
    if (!c) {
      c = buildCourse(COURSES[id], this.hf, laps);
      this.courseCache.set(key, c);
    }
    return c;
  }

  /** Ends a race run (results arrived, or leaving). */
  endRace(): void {
    if (!this.race) return;
    this.finish(this.race.finishMs !== null ? "completed" : "ended");
  }

  private get online(): boolean {
    return !!this.net && this.net.slot >= 0;
  }

  pause(): void {
    if (this.state !== "playing") return;
    if (this.online) {
      // the world doesn't stop for one player: keep flying straight with the stick centred
      this.onlineHold = true;
      this.input.flightEnabled = false;
      return;
    }
    this.state = "paused";
    this.input.flightEnabled = false;
    this.audio.setWarning(false);
  }

  resume(): void {
    this.setPhoto(false);
    if (this.onlineHold) {
      this.onlineHold = false;
      if (this.state === "playing") this.input.flightEnabled = true;
      return;
    }
    if (this.state !== "paused") return;
    this.state = "playing";
    this.input.flightEnabled = true;
    this.last = performance.now();
  }

  /** Ends the current run on request (pause menu). */
  endRun(): void {
    if (this.state === "playing" || this.state === "paused") this.finish("ended");
  }

  /** Drops the Landing Challenge state and puts the flaps away. */
  private clearLanding(): void {
    if (this.landing) this.ac.spec = this.landing.baseSpec;
    this.landing = null;
    this.hoops.set(null);
  }

  /** Back to the menu flyover. */
  toMenu(): void {
    this.stopReplay();
    this.setPhoto(false);
    this.race = null;
    this.clearLanding();
    this.clearChallenge();
    this.endCombat();
    this.formation.reset();
    this.gates.setCourse(null);
    this.onlineHold = false;
    this.input.flightEnabled = false;
    this.input.actionsEnabled = false;
    this.audio.setWarning(false);
    this.startAttract();
  }

  get isRunning(): boolean {
    return this.state === "playing" || this.state === "paused";
  }

  /** The shell's pause menu is open (online: sim keeps running). */
  get isHeld(): boolean {
    return this.onlineHold || this.state === "paused";
  }

  cycleView(): ViewMode {
    const i = VIEW_MODES.indexOf(this.rig.mode);
    return VIEW_MODES[(i + 1) % VIEW_MODES.length];
  }

  nextTheme(): WorldThemeId {
    const i = WORLD_THEMES.indexOf(this.env.theme);
    return WORLD_THEMES[(i + 1) % WORLD_THEMES.length];
  }

  toggleGear(): void {
    if (this.ac.onGround || this.ac.spec.fixedGear) return;
    this.ac.gearDown = !this.ac.gearDown;
    this.ac.autoGear = false;
  }

  private handleAction(a: Action): void {
    if (a === "gear") { if (this.state === "playing" && this.seat.flying) this.toggleGear(); return; }
    const live = this.state === "playing" || this.state === "crashed";
    switch (a) {
      case "missile": if (live && this.combat?.active && !this.battleHold) this.combat.fireMissile(); return;
      case "target": if (live && this.combat?.active) this.combat.cycleTarget(); return;
      case "flares": if (this.state === "playing" && this.combat?.active && !this.battleHold) this.combat.dropFlares(); return;
      case "formation": if (this.state === "playing") this.formationAction(); return;
      case "controls": if (live) this.controlsAction(); return;
    }
    this.events.emit("action", a);
  }

  private finish(outcome: FlightRecord["outcome"]): void {
    if (this.runEnded) return;
    this.runEnded = true;
    this.state = outcome === "crashed" ? "crashed" : "ended";
    this.input.flightEnabled = false;
    this.audio.setWarning(false);
    const rec: FlightRecord = {
      id: `${Date.now().toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`,
      date: Date.now(),
      mode: this.mode,
      score: Math.round(this.score.score),
      duration: Math.round(this.runTime),
      maxSpeed: Math.round(this.stats.maxSpeed),
      minAgl: Number.isFinite(this.stats.minAgl) ? Math.round(this.stats.minAgl) : 0,
      maxAgl: Math.round(this.stats.maxAgl),
      distance: Math.round(this.stats.distance),
      himals: PLACES.filter((p, i) => this.visited[i] && p.kind === "himal").map((p) => p.id),
      outcome,
    };
    // the passport only stamps places reached in the air (sitting on the start runway doesn't count)
    if (this.ac.everAirborne) rec.places = PLACES.filter((_p, i) => this.visited[i]).map((p) => p.id);
    if (outcome === "landed") rec.landingSink = Math.round(this.lastSink * 100) / 100;
    this.run.results(this.modeHost, rec);
    this.events.emit("runEnd", { ...rec, newBest: false });
  }

  // ---------------------------------------------------------------- replay

  /** Whether there is enough of this flight to replay. */
  get canReplay(): boolean {
    return this.tape.samples >= TAPE_HZ;
  }

  /** A copy of this flight's tape (for saving), or null when too short. */
  flightTape(): Tape | null {
    return this.tape.snapshot();
  }

  /**
   * Plays a tape (default: this flight). The jet and camera follow it until stopReplay. A saved
   * replay can bring the aircraft and paint it was flown with (the paint tweaks are not kept).
   */
  startReplay(tape?: Tape | null, look?: { aircraft: string; paint?: string }): boolean {
    const t = tape ?? this.tape.snapshot();
    if (!t || tapeDuration(t) < 0.5) return false;
    if (this.state === "replay") this.stopReplay();
    if (this.state === "loading") return false;
    this.acSnap = snapAircraft(this.ac);
    if (look && isAircraft(look.aircraft)) {
      const skin = isSkin(look.paint) ? look.paint : this.settings.skin;
      this.setLook(look.aircraft, skin, Engine.OWN_ACCENT, skin === this.settings.skin && look.aircraft === this.ownCraft ? this.ownMod() : undefined);
      this.replayLook = true;
    }
    const crash = t.events.findIndex((e) => e.k === "crash");
    this.replay = { tape: t, t: 0, speed: 1, paused: false, ev: 0, from: this.state, hidden: false, cam: "auto", endsInCrash: crash >= 0 && !t.events.slice(crash).some((e) => e.k === "respawn") };
    this.state = "replay";
    this.rig.attract = false;
    this.rig.setReplayCam("auto", this.ac.pos);
    this.clearTrails();
    this.updateReplay(0);
    this.renderPos.copy(this.ac.pos);
    return true;
  }

  stopReplay(): void {
    const r = this.replay;
    if (this.state !== "replay" || !r) return;
    this.setPhoto(false);
    this.state = r.from;
    this.replay = null;
    if (this.replayLook) {
      this.replayLook = false;
      this.setLook(this.ownCraft, this.settings.skin, Engine.OWN_ACCENT, this.ownMod());
    }
    if (this.acSnap) restoreAircraft(this.ac, this.acSnap);
    this.acSnap = null;
    this.renderPos.copy(this.ac.pos);
    this.renderQuat.copy(this.ac.quat);
    this.clearTrails();
    this.rig.setReplayCam(null, this.ac.pos);
    this.jet.group.visible = this.state !== "crashed";
  }

  /** Playback state for the controls (read every frame; the object is reused). */
  get replayInfo(): ReplayInfo | null {
    const r = this.replay;
    if (!r) return null;
    const i = this.replayInfoObj;
    i.t = r.t; i.duration = tapeDuration(r.tape); i.paused = r.paused; i.speed = r.speed; i.cam = r.cam; i.events = r.tape.events;
    return i;
  }
  private replayInfoObj: ReplayInfo = { t: 0, duration: 0, paused: false, speed: 1, cam: "auto", events: [] };

  setReplayPaused(paused: boolean): void {
    if (this.replay) this.replay.paused = paused;
  }

  /** Playback speed: 0.125 (slow motion) to 2. */
  setReplaySpeed(speed: number): void {
    if (this.replay) this.replay.speed = clamp(speed, 0.125, 2);
  }

  /** Jumps to `t` seconds into the replay. */
  seekReplay(t: number): void {
    const r = this.replay;
    if (!r) return;
    r.t = clamp(t, 0, tapeDuration(r.tape));
    // events before the new time have happened; nothing is replayed for them except whether the jet is gone
    r.ev = 0;
    r.hidden = false;
    while (r.ev < r.tape.events.length && r.tape.events[r.ev].t <= r.t) {
      const k = r.tape.events[r.ev].k;
      if (k === "crash") r.hidden = true;
      else if (k === "respawn") r.hidden = false;
      r.ev++;
    }
    this.clearTrails();
    this.updateReplay(0);
  }

  setReplayCam(cam: ReplayCam): void {
    if (!this.replay) return;
    this.replay.cam = cam;
    this.rig.setReplayCam(cam, this.renderPos);
  }

  /** Camera drag in the replay's free camera and photo mode (pixels). */
  orbitCamera(dx: number, dy: number): void {
    this.rig.orbit(dx, dy);
  }

  /** Zoom in the replay's free camera and photo mode (<1 closer). */
  zoomCamera(f: number): void {
    this.rig.orbitZoom(f);
  }

  private clearTrails(): void {
    this.trailL.clear();
    this.trailR.clear();
    this.contrail.clear();
  }

  private recordReplay(dt: number): void {
    const ac = this.ac, p = ac.pos, q = ac.quat;
    const flags = (ac.afterburner ? TF_AB : 0) | (ac.gearDown ? TF_GEAR : 0) | (ac.onGround ? TF_GROUND : 0);
    this.tape.sample(dt, p.x, p.y, p.z, q.x, q.y, q.z, q.w, ac.speed, ac.throttle, flags);
  }

  private updateReplay(dt: number): void {
    const r = this.replay;
    if (!r) return;
    const tape = r.tape, dur = tapeDuration(tape);
    if (!r.paused && !this.photo) r.t += dt * r.speed;
    if (r.t >= dur) {
      // hold the end for a moment after a crash, then loop
      if (r.t >= dur + (r.endsInCrash ? 2.5 : 0.6)) { this.seekReplay(0); return; }
    }
    const ev = tape.events;
    while (r.ev < ev.length && ev[r.ev].t <= r.t) {
      const e = ev[r.ev++];
      if (e.k === "crash") {
        r.hidden = true;
        tapePose(tape, e.t, this.replayPose);
        _v.set(this.replayPose.x, this.replayPose.y, this.replayPose.z);
        this.explosion.trigger(_v);
        this.rig.shake(1.5);
      } else if (e.k === "respawn") {
        r.hidden = false;
        this.clearTrails();
      }
    }
    const pose = tapePose(tape, Math.min(r.t, dur), this.replayPose), ac = this.ac;
    ac.pos.set(pose.x, pose.y, pose.z);
    ac.quat.set(pose.qx, pose.qy, pose.qz, pose.qw);
    ac.prevPos.copy(ac.pos);
    ac.prevQuat.copy(ac.quat);
    ac.vel.set(pose.vx, pose.vy, pose.vz);
    // the stored speed is exact; the difference only gives the direction
    if (ac.vel.lengthSq() > 1) ac.vel.setLength(pose.speed);
    ac.throttle = pose.throttle;
    ac.afterburner = (pose.flags & TF_AB) !== 0;
    ac.gearDown = (pose.flags & TF_GEAR) !== 0;
    ac.gearT = clamp(ac.gearT + (ac.gearDown ? 1 : -1) * dt * r.speed * 0.6, 0, 1);
    if (dt === 0) ac.gearT = ac.gearDown ? 1 : 0;
    ac.onGround = (pose.flags & TF_GROUND) !== 0;
    ac.surfaces.aileron = 0; ac.surfaces.elevator = 0; ac.surfaces.rudder = 0;
    ac.rates.set(0, 0, 0);
    ac.gForce = 1;
    ac.alpha = 0;
    ac.mach = pose.speed / speedOfSound(pose.y);
    ac.agl = this.hf ? pose.y - this.hf.heightAt(pose.x, pose.z) : 1000;
    this.renderPos.copy(ac.pos);
    this.renderQuat.copy(ac.quat);
  }

  // ---------------------------------------------------------------- photo mode

  get photoActive(): boolean {
    return !!this.photo;
  }

  /** Photo effects are drawn (the post chain is on; on Low quality it is switched on for photo mode). */
  get photoEffects(): boolean {
    return !!this.photo && !!this.post;
  }

  /**
   * Photo mode: the moment freezes, a free camera orbits the jet, and depth of field, motion blur
   * and grading become available. Only from a replay or a paused solo flight. Returns whether it is on.
   */
  setPhoto(on: boolean): boolean {
    if (on === !!this.photo) return on;
    if (on) {
      if (this.state !== "replay" && this.state !== "paused") return false;
      this.photo = { ...DEFAULT_PHOTO, grade: this.settings.grade };
      this.rig.setReplayCam("free", this.renderPos);
    } else {
      this.photo = null;
      this.post?.dropPhoto();
      this.post?.setGrade(this.settings.grade);
      this.rig.setReplayCam(this.replay ? this.replay.cam : null, this.renderPos);
    }
    const tier = TIERS[this.quality.tier];
    this.switchPost(tier.postfx || !!this.photo, tier.msaa, false);
    this.last = performance.now();
    return !!this.photo;
  }

  get photoSettings(): PhotoSettings | null {
    return this.photo ? { ...this.photo } : null;
  }

  setPhotoSettings(patch: Partial<PhotoSettings>): void {
    if (!this.photo) return;
    Object.assign(this.photo, patch);
    this.photo.aperture = clamp(this.photo.aperture, 0, 1);
    this.photo.focus = clamp(this.photo.focus, 0, 20000);
    this.photo.shutter = clamp(this.photo.shutter, 0, 1);
    this.photo.exposure = clamp(this.photo.exposure, -2, 2);
    this.photo.vignette = clamp(this.photo.vignette, 0, 1);
  }

  /** Distance from the camera to the jet (m), for the focus control. */
  get cameraDistance(): number {
    return this.rig.camera.position.distanceTo(this.renderPos);
  }

  private updatePhotoPass(cam: THREE.PerspectiveCamera): void {
    const post = this.post, ph = this.photo;
    if (!post) return;
    if (!ph) { if (post.photo) post.dropPhoto(); return; }
    const pp = this.photoPass, s = ph.shutter / 15;
    pp.jetDist = cam.position.distanceTo(this.renderPos);
    pp.focus = ph.focus > 0 ? ph.focus : pp.jetDist;
    pp.aperture = ph.aperture;
    // a panning shot: a camera that follows the jet streaks the ground; a fixed one streaks the jet
    const follows = this.rig.replayCam !== "tracking" && this.rig.replayCam !== "flyby";
    if (follows) { pp.shift.copy(this.ac.vel).multiplyScalar(s); pp.jetShift.set(0, 0, 0); }
    else { pp.shift.set(0, 0, 0); pp.jetShift.copy(this.ac.vel).multiplyScalar(-s); }
    pp.exposure = Math.pow(2, ph.exposure);
    pp.vignette = ph.vignette;
    post.setGrade(ph.grade);
    post.photo = pp;
  }

  /**
   * The current view as a PNG, drawn again right now so the image is complete (the canvas keeps no
   * copy between frames). The HUD and menus are not in it. Never leaves the browser.
   */
  capturePhoto(): Promise<Blob | null> {
    return new Promise((resolve) => {
      if (!this.renderer) { resolve(null); return; }
      this.render();
      this.renderer.domElement.toBlob((b) => resolve(b), "image/png");
    });
  }

  // ---------------------------------------------------------------- attract mode

  private startAttract(): void {
    const hf = this.hf;
    if (!hf) return;
    this.state = "attract";
    this.jet.group.visible = true;
    if (!this.attractCurve) {
      const pts: Array<[number, number]> = [
        [86.6, 27.62], [86.8, 27.86], [86.98, 27.9], [87.2, 27.75], [86.95, 27.6], [86.35, 27.8], [85.8, 27.95], [85.4, 28.15],
        [84.8, 28.3], [84.2, 28.35], [83.9, 28.15], [84.4, 27.9],
        [85.3, 27.75], [86.0, 27.6],
      ];
      this.attractCurve = new THREE.CatmullRomCurve3(pts.map(([lon, lat]) => { const p = hf.projection.toWorld(lon, lat); return new THREE.Vector3(p.x, 0, p.z); }), true, "centripetal");
      this.attractT = 0;
    }
    const p = this.attractCurve.getPointAt(this.attractT);
    this.attractY = hf.heightAt(p.x, p.z) + 900;
    this.rig.setMode("cinematic", p, true);
    this.rig.attract = true;
  }

  private updateAttract(dt: number): void {
    const hf = this.hf!, curve = this.attractCurve!;
    const len = curve.getLength();
    const speed = 210;
    this.attractT = (this.attractT + (speed * dt) / len) % 1;
    const p = curve.getPointAt(this.attractT, _v);
    const ahead = curve.getPointAt((this.attractT + 0.004) % 1, _v2);
    // terrain following: look ahead for the highest ground
    let maxH = 0;
    for (let k = 0; k <= 4; k++) {
      const t = (this.attractT + k * 0.0015) % 1;
      const s = curve.getPointAt(t, _fwd);
      maxH = Math.max(maxH, hf.heightAt(s.x, s.z));
    }
    const target = maxH + 750;
    this.attractY += clamp(target - this.attractY, -40 * dt, 90 * dt);
    p.y = this.attractY;
    const heading = Math.atan2(ahead.x - p.x, -(ahead.z - p.z));
    const turn = angleDiff(heading / DEG, this.attractPrevHeading / DEG) * DEG / Math.max(dt, 1e-3);
    this.attractPrevHeading = heading;
    this.attractBank += (clamp(-turn * 6, -1.1, 1.1) - this.attractBank) * damp(1.5, dt);
    const climb = clamp((target - this.attractY) / 2000, -0.15, 0.25);
    _euler.set(climb, -heading, this.attractBank, "YXZ");
    _q.setFromEuler(_euler);
    this.ac.prevPos.copy(this.ac.pos);
    this.ac.pos.copy(p);
    this.ac.vel.set(Math.sin(heading), 0, -Math.cos(heading)).multiplyScalar(speed);
    this.ac.quat.copy(_q);
    this.ac.gearDown = false;
    this.ac.gearT = 0;
    this.ac.throttle = 0.8;
    this.ac.agl = p.y - hf.heightAt(p.x, p.z);
    this.renderPos.copy(p);
    this.renderQuat.copy(_q);
  }

  // ---------------------------------------------------------------- gameplay

  private physicsStep(): void {
    const hf = this.hf!;
    const invulnerable = this.run.invulnerable(this.modeHost);
    if (this.formSlot !== null && this.formValid && !this.ac.onGround && this.formationStep()) return;
    if (hf instanceof StreamedWorld) {
      // parked on ground that is still loading: wait, or the jet would drop or jump when it arrives
      if (this.ac.onGround && !hf.finestAt(this.ac.pos.x, this.ac.pos.z)) {
        this.ac.pos.y = hf.heightAt(this.ac.pos.x, this.ac.pos.z) + this.ac.spec.gearHeight;
        this.ac.agl = 0;
        this.ac.prevPos.copy(this.ac.pos);
        return;
      }
      // real runways are short: the landing flaps come with the gear, as in the Landing Challenge
      this.ac.spec = this.ac.gearT > 0.98 ? this.flapSpec() : AIRCRAFT[this.jet.aircraft].spec;
    }
    const sinkBefore = -this.ac.vel.y;
    const grounded = this.ac.onGround;
    const res = this.ac.step(STEP, this.input.controls, hf, invulnerable);
    if (grounded && !this.ac.onGround && !this.tookOff) { this.tookOff = true; this.events.emit("takeoff", undefined); }
    if (res === "crash") this.crash();
    else if (res === "bump") {
      if (this.race) this.race.clean = false;
      this.rig.shake(1.5);
      this.audio.thump();
      this.events.emit("popup", { text: "TERRAIN!", points: 0, kind: "warn" });
      this.haptic(120);
    } else if (res === "touchdown") {
      this.touchedDown = true;
      this.tape.mark("land");
      this.lastSink = Math.max(0, sinkBefore);
      this.rig.shake(0.4);
      this.audio.touchdown(touchdownIntensity(sinkBefore));
    }
  }

  private flaps: { base: JetSpec; spec: JetSpec } | null = null;
  private flapSpec(): JetSpec {
    const base = AIRCRAFT[this.jet.aircraft].spec; // a shared jet is its owner's type
    if (base.fixedGear) return base; // its wing already has the lift
    if (this.flaps?.base !== base) this.flaps = { base, spec: withFlaps(base) };
    return this.flaps!.spec;
  }

  private crash(): void {
    if (this.state !== "playing") return;
    this.state = "crashed";
    this.crashTimer = 0;
    this.explosion.trigger(this.ac.pos);
    this.audio.explosion();
    this.audio.setWarning(false);
    this.rig.shake(3);
    this.fx.flash = 1;
    this.jet.group.visible = false;
    this.input.flightEnabled = false;
    this.haptic([80, 40, 200]);
    this.events.emit("crash", undefined);
    this.tape.mark("crash");
    if (this.rig.mode !== "cinematic") this.rig.setMode("chase-far", this.ac.pos);
    if (this.race) { this.race.respawnIn = RESPAWN_SECONDS; this.race.clean = false; }
    if (this.battle) this.battle.respawnIn = RESPAWN_MS / 1000;
    if (this.formSlot !== null) this.breakFormation("FORMATION LOST");
  }

  /** Back in the air just past the last gate cleared. */
  private respawn(): void {
    const r = this.race!;
    const p = respawnPoint(r.course, r.tracker.k);
    const hf = this.hf!;
    // never respawn inside terrain
    const y = Math.max(p.y, hf.heightAt(p.x, p.z) + 250);
    this.ac.reset(p.x, y, p.z, p.heading, RACE_SPEED, false);
    this.input.reset(0.8);
    r.lx = p.x; r.ly = y; r.lz = p.z; r.lt = r.clock();
    r.respawnIn = 0;
    this.respawnFlagUntil = this.time + 0.3;
    this.tape.markNext("respawn");
    this.trailL.clear();
    this.trailR.clear();
    this.contrail.clear();
    this.renderPos.copy(this.ac.pos);
    this.renderQuat.copy(this.ac.quat);
    this.jet.group.visible = true;
    this.state = "playing";
    this.input.flightEnabled = !this.onlineHold;
    this.rig.setMode(this.settings.view, this.ac.pos, true);
    this.events.emit("popup", { text: "RESPAWNED", points: 0, kind: "warn" });
  }

  /** Streams our jet to the room at STATE_HZ. */
  private sendNetState(dt: number): void {
    const net = this.net;
    if (!net || net.slot < 0 || !net.connected || !this.seat.flying) return;
    if (this.state !== "playing" && this.state !== "crashed" && this.state !== "paused" && this.state !== "ended") return;
    this.stateAcc += dt;
    if (this.stateAcc < 1 / STATE_HZ) return;
    this.stateAcc %= 1 / STATE_HZ;
    const ac = this.ac, p = ac.pos, q = ac.quat;
    let flags = 0;
    if (ac.afterburner) flags |= FLAG_AB;
    if (ac.gearDown) flags |= FLAG_GEAR;
    if (this.state === "crashed") flags |= FLAG_CRASHED;
    if (ac.onGround) flags |= FLAG_GROUND;
    if (this.time < this.respawnFlagUntil) flags |= FLAG_RESPAWN;
    _state[0] = p.x; _state[1] = p.y; _state[2] = p.z;
    _state[3] = q.x; _state[4] = q.y; _state[5] = q.z; _state[6] = q.w;
    _state[7] = Math.min(1200, ac.speed); _state[8] = clamp(ac.throttle, 0, 1); _state[9] = flags;
    net.sendState(_state);
  }

  private haptic(pattern: number | number[]): void {
    if (!this.settings.touch.haptics || this.time - this.hapticAt < 0.6) return;
    this.hapticAt = this.time;
    if (typeof navigator !== "undefined" && "vibrate" in navigator) {
      try { navigator.vibrate(pattern); } catch { /* unsupported */ }
    }
  }

  private gameplay(dt: number): void {
    const hf = this.hf!, ac = this.ac, t = this.telemetry;
    this.runTime += dt;
    const speedKmh = msToKmh(ac.speed);
    const airborne = !ac.onGround;
    if (airborne) {
      this.stats.minAgl = Math.min(this.stats.minAgl, ac.agl);
      this.stats.maxAgl = Math.max(this.stats.maxAgl, ac.agl);
    }
    this.stats.maxSpeed = Math.max(this.stats.maxSpeed, speedKmh);
    this.stats.distance += ac.speed * dt;

    // valley detection: terrain rising above us on both sides
    this.valleyTimer -= dt;
    if (this.valleyTimer <= 0) {
      this.valleyTimer = 0.25;
      this.valley = false;
      if (airborne && ac.agl < 450) {
        _fwd.set(0, 0, -1).applyQuaternion(ac.quat).setY(0).normalize();
        const sx = -_fwd.z, sz = _fwd.x;
        const side = (s: number) => Math.max(hf.heightAt(ac.pos.x + sx * 500 * s, ac.pos.z + sz * 500 * s), hf.heightAt(ac.pos.x + sx * 1300 * s, ac.pos.z + sz * 1300 * s));
        this.valley = side(1) > ac.pos.y + 90 && side(-1) > ac.pos.y + 90;
      }
    }
    // the mode's rules: scoring, landmarks, goals and what ends the run
    this.run.step(this.modeHost, dt);

    // pull-up warning: predicted terrain impact along the velocity vector
    this.pullUpTimer -= dt;
    if (this.pullUpTimer <= 0) {
      this.pullUpTimer = 1 / 15;
      let warn = false;
      const approach = ac.gearDown && ac.speed < (ac.spec.fixedGear ? 55 : 110);
      if (airborne && !approach && ac.vel.y < 5) {
        for (let s = 0.75; s <= 4; s += 0.75) {
          const px = ac.pos.x + ac.vel.x * s, py = ac.pos.y + ac.vel.y * s, pz = ac.pos.z + ac.vel.z * s;
          if (py < hf.heightAt(px, pz) + 12) { warn = true; break; }
        }
      }
      if (warn && !t.pullUp) this.haptic(60);
      t.pullUp = warn;
      this.audio.setWarning(warn);
    }
    t.outOfBounds = !hf.inBounds(ac.pos.x, ac.pos.z, 6000);
    if (hf instanceof StreamedWorld && ac.agl < 1500 && !hf.finestAt(ac.pos.x, ac.pos.z)) this.coarseSeconds += dt;

    // sonic boom on crossing Mach 1
    if (ac.mach > 1.0 && this.boomArmed) {
      this.boomArmed = false;
      this.audio.sonicBoom();
      this.tape.mark("boom");
      this.rig.shake(1.2);
      this.fx.flash = 0.35;
      this.events.emit("popup", { text: "SONIC BOOM", points: 0, kind: "bonus" });
    } else if (ac.mach < 0.95) this.boomArmed = true;

    if (ac.stalling && airborne && this.time - this.stallHintAt > 10) {
      this.stallHintAt = this.time;
      this.events.emit("hint", { text: "Stall! Lower the nose and add throttle." });
    }
    this.copilot(dt);
    this.recordReplay(dt);
  }

  private copilot(dt: number): void {
    const ac = this.ac;
    this.highTimer = ac.agl > 1200 && !ac.onGround ? this.highTimer + dt : 0;
    this.hintTimer -= dt;
    if (!this.settings.hints || this.hintTimer > 0 || ac.onGround) return;
    this.hintTimer = 32;
    if (this.highTimer > 20) {
      this.events.emit("hint", { text: "Fly lower for more points — below 300 m above the ground scores ×5." });
      return;
    }
    const n = this.telemetry.nearest;
    if (n) {
      const dir = COMPASS[Math.round(wrap360(n.bearing) / 45) % 8];
      this.events.emit("hint", { text: `${n.name} is ${(n.dist / 1000).toFixed(0)} km ${dir}.` });
    }
  }

  // ---------------------------------------------------------------- frame loop

  private frame = (now: number) => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.frame);
    let dt = (now - this.last) / 1000;
    this.last = now;
    if (!(dt > 0)) return;
    dt = Math.min(dt, 0.1);
    this.time += dt;

    const qc = this.quality.sample(dt);
    if (qc === "tier") this.applyTier(false, true);
    else if (qc === "scale") this.resize();

    // paused: render at a low rate to save battery
    if (this.state === "paused" && !this.photo) {
      this.pausedFrame++;
      if (this.pausedFrame % 6 !== 0) return;
    }

    this.input.update(dt);
    if (this.state !== "paused") this.soloMs += dt * 1000;
    const ac = this.ac;
    this.formValid = this.updateLeader();
    const mirror = !this.seat.flying && (this.state === "playing" || this.state === "crashed");
    if (mirror) {
      // back seat: ride along as the pilot flies
      this.updateMirror(dt);
      this.acc = 0;
      if (this.state === "playing") {
        this.runTime += dt;
        this.recordReplay(dt);
      }
      if (this.state === "crashed") {
        this.crashTimer += dt;
        if (this.battle && this.crashTimer > 1.5 && this.ownerAlive()) {
          this.state = "playing";
          this.jet.group.visible = true;
          this.combat?.rearm();
          this.battle.respawnIn = 0;
          this.rig.setMode(this.settings.view, this.ac.pos, true);
        } else if (this.battle) this.battle.respawnIn = Math.max(0, RESPAWN_MS / 1000 - this.crashTimer);
      }
    } else if (this.state === "playing" && this.battleHold && this.battleSpawn) {
      // airborne in the arena, held at the spawn until the fight starts
      const s = this.battleSpawn;
      this.ac.reset(s.x, s.y, s.z, s.heading, 215, false);
      this.ac.throttle = this.input.controls.throttle;
      this.renderPos.copy(ac.pos);
      this.renderQuat.copy(ac.quat);
      this.acc = 0;
    } else if (this.state === "playing" && this.raceHold) {
      // on the grid: engines spooled, jet held in place until the lights go out
      const g = gridSlot(this.race!.course, this.race!.slot);
      this.ac.reset(g.x, g.y, g.z, g.heading, RACE_SPEED, false);
      this.ac.throttle = this.input.controls.throttle;
      this.renderPos.copy(ac.pos);
      this.renderQuat.copy(ac.quat);
      this.acc = 0;
    } else if (this.state === "playing") {
      this.acc += dt;
      let steps = 0;
      while (this.acc >= STEP && steps < 24 && this.state === "playing") {
        this.physicsStep();
        this.acc -= STEP;
        steps++;
      }
      const alpha = clamp(this.acc / STEP, 0, 1);
      this.renderPos.copy(ac.prevPos).lerp(ac.pos, alpha);
      this.renderQuat.copy(ac.prevQuat).slerp(ac.quat, alpha);
      if (this.state === "playing") this.gameplay(dt);
    } else if (this.state === "attract") {
      this.updateAttract(dt);
    } else if (this.state === "crashed") {
      this.crashTimer += dt;
      const wait = RESPAWN_MS / 1000 + 0.25;
      if (this.race && !this.runEnded) {
        this.race.respawnIn = Math.max(0, RESPAWN_SECONDS - this.crashTimer);
        if (this.crashTimer > RESPAWN_SECONDS) this.respawn();
      } else if (this.battle) {
        this.battle.respawnIn = Math.max(0, wait - this.crashTimer);
        if (this.crashTimer > wait) this.battleRespawn();
      } else if (this.crashTimer > 2.6 && !this.runEnded) this.finish("crashed");
    } else if (this.state === "replay") {
      this.updateReplay(dt);
    }

    this.run.update(this.modeHost);
    this.sendNetState(dt);
    this.updateWorld(dt);
    this.updateTelemetry();
    this.hud?.update(this.telemetry, this.labels, this.fx, dt);
    const playing = this.state === "playing";
    // gear sounds follow the gear itself, so the automatic retract after take-off is heard too
    if (ac.gearDown !== this.audioGear) {
      if (playing && this.seat.flying && !ac.onGround) this.audio.gear(ac.gearDown);
      this.audioGear = ac.gearDown;
    }
    this.audio.update({
      active: playing, throttle: ac.throttle, speedKmh: msToKmh(ac.speed), afterburner: ac.afterburner,
      agl: ac.agl, gForce: ac.gForce,
      buffet: buffetAmount(ac.alpha, ac.spec.alphaStall, ac.speed, ac.onGround),
      roll: playing ? rollAmount(ac.onGround, ac.speed) : 0,
      snowfall: this.env.params.snowfall, inCloud: this.cloudK, prop: !!ac.spec.propSpeed,
    });
    this.render();
  };

  private updateWorld(dt: number): void {
    const hf = this.hf;
    if (!hf || !this.terrain) return;
    const env = this.env, ac = this.ac;
    env.update(dt, this.time);
    const p = env.params;
    // reflections on jets: re-check the sky a couple of times a second (it only re-bakes on change)
    this.envAcc += dt;
    if (this.envProbe && (this.envAcc > 0.5 || !this.scene.environment)) {
      this.envAcc = 0;
      this.scene.environment = this.envProbe.update();
    }
    // the environment map now carries the sky light; the hemisphere light only fills in a little
    if (this.scene.environment) env.hemiLight.intensity = 0.55;
    // re-bake terrain shadows when the light has moved (rarely, and not mid-transition)
    const threshold = env.theme === "auto" ? 9 * DEG : 2.5 * DEG;
    if (this.time - this.lastRebake > 3 && env.bakedSun.angleTo(env.uniforms.uSunDir.value) > threshold) {
      this.lastRebake = this.time;
      env.bakedSun.copy(env.uniforms.uSunDir.value);
      this.terrain.setSun(env.bakedSun);
    }
    this.renderer.toneMappingExposure = p.exposure;

    // jet
    const visibleJet = this.state !== "crashed" && !(this.state === "playing" && this.rig.hideJet) && !(this.state === "paused" && this.rig.hideJet)
      && !(this.state === "replay" && (this.replay?.hidden || this.rig.hideJet));
    // effects that belong to the flight (trails, smoke) freeze with a paused replay and slow with slow motion
    const rp = this.state === "replay" ? this.replay : null;
    const simDt = rp ? (rp.paused || this.photo ? 0 : dt * rp.speed) : this.state === "paused" ? 0 : dt;
    this.jet.group.visible = visibleJet && this.state !== "loading";
    this.jet.group.position.copy(this.renderPos);
    this.jet.group.quaternion.copy(this.renderQuat);
    this.jet.update(ac.surfaces, ac.gearT, ac.throttle, ac.afterburner || (this.state === "attract" && Math.sin(this.time * 0.2) > 0.85), this.time, p.night);

    // camera
    const camTarget = { pos: this.renderPos, quat: this.renderQuat, vel: ac.vel, speed: ac.speed, afterburner: ac.afterburner, gForce: ac.gForce, agl: ac.agl, rates: ac.rates };
    if (this.state === "crashed") { camTarget.speed = 0; camTarget.afterburner = false; }
    this.rig.update(dt, camTarget, hf);
    const cam = this.rig.camera;
    env.placeSun(this.renderPos);

    if (this.terrain instanceof StreamedWorld) {
      if (this.state === "attract") { const start = this.curve ? this.settings.realStart : this.settings.startLocation, r = this.runways.find((rw) => rw.id === start), at = r ? this.lineUp(r) : this.airStart(start); this.terrain.prepare(at.x, at.z); }
      else this.terrain.prepare(null);
    }
    this.terrain.update(cam.position.x, cam.position.z, cam.position.y, ac.vel.x, ac.vel.z);
    this.trees.sync(this.terrain.treeVersion, (fn) => this.terrain!.forEachTrees(fn));
    this.sky.update(cam);
    // inside a cloud: the world whites out and the air gets bumpy
    const inCloud = this.state === "loading" ? 0 : this.clouds.immersion(cam.position);
    this.cloudK += (inCloud - this.cloudK) * damp(4, dt);
    // a challenge's weather (storm fog, snow, rough air) adds to the world's
    const cw = this.challenge ? this.cWeather : null;
    env.applyCloudImmersion(cw ? Math.max(this.cloudK, cw.fog) : this.cloudK, cam.position.y);
    this.rig.turbulence = this.state === "playing" || this.state === "replay" ? Math.max(this.cloudK, cw?.turbulence ?? 0) : 0;
    const tier = TIERS[this.quality.tier];
    this.clouds.set(p.clouds, p.cloudBase, tier.clouds);
    this.snow.set(Math.max(p.snowfall, cw?.snow ?? 0), this.viewport.h);
    this.cityLights?.update(this.viewport.h * this.renderer.getPixelRatio(), p.night);
    this.runwayFx?.setNight(p.night);
    this.runwayFx?.update(cam.position);
    this.chuteFx?.update(ac.chute && this.state === "playing", this.renderPos, this.renderQuat, AIRCRAFT[this.settings.aircraft].shape.nozzleZ, dt);
    this.explosion.update(simDt);
    this.remoteExplosion?.update(dt);
    if (this.race) this.gates.update(this.race.tracker.k, cam.position, this.time);
    else if (this.cGateK >= 0) this.gates.update(this.cGateK, cam.position, this.time);
    if (this.challenge) {
      this.cHoops.update(this.cHoopNext, this.time);
      const tm = this.challengeTm, tg = this.cTarget;
      tm.markerDist = tg ? Math.hypot(tg.x - this.ac.pos.x, tg.z - this.ac.pos.z) : 0;
      tm.markerDy = tg ? tg.y - this.ac.pos.y : 0;
    }
    if (this.landing) this.hoops.update(this.landing.nextHoop, this.time);
    this.updateGhost(p.night);
    if (this.net) this.remotes.update(this.net, dt, this.time, p.night, cam, this.viewport.w, this.viewport.h);
    if (this.fleet && this.liveFeed && this.liveTraffic) {
      const feed = this.liveFeed, was = this.fleet.isLive;
      feed.update(this.settings.liveTraffic, this.liveSkyOn, document.hidden);
      if (feed.planes === "live") { this.liveTraffic.update(feed.now()); this.fleet.setLive(this.liveTraffic.planes); }
      else if (was) { this.fleet.setLive(null); this.liveTraffic.clear(); }
      if (was !== this.fleet.isLive && this.state === "playing") this.events.emit("hint", { text: was ? "Live aircraft are not available now. The aircraft you see are simulated." : "The aircraft you see now are live." });
      // a room shares the server's clock, so everyone sees the same traffic; alone it stops with the pause
      this.soloClock = this.online ? this.net!.serverNow() : this.soloClock + simDt * 1000;
      this.fleet.update(this.soloClock, this.time, p.night, hf, cam, this.viewport.w, this.viewport.h);
      if (this.photo) this.fleet.hideTags();
      if (hf instanceof StreamedWorld) this.airportFx?.update(cam.position, hf, p.night, !this.fleet.isLive);
    }
    if (this.combat?.active && this.net) {
      const trigger = this.state === "playing" && !this.battleHold && this.input.isHeld("fire");
      this.combat.update(dt, trigger, this.seat.weapons, cam, this.viewport.w, this.viewport.h, p.night);
    }
    if (this.post) this.post.bloom = this.settings.bloom ? p.bloom : 0;

    // terrain uniforms: jet shadow
    const tu = this.terrainUniforms!;
    tu.uJetPos.value.copy(this.renderPos);
    _fwd.set(0, 0, -1).applyQuaternion(this.renderQuat);
    _right.set(1, 0, 0).applyQuaternion(this.renderQuat);
    tu.uJetFwd.value.copy(_fwd);
    tu.uJetRight.value.copy(_right);
    tu.uJetShadow.value = this.jet.group.visible ? clamp(1 - ac.agl / 700, 0, 1) * (1 - p.night * 0.8) : 0;

    // speed effects
    const flying = this.state === "playing" || this.state === "replay";
    const speedKmh = msToKmh(ac.speed);
    const lines = flying && this.rig.mode !== "topdown" ? clamp((speedKmh - 650) / 700, 0, 1) * 0.8 + (ac.afterburner ? 0.25 : 0) : 0;
    this.speedLines.set(ac.speed, lines);
    if (this.post) this.post.blur = this.settings.motionBlur && flying ? clamp((speedKmh - 500) / 900, 0, 1) : 0;
    if (this.photo) this.speedLines.set(ac.speed, 0);
    this.updatePhotoPass(cam);
    this.updateHeatHaze(ac);

    // condensation. Humidity comes from the weather (cloud cover, haze, snow) and peaks near the
    // cloud base; it scales every vapour effect so dry clear days give clean skies.
    const humidity = this.humidity(p, ac.pos.y);
    const showVapor = flying && this.jet.group.visible;
    const aoaK = clamp((Math.abs(ac.alpha) * 57.3 - 9) / 10, 0, 1);
    const gK = clamp((Math.abs(ac.gForce) - 3.5) / 3, 0, 1);
    const denseAir = clamp(1 - ac.pos.y / 9000, 0.25, 1);
    // transonic vapour cone: the local flow dips below the dew point around Mach 0.95..1.05
    const coneK = Math.exp(-Math.pow((ac.mach - 0.99) / 0.06, 2));
    const vaporOn = showVapor && TIERS[this.quality.tier].vapor;
    _vaporLight.copy(env.uniforms.uSunColor.value).multiplyScalar(0.55).add(_vaporAmb.copy(env.uniforms.uAmbSky.value).multiplyScalar(0.9));
    this.jet.setVapor(
      vaporOn ? coneK * clamp(humidity * 1.4 - 0.2, 0, 1) * Math.sqrt(denseAir) : 0,
      vaporOn ? Math.max(gK, aoaK * clamp((speedKmh - 350) / 300, 0, 1)) * clamp(humidity * 1.5 - 0.15, 0, 1) * denseAir : 0,
      this.time, _vaporLight,
    );
    // wingtip vortices in hard pulls (stronger in moist air, and in humid low flight), contrail up high
    _up.set(0, 1, 0).applyQuaternion(this.renderQuat);
    const vortex = showVapor
      ? clamp(Math.max(gK, aoaK * 0.8) * (0.45 + humidity * 0.8) + (ac.agl < 120 && speedKmh > 800 ? 0.25 * humidity + 0.1 : 0), 0, 1)
      : 0;
    _v.copy(this.jet.wingtipL).applyQuaternion(this.renderQuat).add(this.renderPos);
    this.trailL.update(simDt, _v, _up, vortex, cam.position);
    _v.copy(this.jet.wingtipR).applyQuaternion(this.renderQuat).add(this.renderPos);
    this.trailR.update(simDt, _v, _up, vortex, cam.position);
    _v.copy(this.jet.nozzle).applyQuaternion(this.renderQuat).add(this.renderPos);
    // contrails need cold air: they start lower in moist weather and thicken with engine power
    const contrailFloor = 8800 - humidity * 1600;
    const contrail = showVapor ? clamp((ac.pos.y - contrailFloor) / 1400, 0, 1) * (0.6 + 0.4 * ac.throttle + (ac.afterburner ? 0.2 : 0)) : 0;
    this.contrail.update(simDt, _v, _up, contrail);

    // beacons show unvisited himals in Mission mode (and on the menu flyover)
    const himalFlags = this.visited;
    this.beacons?.update(cam.position, himalFlags, this.state !== "attract" && this.mode === "mission" && !this.race);

    // screen effects
    const fx = this.fx;
    fx.flash = Math.max(0, fx.flash - dt * 1.5);
    fx.gTunnel += ((this.state === "playing" ? clamp((ac.gForce - 6.5) / 3, 0, 1) : 0) - fx.gTunnel) * damp(3, dt);
    fx.redout += ((this.state === "playing" ? clamp((-ac.gForce - 1.5) / 2, 0, 1) : 0) - fx.redout) * damp(3, dt);
    this.updateSunFlare();
    this.updateLabels();
    this.updateGateMarker();
  }

  /** Projects the exhaust axis to the screen for the post chain's heat shimmer. */
  private updateHeatHaze(ac: Aircraft): void {
    const post = this.post;
    if (!post) return;
    post.haze = 0;
    if (!TIERS[this.quality.tier].haze || !this.jet.group.visible || this.state === "loading") return;
    const cam = this.rig.camera;
    _v.copy(this.jet.nozzle).applyQuaternion(this.renderQuat).add(this.renderPos);
    const dist = _v.distanceTo(cam.position);
    if (dist > 400) return;
    _v2.set(0, 0, 1).applyQuaternion(this.renderQuat).multiplyScalar(14 + (ac.afterburner ? 10 : 0)).add(_v);
    _v.project(cam);
    _v2.project(cam);
    if (_v.z > 1 || _v2.z > 1 || _v.z < -1) return;
    post.hazeSeg.set(_v.x * 0.5 + 0.5, _v.y * 0.5 + 0.5, _v2.x * 0.5 + 0.5, _v2.y * 0.5 + 0.5);
    // nozzle radius on screen, in units of screen height
    post.hazeRadius = (0.9 / (dist * Math.tan((cam.fov * DEG) / 2))) * 0.5;
    post.haze = (0.25 + ac.throttle * 0.55 + (ac.afterburner ? 0.7 : 0)) * clamp(1 - dist / 400, 0, 1);
  }

  /** Relative humidity 0..1 for vapour effects, from the weather and the height above/below the cloud base. */
  private humidity(p: ThemeParams, altitude: number): number {
    const base = 0.2 + p.clouds * 0.45 + p.snowfall * 0.35 + clamp((p.fogDensity - 3e-5) / 8e-5, 0, 0.3);
    const nearCloud = Math.exp(-Math.pow((altitude - p.cloudBase) / 1200, 2)) * p.clouds * 0.4;
    return clamp(base + nearCloud, 0, 1);
  }

  private updateSunFlare(): void {
    const fx = this.fx, cam = this.rig.camera, hf = this.hf!;
    const sun = this.env.uniforms.uSunDir.value;
    _v.copy(sun).multiplyScalar(1000).add(cam.position).project(cam);
    let vis = 0;
    if (_v.z < 1 && Math.abs(_v.x) < 1.2 && Math.abs(_v.y) < 1.2 && sun.y > -0.02 && this.env.params.sunDisc > 0.5) {
      vis = 1;
      // occlusion by terrain: march toward the sun
      for (let d = 200; d < 30000; d *= 1.6) {
        const px = cam.position.x + sun.x * d, py = cam.position.y + sun.y * d, pz = cam.position.z + sun.z * d;
        if (py < hf.heightAt(px, pz)) { vis = 0; break; }
      }
      vis *= 1 - clamp(Math.max(Math.abs(_v.x), Math.abs(_v.y)) - 0.8, 0, 0.4) / 0.4;
    }
    fx.sunVis += (vis - fx.sunVis) * 0.2;
    // light shafts: they need the sun near the screen, not unoccluded (rays fan out past a ridge)
    if (this.post) {
      const onScreen = _v.z < 1 && sun.y > -0.03 ? 1 - clamp((Math.max(Math.abs(_v.x), Math.abs(_v.y)) - 0.9) / 0.6, 0, 1) : 0;
      this.post.sunUv.set(_v.x * 0.5 + 0.5, _v.y * 0.5 + 0.5);
      this.post.rays = onScreen * this.env.params.sunDisc * (1 - this.env.params.night) * 0.4;
    }
    fx.sunX = (_v.x * 0.5 + 0.5) * this.viewport.w;
    fx.sunY = (-_v.y * 0.5 + 0.5) * this.viewport.h;
  }

  private updateLabels(): void {
    const cam = this.rig.camera, L = this.labels;
    for (let i = 0; i < this.places.length; i++) {
      const p = this.places[i];
      _v.set(p.x, p.y + 120, p.z);
      const d = _v.distanceTo(cam.position);
      _v.y -= d * d * this.curve;
      _v.project(cam);
      // races keep the screen for gates and rivals; only the great himals stay labelled, far off
      const maxD = this.race ? (p.kind === "himal" ? 75000 : 0) : p.kind === "himal" ? 75000 : 25000;
      const visible = _v.z < 1 && Math.abs(_v.x) < 1.05 && Math.abs(_v.y) < 1.05 && d < maxD && d > (this.race ? 8000 : 0) && this.state !== "loading";
      L[i * 4] = (_v.x * 0.5 + 0.5) * this.viewport.w;
      L[i * 4 + 1] = (-_v.y * 0.5 + 0.5) * this.viewport.h;
      L[i * 4 + 2] = visible ? 1 : 0;
      L[i * 4 + 3] = d;
    }
  }

  private updateTelemetry(): void {
    const t = this.telemetry, ac = this.ac;
    t.score = this.score.score;
    t.multiplier = this.score.multiplier;
    t.combo = this.score.comboLevel;
    t.agl = Math.max(0, ac.agl);
    t.msl = ac.pos.y;
    t.speed = msToKmh(ac.speed);
    t.heading = ac.headingDeg();
    t.pitch = ac.pitchDeg();
    t.roll = ac.rollDeg();
    t.throttle = ac.throttle;
    t.afterburner = ac.afterburner;
    t.gForce = ac.gForce;
    t.gearDown = ac.gearDown;
    t.onGround = ac.onGround;
    t.stall = ac.stalling && !ac.onGround && this.state === "playing";
    t.mach = ac.mach;
    t.fps = this.quality.fps;
    t.timeLeft = -1;
    t.race = null;
    t.landing = null;
    t.challenge = null;
    this.run.hud(this.modeHost, t);
    t.combat = this.combat?.active ? this.combat.tm : null;
    t.crew = this.seat.aboard ? this.crewTm : null;
    if (this.formSlot !== null) {
      const f = this.formTm;
      f.leader = this.nameOf(this.formSlot);
      f.pos = this.formPos;
      f.dist = Number.isFinite(this.formation.dist) ? this.formation.dist : 0;
      f.locked = this.formation.locked;
      t.formation = f;
    } else t.formation = null;
    t.x = ac.pos.x;
    t.z = ac.pos.z;
    if (this.state !== "playing") { t.pullUp = false; }
    // nearest unvisited himal
    let best = -1, bestD = Infinity, visited = 0;
    for (let i = 0; i < this.places.length; i++) {
      const p = this.places[i];
      if (p.kind !== "himal") continue;
      if (this.visited[i]) { visited++; continue; }
      const d = Math.hypot(p.x - ac.pos.x, p.z - ac.pos.z);
      if (d < bestD) { bestD = d; best = i; }
    }
    t.visited = visited;
    if (best >= 0) {
      const p = this.places[best];
      const brg = wrap360(Math.atan2(p.x - ac.pos.x, -(p.z - ac.pos.z)) / DEG);
      t.nearest = t.nearest ?? { id: "", name: "", dist: 0, bearing: 0, height: 0 };
      t.nearest.id = p.id;
      t.nearest.name = p.name;
      t.nearest.dist = bestD;
      t.nearest.bearing = brg;
      t.nearest.height = p.height;
    } else t.nearest = null;
  }

  /** Screen position of the next race gate: x, y (CSS px), on-screen (0/1), behind camera (0/1). */
  readonly gateMarker = new Float32Array(4);
  private updateGateMarker(): void {
    const r = this.race, M = this.gateMarker;
    const cam = this.rig.camera;
    if (r && r.tracker.k < r.course.total) {
      const g = r.course.gates[gateIndexFor(r.course, r.tracker.k)];
      _v.set(g.x, g.y, g.z);
    } else if (!r && this.challenge && this.cTarget) _v.copy(this.cTarget);
    else { M[2] = 0; M[3] = 0; return; }
    _v.project(cam);
    const behind = _v.z > 1;
    let x = _v.x, y = _v.y;
    if (behind) { x = -x; y = -y; }
    M[2] = !behind && Math.abs(x) < 1 && Math.abs(y) < 1 ? 1 : 0;
    M[3] = behind ? 1 : 0;
    M[0] = (x * 0.5 + 0.5) * this.viewport.w;
    M[1] = (-y * 0.5 + 0.5) * this.viewport.h;
  }

  private render(): void {
    if (this.state === "loading" && !this.terrain) return;
    this.renderer.info.autoReset = false;
    this.renderer.info.reset();
    if (this.post) this.post.render(this.scene, this.rig.camera, this.env.params.exposure);
    else {
      this.renderer.setRenderTarget(null);
      this.renderer.render(this.scene, this.rig.camera);
    }
  }

  // ---------------------------------------------------------------- misc handlers

  private dragging: number | null = null;
  private lastPointer = { x: 0, y: 0 };
  private onCanvasPointerDown = (e: PointerEvent) => {
    if (this.rig.replayCam === "free") {
      // free camera: one finger or the mouse orbits, two fingers pinch to zoom
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      this.pinch = 0;
      return;
    }
    if (this.rig.mode !== "freelook") return;
    this.dragging = e.pointerId;
    this.lastPointer.x = e.clientX;
    this.lastPointer.y = e.clientY;
  };
  private onCanvasPointerMove = (e: PointerEvent) => {
    const pt = this.pointers.get(e.pointerId);
    if (pt) {
      if (this.pointers.size === 1) this.rig.orbit(e.clientX - pt.x, e.clientY - pt.y);
      pt.x = e.clientX;
      pt.y = e.clientY;
      if (this.pointers.size === 2) {
        const [a, b] = [...this.pointers.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        if (this.pinch > 0 && d > 0) this.rig.orbitZoom(this.pinch / d);
        this.pinch = d;
      }
      return;
    }
    if (this.dragging !== e.pointerId) return;
    this.rig.dragLook(e.clientX - this.lastPointer.x, e.clientY - this.lastPointer.y);
    this.lastPointer.x = e.clientX;
    this.lastPointer.y = e.clientY;
  };
  private onCanvasPointerUp = (e: PointerEvent) => {
    if (this.dragging === e.pointerId) this.dragging = null;
    this.pointers.delete(e.pointerId);
    this.pinch = 0;
  };
  private onCanvasWheel = (e: WheelEvent) => {
    if (this.rig.replayCam !== "free") return;
    e.preventDefault();
    this.rig.orbitZoom(Math.exp(clamp(e.deltaY, -200, 200) * 0.0015));
  };

  private onContextLost = (e: Event) => {
    e.preventDefault();
    cancelAnimationFrame(this.raf);
    this.events.emit("contextLost", true);
  };
  private onContextRestored = () => {
    // render-target contents don't survive a lost context: bake the reflections again
    if (this.renderer && this.envProbe) {
      this.envProbe.dispose();
      this.envProbe = new EnvProbe(this.renderer, this.env);
      this.scene.environment = null;
    }
    this.loadSatellite?.();
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.frame);
    this.events.emit("contextLost", false);
  };

  /** World bounds and a shaded-relief image for the minimap and big map. */
  createMapImage(width = 640): { canvas: HTMLCanvasElement; minX: number; minZ: number; maxX: number; maxZ: number } | null {
    const hf = this.hf;
    if (!hf) return null;
    const height = Math.round((width * (hf.maxZ - hf.minZ)) / (hf.maxX - hf.minX));
    const c = document.createElement("canvas");
    c.width = width;
    c.height = height;
    const g = c.getContext("2d")!;
    const img = g.createImageData(width, height);
    // per pixel: height, height just to the south-east (for shading), water
    const px: [number, number, number] = [0, 0, 0];
    let sample: (x: number, y: number) => void;
    if (hf instanceof HeightField) {
      const sx = (hf.cols - 1) / (width - 1), sz = (hf.rows - 1) / (height - 1);
      const H = hf.heights, W = hf.water, cols = hf.cols;
      sample = (x, y) => {
        const k = Math.min(hf.rows - 2, Math.round(y * sz)) * cols + Math.min(hf.cols - 2, Math.round(x * sx));
        px[0] = H[k]; px[1] = H[k + cols + 1]; px[2] = W[k];
      };
    } else {
      const sx = (hf.maxX - hf.minX) / (width - 1), sz = (hf.maxZ - hf.minZ) / (height - 1);
      sample = (x, y) => {
        const wx = hf.minX + x * sx, wz = hf.minZ + y * sz;
        px[0] = hf.heightAt(wx, wz); px[1] = hf.heightAt(wx + 450, wz + 450); px[2] = hf.waterAt(wx, wz) * 255;
      };
    }
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        sample(x, y);
        const h = px[0];
        const shade = clamp(1 + (h - px[1]) / 250, 0.55, 1.35);
        let r: number, gg: number, b: number;
        if (h < 300) { r = 120; gg = 150; b = 80; }
        else if (h < 1500) { const f = (h - 300) / 1200; r = 120 - f * 50; gg = 150 - f * 40; b = 80 - f * 30; }
        else if (h < 3500) { const f = (h - 1500) / 2000; r = 70 + f * 70; gg = 110 + f * 10; b = 50 + f * 50; }
        else if (h < 5200) { const f = (h - 3500) / 1700; r = 140 + f * 40; gg = 120 + f * 40; b = 100 + f * 50; }
        else { r = 235; gg = 238; b = 245; }
        const w = px[2];
        if (w > 100) { r = 60; gg = 120; b = 170; }
        const o = (y * width + x) * 4;
        img.data[o] = clamp(r * shade, 0, 255);
        img.data[o + 1] = clamp(gg * shade, 0, 255);
        img.data[o + 2] = clamp(b * shade, 0, 255);
        img.data[o + 3] = 255;
      }
    }
    g.putImageData(img, 0, 0);
    return { canvas: c, minX: hf.minX, minZ: hf.minZ, maxX: hf.maxX, maxZ: hf.maxZ };
  }

  private contactList: MapContact[] = [];
  /**
   * Other aircraft for the minimap and big map: friendly jets (blue), enemy jets and bandits (red),
   * missiles (only while flying online), and the real world's simulated traffic. Reused between calls.
   */
  mapContacts(): MapContact[] {
    const out = this.contactList;
    out.length = 0;
    this.fleet?.contacts(out);
    const net = this.net, room = net?.room;
    if (!net || !room || !net.connected) return out;
    const mine = net.jetSlot;
    for (const p of room.players) {
      if (p.crewOf !== null || p.slot === mine) continue;
      const pose = this.remotes.poseOf(p.slot);
      if (!pose) continue;
      const st = net.players.get(p.slot);
      if (this.combat?.active && st && st.hp <= 0) continue;
      _cv.set(0, 0, -1).applyQuaternion(pose.quat);
      const friend = !this.combat?.active || this.combat.friendly(p.slot);
      out.push({ id: p.slot, x: pose.pos.x, z: pose.pos.z, heading: Math.atan2(_cv.x, -_cv.z), kind: friend ? "friend" : "enemy", name: this.nameOf(p.slot), color: p.color });
    }
    this.combat?.contacts(out);
    return out;
  }

  /** For the HUD's heading-relative arrows: the world position of a place. */
  placeById(id: string): PlaceWorld | undefined {
    return this.places.find((p) => p.id === id);
  }

  get viewMode(): ViewMode {
    return this.rig.mode;
  }

  get qualityTier(): number {
    return this.quality.tier;
  }

  /** Where the jet waits for take-off: near the end of the runway, and right at the end of a very short one. */
  private lineUp(r: RunwayWorld): { x: number; z: number } {
    const d = headingVector(r.heading), back = r.length / 2 - (r.length < 1000 ? 20 : 120);
    return { x: r.x - d.x * back, z: r.z - d.z * back };
  }

  /** Where a flight that starts in the air begins. */
  private airStart(start: Start): { x: number; z: number; heading: number } {
    const valley = start === "pokhara-air", p = this.places.find((pl) => pl.id === (valley ? "pokhara" : "lukla"))!;
    return { x: p.x, z: p.z, heading: valley ? 0 : 35 * DEG };
  }

  /** Seconds flown low over ground that wasn't at full detail yet (streamed world only). */
  private coarseSeconds = 0;
  /** Streaming counters for the FPS overlay and automated checks; null on the classic map. */
  streamInfo() {
    const w = this.terrain;
    if (!(w instanceof StreamedWorld)) return null;
    return { ...w.stats, loading: w.loading, tiles: w.loadedTiles, drawn: w.visibleChunks, coarseSeconds: this.coarseSeconds };
  }

  /** Debug counters for the FPS overlay. */
  debugInfo(): string {
    const info = this.renderer?.info;
    const s = this.streamInfo();
    const map = s ? ` · ${s.loading} loading · ${(s.bytes / 1e6).toFixed(1)} MB · ${s.failed} failed · coarse ${s.coarseSeconds.toFixed(1)} s` : "";
    return `${TIERS[this.quality.tier].name} ×${this.quality.scale.toFixed(2)} · ${info?.render.calls ?? 0} draws · ${this.terrain?.visibleChunks ?? 0} chunks${map}`;
  }
}
