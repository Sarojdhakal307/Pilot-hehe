// Pure aerodynamic helpers (unit tested). SI units throughout.
import { clamp, smoothstep } from "../core/math";

export const G = 9.81;
export const RHO0 = 1.225;

export interface JetSpec {
  mass: number; wingArea: number; thrustDry: number; thrustAB: number; cd0: number; inducedK: number; clAlpha: number;
  alphaStall: number; clMax: number; gearDrag: number; maxG: number; minG: number; pitchRate: number; rollRate: number; yawRate: number;
  gearHeight: number; bellyHeight: number;
  /** Propellers: thrust falls with speed, to half at this many m/s. Jets: unset. */
  propSpeed?: number;
  /** Speed (m/s) from which the nose can be raised on the runway, and from which the controls are fully effective. */
  rotateSpeed?: number; authoritySpeed?: number;
  /** Wheels that stay down. Their drag is part of cd0. */
  fixedGear?: boolean;
}

/** The baseline fighter; other aircraft types are variations of it (see aircraft/catalog.ts). */
export const JET: JetSpec = {
  mass: 12000,
  wingArea: 28,
  thrustDry: 78000,
  thrustAB: 136000,
  cd0: 0.032,
  inducedK: 0.11,
  clAlpha: 4.6,
  alphaStall: 0.3, // rad (~17°)
  clMax: 1.38,
  gearDrag: 0.028,
  maxG: 9,
  minG: -3,
  pitchRate: 1.15, // rad/s at full authority
  rollRate: 3.4,
  yawRate: 0.38,
  gearHeight: 2.3, // CG above wheel contact
  bellyHeight: 1.1,
};

/** ISA-like exponential atmosphere. */
export function airDensity(altitude: number): number {
  return RHO0 * Math.exp(-Math.max(0, altitude) / 8500);
}

export function speedOfSound(altitude: number): number {
  return Math.max(295, 340.3 - 0.0041 * Math.max(0, altitude));
}

/** Lift coefficient vs angle of attack with a soft post-stall drop. Odd-symmetric. */
export function liftCoefficient(alpha: number, J: JetSpec = JET): number {
  const a = Math.abs(alpha);
  const s = J.alphaStall;
  let cl: number;
  if (a <= s) cl = J.clAlpha * a;
  else cl = J.clAlpha * s * (1 - 0.45 * smoothstep(s, s + 0.2, a));
  return Math.min(cl, J.clMax * 1.05) * Math.sign(alpha);
}

/** Transonic wave drag: rises near Mach 1, eases off when supersonic. */
export function waveDrag(mach: number): number {
  if (mach < 0.86) return 0;
  if (mach < 1.05) return 0.024 * smoothstep(0.86, 1.05, mach);
  return 0.024 - 0.006 * smoothstep(1.05, 1.6, mach);
}

export function dragCoefficient(cl: number, mach: number, gearDown: number, J: JetSpec = JET): number {
  return J.cd0 + J.inducedK * cl * cl + waveDrag(mach) + J.gearDrag * gearDown;
}

/** Engine thrust in N. Afterburner adds on top of full dry thrust; both lapse with density. */
export function engineThrust(throttle: number, afterburner: boolean, rho: number, J: JetSpec = JET, speed = 0): number {
  const dry = J.thrustDry * clamp(throttle, 0, 1);
  const ab = afterburner ? J.thrustAB - J.thrustDry : 0;
  const T = (dry + ab) * Math.pow(rho / RHO0, 0.7);
  return J.propSpeed ? T / (1 + speed / J.propSpeed) : T;
}

/** Control surface effectiveness from dynamic pressure: mushy when slow, full above ~360 km/h. */
export function controlAuthority(q: number, full = 100): number {
  return clamp(q / (0.5 * RHO0 * full * full), 0.12, 1);
}

export function dynamicPressure(rho: number, speed: number): number {
  return 0.5 * rho * speed * speed;
}

/** 1 g level-flight stall speed at an altitude, m/s. */
export function stallSpeed(altitude: number, J: JetSpec = JET): number {
  return Math.sqrt((J.mass * G) / (0.5 * airDensity(altitude) * J.wingArea * J.clMax));
}

/** Steady level-flight top speed for a thrust setting (bisection on thrust = drag). */
export function levelTopSpeed(altitude: number, throttle: number, afterburner: boolean, J: JetSpec = JET): number {
  const rho = airDensity(altitude), a = speedOfSound(altitude);
  let lo = stallSpeed(altitude, J), hi = 900;
  for (let i = 0; i < 60; i++) {
    const v = (lo + hi) / 2;
    const q = dynamicPressure(rho, v);
    const cl = (J.mass * G) / (q * J.wingArea);
    const D = q * J.wingArea * dragCoefficient(cl, v / a, 0, J);
    if (D < engineThrust(throttle, afterburner, rho, J, v)) lo = v; else hi = v;
  }
  return lo;
}

export const msToKmh = (v: number) => v * 3.6;
export const kmhToMs = (v: number) => v / 3.6;
