// Simulated air traffic for the real world: invented flights on fixed tracks, flown by the clock.
// Where every aircraft is depends only on the time, so all players in a room see the same traffic
// and the server has nothing to compute or send. Pure TypeScript (engine and tests).
import type { Projection } from "../geo/projection";
import type { RunwayWorld } from "../world/world";
import { runwayLevel } from "../world/runway";

export type TrafficKind = "airliner" | "turboprop" | "helicopter";

/** The whole schedule repeats after this long (s). */
export const TRAFFIC_CYCLE = 5400;

/**
 * A point on a track: lon, lat, height (m above sea level; null = on the ground), speed (m/s) and, when
 * the aircraft stops there, for how long (s). Heights on the ground come from the map.
 */
type Stop = [lon: number, lat: number, alt: number | null, speed: number, wait?: number];

interface Leg { label: string; stops: Stop[] }
export interface TrackSpec {
  kind: TrafficKind;
  /** Aircraft on this track, evenly spaced over its period, and when the first one starts (s). */
  count: number;
  offset: number;
  /** Seconds until an aircraft flies the track again; divides TRAFFIC_CYCLE, which is the default. */
  period?: number;
  legs: Leg[];
}

// Kathmandu, from the taxiways on the map. Traffic lands on 02 (from the south) and leaves on 20.
const KTM_TOUCHDOWN: Stop = [85.35444, 27.68613, null, 62];
const KTM_LIFTOFF: Stop = [85.35706, 27.69202, null, 70];
const KTM_TAXI_NORTH: Stop[] = [[85.36155, 27.70596, null, 8], [85.3623, 27.70757, null, 8], [85.36279, 27.70859, null, 7], [85.36331, 27.70874, null, 6], [85.36433, 27.70836, null, 5]];
const LUKLA_STAND: Stop = [86.73158, 27.68752, null, 0, 150];

export const TRACKS: TrackSpec[] = [
  {
    kind: "turboprop", count: 6, offset: 0,
    legs: [
      {
        label: "Kathmandu → Lukla", stops: [
          [85.35945, 27.70376, null, 0, 60], [85.36009, 27.70384, null, 5], [85.36052, 27.7037, null, 5], ...KTM_TAXI_NORTH,
          [85.3639, 27.7074, null, 4], [85.36195, 27.70302, null, 46],
          [85.35239, 27.68153, 1500, 62], [85.3435, 27.6615, 1700, 70], [85.37, 27.615, 2250, 75], [85.47, 27.572, 3150, 82], [85.7, 27.575, 4000, 88],
          [86.1, 27.56, 4250, 90], [86.5, 27.55, 4250, 88], [86.655, 27.575, 3900, 75], [86.69, 27.625, 3450, 60], [86.7045, 27.6738, 3010, 50],
          [86.7277, 27.68593, null, 42], [86.7299, 27.68708, null, 16], [86.73125, 27.68778, null, 6], LUKLA_STAND,
        ],
      },
      {
        label: "Lukla → Kathmandu", stops: [
          LUKLA_STAND, [86.73125, 27.68778, null, 4], [86.7308, 27.68755, null, 6], [86.7279, 27.68603, null, 42],
          [86.7045, 27.6738, 2860, 58], [86.69, 27.632, 3150, 68], [86.64, 27.605, 3700, 78], [86.5, 27.6, 4350, 86],
          [86.1, 27.61, 4350, 90], [85.75, 27.625, 3900, 90], [85.55, 27.625, 3200, 82], [85.44, 27.615, 2650, 75], [85.342, 27.6, 2100, 65], [85.3325, 27.637, 1640, 52],
          [85.3539, 27.68492, null, 42], [85.35785, 27.69379, null, 12], [85.3581, 27.69438, null, 7], [85.35759, 27.69484, null, 6], [85.35738, 27.69529, null, 8],
          [85.36033, 27.70178, null, 8], [85.3605, 27.70346, null, 6], [85.36009, 27.70384, null, 5], [85.35945, 27.70376, null, 0, 1],
        ],
      },
    ],
  },
  {
    kind: "airliner", count: 6, offset: 159,
    legs: [
      {
        label: "arriving in Kathmandu", stops: [
          [84.2, 26.7, 6500, 200], [84.75, 27.05, 5200, 170], [85.13, 27.3, 3900, 125], [85.265, 27.48, 3150, 90], [85.3195, 27.6075, 1990, 74],
          KTM_TOUCHDOWN, [85.3608, 27.70042, null, 16], [85.36137, 27.7017, null, 8], [85.36107, 27.70186, null, 6], [85.36033, 27.70178, null, 6], [85.35902, 27.69889, null, 6],
          [85.35883, 27.69847, null, 5], [85.3581, 27.69873, null, 0, 600],
        ],
      },
      {
        label: "leaving Kathmandu", stops: [
          [85.3581, 27.69873, null, 0, 1], [85.35872, 27.69851, null, 4], [85.35902, 27.69889, null, 6], [85.36077, 27.70274, null, 9], ...KTM_TAXI_NORTH,
          [85.3638, 27.70717, null, 6], KTM_LIFTOFF,
          [85.35239, 27.68153, 1440, 80], [85.3425, 27.659, 1750, 90], [85.29, 27.62, 2450, 105], [85.2, 27.5, 3900, 140], [84.9, 27.25, 6300, 185], [84.3, 26.95, 9000, 215], [83.3, 26.6, 10300, 225],
        ],
      },
    ],
  },
  {
    kind: "helicopter", count: 1, offset: 300, period: TRAFFIC_CYCLE / 2,
    legs: [
      {
        label: "Lukla → Everest Base Camp", stops: [
          [86.73055, 27.68778, null, 0, 360], [86.7285, 27.6868, 2880, 18], [86.7195, 27.697, 3000, 45], [86.718, 27.74, 3250, 55], [86.722, 27.785, 3850, 55],
          [86.755, 27.825, 4250, 55], [86.79, 27.85, 4600, 55], [86.815, 27.89, 4950, 55], [86.815, 27.935, 5150, 50], [86.84, 27.975, 5500, 38], [86.853, 28.0, 5430, 15], [86.8575, 28.0045, null, 0, 360],
        ],
      },
      {
        label: "Everest Base Camp → Lukla", stops: [
          [86.8575, 28.0045, null, 0, 1], [86.852, 27.9995, 5450, 18], [86.837, 27.972, 5650, 45], [86.812, 27.935, 5450, 55], [86.811, 27.89, 5150, 58],
          [86.785, 27.853, 4850, 58], [86.75, 27.828, 4500, 58], [86.717, 27.785, 4050, 58], [86.713, 27.74, 3600, 55], [86.716, 27.7, 3050, 42], [86.7285, 27.6875, 2880, 15], [86.73055, 27.68778, null, 0, 1],
        ],
      },
    ],
  },
  {
    kind: "airliner", count: 4, offset: 200,
    legs: [{ label: "passing over Nepal, eastbound", stops: [[82.6, 27.95, 10950, 236], [85.2, 27.52, 10950, 236], [87.2, 27.3, 10950, 236], [89.8, 26.9, 10950, 236]] }],
  },
  {
    kind: "airliner", count: 4, offset: 900,
    legs: [{ label: "passing over Nepal, westbound", stops: [[89.8, 26.75, 10650, 228], [87.0, 27.12, 10650, 228], [85.0, 27.35, 10650, 228], [82.6, 27.75, 10650, 228]] }],
  },
];

/** Every place on the ground where simulated aircraft stop. */
export function stopsOnGround(p: Projection): Array<{ x: number; z: number }> {
  return TRACKS.flatMap((t) => t.legs.flatMap((l) => l.stops.filter((s) => s[2] === null && s[3] === 0).map((s) => p.toWorld(s[0], s[1]))));
}

/** What a track says about one moment. Angles in radians; heading 0 = north, clockwise; bank + = right. */
export interface TrafficPose {
  x: number; y: number; z: number;
  heading: number; pitch: number; bank: number;
  speed: number;
  /** Rolling or parked: stands on the ground drawn there. */
  ground: boolean;
  /** Has flown out of the area (until its next turn). */
  gone: boolean;
  label: string;
}

const G = 9.81;
const wrapPi = (a: number) => a - Math.PI * 2 * Math.round(a / (Math.PI * 2));

/** A track laid out in the world: corners rounded, speeds and heights blended, every sample timed. */
export class Track {
  readonly duration: number;
  private readonly t: Float64Array;
  private readonly x: Float64Array;
  private readonly z: Float64Array;
  private readonly y: Float32Array;
  private readonly hdg: Float32Array;
  private readonly pitch: Float32Array;
  private readonly bank: Float32Array;
  private readonly v: Float32Array;
  private readonly ground: Uint8Array;
  private readonly labels: Array<[index: number, label: string]> = [];

  constructor(readonly spec: TrackSpec, proj: Projection, runways: RunwayWorld[]) {
    const S = { x: [] as number[], z: [] as number[], y: [] as number[], v: [] as number[], hdg: [] as number[], g: [] as number[], wait: [] as number[] };
    // an aircraft parked where its track ends is still facing the way it came in
    const end = spec.legs[spec.legs.length - 1].stops, [a, b] = end.slice(-2).map((s) => proj.toWorld(s[0], s[1]));
    let parked = Math.atan2(b.x - a.x, a.z - b.z);
    for (const leg of spec.legs) {
      this.labels.push([S.x.length, leg.label]);
      layLeg(leg.stops, proj, runways, spec.kind, S, parked);
      parked = S.hdg[S.hdg.length - 1];
    }
    const n = S.x.length, dist = new Float64Array(n);
    for (let i = 1; i < n; i++) dist[i] = dist[i - 1] + Math.hypot(S.x[i] - S.x[i - 1], S.z[i] - S.z[i - 1]);
    this.x = Float64Array.from(S.x);
    this.z = Float64Array.from(S.z);
    this.v = Float32Array.from(S.v);
    this.ground = Uint8Array.from(S.g);
    this.t = new Float64Array(n);
    for (let i = 1; i < n; i++) this.t[i] = this.t[i - 1] + (S.wait[i - 1] || ((dist[i] - dist[i - 1]) * 2) / Math.max(0.5, S.v[i] + S.v[i - 1]));
    this.duration = this.t[n - 1];

    // heights: soften the corners between climbs and descents, but meet the runway exactly
    const y = Float64Array.from(S.y), edge = new Float64Array(n).fill(Infinity);
    for (let i = 1, e = 0; i < n; i++) { if (S.g[i]) e = dist[i]; edge[i] = dist[i] - e; }
    for (let i = n - 2, e = Infinity; i >= 0; i--) { if (S.g[i]) e = dist[i]; edge[i] = Math.min(edge[i], e - dist[i]); }
    this.y = Float32Array.from(average(y, dist, (i) => (S.g[i] ? 0 : Math.min(900, edge[i]))));
    const climb = new Float64Array(n), turn = new Float64Array(n), head = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1), d = dist[b] - dist[a];
      // a little nose-up when slow, as wings need it; helicopters lean into their speed instead
      const slow = S.g[i] ? 0 : spec.kind === "helicopter" ? -Math.min(1, S.v[i] / 50) * 0.07 : Math.max(0, 1 - S.v[i] / 130) * 0.11;
      climb[i] = (d > 1 ? Math.atan2(this.y[b] - this.y[a], d) : 0) * (S.g[i] ? 0 : spec.kind === "helicopter" ? 0.3 : 1) + slow;
      head[i] = i ? head[i - 1] + wrapPi(S.hdg[i] - S.hdg[i - 1]) : S.hdg[0];
      const reach = Math.max(20, S.v[i] * 2);
      let p = i, q = i;
      while (p > 0 && dist[i] - dist[p] < reach) p--;
      while (q < n - 1 && dist[q] - dist[i] < reach) q++;
      turn[i] = S.g[i] || dist[q] - dist[p] < 1 ? 0 : Math.max(-0.6, Math.min(0.6, Math.atan((S.v[i] ** 2 * wrapPi(S.hdg[q] - S.hdg[p])) / (dist[q] - dist[p]) / G)));
    }
    this.pitch = Float32Array.from(average(climb, dist, (i) => Math.max(8, S.v[i] * 1.2)));
    this.bank = Float32Array.from(average(turn, dist, (i) => Math.max(8, S.v[i] * 1.5)));
    this.hdg = Float32Array.from(head);
  }

  /** Writes where the aircraft is, s seconds after it started. Past the end it stays there. */
  at(s: number, out: TrafficPose): TrafficPose {
    const t = this.t, last = t.length - 1;
    let lo = 0, hi = last;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (t[m] <= s) lo = m; else hi = m; }
    const span = t[hi] - t[lo];
    let f = span > 0 ? Math.min(1, Math.max(0, (s - t[lo]) / span)) : 1;
    const v0 = this.v[lo], v1 = this.v[hi];
    // constant acceleration between samples
    if (v0 + v1 > 1) f = (v0 * f + ((v1 - v0) * f * f) / 2) / ((v0 + v1) / 2);
    const mix = (a: Float32Array | Float64Array) => a[lo] + (a[hi] - a[lo]) * f;
    out.x = mix(this.x); out.y = mix(this.y); out.z = mix(this.z);
    out.heading = mix(this.hdg); out.pitch = mix(this.pitch); out.bank = mix(this.bank);
    out.speed = this.x[lo] === this.x[hi] && this.z[lo] === this.z[hi] ? 0 : mix(this.v);
    out.ground = this.ground[lo] === 1 && this.ground[hi] === 1;
    out.gone = s > this.duration && !out.ground;
    out.label = this.labels[0][1];
    for (const [i, label] of this.labels) if (lo >= i) out.label = label;
    return out;
  }
}

/** Mean over the distance reach(i) to either side. */
function average(a: Float64Array, dist: Float64Array, reach: (i: number) => number): Float64Array {
  const n = a.length, out = new Float64Array(n), area = new Float64Array(n);
  for (let i = 1; i < n; i++) area[i] = area[i - 1] + ((a[i] + a[i - 1]) / 2) * (dist[i] - dist[i - 1]);
  const upTo = (d: number, near: number) => {
    let i = near;
    while (i > 0 && dist[i] > d) i--;
    while (i < n - 2 && dist[i + 1] < d) i++;
    const w = dist[i + 1] - dist[i], f = w > 0 ? (d - dist[i]) / w : 0;
    return area[i] + (a[i] + ((a[i + 1] - a[i]) * f) / 2) * f * w;
  };
  for (let i = 0; i < n; i++) {
    const r = Math.min(reach(i), dist[i] - dist[0], dist[n - 1] - dist[i]);
    out[i] = r < 1 ? a[i] : (upTo(dist[i] + r, Math.min(i, n - 2)) - upTo(dist[i] - r, Math.min(i, n - 2))) / (2 * r);
  }
  return out;
}

interface Samples { x: number[]; z: number[]; y: number[]; v: number[]; hdg: number[]; g: number[]; wait: number[] }

/** Height of an airfield's ground near a point: the runway beside it, or NaN when there is none. */
export function fieldLevel(runways: RunwayWorld[], x: number, z: number): number {
  for (const r of runways) {
    const s = Math.sin(r.heading), c = Math.cos(r.heading), dx = x - r.x, dz = z - r.z, along = dx * s - dz * c + r.length / 2;
    if (Math.hypot(dx, dz) < r.length) return runwayLevel(r, Math.min(r.length, Math.max(0, along)));
  }
  return NaN;
}

/** Everest Base Camp's landing place, the only one away from a runway (read from the map). */
const PAD_LEVEL = 5306;

/** Seconds to turn round on the stand. */
const TURN_ROUND = 14;

function layLeg(stops: Stop[], proj: Projection, runways: RunwayWorld[], kind: TrafficKind, S: Samples, parked: number): void {
  const pts = stops.map(([lon, lat, alt, v, wait]) => {
    const w = proj.toWorld(lon, lat);
    let y = alt;
    if (y === null) { const f = fieldLevel(runways, w.x, w.z); y = Number.isNaN(f) ? PAD_LEVEL : f; }
    return { x: w.x, z: w.z, y, v, ground: alt === null, wait: wait ?? 0 };
  });
  // the line: straight pieces joined by arcs; each stop sits in the middle of its arc
  const line: Array<{ x: number; z: number; hdg: number; stop: number }> = [];
  const put = (x: number, z: number, hdg: number, stop = -1) => line.push({ x, z, hdg, stop });
  let from = pts[0];
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i], a = pts[i - 1], b = pts[i + 1];
    const hIn = a ? Math.atan2(p.x - a.x, a.z - p.z) : 0, hOut = b ? Math.atan2(b.x - p.x, p.z - b.z) : hIn;
    const turn = a && b ? wrapPi(hOut - hIn) : 0;
    const want = p.ground ? 18 : Math.max(60, p.v ** 2 / (G * Math.tan(0.42)));
    const room = a && b ? 0.48 * Math.min(Math.hypot(p.x - a.x, p.z - a.z), Math.hypot(b.x - p.x, b.z - p.z)) : 0;
    const half = Math.abs(turn) / 2, cut = Math.min(room, want * Math.tan(Math.min(half, 1.5)));
    const sx = p.x - Math.sin(hIn) * cut, sz = p.z + Math.cos(hIn) * cut;
    if (a) straight(from.x, from.z, sx, sz, hIn, a.ground && p.ground ? 12 : 60, put);
    if (cut > 0.5 && half > 0.005) {
      const r = cut / Math.tan(half), steps = Math.max(2, Math.ceil((r * half) / (p.ground ? 4 : 40))) * 2, side = Math.sign(turn);
      const cx = sx + Math.cos(hIn) * r * side, cz = sz + Math.sin(hIn) * r * side;
      for (let k = 0; k <= steps; k++) {
        const h = hIn + (turn * k) / steps;
        put(cx - Math.cos(h) * r * side, cz - Math.sin(h) * r * side, h, k === steps / 2 ? i : -1);
      }
      from = { ...p, x: p.x + Math.sin(hOut) * cut, z: p.z - Math.cos(hOut) * cut };
    } else { put(p.x, p.z, a ? hIn : hOut, i); from = p; }
  }
  // speeds and heights between the stops: steady acceleration, straight climbs
  let d = 0;
  const along = line.map((q, i) => (d += i ? Math.hypot(q.x - line[i - 1].x, q.z - line[i - 1].z) : 0));
  const marks = pts.map((_, i) => along[line.findIndex((q) => q.stop === i)]);
  let k = 0;
  line.forEach((q, i) => {
    while (k < pts.length - 2 && along[i] >= marks[k + 1]) k++;
    const a = pts[k], b = pts[k + 1], f = Math.min(1, Math.max(0, (along[i] - marks[k]) / Math.max(1e-6, marks[k + 1] - marks[k])));
    const onGround = (a.ground && b.ground && (kind !== "helicopter")) || (q.stop >= 0 && pts[q.stop].ground);
    const v = Math.sqrt(a.v ** 2 + (b.v ** 2 - a.v ** 2) * f);
    const level = onGround ? fieldLevel(runways, q.x, q.z) : NaN;
    const push = (wait: number, hdg = q.hdg) => {
      S.x.push(q.x); S.z.push(q.z); S.hdg.push(hdg); S.v.push(v); S.g.push(onGround ? 1 : 0); S.wait.push(wait);
      S.y.push(Number.isNaN(level) ? a.y + (b.y - a.y) * f : level);
    };
    const wait = q.stop >= 0 ? pts[q.stop].wait : 0;
    if (i === 0 && wait) { push(wait, parked); push(TURN_ROUND, parked); } // then turns on the spot to leave
    else if (wait) push(wait);
    push(0);
  });
}

function straight(x0: number, z0: number, x1: number, z1: number, hdg: number, step: number, put: (x: number, z: number, hdg: number) => void): void {
  const n = Math.ceil(Math.hypot(x1 - x0, z1 - z0) / step);
  for (let k = 1; k < n; k++) put(x0 + ((x1 - x0) * k) / n, z0 + ((z1 - z0) * k) / n, hdg);
}

export interface TrafficPlane extends TrafficPose { id: number; kind: TrafficKind }

/** Every simulated aircraft in the area, placed by the clock. */
export class TrafficSchedule {
  readonly planes: TrafficPlane[] = [];
  readonly tracks: Track[];
  private readonly starts: Array<{ track: Track; at: number; period: number }> = [];

  constructor(proj: Projection, runways: RunwayWorld[], specs: TrackSpec[] = TRACKS) {
    this.tracks = specs.map((s) => new Track(s, proj, runways));
    this.tracks.forEach((track, i) => {
      const period = specs[i].period ?? TRAFFIC_CYCLE;
      for (let k = 0; k < specs[i].count; k++) {
        this.starts.push({ track, period, at: specs[i].offset + (k * period) / specs[i].count });
        this.planes.push({ id: this.planes.length, kind: specs[i].kind, x: 0, y: 0, z: 0, heading: 0, pitch: 0, bank: 0, speed: 0, ground: false, gone: false, label: "" });
      }
    });
  }

  /** ms: server time in a room, any steadily running clock otherwise. */
  update(ms: number): void {
    const now = (ms / 1000) % TRAFFIC_CYCLE;
    this.starts.forEach(({ track, at, period }, i) => track.at((((now - at) % period) + period) % period, this.planes[i]));
  }
}
