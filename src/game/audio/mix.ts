/**
 * Pure mapping from flight state to sound parameters. Kept free of Web Audio so it can be unit
 * tested and so the per-frame audio update is just a handful of parameter writes.
 */
import { clamp, smoothstep } from "../core/math";

/** Engine RPM the throttle asks for, 0 (off) … 1 (full military power), afterburner adds a little. */
export function targetRpm(active: boolean, throttle: number, afterburner: boolean): number {
  if (!active) return 0;
  return 0.25 + 0.75 * clamp(throttle, 0, 1) + (afterburner ? 0.05 : 0);
}

/**
 * Turbines don't change speed instantly: spool up takes about two seconds, spool down a little
 * less. Returns the new RPM after dt seconds.
 */
export function spoolRpm(current: number, target: number, dt: number): number {
  const tau = target > current ? 0.9 : 0.65;
  const k = 1 - Math.exp(-Math.max(0, dt) / tau);
  return current + (target - current) * k;
}

/**
 * Airframe buffet, 0 … 1: starts as the wing nears its stall angle and is strongest past it.
 * Needs some airflow to be heard at all.
 */
export function buffetAmount(alpha: number, alphaStall: number, speedMs: number, onGround: boolean): number {
  if (onGround) return 0;
  const a = Math.abs(alpha);
  const k = smoothstep(alphaStall * 0.65, alphaStall * 1.15, a);
  return k * smoothstep(25, 70, speedMs);
}

/** Tyre rumble on the runway, 0 … 1, rising with ground speed. */
export function rollAmount(onGround: boolean, speedMs: number): number {
  if (!onGround) return 0;
  return clamp(speedMs / 80, 0, 1);
}

/** How hard a touchdown sounds, 0 … 1, from the sink rate in m/s just before contact. */
export function touchdownIntensity(sinkMs: number): number {
  return clamp(0.25 + sinkMs / 6, 0.25, 1);
}

/** Wind and weather bed: gusting wind in falling snow, a soft hiss inside cloud. */
export function weatherMix(snowfall: number, inCloud: number, speedMs: number): { gust: number; hiss: number } {
  const s = clamp(snowfall, 0, 1), c = clamp(inCloud, 0, 1);
  return {
    gust: s * (0.05 + 0.07 * smoothstep(0, 150, speedMs)),
    hiss: c * 0.05,
  };
}

/** Level of everything that isn't a warning while a warning is sounding, so warnings cut through. */
export function duckLevel(warning: boolean): number {
  return warning ? 0.45 : 1;
}

/** Warnings stay audible even with the effects slider at zero; only mute silences them. */
export function alertLevel(effects: number): number {
  return Math.max(clamp(effects, 0, 1), 0.6);
}
