// Race courses: shared by the browser engine and the multiplayer server, so both build the exact
// same gates from the same terrain. Pure TypeScript (no DOM, no Three).
import type { HeightField } from "../terrain/heightfield";
import { geoToWorld } from "../world/world";

export type CourseId = "phewa" | "valley" | "kaligandaki" | "sanctuary" | "khumbu";
export const COURSE_IDS: CourseId[] = ["phewa", "valley", "kaligandaki", "sanctuary", "khumbu"];

export interface CourseDef {
  id: CourseId;
  name: string;
  nameNe: string;
  blurb: string;
  difficulty: "easy" | "medium" | "hard";
  /** Loops finish back through the first gate; point-to-point courses finish at the last gate. */
  loop: boolean;
  defaultLaps: number;
  /** lon, lat, gate centre height above the highest ground under the ring (m). */
  gates: Array<[number, number, number]>;
}

export const COURSES: Record<CourseId, CourseDef> = {
  phewa: {
    id: "phewa", name: "Phewa Sprint", nameNe: "फेवा स्प्रिन्ट", difficulty: "easy", loop: true, defaultLaps: 3,
    blurb: "A short loop over Pokhara: Phewa Lake, Sarangkot ridge, the Seti gorge and Begnas Lake.",
    gates: [[83.982, 28.2], [83.945, 28.212], [83.935, 28.247], [84.0, 28.272], [84.088, 28.172], [84.03, 28.152]].map(([a, b]) => [a, b, 140] as [number, number, number]),
  },
  valley: {
    id: "valley", name: "Kathmandu Valley Circuit", nameNe: "काठमाडौं उपत्यका सर्किट", difficulty: "easy", loop: true, defaultLaps: 2,
    blurb: "Round the capital: Boudhanath, Budhanilkantha, Swayambhu, Patan and Bhaktapur.",
    gates: [[85.359, 27.697, 150], [85.362, 27.721, 150], [85.362, 27.77, 220], [85.29, 27.715, 160], [85.325, 27.673, 150], [85.428, 27.672, 160]],
  },
  kaligandaki: {
    id: "kaligandaki", name: "Kali Gandaki Gorge", nameNe: "काली गण्डकी गल्छी", difficulty: "medium", loop: false, defaultLaps: 1,
    blurb: "Thread the world's deepest gorge between Dhaulagiri and Annapurna, from Beni to Kagbeni.",
    gates: [[83.567, 28.35, 180], [83.62, 28.42, 180], [83.64, 28.48, 170], [83.645, 28.6, 160], [83.61, 28.65, 170], [83.68, 28.75, 170], [83.725, 28.782, 160], [83.785, 28.832, 180]],
  },
  sanctuary: {
    id: "sanctuary", name: "Annapurna Sanctuary", nameNe: "अन्नपूर्ण अभयारण्य", difficulty: "hard", loop: false, defaultLaps: 1,
    blurb: "From Pokhara up the Modi Khola into the amphitheatre of Annapurna Base Camp.",
    gates: [[83.985, 28.215, 200], [83.88, 28.3, 200], [83.8, 28.375, 180], [83.82, 28.42, 180], [83.86, 28.47, 170], [83.878, 28.5, 170], [83.878, 28.53, 160]],
  },
  khumbu: {
    id: "khumbu", name: "Khumbu Run", nameNe: "खुम्बु दौड", difficulty: "hard", loop: false, defaultLaps: 1,
    blurb: "Lukla to the roof of the world: Namche, Tengboche, Lobuche, then over the summit of Sagarmatha.",
    gates: [[86.73, 27.687, 170], [86.712, 27.742, 170], [86.714, 27.805, 180], [86.764, 27.836, 170], [86.818, 27.895, 170], [86.81, 27.948, 170], [86.83, 27.98, 200], [86.925, 27.988, 160]],
  },
};

export interface Gate {
  x: number;
  y: number;
  z: number;
  /** Horizontal unit normal: the direction a jet must fly through the gate. */
  nx: number;
  nz: number;
  radius: number;
}

export interface BuiltCourse {
  def: CourseDef;
  gates: Gate[];
  laps: number;
  /** Gate passes needed to finish: every gate per lap, plus the start gate once more on loops. */
  total: number;
  /** Track length in world metres (start gate to finish). */
  length: number;
  start: { x: number; y: number; z: number; heading: number };
  /** Medal times in seconds. */
  medals: { gold: number; silver: number; bronze: number };
}

export const GATE_RADIUS = 95;
/** A pass counts a little outside the visible ring, so grazing the frame isn't a miss. */
export const GATE_HIT_RADIUS = 125;

export function clampLaps(def: CourseDef, laps: number | undefined): number {
  if (!def.loop) return 1;
  const n = Math.round(laps ?? def.defaultLaps);
  return Number.isFinite(n) ? Math.min(5, Math.max(1, n)) : def.defaultLaps;
}

/** The gate index (into `gates`) for progress step k. */
export function gateIndexFor(course: BuiltCourse, k: number): number {
  return k % course.gates.length;
}

/** Lap (1-based) the racer is on when their next gate is step k. */
export function lapFor(course: BuiltCourse, k: number): number {
  return Math.min(course.laps, Math.floor(Math.max(0, k - 1) / course.gates.length) + 1);
}

export function buildCourse(def: CourseDef, hf: HeightField, lapsIn?: number): BuiltCourse {
  const laps = clampLaps(def, lapsIn);
  const pts = def.gates.map(([lon, lat, agl]) => {
    const w = geoToWorld(hf.header, lon, lat);
    // the ring must clear the ground anywhere under it
    let ground = -Infinity;
    for (let dz = -GATE_RADIUS * 2; dz <= GATE_RADIUS * 2; dz += GATE_RADIUS / 2) {
      for (let dx = -GATE_RADIUS * 2; dx <= GATE_RADIUS * 2; dx += GATE_RADIUS / 2) ground = Math.max(ground, hf.heightAt(w.x + dx, w.z + dz));
    }
    return { x: w.x, y: ground + agl + GATE_RADIUS, z: w.z };
  });
  const n = pts.length;
  const gates: Gate[] = pts.map((p, i) => {
    // face along the racing line: average of the incoming and outgoing legs
    const prev = def.loop ? pts[(i - 1 + n) % n] : pts[Math.max(0, i - 1)];
    const next = def.loop ? pts[(i + 1) % n] : pts[Math.min(n - 1, i + 1)];
    let ix = p.x - prev.x, iz = p.z - prev.z, ox = next.x - p.x, oz = next.z - p.z;
    const il = Math.hypot(ix, iz), ol = Math.hypot(ox, oz);
    if (il > 1) { ix /= il; iz /= il; } else { ix = 0; iz = 0; }
    if (ol > 1) { ox /= ol; oz /= ol; } else { ox = 0; oz = 0; }
    let nx = ix + ox, nz = iz + oz;
    const l = Math.hypot(nx, nz) || 1;
    nx /= l; nz /= l;
    if (nx === 0 && nz === 0) nz = -1;
    return { x: p.x, y: p.y, z: p.z, nx, nz, radius: GATE_RADIUS };
  });
  const total = def.loop ? n * laps + 1 : n;
  let length = 0;
  for (let k = 1; k < total; k++) {
    const a = gates[(k - 1) % n], b = gates[k % n];
    length += Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
  }
  // start 1.6 km before the first gate, pointing through it, high enough that the whole grid (and the
  // run-up to the gate) clears the ground: gorge courses would otherwise start inside a mountain
  const g0 = gates[0];
  let clear = g0.y;
  for (let d = 0; d <= 1600 + 4 * 110; d += 50) {
    for (let side = -90; side <= 90; side += 45) {
      const x = g0.x - g0.nx * d + g0.nz * side, z = g0.z - g0.nz * d - g0.nx * side;
      clear = Math.max(clear, hf.heightAt(x, z) + (d > 1200 ? 140 : 90));
    }
  }
  const start = { x: g0.x - g0.nx * 1600, y: clear, z: g0.z - g0.nz * 1600, heading: Math.atan2(g0.nx, -g0.nz) };
  // medals from average speed over the racing line (turns and climbs cost time)
  const medals = { gold: length / 300 + 4, silver: length / 255 + 6, bronze: length / 210 + 8 };
  return { def, gates, laps, total, length, start, medals };
}

/** Grid slot positions behind the start, two abreast, 90 m apart. */
export function gridSlot(course: BuiltCourse, slot: number): { x: number; y: number; z: number; heading: number } {
  const s = course.start;
  const fx = Math.sin(s.heading), fz = -Math.cos(s.heading);
  const rx = -fz, rz = fx;
  const row = Math.floor(slot / 2), side = slot % 2 === 0 ? -1 : 1;
  return { x: s.x + rx * side * 45 - fx * row * 110, y: s.y + row * 8, z: s.z + rz * side * 45 - fz * row * 110, heading: s.heading };
}

/** Respawn point after a crash: just past the last gate cleared, facing the next. */
export function respawnPoint(course: BuiltCourse, k: number): { x: number; y: number; z: number; heading: number } {
  if (k <= 0) return { ...course.start };
  const g = course.gates[gateIndexFor(course, k - 1)];
  const nxt = course.gates[gateIndexFor(course, k)];
  let dx = nxt.x - g.x, dz = nxt.z - g.z;
  const l = Math.hypot(dx, dz) || 1;
  dx /= l; dz /= l;
  return { x: g.x + dx * 250, y: g.y, z: g.z + dz * 250, heading: Math.atan2(dx, -dz) };
}

/**
 * If the segment a→b crosses the gate plane forwards inside the hit radius, returns the crossing
 * fraction along the segment (0..1); otherwise null.
 */
export function crossGate(ax: number, ay: number, az: number, bx: number, by: number, bz: number, g: Gate, hitRadius = GATE_HIT_RADIUS): number | null {
  const da = (ax - g.x) * g.nx + (az - g.z) * g.nz;
  const db = (bx - g.x) * g.nx + (bz - g.z) * g.nz;
  if (!(da < 0 && db >= 0)) return null;
  const t = da / (da - db);
  const px = ax + (bx - ax) * t - g.x, py = ay + (by - ay) * t - g.y, pz = az + (bz - az) * t - g.z;
  return px * px + py * py + pz * pz <= hitRadius * hitRadius ? t : null;
}

/** Progress through a race; identical rules on the client (for instant feedback) and the server (authoritative). */
export class RaceTracker {
  k = 0;
  /** Time of each gate pass, in the caller's clock (seconds or ms). */
  readonly passTimes: number[] = [];
  constructor(readonly course: BuiltCourse) {}

  get finished(): boolean {
    return this.k >= this.course.total;
  }

  /** Feed one movement segment with its start/end times. Returns how many gates were passed. */
  advance(ax: number, ay: number, az: number, ta: number, bx: number, by: number, bz: number, tb: number): number {
    let passed = 0;
    // a fast jet can cross two close gates within one segment; check sequentially
    while (!this.finished && passed < 3) {
      const g = this.course.gates[gateIndexFor(this.course, this.k)];
      const f = crossGate(ax, ay, az, bx, by, bz, g);
      if (f === null) break;
      this.passTimes.push(ta + (tb - ta) * f);
      this.k++;
      passed++;
      // continue from the crossing point
      ax += (bx - ax) * f; ay += (by - ay) * f; az += (bz - az) * f; ta += (tb - ta) * f;
      // nudge past the plane so the same gate cannot match again
      ax += g.nx * 0.01; az += g.nz * 0.01;
    }
    return passed;
  }
}

/**
 * Lower bound on a legal race time (ms): the straight-line length of the course at a speed the flight
 * model cannot reach (700 m/s). Needs no terrain, so the API can check submitted times cheaply.
 */
export function courseMinTimeMs(def: CourseDef, lapsIn?: number, compression = 3): number {
  const laps = clampLaps(def, lapsIn);
  const n = def.gates.length;
  const total = def.loop ? n * laps + 1 : n;
  const R = 6371000, rad = Math.PI / 180;
  let d = 0;
  for (let k = 1; k < total; k++) {
    const [lo1, la1] = def.gates[(k - 1) % n], [lo2, la2] = def.gates[k % n];
    const x = (lo2 - lo1) * rad * Math.cos(((la1 + la2) / 2) * rad), y = (la2 - la1) * rad;
    d += (Math.hypot(x, y) * R) / compression;
  }
  return Math.floor((d / 700) * 1000);
}
