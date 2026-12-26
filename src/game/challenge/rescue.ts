// Search & Rescue rules: survivor sites marked by smoke, the low slow pass that finds each, the
// base runway to land on afterwards, and the score. Pure TypeScript.
import { CHALLENGE_MAX, RESCUE_HOW, clamp01, type ChallengeDifficulty, type ScorePart } from "./defs";
import { APPROACHES, landingFrame, type ApproachDef, type LandingFrame } from "../landing/landing";
import { geoToWorld, type RunwayWorld } from "../world/world";
import type { HeightField } from "../terrain/heightfield";
import { groundMax } from "./session";
import { stallKmh } from "./trials";
import type { WingLike } from "../landing/landing";

export interface RescueArea {
  /** The runway to come home to (RUNWAYS id). */
  base: "kathmandu" | "lukla";
  /** Survivor sites: name, lon, lat. The first ones are used on the easier levels. */
  sites: Array<[string, number, number]>;
}

export const RESCUE_AREAS: Record<string, RescueArea> = {
  valley: {
    base: "kathmandu",
    sites: [["Chandragiri", 85.205, 27.668], ["Shivapuri", 85.39, 27.802], ["Nagarkot", 85.52, 27.716], ["Phulchowki", 85.398, 27.572], ["Dakshinkali", 85.262, 27.605]],
  },
  khumbu: {
    base: "lukla",
    sites: [["Phakding", 86.713, 27.74], ["Khumjung", 86.722, 27.817], ["Thame", 86.652, 27.832], ["Pangboche", 86.79, 27.857], ["Dingboche", 86.83, 27.892]],
  },
  langtang: {
    base: "kathmandu",
    sites: [["Dhunche", 85.295, 28.111], ["Gosaikunda", 85.415, 28.083], ["Kutumsang", 85.535, 27.98], ["Kyanjin Gompa", 85.563, 28.211], ["Melamchi", 85.577, 27.83]],
  },
};

export interface RescueLevel {
  survivors: number;
  /** A pass finds a survivor within this distance (m), below this height above the site (m) and this speed (km/h). */
  radius: number;
  agl: number;
  speed: number;
}

export const RESCUE_LEVEL: Record<ChallengeDifficulty, RescueLevel> = {
  cadet: { survivors: 3, ...RESCUE_HOW.cadet },
  pilot: { survivors: 4, ...RESCUE_HOW.pilot },
  ace: { survivors: 5, ...RESCUE_HOW.ace },
};

/** Whether a pass at this distance, height above the site and speed finds the survivor. */
export function findsSurvivor(lv: RescueLevel, dist: number, aboveSite: number, kmh: number, speedLimit = lv.speed): boolean {
  return dist <= lv.radius && aboveSite <= lv.agl && kmh <= speedLimit;
}

export interface RescueTally {
  found: number;
  total: number;
  /** Seconds to the stop on the runway (null if not landed). */
  time: number | null;
  /** Touchdown sink (m/s), null if not landed. */
  sink: number | null;
}

/** Survivors 6,000, landing 2,000 (full under 1 m/s sink, none at 4), time 2,000 (full at par, none at twice it). */
export function scoreRescue(t: RescueTally, par: number): { total: number; parts: ScorePart[] } {
  const surv = Math.round((6000 * t.found) / t.total);
  const land = t.sink === null ? 0 : Math.round(2000 * clamp01(1 - (t.sink - 1) / 3));
  const time = t.time === null ? 0 : Math.round(2000 * clamp01(1 - (t.time - par) / par));
  return {
    total: Math.min(CHALLENGE_MAX, surv + land + time),
    parts: [
      { label: "Survivors found", points: surv, max: 6000, detail: `${t.found}/${t.total}` },
      { label: "Landing", points: land, max: 2000, detail: t.sink === null ? "not landed" : `${t.sink.toFixed(1)} m/s sink` },
      { label: "Time", points: time, max: 2000, detail: t.time === null ? "not finished" : `${Math.round(t.time)} s, par ${Math.round(par)} s` },
    ],
  };
}

/** Par: the search route's length (base → each site in turn → base) at 500 km/h, plus 90 s for the landing. */
export function rescuePar(points: Array<{ x: number; z: number }>): number {
  let d = 0;
  for (let i = 1; i < points.length; i++) d += Math.hypot(points[i].x - points[i - 1].x, points[i].z - points[i - 1].z);
  return d / (500 / 3.6) + 90;
}

/** `speed`: the pass speed limit here (km/h), raised over high sites so that it stays a margin over the stall. */
export interface RescueSite { name: string; x: number; z: number; ground: number; speed: number; found: boolean }

/** Nearest-first visiting order from (x, z): the par route. */
export function visitOrder(sites: Array<{ x: number; z: number }>, x: number, z: number): number[] {
  const left = sites.map((_, i) => i), out: number[] = [];
  let cx = x, cz = z;
  while (left.length) {
    let bi = 0, bd = Infinity;
    left.forEach((i, k) => { const d = Math.hypot(sites[i].x - cx, sites[i].z - cz); if (d < bd) { bd = d; bi = k; } });
    const i = left.splice(bi, 1)[0];
    out.push(i);
    cx = sites[i].x; cz = sites[i].z;
  }
  return out;
}

export interface RescuePlan {
  area: RescueArea;
  level: RescueLevel;
  sites: RescueSite[];
  approach: ApproachDef;
  frame: LandingFrame;
  start: { x: number; y: number; z: number; heading: number };
  par: number;
}

/** The sites, start (past the far end of the base runway, pointed at the nearest survivor), approach home and par. */
export function planRescue(hf: HeightField, runways: RunwayWorld[], variant: string, d: ChallengeDifficulty, wing: WingLike): RescuePlan {
  const area = RESCUE_AREAS[variant] ?? RESCUE_AREAS.valley;
  const level = RESCUE_LEVEL[d];
  const rw = runways.find((r) => r.id === area.base) ?? runways[0];
  const approach = area.base === "lukla" ? APPROACHES.lukla06 : APPROACHES.ktm02;
  const frame = landingFrame(rw, approach.reverse);
  const sites: RescueSite[] = area.sites.slice(0, level.survivors).map(([name, lon, lat]) => {
    const w = geoToWorld(hf.header, lon, lat);
    const ground = hf.heightAt(w.x, w.z);
    const speed = Math.max(level.speed, Math.ceil((stallKmh(wing, ground + level.agl) * 1.25) / 10) * 10);
    return { name, x: w.x, z: w.z, ground, speed, found: false };
  });
  const sx = rw.x + Math.sin(rw.heading) * 2500, sz = rw.z - Math.cos(rw.heading) * 2500;
  const order = visitOrder(sites, sx, sz);
  const first = sites[order[0]];
  const start = { x: sx, z: sz, y: Math.max(rw.level + 500, groundMax(hf, sx, sz, 1500) + 350), heading: Math.atan2(first.x - sx, -(first.z - sz)) };
  const par = rescuePar([start, ...order.map((i) => sites[i]), { x: frame.tx, z: frame.tz }]);
  return { area, level, sites, approach, frame, start, par };
}
