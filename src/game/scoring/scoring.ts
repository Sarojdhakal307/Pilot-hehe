// Scoring rules. Pure functions are unit tested; ScoreKeeper holds per-run state.
import { clamp, smoothstep, lerp } from "../core/math";

export const LOW_ALT = 300; // m AGL, top of the maximum-multiplier band
export const MAX_MULT = 5;

/** Altitude-above-ground multiplier: max at 0-300 m, fading to almost nothing very high. */
export function aglMultiplier(agl: number): number {
  if (agl <= LOW_ALT) return MAX_MULT;
  if (agl <= 1000) return lerp(MAX_MULT, 1, smoothstep(LOW_ALT, 1000, agl));
  if (agl <= 3000) return lerp(1, 0.2, smoothstep(1000, 3000, agl));
  return lerp(0.2, 0.05, smoothstep(3000, 5000, agl));
}

/** Combo multiplier grows every level of continuous low flying, capped at 3x. */
export function comboMultiplier(level: number): number {
  return 1 + clamp(level, 0, 8) * 0.25;
}

/** Points per second before multipliers; faster flying scores more. */
export function basePointsPerSecond(speedKmh: number): number {
  return 10 * (0.4 + clamp(speedKmh, 0, 2500) / 1000);
}

/** Extra points per second for being fast while low. */
export function speedBonusPerSecond(speedKmh: number, agl: number): number {
  return agl < LOW_ALT && speedKmh > 700 ? (speedKmh - 700) / 20 : 0;
}

export const HIMAL_FIRST_VISIT = 5000;
export const HIMAL_LOW_PASS = 2500;
export const LANDMARK_FIRST_VISIT = 1500;
export const MISSION_COMPLETE = 20000;
export const COMBO_STEP_SECONDS = 6;
export const VALLEY_STEP_SECONDS = 4;
export const VALLEY_BONUS = 250;

export interface ScoreInput {
  agl: number;
  speedKmh: number;
  valley: boolean;
  airborne: boolean;
}

export type PopupFn = (text: string, points: number, kind: "bonus" | "combo" | "warn") => void;

export class ScoreKeeper {
  score = 0;
  multiplier = 1;
  comboLevel = 0;
  private lowTime = 0;
  private highGrace = 0;
  private valleyTime = 0;

  constructor(private popup: PopupFn) {}

  reset(): void {
    this.score = 0;
    this.multiplier = 1;
    this.comboLevel = 0;
    this.lowTime = 0;
    this.highGrace = 0;
    this.valleyTime = 0;
  }

  addBonus(points: number, text: string): void {
    this.score += points;
    this.popup(text, points, "bonus");
  }

  update(dt: number, s: ScoreInput): void {
    if (!s.airborne || s.speedKmh < 200) {
      this.multiplier = 1;
      return;
    }
    const low = s.agl < LOW_ALT;
    if (low) {
      this.highGrace = 0;
      this.lowTime += dt;
      if (this.lowTime >= COMBO_STEP_SECONDS) {
        this.lowTime -= COMBO_STEP_SECONDS;
        if (this.comboLevel < 8) {
          this.comboLevel++;
          const pts = 100 * this.comboLevel;
          this.score += pts;
          this.popup(`COMBO x${comboMultiplier(this.comboLevel).toFixed(2)}`, pts, "combo");
        }
      }
    } else {
      this.highGrace += dt;
      if (this.highGrace > 1.5 && this.comboLevel > 0) {
        this.comboLevel = 0;
        this.lowTime = 0;
        this.popup("COMBO LOST", 0, "warn");
      }
    }
    if (s.valley) {
      this.valleyTime += dt;
      if (this.valleyTime >= VALLEY_STEP_SECONDS) {
        this.valleyTime -= VALLEY_STEP_SECONDS;
        this.score += VALLEY_BONUS;
        this.popup("VALLEY RUN", VALLEY_BONUS, "bonus");
      }
    } else this.valleyTime = Math.max(0, this.valleyTime - dt * 2);

    this.multiplier = aglMultiplier(s.agl) * comboMultiplier(this.comboLevel);
    this.score += (basePointsPerSecond(s.speedKmh) * this.multiplier + speedBonusPerSecond(s.speedKmh, s.agl)) * dt;
  }
}
