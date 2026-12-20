// Pure aerodynamic helpers (unit tested). SI units throughout.
import { clamp, smoothstep } from "../core/math";

export const G = 9.81;
export const RHO0 = 1.225;

export const JET = {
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
export function liftCoefficient(alpha: number): number {
  const a = Math.abs(alpha);
  const s = JET.alphaStall;
  let cl: number;
  if (a <= s) cl = JET.clAlpha * a;
  else cl = JET.clAlpha * s * (1 - 0.45 * smoothstep(s, s + 0.2, a));
  return Math.min(cl, JET.clMax * 1.05) * Math.sign(alpha);
}

/** Transonic wave drag: rises near Mach 1, eases off when supersonic. */
export function waveDrag(mach: number): number {
  if (mach < 0.86) return 0;
  if (mach < 1.05) return 0.024 * smoothstep(0.86, 1.05, mach);
  return 0.024 - 0.006 * smoothstep(1.05, 1.6, mach);
}

export function dragCoefficient(cl: number, mach: number, gearDown: number): number {
  return JET.cd0 + JET.inducedK * cl * cl + waveDrag(mach) + JET.gearDrag * gearDown;
}

/** Engine thrust in N. Afterburner adds on top of full dry thrust; both lapse with density. */
export function engineThrust(throttle: number, afterburner: boolean, rho: number): number {
  const dry = JET.thrustDry * clamp(throttle, 0, 1);
  const ab = afterburner ? JET.thrustAB - JET.thrustDry : 0;
  return (dry + ab) * Math.pow(rho / RHO0, 0.7);
}

/** Control surface effectiveness from dynamic pressure: mushy when slow, full above ~360 km/h. */
export function controlAuthority(q: number): number {
  return clamp(q / (0.5 * RHO0 * 100 * 100), 0.12, 1);
}

export function dynamicPressure(rho: number, speed: number): number {
  return 0.5 * rho * speed * speed;
}

/** 1 g level-flight stall speed at an altitude, m/s. */
export function stallSpeed(altitude: number): number {
  return Math.sqrt((JET.mass * G) / (0.5 * airDensity(altitude) * JET.wingArea * JET.clMax));
}

/** Steady level-flight top speed for a thrust setting (bisection on thrust = drag). */
export function levelTopSpeed(altitude: number, throttle: number, afterburner: boolean): number {
  const rho = airDensity(altitude), a = speedOfSound(altitude);
  const T = engineThrust(throttle, afterburner, rho);
  let lo = stallSpeed(altitude), hi = 900;
  for (let i = 0; i < 60; i++) {
    const v = (lo + hi) / 2;
    const q = dynamicPressure(rho, v);
    const cl = (JET.mass * G) / (q * JET.wingArea);
    const D = q * JET.wingArea * dragCoefficient(cl, v / a, 0);
    if (D < T) lo = v; else hi = v;
  }
  return lo;
}

export const msToKmh = (v: number) => v * 3.6;
export const kmhToMs = (v: number) => v / 3.6;
