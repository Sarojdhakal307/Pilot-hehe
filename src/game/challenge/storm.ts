// Extreme Weather Survival rules: a route of checkpoints through a storm, storm cells along it
// that throw lightning at the jet, gusts, and the score. Pure TypeScript.
import { CHALLENGE_MAX, STORM_HOW, clamp01, type ChallengeDifficulty, type ScorePart } from "./defs";
import { geoToWorld } from "../world/world";
import type { HeightField } from "../terrain/heightfield";
import type { Hoop } from "../landing/hoops";

export interface StormRoute {
  /** Checkpoints: name, lon, lat. The first is the start, the last is clear air beyond the storm. */
  points: Array<[string, number, number]>;
}

export const STORM_ROUTES: Record<string, StormRoute> = {
  valley: {
    points: [["Budhanilkantha", 85.36, 27.78], ["Sankhu", 85.48, 27.73], ["Godavari", 85.39, 27.59], ["Kirtipur", 85.28, 27.68], ["Nagarjun", 85.25, 27.75]],
  },
  monsoon: {
    points: [["Dhading", 84.9, 27.88], ["Trishuli", 85.1, 27.92], ["Kakani", 85.25, 27.81], ["Thankot", 85.2, 27.69], ["Kirtipur", 85.28, 27.68]],
  },
  khumbu: {
    points: [["Lobuche", 86.81, 27.948], ["Dingboche", 86.83, 27.892], ["Tengboche", 86.764, 27.836], ["Namche", 86.713, 27.805], ["Lukla", 86.7317, 27.6874]],
  },
};

export interface StormLevel {
  /** Storm cells on the route (at the middle of legs spread along it). */
  cells: number;
  /** Cell radius (m), at most CELL_SHARE of the leg it sits on. */
  cellRadius: number;
  /** Lightning strikes per second in a cell's core (scaled by the depth squared: the fringe is mild), and damage per strike (of 100). */
  strikeRate: number;
  strikeDamage: number;
  /** Background weather everywhere, 0..1. */
  fog: number;
  snow: number;
  turbulence: number;
  /** Gusts: peak acceleration (m/s²); inside a cell this is multiplied by CELL_GUST. */
  gust: number;
  /** A checkpoint counts within this distance (m). */
  reach: number;
}

export const STORM_LEVEL: Record<ChallengeDifficulty, StormLevel> = {
  cadet: { cells: 2, cellRadius: 900, strikeRate: 0.1, strikeDamage: STORM_HOW.cadet.damage, fog: 0.15, snow: 0.35, turbulence: 0.2, gust: 0.8, reach: 320 },
  pilot: { cells: 3, cellRadius: 1100, strikeRate: 0.15, strikeDamage: STORM_HOW.pilot.damage, fog: 0.25, snow: 0.6, turbulence: 0.35, gust: 1.3, reach: 240 },
  ace: { cells: 4, cellRadius: 1300, strikeRate: 0.22, strikeDamage: STORM_HOW.ace.damage, fog: 0.35, snow: 0.9, turbulence: 0.5, gust: 1.9, reach: 180 },
};

export const CELL_GUST = 2.5;
/** Shortest gap between two strikes on the jet (s). */
export const STRIKE_GAP = 1.5;

/** Strike chance this step, at this depth into a cell. */
export const strikeChance = (lv: StormLevel, depth: number, dt: number) => lv.strikeRate * depth * depth * dt;
export const CELL_SHARE = 0.3;
/** Clearance over the highest ground along the legs next to a checkpoint (m). */
export const CHECK_CLEAR = 230;

export interface StormCell { x: number; z: number; r: number }
export interface StormPlan {
  route: StormRoute;
  level: StormLevel;
  /** Checkpoints after the start, at heights that clear the legs either side. */
  checks: Array<Hoop & { name: string }>;
  cells: StormCell[];
  start: { x: number; y: number; z: number; heading: number };
  /** Route length (m) and par (s). */
  length: number;
  par: number;
}

/** Highest ground along a leg, sampled every 100 m across a 600 m wide band. */
export function legMax(hf: HeightField, ax: number, az: number, bx: number, bz: number): number {
  const len = Math.hypot(bx - ax, bz - az), ux = (bx - ax) / (len || 1), uz = (bz - az) / (len || 1);
  let m = -Infinity;
  for (let s = 0; s <= len; s += 100) for (const o of [-300, 0, 300]) m = Math.max(m, hf.heightAt(ax + ux * s - uz * o, az + uz * s + ux * o));
  return m;
}

/** Which legs carry a cell: spread evenly along the route, at most one per leg. */
export function cellLegs(legs: number, cells: number): number[] {
  const n = Math.min(legs, cells), out: number[] = [];
  for (let k = 0; k < n; k++) out.push(Math.min(legs - 1, Math.floor(((k + 0.5) * legs) / n)));
  return out;
}

export function planStorm(hf: HeightField, variant: string, d: ChallengeDifficulty): StormPlan {
  const route = STORM_ROUTES[variant] ?? STORM_ROUTES.valley;
  const level = STORM_LEVEL[d];
  const pts = route.points.map(([name, lon, lat]) => ({ name, ...geoToWorld(hf.header, lon, lat) }));
  const legs = pts.slice(0, -1).map((p, i) => legMax(hf, p.x, p.z, pts[i + 1].x, pts[i + 1].z));
  const ys = pts.map((_, i) => Math.max(i > 0 ? legs[i - 1] : -Infinity, i < legs.length ? legs[i] : -Infinity) + CHECK_CLEAR);
  const checks = pts.slice(1).map((p, k) => {
    const i = k + 1, a = pts[i - 1];
    const len = Math.hypot(p.x - a.x, p.z - a.z) || 1;
    return { name: p.name, x: p.x, z: p.z, y: ys[i], nx: (p.x - a.x) / len, nz: (p.z - a.z) / len };
  });
  const cells = cellLegs(legs.length, level.cells).map((i) => {
    const a = pts[i], b = pts[i + 1];
    return { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2, r: Math.min(level.cellRadius, CELL_SHARE * Math.hypot(b.x - a.x, b.z - a.z)) };
  });
  const s0 = pts[0], s1 = pts[1];
  const start = { x: s0.x, z: s0.z, y: ys[0], heading: Math.atan2(s1.x - s0.x, -(s1.z - s0.z)) };
  let length = 0;
  for (let i = 1; i < pts.length; i++) length += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z, ys[i] - ys[i - 1]);
  return { route, level, checks, cells, start, length, par: length / (600 / 3.6) + 20 };
}

/** How deep inside a cell (0 outside, 1 in its core), from the distance to its centre. */
export function cellDepth(dist: number, r: number): number {
  return clamp01((r * 1.25 - dist) / (r * 0.6));
}

export interface StormTally {
  checks: number;
  total: number;
  damage: number;
  strikes: number;
  time: number | null;
}

/** Checkpoints 5,000, airframe 3,000 (less for damage), time 2,000 (full at par, none at twice it). */
export function scoreStorm(t: StormTally, par: number): { total: number; parts: ScorePart[] } {
  const checks = Math.round((5000 * t.checks) / t.total);
  const hull = t.time === null ? 0 : Math.round(3000 * clamp01(1 - t.damage / 100));
  const time = t.time === null ? 0 : Math.round(2000 * clamp01(1 - (t.time - par) / par));
  return {
    total: Math.min(CHALLENGE_MAX, checks + hull + time),
    parts: [
      { label: "Checkpoints", points: checks, max: 5000, detail: `${t.checks}/${t.total}` },
      { label: "Airframe", points: hull, max: 3000, detail: t.strikes ? `${Math.round(t.damage)}% damage, ${t.strikes} strike${t.strikes === 1 ? "" : "s"}` : "no strikes" },
      { label: "Time", points: time, max: 2000, detail: t.time === null ? "not finished" : `${Math.round(t.time)} s, par ${Math.round(par)} s` },
    ],
  };
}
