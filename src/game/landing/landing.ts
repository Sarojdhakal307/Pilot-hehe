// Landing Challenge: fly a real approach into Kathmandu or Lukla and put the jet down on the
// runway. Pure rules (geometry, guidance and scoring), shared by the mode module, the HUD and tests.
import { airDensity, G } from "../physics/aero";

export type ApproachId = "ktm02" | "ktmcircuit" | "lukla06";
export type LandingDifficulty = "cadet" | "pilot" | "ace";
export const APPROACH_IDS: ApproachId[] = ["ktm02", "ktmcircuit", "lukla06"];
export const LANDING_DIFFICULTIES: LandingDifficulty[] = ["cadet", "pilot", "ace"];

/** A point of the approach path in runway terms: metres past the threshold, metres right of the centreline, height above the threshold. */
export type PathPoint = [along: number, side: number, height: number];

export interface ApproachDef {
  id: ApproachId;
  name: string;
  /** Which runway (see RUNWAYS) and whether we land against its stored heading. */
  runway: "kathmandu" | "lukla";
  reverse: boolean;
  /** One line for the menu. */
  blurb: string;
  /**
   * The path to fly, from the start to the final approach fix. The aim point on the runway is
   * added as the last point. Checked against the real terrain in the tests.
   */
  path: PathPoint[];
  /** Aim point: metres past the threshold. */
  aim: number;
  /** Corner rounding radius (m); TURN_RADIUS when not set. */
  turnRadius?: number;
  /** Straight final before the aim point (m); FINAL_STRAIGHT when not set. */
  finalStraight?: number;
  tips: string[];
}

export const APPROACHES: Record<ApproachId, ApproachDef> = {
  ktm02: {
    id: "ktm02", name: "Kathmandu 02", runway: "kathmandu", reverse: false,
    blurb: "A straight final over the south of the valley, with the hills behind you. The place to learn.",
    path: [[-5300, -1700, 330], [-4300, -1550, 280], [-3300, -1100, 245], [-1100, 0, 122]], aim: 350,
    tips: ["Follow the hoops down: the diamond on the right shows above or below the path.", "Gear down and hold the target speed on the HUD, then let it bleed off in the flare.", "Aim for the touchdown markers about 350 m past the runway start."],
  },
  ktmcircuit: {
    id: "ktmcircuit", name: "Kathmandu circuit", runway: "kathmandu", reverse: false,
    blurb: "Fly the circuit: downwind beside the runway, a left turn back, then a short final.",
    path: [[2400, -1300, 300], [-800, -1300, 260], [-1500, -1000, 205], [-1500, -350, 160], [-1100, 0, 115]], aim: 350,
    tips: ["Fly past the runway on its left, then follow the hoops round to the left.", "Start the turn early and keep it gentle: overshooting the centreline costs points.", "Roll out lined up, then fix the height. Throttle to idle on the ground and the brakes come on."],
  },
  lukla06: {
    id: "lukla06", name: "Lukla 06", runway: "lukla", reverse: false,
    blurb: "Up the Dudh Koshi gorge, one long cut across the valley and a late right turn onto a mountainside strip at 2,845 m.",
    path: [[-4000, 1500, 300], [-2300, 1450, 215], [-1350, 1050, 150], [-500, 0, 45]], aim: 300, finalStraight: 200, turnRadius: 700,
    tips: ["Fly up the gorge with the runway on your left, then cut across in one long left turn.", "The runway is only 1,500 m: land on the first third or you won't stop in time.", "The last right turn lines you up only just before the runway: keep it smooth and hold the target speed."],
  },
};

export interface DifficultyDef {
  name: string;
  blurb: string;
  /** Gear already down at the start. */
  gearDown: boolean;
  /** Glide path and centreline cues on the HUD. */
  guidance: boolean;
  /** Gusts: peak acceleration (m/s²) pushing the jet around in the air. */
  gust: number;
  /** Tolerances scale: 1 normal, >1 more forgiving. */
  forgive: number;
  /** Seconds to land. */
  timeLimit: number;
}

export const DIFFICULTY: Record<LandingDifficulty, DifficultyDef> = {
  cadet: { name: "Cadet", blurb: "Gear down, full guidance, forgiving scoring.", gearDown: true, guidance: true, gust: 0, forgive: 1.4, timeLimit: 300 },
  pilot: { name: "Pilot", blurb: "Start fast and clean: lower the gear yourself (G), and the landing flaps come with it. Full guidance.", gearDown: false, guidance: true, gust: 0.6, forgive: 1, timeLimit: 240 },
  ace: { name: "Ace", blurb: "Gear up, no hoops or glide path cues, gusty air, strict scoring.", gearDown: false, guidance: false, gust: 1.4, forgive: 0.75, timeLimit: 200 },
};

export const isApproach = (v: unknown): v is ApproachId => typeof v === "string" && (APPROACH_IDS as string[]).includes(v);
export const isLandingDifficulty = (v: unknown): v is LandingDifficulty => typeof v === "string" && (LANDING_DIFFICULTIES as string[]).includes(v);
export const landingKey = (a: ApproachId | string, d: LandingDifficulty | string) => `${a}:${d}`;

// ---------------------------------------------------------------- approach speed

/** Landing flaps (Landing Challenge only): with the gear down the wing makes twice the lift, for some extra drag. */
export const FLAP_LIFT = 2;
export const FLAP_DRAG = 0.02;
export function withFlaps<T extends WingLike & { cd0: number }>(spec: T): T {
  return { ...spec, clAlpha: spec.clAlpha * FLAP_LIFT, clMax: spec.clMax * FLAP_LIFT, cd0: spec.cd0 + FLAP_DRAG };
}

export interface WingLike { mass: number; wingArea: number; clMax: number; clAlpha: number; alphaStall: number }

/** Approach speed margin over the stall (the fly-by-wire limits alpha to 85% of the stall angle). */
export const APPROACH_MARGIN = 1.22;

/**
 * Speed to fly the final at (m/s) for this jet at this runway's altitude: a margin over the speed
 * where the flight computer runs out of lift, so heavier jets and Lukla's thin air come in faster.
 */
export function approachSpeed(w: WingLike, level: number): number {
  const cl = Math.min(w.clMax, w.clAlpha * w.alphaStall * 0.85);
  return APPROACH_MARGIN * Math.sqrt((w.mass * G) / (0.5 * airDensity(level + 100) * w.wingArea * cl));
}

// ---------------------------------------------------------------- runway frame

export interface RunwayLike {
  x: number; z: number;
  /** Radians, 0 = north (-z), clockwise. */
  heading: number;
  length: number;
  width: number;
  level: number;
}

/** The runway as seen when landing on it: threshold, direction and the frame to measure in. */
export interface LandingFrame {
  /** Threshold (start of the runway in the landing direction). */
  tx: number; tz: number;
  /** Unit vector along the landing direction, and to its right. */
  dx: number; dz: number;
  rx: number; rz: number;
  /** Landing heading (radians). */
  heading: number;
  length: number;
  width: number;
  level: number;
}

export function landingFrame(r: RunwayLike, reverse: boolean): LandingFrame {
  const heading = reverse ? r.heading + Math.PI : r.heading;
  const dx = Math.sin(heading), dz = -Math.cos(heading);
  return {
    tx: r.x - dx * (r.length / 2), tz: r.z - dz * (r.length / 2),
    dx, dz, rx: -dz, rz: dx, heading, length: r.length, width: r.width, level: r.level,
  };
}

/** Metres past the threshold (negative before it) and to the right of the centreline. */
export function runwayCoords(f: LandingFrame, x: number, z: number): { along: number; side: number } {
  const ox = x - f.tx, oz = z - f.tz;
  return { along: ox * f.dx + oz * f.dz, side: ox * f.rx + oz * f.rz };
}

/** World position for runway coordinates. */
export function fromRunway(f: LandingFrame, along: number, side: number): { x: number; z: number } {
  return { x: f.tx + f.dx * along + f.rx * side, z: f.tz + f.dz * along + f.rz * side };
}

/** The whole path in runway terms, aim point included. */
export function fullPath(a: ApproachDef): PathPoint[] {
  let p = smoothed.get(a);
  if (!p) { p = smoothPath([...a.path, [a.aim, 0, 0]], a.turnRadius ?? TURN_RADIUS, a.finalStraight ?? FINAL_STRAIGHT); smoothed.set(a, p); }
  return p;
}

/** Turn radius the path's corners are rounded to (m): a 30–40° bank at approach speed. */
export const TURN_RADIUS = 900;
/** Straight final kept before the aim point (m), so the last turn ends lined up. */
export const FINAL_STRAIGHT = 700;
const smoothed = new WeakMap<ApproachDef, PathPoint[]>();

/**
 * Rounds each corner of a waypoint path into an arc (a fillet of the given radius, shrunk where
 * the legs are too short), so the path is one a jet can actually fly. Heights follow the
 * original legs.
 */
export function smoothPath(pts: PathPoint[], radius: number, finalStraight = FINAL_STRAIGHT): PathPoint[] {
  const out: PathPoint[] = [pts[0]];
  const n = pts.length;
  for (let i = 1; i < n - 1; i++) {
    const [a0, s0] = pts[i - 1], [a1, s1] = pts[i], [a2, s2] = pts[i + 1];
    const l1 = Math.hypot(a1 - a0, s1 - s0), l2 = Math.hypot(a2 - a1, s2 - s1);
    const u1a = (a1 - a0) / l1, u1s = (s1 - s0) / l1, u2a = (a2 - a1) / l2, u2s = (s2 - s1) / l2;
    const turn = Math.acos(clamp(u1a * u2a + u1s * u2s, -1, 1));
    if (turn < 0.02) { out.push(pts[i]); continue; }
    const cap1 = i === 1 ? l1 - 50 : l1 / 2;
    const cap2 = i === n - 2 ? l2 - finalStraight : l2 / 2;
    const tl = Math.max(0, Math.min(radius * Math.tan(turn / 2), cap1, cap2));
    if (tl < 1) { out.push(pts[i]); continue; }
    const r = tl / Math.tan(turn / 2);
    const sa = a1 - u1a * tl, ss = s1 - u1s * tl;
    // turning towards +side is a right turn; the centre lies on that side of the incoming leg
    const sign = u1a * u2s - u1s * u2a > 0 ? 1 : -1;
    const ca = sa - u1s * r * sign, cs = ss + u1a * r * sign;
    const steps = Math.max(2, Math.ceil(turn / (6 * Math.PI / 180)));
    for (let k = 0; k <= steps; k++) {
      const phi = (turn * k) / steps * sign;
      const va = sa - ca, vs = ss - cs;
      const pa = ca + va * Math.cos(phi) - vs * Math.sin(phi), ps = cs + va * Math.sin(phi) + vs * Math.cos(phi);
      // two arcs can meet where one leg is used up: skip the repeated point
      const last = out[out.length - 1];
      if (Math.hypot(pa - last[0], ps - last[1]) > 0.5) out.push([pa, ps, 0]);
    }
  }
  out.push(pts[n - 1]);
  // heights: the same share of the way down as at the same share of the original path's length
  const total = pathLength(pts), smoothTotal = pathLength(out);
  let run = 0;
  for (let i = 0; i < out.length; i++) {
    if (i > 0) run += Math.hypot(out[i][0] - out[i - 1][0], out[i][1] - out[i - 1][1]);
    out[i] = [out[i][0], out[i][1], heightAt(pts, (run / smoothTotal) * total)];
  }
  return out;
}

/** Height of a waypoint path at a distance along it. */
function heightAt(pts: PathPoint[], dist: number): number {
  let run = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const len = Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]);
    if (run + len >= dist) return pts[i][2] + (pts[i + 1][2] - pts[i][2]) * clamp((dist - run) / len, 0, 1);
    run += len;
  }
  return pts[pts.length - 1][2];
}

/** Where an approach starts: position (y above sea level) and heading (towards the next point). */
export function approachStart(a: ApproachDef, f: LandingFrame): { x: number; y: number; z: number; heading: number } {
  const [p0, p1] = fullPath(a);
  const s = fromRunway(f, p0[0], p0[1]), n = fromRunway(f, p1[0], p1[1]);
  return { x: s.x, z: s.z, y: f.level + p0[2], heading: Math.atan2(n.x - s.x, -(n.z - s.z)) };
}

/** Points along the path every `step` metres (for hoops), with the direction to fly through them. */
export function pathMarks(a: ApproachDef, f: LandingFrame, step: number, stopBefore: number): Array<{ x: number; y: number; z: number; nx: number; nz: number }> {
  const pts = fullPath(a), out: Array<{ x: number; y: number; z: number; nx: number; nz: number }> = [];
  const total = pathLength(pts);
  let next = step * 0.5, run = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const [a0, s0, h0] = pts[i], [a1, s1, h1] = pts[i + 1];
    const len = Math.hypot(a1 - a0, s1 - s0);
    while (next <= run + len && next <= total - stopBefore) {
      const t = (next - run) / len;
      const p = fromRunway(f, a0 + (a1 - a0) * t, s0 + (s1 - s0) * t);
      const da = (a1 - a0) / len, ds = (s1 - s0) / len;
      out.push({ x: p.x, z: p.z, y: f.level + h0 + (h1 - h0) * t, nx: f.dx * da + f.rx * ds, nz: f.dz * da + f.rz * ds });
      next += step;
    }
    run += len;
  }
  return out;
}

function pathLength(pts: PathPoint[]): number {
  let l = 0;
  for (let i = 0; i < pts.length - 1; i++) l += Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]);
  return l;
}

/** The nearest point on the path: segment, how far along it, cross-track (+ right), path height and distance still to fly. */
export function nearestOnPath(pts: PathPoint[], along: number, side: number): { seg: number; t: number; cross: number; height: number; remaining: number } {
  let best = { seg: 0, t: 0, cross: 0, height: pts[0][2], remaining: 0, d2: Infinity };
  for (let i = 0; i < pts.length - 1; i++) {
    const [a0, s0, h0] = pts[i], [a1, s1, h1] = pts[i + 1];
    const ea = a1 - a0, es = s1 - s0, l2 = ea * ea + es * es || 1;
    const t = clamp(((along - a0) * ea + (side - s0) * es) / l2, 0, 1);
    const pa = a0 + ea * t, ps = s0 + es * t;
    const d2 = (along - pa) ** 2 + (side - ps) ** 2;
    if (d2 < best.d2) {
      const l = Math.sqrt(l2);
      // right of the direction of travel is positive
      const cross = ((along - a0) * es - (side - s0) * ea) / -l;
      best = { seg: i, t, cross, height: h0 + (h1 - h0) * t, remaining: 0, d2 };
    }
  }
  let rem = (1 - best.t) * Math.hypot(pts[best.seg + 1][0] - pts[best.seg][0], pts[best.seg + 1][1] - pts[best.seg][1]);
  for (let i = best.seg + 1; i < pts.length - 1; i++) rem += Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]);
  return { seg: best.seg, t: best.t, cross: best.cross, height: best.height, remaining: rem };
}

// ---------------------------------------------------------------- guidance

export interface Guidance {
  /** Metres still to fly along the path to the aim point. */
  toAim: number;
  /** Height the path wants here, above the threshold level (m). */
  pathHeight: number;
  /** Above (+) or below (-) the path, in dots: ±2.5 is full scale. */
  glideDots: number;
  /** Right (+) or left (-) of the path, in dots: ±2.5 is full scale. */
  locDots: number;
  /** How far ahead the steering point is (m). */
  lookDist: number;
  /** Turn needed to follow the path (degrees, + = turn right). */
  steer: number;
  /** Heading error to the runway (degrees, + = pointing right of it). */
  headingErr: number;
  /** On the last, straight segment. */
  final: boolean;
}

const DOT_DEG = 0.35; // vertical: one dot is 0.35° (like a real ILS glide slope)
const LOC_DOT_DEG = 1.25; // lateral: one dot is 1.25°

export function guidance(a: ApproachDef, f: LandingFrame, x: number, y: number, z: number, headingRad: number): Guidance {
  const pts = fullPath(a);
  const { along, side } = runwayCoords(f, x, z);
  const n = nearestOnPath(pts, along, side);
  const dist = Math.max(250, n.remaining);
  const h = y - f.level;
  const glideDots = clamp((h - n.height) / (dist * Math.tan((DOT_DEG * Math.PI) / 180)), -2.5, 2.5);
  const locDots = clamp(n.cross / (Math.max(400, n.remaining) * Math.tan((LOC_DOT_DEG * Math.PI) / 180)), -2.5, 2.5);
  // steer towards a point further along the path: 700 m out, closer in near the runway so the
  // last correction onto the centreline is quick
  const lookDist = clamp(n.remaining * 0.4, 250, 700);
  const look = pointAhead(pts, n.seg, n.t, lookDist);
  const tp = fromRunway(f, look[0], look[1]);
  const want = Math.atan2(tp.x - x, -(tp.z - z));
  return {
    toAim: n.remaining, pathHeight: n.height, glideDots, locDots, lookDist,
    steer: wrapDeg(((want - headingRad) * 180) / Math.PI),
    headingErr: wrapDeg(((headingRad - f.heading) * 180) / Math.PI),
    final: n.seg === pts.length - 2,
  };
}

export function pointAhead(pts: PathPoint[], seg: number, t: number, dist: number): [number, number] {
  let i = seg, u = t;
  let left = dist;
  while (i < pts.length - 1) {
    const [a0, s0] = pts[i], [a1, s1] = pts[i + 1];
    const len = Math.hypot(a1 - a0, s1 - s0) || 1;
    const rest = (1 - u) * len;
    if (rest >= left) { const k = u + left / len; return [a0 + (a1 - a0) * k, s0 + (s1 - s0) * k]; }
    left -= rest;
    i++;
    u = 0;
  }
  const last = pts[pts.length - 1];
  // past the aim point: keep going down the runway
  return [last[0] + left, 0];
}

// ---------------------------------------------------------------- scoring

export interface Touchdown {
  /** Metres past the threshold. */
  along: number;
  /** Metres right of the centreline. */
  side: number;
  /** Sink rate at touchdown (m/s). */
  sink: number;
  /** Heading error (degrees). */
  headingErr: number;
  /** Ground speed at touchdown (m/s). */
  speed: number;
}

export type LandingFail = "crash" | "short" | "offside" | "overrun" | "timeup" | "quit";

export interface LandingOutcome {
  touchdown: Touchdown | null;
  bounces: number;
  /** Stopped on the runway. */
  stopped: boolean;
  /** Metres from touchdown to the stop. */
  rollout: number;
  fail: LandingFail | null;
}

export interface ScorePart { label: string; points: number; max: number; detail: string }
export type Medal = "gold" | "silver" | "bronze";

export interface LandingScore {
  total: number;
  parts: ScorePart[];
  medal: Medal | null;
}

export const LANDING_MAX = 10_000;
export const MEDAL_AT: Record<Medal, number> = { gold: 8500, silver: 7000, bronze: 5000 };
const BOUNCE_PENALTY = 1000;

/** Linear falloff: full points at `good` or better, none at `bad` or worse. */
function falloff(v: number, good: number, bad: number): number {
  return clamp((bad - v) / (bad - good), 0, 1);
}

export const FAIL_TEXT: Record<LandingFail, string> = {
  crash: "Crashed",
  short: "Landed short of the runway",
  offside: "Ran off the side of the runway",
  overrun: "Ran off the end of the runway",
  timeup: "Out of time",
  quit: "Flight ended before landing",
};

export function scoreLanding(a: ApproachDef, f: LandingFrame, d: LandingDifficulty, o: LandingOutcome): LandingScore {
  const k = DIFFICULTY[d].forgive;
  const td = o.touchdown;
  if (o.fail || !td) return { total: 0, parts: [], medal: null };
  const zoneErr = td.along - a.aim;
  const parts: ScorePart[] = [
    { label: "Touchdown", max: 3000, points: Math.round(3000 * falloff(td.sink, 0.6 * k, 3.4 * k)), detail: `${td.sink.toFixed(1)} m/s sink` },
    {
      label: "On the markers", max: 2500, points: Math.round(2500 * falloff(Math.abs(zoneErr), 30 * k, 420 * k)),
      detail: `${Math.abs(Math.round(zoneErr))} m ${zoneErr < 0 ? "short of" : "past"} the aim point`,
    },
    { label: "Centreline", max: 1500, points: Math.round(1500 * falloff(Math.abs(td.side), 1.5 * k, (f.width / 2) * k)), detail: `${Math.abs(td.side).toFixed(1)} m ${td.side < 0 ? "left" : "right"}` },
    { label: "Lined up", max: 1000, points: Math.round(1000 * falloff(Math.abs(td.headingErr), 1.5 * k, 12 * k)), detail: `${Math.abs(td.headingErr).toFixed(1)}° off` },
    { label: "Stopped on the runway", max: 2000, points: o.stopped ? 2000 : 0, detail: o.stopped ? `${Math.round(o.rollout)} m roll` : "didn't stop" },
  ];
  if (o.bounces > 0) parts.push({ label: o.bounces > 1 ? `Bounces ×${o.bounces}` : "Bounce", max: 0, points: -BOUNCE_PENALTY * o.bounces, detail: "back in the air after touchdown" });
  const total = clamp(parts.reduce((s, p) => s + p.points, 0), 0, LANDING_MAX);
  return { total, parts, medal: medalFor(total) };
}

export function medalFor(score: number): Medal | null {
  return score >= MEDAL_AT.gold ? "gold" : score >= MEDAL_AT.silver ? "silver" : score >= MEDAL_AT.bronze ? "bronze" : null;
}

/** The approach after this one, for "Next" on the results screen (harder difficulty after the last). */
export function nextApproach(a: ApproachId, d: LandingDifficulty): { approach: ApproachId; difficulty: LandingDifficulty } | null {
  const i = APPROACH_IDS.indexOf(a);
  if (i < APPROACH_IDS.length - 1) return { approach: APPROACH_IDS[i + 1], difficulty: d };
  const j = LANDING_DIFFICULTIES.indexOf(d);
  return j < LANDING_DIFFICULTIES.length - 1 ? { approach: APPROACH_IDS[0], difficulty: LANDING_DIFFICULTIES[j + 1] } : null;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function wrapDeg(v: number): number {
  return ((((v + 180) % 360) + 360) % 360) - 180;
}
