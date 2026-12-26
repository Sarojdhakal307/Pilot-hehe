// Formation Challenge rules: the lead's route (built from a race course, rounded and lifted clear
// of the terrain), its pose along it, the wing slots, and the score. Pure TypeScript.
import { geoToWorld } from "../world/world";
import type { HeightField } from "../terrain/heightfield";
import { CHALLENGE_MAX, clamp01, type ChallengeDifficulty, type ScorePart } from "./defs";

export interface FormationLevel {
  /** Lead speed (m/s), and how much it varies (m/s, Ace only). */
  speed: number;
  surge: number;
  /** In position within this distance of the slot (m). */
  tol: number;
  /** Seconds between calls to change slot (0: no calls). */
  callEvery: number;
}

export const FORMATION_LEVEL: Record<ChallengeDifficulty, FormationLevel> = {
  cadet: { speed: 150, surge: 0, tol: 40, callEvery: 0 },
  pilot: { speed: 165, surge: 0, tol: 28, callEvery: 45 },
  ace: { speed: 180, surge: 10, tol: 20, callEvery: 35 },
};

/** Where each formation flies: a racetrack (two straights joined by half circles) round a centre. */
export interface FormationTrack {
  lon: number;
  lat: number;
  /** Direction of the straights (degrees from north), straight length and turn radius (m). */
  axis: number;
  straight: number;
  radius: number;
  laps: number;
}

export const FORMATION_TRACKS: Record<string, FormationTrack> = {
  phewa: { lon: 83.985, lat: 28.2, axis: 105, straight: 7000, radius: 3500, laps: 1 },
  valley: { lon: 85.33, lat: 27.7, axis: 95, straight: 6000, radius: 3500, laps: 1 },
  chitwan: { lon: 84.45, lat: 27.62, axis: 90, straight: 8000, radius: 4000, laps: 1 },
};

/** Clearance over the ground (m) and steepest climb or dive of the lead's route. */
export const ROUTE_CLEARANCE = 220;
export const ROUTE_MAX_SLOPE = Math.tan((7 * Math.PI) / 180);
const SAMPLE = 20;

export type SlotId = "right" | "left" | "trail" | "farright";
export const SLOT_NAME: Record<SlotId, string> = { right: "Right wing", left: "Left wing", trail: "Trail", farright: "Far right" };
/** Slot offsets in the lead's level frame: right, up, back (m). Wings match the formation autopilot's. */
export const SLOTS: Record<SlotId, [number, number, number]> = {
  right: [26, -3.5, 22], left: [-26, -3.5, 22], trail: [0, -12, 60], farright: [52, -7, 44],
};
export const CALL_ORDER: SlotId[] = ["right", "left", "trail", "farright", "left", "right"];

/** The lead's route: points every 20 m with heading and bank, and its length. */
export interface LeadRoute {
  x: Float32Array;
  y: Float32Array;
  z: Float32Array;
  /** Heading (rad, 0 = north) and curvature (rad per metre, + = turning right). */
  hdg: Float32Array;
  curv: Float32Array;
  length: number;
}

export function buildRoute(t: FormationTrack, hf: HeightField): LeadRoute {
  const c = geoToWorld(hf.header, t.lon, t.lat);
  const ax = (t.axis * Math.PI) / 180;
  const fx = Math.sin(ax), fz = -Math.cos(ax), rx = -fz, rz = fx;
  // one lap clockwise: down the right-hand straight, round, back along the left, round
  const lapLen = 2 * t.straight + 2 * Math.PI * t.radius;
  const xs: number[] = [], zs: number[] = [], ys: number[] = [];
  const total = lapLen * t.laps;
  for (let d = 0; d <= total; d += SAMPLE) {
    let u = d % lapLen, along: number, side: number;
    const h = t.straight / 2;
    if (u < t.straight) { along = -h + u; side = -t.radius; }
    else if ((u -= t.straight) < Math.PI * t.radius) { const a = u / t.radius; along = h + Math.sin(a) * t.radius; side = -Math.cos(a) * t.radius; }
    else if ((u -= Math.PI * t.radius) < t.straight) { along = h - u; side = t.radius; }
    else { const a = (u - t.straight) / t.radius; along = -h - Math.sin(a) * t.radius; side = Math.cos(a) * t.radius; }
    xs.push(c.x + fx * along + rx * side);
    zs.push(c.z + fz * along + rz * side);
    ys.push(0);
  }
  const n = xs.length;
  // clear the ground under and beside the route, then limit the climbs and dives (only ever raising)
  for (let i = 0; i < n; i++) {
    let gmax = -Infinity;
    for (const [dx, dz] of [[0, 0], [150, 0], [-150, 0], [0, 150], [0, -150], [300, 300], [-300, -300], [300, -300], [-300, 300]]) gmax = Math.max(gmax, hf.heightAt(xs[i] + dx, zs[i] + dz));
    ys[i] = Math.max(ys[i], gmax + ROUTE_CLEARANCE);
  }
  for (let i = 1; i < n; i++) ys[i] = Math.max(ys[i], ys[i - 1] - SAMPLE * ROUTE_MAX_SLOPE);
  for (let i = n - 2; i >= 0; i--) ys[i] = Math.max(ys[i], ys[i + 1] - SAMPLE * ROUTE_MAX_SLOPE);
  const hdg = new Float32Array(n), curv = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1);
    hdg[i] = Math.atan2(xs[b] - xs[a], -(zs[b] - zs[a]));
  }
  // curvature over ±300 m, so the lead rolls into turns over a few seconds instead of snapping
  const W = 15;
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - W), b = Math.min(n - 1, i + W);
    let d = hdg[b] - hdg[a];
    while (d > Math.PI) d -= 2 * Math.PI;
    while (d < -Math.PI) d += 2 * Math.PI;
    curv[i] = b > a ? d / ((b - a) * SAMPLE) : 0;
  }
  return { x: Float32Array.from(xs), y: Float32Array.from(ys), z: Float32Array.from(zs), hdg, curv, length: (n - 1) * SAMPLE };
}

export interface LeadPose { x: number; y: number; z: number; heading: number; pitch: number; bank: number }

/** The lead's pose at distance s along the route, flying at speed v. */
export function leadPose(r: LeadRoute, s: number, v: number, out: LeadPose): LeadPose {
  const n = r.x.length;
  const f = Math.max(0, Math.min(n - 1.001, s / SAMPLE));
  const i = Math.floor(f), t = f - i;
  out.x = r.x[i] + (r.x[i + 1] - r.x[i]) * t;
  out.y = r.y[i] + (r.y[i + 1] - r.y[i]) * t;
  out.z = r.z[i] + (r.z[i + 1] - r.z[i]) * t;
  let dh = r.hdg[i + 1] - r.hdg[i];
  while (dh > Math.PI) dh -= 2 * Math.PI;
  while (dh < -Math.PI) dh += 2 * Math.PI;
  out.heading = r.hdg[i] + dh * t;
  out.pitch = Math.atan2(r.y[i + 1] - r.y[i], SAMPLE);
  const k = r.curv[i] + (r.curv[i + 1] - r.curv[i]) * t;
  out.bank = Math.atan((v * v * k) / 9.81);
  return out;
}

/** World position of a slot behind a lead pose (level frame: heading only). */
export function slotPoint(p: LeadPose, slot: SlotId, out: { x: number; y: number; z: number }): { x: number; y: number; z: number } {
  const [r, u, b] = SLOTS[slot];
  const fx = Math.sin(p.heading), fz = -Math.cos(p.heading);
  const rx = -fz, rz = fx;
  out.x = p.x + rx * r - fx * b;
  out.y = p.y + u;
  out.z = p.z + rz * r - fz * b;
  return out;
}

/** The slot error in the lead's level frame: ahead (+ = you are ahead), right, up. */
export function slotError(p: LeadPose, slot: { x: number; y: number; z: number }, x: number, y: number, z: number): [number, number, number] {
  const fx = Math.sin(p.heading), fz = -Math.cos(p.heading);
  const dx = x - slot.x, dz = z - slot.z;
  return [dx * fx + dz * fz, dx * -fz + dz * fx, y - slot.y];
}

/** 1 in position, falling to 0 at four times the tolerance. */
export function positionQuality(dist: number, tol: number): number {
  return clamp01(1 - Math.max(0, dist - tol) / (tol * 3));
}

export interface FormationTally {
  /** Seconds flown, and the sum of position quality over them. */
  time: number;
  quality: number;
  /** Seconds within the tolerance. */
  inPos: number;
  breakaways: number;
  nearMisses: number;
}

/** Position 8,000; discipline 2,000 (−500 a breakaway, −300 a near miss). */
export function scoreFormation(t: FormationTally, finished: boolean): { total: number; parts: ScorePart[] } {
  const q = t.time > 0 ? t.quality / t.time : 0;
  const pos = Math.round(8000 * q * (finished ? 1 : Math.min(1, t.time / 60) * 0.5));
  const disc = Math.max(0, 2000 - t.breakaways * 500 - t.nearMisses * 300);
  const parts: ScorePart[] = [
    { label: "Position", points: pos, max: 8000, detail: `${Math.round(q * 100)}% average${finished ? "" : " · route not finished"}` },
    { label: "Discipline", points: disc, max: 2000, detail: t.breakaways || t.nearMisses ? `${t.breakaways} breakaway${t.breakaways === 1 ? "" : "s"}, ${t.nearMisses} near miss${t.nearMisses === 1 ? "" : "es"}` : "never broke formation" },
  ];
  return { total: Math.min(CHALLENGE_MAX, pos + disc), parts };
}
