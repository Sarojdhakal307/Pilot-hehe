/**
 * What a challenge session (one attempt at one challenge) may use, and what it must provide. The
 * engine builds one ChallengeCtx; each challenge kind is a factory that makes a session from it.
 */
import type * as THREE from "three";
import type { AudioSystem } from "../audio/audio";
import type { PlaceWorld, ScreenFx } from "../engine";
import type { Aircraft } from "../physics/flight";
import type { HeightField } from "../terrain/heightfield";
import type { RunwayWorld } from "../world/world";
import type { BuiltCourse } from "../race/courses";
import type { Hoop } from "../landing/hoops";
import type { ChallengeTelemetry } from "../types";
import type { ChallengeDifficulty, ScorePart } from "./defs";

/** Weather a challenge can add on top of the world's: 0..1 each. */
export interface ChallengeWeather {
  /** Fog: the same whiteout as flying in cloud, at this strength. */
  fog: number;
  snow: number;
  /** Camera shake (as in cloud). The jet itself is pushed by the session. */
  turbulence: number;
}

export interface ChallengeCtx {
  readonly ac: Aircraft;
  readonly hf: HeightField;
  readonly audio: AudioSystem;
  readonly fx: ScreenFx;
  readonly places: PlaceWorld[];
  readonly runways: RunwayWorld[];
  /** Seconds since the attempt started. */
  readonly runTime: number;
  /** Sink rate at the last touchdown (m/s). */
  readonly lastSink: number;
  readonly weather: ChallengeWeather;
  /** Engine clock (s), for animation. */
  readonly time: number;
  /** How far the drawn jet lags the simulation (s): draw other aircraft this far back to match. */
  readonly renderLag: number;
  /** A scene group for the session's own visuals; the session removes and disposes what it adds. */
  readonly group: THREE.Group;
  popup(text: string, kind: "bonus" | "himal" | "combo" | "warn"): void;
  haptic(pattern: number | number[]): void;
  /** The point the HUD marker points at (null hides it). */
  setTarget(p: { x: number; y: number; z: number } | null): void;
  /** Rings to fly through (null removes them; radius CHALLENGE_HOOP_RADIUS), and which one is next. */
  setHoops(h: Hoop[] | null): void;
  setNextHoop(i: number): void;
  /** Race gates (null removes them), and which progress step is next. */
  setCourse(c: BuiltCourse | null): void;
  setNextGate(k: number): void;
}

export interface ChallengeStart {
  x: number;
  y: number;
  z: number;
  /** Radians, 0 = north. */
  heading: number;
  speed: number;
  gearDown?: boolean;
  throttle?: number;
}

export interface ChallengeResult {
  /** 0..10,000 (ignored when the attempt failed). */
  score: number;
  parts: ScorePart[];
  stats: Array<{ label: string; value: string }>;
}

export interface ChallengeSession {
  readonly start: ChallengeStart;
  /** The opening hint. */
  readonly hint: string;
  /** Every frame while playing, also after the decision (animate the session's own visuals here). */
  frame?(c: ChallengeCtx, dt: number): void;
  /** Every frame while playing, until the decision. Return a decision to end the attempt: fail code, or null for success. */
  step(c: ChallengeCtx, dt: number): { fail: string | null } | void;
  /** Time ran out: the fail code, or null when what was done still counts. */
  timeUp(c: ChallengeCtx): string | null;
  /** Ended from the pause menu before a decision: the fail code, or null when it still counts. */
  quit(c: ChallengeCtx): string | null;
  /** Fill the HUD (title and timer are set already). */
  hud(c: ChallengeCtx, tm: ChallengeTelemetry): void;
  result(c: ChallengeCtx, fail: string | null, timeLeft: number): ChallengeResult;
  /** Drop visuals and weather. */
  dispose(c: ChallengeCtx): void;
}

export const CHALLENGE_HOOP_RADIUS = 60;

export type SessionFactory = (c: ChallengeCtx, variant: string, d: ChallengeDifficulty) => ChallengeSession;

/** Highest ground within `r` metres of (x, z), sampled on a grid. */
export function groundMax(hf: HeightField, x: number, z: number, r: number, step = 250): number {
  let m = -Infinity;
  for (let dz = -r; dz <= r; dz += step) for (let dx = -r; dx <= r; dx += step) {
    if (dx * dx + dz * dz <= r * r) m = Math.max(m, hf.heightAt(x + dx, z + dz));
  }
  return m;
}
