/**
 * Game modes as modules. The engine owns the world, the jet and the shared run state; a mode
 * module owns only its rules: what scores, what ends the run, what the HUD shows and what goes
 * into the results. A new mode is a new module, not more branches in engine.ts.
 */
import type { AudioSystem } from "../audio/audio";
import type { Emitter } from "../core/events";
import type { BattleRun, PlaceWorld, RaceRun, ScreenFx } from "../engine";
import type { NetClient } from "../net/client";
import type { Aircraft } from "../physics/flight";
import type { ScoreKeeper } from "../scoring/scoring";
import type { ChallengeTelemetry, EngineEvents, FlightRecord, GameMode, LandingTelemetry, RaceTelemetry, Telemetry } from "../types";
import type { ChallengeCtx } from "../challenge/session";
import type { ChallengeRun } from "./challenge";
import type { LandingRun } from "./landing";

/** What a mode module may read and change on the engine. Built once by the engine. */
export interface ModeHost {
  readonly ac: Aircraft;
  readonly audio: AudioSystem;
  readonly events: Emitter<EngineEvents>;
  readonly fx: ScreenFx;
  readonly score: ScoreKeeper;
  readonly places: PlaceWorld[];
  readonly visited: boolean[];
  readonly state: string;
  readonly runTime: number;
  readonly touchedDown: boolean;
  /** Flying low between valley walls (scoring). */
  readonly valley: boolean;
  readonly race: RaceRun | null;
  readonly battle: BattleRun | null;
  readonly net: NetClient | null;
  /** Reused race HUD object (no per-frame allocation). */
  readonly raceTm: RaceTelemetry;
  readonly landing: LandingRun | null;
  readonly landingTm: LandingTelemetry;
  readonly challenge: ChallengeRun | null;
  readonly challengeTm: ChallengeTelemetry;
  readonly challengeCtx: ChallengeCtx;
  /** Sink rate (m/s) at the last touchdown. */
  readonly lastSink: number;
  /** Seconds since the run's goal was met, or -1. The run ends a moment after. */
  completeTimer: number;
  /** Seconds the jet has sat still on the ground after landing. */
  landedTimer: number;
  haptic(pattern: number | number[]): void;
  finish(outcome: FlightRecord["outcome"]): void;
  /** Drop the race state and its gates. */
  clearRace(): void;
  /** Drop the battle state and stop combat. */
  clearBattle(): void;
  /** Drop the Landing Challenge state and its hoops. */
  clearLanding(): void;
  /** Drop the challenge state, its visuals and weather. */
  clearChallenge(): void;
}

export interface ModeModule {
  /** The modes this module runs (Explore covers three variants). */
  readonly id: GameMode;
  /** Whether a crash is impossible right now (free flight, or a finished racer). */
  invulnerable(h: ModeHost): boolean;
  /** Every frame, whatever the state: countdowns, gate tracking, GO calls. */
  update(h: ModeHost): void;
  /** Every frame while playing: scoring, goals and the conditions that end the run. */
  step(h: ModeHost, dt: number): void;
  /** Mode-specific HUD fields. The engine has already reset them to "none". */
  hud(h: ModeHost, t: Telemetry): void;
  /** Mode-specific parts of the run's record. */
  results(h: ModeHost, rec: FlightRecord): void;
  /** Leaving this mode for another: drop its state. */
  teardown(h: ModeHost): void;
}

/** Counts the goal timer up and ends the run as completed after `delay` seconds. */
export function tickComplete(h: ModeHost, dt: number, delay: number): void {
  if (h.completeTimer < 0) return;
  h.completeTimer += dt;
  if (h.completeTimer > delay) h.finish("completed");
}
